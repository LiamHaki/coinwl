const COINPAPRIKA_TICKERS_URL = 'https://api.coinpaprika.com/v1/tickers?quotes=USD';
const COINGECKO_MARKETS_URL = 'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&price_change_percentage=7d';
const MARKET_CAP_CACHE_KEY = 'coinwatch-marketcaps-v2';
const MARKET_STATS_CACHE_KEY = 'coinwatch-market-stats-v2';
const MARKET_CAP_CACHE_TTL_MS = 10 * 60 * 1000;

let cachedMarketStats = null;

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

function readCachedMarketStats() {
  if (cachedMarketStats && Object.keys(cachedMarketStats).length > 0) {
    return cachedMarketStats;
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(MARKET_STATS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.data || Date.now() - parsed.cachedAt > MARKET_CAP_CACHE_TTL_MS) {
      return null;
    }
    cachedMarketStats = parsed.data;
    return cachedMarketStats;
  } catch {
    return null;
  }
}

export function getCoinMarketStats(symbol, statsMap = null) {
  const map = statsMap || readCachedMarketStats();
  if (!map || typeof map !== 'object') return null;
  const upper = String(symbol || '').trim().toUpperCase();
  if (!upper) return null;
  if (map[upper]) return map[upper];
  const normalized = normalizeMarketCapSymbol(symbol);
  if (normalized && normalized !== upper && map[normalized]) return map[normalized];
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
    // Ensure companion stats cache exists before serving cached market caps
    const statsRaw = window.localStorage.getItem(MARKET_STATS_CACHE_KEY);
    if (!statsRaw) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCachedMarketCaps(caps, stats) {
  cachedMarketStats = stats;
  if (typeof window === 'undefined') return;
  const cachedAt = Date.now();
  try {
    window.localStorage.setItem(MARKET_CAP_CACHE_KEY, JSON.stringify({
      cachedAt,
      data: caps,
    }));
    window.localStorage.setItem(MARKET_STATS_CACHE_KEY, JSON.stringify({
      cachedAt,
      data: stats,
    }));
  } catch {
    // Ignore storage quota errors
  }
}

function toPositiveOrNull(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function toFiniteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function parseCoinPaprikaMarketData(rows) {
  const bestBySymbol = new Map();
  if (!Array.isArray(rows)) return { caps: {}, stats: {} };
  for (const item of rows) {
    const sym = String(item?.symbol || '').trim().toUpperCase();
    const mc = Number(item?.quotes?.USD?.market_cap);
    if (!sym || !Number.isFinite(mc) || mc <= 0) continue;
    const rawRank = Number(item?.rank);
    const rank = rawRank > 0 ? rawRank : Number.MAX_SAFE_INTEGER;
    const prev = bestBySymbol.get(sym);
    if (!prev || rank < prev.rank || (rank === prev.rank && mc > prev.marketCap)) {
      const price = toPositiveOrNull(item?.quotes?.USD?.price);
      const totalSupply = toPositiveOrNull(item?.total_supply);
      const maxSupply = toPositiveOrNull(item?.max_supply);
      const rawCirculating = toPositiveOrNull(item?.circulating_supply);
      const circulatingSupply = rawCirculating ?? (price ? mc / price : null);
      const supplyCap = maxSupply ?? totalSupply;
      const fdv = (supplyCap && price) ? supplyCap * price : null;
      const marketCapChange24h = toFiniteOrNull(item?.quotes?.USD?.market_cap_change_24h);
      const change7d = toFiniteOrNull(item?.quotes?.USD?.percent_change_7d);
      bestBySymbol.set(sym, {
        marketCap: mc,
        marketCapChange24h,
        change7d,
        circulatingSupply,
        totalSupply,
        maxSupply,
        fdv,
        rank: rawRank > 0 ? rawRank : null,
      });
    }
  }
  const caps = {};
  const stats = {};
  for (const [sym, entry] of bestBySymbol.entries()) {
    caps[sym] = entry.marketCap;
    stats[sym] = entry;
  }
  return { caps, stats };
}

function parseCoinGeckoMarketData(rows) {
  const caps = {};
  const stats = {};
  if (!Array.isArray(rows)) return { caps, stats };
  for (const item of rows) {
    const sym = String(item?.symbol || '').trim().toUpperCase();
    const mc = Number(item?.market_cap);
    if (!sym || !Number.isFinite(mc) || mc <= 0) continue;
    if (!(sym in caps)) {
      const rawRank = Number(item?.market_cap_rank);
      const totalSupply = toPositiveOrNull(item?.total_supply);
      const maxSupply = toPositiveOrNull(item?.max_supply);
      const circulatingSupply = toPositiveOrNull(item?.circulating_supply);
      const fdv = toPositiveOrNull(item?.fully_diluted_valuation);
      const marketCapChange24h = toFiniteOrNull(item?.market_cap_change_percentage_24h);
      const change7d = toFiniteOrNull(item?.price_change_percentage_7d_in_currency);
      caps[sym] = mc;
      stats[sym] = {
        marketCap: mc,
        marketCapChange24h,
        change7d,
        circulatingSupply,
        totalSupply,
        maxSupply,
        fdv,
        rank: rawRank > 0 ? rawRank : null,
      };
    }
  }
  return { caps, stats };
}

export async function fetchMarketCaps({ bypassCache = false, fetchImplementation = fetch } = {}) {
  if (!bypassCache) {
    const cached = readCachedMarketCaps();
    if (cached && Object.keys(cached).length > 0) return cached;
  }

  let parsed = { caps: {}, stats: {} };
  try {
    const res = await fetchImplementation(COINPAPRIKA_TICKERS_URL);
    if (!res.ok) throw new Error(`CoinPaprika HTTP ${res.status}`);
    const rows = await res.json();
    parsed = parseCoinPaprikaMarketData(rows);
  } catch (err) {
    console.warn('CoinPaprika market cap fetch failed, trying CoinGecko fallback:', err);
  }

  if (!Object.keys(parsed.caps).length) {
    const fallbackRes = await fetchImplementation(COINGECKO_MARKETS_URL);
    if (!fallbackRes.ok) throw new Error(`CoinGecko HTTP ${fallbackRes.status}`);
    const fallbackRows = await fallbackRes.json();
    parsed = parseCoinGeckoMarketData(fallbackRows);
  }

  if (Object.keys(parsed.caps).length > 0) {
    writeCachedMarketCaps(parsed.caps, parsed.stats);
  }
  return parsed.caps;
}
