export const SCREENER_STORAGE_KEY = 'coinwatch-screener-filters-v1';
export const SCREENER_OPEN_STORAGE_KEY = 'coinwatch-screener-open-v1';

export const EMPTY_SCREENER_FILTERS = Object.freeze({
  minVolumeM: '',
  minMarketCapM: '',
  maxMarketCapM: '',
  minVolumeChange24h: '',
  minRsBtc14d: '',
  maxDistKijunPct: '',
  maxAtrRatio: '',
  maxRange30dPct: '',
  minPos60dPct: '',
  minCmf14: '',
});

/**
 * 14D (hoặc N-day) % return trên chuỗi nến 1D đã đóng (cũ -> mới).
 */
export function computeReturnPct(candles, lookbackDays = 14) {
  if (!Array.isArray(candles) || candles.length < lookbackDays + 1) return null;
  const latest = candles[candles.length - 1]?.close;
  const past = candles[candles.length - 1 - lookbackDays]?.close;
  if (!(Number.isFinite(latest) && Number.isFinite(past) && past > 0)) return null;
  return ((latest - past) / past) * 100;
}

/**
 * Tiêu chí 5 — Khoảng cách % từ giá đóng cửa tới Kijun 26.
 */
export function computeDistKijunPct(close, kijunValue) {
  if (!(Number.isFinite(close) && Number.isFinite(kijunValue) && kijunValue > 0)) return null;
  return ((close - kijunValue) / kijunValue) * 100;
}

/**
 * Tiêu chí 6 — Độ nén nền ATR Ratio (NATR 14 hiện tại / trung vị NATR 14 trong tối đa 60 phiên gần nhất).
 * Dùng Normalized ATR (ATR14 / Close) theo Wilder's RMA để không bị lệch thang giá khi coin đã biến động 1-2 tháng trước.
 */
export function computeAtrRatio(candles, atrPeriod = 14, baselineWindow = 60) {
  if (!Array.isArray(candles) || candles.length < atrPeriod + 1) return null;
  const len = candles.length;
  const tr = new Array(len).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < len; i += 1) {
    const highLow = candles[i].high - candles[i].low;
    const highClose = Math.abs(candles[i].high - candles[i - 1].close);
    const lowClose = Math.abs(candles[i].low - candles[i - 1].close);
    tr[i] = Math.max(highLow, highClose, lowClose);
  }

  let sum = 0;
  for (let i = 1; i <= atrPeriod; i += 1) sum += tr[i];
  let atr = sum / atrPeriod;
  const natrSeries = [];
  if (candles[atrPeriod].close > 0 && Number.isFinite(atr)) {
    natrSeries.push(atr / candles[atrPeriod].close);
  }
  for (let i = atrPeriod + 1; i < len; i += 1) {
    atr = (atr * (atrPeriod - 1) + tr[i]) / atrPeriod;
    if (candles[i].close > 0 && Number.isFinite(atr)) {
      natrSeries.push(atr / candles[i].close);
    }
  }

  if (natrSeries.length < 10) return null;
  const windowSlice = natrSeries.slice(-baselineWindow);
  const currentNatr = windowSlice[windowSlice.length - 1];
  const sorted = [...windowSlice].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianNatr = sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;

  if (!(Number.isFinite(currentNatr) && Number.isFinite(medianNatr) && medianNatr > 0)) {
    return null;
  }
  return currentNatr / medianNatr;
}

/**
 * Tiêu chí 7 — Độ rộng hộp 30 ngày: (MaxHigh30 - MinLow30) / MinLow30 * 100%.
 */
export function computeRangePct(candles, windowDays = 30) {
  if (!Array.isArray(candles) || candles.length < windowDays) return null;
  const slice = candles.slice(-windowDays);
  let maxHigh = -Infinity;
  let minLow = Infinity;
  for (const c of slice) {
    if (!Number.isFinite(c.high) || !Number.isFinite(c.low)) return null;
    if (c.high > maxHigh) maxHigh = c.high;
    if (c.low < minLow) minLow = c.low;
  }
  if (!(minLow > 0 && maxHigh >= minLow)) return null;
  return ((maxHigh - minLow) / minLow) * 100;
}

/**
 * Tiêu chí 8 — Vị trí giá đóng cửa trong hộp 60 ngày: (Close - MinLow60) / (MaxHigh60 - MinLow60) * 100%, kẹp [0, 100].
 */
export function computeBoxPositionPct(candles, windowDays = 60) {
  if (!Array.isArray(candles) || candles.length < windowDays) return null;
  const slice = candles.slice(-windowDays);
  let maxHigh = -Infinity;
  let minLow = Infinity;
  for (const c of slice) {
    if (!Number.isFinite(c.high) || !Number.isFinite(c.low)) return null;
    if (c.high > maxHigh) maxHigh = c.high;
    if (c.low < minLow) minLow = c.low;
  }
  const close = slice[slice.length - 1]?.close;
  const span = maxHigh - minLow;
  if (!(Number.isFinite(close) && Number.isFinite(span) && span > 0)) return null;
  const raw = ((close - minLow) / span) * 100;
  return Math.min(100, Math.max(0, raw));
}

