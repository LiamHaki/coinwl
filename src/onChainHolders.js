const ETHPLORER_API = 'https://api.ethplorer.io';
const ROUTESCAN_API = 'https://api.routescan.io/v2/network/mainnet/evm';
const RUGCHECK_API = 'https://api.rugcheck.xyz/v1';
const CACHE_PREFIX = 'coinwatch-onchain-v2:';
const LIVE_TTL_MS = 15 * 60 * 1000;
const PAST_TTL_MS = 7 * 24 * 60 * 60 * 1000; // Past block states are immutable

export const CHAIN_INFO = {
  ethereum: {
    id: 'ethereum',
    label: 'Ethereum',
    evmChainId: 1,
    rpcUrl: 'https://ethereum-rpc.publicnode.com',
    addressUrl: (addr) => `https://etherscan.io/address/${encodeURIComponent(addr)}`,
    tokenHoldersUrl: (addr) => `https://etherscan.io/token/${encodeURIComponent(addr)}#balances`,
  },
  solana: {
    id: 'solana',
    label: 'Solana',
    addressUrl: (addr) => `https://solscan.io/account/${encodeURIComponent(addr)}`,
    tokenHoldersUrl: (addr) => `https://solscan.io/token/${encodeURIComponent(addr)}#holders`,
  },
  avalanche: {
    id: 'avalanche',
    label: 'Avalanche',
    evmChainId: 43114,
    rpcUrl: 'https://api.avax.network/ext/bc/C/rpc',
    addressUrl: (addr) => `https://snowtrace.io/address/${encodeURIComponent(addr)}`,
    tokenHoldersUrl: (addr) => `https://snowtrace.io/token/${encodeURIComponent(addr)}#balances`,
  },
  mantle: {
    id: 'mantle',
    label: 'Mantle',
    evmChainId: 5000,
    rpcUrl: 'https://rpc.mantle.xyz',
    addressUrl: (addr) => `https://mantlescan.xyz/address/${encodeURIComponent(addr)}`,
    tokenHoldersUrl: (addr) => `https://mantlescan.xyz/token/${encodeURIComponent(addr)}#balances`,
  },
  arbitrum: {
    id: 'arbitrum',
    label: 'Arbitrum',
    addressUrl: (addr) => `https://arbiscan.io/address/${encodeURIComponent(addr)}`,
    tokenHoldersUrl: (addr) => `https://arbiscan.io/token/${encodeURIComponent(addr)}#balances`,
  },
  base: {
    id: 'base',
    label: 'Base',
    addressUrl: (addr) => `https://basescan.org/address/${encodeURIComponent(addr)}`,
    tokenHoldersUrl: (addr) => `https://basescan.org/token/${encodeURIComponent(addr)}#balances`,
  },
  optimism: {
    id: 'optimism',
    label: 'Optimism',
    addressUrl: (addr) => `https://optimistic.etherscan.io/address/${encodeURIComponent(addr)}`,
    tokenHoldersUrl: (addr) => `https://optimistic.etherscan.io/token/${encodeURIComponent(addr)}#balances`,
  },
  polygon: {
    id: 'polygon',
    label: 'Polygon',
    addressUrl: (addr) => `https://polygonscan.com/address/${encodeURIComponent(addr)}`,
    tokenHoldersUrl: (addr) => `https://polygonscan.com/token/${encodeURIComponent(addr)}#balances`,
  },
  bsc: {
    id: 'bsc',
    label: 'BNB Chain',
    addressUrl: (addr) => `https://bscscan.com/address/${encodeURIComponent(addr)}`,
    tokenHoldersUrl: (addr) => `https://bscscan.com/token/${encodeURIComponent(addr)}#balances`,
  },
};

