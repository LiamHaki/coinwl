const BINANCE_SPOT_API = 'https://api.binance.com/api/v3';
const BINANCE_FUTURES_API = 'https://fapi.binance.com/fapi/v1';
const OKX_API = 'https://www.okx.com/api/v5/market';
const COINBASE_API = 'https://api.exchange.coinbase.com';
const HYPERLIQUID_INFO_API = 'https://api.hyperliquid.xyz/info';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const COINBASE_MIN_START_MS = Date.UTC(2014, 0, 1);

export const TIMEFRAME_OPTIONS = [
  {
    id: '5m',
    label: '5m',
    binanceInterval: '5m',
    okxBar: '5m',
    coinbaseGranularity: 300,
    hyperliquidInterval: '5m',
    stepMs: 5 * MINUTE_MS,
    initialLimit: 1000,
    fetchAllOnLoad: false,
    isDaily: false,
  },
  {
    id: '15m',
    label: '15m',
    binanceInterval: '15m',
    okxBar: '15m',
    coinbaseGranularity: 900,
    hyperliquidInterval: '15m',
    stepMs: 15 * MINUTE_MS,
    initialLimit: 1000,
    fetchAllOnLoad: false,
    isDaily: false,
  },
  {
    id: '1h',
    label: '1H',
    binanceInterval: '1h',
    okxBar: '1H',
    coinbaseGranularity: 3600,
    hyperliquidInterval: '1h',
    stepMs: HOUR_MS,
    initialLimit: 1000,
    fetchAllOnLoad: false,
    isDaily: false,
  },
  {
    id: '4h',
    label: '4H',
    binanceInterval: '4h',
    okxBar: '4H',
    coinbaseGranularity: 3600,
    coinbaseAggregate: '4h',
    hyperliquidInterval: '4h',
    stepMs: 4 * HOUR_MS,
    initialLimit: 1000,
    fetchAllOnLoad: false,
    isDaily: false,
  },
  {
    id: '1d',
    label: 'D',
    binanceInterval: '1d',
    okxBar: '1Dutc',
    coinbaseGranularity: 86400,
    hyperliquidInterval: '1d',
    stepMs: DAY_MS,
    initialLimit: 1000,
    fetchAllOnLoad: true,
    isDaily: true,
  },
  {
    id: '1w',
    label: 'W',
    binanceInterval: '1w',
    okxBar: '1Wutc',
    coinbaseGranularity: 86400,
    coinbaseAggregate: '1w',
    hyperliquidInterval: '1w',
    stepMs: WEEK_MS,
    initialLimit: 1000,
    fetchAllOnLoad: true,
    isDaily: true,
    isWeekly: true,
  },
  {
    id: '1M',
    label: 'M',
    binanceInterval: '1M',
    okxBar: '1Mutc',
    coinbaseGranularity: 86400,
    coinbaseAggregate: '1M',
    hyperliquidInterval: '1M',
    stepMs: 30 * DAY_MS,
    initialLimit: 1000,
    fetchAllOnLoad: true,
    isDaily: true,
    isMonthly: true,
  },
];

export function getTimeframeConfig(timeframeId) {
  return TIMEFRAME_OPTIONS.find((item) => item.id === timeframeId)
    || TIMEFRAME_OPTIONS.find((item) => item.id === '1d')
    || TIMEFRAME_OPTIONS[0];
}

async function fetchJson(url, options, fetchImplementation) {
  const response = await fetchImplementation(url, options);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function toCandle(timeSec, open, high, low, close, volume, takerBuyQuote = null) {
  const parsedTaker = takerBuyQuote === null || takerBuyQuote === undefined || takerBuyQuote === ''
    ? null
    : Number(takerBuyQuote);
  const candle = {
    time: Math.floor(Number(timeSec)),
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
    volume: Number.isFinite(Number(volume)) ? Number(volume) : 0,
    takerBuyQuote: Number.isFinite(parsedTaker) ? parsedTaker : null,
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

function getUtcWeekStartSec(timeSec) {
  const date = new Date(timeSec * 1000);
  const day = date.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + diffToMonday) / 1000);
}

function getUtcMonthStartSec(timeSec) {
  const date = new Date(timeSec * 1000);
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000);
}

export function aggregateCandles(candles, mode) {
  const sorted = dedupeAndSortCandles(candles);
  if (!sorted.length) return [];

  const buckets = new Map();
  for (const candle of sorted) {
    const bucketTime = mode === '1M'
      ? getUtcMonthStartSec(candle.time)
      : mode === '1w'
        ? getUtcWeekStartSec(candle.time)
        : Math.floor(candle.time / 14400) * 14400;

    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
        takerBuyQuote: Number.isFinite(candle.takerBuyQuote) ? candle.takerBuyQuote : null,
      });
    } else {
      if (candle.high > existing.high) existing.high = candle.high;
      if (candle.low < existing.low) existing.low = candle.low;
      existing.close = candle.close;
      existing.volume += candle.volume;
      if (Number.isFinite(candle.takerBuyQuote)) {
        existing.takerBuyQuote = (existing.takerBuyQuote ?? 0) + candle.takerBuyQuote;
      }
    }
  }

  return [...buckets.values()].sort((left, right) => left.time - right.time);
}

