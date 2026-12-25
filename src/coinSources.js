async function getSupabaseClient() {
  const mod = await import('./lib/supabase.js');
  return mod.supabase;
}

const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
const RESERVED_X_PATHS = new Set([
  'i',
  'intent',
  'search',
  'hashtag',
  'home',
  'explore',
  'notifications',
  'messages',
  'settings',
  'compose',
  'share',
  'login',
  'signup',
]);

export function normalizeCoinSourceSymbol(rawSymbol) {
  const upper = String(rawSymbol || '').trim().toUpperCase();
  if (/^K[A-Z]{2,}$/.test(upper)) return upper.slice(1);
  if (/^1000[A-Z0-9]+$/.test(upper)) return upper.slice(4);
  return upper;
}

export function extractXHandle(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';

  // Direct URL parsing for x.com / twitter.com
  if (/^https?:\/\//i.test(str) || /^(?:www\.)?(?:x|twitter)\.com\//i.test(str)) {
    const withProto = /^https?:\/\//i.test(str) ? str : `https://${str}`;
    try {
      const parsed = new URL(withProto);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      if (host !== 'x.com' && host !== 'twitter.com') return '';
      const firstSeg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      const candidate = firstSeg.replace(/^@+/, '');
      if (!candidate || RESERVED_X_PATHS.has(candidate.toLowerCase())) return '';
      return X_HANDLE_RE.test(candidate) ? candidate : '';
    } catch {
      return '';
    }
  }

  if (/\s/.test(str)) return '';
  const candidate = str.replace(/^@+/, '').split(/[/?#]/)[0] || '';
  if (!candidate || RESERVED_X_PATHS.has(candidate.toLowerCase())) return '';
  return X_HANDLE_RE.test(candidate) ? candidate : '';
}

export function normalizeXHandles(input) {
  const list = Array.isArray(input)
    ? input
    : String(input || '').split(/[\s,;]+/);

  const seen = new Set();
  const result = [];
  for (const raw of list) {
    const handle = extractXHandle(raw);
    if (!handle) continue;
    const key = handle.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(handle);
  }
  return result;
}

const TWEET_ID_RE = /^\d{5,25}$/;

export function pickMaxTweetId(a, b) {
  const cleanA = String(a || '').trim();
  const cleanB = String(b || '').trim();
  const validA = TWEET_ID_RE.test(cleanA);
  const validB = TWEET_ID_RE.test(cleanB);
  if (!validA && !validB) return '';
  if (validA && !validB) return cleanA;
  if (!validA && validB) return cleanB;
  return BigInt(cleanA) >= BigInt(cleanB) ? cleanA : cleanB;
}

export function didXHandlesChange(prevHandles, nextHandles) {
  const normalizeList = (list) => normalizeXHandles(list)
    .map((h) => h.toLowerCase())
    .sort();
  const prev = normalizeList(prevHandles);
  const next = normalizeList(nextHandles);
  if (prev.length !== next.length) return true;
  return prev.some((val, idx) => val !== next[idx]);
}

export function normalizeSourceUrls(input) {
  const list = Array.isArray(input)
    ? input
    : String(input || '').split(/[\r\n,;]+/);

  const seen = new Set();
  const result = [];
  for (const raw of list) {
    const cleaned = String(raw || '').trim();
    if (!cleaned) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      const normalized = parsed.toString();
      const key = normalized.replace(/\/+$/, '').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(normalized);
    } catch {
      // Skip invalid URLs
    }
  }
  return result;
}

function sanitizeSingleUrl(raw) {
  const urls = normalizeSourceUrls(raw ? [raw] : []);
  return urls[0] || '';
}

export function buildDefaultCoinSources(symbol, metadata = null) {
  const cleanSymbol = normalizeCoinSourceSymbol(symbol);
  const twitterHandle = metadata?.twitter ? extractXHandle(metadata.twitter) : '';
  return {
    symbol: cleanSymbol,
    x_handles: twitterHandle ? [twitterHandle] : [],
    blog_urls: [],
    website_url: sanitizeSingleUrl(metadata?.website),
    github_url: sanitizeSingleUrl(metadata?.github),
    docs_url: sanitizeSingleUrl(metadata?.whitepaper),
    tokenomist_slug: '',
    extra_links: {},
    timeline_synced_at: null,
  };
}

export function coinSourcesToMetadata(row, fallbackName = '') {
  if (!row || typeof row !== 'object') return null;

  const extra = row.extra_links && typeof row.extra_links === 'object' ? row.extra_links : {};
  const handles = normalizeXHandles(row.x_handles);
  const website = sanitizeSingleUrl(row.website_url);
  const twitter = handles[0] ? `https://x.com/${handles[0]}` : '';
  const github = sanitizeSingleUrl(row.github_url);
  const explorer = sanitizeSingleUrl(extra.explorer_url);
  const whitepaper = sanitizeSingleUrl(row.docs_url);
  const reddit = sanitizeSingleUrl(extra.reddit_url);
  const description = typeof extra.description === 'string' ? extra.description.trim() : '';
  const contracts = Array.isArray(extra.contracts) ? extra.contracts : [];

  const hasAnyUsefulData = Boolean(
    website || twitter || github || explorer || whitepaper || reddit || description || contracts.length,
  );
  if (!hasAnyUsefulData) return null;

  return {
    unavailable: false,
    fromDatabase: true,
    name: String(fallbackName || row.symbol || '').trim(),
    description,
    website,
    twitter,
    github,
    explorer,
    reddit,
    whitepaper,
    type: '',
    contracts,
  };
}

function isMissingTableError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return code === '42P01'
    || code === 'PGRST205'
    || /relation .*coin_sources.* does not exist|could not find the table .*coin_sources/i.test(msg);
}