const NATIVE_RICH_LIST_URLS = {
  BTC: { label: 'BitInfoCharts BTC Rich List', url: 'https://bitinfocharts.com/top-100-richest-bitcoin-addresses.html' },
  ETH: { label: 'Etherscan Top ETH Accounts', url: 'https://etherscan.io/accounts' },
  SOL: { label: 'Solscan Top SOL Accounts', url: 'https://solscan.io/account' },
  DOGE: { label: 'BitInfoCharts DOGE Rich List', url: 'https://bitinfocharts.com/top-100-richest-dogecoin-addresses.html' },
  LTC: { label: 'BitInfoCharts LTC Rich List', url: 'https://bitinfocharts.com/top-100-richest-litecoin-addresses.html' },
  XRP: { label: 'XRPScan Rich List', url: 'https://xrpscan.com/balances' },
  ADA: { label: 'Cardanoscan Top Addresses', url: 'https://cardanoscan.io/' },
  AVAX: { label: 'Snowtrace Explorer', url: 'https://snowtrace.io/' },
  MNT: { label: 'Mantlescan Explorer', url: 'https://mantlescan.xyz/' },
  SUI: { label: 'Suiscan Explorer', url: 'https://suiscan.xyz/mainnet/home' },
  TON: { label: 'Tonviewer Explorer', url: 'https://tonviewer.com/' },
};

// Free, CORS-enabled live holder sources for major native L1 coins (zero API key, zero DB).
const NATIVE_LIVE_SOURCES = {
  ETH: {
    kind: 'routescan-native',
    chain: 'ethereum',
    evmChainId: 1,
    displaySymbol: 'ETH',
    decimals: 18,
    hasSupplyApi: true,
    note: 'Live native ETH top accounts via Routescan free API.',
  },
  AVAX: {
    kind: 'routescan-native',
    chain: 'avalanche',
    evmChainId: 43114,
    displaySymbol: 'AVAX',
    decimals: 18,
    hasSupplyApi: true,
    note: 'Live native AVAX (C-Chain) top accounts via Routescan free API.',
  },
  MNT: {
    kind: 'routescan-native',
    chain: 'mantle',
    evmChainId: 5000,
    displaySymbol: 'MNT',
    decimals: 18,
    hasSupplyApi: false,
    note: 'Live native MNT top accounts via Routescan free API.',
  },
  SOL: {
    kind: 'wrapped-erc20',
    chain: 'ethereum',
    contractAddress: '0xd31a59c85ae9d8edefec411d448f90841571b89c',
    displaySymbol: 'wSOL',
    badge: 'Wormhole wSOL · Ethereum',
    note: 'Showing live top holders of Wormhole Wrapped SOL (ERC-20 on Ethereum) because public keyless Solana RPC nodes block native rich-list queries. Open Solscan for full native SOL staking/validator accounts.',
  },
  BTC: {
    kind: 'wrapped-erc20',
    chain: 'ethereum',
    contractAddress: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599',
    displaySymbol: 'WBTC',
    badge: 'WBTC · Ethereum',
    note: 'Showing live top holders of Wrapped Bitcoin (ERC-20 on Ethereum). Open BitInfoCharts for the native Bitcoin UTXO rich list.',
  },
};

const CHAIN_PRIORITY = ['ethereum', 'solana', 'avalanche', 'mantle', 'base', 'arbitrum', 'optimism', 'bsc', 'polygon'];

export const GOLDRUSH_SUPPORTED_CHAINS = new Set([
  'ethereum',
  'arbitrum',
  'base',
  'optimism',
  'polygon',
  'bsc',
  'avalanche',
  'mantle',
]);

export const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';

export const DRPC_ARCHIVE_RPCS = {
  ethereum: 'https://eth.drpc.org',
  arbitrum: 'https://arbitrum.drpc.org',
  base: 'https://base.drpc.org',
  optimism: 'https://optimism.drpc.org',
  polygon: 'https://polygon.drpc.org',
  bsc: 'https://bsc.drpc.org',
  avalanche: 'https://avax.drpc.org',
  mantle: 'https://mantle.drpc.org',
};

const CHAIN_AVG_BLOCK_SECONDS = {
  ethereum: 12,
  arbitrum: 0.25,
  base: 2,
  optimism: 2,
  polygon: 2.1,
  bsc: 3,
  avalanche: 2,
  mantle: 2,
};

export function normalizeOnChainSymbol(symbol) {
  const upper = String(symbol || '').trim().toUpperCase();
  if (/^K[A-Z]{2,}$/.test(upper)) return upper.slice(1);
  if (/^1000[A-Z0-9]+$/.test(upper)) return upper.slice(4);
  return upper;
}

export function getChainInfo(chainId) {
  return CHAIN_INFO[chainId] || {
    id: chainId || 'unknown',
    label: chainId || 'Unknown',
    addressUrl: () => '',
    tokenHoldersUrl: () => '',
  };
}

