const BINANCE_SPOT_API = 'https://api.binance.com/api/v3';
const BINANCE_FUTURES_API = 'https://fapi.binance.com/fapi/v1';
const HYPERLIQUID_INFO_API = 'https://api.hyperliquid.xyz/info';

export const TIMEFRAME_OPTIONS = [
  { id: '24h', label: '24H', interval: '15m', okxBar: '15m', coinbaseGranularity: 900, durationMs: 24 * 60 * 60 * 1000, limit: 96 },
  { id: '3d', label: '3D', interval: '1h', okxBar: '1H', coinbaseGranularity: 3600, durationMs: 3 * 24 * 60 * 60 * 1000, limit: 72 },
  { id: '7d', label: '7D', interval: '1h', okxBar: '1H', coinbaseGranularity: 3600, durationMs: 7 * 24 * 60 * 60 * 1000, limit: 168 },
  { id: '30d', label: '30D', interval: '4h', okxBar: '4H', coinbaseGranularity: 21600, durationMs: 30 * 24 * 60 * 60 * 1000, limit: 180 },
  { id: '90d', label: '90D', interval: '1d', okxBar: '1D', coinbaseGranularity: 86400, durationMs: 90 * 24 * 60 * 60 * 1000, limit: 90 },
  { id: '1y', label: '1Y', interval: '1d', okxBar: '1D', coinbaseGranularity: 86400, durationMs: 365 * 24 * 60 * 60 * 1000, limit: 365 },
  { id: 'all', label: 'ALL', interval: '1d', okxBar: '1D', coinbaseGranularity: 86400, durationMs: null, limit: 1000 },
];

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export function getTimeframeConfig(timeframeId) {
  return TIMEFRAME_OPTIONS.find((item) => item.id === timeframeId) || TIMEFRAME_OPTIONS[2];
}

function normalizeCandle(time, open, high, low, close, volume) {
  return {
    time: Number(time),
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
    volume: Number(volume),
  };
}

function isValidCandle(candle) {
  return Number.isFinite(candle.time)
    && Number.isFinite(candle.open)
    && Number.isFinite(candle.high)
    && Number.isFinite(candle.low)
    && Number.isFinite(candle.close)
    && candle.close > 0;
}

function dedupeAndSortCandles(candles) {
  const byTime = new Map();
  for (const candle of candles) {
    if (!isValidCandle(candle)) continue;
    byTime.set(candle.time, candle);
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

async function fetchJson(url, options, fetchImplementation) {
  const response = await fetchImplementation(url, options);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function fetchBinanceCandles(market, config, fetchImplementation) {
  const api = market.provider === 'binance-futures' ? BINANCE_FUTURES_API : BINANCE_SPOT_API;
  const maxBatches = config.id === 'all' ? 12 : 1;
  const collected = [];
  let endTime = null;

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const params = new URLSearchParams({
      symbol: market.instrument,
      interval: config.interval,
      limit: String(config.limit),
    });
    if (endTime !== null) params.set('endTime', String(endTime));

    const rows = await fetchJson(`${api}/klines?${params}`, undefined, fetchImplementation);
    if (!Array.isArray(rows)) throw new Error(`${market.provider} returned invalid candle data.`);
    if (!rows.length) break;

    const normalized = rows
      .map((row) => normalizeCandle(row[0], row[1], row[2], row[3], row[4], row[7] ?? row[5]))
      .filter(isValidCandle);
    collected.push(...normalized);

    if (rows.length < config.limit || !normalized.length) break;
    const earliest = Math.min(...normalized.map((item) => item.time));
    const nextEndTime = earliest - 1;
    if (endTime !== null && nextEndTime >= endTime) break;
    endTime = nextEndTime;
  }

  return dedupeAndSortCandles(collected);
}

function getHyperliquidCoinCandidates(symbol) {
  const raw = String(symbol || '').trim();
  const candidates = [raw];
  if (/^K[A-Z]{2,}$/.test(raw) && raw.length > 3) {
    candidates.push(`k${raw.slice(1)}`);
  }
  if (/^1000[A-Z0-9]+$/.test(raw) && raw.length > 4) {
    candidates.push(`k${raw.slice(4)}`);
  }
  return [...new Set(candidates)];
}

async function fetchHyperliquidCandles(market, config, fetchImplementation) {
  const now = Date.now();
  const minStart = config.durationMs ? now - config.durationMs : 0;
  let lastError = null;

  for (const coinName of getHyperliquidCoinCandidates(market.symbol)) {
    try {
      const rows = await fetchJson(HYPERLIQUID_INFO_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'candleSnapshot',
          req: {
            coin: coinName,
            interval: config.interval,
            startTime: minStart,
            endTime: now,
          },
        }),
      }, fetchImplementation);
      if (Array.isArray(rows) && rows.length) {
        return dedupeAndSortCandles(
          rows.map((row) => normalizeCandle(row.t, row.o, row.h, row.l, row.c, Number(row.v) * Number(row.c))),
        );
      }
    } catch (error) {
      lastError = error;
    }
  }

  if (lastError) throw lastError;
  throw new Error(`Hyperliquid returned no candles for ${market.symbol}.`);
}