export async function fetchCoinSources(symbol) {
  const cleanSymbol = normalizeCoinSourceSymbol(symbol);
  if (!cleanSymbol) {
    return { data: null, tableMissing: false, error: null };
  }
  const supabase = await getSupabaseClient();
  if (!supabase) {
    return { data: null, tableMissing: true, error: null };
  }

  const { data, error } = await supabase
    .from('coin_sources')
    .select('symbol, x_handles, blog_urls, website_url, github_url, docs_url, tokenomist_slug, extra_links, timeline_synced_at, updated_at')
    .eq('symbol', cleanSymbol)
    .maybeSingle();

  if (error) {
    return {
      data: null,
      tableMissing: isMissingTableError(error),
      error,
    };
  }

  if (!data) {
    return { data: null, tableMissing: false, error: null };
  }

  return {
    data: {
      symbol: cleanSymbol,
      x_handles: normalizeXHandles(data.x_handles),
      blog_urls: normalizeSourceUrls(data.blog_urls),
      website_url: sanitizeSingleUrl(data.website_url),
      github_url: sanitizeSingleUrl(data.github_url),
      docs_url: sanitizeSingleUrl(data.docs_url),
      tokenomist_slug: String(data.tokenomist_slug || '').trim(),
      extra_links: data.extra_links && typeof data.extra_links === 'object' ? data.extra_links : {},
      timeline_synced_at: data.timeline_synced_at || null,
      updated_at: data.updated_at || null,
    },
    tableMissing: false,
    error: null,
  };
}

export async function upsertCoinSources(symbol, fields = {}) {
  const cleanSymbol = normalizeCoinSourceSymbol(symbol);
  if (!cleanSymbol) {
    return { data: null, tableMissing: false, error: new Error('Missing symbol.') };
  }
  const supabase = await getSupabaseClient();
  if (!supabase) {
    return { data: null, tableMissing: true, error: new Error('Supabase is not configured.') };
  }

  const payload = {
    symbol: cleanSymbol,
    x_handles: normalizeXHandles(fields.x_handles),
    blog_urls: normalizeSourceUrls(fields.blog_urls),
    website_url: sanitizeSingleUrl(fields.website_url),
    github_url: sanitizeSingleUrl(fields.github_url),
    docs_url: sanitizeSingleUrl(fields.docs_url),
    tokenomist_slug: String(fields.tokenomist_slug || '').trim().replace(/^\/+|\/+$/g, ''),
    extra_links: fields.extra_links && typeof fields.extra_links === 'object' ? fields.extra_links : {},
    updated_at: new Date().toISOString(),
  };

  if (fields.timeline_synced_at !== undefined) {
    payload.timeline_synced_at = fields.timeline_synced_at;
  }

  const { data, error } = await supabase
    .from('coin_sources')
    .upsert(payload, { onConflict: 'symbol' })
    .select('symbol, x_handles, blog_urls, website_url, github_url, docs_url, tokenomist_slug, extra_links, timeline_synced_at, updated_at')
    .single();

  if (error) {
    return {
      data: null,
      tableMissing: isMissingTableError(error),
      error,
    };
  }

  return { data, tableMissing: false, error: null };
}
