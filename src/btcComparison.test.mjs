import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRelativePerformance } from './btcComparison.js';

const DAY = 86400;
const BASE_TIME = Math.floor(Date.UTC(2026, 10, 1) / 1000);

test('computeRelativePerformance rebases both series to 0% and computes spread accurately', () => {
  const coinCandles = [
    { time: BASE_TIME, close: 10 },
    { time: BASE_TIME + DAY, close: 12 },
    { time: BASE_TIME + 2 * DAY, close: 9 },
  ];
  const btcCandles = [
    { time: BASE_TIME, close: 100 },
    { time: BASE_TIME + DAY, close: 105 },
    { time: BASE_TIME + 2 * DAY, close: 110 },
  ];

  const result = computeRelativePerformance(coinCandles, btcCandles, { windowDays: null, isDaily: true });
  assert.ok(result);
  assert.equal(result.coinSeries[0].value, 0);
  assert.equal(result.btcSeries[0].value, 0);
  assert.ok(Math.abs(result.coinSeries[1].value - 20) < 1e-9);
  assert.ok(Math.abs(result.btcSeries[1].value - 5) < 1e-9);
  assert.ok(Math.abs(result.summary.coinPct - -10) < 1e-9);
  assert.ok(Math.abs(result.summary.btcPct - 10) < 1e-9);
  assert.ok(Math.abs(result.summary.spreadPct - -20) < 1e-9);
});

test('computeRelativePerformance slices to windowDays and rebases from window start', () => {
  const coinCandles = Array.from({ length: 40 }, (_, i) => ({
    time: BASE_TIME + i * DAY,
    close: i === 0 ? 1 : 10 + i,
  }));
  const btcCandles = Array.from({ length: 40 }, (_, i) => ({
    time: BASE_TIME + i * DAY,
    close: 100 + i,
  }));

  const result = computeRelativePerformance(coinCandles, btcCandles, { windowDays: 30, isDaily: true });
  assert.ok(result);
  assert.equal(result.points.length, 31);
  assert.equal(result.points[0].time, BASE_TIME + 9 * DAY);
  assert.equal(result.coinSeries[0].value, 0);
  assert.equal(result.btcSeries[0].value, 0);
});

test('computeRelativePerformance falls back to UTC day bucket for offset daily candles', () => {
  const coinCandles = [
    { time: BASE_TIME + 3600, close: 50 },
    { time: BASE_TIME + DAY + 3600, close: 55 },
  ];
  const btcCandles = [
    { time: BASE_TIME, close: 100 },
    { time: BASE_TIME + DAY, close: 102 },
  ];

  const result = computeRelativePerformance(coinCandles, btcCandles, { windowDays: null, isDaily: true });
  assert.ok(result);
  assert.equal(result.points.length, 2);
  assert.ok(Math.abs(result.summary.coinPct - 10) < 1e-9);
  assert.ok(Math.abs(result.summary.btcPct - 2) < 1e-9);
});

test('computeRelativePerformance returns null for short or unaligned arrays', () => {
  assert.equal(computeRelativePerformance([], [], { windowDays: 30 }), null);
  assert.equal(
    computeRelativePerformance(
      [{ time: BASE_TIME, close: 10 }],
      [{ time: BASE_TIME, close: 100 }],
      { windowDays: 30 },
    ),
    null,
  );
  assert.equal(
    computeRelativePerformance(
      [{ time: BASE_TIME, close: 10 }, { time: BASE_TIME + DAY, close: 11 }],
      [{ time: BASE_TIME + 10 * DAY, close: 100 }, { time: BASE_TIME + 11 * DAY, close: 105 }],
      { windowDays: 30, isDaily: true },
    ),
    null,
  );
});
