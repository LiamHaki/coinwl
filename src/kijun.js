export const KIJUN_PERIOD = 26;

export function getKijunSignalKey(market) {
  return `${market.provider}:${market.instrument}`;
}

export function countKijunSignals(markets, signals) {
  return markets.filter((market) => (
    signals[getKijunSignalKey(market)]?.status === 'yes'
  )).length;
}

export function isBullishKijunCross(candles) {
  if (candles.length < KIJUN_PERIOD) return null;

  const recentCandles = candles.slice(-KIJUN_PERIOD);
  const highestHigh = Math.max(...recentCandles.map((candle) => candle.high));
  const lowestLow = Math.min(...recentCandles.map((candle) => candle.low));
  const kijun = (highestHigh + lowestLow) / 2;
  const latestCandle = recentCandles[recentCandles.length - 1];

  return latestCandle.low < kijun
    && latestCandle.close > kijun
    && latestCandle.close > latestCandle.open;
}