async function fetchBinanceCandles(market, config, fetchImplementation, beforeTimeSec = null) {
  const api = market.provider === 'binance-spot' ? BINANCE_SPOT_API : BINANCE_FUTURES_API;
  const maxBatches = beforeTimeSec === null && config.fetchAllOnLoad ? 12 : 1;
  const collected = [];
  let endTime = beforeTimeSec !== null ? beforeTimeSec * 1000 - 1 : undefined;
  let hasMore = false;

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const params = new URLSearchParams({
      symbol: market.instrument,
      interval: config.binanceInterval,
      limit: '1000',
    });
    if (endTime !== undefined) params.set('endTime', String(endTime));

    const rows = await fetchJson(`${api}/klines?${params}`, undefined, fetchImplementation);
    if (!Array.isArray(rows) || !rows.length) {
      hasMore = false;
      break;
    }

    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      collected.push(toCandle(Number(row[0]) / 1000, row[1], row[2], row[3], row[4], row[7] ?? row[5], row[10]));
    }

    if (rows.length < 1000) {
      hasMore = false;
      break;
    }

    const earliestMs = Number(rows[0][0]);
    if (!Number.isFinite(earliestMs) || earliestMs <= COINBASE_MIN_START_MS) {
      hasMore = false;
      break;
    }

    endTime = earliestMs - 1;
    hasMore = true;
    if (beforeTimeSec !== null || !config.fetchAllOnLoad) break;
  }

  return {
    candles: dedupeAndSortCandles(collected),
    hasMore: config.fetchAllOnLoad && beforeTimeSec === null ? false : hasMore,
  };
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

async function fetchHyperliquidCandles(market, config, fetchImplementation, beforeTimeSec = null) {
  const endTime = beforeTimeSec !== null ? beforeTimeSec * 1000 - 1 : Date.now();
  const startTime = config.fetchAllOnLoad && beforeTimeSec === null
    ? 0
    : Math.max(0, endTime - config.initialLimit * config.stepMs);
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
            endTime,
          },
        }),
      }, fetchImplementation);
      if (Array.isArray(rows) && rows.length) {
        const candles = dedupeAndSortCandles(
          rows.map((row) => toCandle(Number(row.t) / 1000, row.o, row.h, row.l, row.c, Number(row.v) * Number(row.c))),
        );
        return {
          candles,
          hasMore: !config.fetchAllOnLoad && candles.length >= 200 && startTime > 0,
        };
      }
      if (Array.isArray(rows)) {
        // Coin exists or returned empty older range; remember no error
        lastError = null;
      }
    } catch (error) {
      lastError = error;
    }
  }

  if (lastError) throw lastError;
  return { candles: [], hasMore: false };
}

async function fetchOkxCandles(market, config, fetchImplementation, beforeTimeSec = null) {
  const maxBatches = beforeTimeSec === null && config.fetchAllOnLoad
    ? 32
    : config.id === '1d'
      ? 16
      : 4; // ~400 candles per load on intraday
  const collected = [];
  let after = beforeTimeSec !== null ? beforeTimeSec * 1000 : undefined;
  let hasMore = false;

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const endpoint = beforeTimeSec === null && batch === 0 ? 'candles' : 'history-candles';
    const params = new URLSearchParams({
      instId: market.instrument,
      bar: config.okxBar,
      limit: '100',
    });
    if (after !== undefined) params.set('after', String(after));

    const result = await fetchJson(`${OKX_API}/${endpoint}?${params}`, undefined, fetchImplementation);
    if (result?.code !== '0' || !Array.isArray(result.data) || !result.data.length) {
      hasMore = false;
      break;
    }

    for (const row of result.data) {
      if (!Array.isArray(row)) continue;
      collected.push(toCandle(Number(row[0]) / 1000, row[1], row[2], row[3], row[4], row[7] ?? row[5]));
    }

    const earliestMs = Math.min(...result.data.map((row) => Number(row[0])).filter(Number.isFinite));
    if (!Number.isFinite(earliestMs) || earliestMs <= COINBASE_MIN_START_MS) {
      hasMore = false;
      break;
    }
    if (result.data.length < 100) {
      hasMore = false;
      break;
    }
    after = earliestMs;
    hasMore = true;
  }

  return {
    candles: dedupeAndSortCandles(collected),
    hasMore: config.fetchAllOnLoad && beforeTimeSec === null ? false : hasMore,
  };
}

