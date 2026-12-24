import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { calculateKijun, isBullishKijunCross, isKijunIgnitionCandle } from '../src/kijun.js';
import { fetchMarketUniverse } from '../src/marketUniverse.js';
import { computeDailyScreenerMetrics } from '../src/screener.js';

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;
const KLINE_LIMIT = 80;
const MARKET_PAGE_SIZE = 500;
const SIGNAL_BATCH_SIZE = 250;
const SCAN_CONCURRENCY = 6;
const RETENTION_DAYS = 14;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const ALLOWED_PROVIDERS = new Set([
  'binance-spot',
  'binance-futures',
  'okx',
  'coinbase',
  'hyperliquid',
]);

function retryAfterMilliseconds(value) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function requestJson(url, options = {}, fetchImplementation = fetch) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response;
    try {
      response = await fetchImplementation(url, {
        ...options,
        headers: {
          Accept: 'application/json',
          ...(options.headers || {}),
        },
      });
    } catch (error) {
      if (attempt === 2) throw error;
      await delay(500 * (2 ** attempt));
      continue;
    }

    if (response.ok) {
      const body = await response.text();
      return body ? JSON.parse(body) : null;
    }

    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    if (!RETRYABLE_STATUSES.has(response.status) || attempt === 2) throw error;

    const retryAfter = retryAfterMilliseconds(response.headers.get('Retry-After'));
    await delay(retryAfter ?? 500 * (2 ** attempt));
  }

  throw new Error('Request exhausted retries without a response.');
}

function normalizeCandle(open, high, low, close, volume = null) {
  const candle = {
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
  };
  if (!Object.values(candle).every(Number.isFinite)) {
    throw new Error('Exchange returned invalid candle prices.');
  }
  const parsedVolume = volume === null || volume === undefined ? null : Number(volume);
  return {
    ...candle,
    volume: Number.isFinite(parsedVolume) ? parsedVolume : null,
  };
}

function ensureRows(rows, message) {
  if (!Array.isArray(rows)) throw new Error(message);
  return rows;
}

export async function fetchDailyKijunCandles(market, asOfMs, fetchImplementation = fetch) {
  if (market.provider === 'binance-spot' || market.provider === 'binance-futures') {
    const endpoint = market.provider === 'binance-spot'
      ? 'https://api.binance.com/api/v3/klines'
      : 'https://fapi.binance.com/fapi/v1/klines';
    const candles = ensureRows(await requestJson(`${endpoint}?${new URLSearchParams({
      symbol: market.instrument,
      interval: '1d',
      limit: String(KLINE_LIMIT),
    })}`, {}, fetchImplementation), 'Binance returned invalid daily candles.');
    return candles
      .filter((candle) => Array.isArray(candle) && Number(candle[6]) < asOfMs)
      .sort((left, right) => Number(left[0]) - Number(right[0]))
      .map((candle) => normalizeCandle(candle[1], candle[2], candle[3], candle[4], candle[7] ?? candle[5]));
  }

  if (market.provider === 'okx') {
    const result = await requestJson(`https://www.okx.com/api/v5/market/history-candles?${new URLSearchParams({
      instId: market.instrument,
      bar: '1Dutc',
      limit: String(KLINE_LIMIT),
    })}`, {}, fetchImplementation);
    if (result.code !== '0') throw new Error('OKX returned an unsuccessful candle response.');
    return ensureRows(result.data, 'OKX returned invalid daily candles.')
      .filter((candle) => (
        String(candle[8]) === '1'
        && Number(candle[0]) + DAY_MILLISECONDS <= asOfMs
      ))
      .sort((left, right) => Number(left[0]) - Number(right[0]))
      .map((candle) => normalizeCandle(candle[1], candle[2], candle[3], candle[4], candle[7] ?? candle[5]));
  }

  if (market.provider === 'coinbase') {
    const params = new URLSearchParams({
      granularity: '86400',
      start: new Date(asOfMs - KLINE_LIMIT * DAY_MILLISECONDS).toISOString(),
      end: new Date(asOfMs).toISOString(),
    });
    const candles = ensureRows(await requestJson(
      `https://api.exchange.coinbase.com/products/${encodeURIComponent(market.instrument)}/candles?${params}`,
      {},
      fetchImplementation,
    ), 'Coinbase returned invalid daily candles.');
    return candles
      .filter((candle) => Number(candle[0]) + DAY_MILLISECONDS / 1000 <= asOfMs / 1000)
      .sort((left, right) => Number(left[0]) - Number(right[0]))
      .map((candle) => normalizeCandle(candle[3], candle[2], candle[1], candle[4], candle[5]));
  }

  if (market.provider === 'hyperliquid') {
    const candles = ensureRows(await requestJson('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'candleSnapshot',
        req: {
          coin: market.symbol,
          interval: '1d',
          startTime: asOfMs - KLINE_LIMIT * DAY_MILLISECONDS,
          endTime: asOfMs,
        },
      }),
    }, fetchImplementation), 'Hyperliquid returned invalid daily candles.');
    return candles
      .filter((candle) => Number(candle.t) + DAY_MILLISECONDS <= asOfMs)
      .sort((left, right) => Number(left.t) - Number(right.t))
      .map((candle) => normalizeCandle(candle.o, candle.h, candle.l, candle.c, candle.v));
  }

  throw new Error(`Unsupported Kijun data provider: ${market.provider}`);
}

