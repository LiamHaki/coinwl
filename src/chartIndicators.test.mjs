import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFutureTimestamps,
  buildOrderFlowSummarySnapshot,
  computeCVD,
  computeEstimatedLiquidationHeatmap,
  computeFootprintProfiles,
  computeIchimoku,
  computeSpotVsPerpCVD,
  computeVolumeDelta,
} from './chartIndicators.js';

function makeDailyCandles(count, startSec = 1700000000, stepSec = 86400) {
  return Array.from({ length: count }, (_, i) => {
    const close = 100 + i * 2 + (i % 3);
    return {
      time: startSec + i * stepSec,
      open: close - 1,
      high: close + 3,
      low: close - 2,
      close,
      volume: 1000 + i,
    };
  });
}

test('computeIchimoku returns empty arrays including chikou and cloud for empty input', () => {
  assert.deepEqual(computeIchimoku([]), {
    tenkan: [],
    kijun: [],
    senkouA: [],
    senkouB: [],
    chikou: [],
    cloud: [],
  });
});

test('computeIchimoku plots Chikou Span 26 bars back with exact close prices', () => {
  const candles = makeDailyCandles(100);
  const res = computeIchimoku(candles, 9, 26, 52);

  assert.equal(res.chikou.length, 100 - 26);
  assert.equal(res.chikou[0].time, candles[0].time);
  assert.equal(res.chikou[0].value, candles[26].close);
  assert.equal(res.chikou[res.chikou.length - 1].time, candles[73].time);
  assert.equal(res.chikou[res.chikou.length - 1].value, candles[99].close);
});

test('computeIchimoku extends Senkou A, Senkou B, and cloud 26 bars into the future', () => {
  const stepSec = 86400;
  const candles = makeDailyCandles(100, 1700000000, stepSec);
  const res = computeIchimoku(candles, 9, 26, 52);
  const lastCandleTime = candles[candles.length - 1].time;

  // Last projected cloud timestamp should be 26 * stepSec after last candle
  assert.equal(res.senkouA[res.senkouA.length - 1].time, lastCandleTime + 26 * stepSec);
  assert.equal(res.senkouB[res.senkouB.length - 1].time, lastCandleTime + 26 * stepSec);
  assert.equal(res.cloud[res.cloud.length - 1].time, lastCandleTime + 26 * stepSec);

  // Timestamps in senkouA, senkouB, and cloud must be strictly increasing
  for (const series of [res.senkouA, res.senkouB, res.cloud]) {
    for (let i = 1; i < series.length; i += 1) {
      assert.ok(series[i].time > series[i - 1].time);
    }
  }

  // Verify last cloud point matches latest candle Tenkan/Kijun midpoint and Senkou B midline
  const lastCloud = res.cloud[res.cloud.length - 1];
  const lastTenkan = res.tenkan[res.tenkan.length - 1].value;
  const lastKijun = res.kijun[res.kijun.length - 1].value;
  const expectedA = (lastTenkan + lastKijun) / 2;
  const slice52 = candles.slice(-52);
  const expectedB = (
    Math.max(...slice52.map((c) => c.high)) + Math.min(...slice52.map((c) => c.low))
  ) / 2;

  assert.equal(lastCloud.senkouA, expectedA);
  assert.equal(lastCloud.senkouB, expectedB);
  assert.equal(res.senkouA[res.senkouA.length - 1].value, expectedA);
  assert.equal(res.senkouB[res.senkouB.length - 1].value, expectedB);
});

test('buildFutureTimestamps generates strictly increasing daily, 4H, and monthly timestamps', () => {
  assert.deepEqual(buildFutureTimestamps([], 10), []);

  const daily = makeDailyCandles(5, 1700000000, 86400);
  const futureDaily = buildFutureTimestamps(daily, 3);
  assert.deepEqual(futureDaily, [
    daily[4].time + 86400,
    daily[4].time + 2 * 86400,
    daily[4].time + 3 * 86400,
  ]);

  const fourHour = makeDailyCandles(5, 1700000000, 14400);
  const future4h = buildFutureTimestamps(fourHour, 2);
  assert.deepEqual(future4h, [
    fourHour[4].time + 14400,
    fourHour[4].time + 2 * 14400,
  ]);

  const monthly = [
    { time: Math.floor(Date.UTC(2026, 9, 1) / 1000) },
    { time: Math.floor(Date.UTC(2026, 10, 1) / 1000) },
    { time: Math.floor(Date.UTC(2026, 11, 1) / 1000) },
  ];
  const futureMonthly = buildFutureTimestamps(monthly, 3);
  assert.deepEqual(futureMonthly, [
    Math.floor(Date.UTC(2027, 0, 1) / 1000),
    Math.floor(Date.UTC(2027, 1, 1) / 1000),
    Math.floor(Date.UTC(2027, 2, 1) / 1000),
  ]);
});

