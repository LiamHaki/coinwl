const COINPAPRIKA_TICKERS_URL = 'https://api.coinpaprika.com/v1/tickers?quotes=USD';
const COINGECKO_MARKETS_URL = 'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1';
const MARKET_CAP_CACHE_KEY = 'coinwatch-marketcaps-v1';
const MARKET_CAP_CACHE_TTL_MS = 10 * 60 * 1000;

export function normalizeMarketCapSymbol(symbol) {
  const trimmed = String(symbol || '').trim();
  if (/^k[A-Z]{2,}$/.test(trimmed)) return trimmed.slice(1).toUpperCase();
  const upper = trimmed.toUpperCase();
  if (/^1000[A-Z0-9]+$/.test(upper) && upper.length > 4) return upper.slice(4);
  return upper;
}

export function getCoinMarketCap(symbol, marketCaps) {
  if (!marketCaps || typeof marketCaps !== 'object') return null;
  const upper = String(symbol || '').trim().toUpperCase();
  if (!upper) return null;
  const direct = Number(marketCaps[upper]);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const normalized = normalizeMarketCapSymbol(symbol);
  if (normalized && normalized !== upper) {
    const fallback = Number(marketCaps[normalized]);
    if (Number.isFinite(fallback) && fallback > 0) return fallback;
  }
  return null;
}

function readCachedMarketCaps() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(MARKET_CAP_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.data || Date.now() - parsed.cachedAt > MARKET_CAP_CACHE_TTL_MS) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCachedMarketCaps(data) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MARKET_CAP_CACHE_KEY, JSON.stringify({
      cachedAt: Date.now(),
      data,
    }));
  } catch {
    // Ignore storage quota errors
  }
}

function parseCoinPaprikaMarketCaps(rows) {
  const bestBySymbol = new Map();
  if (!Array.isArray(rows)) return {};
  for (const item of rows) {
    const sym = String(item?.symbol || '').trim().toUpperCase();
    const mc = Number(item?.quotes?.USD?.market_cap);
    if (!sym || !Number.isFinite(mc) || mc <= 0) continue;
    const rank = Number(item?.rank) > 0 ? Number(item.rank) : Number.MAX_SAFE_INTEGER;
    const prev = bestBySymbol.get(sym);
    if (!prev || rank < prev.rank || (rank === prev.rank && mc > prev.mc)) {
      bestBySymbol.set(sym, { mc, rank });
    }
  }
  const result = {};
  for (const [sym, entry] of bestBySymbol.entries()) {
    result[sym] = entry.mc;
  }
  return result;
}

function parseCoinGeckoMarketCaps(rows) {
  const result = {};
  if (!Array.isArray(rows)) return result;
  for (const item of rows) {
    const sym = String(item?.symbol || '').trim().toUpperCase();
    const mc = Number(item?.market_cap);
    if (!sym || !Number.isFinite(mc) || mc <= 0) continue;
    if (!(sym in result)) {
      result[sym] = mc;
    }
  }
  return result;
}

export async function fetchMarketCaps({ bypassCache = false, fetchImplementation = fetch } = {}) {
  if (!bypassCache) {
    const cached = readCachedMarketCaps();
    if (cached && Object.keys(cached).length > 0) return cached;
  }

  let data = {};
  try {
    const res = await fetchImplementation(COINPAPRIKA_TICKERS_URL);
    if (!res.ok) throw new Error(`CoinPaprika HTTP ${res.status}`);
    const rows = await res.json();
    data = parseCoinPaprikaMarketCaps(rows);
  } catch (err) {
    console.warn('CoinPaprika market cap fetch failed, trying CoinGecko fallback:', err);
  }

  if (!Object.keys(data).length) {
    const fallbackRes = await fetchImplementation(COINGECKO_MARKETS_URL);
    if (!fallbackRes.ok) throw new Error(`CoinGecko HTTP ${fallbackRes.status}`);
    const fallbackRows = await fallbackRes.json();
    data = parseCoinGeckoMarketCaps(fallbackRows);
  }

  if (Object.keys(data).length > 0) {
    writeCachedMarketCaps(data);
  }
  return data;
}
