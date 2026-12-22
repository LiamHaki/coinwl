const BINANCE_SPOT_API = 'https://api.binance.com/api/v3';
const BINANCE_FUTURES_API = 'https://fapi.binance.com/fapi/v1';
const OKX_API = 'https://www.okx.com/api/v5/market';
const COINBASE_API = 'https://api.exchange.coinbase.com';
const HYPERLIQUID_INFO_API = 'https://api.hyperliquid.xyz/info';

const DAY_MS = 24 * 60 * 60 * 1000;
const COINBASE_MIN_START_MS = Date.UTC(2014, 0, 1);

export const TIMEFRAME_OPTIONS = [
  {
    id: '24h',
    label: '24H',
    binanceInterval: '15m',
    okxBar: '15m',
    coinbaseGranularity: 900,
    hyperliquidInterval: '15m',
    durationMs: DAY_MS,
    limit: 96,
    isDaily: false,
  },
  {
    id: '3d',
    label: '3D',
    binanceInterval: '1h',
    okxBar: '1H',
    coinbaseGranularity: 3600,
    hyperliquidInterval: '1h',
    durationMs: 3 * DAY_MS,
    limit: 72,
    isDaily: false,
  },
  {
    id: '7d',
    label: '7D',
    binanceInterval: '1h',
    okxBar: '1H',
    coinbaseGranularity: 3600,
    hyperliquidInterval: '1h',
    durationMs: 7 * DAY_MS,
    limit: 168,
    isDaily: false,
  },
  {
    id: '30d',
    label: '30D',
    binanceInterval: '4h',
    okxBar: '4H',
    coinbaseGranularity: 21600,
    hyperliquidInterval: '4h',
    durationMs: 30 * DAY_MS,
    limit: 180,
    isDaily: false,
  },
  {
    id: '90d',
    label: '90D',
    binanceInterval: '1d',
    okxBar: '1Dutc',
    coinbaseGranularity: 86400,
    hyperliquidInterval: '1d',
    durationMs: 90 * DAY_MS,
    limit: 90,
    isDaily: true,
  },
  {
    id: '1y',
    label: '1Y',
    binanceInterval: '1d',
    okxBar: '1Dutc',
    coinbaseGranularity: 86400,
    hyperliquidInterval: '1d',
    durationMs: 365 * DAY_MS,
    limit: 365,
    isDaily: true,
  },
  {
    id: 'all',
    label: 'ALL',
    binanceInterval: '1d',
    okxBar: '1Dutc',
    coinbaseGranularity: 86400,
    hyperliquidInterval: '1d',
    durationMs: null,
    limit: 1000,
    isDaily: true,
  },
];

export function getTimeframeConfig(timeframeId) {
  return TIMEFRAME_OPTIONS.find((item) => item.id === timeframeId) || TIMEFRAME_OPTIONS[2];
}

async function fetchJson(url, options, fetchImplementation) {
  const response = await fetchImplementation(url, options);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function toCandle(timeSec, open, high, low, close, volume) {
  const candle = {
    time: Math.floor(Number(timeSec)),
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
    volume: Number.isFinite(Number(volume)) ? Number(volume) : 0,
  };
  if (
    !Number.isFinite(candle.time)
    || !Number.isFinite(candle.open)
    || !Number.isFinite(candle.high)
    || !Number.isFinite(candle.low)
    || !Number.isFinite(candle.close)
  ) {
    return null;
  }
  return candle;
}

export function dedupeAndSortCandles(candles) {
  const byTime = new Map();
  for (const candle of candles) {
    if (!candle) continue;
    byTime.set(candle.time, candle);
  }
  return [...byTime.values()].sort((left, right) => left.time - right.time);
}

async function fetchBinanceCandles(market, config, fetchImplementation) {
  const api = market.provider === 'binance-spot' ? BINANCE_SPOT_API : BINANCE_FUTURES_API;
  const maxBatches = config.id === 'all' ? 12 : config.id === '1y' ? 1 : 1;
  const collected = [];
  let endTime;

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const params = new URLSearchParams({
      symbol: market.instrument,
      interval: config.binanceInterval,
      limit: String(config.id === 'all' ? 1000 : Math.min(1000, config.limit)),
    });
    if (endTime !== undefined) params.set('endTime', String(endTime));

    const rows = await fetchJson(`${api}/klines?${params}`, undefined, fetchImplementation);
    if (!Array.isArray(rows) || !rows.length) break;

    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      collected.push(toCandle(Number(row[0]) / 1000, row[1], row[2], row[3], row[4], row[7] ?? row[5]));
    }

    if (rows.length < 1000 || config.id !== 'all') break;
    const earliestMs = Number(rows[0][0]);
    if (!Number.isFinite(earliestMs) || earliestMs <= COINBASE_MIN_START_MS) break;
    endTime = earliestMs - 1;
  }

  return dedupeAndSortCandles(collected);
}