test('computeVolumeDelta, computeCVD, and computeSpotVsPerpCVD compute exact deltas and zero-based divergence', () => {
  const spot = [
    { time: 100, open: 10, high: 11, low: 9, close: 10.5, volume: 1000, takerBuyQuote: 600 }, // +200
    { time: 200, open: 10.5, high: 12, low: 10, close: 11, volume: 1000, takerBuyQuote: 700 }, // +400
    { time: 300, open: 11, high: 11.5, low: 10, close: 10.2, volume: 1000, takerBuyQuote: 300 }, // -400
  ];
  const perp = [
    { time: 100, open: 10, high: 11, low: 9, close: 10.5, volume: 2000, takerBuyQuote: 800 }, // -400
    { time: 200, open: 10.5, high: 12, low: 10, close: 11, volume: 2000, takerBuyQuote: 600 }, // -800
    { time: 300, open: 11, high: 11.5, low: 10, close: 10.2, volume: 2000, takerBuyQuote: 1200 }, // +400
  ];

  const deltas = computeVolumeDelta(spot);
  assert.deepEqual(deltas.map((p) => p.value), [200, 400, -400]);

  const cvd = computeCVD(spot);
  assert.deepEqual(cvd.map((p) => p.value), [200, 600, 200]);

  const sp = computeSpotVsPerpCVD(spot, perp, 300);
  assert.deepEqual(sp.spot.map((p) => p.value), [0, 400, 0]);
  assert.deepEqual(sp.perp.map((p) => p.value), [0, -800, -400]);
  assert.equal(sp.spotDeltaTotal, 0);
  assert.equal(sp.perpDeltaTotal, -400);
});

test('computeEstimatedLiquidationHeatmap and buildOrderFlowSummarySnapshot generate valid clusters and resonance payload', () => {
  const candles = makeDailyCandles(40).map((c) => ({ ...c, volume: 5000000, takerBuyQuote: 3100000 }));
  const oi = [
    { time: candles[0].time, oiUsd: 100_000_000 },
    { time: candles[candles.length - 1].time, oiUsd: 120_000_000 },
  ];
  const bands = computeEstimatedLiquidationHeatmap(candles, oi);
  assert.ok(bands.length > 0);
  assert.ok(bands.every((b) => b.intensity >= 0.15 && b.intensity <= 1 && b.priceHigh > b.priceLow));

  const snapshot = buildOrderFlowSummarySnapshot({
    candles,
    perpCandles: candles.map((c) => ({ ...c, takerBuyQuote: 2000000 })),
    derivativesData: {
      openInterest: oi,
      fundingRates: [{ time: candles[candles.length - 1].time, rate: 0.00015 }],
      orderbook: {
        bidRatio5Pct: 0.62,
        topBidWall: { price: 165, usd: 4500000 },
        topAskWall: { price: 195, usd: 3200000 },
      },
    },
    timeframe: '1d',
  });
  assert.ok(snapshot);
  assert.ok(snapshot.spotDeltaRecentUsd > 0);
  assert.ok(snapshot.perpDeltaRecentUsd < 0);
  assert.match(snapshot.cvdSignal, /bullish absorption/i);
  assert.equal(snapshot.oiLatestUsd, 120_000_000);
  assert.ok(snapshot.oiChange7dPct > 0);
  assert.equal(Math.round(snapshot.bidRatio5Pct), 62);
});

test('computeFootprintProfiles groups sub-candles cleanly, conserves Buy/Sell/Delta, and detects POC & imbalances', () => {
  assert.deepEqual(computeFootprintProfiles([], []), []);

  const parents = [
    { time: 1000, open: 100, high: 110, low: 100, close: 108, volume: 1000 },
  ];
  const subs = [
    // Heavy buy imbalance around 102-104 (POC)
    { time: 1000, open: 102, high: 104, low: 102, close: 104, volume: 600, takerBuyQuote: 520 },
    // Heavy sell imbalance around 108-110
    { time: 1300, open: 109, high: 110, low: 108, close: 108, volume: 400, takerBuyQuote: 60 },
  ];

  const profiles = computeFootprintProfiles(parents, subs, { rows: 10, parentStepSec: 3600 });
  assert.equal(profiles.length, 1);
  const p = profiles[0];
  assert.equal(p.rows.length, 10);
  assert.equal(p.hasBuySellSplit, true);

  const sumBuy = p.rows.reduce((s, r) => s + r.buy, 0);
  const sumSell = p.rows.reduce((s, r) => s + r.sell, 0);
  assert.ok(Math.abs(sumBuy - 580) < 1e-6);
  assert.ok(Math.abs(sumSell - 420) < 1e-6);
  assert.ok(Math.abs(p.delta - 160) < 1e-6);

  assert.equal(p.rows[p.pocIndex].isPoc, true);
  assert.ok(p.rows.some((r) => r.buyImbalance));
  assert.ok(p.rows.some((r) => r.sellImbalance));
});
