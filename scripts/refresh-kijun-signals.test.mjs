import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fetchDailyKijunCandles,
  fetchWatchlistMarkets,
  runDailyKijunScan,
  scanMarket,
  scanMarkets,
} from './refresh-kijun-signals.mjs';

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

function makeBinanceCandle(day, { open = '100', high = '110', low = '90', close = '100' } = {}) {
  return [
    day * DAY_MILLISECONDS,
    open,
    high,
    low,
    close,
    '1',
    (day + 1) * DAY_MILLISECONDS - 1,
  ];
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('excludes the open Binance daily candle and sorts closed candles oldest first', async () => {
  const asOfMs = 26 * DAY_MILLISECONDS + 1;
  const rows = Array.from({ length: 27 }, (_, day) => makeBinanceCandle(day));
  rows[25] = makeBinanceCandle(25, { low: '99', close: '101', open: '100' });
  rows.reverse();
  let requestedUrl = '';
  const fetchImplementation = async (url) => {
    requestedUrl = url;
    return jsonResponse(rows);
  };

  const candles = await fetchDailyKijunCandles({
    provider: 'binance-spot',
    instrument: 'BTCUSDT',
  }, asOfMs, fetchImplementation);

  assert.match(requestedUrl, /interval=1d/);
  assert.equal(candles.length, 26);
  assert.equal(candles[0].open, 100);
  assert.equal(candles.at(-1).close, 101);
});

test('uses exchange-specific daily candle field layouts', async () => {
  const asOfMs = 26 * DAY_MILLISECONDS + 1;
  const providerFixtures = [
    {
      market: { provider: 'okx', instrument: 'BTC-USDT' },
      body: { code: '0', data: [[String(25 * DAY_MILLISECONDS), '100', '110', '90', '101', '1', '1', '1', '1']] },
    },
    {
      market: { provider: 'coinbase', instrument: 'BTC-USD' },
      body: [[25 * 86400, '90', '110', '100', '101', '1']],
    },
    {
      market: { provider: 'hyperliquid', instrument: 'BTC', symbol: 'BTC' },
      body: [{ t: 25 * DAY_MILLISECONDS, o: '100', h: '110', l: '90', c: '101' }],
    },
  ];

  for (const { market, body } of providerFixtures) {
    const candles = await fetchDailyKijunCandles(market, asOfMs, async () => jsonResponse(body));
    const { open, high, low, close } = candles[0];
    assert.deepEqual({ open, high, low, close }, { open: 100, high: 110, low: 90, close: 101 });
  }
});

test('scans each unique market once and applies the green-candle condition', async () => {
  const asOfMs = 26 * DAY_MILLISECONDS + 1;
  const rows = Array.from({ length: 27 }, (_, day) => makeBinanceCandle(day));
  rows[25] = makeBinanceCandle(25, { low: '99', close: '101', open: '100' });
  const calls = [];
  const fetchImplementation = async (url) => {
    calls.push(url);
    return jsonResponse(rows);
  };
  const market = { provider: 'binance-spot', instrument: 'BTCUSDT', symbol: 'BTC' };

  const results = await scanMarkets([market, market], asOfMs, { fetchImplementation });

  assert.equal(calls.length, 1);
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'yes');
  assert.equal(results[0].kijun_value, 100);
});

test('reports individual market failures as unavailable', async () => {
  const result = await scanMarket({
    provider: 'binance-spot',
    instrument: 'UNKNOWNUSDT',
  }, Date.now(), async () => jsonResponse({ code: -1121 }, 400));

  assert.equal(result.status, 'unavailable');
  assert.equal(result.error_code, 'http_400');
});

test('paginates watchlist market reads beyond Supabase page limits', async () => {
  const firstPage = Array.from({ length: 500 }, (_, index) => ({
    provider: 'binance-spot',
    instrument: `ASSET${index}USDT`,
    symbol: `ASSET${index}`,
  }));
  const secondPage = [{
    provider: 'binance-spot',
    instrument: 'LASTUSDT',
    symbol: 'LAST',
  }];
  const requestedRanges = [];
  let pageIndex = 0;
  const markets = await fetchWatchlistMarkets(
    'https://supabase.example',
    'test-key',
    async (_input, options) => {
      requestedRanges.push(options.headers.Range);
      return jsonResponse(pageIndex++ === 0 ? firstPage : secondPage);
    },
  );

  assert.equal(markets.length, 501);
  assert.deepEqual(requestedRanges, ['0-499', '500-999']);
});

