export const KIJUN_PERIOD = 26;

export function getKijunSignalKey(market) {
  return `${market.provider}:${market.instrument}`;
}

export function countKijunSignals(markets, signals) {
  return markets.filter((market) => (
    signals[getKijunSignalKey(market)]?.status === 'yes'
  )).length;
}

export function getKijunYesMarkets(markets, signals) {
  return markets.filter((market) => (
    signals[getKijunSignalKey(market)]?.status === 'yes'
  ));
}

export function countAboveKijunSignals(markets, signals) {
  return markets.filter((market) => (
    signals[getKijunSignalKey(market)]?.aboveKijun === true
  )).length;
}

export function getAboveKijunMarkets(markets, signals) {
  return markets.filter((market) => (
    signals[getKijunSignalKey(market)]?.aboveKijun === true
  ));
}

export function calculateKijun(candles) {
  if (candles.length < KIJUN_PERIOD) return null;

  const recentCandles = candles.slice(-KIJUN_PERIOD);
  const highestHigh = Math.max(...recentCandles.map((candle) => candle.high));
  const lowestLow = Math.min(...recentCandles.map((candle) => candle.low));
  return (highestHigh + lowestLow) / 2;
}

export function isBullishKijunCross(candles) {
  const kijun = calculateKijun(candles);
  if (kijun === null) return null;

  const latestCandle = candles[candles.length - 1];

  return latestCandle.low < kijun
    && latestCandle.close > kijun
    && latestCandle.close > latestCandle.open;
}
