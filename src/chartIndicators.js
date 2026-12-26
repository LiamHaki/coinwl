export const INDICATOR_STORAGE_KEY = 'coinwatch-chart-indicators-v1';

export const DEFAULT_INDICATORS = [
  { id: 'ema20', kind: 'ema', label: 'EMA', enabled: false, period: 20, color: '#f59e0b', group: 'overlay' },
  { id: 'ema50', kind: 'ema', label: 'EMA', enabled: false, period: 50, color: '#3b82f6', group: 'overlay' },
  { id: 'ema200', kind: 'ema', label: 'EMA', enabled: false, period: 200, color: '#a855f7', group: 'overlay' },
  { id: 'sma50', kind: 'sma', label: 'SMA', enabled: false, period: 50, color: '#ec4899', group: 'overlay' },
  { id: 'sma200', kind: 'sma', label: 'SMA', enabled: false, period: 200, color: '#14b8a6', group: 'overlay' },
  { id: 'bb', kind: 'bb', label: 'Bollinger Bands', enabled: false, period: 20, stdDev: 2, color: '#6366f1', group: 'overlay' },
  { id: 'vwap', kind: 'vwap', label: 'VWAP', enabled: false, color: '#eab308', group: 'overlay' },
  { id: 'supertrend', kind: 'supertrend', label: 'Supertrend', enabled: false, period: 10, multiplier: 3, group: 'overlay' },
  { id: 'ichimoku', kind: 'ichimoku', label: 'Ichimoku Cloud', enabled: false, tenkan: 9, kijun: 26, senkouB: 52, group: 'overlay' },
  { id: 'rsi', kind: 'rsi', label: 'RSI', enabled: false, period: 14, color: '#a855f7', group: 'oscillator' },
  { id: 'macd', kind: 'macd', label: 'MACD', enabled: false, fast: 12, slow: 26, signal: 9, group: 'oscillator' },
  { id: 'atr', kind: 'atr', label: 'ATR', enabled: false, period: 14, color: '#f97316', group: 'oscillator' },
  { id: 'stochRsi', kind: 'stochRsi', label: 'Stoch RSI', enabled: false, rsiPeriod: 14, stochPeriod: 14, kSmooth: 3, dSmooth: 3, group: 'oscillator' },
  { id: 'vsBtc', kind: 'vsBtc', label: 'VS BTC (D)', enabled: false, period: 14, color: '#8ab4f8', group: 'oscillator' },
];

function clampInt(value, fallback, min = 2, max = 500) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampFloat(value, fallback, min = 0.5, max = 20) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function loadIndicatorPrefs() {
  const base = DEFAULT_INDICATORS.map((item) => ({ ...item }));
  if (typeof window === 'undefined') return base;
  try {
    const raw = window.localStorage.getItem(INDICATOR_STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw);
    if (!Array.isArray(saved)) return base;
    const byId = new Map(saved.map((item) => [item?.id, item]));
    return base.map((def) => {
      const override = byId.get(def.id);
      if (!override || typeof override !== 'object') return def;
      const merged = { ...def, enabled: Boolean(override.enabled) };
      if ('period' in def) merged.period = clampInt(override.period, def.period);
      if ('stdDev' in def) merged.stdDev = clampFloat(override.stdDev, def.stdDev);
      if ('multiplier' in def) merged.multiplier = clampFloat(override.multiplier, def.multiplier);
      if ('tenkan' in def) merged.tenkan = clampInt(override.tenkan, def.tenkan);
      if ('kijun' in def) merged.kijun = clampInt(override.kijun, def.kijun);
      if ('senkouB' in def) merged.senkouB = clampInt(override.senkouB, def.senkouB);
      if ('fast' in def) merged.fast = clampInt(override.fast, def.fast);
      if ('slow' in def) merged.slow = clampInt(override.slow, def.slow);
      if ('signal' in def) merged.signal = clampInt(override.signal, def.signal);
      if ('rsiPeriod' in def) merged.rsiPeriod = clampInt(override.rsiPeriod, def.rsiPeriod);
      if ('stochPeriod' in def) merged.stochPeriod = clampInt(override.stochPeriod, def.stochPeriod);
      if ('kSmooth' in def) merged.kSmooth = clampInt(override.kSmooth, def.kSmooth, 1, 50);
      if ('dSmooth' in def) merged.dSmooth = clampInt(override.dSmooth, def.dSmooth, 1, 50);
      return merged;
    });
  } catch {
    return base;
  }
}

export function saveIndicatorPrefs(indicators) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(INDICATOR_STORAGE_KEY, JSON.stringify(indicators));
  } catch {
    // Ignore storage quota errors
  }
}