async function fetchOkxCandles(market, config, fetchImplementation) {
  if (config.id === '1y' || config.id === 'all') {
    const maxBatches = config.id === 'all' ? 30 : 4;
    const collected = [];
    let after = null;

    for (let batch = 0; batch < maxBatches; batch += 1) {
      const endpoint = batch === 0 ? 'candles' : 'history-candles';
      const params = new URLSearchParams({
        instId: market.instrument,
        bar: config.okxBar,
        limit: '100',
      });
      if (after !== null) params.set('after', String(after));

      const result = await fetchJson(`https://www.okx.com/api/v5/market/${endpoint}?${params}`, undefined, fetchImplementation);
      if (result.code !== '0' || !Array.isArray(result.data)) {
        if (batch > 0) break;
        throw new Error('OKX returned invalid candle data.');
      }
      if (!result.data.length) break;

      const normalized = result.data
        .map((row) => normalizeCandle(row[0], row[1], row[2], row[3], row[4], row[7] ?? row[6] ?? row[5]))
        .filter(isValidCandle);
      collected.push(...normalized);

      if (result.data.length < 100 || !normalized.length) break;
      const earliest = Math.min(...normalized.map((item) => item.time));
      if (after !== null && earliest >= after) break;
      after = earliest;
    }

    const sorted = dedupeAndSortCandles(collected);
    if (config.id === '1y' && config.durationMs) {
      const cutoff = Date.now() - config.durationMs;
      return sorted.filter((item) => item.time >= cutoff);
    }
    return sorted;
  }

  const params = new URLSearchParams({
    instId: market.instrument,
    bar: config.okxBar,
    limit: String(Math.min(config.limit, 300)),
  });
  const result = await fetchJson(`https://www.okx.com/api/v5/market/candles?${params}`, undefined, fetchImplementation);
  if (result.code !== '0' || !Array.isArray(result.data)) {
    throw new Error('OKX returned invalid candle data.');
  }
  return dedupeAndSortCandles(
    result.data.map((row) => normalizeCandle(row[0], row[1], row[2], row[3], row[4], row[7] ?? row[6] ?? row[5])),
  );
}