/**
 * Tiêu chí 9 — Dòng tiền tích lũy CMF 14D (Chaikin Money Flow):
 * MFM = ((Close - Low) - (High - Close)) / (High - Low), MFV = MFM * Volume, CMF14 = Sum(MFV,14) / Sum(Vol,14).
 */
export function computeCMF(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length < period) return null;
  const slice = candles.slice(-period);
  let sumMfv = 0;
  let sumVol = 0;
  for (const c of slice) {
    if (!Number.isFinite(c.volume) || c.volume < 0) return null;
    if (!Number.isFinite(c.high) || !Number.isFinite(c.low) || !Number.isFinite(c.close)) return null;
    const hl = c.high - c.low;
    const mfm = hl > 0 ? ((c.close - c.low) - (c.high - c.close)) / hl : 0;
    sumMfv += mfm * c.volume;
    sumVol += c.volume;
  }
  if (!(sumVol > 0)) return null;
  return sumMfv / sumVol;
}

/**
 * Tính trọn bộ chỉ số 1D cho một coin trong lần quét Kijun hằng ngày.
 */
export function computeDailyScreenerMetrics(candles, kijunValue) {
  const latestClose = Array.isArray(candles) && candles.length
    ? candles[candles.length - 1]?.close
    : null;
  return {
    return14d: computeReturnPct(candles, 14),
    dist_kijun_pct: computeDistKijunPct(latestClose, kijunValue),
    atr_ratio_14_60: computeAtrRatio(candles, 14, 60),
    range_30d_pct: computeRangePct(candles, 30),
    pos_60d_pct: computeBoxPositionPct(candles, 60),
    cmf_14: computeCMF(candles, 14),
  };
}

export function parseFilterNumber(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function loadScreenerFilters() {
  if (typeof window === 'undefined') return { ...EMPTY_SCREENER_FILTERS };
  try {
    const raw = window.localStorage.getItem(SCREENER_STORAGE_KEY);
    if (!raw) return { ...EMPTY_SCREENER_FILTERS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...EMPTY_SCREENER_FILTERS };
    const next = { ...EMPTY_SCREENER_FILTERS };
    for (const key of Object.keys(EMPTY_SCREENER_FILTERS)) {
      if (parsed[key] !== undefined && parsed[key] !== null) {
        next[key] = String(parsed[key]);
      }
    }
    return next;
  } catch {
    return { ...EMPTY_SCREENER_FILTERS };
  }
}

export function saveScreenerFilters(filters) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SCREENER_STORAGE_KEY, JSON.stringify(filters));
  } catch {
    // Ignore storage quota errors
  }
}

export function countActiveScreenerFilters(filters) {
  if (!filters || typeof filters !== 'object') return 0;
  let count = 0;
  if (parseFilterNumber(filters.minVolumeM) !== null) count += 1;
  if (parseFilterNumber(filters.minMarketCapM) !== null || parseFilterNumber(filters.maxMarketCapM) !== null) count += 1;
  if (parseFilterNumber(filters.minVolumeChange24h) !== null) count += 1;
  if (parseFilterNumber(filters.minRsBtc14d) !== null) count += 1;
  if (parseFilterNumber(filters.maxDistKijunPct) !== null) count += 1;
  if (parseFilterNumber(filters.maxAtrRatio) !== null) count += 1;
  if (parseFilterNumber(filters.maxRange30dPct) !== null) count += 1;
  if (parseFilterNumber(filters.minPos60dPct) !== null) count += 1;
  if (parseFilterNumber(filters.minCmf14) !== null) count += 1;
  return count;
}

export function hasActiveWyckoffSnapshotFilter(filters) {
  if (!filters || typeof filters !== 'object') return false;
  return (
    parseFilterNumber(filters.minRsBtc14d) !== null
    || parseFilterNumber(filters.maxAtrRatio) !== null
    || parseFilterNumber(filters.maxRange30dPct) !== null
    || parseFilterNumber(filters.minPos60dPct) !== null
    || parseFilterNumber(filters.minCmf14) !== null
  );
}

