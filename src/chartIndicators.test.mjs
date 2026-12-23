import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeATR,
  computeBollingerBands,
  computeEMA,
  computeIchimoku,
  computeMACD,
  computeRSI,
  computeSMA,
  computeStochRSI,
  computeSupertrend,
  computeVWAP,
} from './chartIndicators.js';

function makeCandles(closes, spread = 2, volume = 1000) {
  return closes.map((close, index) => ({
    time: 1_700_000_000 + index * 3600,
    open: index === 0 ? close : closes[index - 1],
    high: close + spread,
    low: Math.max(0.1, close - spread),
    close,
    volume,
  }));
}

test('computeSMA and computeEMA produce expected values', () => {
  const candles = makeCandles([10, 20, 30, 40, 50]);
  const sma = computeSMA(candles, 3);
  assert.deepEqual(sma.map((p) => p.value), [20, 30, 40]);

  const ema = computeEMA(candles, 3);
  assert.equal(ema.length, 3);
  assert.equal(ema[0].value, 20);
  // k = 2/(3+1) = 0.5 -> 40*0.5 + 20*0.5 = 30 -> 50*0.5 + 30*0.5 = 40
  assert.equal(ema[1].value, 30);
  assert.equal(ema[2].value, 40);
});

test('computeBollingerBands satisfies lower <= middle <= upper', () => {
  const closes = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 5);
  const bb = computeBollingerBands(makeCandles(closes), 20, 2);
  assert.equal(bb.middle.length, 11);
  assert.equal(bb.upper.length, 11);
  assert.equal(bb.lower.length, 11);
  for (let i = 0; i < bb.middle.length; i += 1) {
    assert.ok(bb.lower[i].value < bb.middle[i].value);
    assert.ok(bb.middle[i].value < bb.upper[i].value);
  }
});

test('computeRSI stays within [0, 100] and approaches extremes on monotonic trends', () => {
  const rising = makeCandles(Array.from({ length: 30 }, (_, i) => 100 + i * 2));
  const falling = makeCandles(Array.from({ length: 30 }, (_, i) => 200 - i * 2));
  const rsiUp = computeRSI(rising, 14);
  const rsiDown = computeRSI(falling, 14);
  assert.ok(rsiUp.length > 0 && rsiDown.length > 0);
  assert.equal(rsiUp[rsiUp.length - 1].value, 100);
  assert.equal(rsiDown[rsiDown.length - 1].value, 0);
  for (const p of [...rsiUp, ...rsiDown]) {
    assert.ok(p.value >= 0 && p.value <= 100);
  }
});

test('computeMACD histogram equals macd minus signal for aligned timestamps', () => {
  const closes = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 4) * 10 + i * 0.5);
  const macd = computeMACD(makeCandles(closes), 12, 26, 9);
  assert.ok(macd.histogram.length > 0);
  const macdByTime = new Map(macd.macd.map((p) => [p.time, p.value]));
  const sigByTime = new Map(macd.signal.map((p) => [p.time, p.value]));
  for (const bar of macd.histogram) {
    const expected = macdByTime.get(bar.time) - sigByTime.get(bar.time);
    assert.ok(Math.abs(bar.value - expected) < 1e-9);
  }
});

test('computeATR, Supertrend, Ichimoku, StochRSI, and VWAP handle normal and short arrays cleanly', () => {
  const shortCandles = makeCandles([10, 11, 12]);
  assert.deepEqual(computeATR(shortCandles, 14), []);
  assert.deepEqual(computeSupertrend(shortCandles, 10, 3), []);
  assert.deepEqual(computeStochRSI(shortCandles, 14, 14, 3, 3), { k: [], d: [] });

  const longCandles = makeCandles(
    Array.from({ length: 120 }, (_, i) => 100 + Math.sin(i / 6) * 15 + i * 0.3),
    3,
    500,
  );
  const atr = computeATR(longCandles, 14);
  const st = computeSupertrend(longCandles, 10, 3);
  const ichi = computeIchimoku(longCandles, 9, 26, 52);
  const stoch = computeStochRSI(longCandles, 14, 14, 3, 3);
  const vwap = computeVWAP(longCandles);

  assert.ok(atr.length > 100 && atr.every((p) => Number.isFinite(p.value) && p.value > 0));
  assert.ok(st.length > 100 && st.every((p) => p.direction === 1 || p.direction === -1));
  assert.ok(ichi.tenkan.length > 100 && ichi.kijun.length > 80 && ichi.senkouA.length > 60 && ichi.senkouB.length > 40);
  assert.ok(stoch.k.length > 60 && stoch.d.length > 55 && stoch.k.every((p) => p.value >= 0 && p.value <= 100));
  assert.equal(vwap.length, longCandles.length);
  assert.ok(vwap.every((p) => Number.isFinite(p.value)));
});