async function fetchCoinbaseCandles(market, config, fetchImplementation, beforeTimeSec = null) {
  const chunkMs = 280 * config.coinbaseGranularity * 1000;
  const maxBatches = beforeTimeSec === null && config.fetchAllOnLoad
    ? 16
    : config.coinbaseAggregate === '4h'
      ? 4
      : 2;
  const product = encodeURIComponent(market.instrument);
  const collected = [];
  let endMs = beforeTimeSec !== null ? beforeTimeSec * 1000 - 1000 : Date.now();
  let emptyStreak = 0;
  let hasMore = false;

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const startMs = Math.max(COINBASE_MIN_START_MS, endMs - chunkMs);
    if (startMs >= endMs) {
      hasMore = false;
      break;
    }

    const params = new URLSearchParams({
      granularity: String(config.coinbaseGranularity),
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
    });

    const rows = await fetchJson(`${COINBASE_API}/products/${product}/candles?${params}`, undefined, fetchImplementation);
    if (!Array.isArray(rows) || !rows.length) {
      emptyStreak += 1;
      if (collected.length > 0 || emptyStreak >= 2) {
        hasMore = false;
        break;
      }
      endMs = startMs;
      hasMore = startMs > COINBASE_MIN_START_MS;
      continue;
    }

    emptyStreak = 0;
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      collected.push(toCandle(row[0], row[3], row[2], row[1], row[4], Number(row[5]) * Number(row[4])));
    }

    if (startMs <= COINBASE_MIN_START_MS) {
      hasMore = false;
      break;
    }
    endMs = startMs;
    hasMore = true;
  }

  const candles = config.coinbaseAggregate
    ? aggregateCandles(collected, config.coinbaseAggregate)
    : dedupeAndSortCandles(collected);

  return {
    candles,
    hasMore: config.fetchAllOnLoad && beforeTimeSec === null ? false : hasMore,
  };
}

export async function fetchCandlesPage(
  market,
  timeframeId = '1d',
  { fetchImplementation = fetch, beforeTimeSec = null } = {},
) {
  const config = getTimeframeConfig(timeframeId);
  if (market.provider === 'binance-spot' || market.provider === 'binance-futures') {
    return fetchBinanceCandles(market, config, fetchImplementation, beforeTimeSec);
  }
  if (market.provider === 'hyperliquid') {
    return fetchHyperliquidCandles(market, config, fetchImplementation, beforeTimeSec);
  }
  if (market.provider === 'okx') {
    return fetchOkxCandles(market, config, fetchImplementation, beforeTimeSec);
  }
  if (market.provider === 'coinbase') {
    return fetchCoinbaseCandles(market, config, fetchImplementation, beforeTimeSec);
  }
  throw new Error(`Unsupported candle provider: ${market.provider}`);
}

export async function fetchCandles(market, timeframeId = '1d', options = {}) {
  const page = await fetchCandlesPage(market, timeframeId, options);
  return page.candles;
}

export function getFootprintSubInterval(timeframeId) {
  switch (String(timeframeId || '1d')) {
    case '1d':
      return { interval: '15m', parentStepSec: 86400, batches: 2 };
    case '4h':
      return { interval: '5m', parentStepSec: 14400, batches: 2 };
    case '1h':
      return { interval: '1m', parentStepSec: 3600, batches: 2 };
    case '15m':
      return { interval: '1m', parentStepSec: 900, batches: 1 };
    case '5m':
      return { interval: '1m', parentStepSec: 300, batches: 1 };
    case '1w':
      return { interval: '1h', parentStepSec: 604800, batches: 2 };
    case '1M':
      return { interval: '4h', parentStepSec: 2592000, batches: 2 };
    default:
      return { interval: '5m', parentStepSec: 14400, batches: 2 };
  }
}

export async function fetchFootprintSubCandles(
  market,
  timeframeId = '1d',
  { fetchImplementation = fetch } = {},
) {
  const { interval, batches } = getFootprintSubInterval(timeframeId);
  const isFutures = market?.provider === 'binance-futures';
  const api = isFutures ? BINANCE_FUTURES_API : BINANCE_SPOT_API;
  const rawSym = market?.provider === 'binance-spot' || market?.provider === 'binance-futures'
    ? String(market.instrument || '').trim().toUpperCase()
    : `${String(market?.symbol || '').replace(/[-/](USD|USDT|USDC)$/i, '').replace(/^k(?=[A-Z]{2,})/i, '').toUpperCase()}USDT`;

  if (!rawSym || rawSym === 'USDT') return [];

  const collected = [];
  let endTime;

  for (let batch = 0; batch < batches; batch += 1) {
    const params = new URLSearchParams({
      symbol: rawSym,
      interval,
      limit: '1000',
    });
    if (endTime !== undefined) params.set('endTime', String(endTime));

    const rows = await fetchJson(`${api}/klines?${params}`, undefined, fetchImplementation);
    if (!Array.isArray(rows) || !rows.length) break;

    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      collected.push(toCandle(Number(row[0]) / 1000, row[1], row[2], row[3], row[4], row[7] ?? row[5], row[10]));
    }

    if (rows.length < 1000) break;
    const earliestMs = Number(rows[0][0]);
    if (!Number.isFinite(earliestMs)) break;
    endTime = earliestMs - 1;
  }

  return dedupeAndSortCandles(collected);
}