export function computeSMA(candles, period = 20) {
  const p = clampInt(period, 20, 1, 1000);
  if (!Array.isArray(candles) || candles.length < p) return [];
  const points = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i += 1) {
    sum += candles[i].close;
    if (i >= p) sum -= candles[i - p].close;
    if (i >= p - 1) {
      points.push({ time: candles[i].time, value: sum / p });
    }
  }
  return points;
}

function computeEMAValues(values, period) {
  const p = clampInt(period, 20, 1, 1000);
  const result = new Array(values.length).fill(null);
  if (values.length < p) return result;
  let sum = 0;
  for (let i = 0; i < p; i += 1) sum += values[i];
  let ema = sum / p;
  result[p - 1] = ema;
  const k = 2 / (p + 1);
  for (let i = p; i < values.length; i += 1) {
    ema = values[i] * k + ema * (1 - k);
    result[i] = ema;
  }
  return result;
}

export function computeEMA(candles, period = 20) {
  if (!Array.isArray(candles) || candles.length < period) return [];
  const values = computeEMAValues(candles.map((c) => c.close), period);
  const points = [];
  for (let i = 0; i < candles.length; i += 1) {
    if (Number.isFinite(values[i])) {
      points.push({ time: candles[i].time, value: values[i] });
    }
  }
  return points;
}

export function computeBollingerBands(candles, period = 20, stdDev = 2) {
  const p = clampInt(period, 20, 2, 1000);
  const mult = clampFloat(stdDev, 2, 0.1, 20);
  if (!Array.isArray(candles) || candles.length < p) {
    return { upper: [], middle: [], lower: [] };
  }
  const upper = [];
  const middle = [];
  const lower = [];
  for (let i = p - 1; i < candles.length; i += 1) {
    let sum = 0;
    for (let j = i - p + 1; j <= i; j += 1) sum += candles[j].close;
    const mean = sum / p;
    let sqSum = 0;
    for (let j = i - p + 1; j <= i; j += 1) {
      const diff = candles[j].close - mean;
      sqSum += diff * diff;
    }
    const sd = Math.sqrt(sqSum / p);
    const time = candles[i].time;
    middle.push({ time, value: mean });
    upper.push({ time, value: mean + mult * sd });
    lower.push({ time, value: mean - mult * sd });
  }
  return { upper, middle, lower };
}

export function computeVWAP(candles) {
  if (!Array.isArray(candles) || !candles.length) return [];
  const points = [];
  let cumPV = 0;
  let cumVol = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    const tp = (c.high + c.low + c.close) / 3;
    const vol = Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0;
    cumPV += tp * vol;
    cumVol += vol;
    points.push({
      time: c.time,
      value: cumVol > 0 ? cumPV / cumVol : tp,
    });
  }
  return points;
}

function computeATRArray(candles, period = 14) {
  const p = clampInt(period, 14, 1, 500);
  const atr = new Array(candles.length).fill(null);
  if (candles.length < p + 1) return atr;
  const tr = new Array(candles.length).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < candles.length; i += 1) {
    const highLow = candles[i].high - candles[i].low;
    const highClose = Math.abs(candles[i].high - candles[i - 1].close);
    const lowClose = Math.abs(candles[i].low - candles[i - 1].close);
    tr[i] = Math.max(highLow, highClose, lowClose);
  }
  let sum = 0;
  for (let i = 1; i <= p; i += 1) sum += tr[i];
  let prev = sum / p;
  atr[p] = prev;
  for (let i = p + 1; i < candles.length; i += 1) {
    prev = (prev * (p - 1) + tr[i]) / p;
    atr[i] = prev;
  }
  return atr;
}

export function computeATR(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length < period + 1) return [];
  const atr = computeATRArray(candles, period);
  const points = [];
  for (let i = 0; i < candles.length; i += 1) {
    if (Number.isFinite(atr[i])) {
      points.push({ time: candles[i].time, value: atr[i] });
    }
  }
  return points;
}

