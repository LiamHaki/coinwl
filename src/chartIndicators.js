export const INDICATOR_STORAGE_KEY = 'coinwatch-chart-indicators-v1';

export const DEFAULT_INDICATORS = [
  { id: 'kijun26', kind: 'kijun', label: 'Kijun', enabled: true, period: 26, color: '#d92d20', group: 'overlay' },
  { id: 'ichimoku', kind: 'ichimoku', label: 'Ichimoku Cloud', enabled: false, tenkan: 9, kijun: 26, senkouB: 52, group: 'overlay' },
  { id: 'orderbookLiquidity', kind: 'orderbookLiquidity', label: 'Bid/Ask Liquidity', enabled: false, color: '#22c55e', group: 'overlay' },
  { id: 'liqHeatmap', kind: 'liqHeatmap', label: 'Est. Liq Heatmap', enabled: false, color: '#eab308', group: 'overlay' },
  { id: 'footprint', kind: 'footprint', label: 'Footprint', enabled: false, rows: 10, color: '#38bdf8', group: 'overlay' },
  { id: 'rsi', kind: 'rsi', label: 'RSI', enabled: false, period: 14, color: '#a855f7', group: 'oscillator' },
  { id: 'macd', kind: 'macd', label: 'MACD', enabled: false, fast: 12, slow: 26, signal: 9, group: 'oscillator' },
  { id: 'atr', kind: 'atr', label: 'ATR', enabled: false, period: 14, color: '#f97316', group: 'oscillator' },
  { id: 'stochRsi', kind: 'stochRsi', label: 'Stoch RSI', enabled: false, rsiPeriod: 14, stochPeriod: 14, kSmooth: 3, dSmooth: 3, group: 'oscillator' },
  { id: 'vsBtc', kind: 'vsBtc', label: 'VS BTC (D)', enabled: false, period: 14, color: '#8ab4f8', group: 'oscillator' },
  { id: 'volumeDelta', kind: 'volumeDelta', label: 'Volume Delta', enabled: false, color: '#22c55e', group: 'oscillator' },
  { id: 'cvd', kind: 'cvd', label: 'CVD', enabled: false, color: '#10b981', group: 'oscillator' },
  { id: 'spotPerpCvd', kind: 'spotPerpCvd', label: 'Spot vs Perp CVD', enabled: false, color: '#f59e0b', group: 'oscillator' },
  { id: 'openInterest', kind: 'openInterest', label: 'Open Interest (OI)', enabled: false, color: '#38bdf8', group: 'oscillator' },
  { id: 'fundingRate', kind: 'fundingRate', label: 'Funding Rate', enabled: false, color: '#a855f7', group: 'oscillator' },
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
      if ('rows' in def) merged.rows = clampInt(override.rows, def.rows, 6, 20);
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

export function buildFutureTimestamps(candles, count = 26) {
  const n = Math.floor(Number(count));
  if (!Array.isArray(candles) || !candles.length || !Number.isFinite(n) || n <= 0) {
    return [];
  }
  const lastTime = Number(candles[candles.length - 1].time);
  if (!Number.isFinite(lastTime)) return [];
  const stepSec = estimateCandleStepSeconds(candles);
  const out = [];

  if (stepSec >= 25 * 86400) {
    const base = new Date(lastTime * 1000);
    let prev = lastTime;
    for (let k = 1; k <= n; k += 1) {
      let next = Math.floor(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + k, 1) / 1000);
      if (next <= prev) next = prev + stepSec;
      out.push(next);
      prev = next;
    }
    return out;
  }

  for (let k = 1; k <= n; k += 1) {
    out.push(lastTime + k * stepSec);
  }
  return out;
}