async function fetchCoinbaseCandles(market, config, fetchImplementation) {
  const product = encodeURIComponent(market.instrument);
  if (config.id === '1y' || config.id === 'all') {
    const chunkMs = 280 * ONE_DAY_MS;
    const maxBatches = config.id === 'all' ? 16 : 2;
    const collected = [];
    let endMs = Date.now();
    let emptyStreak = 0;

    for (let batch = 0; batch < maxBatches; batch += 1) {
      const startMs = endMs - chunkMs;
      const params = new URLSearchParams({
        granularity: String(config.coinbaseGranularity),
        start: new Date(startMs).toISOString(),
        end: new Date(endMs).toISOString(),
      });
      const rows = await fetchJson(
        `https://api.exchange.coinbase.com/products/${product}/candles?${params}`,
        undefined,
        fetchImplementation,
      );
      if (!Array.isArray(rows)) {
        if (batch > 0) break;
        throw new Error('Coinbase returned invalid candle data.');
      }
      if (!rows.length) {
        emptyStreak += 1;
        if (emptyStreak >= 1 && collected.length > 0) break;
        if (emptyStreak >= 2) break;
      } else {
        emptyStreak = 0;
        collected.push(
          ...rows
            .map((row) => normalizeCandle(row[0] * 1000, row[3], row[2], row[1], row[4], Number(row[5]) * Number(row[4])))
            .filter(isValidCandle),
        );
      }
      endMs = startMs;
      if (config.id === '1y' && Date.now() - endMs >= config.durationMs) break;
      if (endMs < Date.UTC(2014, 0, 1)) break;
    }

    const sorted = dedupeAndSortCandles(collected);
    if (config.id === '1y' && config.durationMs) {
      const cutoff = Date.now() - config.durationMs;
      return sorted.filter((item) => item.time >= cutoff);
    }
    return sorted;
  }

  const end = new Date();
  const start = new Date(end.getTime() - config.durationMs);
  const params = new URLSearchParams({
    granularity: String(config.coinbaseGranularity),
    start: start.toISOString(),
    end: end.toISOString(),
  });
  const rows = await fetchJson(
    `https://api.exchange.coinbase.com/products/${product}/candles?${params}`,
    undefined,
    fetchImplementation,
  );
  if (!Array.isArray(rows)) throw new Error('Coinbase returned invalid candle data.');
  return dedupeAndSortCandles(
    rows.map((row) => normalizeCandle(row[0] * 1000, row[3], row[2], row[1], row[4], Number(row[5]) * Number(row[4]))),
  );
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

function alignBenchmarkCandles(coinCandles, benchmarkCandles) {
  if (!benchmarkCandles.length) return coinCandles.map(() => null);
  let benchIdx = 0;
  return coinCandles.map((candle) => {
    while (benchIdx < benchmarkCandles.length - 1
      && Math.abs(benchmarkCandles[benchIdx + 1].time - candle.time)
        <= Math.abs(benchmarkCandles[benchIdx].time - candle.time)) {
      benchIdx += 1;
    }
    return benchmarkCandles[benchIdx];
  });
}

export async function fetchCoinWithBenchmarkCandles(
  market,
  timeframeId = '7d',
  { fetchImplementation = fetch } = {},
) {
  const config = getTimeframeConfig(timeframeId);
  const benchmarkSymbol = String(market.symbol || '').toUpperCase() === 'BTC' ? 'ETH' : 'BTC';
  const benchmarkMarket = {
    symbol: benchmarkSymbol,
    instrument: `${benchmarkSymbol}USDT`,
    provider: 'binance-spot',
    exchange: 'Binance Spot',
  };

  const [coinCandles, benchmarkResult] = await Promise.all([
    fetchCandles(market, timeframeId, { fetchImplementation }),
    fetchCandles(benchmarkMarket, timeframeId, { fetchImplementation }).catch((error) => {
      console.error(`Unable to load ${benchmarkSymbol} benchmark candles:`, error);
      return [];
    }),
  ]);

  if (!coinCandles.length) {
    throw new Error(`No candle data available for ${market.instrument}.`);
  }

  const alignedBenchmark = alignBenchmarkCandles(coinCandles, benchmarkResult);
  const baseCoin = coinCandles[0].close;
  const baseBenchmark = alignedBenchmark.find(Boolean)?.close ?? null;

  const series = coinCandles.map((candle, index) => {
    const bench = alignedBenchmark[index];
    const coinPct = ((candle.close - baseCoin) / baseCoin) * 100;
    const benchmarkPct = bench && baseBenchmark
      ? ((bench.close - baseBenchmark) / baseBenchmark) * 100
      : null;
    const spreadPct = benchmarkPct !== null ? coinPct - benchmarkPct : null;
    return {
      ...candle,
      coinPct,
      benchmarkClose: bench?.close ?? null,
      benchmarkPct,
      spreadPct,
    };
  });

  const last = series[series.length - 1];
  const high = Math.max(...coinCandles.map((candle) => candle.high));
  const low = Math.min(...coinCandles.map((candle) => candle.low));

  return {
    config,
    intervalLabel: market.provider === 'coinbase' && timeframeId === '30d' ? '6h' : config.interval,
    benchmarkSymbol,
    hasBenchmark: baseBenchmark !== null,
    series,
    high,
    low,
    windowChangePct: last.coinPct,
    benchmarkChangePct: last.benchmarkPct,
    relativeSpreadPct: last.spreadPct,
  };
}