function errorCode(error) {
  return Number.isInteger(error.status) ? `http_${error.status}` : 'source_error';
}

export async function scanMarket(market, asOfMs, fetchImplementation = fetch) {
  try {
    const candles = await fetchDailyKijunCandles(market, asOfMs, fetchImplementation);
    const kijunValue = calculateKijun(candles);
    if (kijunValue === null) {
      return { status: 'unavailable', error_code: 'insufficient_history' };
    }

    const latestCandle = candles[candles.length - 1];
    const previousCandle = candles.length >= 2 ? candles[candles.length - 2] : null;
    const volumeChange24h = previousCandle
      && Number.isFinite(latestCandle.volume)
      && Number.isFinite(previousCandle.volume)
      && previousCandle.volume > 0
      ? ((latestCandle.volume - previousCandle.volume) / previousCandle.volume) * 100
      : null;
    const screenerMetrics = computeDailyScreenerMetrics(candles, kijunValue);

    return {
      status: isBullishKijunCross(candles) ? 'yes' : 'no',
      is_ignition: isKijunIgnitionCandle(candles),
      kijun_value: kijunValue,
      candle_open: latestCandle.open,
      candle_low: latestCandle.low,
      candle_close: latestCandle.close,
      volume_change_24h: volumeChange24h,
      _return14d: screenerMetrics.return14d,
      dist_kijun_pct: screenerMetrics.dist_kijun_pct,
      atr_ratio_14_60: screenerMetrics.atr_ratio_14_60,
      range_30d_pct: screenerMetrics.range_30d_pct,
      pos_60d_pct: screenerMetrics.pos_60d_pct,
      cmf_14: screenerMetrics.cmf_14,
      error_code: null,
    };
  } catch (error) {
    return { status: 'unavailable', error_code: errorCode(error) };
  }
}

export async function scanMarkets(markets, asOfMs, {
  concurrency = SCAN_CONCURRENCY,
  fetchImplementation = fetch,
} = {}) {
  const uniqueMarkets = [...new Map(markets.map((market) => [
    `${market.provider}:${market.instrument}`,
    market,
  ])).values()];
  const results = new Array(uniqueMarkets.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), uniqueMarkets.length);

  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < uniqueMarkets.length) {
      const index = nextIndex;
      nextIndex += 1;
      const market = uniqueMarkets[index];
      const result = await scanMarket(market, asOfMs, fetchImplementation);
      if (result.status === 'unavailable') {
        console.error(`Kijun data unavailable for ${market.provider}:${market.instrument} (${result.error_code}).`);
      }
      results[index] = { ...market, ...result };
    }
  }));

  const btcReference = results.find(
    (item) => item?.provider === 'binance-spot' && item?.instrument === 'BTCUSDT' && Number.isFinite(item._return14d),
  ) ?? results.find(
    (item) => String(item?.symbol || '').trim().toUpperCase() === 'BTC' && Number.isFinite(item?._return14d),
  );
  const btcReturn14d = Number.isFinite(btcReference?._return14d) ? btcReference._return14d : null;

  return results.map((item) => {
    const { _return14d, ...rest } = item;
    if (rest.status === 'unavailable') return rest;
    const rsBtc14d = Number.isFinite(_return14d) && Number.isFinite(btcReturn14d)
      ? _return14d - btcReturn14d
      : null;
    return {
      ...rest,
      rs_btc_14d: rsBtc14d,
    };
  });
}

