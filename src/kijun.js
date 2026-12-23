export const KIJUN_PERIOD = 26;

export const STABLECOIN_SYMBOLS = new Set([
  'USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'USDP', 'DAI', 'USDE', 'USDEB',
  'USDS', 'USD1', 'USDD', 'PYUSD', 'RLUSD', 'RWUSD', 'BFUSD', 'XUSD', 'U',
  'FRAX', 'CRVUSD', 'GHO', 'LUSD', 'SUSD', 'GUSD', 'HUSD', 'USDJ', 'USDX',
  'USDN', 'CUSD', 'ZUSD', 'MIM', 'DOLA', 'MKUSD', 'USDY', 'OUSG', 'USTC',
  'UST', 'PAX', 'EUR', 'EURI', 'EURC', 'AEUR', 'EURT', 'EURS', 'GBP', 'AUD',
  'TRY', 'BRL', 'PLN', 'ARS', 'ZAR', 'JPY', 'IDRT', 'BIDR', 'UAH', 'NGN',
  'RUB', 'VAI', 'XSGD', 'GYEN', 'ZARP',
]);

const STABLECOIN_SYMBOL_RE = /^(USD[A-Z0-9]{0,2}|[A-Z0-9]{1,3}USD|EUR[A-Z]{0,2}|[A-Z]{1,2}EUR)$/;
const STABLECOIN_NAME_RE = /\bstablecoin\b|\bunited stables\b/i;

export function isStablecoinMarket(market) {
  if (!market || typeof market !== 'object') return false;
  const rawSymbol = market.symbol
    || String(market.instrument || '').replace(/-(USDT|USD)$/i, '').replace(/USDT$/i, '');
  const symbol = String(rawSymbol || '').trim().toUpperCase();
  if (!symbol) return false;
  if (STABLECOIN_SYMBOLS.has(symbol)) return true;
  if (STABLECOIN_SYMBOL_RE.test(symbol)) return true;
  if (STABLECOIN_NAME_RE.test(String(market.name || ''))) return true;
  return false;
}

export function getKijunSignalKey(market) {
  return `${market.provider}:${market.instrument}`;
}

export function countKijunSignals(markets, signals) {
  return markets.filter((market) => (
    !isStablecoinMarket(market)
    && signals[getKijunSignalKey(market)]?.status === 'yes'
  )).length;
}

export function getKijunYesMarkets(markets, signals) {
  return markets.filter((market) => (
    !isStablecoinMarket(market)
    && signals[getKijunSignalKey(market)]?.status === 'yes'
  ));
}

export function countAboveKijunSignals(markets, signals) {
  return markets.filter((market) => (
    !isStablecoinMarket(market)
    && signals[getKijunSignalKey(market)]?.aboveKijun === true
  )).length;
}

export function getAboveKijunMarkets(markets, signals) {
  return markets.filter((market) => (
    !isStablecoinMarket(market)
    && signals[getKijunSignalKey(market)]?.aboveKijun === true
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