function getHyperliquidCoinCandidates(symbol) {
  const raw = String(symbol || '').trim();
  const upper = raw.toUpperCase();
  const candidates = [raw, upper];
  if (/^K[A-Z]{2,}$/.test(upper)) {
    candidates.push(`k${upper.slice(1)}`);
  }
  if (/^1000[A-Z0-9]+$/.test(upper)) {
    candidates.push(`k${upper.slice(4)}`);
  }
  return [...new Set(candidates.filter(Boolean))];
}

async function fetchHyperliquidCandles(market, config, fetchImplementation) {
  const now = Date.now();
  const startTime = config.durationMs === null ? 0 : Math.max(0, now - config.durationMs);
  const candidates = getHyperliquidCoinCandidates(market.symbol);
  let lastError;

  for (const coin of candidates) {
    try {
      const rows = await fetchJson(HYPERLIQUID_INFO_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'candleSnapshot',
          req: {
            coin,
            interval: config.hyperliquidInterval,
            startTime,
            endTime: now,
          },
        }),
      }, fetchImplementation);
      if (Array.isArray(rows) && rows.length) {
        return dedupeAndSortCandles(
          rows.map((row) => toCandle(Number(row.t) / 1000, row.o, row.h, row.l, row.c, Number(row.v) * Number(row.c))),
        );
      }
    } catch (error) {
      lastError = error;
    }
  }

  if (lastError) throw lastError;
  return [];
}

async function fetchOkxCandles(market, config, fetchImplementation) {
  const maxBatches = config.id === 'all' ? 30 : config.id === '1y' ? 4 : Math.max(1, Math.ceil(config.limit / 100));
  const collected = [];
  let after;

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const endpoint = batch === 0 ? 'candles' : 'history-candles';
    const params = new URLSearchParams({
      instId: market.instrument,
      bar: config.okxBar,
      limit: '100',
    });
    if (after !== undefined) params.set('after', String(after));

    const result = await fetchJson(`${OKX_API}/${endpoint}?${params}`, undefined, fetchImplementation);
    if (result?.code !== '0' || !Array.isArray(result.data) || !result.data.length) break;

    for (const row of result.data) {
      if (!Array.isArray(row)) continue;
      collected.push(toCandle(Number(row[0]) / 1000, row[1], row[2], row[3], row[4], row[7] ?? row[5]));
    }

    const earliestMs = Math.min(...result.data.map((row) => Number(row[0])).filter(Number.isFinite));
    if (!Number.isFinite(earliestMs) || earliestMs <= COINBASE_MIN_START_MS) break;
    if (config.durationMs !== null && earliestMs <= Date.now() - config.durationMs) break;
    if (result.data.length < 100) break;
    after = earliestMs;
  }

  const sorted = dedupeAndSortCandles(collected);
  if (config.durationMs === null) return sorted;
  const cutoffSec = Math.floor((Date.now() - config.durationMs) / 1000);
  return sorted.filter((candle) => candle.time >= cutoffSec);
}

async function fetchCoinbaseCandles(market, config, fetchImplementation) {
  const chunkDays = config.coinbaseGranularity === 86400 ? 280 : Math.floor((280 * config.coinbaseGranularity) / 86400);
  const chunkMs = Math.max(DAY_MS, chunkDays * DAY_MS);
  const maxBatches = config.id === 'all' ? 16 : config.id === '1y' ? 2 : 1;
  const product = encodeURIComponent(market.instrument);
  const collected = [];
  let endMs = Date.now();

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const startMs = config.durationMs === null
      ? Math.max(COINBASE_MIN_START_MS, endMs - chunkMs)
      : Math.max(endMs - chunkMs, Date.now() - config.durationMs);

    const params = new URLSearchParams({
      granularity: String(config.coinbaseGranularity),
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
    });

    const rows = await fetchJson(`${COINBASE_API}/products/${product}/candles?${params}`, undefined, fetchImplementation);
    if (!Array.isArray(rows) || !rows.length) break;

    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      collected.push(toCandle(row[0], row[3], row[2], row[1], row[4], Number(row[5]) * Number(row[4])));
    }

    if (config.durationMs !== null && startMs <= Date.now() - config.durationMs) break;
    if (startMs <= COINBASE_MIN_START_MS) break;
    endMs = startMs;
  }

  return dedupeAndSortCandles(collected);
}

export async function fetchCandles(market, timeframeId = '7d', { fetchImplementation = fetch } = {}) {
  const config = getTimeframeConfig(timeframeId);
  if (market.provider === 'binance-spot' || market.provider === 'binance-futures') {
    return fetchBinanceCandles(market, config, fetchImplementation);
  }
  if (market.provider === 'hyperliquid') {
    return fetchHyperliquidCandles(market, config, fetchImplementation);
  }
  if (market.provider === 'okx') {
    return fetchOkxCandles(market, config, fetchImplementation);
  }
  if (market.provider === 'coinbase') {
    return fetchCoinbaseCandles(market, config, fetchImplementation);
  }
  throw new Error(`Unsupported candle provider: ${market.provider}`);
}