test('writes a completed snapshot for the exchange catalog and saved watchlist markets', async () => {
  const asOfMs = 26 * DAY_MILLISECONDS + 1;
  const candleRows = Array.from({ length: 26 }, (_, day) => makeBinanceCandle(day));
  candleRows[25] = makeBinanceCandle(25, { low: '99', close: '101', open: '100' });
  const hyperliquidCandles = Array.from({ length: 26 }, (_, day) => ({
    t: day * DAY_MILLISECONDS,
    o: '100',
    h: '110',
    l: day === 25 ? '99' : '90',
    c: day === 25 ? '101' : '100',
  }));
  const savedMarkets = [
    { provider: 'binance-spot', instrument: 'BTCUSDT', symbol: 'BTC' },
    { provider: 'binance-futures', instrument: 'BNBUSDT', symbol: 'BNB' },
  ];
  const binanceInfo = {
    symbols: [
      { baseAsset: 'BTC', quoteAsset: 'USDT', symbol: 'BTCUSDT', status: 'TRADING', isSpotTradingAllowed: true },
      { baseAsset: 'ETH', quoteAsset: 'USDT', symbol: 'ETHUSDT', status: 'TRADING', isSpotTradingAllowed: true },
    ],
  };
  const hyperliquidInfo = [{ universe: [{ name: 'BTC' }, { name: 'PERP_ONLY' }] }, []];
  const requests = [];
  let insertedSignals;
  let completedRun;

  const fetchImplementation = async (input, options = {}) => {
    const url = new URL(input);
    requests.push({ url, options });
    const body = options.body ? JSON.parse(options.body) : null;

    if (url.pathname.endsWith('/kijun_scan_runs') && !options.method) {
      return jsonResponse([]);
    }
    if (url.pathname.endsWith('/watchlist_coins')) return jsonResponse(savedMarkets);
    if (url.pathname.endsWith('/exchangeInfo')) return jsonResponse(binanceInfo);
    if (body?.type === 'metaAndAssetCtxs') return jsonResponse(hyperliquidInfo);
    if (body?.type === 'candleSnapshot') return jsonResponse(hyperliquidCandles);
    if (url.pathname.endsWith('/klines')) return jsonResponse(candleRows);
    if (url.pathname.endsWith('/kijun_scan_runs') && options.method === 'POST') {
      return jsonResponse([{ id: 'run-1' }]);
    }
    if (url.pathname.endsWith('/market_kijun_signals') && options.method === 'POST') {
      insertedSignals = JSON.parse(options.body);
      return new Response(null, { status: 201 });
    }
    if (url.pathname.endsWith('/kijun_scan_runs') && options.method === 'PATCH') {
      completedRun = JSON.parse(options.body);
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 204 });
  };

  const result = await runDailyKijunScan({
    url: 'https://supabase.example',
    serviceRoleKey: 'test-key',
    asOfMs,
    fetchImplementation,
  });

  assert.equal(result.total, 4);
  assert.equal(result.unavailable, 0);
  assert.equal(insertedSignals.length, 4);
  assert.deepEqual(new Set(insertedSignals.map(({ provider, instrument }) => `${provider}:${instrument}`)), new Set([
    'binance-spot:BTCUSDT',
    'binance-spot:ETHUSDT',
    'hyperliquid:PERP_ONLY-USD',
    'binance-futures:BNBUSDT',
  ]));
  assert.ok(insertedSignals.every(({ status }) => status === 'yes'));
  assert.equal(completedRun.status, 'completed');
  assert.ok(requests.some(({ url, options }) => (
    url.pathname.endsWith('/kijun_scan_runs') && options.method === 'DELETE'
  )));
});

test('skips repeated startup scans when today already has a saved snapshot', async () => {
  const asOfMs = 26 * DAY_MILLISECONDS + 1;
  const requests = [];
  const result = await runDailyKijunScan({
    url: 'https://supabase.example',
    serviceRoleKey: 'test-key',
    asOfMs,
    fetchImplementation: async (input) => {
      const url = new URL(input);
      requests.push(url);
      return jsonResponse([{
        id: 'existing-run',
        status: 'completed',
        expected_count: 3,
        unavailable_count: 0,
      }]);
    },
  });

  assert.equal(result.skipped, true);
  assert.equal(result.total, 3);
  assert.equal(requests.length, 1);
  assert.match(requests[0].search, /candle_close_at=eq/);
});
