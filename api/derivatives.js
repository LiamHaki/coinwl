const BINANCE_SPOT_API = 'https://api.binance.com/api/v3';
const BINANCE_FUTURES_API = 'https://fapi.binance.com/fapi/v1';
const BINANCE_FUTURES_DATA_API = 'https://fapi.binance.com/futures/data';
const CACHE_TTL_MS = 60 * 1000;

const responseCache = new Map();

const VALID_KLINE_INTERVALS = new Set(['5m', '15m', '1h', '4h', '1d', '1w', '1M']);
const VALID_OI_PERIODS = new Set(['5m', '15m', '1h', '4h', '1d']);

export function normalizeDerivativesSymbol(rawSymbol) {
  let clean = String(rawSymbol || '').trim().toUpperCase();
  if (!clean) return '';
  clean = clean.replace(/[-/](USD|USDT|BUSD|USDC)$/i, '');
  clean = clean.replace(/(USDT|USDC|BUSD)$/i, '');
  if (/^K[A-Z]{2,}$/.test(clean)) clean = clean.slice(1);
  if (/^1000[A-Z0-9]+$/.test(clean)) clean = clean.slice(4);
  return clean.replace(/[^A-Z0-9]/g, '');
}

function mapTimeframe(rawTimeframe) {
  const tf = String(rawTimeframe || '4h').trim();
  const klineInterval = VALID_KLINE_INTERVALS.has(tf) ? tf : '4h';
  const oiPeriod = VALID_OI_PERIODS.has(klineInterval) ? klineInterval : '1d';
  return { klineInterval, oiPeriod };
}

export function bucketOrderbookDepth(bids, asks, midPrice, { rangePct = 0.10, bucketsPerSide = 36 } = {}) {
  const mid = Number(midPrice);
  if (!Number.isFinite(mid) || mid <= 0) {
    return null;
  }

  const safeBids = Array.isArray(bids) ? bids : [];
  const safeAsks = Array.isArray(asks) ? asks : [];
  const count = Math.max(8, Math.min(80, Math.floor(Number(bucketsPerSide) || 36)));
  const span = Math.max(0.01, Math.min(0.5, Number(rangePct) || 0.10));
  const step = (mid * span) / count;

  const bidBuckets = Array.from({ length: count }, (_, idx) => {
    const priceHigh = mid - idx * step;
    const priceLow = priceHigh - step;
    return {
      priceLow,
      priceHigh,
      midPrice: (priceLow + priceHigh) / 2,
      side: 'bid',
      usd: 0,
    };
  });

  const askBuckets = Array.from({ length: count }, (_, idx) => {
    const priceLow = mid + idx * step;
    const priceHigh = priceLow + step;
    return {
      priceLow,
      priceHigh,
      midPrice: (priceLow + priceHigh) / 2,
      side: 'ask',
      usd: 0,
    };
  });

  let bidUsd5Pct = 0;
  let askUsd5Pct = 0;
  let bidUsd10Pct = 0;
  let askUsd10Pct = 0;

  for (const level of safeBids) {
    const price = Number(level?.[0]);
    const qty = Number(level?.[1]);
    if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0 || qty <= 0) continue;
    const dist = (mid - price) / mid;
    if (dist < 0 || dist > span) continue;
    const usd = price * qty;
    if (dist <= 0.05) bidUsd5Pct += usd;
    if (dist <= 0.10) bidUsd10Pct += usd;
    const idx = Math.min(count - 1, Math.floor((mid - price) / step));
    bidBuckets[idx].usd += usd;
  }

  for (const level of safeAsks) {
    const price = Number(level?.[0]);
    const qty = Number(level?.[1]);
    if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0 || qty <= 0) continue;
    const dist = (price - mid) / mid;
    if (dist < 0 || dist > span) continue;
    const usd = price * qty;
    if (dist <= 0.05) askUsd5Pct += usd;
    if (dist <= 0.10) askUsd10Pct += usd;
    const idx = Math.min(count - 1, Math.floor((price - mid) / step));
    askBuckets[idx].usd += usd;
  }

  const filledBids = bidBuckets.filter((b) => b.usd > 0);
  const filledAsks = askBuckets.filter((b) => b.usd > 0);

  let topBidWall = null;
  for (const b of filledBids) {
    if (!topBidWall || b.usd > topBidWall.usd) {
      topBidWall = { price: b.midPrice, usd: b.usd };
    }
  }

  let topAskWall = null;
  for (const a of filledAsks) {
    if (!topAskWall || a.usd > topAskWall.usd) {
      topAskWall = { price: a.midPrice, usd: a.usd };
    }
  }

  const total5 = bidUsd5Pct + askUsd5Pct;
  const total10 = bidUsd10Pct + askUsd10Pct;

  return {
    midPrice: mid,
    rangePct: span,
    bidUsd5Pct,
    askUsd5Pct,
    bidRatio5Pct: total5 > 0 ? bidUsd5Pct / total5 : null,
    bidUsd10Pct,
    askUsd10Pct,
    bidRatio10Pct: total10 > 0 ? bidUsd10Pct / total10 : null,
    topBidWall,
    topAskWall,
    buckets: [...filledBids, ...filledAsks],
  };
}

