import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  extractXHandle,
  normalizeCoinSourceSymbol,
  normalizeSourceUrls,
  normalizeXHandles,
} from '../src/coinSources.js';
import { isStablecoinMarket } from '../src/kijun.js';
import { fetchMarketUniverse } from '../src/marketUniverse.js';

const COINGECKO_DEMO_BASE = 'https://api.coingecko.com/api/v3';
const COINGECKO_PRO_BASE = 'https://pro-api.coingecko.com/api/v3';
const DEFILLAMA_PROTOCOLS_URL = 'https://api.llama.fi/protocols';
const DEFAULT_CONCURRENCY = 10;
const COINGECKO_GAP_MS = 2150; // ~27 req/min, safe under Demo 30 req/min limit
const WEBSITE_TIMEOUT_MS = 6000;
const FLUSH_BATCH_SIZE = 25;

const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
const IGNORED_X_HANDLES = new Set([
  'webflow', 'vercel', 'framer', 'gitbook', 'medium', 'substack', 'github',
  'discord', 'telegram', 'cloudflare', 'wordpress', 'wix', 'squarespace',
  'notion', 'typeform', 'google', 'apple', 'youtube', 'coinmarketcap',
  'coingecko', 'binance', 'coinbase', 'opensea', 'etherscan', 'solscan',
  'certik', 'hacken', 'halborn', 'peckshield', 'slowmist', 'defillama',
  'twitter', 'x', 'share', 'intent', 'home', 'explore', 'search', 'i',
]);
const RESERVED_X_SECOND_SEG = new Set(['status', 'statuses', 'with_replies', 'media', 'likes']);
const RESERVED_GH_PATHS = new Set([
  'features', 'about', 'sponsors', 'login', 'signup', 'join', 'explore',
  'topics', 'settings', 'pricing', 'enterprise', 'security', 'marketplace',
  'collections', 'events', 'blog', 'docs', 'site', 'terms', 'privacy',
]);

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeAttr(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .trim();
}

function resolveHttpUrl(rawHref, baseUrl) {
  const cleaned = decodeAttr(rawHref);
  if (!cleaned || cleaned.startsWith('#') || /^(?:mailto|tel|javascript|data):/i.test(cleaned)) {
    return '';
  }
  try {
    const resolved = baseUrl ? new URL(cleaned, baseUrl) : new URL(cleaned);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return '';
    return resolved.toString();
  } catch {
    return '';
  }
}

function firstValidHttpUrl(list) {
  if (!Array.isArray(list)) return '';
  return list.find((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))?.trim() || '';
}

function extractStrictProfileHandle(rawUrlOrHandle) {
  const str = decodeAttr(rawUrlOrHandle);
  if (!str) return '';

  if (/^https?:\/\//i.test(str) || /^(?:www\.)?(?:x|twitter)\.com\//i.test(str)) {
    const withProto = /^https?:\/\//i.test(str) ? str : `https://${str}`;
    try {
      const parsed = new URL(withProto);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      if (host !== 'x.com' && host !== 'twitter.com') return '';
      const segs = parsed.pathname.split('/').filter(Boolean);
      if (!segs.length) return '';
      if (segs.length >= 2 && RESERVED_X_SECOND_SEG.has(segs[1].toLowerCase())) return '';
      const candidate = segs[0].replace(/^@+/, '');
      if (!X_HANDLE_RE.test(candidate)) return '';
      if (IGNORED_X_HANDLES.has(candidate.toLowerCase())) return '';
      return candidate;
    } catch {
      return '';
    }
  }

  const candidate = extractXHandle(str);
  if (!candidate || IGNORED_X_HANDLES.has(candidate.toLowerCase())) return '';
  return candidate;
}

