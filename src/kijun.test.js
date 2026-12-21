import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateKijun,
  countKijunSignals,
  getKijunYesMarkets,
  isBullishKijunCross,
  KIJUN_PERIOD,
} from './kijun.js';

function makeCandle(low = 90, close = 100, open = 100) {
  return { high: 110, low, close, open };
}

test('detects a bullish cross when the closed candle low is below Kijun and its close is above', () => {
  const candles = Array.from({ length: KIJUN_PERIOD }, () => makeCandle());
  candles[candles.length - 1] = makeCandle(99, 101);

  assert.equal(isBullishKijunCross(candles), true);
});

test('does not signal unless both strict cross conditions are met', () => {
  const candles = Array.from({ length: KIJUN_PERIOD }, () => makeCandle());
  candles[candles.length - 1] = makeCandle(100, 101);
  assert.equal(isBullishKijunCross(candles), false);

  candles[candles.length - 1] = makeCandle(99, 100, 99);
  assert.equal(isBullishKijunCross(candles), false);
});

test('requires the latest candle to be green, not red or a doji', () => {
  const candles = Array.from({ length: KIJUN_PERIOD }, () => makeCandle());
  candles[candles.length - 1] = makeCandle(99, 101, 102);
  assert.equal(isBullishKijunCross(candles), false);

  candles[candles.length - 1] = makeCandle(99, 101, 101);
  assert.equal(isBullishKijunCross(candles), false);
});

test('requires 26 closed daily candles', () => {
  const candles = Array.from({ length: KIJUN_PERIOD - 1 }, () => makeCandle());
  assert.equal(
    calculateKijun(candles),
    null,
  );
  assert.equal(
    isBullishKijunCross(candles),
    null,
  );
});

test('uses only the most recent 26 candles to calculate Kijun', () => {
  const candles = Array.from({ length: KIJUN_PERIOD }, () => makeCandle());
  candles[candles.length - 1] = makeCandle(99, 101);
  candles.unshift({ high: 10_000, low: 0, close: 1, open: 1 });

  assert.equal(isBullishKijunCross(candles), true);
});

test('counts only confirmed signals belonging to the active watchlist', () => {
  const markets = [
    { provider: 'binance-spot', instrument: 'BTCUSDT' },
    { provider: 'binance-spot', instrument: 'ETHUSDT' },
  ];
  const signals = {
    'binance-spot:BTCUSDT': { status: 'yes' },
    'binance-spot:ETHUSDT': { status: 'unavailable' },
    'okx:BTC-USDT': { status: 'yes' },
  };

  assert.equal(countKijunSignals(markets, signals), 1);
});

test('selects only markets with a confirmed YES signal for KJ today', () => {
  const markets = [
    { provider: 'binance-spot', instrument: 'BTCUSDT' },
    { provider: 'binance-spot', instrument: 'ETHUSDT' },
    { provider: 'hyperliquid', instrument: 'SOL-USD' },
  ];
  const signals = {
    'binance-spot:BTCUSDT': { status: 'yes' },
    'binance-spot:ETHUSDT': { status: 'no' },
    'hyperliquid:SOL-USD': { status: 'unavailable' },
  };

  assert.deepEqual(getKijunYesMarkets(markets, signals), [markets[0]]);
});
