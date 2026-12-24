export const KIJUN_PERIOD = 26;

/**
 * Ngưỡng volume 24h tối thiểu (USD quote volume) để đưa vào danh sách KJ Today và Above KJ.
 * Các coin có volume 24h <= $100,000 sẽ bị loại khỏi hai danh sách này để giảm nhiễu thanh khoản thấp.
 */
export const KIJUN_MIN_VOLUME_24H = 100_000;

export function hasMinimumKijunVolume(market, pricesByInstrument, minVolume = KIJUN_MIN_VOLUME_24H) {
  if (!pricesByInstrument || typeof pricesByInstrument !== 'object' || Object.keys(pricesByInstrument).length === 0) {
    return true;
  }
  const ticker = pricesByInstrument[market?.instrument];
  return Number.isFinite(ticker?.volume) && ticker.volume > minVolume;
}

/**
 * KJ Ignition — Strict Ignition Candle rules (Above KJ, NO volume condition).
 *
 * Tất cả các điều kiện dưới đây phải cùng đúng trên nến 1D vừa đóng:
 * 1. Không phải stablecoin (`!isStablecoinMarket(market)`).
 * 2. Đủ tối thiểu 26 nến 1D đã đóng (`candles.length >= KIJUN_PERIOD`).
 * 3. Nền xu hướng & nến xanh: `close > kijun26` (Above KJ) VÀ `close > open`.
 * 4. Thân nến chắc: `(close - open) / (high - low) >= 0.60` (>= 60% biên độ nến).
 * 5. Râu trên ngắn: `(high - close) / (high - low) <= 0.25` (<= 25%, đóng cửa sát đỉnh, loại nến bị xả).
 * 6. Mở rộng biên độ: thân nến hôm nay >= 1.5x trung bình thân 14 nến 1D liền trước.
 * 7. Mức tăng tối thiểu: `(close - open) / open >= +3.0%`.
 * 8. Phá đỉnh ngắn hạn: `close > max(high của 3 nến 1D liền trước)`.
 * 9. Không đuổi đỉnh quá xa nền: giá mở cửa `open` không cao quá `+20.0%` trên `kijun26`.
 *
 * Lưu ý: KHÔNG áp dụng điều kiện Volume (theo yêu cầu người dùng).
 */
export const KIJUN_IGNITION_RULES = {
  minBodyRatio: 0.60,           // Thân nến >= 60% toàn biên độ (high - low)
  maxUpperWickRatio: 0.25,      // Râu trên <= 25% toàn biên độ (tránh nến xả cụt đầu)
  avgBodyLookback: 14,          // Số nến liền trước để tính trung bình thân nến
  minBodyExpansion: 1.5,        // Thân nến hôm nay >= 1.5x trung bình thân 14 nến trước
  minGainPercent: 3.0,          // Mức tăng thân nến (close - open) / open >= +3%
  breakoutLookback: 3,          // Close phải vượt high cao nhất của 3 nến liền trước
  maxOpenAboveKijunPercent: 20, // Open không cao quá +20% trên Kijun 26 (tránh đuổi đỉnh)
};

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

export function countKijunSignals(markets, signals, pricesByInstrument = null) {
  return markets.filter((market) => (
    !isStablecoinMarket(market)
    && hasMinimumKijunVolume(market, pricesByInstrument)
    && signals[getKijunSignalKey(market)]?.status === 'yes'
  )).length;
}

export function getKijunYesMarkets(markets, signals, pricesByInstrument = null) {
  return markets.filter((market) => (
    !isStablecoinMarket(market)
    && hasMinimumKijunVolume(market, pricesByInstrument)
    && signals[getKijunSignalKey(market)]?.status === 'yes'
  ));
}

export function countAboveKijunSignals(markets, signals, pricesByInstrument = null) {
  return markets.filter((market) => (
    !isStablecoinMarket(market)
    && hasMinimumKijunVolume(market, pricesByInstrument)
    && signals[getKijunSignalKey(market)]?.aboveKijun === true
  )).length;
}

export function getAboveKijunMarkets(markets, signals, pricesByInstrument = null) {
  return markets.filter((market) => (
    !isStablecoinMarket(market)
    && hasMinimumKijunVolume(market, pricesByInstrument)
    && signals[getKijunSignalKey(market)]?.aboveKijun === true
  ));
}

export function countKijunIgnitionSignals(markets, signals) {
  return markets.filter((market) => (
    !isStablecoinMarket(market)
    && signals[getKijunSignalKey(market)]?.isIgnition === true
  )).length;
}

export function getKijunIgnitionMarkets(markets, signals) {
  return markets.filter((market) => (
    !isStablecoinMarket(market)
    && signals[getKijunSignalKey(market)]?.isIgnition === true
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

/**
 * Kiểm tra cây nến 1D vừa đóng có phải là "nến phát động" (KJ Ignition) hay không.
 * Trả về `null` nếu chưa đủ dữ liệu nến, `true` nếu thoả toàn bộ `KIJUN_IGNITION_RULES`.
 */
export function isKijunIgnitionCandle(candles) {
  const minRequired = Math.max(
    KIJUN_PERIOD,
    KIJUN_IGNITION_RULES.avgBodyLookback + 1,
    KIJUN_IGNITION_RULES.breakoutLookback + 1,
  );
  if (!Array.isArray(candles) || candles.length < minRequired) return null;

  const kijun = calculateKijun(candles);
  if (kijun === null || kijun <= 0) return null;

  const latest = candles[candles.length - 1];
  const range = latest.high - latest.low;
  const body = latest.close - latest.open;

  // Điều kiện 3: Nến xanh và đóng trên Kijun 26 (Above KJ)
  if (!(latest.close > kijun && body > 0 && range > 0 && latest.open > 0)) return false;

  // Điều kiện 4: Thân nến chiếm >= 60% biên độ
  const bodyRatio = body / range;
  if (bodyRatio < KIJUN_IGNITION_RULES.minBodyRatio) return false;

  // Điều kiện 5: Râu trên <= 25% biên độ (đóng gần đỉnh, không bị xả mạnh)
  const upperWickRatio = (latest.high - latest.close) / range;
  if (upperWickRatio > KIJUN_IGNITION_RULES.maxUpperWickRatio) return false;

  // Điều kiện 7: Mức tăng thân nến >= +3.0%
  const gainPercent = (body / latest.open) * 100;
  if (gainPercent < KIJUN_IGNITION_RULES.minGainPercent) return false;

  // Điều kiện 6: Thân nến >= 1.5x trung bình thân 14 nến liền trước
  const prevBodies = candles.slice(-(KIJUN_IGNITION_RULES.avgBodyLookback + 1), -1);
  const avgBody = prevBodies.reduce((sum, c) => sum + Math.abs(c.close - c.open), 0) / prevBodies.length;
  if (avgBody <= 0 || body < avgBody * KIJUN_IGNITION_RULES.minBodyExpansion) return false;

  // Điều kiện 8: Close vượt high cao nhất của 3 nến liền trước
  const prevBreakoutCandles = candles.slice(-(KIJUN_IGNITION_RULES.breakoutLookback + 1), -1);
  const prevMaxHigh = Math.max(...prevBreakoutCandles.map((c) => c.high));
  if (!(latest.close > prevMaxHigh)) return false;

  // Điều kiện 9: Open không cao quá +20% trên Kijun 26 (tránh đuổi đỉnh)
  const openAboveKijunPercent = ((latest.open - kijun) / kijun) * 100;
  if (openAboveKijunPercent > KIJUN_IGNITION_RULES.maxOpenAboveKijunPercent) return false;

  return true;
}