export function getActiveScreenerChips(filters) {
  if (!filters || typeof filters !== 'object') return [];
  const chips = [];
  const minVol = parseFilterNumber(filters.minVolumeM);
  if (minVol !== null) {
    chips.push({
      id: 'vol',
      label: `Vol 24h ≥ $${minVol >= 1 ? `${minVol}M` : `${Math.round(minVol * 1000)}K`}`,
      clearPatch: { minVolumeM: '' },
    });
  }
  const minCap = parseFilterNumber(filters.minMarketCapM);
  const maxCap = parseFilterNumber(filters.maxMarketCapM);
  if (minCap !== null || maxCap !== null) {
    const fmtCap = (m) => (m >= 1000 ? `$${+(m / 1000).toFixed(2)}B` : `$${m}M`);
    const label = minCap !== null && maxCap !== null
      ? `Cap ${fmtCap(minCap)}–${fmtCap(maxCap)}`
      : minCap !== null
        ? `Cap ≥ ${fmtCap(minCap)}`
        : `Cap ≤ ${fmtCap(maxCap)}`;
    chips.push({
      id: 'cap',
      label,
      clearPatch: { minMarketCapM: '', maxMarketCapM: '' },
    });
  }
  const minVolChg = parseFilterNumber(filters.minVolumeChange24h);
  if (minVolChg !== null) {
    chips.push({
      id: 'volChg',
      label: `Vol 24h% ≥ ${minVolChg > 0 ? `+${minVolChg}` : minVolChg}%`,
      clearPatch: { minVolumeChange24h: '' },
    });
  }
  const minRs = parseFilterNumber(filters.minRsBtc14d);
  if (minRs !== null) {
    chips.push({
      id: 'rsBtc',
      label: `VS BTC 14D ≥ ${minRs > 0 ? `+${minRs}` : minRs}%`,
      clearPatch: { minRsBtc14d: '' },
    });
  }
  const maxDist = parseFilterNumber(filters.maxDistKijunPct);
  if (maxDist !== null) {
    chips.push({
      id: 'distKj',
      label: `Dist KJ 0–${maxDist}%`,
      clearPatch: { maxDistKijunPct: '' },
    });
  }
  const maxAtr = parseFilterNumber(filters.maxAtrRatio);
  if (maxAtr !== null) {
    chips.push({
      id: 'atr',
      label: `ATR 14/60 ≤ ${maxAtr}`,
      clearPatch: { maxAtrRatio: '' },
    });
  }
  const maxRange = parseFilterNumber(filters.maxRange30dPct);
  if (maxRange !== null) {
    chips.push({
      id: 'range30',
      label: `Range 30D ≤ ${maxRange}%`,
      clearPatch: { maxRange30dPct: '' },
    });
  }
  const minPos = parseFilterNumber(filters.minPos60dPct);
  if (minPos !== null) {
    chips.push({
      id: 'pos60',
      label: `Pos 60D ≥ ${minPos}%`,
      clearPatch: { minPos60dPct: '' },
    });
  }
  const minCmf = parseFilterNumber(filters.minCmf14);
  if (minCmf !== null) {
    chips.push({
      id: 'cmf14',
      label: `CMF 14D ≥ ${minCmf > 0 ? `+${minCmf}` : minCmf}`,
      clearPatch: { minCmf14: '' },
    });
  }
  return chips;
}

/**
 * Kiểm tra một đồng coin có thoả toàn bộ 9 tiêu chí đang được bật hay không.
 */
export function matchesScreenerFilters(filters, { volume24h, marketCap, signal } = {}) {
  if (!filters || typeof filters !== 'object') return true;

  const minVolM = parseFilterNumber(filters.minVolumeM);
  if (minVolM !== null) {
    if (!Number.isFinite(volume24h) || volume24h < minVolM * 1_000_000) return false;
  }

  const minCapM = parseFilterNumber(filters.minMarketCapM);
  if (minCapM !== null) {
    if (!Number.isFinite(marketCap) || marketCap < minCapM * 1_000_000) return false;
  }

  const maxCapM = parseFilterNumber(filters.maxMarketCapM);
  if (maxCapM !== null) {
    if (!Number.isFinite(marketCap) || marketCap > maxCapM * 1_000_000) return false;
  }

  const minVolChg = parseFilterNumber(filters.minVolumeChange24h);
  if (minVolChg !== null) {
    const val = signal?.volumeChange24h;
    if (!Number.isFinite(val) || val < minVolChg) return false;
  }

  const minRs = parseFilterNumber(filters.minRsBtc14d);
  if (minRs !== null) {
    const val = signal?.rsBtc14d;
    if (!Number.isFinite(val) || val < minRs) return false;
  }

  const maxDist = parseFilterNumber(filters.maxDistKijunPct);
  if (maxDist !== null) {
    const val = signal?.distKijunPct;
    if (!Number.isFinite(val) || val < 0 || val > maxDist) return false;
  }

  const maxAtr = parseFilterNumber(filters.maxAtrRatio);
  if (maxAtr !== null) {
    const val = signal?.atrRatio14_60;
    if (!Number.isFinite(val) || val > maxAtr) return false;
  }

  const maxRange = parseFilterNumber(filters.maxRange30dPct);
  if (maxRange !== null) {
    const val = signal?.range30dPct;
    if (!Number.isFinite(val) || val > maxRange) return false;
  }

  const minPos = parseFilterNumber(filters.minPos60dPct);
  if (minPos !== null) {
    const val = signal?.pos60dPct;
    if (!Number.isFinite(val) || val < minPos) return false;
  }

  const minCmf = parseFilterNumber(filters.minCmf14);
  if (minCmf !== null) {
    const val = signal?.cmf14;
    if (!Number.isFinite(val) || val < minCmf) return false;
  }

  return true;
}