export function computeSupertrend(candles, period = 10, multiplier = 3) {
  const p = clampInt(period, 10, 1, 500);
  const mult = clampFloat(multiplier, 3, 0.5, 20);
  if (!Array.isArray(candles) || candles.length < p + 1) return [];
  const atr = computeATRArray(candles, p);
  const points = [];

  let prevFinalUpper = 0;
  let prevFinalLower = 0;
  let prevDirection = 1;
  let initialized = false;

  for (let i = 0; i < candles.length; i += 1) {
    const a = atr[i];
    if (!Number.isFinite(a)) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + mult * a;
    const basicLower = hl2 - mult * a;

    let finalUpper;
    let finalLower;
    let direction;

    if (!initialized) {
      finalUpper = basicUpper;
      finalLower = basicLower;
      direction = candles[i].close >= hl2 ? 1 : -1;
      initialized = true;
    } else {
      const prevClose = candles[i - 1].close;
      finalUpper = (basicUpper < prevFinalUpper || prevClose > prevFinalUpper)
        ? basicUpper
        : prevFinalUpper;
      finalLower = (basicLower > prevFinalLower || prevClose < prevFinalLower)
        ? basicLower
        : prevFinalLower;

      if (prevDirection === 1 && candles[i].close < finalLower) {
        direction = -1;
      } else if (prevDirection === -1 && candles[i].close > finalUpper) {
        direction = 1;
      } else {
        direction = prevDirection;
      }
    }

    prevFinalUpper = finalUpper;
    prevFinalLower = finalLower;
    prevDirection = direction;

    points.push({
      time: candles[i].time,
      value: direction === 1 ? finalLower : finalUpper,
      direction,
    });
  }
  return points;
}

function computeMidlineSeries(candles, period) {
  const p = clampInt(period, 26, 1, 1000);
  const result = new Array(candles.length).fill(null);
  if (candles.length < p) return result;
  for (let i = p - 1; i < candles.length; i += 1) {
    let highestHigh = -Infinity;
    let lowestLow = Infinity;
    for (let j = i - p + 1; j <= i; j += 1) {
      if (candles[j].high > highestHigh) highestHigh = candles[j].high;
      if (candles[j].low < lowestLow) lowestLow = candles[j].low;
    }
    result[i] = (highestHigh + lowestLow) / 2;
  }
  return result;
}

function estimateCandleStepSeconds(candles) {
  if (!Array.isArray(candles) || candles.length < 2) return 86400;
  const start = Math.max(1, candles.length - 10);
  const diffs = [];
  for (let i = start; i < candles.length; i += 1) {
    const diff = Number(candles[i].time) - Number(candles[i - 1].time);
    if (Number.isFinite(diff) && diff > 0) diffs.push(diff);
  }
  if (!diffs.length) return 86400;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

export function computeIchimoku(candles, tenkanPeriod = 9, kijunPeriod = 26, senkouBPeriod = 52) {
  if (!Array.isArray(candles) || !candles.length) {
    return { tenkan: [], kijun: [], senkouA: [], senkouB: [], chikou: [], cloud: [] };
  }
  const tArr = computeMidlineSeries(candles, tenkanPeriod);
  const kArr = computeMidlineSeries(candles, kijunPeriod);
  const sbArr = computeMidlineSeries(candles, senkouBPeriod);
  const displacement = clampInt(kijunPeriod, 26, 1, 200);
  const stepSec = estimateCandleStepSeconds(candles);

  const tenkan = [];
  const kijun = [];
  const chikou = [];
  const senkouA = [];
  const senkouB = [];
  const cloud = [];

  for (let i = 0; i < candles.length; i += 1) {
    const time = candles[i].time;
    if (Number.isFinite(tArr[i])) tenkan.push({ time, value: tArr[i] });
    if (Number.isFinite(kArr[i])) kijun.push({ time, value: kArr[i] });

    // Chikou Span (Lagging Span): current close plotted `displacement` bars behind
    if (i >= displacement && Number.isFinite(candles[i].close)) {
      chikou.push({ time: candles[i - displacement].time, value: candles[i].close });
    }

    // Historical Senkou spans shifted forward onto existing candle timestamps
    const srcIdx = i - displacement;
    if (srcIdx >= 0) {
      const valA = (Number.isFinite(tArr[srcIdx]) && Number.isFinite(kArr[srcIdx]))
        ? (tArr[srcIdx] + kArr[srcIdx]) / 2
        : null;
      const valB = Number.isFinite(sbArr[srcIdx]) ? sbArr[srcIdx] : null;
      if (valA !== null) senkouA.push({ time, value: valA });
      if (valB !== null) senkouB.push({ time, value: valB });
      if (valA !== null && valB !== null) cloud.push({ time, senkouA: valA, senkouB: valB });
    }
  }

  // Project Senkou spans & Kumo Cloud `displacement` bars into the future
  const lastTime = candles[candles.length - 1].time;
  for (let k = 1; k <= displacement; k += 1) {
    const futureTime = lastTime + k * stepSec;
    const srcIdx = candles.length - displacement + k - 1;
    if (srcIdx < 0 || srcIdx >= candles.length) continue;
    const valA = (Number.isFinite(tArr[srcIdx]) && Number.isFinite(kArr[srcIdx]))
      ? (tArr[srcIdx] + kArr[srcIdx]) / 2
      : null;
    const valB = Number.isFinite(sbArr[srcIdx]) ? sbArr[srcIdx] : null;
    if (valA !== null) senkouA.push({ time: futureTime, value: valA });
    if (valB !== null) senkouB.push({ time: futureTime, value: valB });
    if (valA !== null && valB !== null) cloud.push({ time: futureTime, senkouA: valA, senkouB: valB });
  }

  return { tenkan, kijun, senkouA, senkouB, chikou, cloud };
}

function computeRSIArray(candles, period = 14) {
  const p = clampInt(period, 14, 1, 500);
  const rsi = new Array(candles.length).fill(null);
  if (candles.length < p + 1) return rsi;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= p; i += 1) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }
  let avgGain = gainSum / p;
  let avgLoss = lossSum / p;
  rsi[p] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = p + 1; i < candles.length; i += 1) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (p - 1) + gain) / p;
    avgLoss = (avgLoss * (p - 1) + loss) / p;
    rsi[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return rsi;
}

