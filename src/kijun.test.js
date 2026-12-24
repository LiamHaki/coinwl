import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateKijun,
  countAboveKijunSignals,
  countKijunIgnitionSignals,
  countKijunSignals,
  getAboveKijunMarkets,
  getKijunIgnitionMarkets,
  getKijunYesMarkets,
  hasMinimumKijunVolume,
  isBullishKijunCross,
  isKijunIgnitionCandle,
  isStablecoinMarket,
  KIJUN_MIN_VOLUME_24H,
  KIJUN_PERIOD,
} from './kijun.js';

function makeCandle(low = 90, close = 100, open = 100, high = 110) {
  return { high, low, close, open };
}

function makeIgnitionSeries(latestOverride = {}) {
  // 25 quiet consolidation candles around 98-102 (small body = 2, Kijun ~100)
  const candles = Array.from({ length: KIJUN_PERIOD - 1 }, () => ({
    open: 99,
    high: 102,
    low: 98,
    close: 101,
  }));
  // Strong ignition candle: open 101, low 100, close 112, high 113
  // body=11, range=13 (84.6% body, 7.7% upper wick), gain=+10.9%, exp=5.5x, close>102, openVsKJ=+1%
  candles.push({
    open: 101,
    high: 113,
    low: 100,
    close: 112,
    ...latestOverride,
  });
  return candles;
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
  assert.equal(calculateKijun(candles), null);
  assert.equal(isBullishKijunCross(candles), null);
  assert.equal(isKijunIgnitionCandle(candles), null);
});

test('uses only the most recent 26 candles to calculate Kijun', () => {
  const candles = Array.from({ length: KIJUN_PERIOD }, () => makeCandle());
  candles[candles.length - 1] = makeCandle(99, 101);
  candles.unshift({ high: 10_000, low: 0, close: 1, open: 1 });

  assert.equal(isBullishKijunCross(candles), true);
});

