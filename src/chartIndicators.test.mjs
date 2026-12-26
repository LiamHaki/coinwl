import test from 'node:test';
import assert from 'node:assert/strict';
import { computeIchimoku } from './chartIndicators.js';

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
