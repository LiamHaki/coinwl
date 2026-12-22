const LABEL_CDN_BASE = 'https://cdn.jsdelivr.net/gh/brianleect/etherscan-labels@main/data';
const CACHE_NAME = 'coinwatch-wallet-labels-v1';

const CHAIN_DATASET_MAP = {
  ethereum: 'etherscan',
  arbitrum: 'arbiscan',
  avalanche: 'avalanche',
  bsc: 'bscscan',
  optimism: 'optimism',
  polygon: 'polygonscan',
};

// High-priority modern addresses that may be absent from the community dump.
const CURATED_WALLET_LABELS = {
  '0x0000000000000000000000000000000000000000': { name: 'Null Address', labels: ['burn'] },
  '0x000000000000000000000000000000000000dead': { name: 'Burn Address', labels: ['burn'] },
  '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7': { name: 'Hyperliquid: Bridge', labels: ['bridge', 'hyperliquid'] },
  '0xf89d7b9c864f589bbf53a82105107622b35eaa40': { name: 'Bybit: Hot Wallet', labels: ['cex', 'bybit'] },
  '0xdbf5e9c5206d0db70a90108bf936da60221dc080': { name: 'Wintermute', labels: ['market-maker'] },
  '0x5754284f345afc66a98fbb0a0afe71e0f007b949': { name: 'Tether: Treasury', labels: ['treasury', 'tether'] },
  '0x55fe002aeff02f77364de339a1292923a15844b8': { name: 'Circle: Treasury', labels: ['treasury', 'circle'] },
};

const CEX_KEYWORDS = [
  'binance', 'coinbase', 'okx', 'okex', 'bybit', 'kraken', 'kucoin',
  'gate.io', 'htx', 'huobi', 'bitfinex', 'bitget', 'gemini', 'upbit',
  'bithumb', 'crypto.com', 'mexc', 'robinhood', 'bitstamp', 'deribit',
  'poloniex', 'bittrex', 'bitmart', 'lbank', 'bingx', 'whitebit', 'cex',
];
const MM_KEYWORDS = [
  'wintermute', 'jump trading', 'amber group', 'dwf', 'gsr',
  'cumberland', 'alameda', 'market maker', 'market-maker', 'genesis trading',
  'galaxy digital', 'b2c2', 'flow traders', 'virtu', 'falconx',
];
const BRIDGE_KEYWORDS = [
  'bridge', 'wormhole', 'layerzero', 'stargate', 'portal', 'across',
  'hop protocol', 'synapse', 'multichain', 'anyswap', 'celer', 'axelar',
  'hyperliquid', 'peg tokens', 'binance-peg',
];
const DEX_KEYWORDS = [
  'uniswap', 'sushiswap', 'curve', 'balancer', '1inch', 'pancakeswap',
  'quickswap', 'trader joe', 'velodrome', 'aerodrome', 'gmx', 'dydx',
  'dex', 'pool', 'router', 'pair', 'liquidity', 'aave', 'compound', 'lido',
];
const TREASURY_KEYWORDS = [
  'treasury', 'foundation', 'deployer', 'multisig', 'multi-sig', 'safe',
  'staking', 'timelock', 'vesting', 'escrow', 'reserve', 'dao', 'vault',
];
const BURN_KEYWORDS = ['burn', 'null', 'dead address', '0x00...dead'];

const memoryCache = new Map();
const inFlightRequests = new Map();

export function hasCommunityLabelDataset(chain) {
  return Boolean(CHAIN_DATASET_MAP[chain]);
}

export function classifyWalletLabel(name = '', tags = []) {
  const haystack = `${name} ${Array.isArray(tags) ? tags.join(' ') : ''}`.toLowerCase();
  if (!haystack.trim()) return 'default';
  if (BURN_KEYWORDS.some((kw) => haystack.includes(kw))) return 'burn';
  if (CEX_KEYWORDS.some((kw) => haystack.includes(kw))) return 'cex';
  if (MM_KEYWORDS.some((kw) => haystack.includes(kw))) return 'mm';
  if (BRIDGE_KEYWORDS.some((kw) => haystack.includes(kw))) return 'bridge';
  if (DEX_KEYWORDS.some((kw) => haystack.includes(kw))) return 'dex';
  if (TREASURY_KEYWORDS.some((kw) => haystack.includes(kw))) return 'treasury';
  return 'default';
}