export function computeIchimoku(candles, tenkanPeriod = 9, kijunPeriod = 26, senkouBPeriod = 52) {
  if (!Array.isArray(candles) || !candles.length) {
    return { tenkan: [], kijun: [], senkouA: [], senkouB: [], chikou: [], cloud: [] };
  }
  const tArr = computeMidlineSeries(candles, tenkanPeriod);
  const kArr = computeMidlineSeries(candles, kijunPeriod);
  const sbArr = computeMidlineSeries(candles, senkouBPeriod);
  const displacement = clampInt(kijunPeriod, 26, 1, 200);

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
  const futureTimes = buildFutureTimestamps(candles, displacement);
  for (let k = 1; k <= futureTimes.length; k += 1) {
    const futureTime = futureTimes[k - 1];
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

export function computeVolumeDelta(candles) {
  if (!Array.isArray(candles) || !candles.length) return [];
  const points = [];
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (!c || !Number.isFinite(c.time) || !Number.isFinite(c.volume) || !Number.isFinite(c.takerBuyQuote)) {
      continue;
    }
    const buy = Math.max(0, c.takerBuyQuote);
    const sell = Math.max(0, c.volume - buy);
    const delta = 2 * buy - c.volume;
    points.push({
      time: c.time,
      value: delta,
      buy,
      sell,
    });
  }
  return points;
}

export function computeCVD(candles) {
  const deltas = computeVolumeDelta(candles);
  if (!deltas.length) return [];
  let running = 0;
  return deltas.map((pt) => {
    running += pt.value;
    return {
      time: pt.time,
      value: running,
    };
  });
}

export function computeSpotVsPerpCVD(spotCandles, perpCandles, maxBars = 300) {
  const spotDeltas = computeVolumeDelta(spotCandles);
  const perpDeltas = computeVolumeDelta(perpCandles);
  if (!spotDeltas.length || !perpDeltas.length) {
    return { spot: [], perp: [], spotDeltaTotal: 0, perpDeltaTotal: 0 };
  }

  const perpByTime = new Map(perpDeltas.map((pt) => [pt.time, pt.value]));
  const aligned = [];
  for (const pt of spotDeltas) {
    if (!perpByTime.has(pt.time)) continue;
    aligned.push({
      time: pt.time,
      spotDelta: pt.value,
      perpDelta: perpByTime.get(pt.time),
    });
  }

  const limit = Math.max(2, Math.floor(Number(maxBars) || 300));
  const slice = aligned.length > limit ? aligned.slice(-limit) : aligned;
  if (!slice.length) {
    return { spot: [], perp: [], spotDeltaTotal: 0, perpDeltaTotal: 0 };
  }

  let spotCum = 0;
  let perpCum = 0;
  const spot = [];
  const perp = [];
  for (let i = 0; i < slice.length; i += 1) {
    if (i > 0) {
      spotCum += slice[i].spotDelta;
      perpCum += slice[i].perpDelta;
    }
    spot.push({ time: slice[i].time, value: spotCum });
    perp.push({ time: slice[i].time, value: perpCum });
  }

  return {
    spot,
    perp,
    spotDeltaTotal: spotCum,
    perpDeltaTotal: perpCum,
  };
}

export function computeEstimatedLiquidationHeatmap(candles, oiSeries = []) {
  if (!Array.isArray(candles) || candles.length < 10) return [];
  const slice = candles.slice(-90);
  const lastClose = Number(slice[slice.length - 1]?.close);
  if (!Number.isFinite(lastClose) || lastClose <= 0) return [];

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let totalVol = 0;
  for (const c of slice) {
    if (Number.isFinite(c.low) && c.low < minPrice) minPrice = c.low;
    if (Number.isFinite(c.high) && c.high > maxPrice) maxPrice = c.high;
    if (Number.isFinite(c.volume) && c.volume > 0) totalVol += c.volume;
  }

  const priceLowBound = Math.min(minPrice * 0.90, lastClose * 0.84);
  const priceHighBound = Math.max(maxPrice * 1.10, lastClose * 1.16);
  const priceRange = priceHighBound - priceLowBound;
  if (!Number.isFinite(priceRange) || priceRange <= 0) return [];

  const bucketCount = 48;
  const step = priceRange / bucketCount;
  const buckets = Array.from({ length: bucketCount }, (_, idx) => {
    const low = priceLowBound + idx * step;
    return {
      priceLow: low,
      priceHigh: low + step,
      midPrice: low + step / 2,
      rawWeight: 0,
      longWeight: 0,
      shortWeight: 0,
      earliestTime: Infinity,
    };
  });

  const latestOi = Array.isArray(oiSeries) && oiSeries.length
    ? Number(oiSeries[oiSeries.length - 1]?.oiUsd)
    : NaN;
  const oiScale = Number.isFinite(latestOi) && latestOi > 0 ? latestOi : Math.max(1, totalVol * 0.25);
  const leverages = [
    { mult: 10, dist: 0.095, weight: 0.40 },
    { mult: 25, dist: 0.038, weight: 0.35 },
    { mult: 50, dist: 0.019, weight: 0.25 },
  ];

  let totalWeight = 0;
  for (let i = 0; i < slice.length; i += 1) {
    const c = slice[i];
    if (!Number.isFinite(c.close) || c.close <= 0) continue;
    const recencyWeight = 0.4 + 0.6 * (i / Math.max(1, slice.length - 1));
    const volWeight = (Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 1) * recencyWeight;
    const anchor = (c.high + c.low + c.close) / 3;

    for (const lev of leverages) {
      const w = volWeight * lev.weight;
      // Short liquidation above anchor
      const shortLiq = anchor * (1 + lev.dist);
      if (shortLiq > lastClose * 1.003 && shortLiq >= priceLowBound && shortLiq <= priceHighBound) {
        const idx = Math.min(bucketCount - 1, Math.floor((shortLiq - priceLowBound) / step));
        buckets[idx].rawWeight += w;
        buckets[idx].shortWeight += w;
        buckets[idx].earliestTime = Math.min(buckets[idx].earliestTime, c.time);
        totalWeight += w;
      }
      // Long liquidation below anchor
      const longLiq = anchor * (1 - lev.dist);
      if (longLiq < lastClose * 0.997 && longLiq >= priceLowBound && longLiq <= priceHighBound) {
        const idx = Math.min(bucketCount - 1, Math.floor((longLiq - priceLowBound) / step));
        buckets[idx].rawWeight += w;
        buckets[idx].longWeight += w;
        buckets[idx].earliestTime = Math.min(buckets[idx].earliestTime, c.time);
        totalWeight += w;
      }
    }
  }

  let maxBucketWeight = 0;
  for (const b of buckets) {
    if (b.rawWeight > maxBucketWeight) maxBucketWeight = b.rawWeight;
  }
  if (maxBucketWeight <= 0) return [];

  const fallbackStartTime = slice[0].time;
  return buckets
    .map((b) => {
      const intensity = b.rawWeight / maxBucketWeight;
      return {
        priceLow: b.priceLow,
        priceHigh: b.priceHigh,
        midPrice: b.midPrice,
        intensity,
        side: b.shortWeight >= b.longWeight ? 'short_liq' : 'long_liq',
        estimatedUsd: totalWeight > 0 ? (b.rawWeight / totalWeight) * oiScale : 0,
        startTime: Number.isFinite(b.earliestTime) ? b.earliestTime : fallbackStartTime,
      };
    })
    .filter((b) => b.intensity >= 0.15);
}

export function buildOrderFlowSummarySnapshot({
  candles = [],
  perpCandles = [],
  derivativesData = null,
  timeframe = '4h',
} = {}) {
  const spotDeltas = computeVolumeDelta(candles);
  const perpList = Array.isArray(perpCandles) && perpCandles.length
    ? perpCandles
    : (Array.isArray(derivativesData?.perpCandles) ? derivativesData.perpCandles : []);
  const perpDeltas = computeVolumeDelta(perpList);
  const recentWindow = timeframe === '1d' ? 7 : 18;

  const spotRecent = spotDeltas.slice(-recentWindow);
  const perpRecent = perpDeltas.slice(-recentWindow);
  const spotDeltaRecentUsd = spotRecent.length
    ? spotRecent.reduce((sum, pt) => sum + pt.value, 0)
    : null;
  const perpDeltaRecentUsd = perpRecent.length
    ? perpRecent.reduce((sum, pt) => sum + pt.value, 0)
    : null;

  let cvdSignal = '';
  if (Number.isFinite(spotDeltaRecentUsd) && Number.isFinite(perpDeltaRecentUsd)) {
    if (spotDeltaRecentUsd > 0 && perpDeltaRecentUsd <= 0) {
      cvdSignal = 'Spot buying / absorbing while Perps sell (bullish absorption)';
    } else if (spotDeltaRecentUsd <= 0 && perpDeltaRecentUsd > 0) {
      cvdSignal = 'Perps chasing longs while Spot sells (bearish divergence risk)';
    } else if (spotDeltaRecentUsd > 0 && perpDeltaRecentUsd > 0) {
      cvdSignal = 'Spot and Perps both net buying (aligned demand)';
    } else {
      cvdSignal = 'Spot and Perps both net selling (aligned distribution)';
    }
  } else if (Number.isFinite(spotDeltaRecentUsd)) {
    cvdSignal = spotDeltaRecentUsd >= 0 ? 'Spot net buying' : 'Spot net selling';
  }

  const oiSeries = Array.isArray(derivativesData?.openInterest) ? derivativesData.openInterest : [];
  const oiLatest = oiSeries.length ? Number(oiSeries[oiSeries.length - 1]?.oiUsd) : NaN;
  const oiLatestUsd = Number.isFinite(oiLatest) ? oiLatest : null;
  let oiChange7dPct = null;
  if (oiSeries.length >= 2 && Number.isFinite(oiLatestUsd)) {
    const targetSec = oiSeries[oiSeries.length - 1].time - 7 * 86400;
    let refPoint = oiSeries[0];
    for (const pt of oiSeries) {
      if (pt.time <= targetSec) refPoint = pt;
      else break;
    }
    if (refPoint && Number.isFinite(refPoint.oiUsd) && refPoint.oiUsd > 0) {
      oiChange7dPct = ((oiLatestUsd - refPoint.oiUsd) / refPoint.oiUsd) * 100;
    }
  }

  const fundingSeries = Array.isArray(derivativesData?.fundingRates) ? derivativesData.fundingRates : [];
  const fundingLatest = fundingSeries.length ? Number(fundingSeries[fundingSeries.length - 1]?.rate) * 100 : NaN;
  const fundingLatestPct = Number.isFinite(fundingLatest) ? fundingLatest : null;
  const fundingRecent = fundingSeries.slice(-21);
  const fundingAvgPct = fundingRecent.length
    ? fundingRecent.reduce((sum, pt) => sum + Number(pt.rate || 0) * 100, 0) / fundingRecent.length
    : null;

  const ob = derivativesData?.orderbook || null;
  const bidRatio5Pct = Number.isFinite(ob?.bidRatio5Pct) ? ob.bidRatio5Pct * 100 : null;
  const topBidWall = ob?.topBidWall || null;
  const topAskWall = ob?.topAskWall || null;

  const liqBands = computeEstimatedLiquidationHeatmap(candles, oiSeries);
  const shortLiqs = liqBands.filter((b) => b.side === 'short_liq').sort((a, b) => b.intensity - a.intensity);
  const longLiqs = liqBands.filter((b) => b.side === 'long_liq').sort((a, b) => b.intensity - a.intensity);
  const nearestShortLiqPrice = shortLiqs[0]?.midPrice ?? null;
  const nearestLongLiqPrice = longLiqs[0]?.midPrice ?? null;

  const hasAny = (
    spotDeltaRecentUsd !== null
    || perpDeltaRecentUsd !== null
    || oiLatestUsd !== null
    || fundingLatestPct !== null
    || bidRatio5Pct !== null
    || nearestShortLiqPrice !== null
    || nearestLongLiqPrice !== null
  );
  if (!hasAny) return null;

  return {
    windowBars: recentWindow,
    timeframe,
    spotDeltaRecentUsd,
    perpDeltaRecentUsd,
    cvdSignal,
    oiLatestUsd,
    oiChange7dPct,
    fundingLatestPct,
    fundingAvgPct,
    bidRatio5Pct,
    topBidWall,
    topAskWall,
    nearestShortLiqPrice,
    nearestLongLiqPrice,
  };
}

/**
 * Builds grouped Bid×Ask Footprint profiles for parent candles from finer sub-candles
 * (e.g. 15m -> 1D, 5m -> 4H, 1m -> 1H). Each parent candle is grouped into `rows`
 * price buckets (6..20, default 10) while preserving exact total Buy, Sell, and Delta.
 */
export function computeFootprintProfiles(
  parentCandles,
  subCandles,
  { rows = 10, parentStepSec = 14400 } = {},
) {
  if (!Array.isArray(parentCandles) || !parentCandles.length || !Array.isArray(subCandles) || !subCandles.length) {
    return [];
  }

  const rowCount = clampInt(rows, 10, 6, 20);
  const stepSec = Number.isFinite(Number(parentStepSec)) && Number(parentStepSec) > 0
    ? Number(parentStepSec)
    : 14400;

  const firstSubTime = Number(subCandles[0].time);
  if (!Number.isFinite(firstSubTime)) return [];

  let subIdx = 0;
  const profiles = [];

  for (let i = 0; i < parentCandles.length; i += 1) {
    const parent = parentCandles[i];
    const startSec = Number(parent?.time);
    if (!Number.isFinite(startSec)) continue;
    const endSec = (i + 1 < parentCandles.length && Number.isFinite(Number(parentCandles[i + 1].time)))
      ? Number(parentCandles[i + 1].time)
      : startSec + stepSec;

    if (endSec <= firstSubTime) continue;

    while (subIdx < subCandles.length && Number(subCandles[subIdx].time) < startSec) {
      subIdx += 1;
    }

    const bucketSubs = [];
    let scan = subIdx;
    while (scan < subCandles.length && Number(subCandles[scan].time) < endSec) {
      bucketSubs.push(subCandles[scan]);
      scan += 1;
    }
    subIdx = scan;

    if (!bucketSubs.length) continue;

    const pLow = Number(parent.low);
    const pHigh = Number(parent.high);
    if (!Number.isFinite(pLow) || !Number.isFinite(pHigh)) continue;

    const span = pHigh - pLow;
    const binStep = span > 0 ? span / rowCount : 0;

    const bins = Array.from({ length: rowCount }, (_, r) => {
      const priceLow = pLow + r * binStep;
      const priceHigh = r === rowCount - 1 ? pHigh : priceLow + binStep;
      return {
        priceLow,
        priceHigh,
        buy: 0,
        sell: 0,
        total: 0,
        isPoc: false,
        buyImbalance: false,
        sellImbalance: false,
      };
    });

    let totalBuy = 0;
    let totalSell = 0;
    let hasBuySellSplit = false;

    for (let s = 0; s < bucketSubs.length; s += 1) {
      const sub = bucketSubs[s];
      const vol = Number(sub.volume);
      if (!Number.isFinite(vol) || vol <= 0) continue;

      let buy;
      let sell;
      if (Number.isFinite(sub.takerBuyQuote)) {
        hasBuySellSplit = true;
        buy = Math.max(0, Math.min(vol, Number(sub.takerBuyQuote)));
        sell = Math.max(0, vol - buy);
      } else {
        buy = vol / 2;
        sell = vol / 2;
      }

      totalBuy += buy;
      totalSell += sell;

      if (binStep <= 0) {
        const midIdx = Math.floor(rowCount / 2);
        bins[midIdx].buy += buy;
        bins[midIdx].sell += sell;
        bins[midIdx].total += vol;
        continue;
      }

      const sLow = Math.max(pLow, Math.min(pHigh, Number(sub.low)));
      const sHigh = Math.max(sLow, Math.min(pHigh, Number(sub.high)));
      const subSpan = sHigh - sLow;

      if (subSpan <= 0) {
        const idx = Math.min(rowCount - 1, Math.max(0, Math.floor((sLow - pLow) / binStep)));
        bins[idx].buy += buy;
        bins[idx].sell += sell;
        bins[idx].total += vol;
      } else {
        const startBin = Math.min(rowCount - 1, Math.max(0, Math.floor((sLow - pLow) / binStep)));
        const endBin = Math.min(rowCount - 1, Math.max(startBin, Math.floor((sHigh - pLow) / binStep)));
        for (let r = startBin; r <= endBin; r += 1) {
          const bLow = bins[r].priceLow;
          const bHigh = bins[r].priceHigh;
          const overlap = Math.max(0, Math.min(sHigh, bHigh) - Math.max(sLow, bLow));
          if (overlap <= 0) continue;
          const frac = overlap / subSpan;
          bins[r].buy += buy * frac;
          bins[r].sell += sell * frac;
          bins[r].total += vol * frac;
        }
      }
    }

    let pocIndex = 0;
    let maxRowTotal = 0;
    for (let r = 0; r < bins.length; r += 1) {
      if (bins[r].total > maxRowTotal) {
        maxRowTotal = bins[r].total;
        pocIndex = r;
      }
    }

    if (maxRowTotal <= 0) continue;

    bins[pocIndex].isPoc = true;
    if (hasBuySellSplit) {
      for (let r = 0; r < bins.length; r += 1) {
        const row = bins[r];
        if (row.buy >= maxRowTotal * 0.15 && (row.sell <= 0 || row.buy >= row.sell * 3)) {
          row.buyImbalance = true;
        }
        if (row.sell >= maxRowTotal * 0.15 && (row.buy <= 0 || row.sell >= row.buy * 3)) {
          row.sellImbalance = true;
        }
      }
    }

    profiles.push({
      time: startSec,
      low: pLow,
      high: pHigh,
      delta: totalBuy - totalSell,
      totalBuy,
      totalSell,
      hasBuySellSplit,
      pocIndex,
      rows: bins,
    });
  }

  return profiles;
}

