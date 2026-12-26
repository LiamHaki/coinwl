import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignDerivativesSeriesToCandles,
  bucketOrderbookDepth,
  fetchDerivativesDirect,
  fetchDerivativesWithFallback,
  hasUsableDerivativesData,
  normalizeDerivativesSymbol,
} from './derivativesClient.js';

function makeJsonResponse(data, { ok = true, status = 200, contentType = 'application/json' } = {}) {
  return {
    ok,
    status,
    headers: {
      get: (name) => (String(name).toLowerCase() === 'content-type' ? contentType : null),
    },
    json: async () => data,
  };
}

test('normalizeDerivativesSymbol cleans exchange quote suffixes and k/1000 prefixes', () => {
  assert.equal(normalizeDerivativesSymbol('BATUSDT'), 'BAT');
  assert.equal(normalizeDerivativesSymbol('sol-usd'), 'SOL');
  assert.equal(normalizeDerivativesSymbol('kPEPE'), 'PEPE');
  assert.equal(normalizeDerivativesSymbol('1000SHIBUSDT'), 'SHIB');
  assert.equal(normalizeDerivativesSymbol(''), '');
});

test('bucketOrderbookDepth computes ±5% / ±10% ratios and identifies top Bid/Ask walls', () => {
  assert.equal(bucketOrderbookDepth([], [], 0), null);

  const mid = 100;
  const bids = [
    ['98', '100'],
    ['96', '300'],
    ['92', '50'],
    ['80', '999'],
  ];
  const asks = [
    ['102', '100'],
    ['104', '200'],
    ['108', '50'],
    ['125', '999'],
  ];

  const ob = bucketOrderbookDepth(bids, asks, mid, { rangePct: 0.10, bucketsPerSide: 20 });
  assert.ok(ob);
  assert.equal(ob.bidUsd5Pct, 9800 + 28800);
  assert.equal(ob.askUsd5Pct, 10200 + 20800);
  assert.equal(ob.bidUsd10Pct, 9800 + 28800 + 4600);
  assert.equal(ob.askUsd10Pct, 10200 + 20800 + 5400);
  assert.ok(ob.bidRatio5Pct > 0.5);
  assert.ok(ob.topBidWall && Math.abs(ob.topBidWall.usd - 28800) < 1);
  assert.ok(ob.topAskWall && Math.abs(ob.topAskWall.usd - 20800) < 1);
});

test('alignDerivativesSeriesToCandles averages 8h funding rates onto 1d candles cleanly', () => {
  const day1 = 1798156800; // 00:00 UTC
  const day2 = day1 + 86400;
  const candles = [
    { time: day1, close: 1 },
    { time: day2, close: 1.1 },
  ];
  const funding = [
    { time: day1 + 1, rate: 0.0001 },
    { time: day1 + 28800, rate: -0.0002 },
    { time: day1 + 57600, rate: -0.0008 },
    { time: day2, rate: 0.0003 },
    { time: day2 + 86400 + 100, rate: 0.0009 }, // outside last candle range
  ];

  const aligned = alignDerivativesSeriesToCandles(funding, candles, { valueKey: 'rate', agg: 'avg' });
  assert.equal(aligned.length, 2);
  assert.equal(aligned[0].time, day1);
  assert.ok(Math.abs(aligned[0].rate - ((0.0001 - 0.0002 - 0.0008) / 3)) < 1e-12);
  assert.equal(aligned[1].time, day2);
  assert.ok(Math.abs(aligned[1].rate - 0.0003) < 1e-12);
});

test('alignDerivativesSeriesToCandles preserves exact 4h timestamps and uses last for 1w OI', () => {
  const t0 = 1798156800;
  const fourHourCandles = [
    { time: t0, close: 10 },
    { time: t0 + 14400, close: 11 },
    { time: t0 + 28800, close: 12 },
  ];
  const oi4h = [
    { time: t0, oiUsd: 100 },
    { time: t0 + 14400, oiUsd: 150 },
    { time: t0 + 28800, oiUsd: 200 },
  ];
  const aligned4h = alignDerivativesSeriesToCandles(oi4h, fourHourCandles, { valueKey: 'oiUsd', agg: 'last' });
  assert.deepEqual(aligned4h, oi4h);

  const weeklyCandles = [
    { time: t0, close: 10 },
    { time: t0 + 7 * 86400, close: 12 },
  ];
  const oiWeekly = [
    { time: t0 + 86400, oiUsd: 100 },
    { time: t0 + 3 * 86400, oiUsd: 250 },
    { time: t0 + 7 * 86400, oiUsd: 300 },
  ];
  const alignedW = alignDerivativesSeriesToCandles(oiWeekly, weeklyCandles, { valueKey: 'oiUsd', agg: 'last' });
  assert.equal(alignedW.length, 2);
  assert.equal(alignedW[0].time, t0);
  assert.equal(alignedW[0].oiUsd, 250);
  assert.equal(alignedW[1].time, t0 + 7 * 86400);
  assert.equal(alignedW[1].oiUsd, 300);
});