test('isKijunIgnitionCandle enforces every strict candle rule without requiring volume', () => {
  // Valid strict ignition candle passes (no volume field needed)
  assert.equal(isKijunIgnitionCandle(makeIgnitionSeries()), true);

  // Red candle fails
  assert.equal(isKijunIgnitionCandle(makeIgnitionSeries({ open: 112, close: 105 })), false);

  // Long upper wick (> 25%) fails
  assert.equal(isKijunIgnitionCandle(makeIgnitionSeries({ high: 120, close: 112, open: 101, low: 100 })), false);

  // Small body ratio (< 60%) fails
  assert.equal(isKijunIgnitionCandle(makeIgnitionSeries({ open: 101, low: 92, high: 111, close: 110 })), false);

  // Gain < +3% fails
  assert.equal(isKijunIgnitionCandle(makeIgnitionSeries({ open: 101, low: 101, close: 103.5, high: 103.5 })), false);

  // Does not break 3D high fails
  const noBreak = makeIgnitionSeries();
  noBreak[noBreak.length - 2].high = 115;
  assert.equal(isKijunIgnitionCandle(noBreak), false);

  // Body expansion < 1.5x avgBody14 fails
  const hugePriorBodies = makeIgnitionSeries();
  for (let i = 0; i < hugePriorBodies.length - 1; i += 1) {
    hugePriorBodies[i] = { open: 96, high: 106, low: 95, close: 105 };
  }
  assert.equal(isKijunIgnitionCandle(hugePriorBodies), false);

  // Chasing (open > +20% above Kijun 26) fails
  // With low=98, high=181 => Kijun=(181+98)/2=139.5 => open=170 is +21.9% above Kijun
  assert.equal(isKijunIgnitionCandle(makeIgnitionSeries({ open: 170, low: 169, close: 180, high: 181 })), false);

  // Close below/at Kijun fails
  assert.equal(isKijunIgnitionCandle(makeIgnitionSeries({ open: 95, low: 94, close: 100, high: 100.5 })), false);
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

test('isStablecoinMarket detects known and pattern-matched stablecoins without false positives', () => {
  const stablecoins = [
    { symbol: 'USDC', name: 'USDC' },
    { symbol: 'FDUSD', name: 'FDUSD' },
    { symbol: 'USDE', name: 'Ethena USDe' },
    { symbol: 'U', name: 'United Stables' },
    { symbol: 'RLUSD', name: 'Ripple USD' },
    { symbol: 'EURI', name: 'EURI' },
    { symbol: 'EUR', name: 'EUR' },
    { symbol: 'USD1', name: 'USD1' },
    { symbol: 'FRAX', name: 'FRAX' },
    { symbol: 'USTC', name: 'USTC' },
    { symbol: 'NEWUSD', name: 'New Dollar' },
  ];
  for (const coin of stablecoins) {
    assert.equal(isStablecoinMarket(coin), true, `Expected ${coin.symbol} to be treated as stablecoin`);
  }

  const nonStablecoins = [
    { symbol: 'BTC', name: 'Bitcoin' },
    { symbol: 'ETH', name: 'Ethereum' },
    { symbol: 'SOL', name: 'Solana' },
    { symbol: 'AUDIO', name: 'Audius' },
    { symbol: 'PAXG', name: 'PAX Gold' },
    { symbol: 'STABLE', name: 'STABLE' },
  ];
  for (const coin of nonStablecoins) {
    assert.equal(isStablecoinMarket(coin), false, `Did not expect ${coin.symbol} to be treated as stablecoin`);
  }
});

test('Kijun counts and lists exclude stablecoins even when snapshot reports YES, aboveKijun, or isIgnition', () => {
  const markets = [
    { provider: 'binance-spot', instrument: 'BTCUSDT', symbol: 'BTC', name: 'Bitcoin' },
    { provider: 'binance-spot', instrument: 'USDCUSDT', symbol: 'USDC', name: 'USDC' },
    { provider: 'binance-spot', instrument: 'UUSDT', symbol: 'U', name: 'United Stables' },
    { provider: 'binance-spot', instrument: 'RLUSDUSDT', symbol: 'RLUSD', name: 'Ripple USD' },
  ];
  const signals = {
    'binance-spot:BTCUSDT': { status: 'yes', aboveKijun: true, isIgnition: true },
    'binance-spot:USDCUSDT': { status: 'yes', aboveKijun: true, isIgnition: true },
    'binance-spot:UUSDT': { status: 'yes', aboveKijun: true, isIgnition: false },
    'binance-spot:RLUSDUSDT': { status: 'no', aboveKijun: true, isIgnition: true },
  };

  assert.equal(countKijunSignals(markets, signals), 1);
  assert.deepEqual(getKijunYesMarkets(markets, signals), [markets[0]]);
  assert.equal(countAboveKijunSignals(markets, signals), 1);
  assert.deepEqual(getAboveKijunMarkets(markets, signals), [markets[0]]);
  assert.equal(countKijunIgnitionSignals(markets, signals), 1);
  assert.deepEqual(getKijunIgnitionMarkets(markets, signals), [markets[0]]);
});

test('KJ Today and Above KJ exclude markets with 24h volume <= $100K when price map is loaded', () => {
  const markets = [
    { provider: 'binance-spot', instrument: 'HIGHUSDT', symbol: 'HIGH', name: 'High Vol' },
    { provider: 'binance-spot', instrument: 'EDGEUSDT', symbol: 'EDGE', name: 'Edge 100K' },
    { provider: 'coinbase', instrument: 'LOW-USD', symbol: 'LOW', name: 'Low Vol' },
    { provider: 'hyperliquid', instrument: 'MISSING-USD', symbol: 'MISSING', name: 'Missing Ticker' },
  ];
  const signals = {
    'binance-spot:HIGHUSDT': { status: 'yes', aboveKijun: true, isIgnition: true },
    'binance-spot:EDGEUSDT': { status: 'yes', aboveKijun: true, isIgnition: false },
    'coinbase:LOW-USD': { status: 'yes', aboveKijun: true, isIgnition: true },
    'hyperliquid:MISSING-USD': { status: 'yes', aboveKijun: true, isIgnition: false },
  };
  const prices = {
    HIGHUSDT: { volume: KIJUN_MIN_VOLUME_24H + 1 },
    EDGEUSDT: { volume: KIJUN_MIN_VOLUME_24H },
    'LOW-USD': { volume: 45_000 },
  };

  assert.equal(hasMinimumKijunVolume(markets[0], prices), true);
  assert.equal(hasMinimumKijunVolume(markets[1], prices), false);
  assert.equal(hasMinimumKijunVolume(markets[2], prices), false);
  assert.equal(hasMinimumKijunVolume(markets[3], prices), false);

  // Backward-compatible when prices map is omitted or empty
  assert.equal(countKijunSignals(markets, signals), 4);
  assert.equal(countAboveKijunSignals(markets, signals, {}), 4);

  // Strict > $100K filter when prices map is populated
  assert.equal(countKijunSignals(markets, signals, prices), 1);
  assert.deepEqual(getKijunYesMarkets(markets, signals, prices), [markets[0]]);
  assert.equal(countAboveKijunSignals(markets, signals, prices), 1);
  assert.deepEqual(getAboveKijunMarkets(markets, signals, prices), [markets[0]]);

  // KJ Ignition remains unaffected by the volume rule
  assert.equal(countKijunIgnitionSignals(markets, signals), 2);
});
