import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeAtrRatio,
  computeBoxPositionPct,
  computeCMF,
  computeDailyScreenerMetrics,
  computeDistKijunPct,
  computeRangePct,
  computeReturnPct,
  countActiveScreenerFilters,
  EMPTY_SCREENER_FILTERS,
  getActiveScreenerChips,
  matchesScreenerFilters,
} from './screener.js';

test('computeReturnPct and computeDistKijunPct match exact percentages', () => {
  const candles = Array.from({ length: 15 }, (_, i) => ({
    open: 100 + i,
    high: 105 + i,
    low: 95 + i,
    close: i === 0 ? 100 : i === 14 ? 125 : 100 + i,
    volume: 1000,
  }));
  assert.equal(computeReturnPct(candles, 14), 25);
  assert.equal(computeReturnPct(candles.slice(0, 10), 14), null);
  assert.equal(computeDistKijunPct(115, 100), 15);
  assert.equal(computeDistKijunPct(90, 100), -10);
  assert.equal(computeDistKijunPct(100, 0), null);
});

test('computeRangePct computes 30D box width percentage', () => {
  const candles = Array.from({ length: 30 }, (_, i) => ({
    open: 1.1,
    high: i === 12 ? 1.25 : 1.2,
    low: i === 3 ? 1.0 : 1.05,
    close: 1.15,
    volume: 500,
  }));
  assert.ok(Math.abs(computeRangePct(candles, 30) - 25) < 1e-9);
  assert.equal(computeRangePct(candles.slice(0, 29), 30), null);
});

test('computeBoxPositionPct locates close inside 60D range and clamps [0, 100]', () => {
  const candles = Array.from({ length: 60 }, (_, i) => ({
    open: 1.5,
    high: i === 10 ? 2.0 : 1.8,
    low: i === 5 ? 1.0 : 1.2,
    close: i === 59 ? 1.85 : 1.5,
    volume: 500,
  }));
  assert.ok(Math.abs(computeBoxPositionPct(candles, 60) - 85) < 1e-9);
  assert.equal(computeBoxPositionPct(candles.slice(0, 59), 60), null);
});

test('computeCMF rewards closes near high and penalizes upper-wick distribution candles', () => {
  // Single pattern repeated 14 times: High=110, Low=100, Close=108, Vol=1M => MFM=+0.6 => CMF=+0.6
  const accumCandles = Array.from({ length: 14 }, () => ({
    open: 101,
    high: 110,
    low: 100,
    close: 108,
    volume: 1_000_000,
  }));
  assert.ok(Math.abs(computeCMF(accumCandles, 14) - 0.6) < 1e-9);

  // Green candle (close 103 > open 101) but huge upper wick (high 120, low 100) => MFM = -0.7
  const distribCandles = Array.from({ length: 14 }, () => ({
    open: 101,
    high: 120,
    low: 100,
    close: 103,
    volume: 1_000_000,
  }));
  assert.ok(Math.abs(computeCMF(distribCandles, 14) - (-0.7)) < 1e-9);

  // Missing volume returns null safely
  const noVol = accumCandles.map((c) => ({ ...c, volume: null }));
  assert.equal(computeCMF(noVol, 14), null);
});

test('computeAtrRatio detects volatility contraction (< 1) when recent candles tighten', () => {
  const candles = [
    ...Array.from({ length: 50 }, () => ({ open: 100, high: 112, low: 88, close: 100, volume: 1000 })),
    ...Array.from({ length: 25 }, () => ({ open: 100, high: 102, low: 98, close: 100, volume: 1000 })),
  ];
  const ratio = computeAtrRatio(candles, 14, 60);
  assert.ok(Number.isFinite(ratio) && ratio < 0.5, `Expected compressed ATR ratio < 0.5, got ${ratio}`);

  const bundle = computeDailyScreenerMetrics(candles, 95);
  assert.ok(Number.isFinite(bundle.dist_kijun_pct));
  assert.ok(Number.isFinite(bundle.atr_ratio_14_60));
  assert.ok(Number.isFinite(bundle.range_30d_pct));
  assert.ok(Number.isFinite(bundle.pos_60d_pct));
  assert.ok(Number.isFinite(bundle.cmf_14));
});

test('matchesScreenerFilters enforces all 9 criteria and counts active filters accurately', () => {
  const sample = {
    volume24h: 12_000_000,
    marketCap: 250_000_000,
    signal: {
      volumeChange24h: 65,
      rsBtc14d: 8.5,
      distKijunPct: 11.2,
      atrRatio14_60: 0.78,
      range30dPct: 28.4,
      pos60dPct: 82.0,
      cmf14: 0.14,
    },
  };

  assert.equal(matchesScreenerFilters(EMPTY_SCREENER_FILTERS, sample), true);
  assert.equal(countActiveScreenerFilters(EMPTY_SCREENER_FILTERS), 0);

  const strictPass = {
    minVolumeM: '10',
    minMarketCapM: '100',
    maxMarketCapM: '1000',
    minVolumeChange24h: '50',
    minRsBtc14d: '5',
    maxDistKijunPct: '15',
    maxAtrRatio: '0.85',
    maxRange30dPct: '35',
    minPos60dPct: '75',
    minCmf14: '0.1',
  };
  assert.equal(countActiveScreenerFilters(strictPass), 9);
  assert.equal(getActiveScreenerChips(strictPass).length, 9);
  assert.equal(matchesScreenerFilters(strictPass, sample), true);

  // Failing each individual criterion rejects the coin
  assert.equal(matchesScreenerFilters({ ...strictPass, minVolumeM: '20' }, sample), false);
  assert.equal(matchesScreenerFilters({ ...strictPass, maxMarketCapM: '200' }, sample), false);
  assert.equal(matchesScreenerFilters({ ...strictPass, minVolumeChange24h: '80' }, sample), false);
  assert.equal(matchesScreenerFilters({ ...strictPass, minRsBtc14d: '10' }, sample), false);
  assert.equal(matchesScreenerFilters({ ...strictPass, maxDistKijunPct: '10' }, sample), false);
  assert.equal(matchesScreenerFilters({ ...EMPTY_SCREENER_FILTERS, maxDistKijunPct: '15' }, {
    ...sample,
    signal: { ...sample.signal, distKijunPct: -5 },
  }), false);
  assert.equal(matchesScreenerFilters({ ...strictPass, maxAtrRatio: '0.7' }, sample), false);
  assert.equal(matchesScreenerFilters({ ...strictPass, maxRange30dPct: '20' }, sample), false);
  assert.equal(matchesScreenerFilters({ ...strictPass, minPos60dPct: '90' }, sample), false);
  assert.equal(matchesScreenerFilters({ ...strictPass, minCmf14: '0.2' }, sample), false);
});