test('fetchDerivativesDirect sends no custom headers, falls back to 1000-prefix, and dedupes', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.includes('/fapi/v1/klines?symbol=PEPEUSDT')) {
      return makeJsonResponse({ msg: 'Invalid symbol' }, { ok: false, status: 400 });
    }
    if (url.includes('/fapi/v1/klines?symbol=1000PEPEUSDT')) {
      return makeJsonResponse([
        [1798156800000, '1', '2', '0.5', '1.5', '10', 0, '100', 0, 0, '60'],
        [1798156800000, '1', '2', '0.5', '1.6', '12', 0, '120', 0, 0, '70'],
      ]);
    }
    if (url.includes('/futures/data/openInterestHist?symbol=1000PEPEUSDT')) {
      return makeJsonResponse([
        { timestamp: 1798243200000, sumOpenInterestValue: '2000', sumOpenInterest: '100' },
        { timestamp: 1798156800000, sumOpenInterestValue: '1500', sumOpenInterest: '90' },
        { timestamp: 1798156800000, sumOpenInterestValue: '1600', sumOpenInterest: '95' },
      ]);
    }
    if (url.includes('/fapi/v1/fundingRate?symbol=1000PEPEUSDT')) {
      return makeJsonResponse([
        { fundingTime: 1798243200001, fundingRate: '0.0001' },
        { fundingTime: 1798156800001, fundingRate: '-0.0002' },
      ]);
    }
    if (url.includes('/api/v3/depth?symbol=PEPEUSDT')) {
      return makeJsonResponse({
        bids: [['99', '10']],
        asks: [['101', '10']],
      });
    }
    return makeJsonResponse({}, { ok: false, status: 404 });
  };

  const data = await fetchDerivativesDirect('PEPE', '1d', { fetchImpl });
  assert.ok(hasUsableDerivativesData(data));
  assert.equal(data.futuresSymbol, '1000PEPEUSDT');
  assert.equal(data.perpCandles.length, 1);
  assert.equal(data.perpCandles[0].close, 1.6);
  assert.equal(data.openInterest.length, 2);
  assert.equal(data.openInterest[0].oiUsd, 1600);
  assert.equal(data.openInterest[1].oiUsd, 2000);
  assert.equal(data.fundingRates.length, 2);
  assert.equal(data.fundingRates[0].rate, -0.0002);
  assert.ok(data.orderbook);

  for (const call of calls) {
    assert.equal(call.options?.headers, undefined, `Unexpected headers on ${call.url}`);
  }
});

test('fetchDerivativesWithFallback skips /api/derivatives when direct succeeds and falls back when empty', async () => {
  const directUrls = [];
  const directOkFetch = async (url) => {
    directUrls.push(url);
    if (url.includes('/fapi/v1/klines')) {
      return makeJsonResponse([[1798156800000, '1', '2', '0.5', '1.5', '10', 0, '100', 0, 0, '60']]);
    }
    if (url.includes('/openInterestHist')) {
      return makeJsonResponse([{ timestamp: 1798156800000, sumOpenInterestValue: '5000', sumOpenInterest: '50' }]);
    }
    if (url.includes('/fundingRate')) {
      return makeJsonResponse([{ fundingTime: 1798156800001, fundingRate: '0.0001' }]);
    }
    if (url.includes('/depth')) {
      return makeJsonResponse({ bids: [['99', '10']], asks: [['101', '10']] });
    }
    return makeJsonResponse({}, { ok: false, status: 500 });
  };

  const okData = await fetchDerivativesWithFallback('BAT', '1d', { fetchImpl: directOkFetch });
  assert.ok(hasUsableDerivativesData(okData));
  assert.equal(directUrls.some((u) => u.startsWith('/api/derivatives')), false);

  const fallbackUrls = [];
  const fallbackFetch = async (url) => {
    fallbackUrls.push(url);
    if (url.startsWith('/api/derivatives')) {
      return makeJsonResponse({
        symbol: 'BAT',
        futuresSymbol: 'BATUSDT',
        spotSymbol: 'BATUSDT',
        timeframe: '1d',
        perpCandles: [],
        openInterest: [{ time: 1798156800, oiUsd: 3631431, oiContracts: 51526668 }],
        fundingRates: [],
        orderbook: null,
        coinglassUrl: 'https://www.coinglass.com/pro/futures/LiquidationHeatMap?coin=BAT',
      });
    }
    return makeJsonResponse({}, { ok: false, status: 451 });
  };

  const fbData = await fetchDerivativesWithFallback('BAT', '1d', { fetchImpl: fallbackFetch });
  assert.equal(fallbackUrls.some((u) => u.startsWith('/api/derivatives')), true);
  assert.equal(fbData.openInterest.length, 1);
  assert.equal(fbData.openInterest[0].oiUsd, 3631431);
});
