const COINPAPRIKA_API = 'https://api.coinpaprika.com/v1';
const CACHE_PREFIX = 'coinwatch-project-info-v3:';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function normalizeSearchSymbol(symbol) {
  const upper = String(symbol || '').trim().toUpperCase();
  if (/^K[A-Z]{2,}$/.test(upper)) return upper.slice(1);
  if (/^1000[A-Z0-9]+$/.test(upper)) return upper.slice(4);
  return upper;
}

function readCachedMetadata(symbol) {
  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${symbol}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - parsed.cachedAt > CACHE_TTL_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCachedMetadata(symbol, data) {
  try {
    window.localStorage.setItem(`${CACHE_PREFIX}${symbol}`, JSON.stringify({
      cachedAt: Date.now(),
      data,
    }));
  } catch {
    // Ignore storage quota errors
  }
}

function pickFirstUrl(list) {
  if (!Array.isArray(list)) return '';
  return list.find((item) => typeof item === 'string' && /^https?:\/\//i.test(item)) || '';
}

function normalizePlatformId(rawPlatform) {
  const key = String(rawPlatform || '').trim().toLowerCase();
  if (!key) return '';
  if (key.includes('ethereum') || key === 'eth' || key === 'erc-20') return 'ethereum';
  if (key.includes('solana') || key === 'sol' || key === 'spl') return 'solana';
  if (key.includes('arbitrum')) return 'arbitrum';
  if (key.includes('base')) return 'base';
  if (key.includes('optimism')) return 'optimism';
  if (key.includes('polygon') || key.includes('matic')) return 'polygon';
  if (key.includes('binance') || key.includes('bsc') || key === 'bnb') return 'bsc';
  if (key.includes('avalanche') || key.includes('c-chain') || key === 'avax') return 'avalanche';
  if (key.includes('mantle') || key === 'mnt') return 'mantle';
  return '';
}

function extractContracts(detail) {
  const result = [];
  const seen = new Set();
  const pushContract = (rawPlatform, rawAddress) => {
    const chain = normalizePlatformId(rawPlatform);
    const address = String(rawAddress || '').trim();
    if (!chain || !address) return;
    const dedupeKey = `${chain}:${address.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    result.push({ chain, address, platform: String(rawPlatform || '') });
  };

  if (detail?.contract && detail?.platform) {
    pushContract(detail.platform, detail.contract);
  }
  if (Array.isArray(detail?.contracts)) {
    for (const entry of detail.contracts) {
      pushContract(entry?.platform, entry?.contract || entry?.contract_address);
    }
  }
  return result;
}

export async function fetchCoinMetadata(symbol, { fetchImplementation = fetch } = {}) {
  const cleanSymbol = normalizeSearchSymbol(symbol);
  if (!cleanSymbol) return null;

  const cached = readCachedMetadata(cleanSymbol);
  if (cached !== null) return cached;

  const searchRes = await fetchImplementation(
    `${COINPAPRIKA_API}/search?${new URLSearchParams({ q: cleanSymbol, c: 'currencies', limit: '10' })}`,
  );
  if (!searchRes.ok) throw new Error(`HTTP ${searchRes.status}`);
  const searchData = await searchRes.json();
  const candidates = Array.isArray(searchData?.currencies) ? searchData.currencies : [];

  const exactMatches = candidates
    .filter((item) => String(item.symbol || '').toUpperCase() === cleanSymbol && item.is_active !== false)
    .sort((left, right) => {
      const lr = left.rank > 0 ? left.rank : Number.MAX_SAFE_INTEGER;
      const rr = right.rank > 0 ? right.rank : Number.MAX_SAFE_INTEGER;
      return lr - rr;
    });

  const best = exactMatches[0];
  if (!best?.id) {
    writeCachedMetadata(cleanSymbol, { unavailable: true });
    return { unavailable: true };
  }

  const detailRes = await fetchImplementation(`${COINPAPRIKA_API}/coins/${encodeURIComponent(best.id)}`);
  if (!detailRes.ok) throw new Error(`HTTP ${detailRes.status}`);
  const detail = await detailRes.json();

  const extended = Array.isArray(detail.links_extended) ? detail.links_extended : [];
  const findExtended = (type) => extended.find((entry) => entry?.type === type && /^https?:\/\//i.test(entry?.url || ''))?.url || '';

  const metadata = {
    unavailable: false,
    name: detail.name || best.name || cleanSymbol,
    description: typeof detail.description === 'string' ? detail.description.trim() : '',
    website: pickFirstUrl(detail.links?.website) || findExtended('website'),
    twitter: findExtended('twitter'),
    github: pickFirstUrl(detail.links?.source_code) || findExtended('source_code'),
    explorer: pickFirstUrl(detail.links?.explorer) || findExtended('explorer'),
    reddit: pickFirstUrl(detail.links?.reddit) || findExtended('reddit'),
    whitepaper: typeof detail.whitepaper?.link === 'string' && /^https?:\/\//i.test(detail.whitepaper.link)
      ? detail.whitepaper.link
      : '',
    type: String(detail.type || '').toLowerCase(),
    contracts: extractContracts(detail),
  };

  writeCachedMetadata(cleanSymbol, metadata);
  return metadata;
}