function normalizeDataset(rawData) {
  const normalized = {};
  if (rawData && typeof rawData === 'object') {
    for (const [address, entry] of Object.entries(rawData)) {
      if (!entry || typeof entry !== 'object') continue;
      const name = typeof entry.name === 'string' ? entry.name.trim() : '';
      if (!name) continue;
      normalized[address.toLowerCase()] = {
        name,
        labels: Array.isArray(entry.labels) ? entry.labels : [],
      };
    }
  }
  return normalized;
}

async function fetchDatasetJson(datasetName, fetchImplementation) {
  const url = `${LABEL_CDN_BASE}/${encodeURIComponent(datasetName)}/combined/combinedAllLabels.json`;

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await window.caches.open(CACHE_NAME);
      const cached = await cache.match(url);
      if (cached) {
        return await cached.json();
      }
      const response = await fetchImplementation(url);
      if (!response.ok) throw new Error(`Labels CDN HTTP ${response.status}`);
      await cache.put(url, response.clone());
      return await response.json();
    } catch {
      // Fallback to plain fetch if Cache Storage is unavailable or blocked.
    }
  }

  const response = await fetchImplementation(url);
  if (!response.ok) throw new Error(`Labels CDN HTTP ${response.status}`);
  return response.json();
}

/**
 * Loads public EVM wallet labels from brianleect/etherscan-labels via jsDelivr CDN.
 * Results are cached in memory and browser Cache Storage with zero backend/DB usage.
 */
export async function loadWalletLabels(chain, { fetchImplementation = fetch } = {}) {
  const key = String(chain || '').toLowerCase();
  const datasetName = CHAIN_DATASET_MAP[key];
  if (!datasetName) {
    return { map: CURATED_WALLET_LABELS, count: 0, source: 'curated' };
  }

  if (memoryCache.has(key)) return memoryCache.get(key);
  if (inFlightRequests.has(key)) return inFlightRequests.get(key);

  const promise = fetchDatasetJson(datasetName, fetchImplementation)
    .then((raw) => {
      const remoteMap = normalizeDataset(raw);
      const merged = { ...remoteMap, ...CURATED_WALLET_LABELS };
      const result = {
        map: merged,
        count: Object.keys(remoteMap).length,
        source: `brianleect/${datasetName}`,
      };
      memoryCache.set(key, result);
      return result;
    })
    .catch((err) => {
      console.warn(`Unable to load community wallet labels for ${key}:`, err);
      return { map: CURATED_WALLET_LABELS, count: 0, source: 'curated' };
    })
    .finally(() => {
      inFlightRequests.delete(key);
    });

  inFlightRequests.set(key, promise);
  return promise;
}

/**
 * Resolves the best display label & visual category for an address.
 */
export function resolveWalletLabel(address, apiLabel = '', labelMap = CURATED_WALLET_LABELS) {
  const lower = String(address || '').trim().toLowerCase();
  const curated = CURATED_WALLET_LABELS[lower];
  const mapped = labelMap?.[lower];
  const trimmedApi = String(apiLabel || '').trim();

  // Prefer curated overrides for well-known modern wallets, then community dump, then API label.
  if (curated) {
    return {
      name: curated.name,
      tags: curated.labels,
      category: classifyWalletLabel(curated.name, curated.labels),
      source: 'curated',
    };
  }
  if (mapped?.name) {
    return {
      name: mapped.name,
      tags: mapped.labels || [],
      category: classifyWalletLabel(mapped.name, mapped.labels),
      source: 'community',
    };
  }
  if (trimmedApi) {
    return {
      name: trimmedApi,
      tags: [],
      category: classifyWalletLabel(trimmedApi, []),
      source: 'api',
    };
  }
  return null;
}