export function getNativeRichListInfo(symbol, metadata) {
  const clean = normalizeOnChainSymbol(symbol);
  if (NATIVE_RICH_LIST_URLS[clean]) return NATIVE_RICH_LIST_URLS[clean];
  if (metadata?.explorer) {
    return { label: `${clean} Explorer`, url: metadata.explorer };
  }
  return null;
}

export function getNativeLiveSource(symbol) {
  const clean = normalizeOnChainSymbol(symbol);
  return NATIVE_LIVE_SOURCES[clean] || null;
}

export function getSupportedContracts(metadata) {
  const contracts = Array.isArray(metadata?.contracts) ? metadata.contracts : [];
  return contracts
    .filter((entry) => entry?.chain && entry?.address && CHAIN_INFO[entry.chain])
    .sort((a, b) => {
      const ai = CHAIN_PRIORITY.indexOf(a.chain);
      const bi = CHAIN_PRIORITY.indexOf(b.chain);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });
}

export function shortenAddress(address) {
  const str = String(address || '').trim();
  if (str.length <= 13) return str;
  return `${str.slice(0, 6)}…${str.slice(-4)}`;
}

export function formatTokenAmount(value) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(2)}K`;
  if (abs >= 1) return value.toFixed(2);
  if (abs === 0) return '0';
  return value.toFixed(4);
}

export function formatUsdValue(value) {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

export function formatSignedTokenAmount(value) {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  return `${value > 0 ? '+' : ''}${formatTokenAmount(value)}`;
}

export function getTodayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function subtractDaysIso(dateStr, days) {
  const base = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(base)) return '';
  return new Date(base - days * 86400000).toISOString().slice(0, 10);
}

function readCache(key, ttlMs) {
  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - parsed.cachedAt > ttlMs) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCache(key, data) {
  try {
    window.localStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify({
      cachedAt: Date.now(),
      data,
    }));
  } catch {
    // Ignore storage quota errors
  }
}

function normalizeHolderRow(raw) {
  const address = String(raw?.address ?? '').trim();
  const balance = Number(raw?.balance);
  const share = raw?.share === null || raw?.share === undefined ? NaN : Number(raw.share);
  const usdValue = raw?.usdValue === null || raw?.usdValue === undefined ? NaN : Number(raw.usdValue);
  const label = String(raw?.label ?? '').trim();
  if (!address || !Number.isFinite(balance)) return null;
  return {
    address,
    balance,
    share: Number.isFinite(share) ? share : null,
    usdValue: Number.isFinite(usdValue) && usdValue > 0 ? usdValue : null,
    label,
  };
}

/**
 * Fetches top holders for a specific date from the zero-DB GoldRush proxy (/api/holders).
 * Returns null with { unavailable: true } if the proxy endpoint or API key is not configured.
 */
export async function fetchGoldRushHolders(
  chain,
  contractAddress,
  dateStr = '',
  { pageSize = 30, bypassCache = false, fetchImplementation = fetch } = {},
) {
  const today = getTodayIso();
  const targetDate = dateStr || today;
  const isPast = targetDate < today;
  const cacheKey = `gr:${chain}:${contractAddress.toLowerCase()}:${targetDate}:${pageSize}`;

  if (!bypassCache) {
    const cached = readCache(cacheKey, isPast ? PAST_TTL_MS : LIVE_TTL_MS);
    if (cached) return { snapshot: cached, unavailable: false, source: 'goldrush' };
  }

  const params = new URLSearchParams({
    chain,
    address: contractAddress,
    pageSize: String(pageSize),
  });
  if (dateStr) params.set('date', dateStr);

  const response = await fetchImplementation(`/api/holders?${params}`);
  const contentType = response.headers.get('content-type') || '';

  // Static hosts without serverless /api/holders return HTML (404/200 SPA fallback) or 503 missing key.
  if (response.status === 404) {
    return { snapshot: null, unavailable: true, reason: 'HTTP 404 (not deployed)', source: 'goldrush' };
  }
  if (response.status === 503) {
    let errBody = null;
    try {
      errBody = await response.json();
    } catch {
      errBody = null;
    }
    if (errBody?.code === 'MISSING_KEY') {
      return { snapshot: null, unavailable: true, reason: 'HTTP 503 (missing GOLDRUSH_API_KEY)', source: 'goldrush' };
    }
    throw new Error(
      typeof errBody?.error === 'string' && errBody.error
        ? errBody.error
        : 'GoldRush proxy HTTP 503 (upstream busy)',
    );
  }
  if (!contentType.includes('application/json')) {
    return { snapshot: null, unavailable: true, reason: 'no serverless /api/holders on this host', source: 'goldrush' };
  }

  if (!response.ok) {
    let errText = '';
    try {
      const errBody = await response.json();
      if (typeof errBody?.error === 'string') errText = errBody.error;
    } catch {
      // Ignore parse errors
    }
    throw new Error(errText || `GoldRush proxy HTTP ${response.status}`);
  }

  const payload = await response.json();
  if (payload?.code === 'MISSING_KEY') {
    return { snapshot: null, unavailable: true, reason: 'missing GOLDRUSH_API_KEY', source: 'goldrush' };
  }
  if (!Array.isArray(payload?.holders)) {
    return { snapshot: null, unavailable: true, reason: 'empty holders response', source: 'goldrush' };
  }

  const snapshot = {
    snapshotDate: payload.snapshotDate || targetDate,
    capturedAt: payload.capturedAt || new Date().toISOString(),
    chain,
    contractAddress,
    totalSupply: payload.totalSupply === null ? null : Number(payload.totalSupply),
    holders: payload.holders.map(normalizeHolderRow).filter(Boolean),
  };

  writeCache(cacheKey, snapshot);
  return { snapshot, unavailable: false, source: 'goldrush' };
}

/**
 * Fetches live top native coin accounts (ETH, AVAX, MNT) from Routescan free API (CORS enabled, no key).
 */
export async function fetchRoutescanNativeHolders(
  nativeSource,
  { limit = 30, bypassCache = false, fetchImplementation = fetch } = {},
) {
  const { evmChainId, chain, decimals = 18, hasSupplyApi = false } = nativeSource;
  const cacheKey = `rs-native:${evmChainId}:${limit}`;
  if (!bypassCache) {
    const cached = readCache(cacheKey, LIVE_TTL_MS);
    if (cached) return cached;
  }

  const listUrl = `${ROUTESCAN_API}/${evmChainId}/addresses?limit=${Math.min(100, limit)}&sort=balance,desc`;
  const supplyUrl = hasSupplyApi
    ? `${ROUTESCAN_API}/${evmChainId}/etherscan/api?module=stats&action=ethsupply`
    : '';

  const [listRes, supplyRes] = await Promise.all([
    fetchImplementation(listUrl),
    supplyUrl ? fetchImplementation(supplyUrl).catch(() => null) : Promise.resolve(null),
  ]);

  if (!listRes.ok) throw new Error(`Routescan HTTP ${listRes.status}`);
  const listJson = await listRes.json();
  const scale = 10 ** decimals;

  const supplyJson = supplyRes && supplyRes.ok ? await supplyRes.json().catch(() => null) : null;
  const rawSupply = Number(supplyJson?.result);
  const totalSupply = Number.isFinite(rawSupply) && rawSupply > 0 ? rawSupply / scale : null;

  const holders = (Array.isArray(listJson?.items) ? listJson.items : [])
    .map((item) => {
      const rawBal = Number(item?.balance);
      const balance = Number.isFinite(rawBal) ? rawBal / scale : NaN;
      const share = totalSupply && Number.isFinite(balance) ? (balance / totalSupply) * 100 : null;
      return normalizeHolderRow({
        address: item?.address,
        balance,
        share,
        usdValue: item?.balanceValueUsd,
        label: item?.name || '',
      });
    })
    .filter(Boolean);

  const snapshot = {
    snapshotDate: getTodayIso(),
    capturedAt: new Date().toISOString(),
    chain,
    contractAddress: '',
    totalSupply,
    holders,
  };

  writeCache(cacheKey, snapshot);
  return snapshot;
}

async function rpcRequest(rpcUrl, method, params, fetchImplementation) {
  const res = await fetchImplementation(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const json = await res.json();
  if (json?.error) throw new Error(json.error.message || 'RPC error');
  return json.result;
}

async function getBlockTimestamp(rpcUrl, blockNumber, fetchImplementation) {
  const blockHex = `0x${blockNumber.toString(16)}`;
  const block = await rpcRequest(rpcUrl, 'eth_getBlockByNumber', [blockHex, false], fetchImplementation);
  if (!block?.timestamp) throw new Error('Missing block timestamp');
  return Number.parseInt(block.timestamp, 16);
}

async function findBlockByTimestamp(chain, rpcUrl, targetTimestampSec, dateKey, fetchImplementation) {
  const blockCacheKey = `blk:${chain}:${dateKey}`;
  const cachedBlock = readCache(blockCacheKey, PAST_TTL_MS);
  if (Number.isInteger(cachedBlock) && cachedBlock > 0) return cachedBlock;

  const latestBlock = await rpcRequest(rpcUrl, 'eth_getBlockByNumber', ['latest', false], fetchImplementation);
  const latestNum = Number.parseInt(latestBlock?.number, 16);
  const latestTs = Number.parseInt(latestBlock?.timestamp, 16);
  if (!Number.isFinite(latestNum) || !Number.isFinite(latestTs)) {
    throw new Error('Unable to read latest block');
  }
  if (targetTimestampSec >= latestTs) return latestNum;

  const avgBlockSec = CHAIN_AVG_BLOCK_SECONDS[chain] || 2;
  const estBlocksBack = Math.max(1, Math.floor((latestTs - targetTimestampSec) / avgBlockSec));
  let lo = Math.max(1, latestNum - Math.floor(estBlocksBack * 1.6) - 500);
  let hi = Math.min(latestNum, Math.max(lo + 1, latestNum - Math.floor(estBlocksBack * 0.5) + 500));

  // Ensure lo is actually <= targetTimestampSec
  let loTs = await getBlockTimestamp(rpcUrl, lo, fetchImplementation);
  while (lo > 1 && loTs > targetTimestampSec) {
    hi = lo;
    lo = Math.max(1, lo - Math.max(estBlocksBack, 5000));
    loTs = await getBlockTimestamp(rpcUrl, lo, fetchImplementation);
  }

  let hiTs = await getBlockTimestamp(rpcUrl, hi, fetchImplementation);
  if (hiTs < targetTimestampSec) {
    hi = latestNum;
  }

  let best = lo;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const midTs = await getBlockTimestamp(rpcUrl, mid, fetchImplementation);
    if (midTs <= targetTimestampSec) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  writeCache(blockCacheKey, best);
  return best;
}

function padHex64(hex) {
  return hex.replace(/^0x/i, '').toLowerCase().padStart(64, '0');
}

function encodeMulticallBalanceOf(contractAddress, holderAddresses) {
  const n = holderAddresses.length;
  const targetWord = padHex64(contractAddress);
  const allowFailureWord = padHex64('1');
  const bytesOffsetWord = padHex64('60');
  const bytesLenWord = padHex64('24');

  const offsets = [];
  const structs = [];
  for (let i = 0; i < n; i += 1) {
    offsets.push(padHex64((n * 32 + i * 192).toString(16)));
    const holderHex = holderAddresses[i].replace(/^0x/i, '').toLowerCase().padStart(40, '0');
    const callDataPadded = `70a08231${'0'.repeat(24)}${holderHex}${'0'.repeat(56)}`;
    structs.push(targetWord, allowFailureWord, bytesOffsetWord, bytesLenWord, callDataPadded);
  }

  return `0x82ad56cb${padHex64('20')}${padHex64(n.toString(16))}${offsets.join('')}${structs.join('')}`;
}

function decodeMulticallBalanceOf(resultHex, count) {
  const hex = String(resultHex || '').replace(/^0x/i, '');
  if (hex.length < 128) throw new Error('Invalid Multicall3 response');
  const readWord = (wordIndex) => hex.slice(wordIndex * 64, (wordIndex + 1) * 64);
  const len = Number.parseInt(readWord(1), 16);
  const balances = [];

  for (let i = 0; i < Math.min(len, count); i += 1) {
    const structOffsetBytes = Number.parseInt(readWord(2 + i), 16);
    const structWord = 2 + Math.floor(structOffsetBytes / 32);
    const success = Number.parseInt(readWord(structWord), 16) === 1;
    if (!success) {
      balances.push(null);
      continue;
    }
    const bytesOffsetBytes = Number.parseInt(readWord(structWord + 1), 16);
    const bytesWord = structWord + Math.floor(bytesOffsetBytes / 32);
    const bytesLen = Number.parseInt(readWord(bytesWord), 16);
    if (bytesLen < 32) {
      balances.push(null);
      continue;
    }
    const valHex = readWord(bytesWord + 1);
    balances.push(valHex ? BigInt(`0x${valHex}`) : null);
  }
  return balances;
}

/**
 * Fetches historical balances for a known list of holder addresses using 1 batched Multicall3
 * eth_call against a free archive RPC (drpc.org) at the block matching targetDate.
 */
export async function fetchMulticallHistoricalHolders(
  chain,
  contractAddress,
  currentSnapshot,
  targetDate,
  { bypassCache = false, fetchImplementation = fetch } = {},
) {
  const rpcUrl = DRPC_ARCHIVE_RPCS[chain];
  if (!rpcUrl) throw new Error(`No archive RPC configured for ${chain}.`);
  const holdersList = (currentSnapshot?.holders || []).filter((h) => /^0x[a-fA-F0-9]{40}$/.test(h.address));
  if (!holdersList.length) return null;

  const normalizedContract = String(contractAddress || '').trim().toLowerCase();
  const cacheKey = `mc3:${chain}:${normalizedContract}:${targetDate}:${holdersList.length}`;
  if (!bypassCache) {
    const cached = readCache(cacheKey, PAST_TTL_MS);
    if (cached) return cached;
  }

  const decCacheKey = `dec:${chain}:${normalizedContract}`;
  let decimals = readCache(decCacheKey, PAST_TTL_MS);
  if (!Number.isInteger(decimals)) {
    decimals = await fetchErc20Decimals(rpcUrl, normalizedContract, fetchImplementation);
    if (Number.isInteger(decimals)) writeCache(decCacheKey, decimals);
  }
  const resolvedDecimals = Number.isInteger(decimals) ? decimals : 18;
  const scale = 10 ** resolvedDecimals;

  const targetTs = Math.floor(Date.parse(`${targetDate}T23:59:59Z`) / 1000);
  const blockNumber = await findBlockByTimestamp(chain, rpcUrl, targetTs, targetDate, fetchImplementation);
  const blockHex = `0x${blockNumber.toString(16)}`;
  const callData = encodeMulticallBalanceOf(
    normalizedContract,
    holdersList.map((h) => h.address),
  );

  const rawResult = await rpcRequest(
    rpcUrl,
    'eth_call',
    [{ to: MULTICALL3_ADDRESS, data: callData }, blockHex],
    fetchImplementation,
  );
  const rawBalances = decodeMulticallBalanceOf(rawResult, holdersList.length);

  const holders = holdersList
    .map((item, idx) => {
      const rawBal = rawBalances[idx];
      if (rawBal === null || rawBal === undefined) return null;
      const balance = Number(rawBal) / scale;
      if (!Number.isFinite(balance)) return null;
      return {
        address: item.address,
        balance,
        share: currentSnapshot?.totalSupply && currentSnapshot.totalSupply > 0
          ? (balance / currentSnapshot.totalSupply) * 100
          : null,
        label: item.label || '',
      };
    })
    .filter(Boolean);

  const snapshot = {
    snapshotDate: targetDate,
    capturedAt: new Date().toISOString(),
    chain,
    contractAddress: normalizedContract,
    totalSupply: currentSnapshot?.totalSupply ?? null,
    holders,
  };

  writeCache(cacheKey, snapshot);
  return snapshot;
}

async function fetchErc20Decimals(rpcUrl, contractAddress, fetchImplementation) {
  if (!rpcUrl || !contractAddress) return null;
  try {
    const res = await fetchImplementation(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_call',
        params: [{ to: contractAddress, data: '0x313ce567' }, 'latest'],
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const parsed = Number.parseInt(json?.result, 16);
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 36 ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Fetches live top ERC-20 holders from Routescan free API (supports Ethereum, Avalanche, Mantle).
 */
export async function fetchRoutescanErc20Holders(
  chain,
  contractAddress,
  { limit = 30, bypassCache = false, fetchImplementation = fetch } = {},
) {
  const info = CHAIN_INFO[chain];
  if (!info?.evmChainId) throw new Error(`Routescan does not support ${chain}.`);
  const address = String(contractAddress || '').trim().toLowerCase();
  if (!address) throw new Error('Missing contract address.');

  const cacheKey = `rs-erc20:${info.evmChainId}:${address}:${limit}`;
  if (!bypassCache) {
    const cached = readCache(cacheKey, LIVE_TTL_MS);
    if (cached) return cached;
  }

  const holdersUrl = `${ROUTESCAN_API}/${info.evmChainId}/erc20/${encodeURIComponent(address)}/holders?limit=${Math.min(100, limit)}`;
  const decimalsPromise = info.rpcUrl
    ? fetchErc20Decimals(info.rpcUrl, address, fetchImplementation)
    : fetchImplementation(`${ETHPLORER_API}/getTokenInfo/${encodeURIComponent(address)}?apiKey=freekey`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const d = Number(json?.decimals);
        return Number.isFinite(d) && d >= 0 && d <= 36 ? d : null;
      })
      .catch(() => null);

  const [holdersRes, resolvedDecimals] = await Promise.all([
    fetchImplementation(holdersUrl),
    decimalsPromise,
  ]);

  if (!holdersRes.ok) throw new Error(`Routescan HTTP ${holdersRes.status}`);
  const holdersJson = await holdersRes.json();
  const decimals = resolvedDecimals ?? 18;
  const scale = 10 ** decimals;

  const holders = (Array.isArray(holdersJson?.items) ? holdersJson.items : [])
    .map((item) => {
      const rawBal = Number(item?.balance);
      const balance = Number.isFinite(rawBal) ? rawBal / scale : NaN;
      const rawPct = Number(item?.percentage);
      const share = Number.isFinite(rawPct) ? rawPct * 100 : null;
      return normalizeHolderRow({
        address: item?.address,
        balance,
        share,
        label: item?.name || '',
      });
    })
    .filter(Boolean);

  const snapshot = {
    snapshotDate: getTodayIso(),
    capturedAt: new Date().toISOString(),
    chain,
    contractAddress: address,
    totalSupply: null,
    holders,
  };

  writeCache(cacheKey, snapshot);
  return snapshot;
}

/**
 * Fetches live top Solana SPL token holders from RugCheck free public API (CORS enabled, no key).
 */
export async function fetchRugCheckSolanaHolders(
  mintAddress,
  { limit = 30, bypassCache = false, fetchImplementation = fetch } = {},
) {
  const mint = String(mintAddress || '').trim();
  if (!mint) throw new Error('Missing Solana token mint address.');

  const cacheKey = `rc-sol:${mint}:${limit}`;
  if (!bypassCache) {
    const cached = readCache(cacheKey, LIVE_TTL_MS);
    if (cached) return cached;
  }

  const res = await fetchImplementation(`${RUGCHECK_API}/tokens/${encodeURIComponent(mint)}/report`);
  if (!res.ok) throw new Error(`RugCheck HTTP ${res.status}`);
  const json = await res.json();
  const known = json?.knownAccounts && typeof json.knownAccounts === 'object' ? json.knownAccounts : {};
  const decimals = Number(json?.token?.decimals);
  const rawSupply = Number(json?.token?.supply);
  const scale = Number.isFinite(decimals) && decimals >= 0 && decimals <= 18 ? 10 ** decimals : 1;
  const totalSupply = Number.isFinite(rawSupply) && rawSupply > 0 ? rawSupply / scale : null;

  const rawHolders = Array.isArray(json?.topHolders) ? json.topHolders : [];
  if (!rawHolders.length) {
    throw new Error('No top holder records returned for this Solana mint.');
  }

  const holders = rawHolders.slice(0, limit).map((item) => {
    const wallet = item?.owner || item?.address;
    const knownMeta = known[item?.owner] || known[item?.address];
    const uiAmount = Number(item?.uiAmount);
    const balance = Number.isFinite(uiAmount) ? uiAmount : Number(item?.amount) / scale;
    const labelParts = [];
    if (knownMeta?.name) labelParts.push(knownMeta.name);
    else if (item?.insider) labelParts.push('Insider');

    return normalizeHolderRow({
      address: wallet,
      balance,
      share: Number(item?.pct),
      label: labelParts.join(' · '),
    });
  }).filter(Boolean);

  const snapshot = {
    snapshotDate: getTodayIso(),
    capturedAt: new Date().toISOString(),
    chain: 'solana',
    contractAddress: mint,
    totalSupply,
    holders,
  };

  writeCache(cacheKey, snapshot);
  return snapshot;
}

/**
 * Fetches live top ERC-20 holders from Ethplorer's free public API (no key, zero database).
 */
export async function fetchLiveEthereumHolders(
  contractAddress,
  { limit = 30, bypassCache = false, fetchImplementation = fetch } = {},
) {
  const address = String(contractAddress || '').trim().toLowerCase();
  if (!address) throw new Error('Missing Ethereum contract address.');

  const cacheKey = `ethplorer:${address}:${limit}`;
  if (!bypassCache) {
    const cached = readCache(cacheKey, LIVE_TTL_MS);
    if (cached) return cached;
  }

  const infoUrl = `${ETHPLORER_API}/getTokenInfo/${encodeURIComponent(address)}?apiKey=freekey`;
  const holdersUrl = `${ETHPLORER_API}/getTopTokenHolders/${encodeURIComponent(address)}?apiKey=freekey&limit=${Math.min(100, limit)}`;

  const [holdersRes, infoRes] = await Promise.all([
    fetchImplementation(holdersUrl),
    fetchImplementation(infoUrl).catch(() => null),
  ]);

  if (!holdersRes.ok) throw new Error(`Ethplorer HTTP ${holdersRes.status}`);
  const holdersJson = await holdersRes.json();
  if (holdersJson?.error?.message) {
    throw new Error(holdersJson.error.message);
  }

  const infoJson = infoRes && infoRes.ok ? await infoRes.json().catch(() => null) : null;
  const decimals = Number(infoJson?.decimals);
  const rawTotalSupply = Number(infoJson?.totalSupply);
  const scale = Number.isFinite(decimals) && decimals >= 0 && decimals <= 36 ? 10 ** decimals : 1;
  const totalSupply = Number.isFinite(rawTotalSupply) && rawTotalSupply > 0 ? rawTotalSupply / scale : null;

  const holders = (Array.isArray(holdersJson?.holders) ? holdersJson.holders : [])
    .map((item) => {
      const rawBal = Number(item?.balance);
      const balance = Number.isFinite(rawBal) ? rawBal / scale : NaN;
      return normalizeHolderRow({
        address: item?.address,
        balance,
        share: Number(item?.share),
        label: item?.isContract ? 'Contract' : '',
      });
    })
    .filter(Boolean);

  const snapshot = {
    snapshotDate: getTodayIso(),
    capturedAt: new Date().toISOString(),
    chain: 'ethereum',
    contractAddress: address,
    totalSupply,
    holders,
  };

  writeCache(cacheKey, snapshot);
  return snapshot;
}

export function computeHolderDeltas(currentSnapshot, pastSnapshot) {
  const currentHolders = Array.isArray(currentSnapshot?.holders) ? currentSnapshot.holders : [];
  const pastHolders = Array.isArray(pastSnapshot?.holders) ? pastSnapshot.holders : [];

  const pastByAddr = new Map();
  for (const row of pastHolders) {
    pastByAddr.set(row.address.toLowerCase(), row);
  }
  const currentAddrSet = new Set(currentHolders.map((row) => row.address.toLowerCase()));

  let topHoldersBalance = 0;
  let topHoldersPct = 0;
  let netDeltaBalance = 0;
  let hasShare = false;
  let hasUsdValue = false;

  const rows = currentHolders.map((holder, index) => {
    topHoldersBalance += holder.balance;
    if (Number.isFinite(holder.share)) {
      topHoldersPct += holder.share;
      hasShare = true;
    }
    if (Number.isFinite(holder.usdValue)) {
      hasUsdValue = true;
    }

    if (!pastSnapshot) {
      return {
        ...holder,
        rank: index + 1,
        deltaBalance: null,
        deltaPct: null,
        isNew: false,
      };
    }

    const past = pastByAddr.get(holder.address.toLowerCase());
    if (!past) {
      return {
        ...holder,
        rank: index + 1,
        deltaBalance: null,
        deltaPct: null,
        isNew: true,
      };
    }

    const deltaBalance = holder.balance - past.balance;
    const deltaPct = past.balance > 0 ? (deltaBalance / past.balance) * 100 : null;
    netDeltaBalance += deltaBalance;

    return {
      ...holder,
      rank: index + 1,
      deltaBalance,
      deltaPct,
      isNew: false,
    };
  });

  const exits = pastSnapshot
    ? pastHolders.filter((holder) => !currentAddrSet.has(holder.address.toLowerCase()))
    : [];

  return {
    rows,
    exits,
    summary: {
      topHoldersBalance,
      topHoldersPct: hasShare ? topHoldersPct : null,
      hasUsdValue,
      netDeltaBalance: pastSnapshot ? netDeltaBalance : null,
      hasComparison: Boolean(pastSnapshot),
    },
  };
}