function extractTagRanges(html, tagName) {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  const ranges = [];
  let match;
  while ((match = re.exec(html)) !== null) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

function isInsideRanges(pos, ranges) {
  return ranges.some(([start, end]) => pos >= start && pos <= end);
}

function normalizeToken(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function handleMatchesProject(handle, { symbol, name }) {
  const h = normalizeToken(handle);
  if (!h) return false;
  const sym = normalizeToken(symbol);
  if (sym.length >= 3 && h.includes(sym)) return true;

  const cleanName = normalizeToken(name);
  if (cleanName.length >= 3 && (h.includes(cleanName) || cleanName.includes(h))) return true;

  const nameWords = String(name || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !['token', 'coin', 'protocol', 'network', 'finance', 'labs'].includes(w));
  return nameWords.some((word) => h.includes(word));
}

function extractMetaContent(html, metaName) {
  const results = [];
  const metaRe = /<meta\b[^>]*>/gi;
  let match;
  while ((match = metaRe.exec(html)) !== null) {
    const tag = match[0];
    const nameMatch = /\b(?:name|property)=["']([^"']+)["']/i.exec(tag);
    if (!nameMatch || nameMatch[1].toLowerCase() !== metaName.toLowerCase()) continue;
    const contentMatch = /\bcontent=["']([^"']+)["']/i.exec(tag);
    if (contentMatch) results.push(decodeAttr(contentMatch[1]));
  }
  return results;
}

export function normalizeCoinGeckoPlatforms(platforms) {
  if (!platforms || typeof platforms !== 'object') return [];
  const CHAIN_MAP = {
    ethereum: 'ethereum',
    solana: 'solana',
    'arbitrum-one': 'arbitrum',
    base: 'base',
    'optimistic-ethereum': 'optimism',
    'polygon-pos': 'polygon',
    'binance-smart-chain': 'bsc',
    avalanche: 'avalanche',
    mantle: 'mantle',
  };
  const result = [];
  const seen = new Set();
  for (const [rawKey, rawAddr] of Object.entries(platforms)) {
    const chain = CHAIN_MAP[String(rawKey || '').toLowerCase()];
    const address = String(rawAddr || '').trim();
    if (!chain || !address) continue;
    const dedupeKey = `${chain}:${address.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    result.push({ chain, address, platform: rawKey });
  }
  return result;
}

export function stripShortDescription(rawHtml, maxLen = 240) {
  const plain = String(rawHtml || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return '';
  if (plain.length <= maxLen) return plain;
  const sliced = plain.slice(0, maxLen - 3);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > maxLen * 0.65 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}...`;
}

export function extractLinksFromWebsiteHtml(html, baseUrl = '', {
  symbol = '',
  name = '',
  fallbackHandles = [],
} = {}) {
  const rawHtml = String(html || '');
  if (!rawHtml) {
    return { xHandle: '', xCandidates: [], blogUrls: [], githubUrl: '', docsUrl: '' };
  }

  const fallbackSet = new Set(
    normalizeXHandles(fallbackHandles).map((h) => h.toLowerCase()),
  );

  const candidateMap = new Map();
  const upsertCandidate = (rawHandle, signal) => {
    const handle = extractStrictProfileHandle(rawHandle);
    if (!handle) return;
    const key = handle.toLowerCase();
    const existing = candidateMap.get(key) || {
      handle,
      fromMetaSite: false,
      fromMetaCreator: false,
      fromChrome: false,
      fromBody: false,
    };
    existing[signal] = true;
    candidateMap.set(key, existing);
  };

  for (const val of extractMetaContent(rawHtml, 'twitter:site')) {
    upsertCandidate(val, 'fromMetaSite');
  }
  for (const val of extractMetaContent(rawHtml, 'twitter:creator')) {
    upsertCandidate(val, 'fromMetaCreator');
  }

  const chromeRanges = [
    ...extractTagRanges(rawHtml, 'footer'),
    ...extractTagRanges(rawHtml, 'header'),
    ...extractTagRanges(rawHtml, 'nav'),
  ];

  const blogUrls = [];
  const seenBlogs = new Set();
  const pushBlog = (url) => {
    if (!url || blogUrls.length >= 2) return;
    const key = url.replace(/\/+$/, '').toLowerCase();
    if (seenBlogs.has(key)) return;
    seenBlogs.add(key);
    blogUrls.push(url);
  };

  const linkTagRe = /<link\b[^>]*>/gi;
  let linkMatch;
  while ((linkMatch = linkTagRe.exec(rawHtml)) !== null) {
    const tag = linkMatch[0];
    if (!/\brel=["'][^"']*alternate[^"']*["']/i.test(tag)) continue;
    if (!/\btype=["'][^"']*(?:rss|atom)\+xml[^"']*["']/i.test(tag)) continue;
    const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(tag);
    if (!hrefMatch) continue;
    const resolved = resolveHttpUrl(hrefMatch[1], baseUrl);
    if (resolved) pushBlog(resolved);
  }

  let githubUrl = '';
  let docsUrl = '';
  const baseHost = (() => {
    try {
      return new URL(baseUrl).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return '';
    }
  })();

  const anchorRe = /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi;
  let anchorMatch;
  while ((anchorMatch = anchorRe.exec(rawHtml)) !== null) {
    const href = resolveHttpUrl(anchorMatch[1], baseUrl);
    if (!href) continue;

    let parsed;
    try {
      parsed = new URL(href);
    } catch {
      continue;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const segs = parsed.pathname.split('/').filter(Boolean);

    if (host === 'x.com' || host === 'twitter.com') {
      const inChrome = isInsideRanges(anchorMatch.index, chromeRanges);
      upsertCandidate(href, inChrome ? 'fromChrome' : 'fromBody');
      continue;
    }

    if (
      (host === 'medium.com' && segs.length >= 1 && segs[0].startsWith('@'))
      || (host.endsWith('.substack.com') && host !== 'substack.com')
      || (host === 'mirror.xyz' && segs.length >= 1)
      || (host === 'paragraph.xyz' && segs.length >= 1)
    ) {
      pushBlog(`https://${parsed.hostname}${segs.length && host !== 'substack.com' && !host.endsWith('.substack.com') ? `/${segs[0]}` : ''}`);
      continue;
    }

    if (!githubUrl && host === 'github.com' && segs.length >= 1) {
      const owner = segs[0];
      if (!RESERVED_GH_PATHS.has(owner.toLowerCase())) {
        githubUrl = segs.length >= 2 && !owner.startsWith('@')
          ? `https://github.com/${owner}/${segs[1]}`
          : `https://github.com/${owner}`;
      }
      continue;
    }

    if (
      !docsUrl
      && (host.endsWith('.gitbook.io')
        || (host.startsWith('docs.') && (!baseHost || host === `docs.${baseHost}`)))
    ) {
      docsUrl = `https://${parsed.hostname}/`;
    }
  }

  const scored = [...candidateMap.values()].map((item) => {
    let score = 0;
    if (item.fromMetaSite) score += 40;
    else if (item.fromMetaCreator) score += 15;
    if (item.fromChrome) score += 25;
    else if (item.fromBody) score += 5;
    if (handleMatchesProject(item.handle, { symbol, name })) score += 30;
    if (fallbackSet.has(item.handle.toLowerCase())) score += 15;
    return { ...item, score };
  });

  scored.sort((a, b) => b.score - a.score);

  return {
    xHandle: scored[0]?.handle || '',
    xCandidates: scored.slice(0, 5),
    blogUrls: normalizeSourceUrls(blogUrls),
    githubUrl,
    docsUrl,
  };
}

export function pickBestDefiLlamaProtocol(candidates, { symbol = '', name = '' } = {}) {
  if (!Array.isArray(candidates) || !candidates.length) return null;
  const targetName = normalizeToken(name);
  const targetSym = normalizeToken(symbol);

  const scored = candidates.map((proto) => {
    const protoName = normalizeToken(proto.name);
    const protoSlug = normalizeToken(proto.slug);
    const tvl = Number(proto.tvl) || 0;
    const hasUrl = /^https?:\/\//i.test(proto.url || '');
    const exactName = Boolean(targetName && (protoName === targetName || protoSlug === targetName));
    const exactSymSlug = Boolean(targetSym.length >= 3 && protoSlug === targetSym);

    let score = 0;
    if (exactName) score += 100;
    if (exactSymSlug) score += 40;
    if (hasUrl) score += 20;
    if (tvl >= 10_000_000) score += 30;
    else if (tvl >= 1_000_000) score += 20;
    else if (tvl >= 100_000) score += 10;
    else if (tvl > 0 && !exactName) score -= 25;

    return { proto, tvl, score, exactName };
  });

  scored.sort((a, b) => b.score - a.score || b.tvl - a.tvl);
  const best = scored[0];
  if (!best) return null;
  if (!best.exactName && best.tvl < 1_000_000) return null;

  const p = best.proto;
  return {
    name: p.name || symbol,
    url: /^https?:\/\//i.test(p.url || '') ? p.url : '',
    twitterHandle: extractStrictProfileHandle(p.twitter),
    github: Array.isArray(p.github) && p.github[0]
      ? `https://github.com/${String(p.github[0]).replace(/^\/+/, '')}`
      : '',
    tvl: best.tvl,
  };
}

function readDotEnvLocal() {
  const envPath = fileURLToPath(new URL('../.env.local', import.meta.url));
  const map = {};
  try {
    const raw = readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
      map[key] = val;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return map;
}

function getSupabaseCredentials() {
  const secretsPath = fileURLToPath(new URL('../.kijun-secrets.json', import.meta.url));
  let localSecrets = {};
  try {
    localSecrets = JSON.parse(readFileSync(secretsPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const url = (process.env.SUPABASE_URL || localSecrets.SUPABASE_URL)?.replace(/\/+$/, '');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || localSecrets.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error(
      'Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment variables or .kijun-secrets.json.',
    );
  }
  return { url, serviceRoleKey };
}

function getCoinGeckoApiKey() {
  const dotEnv = readDotEnvLocal();
  return String(process.env.COINGECKO_API_KEY || dotEnv.COINGECKO_API_KEY || '').trim();
}

async function detectCoinGeckoConfig(apiKey) {
  if (!apiKey) {
    throw new Error('COINGECKO_API_KEY is missing in environment or .env.local.');
  }

  const candidates = [
    { name: 'Demo', base: COINGECKO_DEMO_BASE, header: 'x-cg-demo-api-key' },
    { name: 'Pro', base: COINGECKO_PRO_BASE, header: 'x-cg-pro-api-key' },
  ];

  for (const cfg of candidates) {
    const res = await fetch(`${cfg.base}/ping`, {
      headers: { Accept: 'application/json', [cfg.header]: apiKey },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) return { ...cfg, apiKey };
    if (res.status !== 401 && res.status !== 403) {
      throw new Error(`CoinGecko ${cfg.name} /ping returned HTTP ${res.status}`);
    }
  }
  throw new Error('COINGECKO_API_KEY rejected by both Demo and Pro endpoints (HTTP 401/403).');
}

function parseArgs(argv) {
  const opts = {
    limit: null,
    symbols: null,
    dryRun: false,
    overwrite: false,
    missingOnly: false,
    concurrency: DEFAULT_CONCURRENCY,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--overwrite') opts.overwrite = true;
    else if (arg === '--missing-only') opts.missingOnly = true;
    else if (arg === '--limit' && argv[i + 1]) {
      const n = Math.floor(Number(argv[i + 1]));
      if (Number.isFinite(n) && n > 0) opts.limit = n;
      i += 1;
    } else if (arg === '--symbols' && argv[i + 1]) {
      opts.symbols = new Set(
        argv[i + 1].split(',').map((s) => normalizeCoinSourceSymbol(s)).filter(Boolean),
      );
      i += 1;
    } else if (arg === '--concurrency' && argv[i + 1]) {
      const n = Math.floor(Number(argv[i + 1]));
      if (Number.isFinite(n) && n >= 1 && n <= 30) opts.concurrency = n;
      i += 1;
    }
  }
  return opts;
}

async function fetchJsonWithRetry(url, { headers = {}, retries = 2, timeoutMs = 15000 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'CoinWatchBackfill/1.0', ...headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) return res.json();
    if (res.status === 429 && attempt < retries) {
      const retryAfterSec = Number(res.headers.get('Retry-After'));
      const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(retryAfterSec * 1000, 65000)
        : 35000;
      console.log(`  Rate limited (429) — backing off ${(waitMs / 1000).toFixed(0)}s...`);
      await delay(waitMs);
      continue;
    }
    if (res.status >= 500 && attempt < retries) {
      await delay(1000 * (attempt + 1));
      continue;
    }
    throw new Error(`HTTP ${res.status}`);
  }
  return null;
}

async function fetchExistingCoinSources(url, serviceRoleKey) {
  const map = new Map();
  for (let offset = 0; ; offset += 500) {
    const res = await fetch(
      `${url}/rest/v1/coin_sources?select=symbol,x_handles,blog_urls,website_url,github_url,docs_url,tokenomist_slug,extra_links,timeline_synced_at&offset=${offset}&limit=500`,
      {
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
      },
    );
    if (!res.ok) throw new Error(`Failed reading coin_sources: HTTP ${res.status}`);
    const chunk = await res.json();
    if (!Array.isArray(chunk)) break;
    for (const row of chunk) map.set(row.symbol, row);
    if (chunk.length < 500) break;
  }
  return map;
}

async function upsertCoinSourcesBatch(url, serviceRoleKey, rows) {
  if (!rows.length) return;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(`${url}/rest/v1/coin_sources?on_conflict=symbol`, {
        method: 'POST',
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(rows),
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) return;
      const txt = await res.text().catch(() => '');
      if (res.status >= 500 && attempt < 2) {
        await delay(2000 * (attempt + 1));
        continue;
      }
      throw new Error(`Failed upserting coin_sources batch: HTTP ${res.status} ${txt.slice(0, 160)}`);
    } catch (err) {
      if (attempt === 2) throw err;
      await delay(3000 * (attempt + 1));
    }
  }
}

async function fetchCoinGeckoMarketIndex(cgCfg) {
  const headers = { [cgCfg.header]: cgCfg.apiKey };
  const bySymbol = new Map();

  // Top 1,500 coins by Market Cap (6 calls) -> eliminates most ticker collisions
  for (let page = 1; page <= 6; page += 1) {
    if (page > 1) await delay(COINGECKO_GAP_MS);
    const list = await fetchJsonWithRetry(
      `${cgCfg.base}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${page}&sparkline=false`,
      { headers, timeoutMs: 20000 },
    );
    if (!Array.isArray(list) || !list.length) break;
    for (const item of list) {
      const sym = normalizeCoinSourceSymbol(item.symbol);
      if (!sym) continue;
      const mc = Number(item.market_cap) || 0;
      const prev = bySymbol.get(sym);
      if (!prev || mc > prev.marketCap) {
        bySymbol.set(sym, {
          id: item.id,
          name: item.name || sym,
          marketCap: mc,
        });
      }
    }
  }

  await delay(COINGECKO_GAP_MS);
  const fullList = await fetchJsonWithRetry(`${cgCfg.base}/coins/list?include_platform=true`, {
    headers,
    timeoutMs: 25000,
  });

  const fallbackBySymbol = new Map();
  for (const item of Array.isArray(fullList) ? fullList : []) {
    const sym = normalizeCoinSourceSymbol(item.symbol);
    if (!sym || bySymbol.has(sym)) continue;
    const platformCount = item.platforms && typeof item.platforms === 'object'
      ? Object.values(item.platforms).filter(Boolean).length
      : 0;
    const prev = fallbackBySymbol.get(sym);
    if (!prev || platformCount > prev.platformCount) {
      fallbackBySymbol.set(sym, {
        id: item.id,
        name: item.name || sym,
        marketCap: 0,
        platformCount,
      });
    }
  }

  for (const [sym, val] of fallbackBySymbol.entries()) {
    bySymbol.set(sym, { id: val.id, name: val.name, marketCap: 0 });
  }

  return bySymbol;
}

async function fetchCoinGeckoDetail(cgCfg, cgId) {
  const detail = await fetchJsonWithRetry(
    `${cgCfg.base}/coins/${encodeURIComponent(cgId)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`,
    {
      headers: { [cgCfg.header]: cgCfg.apiKey },
      retries: 2,
      timeoutMs: 12000,
    },
  );
  const links = detail?.links || {};
  return {
    name: detail?.name || '',
    website: firstValidHttpUrl(links.homepage),
    twitterHandle: extractStrictProfileHandle(links.twitter_screen_name),
    github: firstValidHttpUrl(links.repos_url?.github),
    docs: typeof links.whitepaper === 'string' && /^https?:\/\//i.test(links.whitepaper)
      ? links.whitepaper
      : '',
    explorer: firstValidHttpUrl(links.blockchain_site),
    reddit: typeof links.subreddit_url === 'string' && /^https?:\/\//i.test(links.subreddit_url)
      ? links.subreddit_url
      : '',
    description: stripShortDescription(detail?.description?.en || ''),
    contracts: normalizeCoinGeckoPlatforms(detail?.platforms),
  };
}

async function scrapeWebsite(websiteUrl, context) {
  const res = await fetch(websiteUrl, {
    redirect: 'follow',
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': 'Mozilla/5.0 (compatible; CoinWatchBot/1.0)',
    },
    signal: AbortSignal.timeout(WEBSITE_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    throw new Error('non-html');
  }
  const html = await res.text();
  return extractLinksFromWebsiteHtml(html, res.url || websiteUrl, context);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { url: supabaseUrl, serviceRoleKey } = getSupabaseCredentials();
  const cgKey = getCoinGeckoApiKey();
  const cgCfg = await detectCoinGeckoConfig(cgKey);
  const startedAt = Date.now();

  console.log(`CoinGecko ${cgCfg.name} key verified${opts.dryRun ? ' (DRY RUN)' : ''}. Loading catalogs...`);
  const [markets, cgIndex, llamaProtocols, existingMap] = await Promise.all([
    fetchMarketUniverse(),
    fetchCoinGeckoMarketIndex(cgCfg),
    fetchJsonWithRetry(DEFILLAMA_PROTOCOLS_URL, { timeoutMs: 20000 }).catch(() => []),
    fetchExistingCoinSources(supabaseUrl, serviceRoleKey),
  ]);

  const llamaGroups = new Map();
  for (const proto of Array.isArray(llamaProtocols) ? llamaProtocols : []) {
    const sym = normalizeCoinSourceSymbol(proto.symbol);
    if (!sym || sym === '-') continue;
    if (!llamaGroups.has(sym)) llamaGroups.set(sym, []);
    llamaGroups.get(sym).push(proto);
  }

  const uniqueCoins = [];
  const seenSyms = new Set();
  for (const market of markets) {
    if (isStablecoinMarket(market)) continue;
    const sym = normalizeCoinSourceSymbol(market.symbol);
    if (!sym || seenSyms.has(sym)) continue;
    if (opts.symbols && !opts.symbols.has(sym)) continue;
    seenSyms.add(sym);

    const existing = existingMap.get(sym) || null;
    if (
      opts.missingOnly
      && existing?.extra_links?.cg_enriched === true
      && Array.isArray(existing?.x_handles)
      && existing.x_handles.length > 0
    ) {
      continue;
    }

    const cg = cgIndex.get(sym) || null;
    const coinName = cg?.name || market.name || sym;
    const llama = pickBestDefiLlamaProtocol(llamaGroups.get(sym), { symbol: sym, name: coinName });
    uniqueCoins.push({
      symbol: sym,
      name: coinName,
      marketCap: cg?.marketCap || 0,
      cgId: cg?.id || '',
      llama,
    });
  }

  uniqueCoins.sort((a, b) => b.marketCap - a.marketCap || a.symbol.localeCompare(b.symbol));
  const targetCoins = opts.limit ? uniqueCoins.slice(0, opts.limit) : uniqueCoins;
  const estMin = ((targetCoins.length * COINGECKO_GAP_MS) / 60000).toFixed(1);
  console.log(`Scanning ${targetCoins.length} coins (existing DB rows: ${existingMap.size}, est ~${estMin} min)...`);

  const stats = {
    total: targetCoins.length,
    cgFetched: 0,
    cgMissing: 0,
    fromWebsite: 0,
    fromLlamaFallback: 0,
    fromCgFallback: 0,
    keptExistingX: 0,
    missingX: 0,
    websiteErrors: 0,
    manualPreserved: 0,
    savedRows: 0,
    diffVsCg: [],
  };

  let lastCgAt = 0;
  let pendingBatch = [];
  const flushBatch = async (force = false) => {
    if (opts.dryRun || !pendingBatch.length) return;
    if (!force && pendingBatch.length < FLUSH_BATCH_SIZE) return;
    const toWrite = pendingBatch;
    pendingBatch = [];
    await upsertCoinSourcesBatch(supabaseUrl, serviceRoleKey, toWrite);
    stats.savedRows += toWrite.length;
  };

  for (let i = 0; i < targetCoins.length; i += 1) {
    const coin = targetCoins[i];
    const existing = existingMap.get(coin.symbol) || null;
    const existingExtra = existing?.extra_links && typeof existing.extra_links === 'object'
      ? existing.extra_links
      : {};
    const existingHandles = normalizeXHandles(existing?.x_handles || []);
    const isManual = Boolean(existingExtra.manual_override === true || existingHandles.length > 1);
    const alreadyWebsiteVerified = Boolean(existingExtra.x_source === 'website' && existingHandles[0]);

    let cgMeta = null;
    if (coin.cgId) {
      const wait = COINGECKO_GAP_MS - (Date.now() - lastCgAt);
      if (wait > 0) await delay(wait);
      lastCgAt = Date.now();
      try {
        cgMeta = await fetchCoinGeckoDetail(cgCfg, coin.cgId);
        stats.cgFetched += 1;
      } catch {
        stats.cgMissing += 1;
      }
    } else {
      stats.cgMissing += 1;
    }

    const websiteUrl = existing?.website_url || coin.llama?.url || cgMeta?.website || '';
    const llamaHandle = coin.llama?.twitterHandle || '';
    const cgHandle = cgMeta?.twitterHandle || '';

    let scraped = null;
    const shouldScrape = Boolean(websiteUrl && (opts.overwrite || !alreadyWebsiteVerified));
    if (shouldScrape) {
      try {
        scraped = await scrapeWebsite(websiteUrl, {
          symbol: coin.symbol,
          name: cgMeta?.name || coin.name,
          fallbackHandles: [llamaHandle, cgHandle].filter(Boolean),
        });
      } catch {
        stats.websiteErrors += 1;
      }
    }

    let pickedX = '';
    let xSource = '';
    if (isManual && !opts.overwrite) {
      pickedX = '';
      xSource = 'manual';
      stats.manualPreserved += 1;
    } else if (alreadyWebsiteVerified && !opts.overwrite) {
      pickedX = existingHandles[0];
      xSource = 'website';
      stats.keptExistingX += 1;
    } else if (scraped?.xHandle) {
      pickedX = scraped.xHandle;
      xSource = 'website';
      stats.fromWebsite += 1;
    } else if (llamaHandle) {
      pickedX = llamaHandle;
      xSource = 'defillama';
      stats.fromLlamaFallback += 1;
    } else if (cgHandle) {
      pickedX = cgHandle;
      xSource = 'coingecko';
      stats.fromCgFallback += 1;
    } else if (existingHandles[0]) {
      pickedX = existingHandles[0];
      xSource = existingExtra.x_source || 'coinpaprika';
      stats.keptExistingX += 1;
    } else {
      stats.missingX += 1;
    }

    if (pickedX && cgHandle && pickedX.toLowerCase() !== cgHandle.toLowerCase()) {
      stats.diffVsCg.push({
        symbol: coin.symbol,
        cgHandle,
        pickedX,
        xSource,
      });
    }

    const nextHandles = isManual && !opts.overwrite
      ? existingHandles
      : (pickedX ? [pickedX] : existingHandles);
    const existingBlogs = normalizeSourceUrls(existing?.blog_urls || []);
    const nextBlogs = existingBlogs.length ? existingBlogs : normalizeSourceUrls(scraped?.blogUrls || []);
    const nextContracts = cgMeta?.contracts?.length
      ? cgMeta.contracts
      : (Array.isArray(existingExtra.contracts) ? existingExtra.contracts : []);

    const nextExtra = {
      ...existingExtra,
      explorer_url: cgMeta?.explorer || existingExtra.explorer_url || '',
      reddit_url: cgMeta?.reddit || existingExtra.reddit_url || '',
      description: cgMeta?.description || existingExtra.description || '',
      contracts: nextContracts,
      cg_enriched: Boolean(cgMeta),
      x_source: xSource || existingExtra.x_source || '',
      backfilled_at: new Date().toISOString(),
    };

    const row = {
      symbol: coin.symbol,
      x_handles: nextHandles,
      blog_urls: nextBlogs,
      website_url: websiteUrl,
      github_url: existing?.github_url || coin.llama?.github || cgMeta?.github || scraped?.githubUrl || '',
      docs_url: existing?.docs_url || scraped?.docsUrl || cgMeta?.docs || '',
      tokenomist_slug: existing?.tokenomist_slug || '',
      extra_links: nextExtra,
      timeline_synced_at: existing?.timeline_synced_at || null,
      updated_at: new Date().toISOString(),
    };

    const hasAnyData = Boolean(
      nextHandles.length || row.website_url || nextBlogs.length || row.github_url || row.docs_url
      || nextExtra.explorer_url || nextExtra.reddit_url || nextContracts.length,
    );
    if (hasAnyData) {
      pendingBatch.push(row);
      if (opts.dryRun) stats.savedRows += 1;
      await flushBatch(false);
    }

    if ((i + 1) % 25 === 0 || i + 1 === targetCoins.length) {
      console.log(`  Progress: ${i + 1}/${targetCoins.length} (saved: ${stats.savedRows}, CG ok: ${stats.cgFetched}, web X: ${stats.fromWebsite + stats.keptExistingX})`);
    }
  }

  await flushBatch(true);

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log('\n=== COINGECKO BACKFILL SUMMARY ===');
  console.log(`Mode:                ${opts.dryRun ? 'DRY RUN (no DB writes)' : 'LIVE (written to coin_sources)'}`);
  console.log(`Elapsed:             ${elapsedSec}s`);
  console.log(`Total scanned:       ${stats.total}`);
  console.log(`CoinGecko fetched:   ${stats.cgFetched} (missing/err: ${stats.cgMissing})`);
  console.log(`X from Website:      ${stats.fromWebsite} (kept verified: ${stats.keptExistingX})`);
  console.log(`X from DefiLlama:    ${stats.fromLlamaFallback}`);
  console.log(`X from CoinGecko:    ${stats.fromCgFallback}`);
  console.log(`Manual preserved:    ${stats.manualPreserved}`);
  console.log(`No X found:          ${stats.missingX}`);
  console.log(`Website skip/error:  ${stats.websiteErrors}`);
  console.log(`Diff vs CoinGecko:   ${stats.diffVsCg.length}`);
  console.log(`Rows prepared/saved: ${stats.savedRows}`);

  if (stats.diffVsCg.length) {
    console.log('\nSample X diffs vs CoinGecko (up to 20):');
    for (const d of stats.diffVsCg.slice(0, 20)) {
      console.log(`  ${d.symbol.padEnd(8)} CG @${d.cgHandle} -> @${d.pickedX} (${d.xSource})`);
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error('Backfill coin_sources failed:', error);
    process.exitCode = 1;
  });
}