function getSupabaseCredentials() {
  const secretsPath = fileURLToPath(new URL('../.kijun-secrets.json', import.meta.url));
  let localSecrets = {};
  try {
    localSecrets = JSON.parse(readFileSync(secretsPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const url = (process.env.SUPABASE_URL || localSecrets.SUPABASE_URL)?.replace(/\/+$/, '');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    || localSecrets.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error(
      'Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment variables or .kijun-secrets.json.',
    );
  }
  return { url, serviceRoleKey };
}

function supabaseHeaders(serviceRoleKey, extraHeaders = {}) {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
    ...extraHeaders,
  };
}

async function supabaseRequest(url, serviceRoleKey, path, options = {}, fetchImplementation = fetch) {
  return requestJson(`${url}/rest/v1/${path}`, {
    ...options,
    headers: supabaseHeaders(serviceRoleKey, options.headers),
  }, fetchImplementation);
}

export async function fetchWatchlistMarkets(url, serviceRoleKey, fetchImplementation = fetch) {
  const markets = [];
  for (let offset = 0; ; offset += MARKET_PAGE_SIZE) {
    const params = new URLSearchParams({
      select: 'provider,instrument,symbol',
      order: 'provider.asc,instrument.asc',
    });
    const page = ensureRows(await supabaseRequest(
      url,
      serviceRoleKey,
      `watchlist_coins?${params}`,
      {
        headers: {
          Range: `${offset}-${offset + MARKET_PAGE_SIZE - 1}`,
          'Range-Unit': 'items',
        },
      },
      fetchImplementation,
    ), 'Supabase returned invalid watchlist markets.');
    markets.push(...page);
    if (page.length < MARKET_PAGE_SIZE) break;
  }

  const uniqueMarkets = new Map();
  for (const market of markets) {
    if (!ALLOWED_PROVIDERS.has(market.provider) || !market.instrument || !market.symbol) {
      throw new Error('Watchlist contains a market with unsupported Kijun metadata.');
    }
    uniqueMarkets.set(`${market.provider}:${market.instrument}`, market);
  }
  return [...uniqueMarkets.values()];
}

async function fetchCurrentMarketUniverse(fetchImplementation) {
  return fetchMarketUniverse(async (url, options) => {
    const data = await requestJson(url, options, fetchImplementation);
    return {
      ok: true,
      status: 200,
      json: async () => data,
    };
  });
}

async function fetchAllScanMarkets(url, serviceRoleKey, fetchImplementation) {
  const [catalogMarkets, watchlistMarkets] = await Promise.all([
    fetchCurrentMarketUniverse(fetchImplementation),
    fetchWatchlistMarkets(url, serviceRoleKey, fetchImplementation),
  ]);
  const markets = new Map();
  for (const market of [...catalogMarkets, ...watchlistMarkets]) {
    const key = `${market.provider}:${market.instrument}`;
    if (!markets.has(key)) markets.set(key, market);
  }
  return [...markets.values()];
}

async function startScanRun(
  url,
  serviceRoleKey,
  candleCloseAt,
  expectedCount,
  startedAt,
  fetchImplementation,
) {
  const params = new URLSearchParams({ on_conflict: 'candle_close_at' });
  const result = await supabaseRequest(
    url,
    serviceRoleKey,
    `kijun_scan_runs?${params}`,
    {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify([{
        candle_close_at: candleCloseAt,
        status: 'running',
        expected_count: expectedCount,
        success_count: 0,
        unavailable_count: 0,
        error_code: null,
        started_at: startedAt,
        completed_at: null,
      }]),
    },
    fetchImplementation,
  );
  if (!Array.isArray(result) || !result[0]?.id) {
    throw new Error('Supabase did not return the Kijun scan run ID.');
  }
  return result[0];
}

async function updateScanRun(url, serviceRoleKey, runId, update, fetchImplementation) {
  const params = new URLSearchParams({ id: `eq.${runId}` });
  await supabaseRequest(url, serviceRoleKey, `kijun_scan_runs?${params}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify(update),
  }, fetchImplementation);
}

async function deleteRunSignals(url, serviceRoleKey, runId, fetchImplementation) {
  const params = new URLSearchParams({ run_id: `eq.${runId}` });
  await supabaseRequest(url, serviceRoleKey, `market_kijun_signals?${params}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  }, fetchImplementation);
}

async function writeSignals(url, serviceRoleKey, runId, results, fetchImplementation) {
  let includeScreenerColumns = true;
  for (let offset = 0; offset < results.length; offset += SIGNAL_BATCH_SIZE) {
    const slice = results.slice(offset, offset + SIGNAL_BATCH_SIZE);
    const buildRows = (withScreener) => slice.map((result) => ({
      run_id: runId,
      provider: result.provider,
      instrument: result.instrument,
      status: result.status,
      kijun_value: result.kijun_value ?? null,
      candle_open: result.candle_open ?? null,
      candle_low: result.candle_low ?? null,
      candle_close: result.candle_close ?? null,
      volume_change_24h: result.volume_change_24h ?? null,
      is_ignition: result.is_ignition ?? null,
      ...(withScreener ? {
        rs_btc_14d: result.rs_btc_14d ?? null,
        dist_kijun_pct: result.dist_kijun_pct ?? null,
        atr_ratio_14_60: result.atr_ratio_14_60 ?? null,
        range_30d_pct: result.range_30d_pct ?? null,
        pos_60d_pct: result.pos_60d_pct ?? null,
        cmf_14: result.cmf_14 ?? null,
      } : {}),
      error_code: result.error_code,
    }));
    const params = new URLSearchParams({ on_conflict: 'run_id,provider,instrument' });
    try {
      await supabaseRequest(url, serviceRoleKey, `market_kijun_signals?${params}`, {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(buildRows(includeScreenerColumns)),
      }, fetchImplementation);
    } catch (error) {
      if (includeScreenerColumns && error?.status === 400) {
        includeScreenerColumns = false;
        await supabaseRequest(url, serviceRoleKey, `market_kijun_signals?${params}`, {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(buildRows(false)),
        }, fetchImplementation);
      } else {
        throw error;
      }
    }
  }
}