async function fetchJsonWithTimeout(url, timeoutMs = 7000, fetchImpl = fetch) {
  const res = await fetchImpl(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'CoinwatchDerivativesProxy/1.0',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function fetchFuturesKlinesWithFallback(base, interval, fetchImpl = fetch) {
  const candidates = [`${base}USDT`, `1000${base}USDT`];
  for (const sym of candidates) {
    try {
      const rows = await fetchJsonWithTimeout(
        `${BINANCE_FUTURES_API}/klines?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(interval)}&limit=500`,
        7000,
        fetchImpl,
      );
      if (Array.isArray(rows) && rows.length > 0) {
        const perpCandles = rows
          .filter((r) => Array.isArray(r))
          .map((r) => ({
            time: Math.floor(Number(r[0]) / 1000),
            open: Number(r[1]),
            high: Number(r[2]),
            low: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[7] ?? r[5]) || 0,
            takerBuyQuote: Number.isFinite(Number(r[10])) ? Number(r[10]) : null,
          }))
          .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close));
        return { futuresSymbol: sym, perpCandles };
      }
    } catch (err) {
      if (err?.status === 400 || err?.status === 404) continue;
      throw err;
    }
  }
  return { futuresSymbol: `${base}USDT`, perpCandles: [] };
}

async function fetchOrderbookWithFallback(spotSymbol, futuresSymbol, fetchImpl = fetch) {
  const urls = [
    `${BINANCE_SPOT_API}/depth?symbol=${encodeURIComponent(spotSymbol)}&limit=1000`,
    `${BINANCE_FUTURES_API}/depth?symbol=${encodeURIComponent(futuresSymbol)}&limit=1000`,
  ];
  for (const url of urls) {
    try {
      const raw = await fetchJsonWithTimeout(url, 7000, fetchImpl);
      const bids = Array.isArray(raw?.bids) ? raw.bids : [];
      const asks = Array.isArray(raw?.asks) ? raw.asks : [];
      const bestBid = Number(bids[0]?.[0]);
      const bestAsk = Number(asks[0]?.[0]);
      const midPrice = (Number.isFinite(bestBid) && Number.isFinite(bestAsk) && bestBid > 0 && bestAsk > 0)
        ? (bestBid + bestAsk) / 2
        : (Number.isFinite(bestBid) && bestBid > 0 ? bestBid : bestAsk);
      const bucketed = bucketOrderbookDepth(bids, asks, midPrice);
      if (bucketed) return bucketed;
    } catch {
      // try next venue
    }
  }
  return null;
}

/**
 * Public serverless proxy for free Binance Futures derivatives & Spot orderbook depth.
 * Zero DB writes, zero API keys, 60s cache.
 * GET /api/derivatives?symbol=SOL&timeframe=4h
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const base = normalizeDerivativesSymbol(req.query?.symbol);
  if (!base) {
    return res.status(400).json({ error: 'Missing symbol query parameter.' });
  }

  const { klineInterval, oiPeriod } = mapTimeframe(req.query?.timeframe);
  const cacheKey = `${base}:${klineInterval}`;
  const now = Date.now();
  const cached = responseCache.get(cacheKey);
  if (cached && now - cached.at < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
    return res.status(200).json(cached.payload);
  }

  const spotSymbol = `${base}USDT`;
  const futResult = await fetchFuturesKlinesWithFallback(base, klineInterval).catch(() => ({
    futuresSymbol: `${base}USDT`,
    perpCandles: [],
  }));
  const futuresSymbol = futResult.futuresSymbol;

  const [oiRes, fundingRes, depthRes] = await Promise.allSettled([
    fetchJsonWithTimeout(
      `${BINANCE_FUTURES_DATA_API}/openInterestHist?symbol=${encodeURIComponent(futuresSymbol)}&period=${encodeURIComponent(oiPeriod)}&limit=500`,
    ),
    fetchJsonWithTimeout(
      `${BINANCE_FUTURES_API}/fundingRate?symbol=${encodeURIComponent(futuresSymbol)}&limit=200`,
    ),
    fetchOrderbookWithFallback(spotSymbol, futuresSymbol),
  ]);

  const openInterest = oiRes.status === 'fulfilled' && Array.isArray(oiRes.value)
    ? oiRes.value
      .map((row) => ({
        time: Math.floor(Number(row.timestamp) / 1000),
        oiUsd: Number(row.sumOpenInterestValue),
        oiContracts: Number(row.sumOpenInterest),
      }))
      .filter((row) => Number.isFinite(row.time) && Number.isFinite(row.oiUsd))
      .sort((a, b) => a.time - b.time)
    : [];

  const fundingRates = fundingRes.status === 'fulfilled' && Array.isArray(fundingRes.value)
    ? fundingRes.value
      .map((row) => ({
        time: Math.floor(Number(row.fundingTime) / 1000),
        rate: Number(row.fundingRate),
      }))
      .filter((row) => Number.isFinite(row.time) && Number.isFinite(row.rate))
      .sort((a, b) => a.time - b.time)
    : [];

  const orderbook = depthRes.status === 'fulfilled' ? depthRes.value : null;

  const payload = {
    symbol: base,
    futuresSymbol,
    spotSymbol,
    timeframe: klineInterval,
    fetchedAt: new Date().toISOString(),
    perpCandles: futResult.perpCandles,
    openInterest,
    fundingRates,
    orderbook,
    coinglassUrl: `https://www.coinglass.com/pro/futures/LiquidationHeatMap?coin=${encodeURIComponent(base)}`,
  };

  const hasUsableData = Boolean(
    payload.perpCandles.length
    || payload.openInterest.length
    || payload.fundingRates.length
    || payload.orderbook,
  );

  if (hasUsableData) {
    responseCache.set(cacheKey, { at: now, payload });
    if (responseCache.size > 120) {
      const oldestKey = responseCache.keys().next().value;
      if (oldestKey) responseCache.delete(oldestKey);
    }
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
  return res.status(200).json(payload);
}