export function computeRSI(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length < period + 1) return [];
  const rsi = computeRSIArray(candles, period);
  const points = [];
  for (let i = 0; i < candles.length; i += 1) {
    if (Number.isFinite(rsi[i])) {
      points.push({ time: candles[i].time, value: Math.min(100, Math.max(0, rsi[i])) });
    }
  }
  return points;
}

export function computeMACD(candles, fast = 12, slow = 26, signalPeriod = 9) {
  const f = clampInt(fast, 12, 1, 500);
  const s = clampInt(slow, 26, 2, 500);
  const sig = clampInt(signalPeriod, 9, 1, 500);
  if (!Array.isArray(candles) || candles.length < Math.max(f, s) + sig) {
    return { macd: [], signal: [], histogram: [] };
  }
  const closes = candles.map((c) => c.close);
  const fastEma = computeEMAValues(closes, f);
  const slowEma = computeEMAValues(closes, s);

  const macdLine = [];
  const macdIndices = [];
  for (let i = 0; i < candles.length; i += 1) {
    if (Number.isFinite(fastEma[i]) && Number.isFinite(slowEma[i])) {
      macdLine.push(fastEma[i] - slowEma[i]);
      macdIndices.push(i);
    }
  }

  const signalVals = computeEMAValues(macdLine, sig);
  const macd = [];
  const signal = [];
  const histogram = [];

  for (let j = 0; j < macdLine.length; j += 1) {
    const time = candles[macdIndices[j]].time;
    const m = macdLine[j];
    macd.push({ time, value: m });
    if (Number.isFinite(signalVals[j])) {
      const sv = signalVals[j];
      signal.push({ time, value: sv });
      histogram.push({ time, value: m - sv });
    }
  }
  return { macd, signal, histogram };
}

export function computeStochRSI(candles, rsiPeriod = 14, stochPeriod = 14, kSmooth = 3, dSmooth = 3) {
  const rp = clampInt(rsiPeriod, 14, 2, 500);
  const sp = clampInt(stochPeriod, 14, 2, 500);
  const ks = clampInt(kSmooth, 3, 1, 50);
  const ds = clampInt(dSmooth, 3, 1, 50);
  if (!Array.isArray(candles) || candles.length < rp + sp + ks) {
    return { k: [], d: [] };
  }

  const rsiArr = computeRSIArray(candles, rp);
  const rawStoch = [];
  const stochTimes = [];

  for (let i = rp + sp - 1; i < candles.length; i += 1) {
    let minRsi = Infinity;
    let maxRsi = -Infinity;
    let valid = true;
    for (let j = i - sp + 1; j <= i; j += 1) {
      if (!Number.isFinite(rsiArr[j])) {
        valid = false;
        break;
      }
      if (rsiArr[j] < minRsi) minRsi = rsiArr[j];
      if (rsiArr[j] > maxRsi) maxRsi = rsiArr[j];
    }
    if (!valid) continue;
    const range = maxRsi - minRsi;
    const value = range === 0 ? 50 : ((rsiArr[i] - minRsi) / range) * 100;
    rawStoch.push(value);
    stochTimes.push(candles[i].time);
  }

  const k = [];
  const kVals = [];
  const kTimes = [];
  for (let i = ks - 1; i < rawStoch.length; i += 1) {
    let sum = 0;
    for (let j = i - ks + 1; j <= i; j += 1) sum += rawStoch[j];
    const v = sum / ks;
    k.push({ time: stochTimes[i], value: v });
    kVals.push(v);
    kTimes.push(stochTimes[i]);
  }

  const d = [];
  for (let i = ds - 1; i < kVals.length; i += 1) {
    let sum = 0;
    for (let j = i - ds + 1; j <= i; j += 1) sum += kVals[j];
    d.push({ time: kTimes[i], value: sum / ds });
  }

  return { k, d };
}