async function pruneOldRuns(url, serviceRoleKey, asOfMs, fetchImplementation) {
  const cutoff = new Date(asOfMs - RETENTION_DAYS * DAY_MILLISECONDS).toISOString();
  const params = new URLSearchParams({ candle_close_at: `lt.${cutoff}` });
  await supabaseRequest(url, serviceRoleKey, `kijun_scan_runs?${params}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  }, fetchImplementation);
}

async function findExistingRun(url, serviceRoleKey, candleCloseAt, fetchImplementation) {
  const params = new URLSearchParams({
    select: 'id,status,expected_count,unavailable_count',
    candle_close_at: `eq.${candleCloseAt}`,
    limit: '1',
  });
  const runs = ensureRows(await supabaseRequest(
    url,
    serviceRoleKey,
    `kijun_scan_runs?${params}`,
    {},
    fetchImplementation,
  ), 'Supabase returned invalid Kijun scan runs.');
  return runs[0] || null;
}

export async function runDailyKijunScan({
  url,
  serviceRoleKey,
  asOfMs = Date.now(),
  force = false,
  fetchImplementation = fetch,
}) {
  const candleCloseAt = new Date(Math.floor(asOfMs / DAY_MILLISECONDS) * DAY_MILLISECONDS).toISOString();
  if (!force) {
    const existingRun = await findExistingRun(
      url,
      serviceRoleKey,
      candleCloseAt,
      fetchImplementation,
    );
    if (existingRun?.status === 'completed') {
      return {
        runId: existingRun.id,
        candleCloseAt,
        total: existingRun.expected_count,
        unavailable: existingRun.unavailable_count,
        skipped: true,
      };
    }
  }

  const markets = await fetchAllScanMarkets(url, serviceRoleKey, fetchImplementation);
  if (!markets.length) throw new Error('No exchange catalog or watchlist markets are available to scan.');

  const startedAt = new Date(asOfMs).toISOString();
  const run = await startScanRun(
    url,
    serviceRoleKey,
    candleCloseAt,
    markets.length,
    startedAt,
    fetchImplementation,
  );
  let scanResult;

  try {
    await deleteRunSignals(url, serviceRoleKey, run.id, fetchImplementation);
    const results = await scanMarkets(markets, asOfMs, { fetchImplementation });
    await writeSignals(url, serviceRoleKey, run.id, results, fetchImplementation);

    const unavailableCount = results.filter((result) => result.status === 'unavailable').length;
    await updateScanRun(url, serviceRoleKey, run.id, {
      status: unavailableCount ? 'partial' : 'completed',
      expected_count: results.length,
      success_count: results.length - unavailableCount,
      unavailable_count: unavailableCount,
      completed_at: new Date().toISOString(),
      error_code: null,
    }, fetchImplementation);
    scanResult = {
      runId: run.id,
      candleCloseAt,
      total: results.length,
      unavailable: unavailableCount,
      skipped: false,
    };
  } catch (error) {
    try {
      await updateScanRun(url, serviceRoleKey, run.id, {
        status: 'failed',
        completed_at: new Date().toISOString(),
        error_code: 'scan_failed',
      }, fetchImplementation);
    } catch (statusError) {
      console.error(`Unable to mark Kijun scan ${run.id} as failed:`, statusError);
    }
    throw error;
  }

  await pruneOldRuns(url, serviceRoleKey, asOfMs, fetchImplementation);
  return scanResult;
}

async function main() {
  const { url, serviceRoleKey } = getSupabaseCredentials();
  const result = await runDailyKijunScan({
    url,
    serviceRoleKey,
    force: process.argv.includes('--force'),
  });
  if (result.skipped) {
    console.log(`Kijun snapshot for ${result.candleCloseAt} already exists; skipping this run.`);
    return;
  }
  console.log(
    `Kijun scan ${result.runId}: ${result.total - result.unavailable}/${result.total} markets available for ${result.candleCloseAt}.`,
  );
  if (result.unavailable) {
    throw new Error(`${result.unavailable} market(s) have unavailable Kijun data.`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error('Daily Kijun scan failed:', error);
    process.exitCode = 1;
  });
}
