import { randomUUID } from 'node:crypto';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const PRIMARY_GEMINI_MODEL = 'gemini-3.5-flash';
const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const TREE_NEWS_API_URL = 'https://news.treeofalpha.com/api/news?limit=2000';
const SOCIALDATA_SEARCH_URL = 'https://api.socialdata.tools/twitter/search';
const TREE_NEWS_CACHE_TTL_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_LOOKBACK_DAYS = 30;
const MAX_LOOKBACK_DAYS = 60;
const MAX_TREE_ARTICLES = 15;
const MAX_TOTAL_CANDIDATES = 30;
const MAX_BLOG_URLS = 4;
const PRIMARY_GEMINI_TIMEOUT_MS = 12000;
const FALLBACK_GEMINI_TIMEOUT_MS = 18000;

const NOISE_TITLE_RE = /\b(price prediction|price forecast|technical analysis|chart analysis|top(s)? (crypto )?(gainers?|losers?)|short liquidations?|long liquidations?|liquidation wave|why .* is (up|down) today|best crypto to buy|top \d+ (coins|cryptos|altcoins)|should you buy|is it time to buy)\b/i;
const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

const VALID_EVENT_TYPES = new Set([
  'product',
  'partnership',
  'tokenomics',
  'exchange',
  'funding',
  'security',
  'ecosystem',
  'other',
]);

const VALID_SENTIMENTS = new Set(['bullish', 'bearish', 'neutral']);
const VALID_OUTLOOKS = new Set(['bullish', 'bearish', 'mixed', 'neutral']);

const treeNewsCache = {
  fetchedAt: 0,
  items: [],
};

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function truncateText(text, maxLen) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, Math.max(0, maxLen - 3));
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}...`;
}

function decodeHtmlEntities(input) {
  return String(input || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripTagsAndEntities(input) {
  const withoutCdata = String(input || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1');
  const withoutTags = withoutCdata.replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, ' ').trim();
}

function extractXmlTag(block, tagNames) {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const match = re.exec(block);
    if (match) return match[1].trim();
  }
  return '';
}

function extractAtomLink(block) {
  const altRe = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["']alternate["'][^>]*\/?>|<link\b[^>]*\brel=["']alternate["'][^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i;
  const altMatch = altRe.exec(block);
  if (altMatch) return decodeHtmlEntities(altMatch[1] || altMatch[2] || '').trim();

  const hrefRe = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i;
  const hrefMatch = hrefRe.exec(block);
  if (hrefMatch) return decodeHtmlEntities(hrefMatch[1]).trim();

  return decodeHtmlEntities(extractXmlTag(block, ['link'])).trim();
}

export function parseGeminiTimelineResponse(rawText) {
  const trimmed = String(rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  if (!candidate) return null;

  let parsed = null;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const objStart = candidate.indexOf('{');
    const objEnd = candidate.lastIndexOf('}');
    const arrStart = candidate.indexOf('[');
    const arrEnd = candidate.lastIndexOf(']');
    if (objStart !== -1 && objEnd > objStart && (arrStart === -1 || objStart < arrStart)) {
      try {
        parsed = JSON.parse(candidate.slice(objStart, objEnd + 1));
      } catch {
        // fall through
      }
    }
    if (parsed === null && arrStart !== -1 && arrEnd >= arrStart) {
      try {
        parsed = JSON.parse(candidate.slice(arrStart, arrEnd + 1));
      } catch {
        return null;
      }
    }
  }

  if (Array.isArray(parsed)) {
    return { items: parsed, emptyNote: '' };
  }
  if (parsed && typeof parsed === 'object' && Array.isArray(parsed.events)) {
    const emptyNote = typeof parsed.empty_note === 'string'
      ? truncateText(parsed.empty_note.trim(), 220)
      : '';
    return { items: parsed.events, emptyNote };
  }
  return null;
}

function normalizeUrlForDedupe(rawUrl) {
  const safe = normalizeTreeNewsUrl(rawUrl);
  if (!safe) return '';
  const xMatch = /(?:x|twitter)\.com\/(?:[^/]+|i(?:\/web)?)\/status(?:es)?\/(\d+)/i.exec(safe);
  if (xMatch) return `x:${xMatch[1]}`;
  try {
    const parsed = new URL(safe);
    parsed.hash = '';
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${host}${path}`.toLowerCase();
  } catch {
    return safe.toLowerCase();
  }
}

export function normalizeSymbol(rawSymbol) {
  const upper = String(rawSymbol || '').trim().toUpperCase();
  if (/^K[A-Z]{2,}$/.test(upper)) return upper.slice(1);
  if (/^1000[A-Z0-9]+$/.test(upper)) return upper.slice(4);
  return upper;
}

export function extractTreeNewsText(item) {
  if (!item || typeof item !== 'object') return '';
  const en = typeof item.en === 'string' ? item.en.trim() : '';
  const title = typeof item.title === 'string' ? item.title.trim() : '';
  const body = typeof item.body === 'string' ? item.body.trim() : '';

  let combined = en || title;
  if (body && (!combined || !combined.includes(body))) {
    combined = combined ? `${combined} — ${body}` : body;
  }

  return truncateText(combined, 550);
}

export function normalizeTreeNewsUrl(rawUrl) {
  const cleaned = String(rawUrl || '').trim().replace(/#+$/, '');
  if (!/^https?:\/\//i.test(cleaned)) return '';
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function compareCandidatePriority(left, right) {
  if (left.isPrimary !== right.isPrimary) return left.isPrimary ? -1 : 1;
  if (left.importance !== right.importance) return right.importance - left.importance;
  return right.publishedMs - left.publishedMs;
}

function formatSourceLabel(item) {
  const sourceRaw = String(item?.source || '').trim();
  const sourceName = String(item?.sourceName || '').trim();
  if (sourceName && sourceRaw && sourceName.toLowerCase() !== sourceRaw.toLowerCase()) {
    return `${sourceName} (${sourceRaw})`;
  }
  return sourceName || sourceRaw || 'Tree News';
}

export function filterTreeNewsForCoin(items, { symbol, name, days = DEFAULT_LOOKBACK_DAYS, nowMs = Date.now() } = {}) {
  if (!Array.isArray(items) || !items.length) return [];

  const targetSymbol = normalizeSymbol(symbol);
  if (!targetSymbol) return [];

  const cleanName = String(name || '').trim();
  const minMs = nowMs - days * DAY_MS;
  const maxMs = nowMs + DAY_MS;

  const isMultiWordName = /\s/.test(cleanName);
  const nameRe = cleanName.length >= 4 && cleanName.toUpperCase() !== targetSymbol
    ? (isMultiWordName
      ? new RegExp(`\\b${escapeRegex(cleanName)}\\b`, 'i')
      : new RegExp(`\\b${escapeRegex(cleanName[0].toUpperCase() + cleanName.slice(1))}\\b`))
    : null;
  const cashtagRe = new RegExp(`\\$${escapeRegex(targetSymbol)}\\b`, 'i');
  // Case-sensitive for plain ticker symbols so English words like "super"/"home"/"move" never match
  const symbolRe = targetSymbol.length >= 3 ? new RegExp(`\\b${escapeRegex(targetSymbol)}\\b`) : null;
  const explicitBnbRe = /\bBNB\b/i;

  const byPrefix = new Map();

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (item.repeatOf) continue;

    const publishedMs = Number(item.time);
    if (!Number.isFinite(publishedMs) || publishedMs < minMs || publishedMs > maxMs) continue;

    const text = extractTreeNewsText(item);
    if (!text) continue;

    const contentWithoutAuthor = text.replace(/^[^:]{1,60}\(@[^)]+\):\s*/, '').trim();
    if (contentWithoutAuthor.length < 20) continue;

    if (NOISE_TITLE_RE.test(text)) continue;

    const sourceRaw = String(item.source || '').trim();
    const isExchangeSource = sourceRaw === 'Binance EN' || sourceRaw === 'Exchanges';
    const suggestions = Array.isArray(item.suggestions) ? item.suggestions : [];
    const symbols = Array.isArray(item.symbols) ? item.symbols : [];

    let suggestionMatchIdx = -1;
    for (let i = 0; i < suggestions.length; i += 1) {
      const s = suggestions[i];
      const coin = String(s?.coin || '').trim().toUpperCase();
      if (coin !== targetSymbol) continue;

      if (targetSymbol === 'BNB' && isExchangeSource && !explicitBnbRe.test(text)) {
        const foundTerms = Array.isArray(s?.found) ? s.found : [];
        const onlyBinanceKeyword = foundTerms.length > 0
          && foundTerms.every((term) => String(term || '').trim().toLowerCase() === 'binance');
        const hasOtherCoin = suggestions.some(
          (other) => String(other?.coin || '').trim().toUpperCase() !== 'BNB',
        );
        if (onlyBinanceKeyword && hasOtherCoin) continue;
      }

      suggestionMatchIdx = i;
      break;
    }

    const symbolsMatch = symbols.some((sym) => {
      const upper = String(sym || '').trim().toUpperCase();
      return upper === targetSymbol || upper.startsWith(`${targetSymbol}_`);
    });

    const textMatches = Boolean(
      (nameRe && nameRe.test(text))
      || cashtagRe.test(text)
      || (symbolRe && symbolRe.test(text)),
    );

    if (suggestionMatchIdx === -1 && !symbolsMatch && !textMatches) continue;

    const lead = text.slice(0, 160);
    const isPrimary = suggestionMatchIdx === 0
      || symbolsMatch
      || Boolean((nameRe && nameRe.test(lead)) || cashtagRe.test(lead));

    const prefixKey = text.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 50);
    if (!prefixKey) continue;

    const matchType = (suggestionMatchIdx !== -1 || symbolsMatch) ? 'tagged' : 'text-only';
    const importanceRaw = Number(item.importance);
    const candidate = {
      title: text,
      source: formatSourceLabel(item),
      sourceChannel: 'tree_news',
      sourceLabel: String(item?.sourceName || item?.source || 'Tree News').trim() || 'Tree News',
      matchType,
      importance: Number.isFinite(importanceRaw) ? importanceRaw : 0,
      isPrimary,
      url: normalizeTreeNewsUrl(item.url),
      publishedMs,
      publishedIso: new Date(publishedMs).toISOString(),
    };

    const existing = byPrefix.get(prefixKey);
    if (!existing || compareCandidatePriority(candidate, existing) < 0) {
      byPrefix.set(prefixKey, candidate);
    }
  }

  return [...byPrefix.values()]
    .sort(compareCandidatePriority)
    .slice(0, MAX_TREE_ARTICLES)
    .sort((left, right) => right.publishedMs - left.publishedMs);
}

export async function fetchTreeNewsFeed(fetchImpl = fetch) {
  const now = Date.now();
  if (
    treeNewsCache.items.length > 0
    && now - treeNewsCache.fetchedAt < TREE_NEWS_CACHE_TTL_MS
  ) {
    return treeNewsCache.items;
  }

  const response = await fetchImpl(TREE_NEWS_API_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    throw new Error(`Tree News API HTTP ${response.status}`);
  }
  const payload = await response.json();
  if (!Array.isArray(payload)) {
    throw new Error('Tree News API did not return an array.');
  }

  treeNewsCache.fetchedAt = now;
  treeNewsCache.items = payload;
  return payload;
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

export function buildSocialDataSearchQuery(xHandles, sinceDateIso, sinceTweetId = '') {
  const cleanHandles = [];
  const seen = new Set();
  for (const raw of Array.isArray(xHandles) ? xHandles : []) {
    const cleaned = String(raw || '').trim().replace(/^@+/, '');
    if (!cleaned || !X_HANDLE_RE.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleanHandles.push(cleaned);
    if (cleanHandles.length >= 10) break;
  }
  if (!cleanHandles.length) return '';

  const fromClause = cleanHandles.length === 1
    ? `from:${cleanHandles[0]}`
    : `(${cleanHandles.map((h) => `from:${h}`).join(' OR ')})`;

  const parts = [fromClause, '-filter:retweets', '-filter:replies'];
  const cleanTweetId = String(sinceTweetId || '').trim();
  if (TWEET_ID_RE.test(cleanTweetId)) {
    parts.push(`since_id:${cleanTweetId}`);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(String(sinceDateIso || ''))) {
    parts.push(`since:${sinceDateIso}`);
  }
  return parts.join(' ');
}

export async function fetchSocialDataXPosts({
  xHandles = [],
  sinceDateIso = '',
  sinceTweetId = '',
  apiKey = '',
  fetchImpl = fetch,
} = {}) {
  const query = buildSocialDataSearchQuery(xHandles, sinceDateIso, sinceTweetId);
  if (!query || !apiKey) return { items: [], latestTweetId: '' };

  const url = `${SOCIALDATA_SEARCH_URL}?query=${encodeURIComponent(query)}&type=Latest`;
  const response = await fetchImpl(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    throw new Error(`SocialData HTTP ${response.status}`);
  }

  const payload = await response.json();
  const tweets = Array.isArray(payload?.tweets) ? payload.tweets : [];
  const results = [];
  let latestTweetId = '';

  for (const tweet of tweets) {
    if (!tweet || typeof tweet !== 'object') continue;
    const idStr = String(tweet.id_str || tweet.id || '').trim();
    latestTweetId = pickMaxTweetId(latestTweetId, idStr);

    if (tweet.retweeted_status) continue;

    const rawText = String(tweet.full_text || tweet.text || '').replace(/\s+/g, ' ').trim();
    if (rawText.length < 20) continue;

    const screenName = String(tweet.user?.screen_name || '').trim().replace(/^@+/, '');
    const publishedMs = Date.parse(String(tweet.tweet_created_at || tweet.created_at || ''));
    if (!Number.isFinite(publishedMs) || !idStr) continue;

    if (results.length < 20) {
      const handle = screenName || 'x';
      results.push({
        sourceChannel: 'x',
        sourceLabel: `@${handle}`,
        title: truncateText(`@${handle}: ${rawText}`, 550),
        url: `https://x.com/${handle}/status/${idStr}`,
        publishedMs,
        publishedIso: new Date(publishedMs).toISOString(),
        importance: 7,
        isPrimary: true,
      });
    }
  }

  return { items: results, latestTweetId };
}

export function normalizeFeedCandidateUrl(rawUrl) {
  const safe = normalizeTreeNewsUrl(rawUrl);
  if (!safe) return '';
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const segments = parsed.pathname.split('/').filter(Boolean);

    // Medium user or publication URL -> feed URL
    if (host === 'medium.com' && segments.length >= 1 && segments[0] !== 'feed') {
      return `https://medium.com/feed/${segments[0]}`;
    }
    // Substack URL -> /feed
    if (host.endsWith('.substack.com') && !parsed.pathname.toLowerCase().endsWith('/feed')) {
      return `https://${parsed.hostname}/feed`;
    }
    // GitHub org/repo -> releases.atom
    if (host === 'github.com' && segments.length >= 2 && !parsed.pathname.endsWith('.atom')) {
      return `https://github.com/${segments[0]}/${segments[1]}/releases.atom`;
    }
    return safe;
  } catch {
    return safe;
  }
}

export function parseRssOrAtomXml(xmlText, { defaultSourceLabel = 'Blog', defaultChannel = 'blog' } = {}) {
  const raw = String(xmlText || '');
  if (!raw) return [];

  const isAtom = /<feed[\s>]/i.test(raw) && !/<rss[\s>]/i.test(raw);
  const feedTitleRaw = extractXmlTag(raw.split(/<(?:item|entry)[\s>]/i)[0] || '', ['title']);
  const feedTitle = stripTagsAndEntities(feedTitleRaw) || defaultSourceLabel;
  const blockRe = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;

  const items = [];
  let match;
  while ((match = blockRe.exec(raw)) !== null) {
    const block = match[1];
    const title = stripTagsAndEntities(extractXmlTag(block, ['title']));
    const link = normalizeTreeNewsUrl(isAtom ? extractAtomLink(block) : extractXmlTag(block, ['link', 'guid']));
    const dateRaw = stripTagsAndEntities(
      extractXmlTag(block, isAtom ? ['published', 'updated'] : ['pubDate', 'dc:date', 'published', 'updated']),
    );
    const publishedMs = Date.parse(dateRaw);
    if (!title || !Number.isFinite(publishedMs)) continue;

    const summary = stripTagsAndEntities(extractXmlTag(block, ['description', 'summary', 'content:encoded', 'content']));
    const sourceTagRaw = stripTagsAndEntities(extractXmlTag(block, ['source']));
    const combinedText = summary && !summary.toLowerCase().startsWith(title.toLowerCase().slice(0, 24))
      ? `${title} — ${summary}`
      : title;

    items.push({
      sourceChannel: defaultChannel,
      sourceLabel: sourceTagRaw || feedTitle || defaultSourceLabel,
      title: truncateText(combinedText, 550),
      url: link,
      publishedMs,
      publishedIso: new Date(publishedMs).toISOString(),
      importance: defaultChannel === 'blog' || defaultChannel === 'github' ? 8 : 5,
      isPrimary: defaultChannel === 'blog' || defaultChannel === 'github',
    });
  }

  return items;
}

function discoverRssLinkInHtml(htmlText, baseUrl) {
  const linkRe = /<link\b[^>]*>/gi;
  let match;
  while ((match = linkRe.exec(String(htmlText || ''))) !== null) {
    const tag = match[0];
    if (!/rel=["'][^"']*alternate[^"']*["']/i.test(tag)) continue;
    if (!/type=["'][^"']*(?:rss|atom)\+xml[^"']*["']/i.test(tag)) continue;
    const hrefMatch = /href=["']([^"']+)["']/i.exec(tag);
    if (!hrefMatch) continue;
    try {
      return new URL(decodeHtmlEntities(hrefMatch[1]), baseUrl).toString();
    } catch {
      // ignore invalid href
    }
  }
  return '';
}

function hostLabelFromUrl(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return 'Blog';
  }
}

export async function fetchBlogAndGithubItems({
  blogUrls = [],
  githubUrl = '',
  sinceMs = 0,
  fetchImpl = fetch,
} = {}) {
  const targets = [];
  const seen = new Set();

  for (const raw of Array.isArray(blogUrls) ? blogUrls : []) {
    const normalized = normalizeFeedCandidateUrl(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    targets.push({
      url: normalized,
      channel: /github\.com\/[^/]+\/[^/]+\/releases\.atom/i.test(normalized) ? 'github' : 'blog',
    });
    if (targets.length >= MAX_BLOG_URLS) break;
  }

  if (githubUrl && targets.length < MAX_BLOG_URLS) {
    const ghFeed = normalizeFeedCandidateUrl(githubUrl);
    if (ghFeed && /\/releases\.atom$/i.test(ghFeed) && !seen.has(ghFeed)) {
      seen.add(ghFeed);
      targets.push({ url: ghFeed, channel: 'github' });
    }
  }

  const warnings = [];
  const items = [];

  const settled = await Promise.allSettled(
    targets.map(async (target) => {
      const label = target.channel === 'github' ? 'GitHub Releases' : hostLabelFromUrl(target.url);
      const res = await fetchImpl(target.url, {
        headers: {
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8',
          'User-Agent': 'CoinWatchTimelineBot/1.0',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) {
        throw new Error(`${label} returned HTTP ${res.status}`);
      }
      const text = await res.text();
      if (/<(?:rss|feed|rdf:RDF)[\s>]/i.test(text)) {
        return parseRssOrAtomXml(text, { defaultSourceLabel: label, defaultChannel: target.channel });
      }

      // HTML fallback: auto-discover RSS/Atom alternate link
      const discovered = discoverRssLinkInHtml(text, target.url);
      if (!discovered) {
        throw new Error(`${label} has no discoverable RSS/Atom feed`);
      }
      const feedRes = await fetchImpl(discovered, {
        headers: {
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
          'User-Agent': 'CoinWatchTimelineBot/1.0',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (!feedRes.ok) {
        throw new Error(`${label} RSS feed returned HTTP ${feedRes.status}`);
      }
      const feedXml = await feedRes.text();
      return parseRssOrAtomXml(feedXml, { defaultSourceLabel: label, defaultChannel: target.channel });
    }),
  );

  for (let i = 0; i < settled.length; i += 1) {
    const outcome = settled[i];
    if (outcome.status === 'fulfilled') {
      const fresh = outcome.value.filter((item) => item.publishedMs >= sinceMs);
      items.push(...fresh.slice(0, 10));
    } else {
      warnings.push(`Blog/GitHub skipped: ${outcome.reason?.message || targets[i].url}`);
    }
  }

  return { items, warnings };
}

export function mapVerifiedGeminiEvents(geminiItems, candidatesByRawId, validExistingIds = null) {
  if (!Array.isArray(geminiItems) || !(candidatesByRawId instanceof Map)) return [];

  const verified = [];
  const usedRawIds = new Set();
  const usedUrls = new Set();
  const hasExistingSet = validExistingIds instanceof Set;

  for (const item of geminiItems) {
    if (!item || typeof item !== 'object') continue;
    const rawId = Number(item.primary_raw_id);
    if (!Number.isInteger(rawId) || usedRawIds.has(rawId)) continue;

    const source = candidatesByRawId.get(rawId);
    if (!source) continue;

    const title = truncateText(String(item.title || '').trim(), 90);
    if (!title) continue;

    const urlKey = normalizeUrlForDedupe(source.url);
    if (urlKey && usedUrls.has(urlKey)) continue;

    const rawType = String(item.type || 'other').trim().toLowerCase();
    const type = VALID_EVENT_TYPES.has(rawType) ? rawType : 'other';
    const rawSentiment = String(item.sentiment || 'neutral').trim().toLowerCase();
    const sentiment = VALID_SENTIMENTS.has(rawSentiment) ? rawSentiment : 'neutral';

    const rawReplaces = typeof item.replaces_existing_id === 'string'
      ? item.replaces_existing_id.trim()
      : '';
    const replacesExistingId = hasExistingSet && rawReplaces && validExistingIds.has(rawReplaces)
      ? rawReplaces
      : '';

    usedRawIds.add(rawId);
    if (urlKey) usedUrls.add(urlKey);

    verified.push({
      date: source.publishedIso,
      dateOnly: false,
      title,
      content: truncateText(String(item.content || '').trim(), 320),
      url: source.url || '',
      type,
      sentiment,
      sourceChannel: source.sourceChannel || 'tree_news',
      sourceLabel: source.sourceLabel || '',
      source: 'ai_sync',
      replacesExistingId,
    });
  }

  return verified.sort((left, right) => Date.parse(right.date) - Date.parse(left.date));
}

export async function callGeminiWithFallback({
  models,
  prompt,
  apiKey,
  fetchImpl = fetch,
  primaryTimeoutMs = PRIMARY_GEMINI_TIMEOUT_MS,
  fallbackTimeoutMs = FALLBACK_GEMINI_TIMEOUT_MS,
}) {
  let lastError = null;
  for (let i = 0; i < models.length; i += 1) {
    const model = models[i];
    const isLast = i === models.length - 1;
    const timeoutMs = isLast ? fallbackTimeoutMs : primaryTimeoutMs;
    const geminiUrl = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const upstream = await fetchImpl(geminiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.15,
            responseMimeType: 'application/json',
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (upstream.ok) {
        const payload = await upstream.json();
        return { payload, modelUsed: model };
      }

      let detail = '';
      try {
        const errJson = await upstream.json();
        detail = errJson?.error?.message ? String(errJson.error.message).slice(0, 200) : '';
      } catch {
        // ignore
      }
      const err = new Error(
        detail ? `Gemini API HTTP ${upstream.status}: ${detail}` : `Gemini API returned HTTP ${upstream.status}`,
      );
      err.status = upstream.status;
      lastError = err;

      if (!isLast && (upstream.status === 429 || (upstream.status >= 500 && upstream.status <= 504))) {
        continue;
      }
      throw err;
    } catch (err) {
      lastError = err;
      const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      const isNetworkErr = err?.name === 'TypeError';
      if (!isLast && (isTimeout || isNetworkErr)) {
        continue;
      }
      if (isTimeout) {
        const timeoutErr = new Error('Gemini API timed out. Please try again.');
        timeoutErr.status = 504;
        throw timeoutErr;
      }
      throw err;
    }
  }
  throw lastError || new Error('Unable to reach Gemini API.');
}

async function callSupabaseRpc(rpcName, params, accessToken, supabaseUrl, supabaseAnonKey, fetchImpl = fetch) {
  const cleanUrl = String(supabaseUrl || '').replace(/\/+$/, '');
  const response = await fetchImpl(`${cleanUrl}/rest/v1/rpc/${rpcName}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(params || {}),
  });

  if (response.ok) {
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    return { ok: true, status: response.status, data, errorText: '', missingFunction: false };
  }

  let errorText = '';
  let errorCode = '';
  try {
    const errJson = await response.json();
    errorCode = String(errJson?.code || '');
    errorText = String(errJson?.message || errJson?.error || '').trim();
  } catch {
    try {
      errorText = await response.text();
    } catch {
      errorText = '';
    }
  }

  const missingFunction = errorCode === '42883'
    || errorCode === 'PGRST202'
    || new RegExp(`could not find the function.*${rpcName}|function .*${rpcName}.* does not exist`, 'i').test(errorText);

  return {
    ok: false,
    status: response.status,
    data: null,
    errorText,
    missingFunction,
  };
}

async function verifyOwnerToken(accessToken, supabaseUrl, supabaseAnonKey, fetchImpl = fetch) {
  if (!accessToken || !supabaseUrl || !supabaseAnonKey) return false;
  const rpc = await callSupabaseRpc('is_watchlist_owner', {}, accessToken, supabaseUrl, supabaseAnonKey, fetchImpl);
  return rpc.ok && rpc.data === true;
}

export async function verifyAiAccess({
  action,
  symbol,
  accessToken,
  supabaseUrl,
  supabaseAnonKey,
  fetchImpl = fetch,
}) {
  if (!accessToken || !supabaseUrl || !supabaseAnonKey) {
    return {
      allowed: false,
      status: 401,
      code: 'UNAUTHENTICATED',
      error: 'Sign in is required to use AI features.',
    };
  }

  const rpc = await callSupabaseRpc(
    'check_ai_quota',
    { p_action: action, p_symbol: symbol },
    accessToken,
    supabaseUrl,
    supabaseAnonKey,
    fetchImpl,
  );

  if (rpc.missingFunction) {
    const isOwner = await verifyOwnerToken(accessToken, supabaseUrl, supabaseAnonKey, fetchImpl);
    if (!isOwner) {
      return {
        allowed: false,
        status: 403,
        code: 'FORBIDDEN',
        error: 'Only the owner account can use AI features until the user roles migration is applied.',
      };
    }
    return { allowed: true, role: 'owner', legacyFallback: true };
  }

  if (!rpc.ok) {
    if (rpc.status === 401) {
      return {
        allowed: false,
        status: 401,
        code: 'UNAUTHENTICATED',
        error: 'Your session expired. Please sign in again.',
      };
    }
    return {
      allowed: false,
      status: 502,
      code: 'RPC_ERROR',
      error: rpc.errorText || 'Unable to verify account permissions with Supabase.',
    };
  }

  const result = rpc.data && typeof rpc.data === 'object' ? rpc.data : null;
  if (!result) {
    return {
      allowed: false,
      status: 502,
      code: 'INVALID_RPC_RESPONSE',
      error: 'Unexpected permission response from Supabase.',
    };
  }

  if (result.allowed === true) {
    return {
      allowed: true,
      role: String(result.role || 'member'),
      legacyFallback: false,
    };
  }

  const code = String(result.code || 'FORBIDDEN');
  let status = 403;
  if (code === 'UNAUTHENTICATED') status = 401;
  else if (code === 'COIN_COOLDOWN' || code === 'DAILY_LIMIT' || code === 'SUMMARY_DAILY_LIMIT') status = 429;
  else if (code === 'INVALID_ACTION') status = 400;

  return {
    allowed: false,
    status,
    code,
    error: String(result.message || 'You do not have permission to run this AI action.'),
  };
}

export function parseGeminiSummaryResponse(rawText) {
  const trimmed = String(rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  if (!candidate) return null;

  let parsed = null;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start === -1 || end <= start) return null;
    try {
      parsed = JSON.parse(candidate.slice(start, end + 1));
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const rawOutlook = String(parsed.outlook || 'neutral').trim().toLowerCase();
  const outlook = VALID_OUTLOOKS.has(rawOutlook) ? rawOutlook : 'neutral';
  const headline = truncateText(String(parsed.headline || '').trim(), 200);
  const positioning = truncateText(String(parsed.positioning || '').trim(), 240);

  const sanitizeList = (list, maxItems = 3, maxLen = 480) => (Array.isArray(list)
    ? list
      .map((item) => truncateText(String(item || '').trim(), maxLen))
      .filter(Boolean)
      .slice(0, maxItems)
    : []);

  const rawSections = parsed.sections && typeof parsed.sections === 'object' ? parsed.sections : {};
  const sections = {
    catalysts: sanitizeList(rawSections.catalysts, 3, 480),
    orderFlow: sanitizeList(rawSections.orderFlow, 2, 260),
    wyckoff: sanitizeList(rawSections.wyckoff, 2, 240),
  };
  const hasSectionItems = sections.catalysts.length > 0
    || sections.orderFlow.length > 0
    || sections.wyckoff.length > 0;

  const bullets = Array.isArray(parsed.bullets)
    ? parsed.bullets
      .map((item) => truncateText(String(item || '').trim(), 320))
      .filter(Boolean)
      .slice(0, 4)
    : [];
  const riskNote = truncateText(String(parsed.risk_note || parsed.riskNote || '').trim(), 320);

  if (!headline && !hasSectionItems && !bullets.length) return null;
  return { outlook, headline, positioning, sections, bullets, riskNote };
}

function fmtOptNum(val, suffix = '', digits = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 'N/A';
  return `${n.toFixed(digits)}${suffix}`;
}

function fmtOptCompactUsd(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 'N/A';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function fmtOptPrice(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 'N/A';
  if (n >= 1000) return `$${n.toFixed(2)}`;
  if (n >= 1) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(6)}`;
}

function fmtOptSignedUsd(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 'N/A';
  const sign = n < 0 ? '-' : (n > 0 ? '+' : '');
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function buildGeminiSummaryPrompt({
  name,
  symbol,
  description = '',
  events = [],
  timelineEmptyNote = '',
  tokenomics = null,
  wyckoff = null,
  chart = null,
  orderFlow = null,
}) {
  const todayIso = new Date().toISOString().slice(0, 10);

  const eventLines = events.length
    ? events.map((ev, idx) => (
      `[${idx + 1}] ${ev.date || 'recent'} | ${ev.type || 'other'} | ${ev.sentiment || 'neutral'} | ${ev.sourceLabel || 'source'}: ${ev.title}${ev.content ? ` — ${ev.content}` : ''}`
    )).join('\n')
    : (timelineEmptyNote || 'No notable timeline events recorded in the last 30 days.');

  const tokBlock = tokenomics && typeof tokenomics === 'object'
    ? [
      `- Price: ${fmtOptPrice(tokenomics.price)}`,
      `- 24h Change: ${fmtOptNum(tokenomics.change24h, '%')} | 7d Change: ${fmtOptNum(tokenomics.change7d, '%')}`,
      `- Market Cap: ${fmtOptCompactUsd(tokenomics.marketCap)}${tokenomics.rank ? ` (Rank #${tokenomics.rank})` : ''}`,
      `- 24h Volume: ${fmtOptCompactUsd(tokenomics.volume24h)} | Vol/MCap: ${fmtOptNum(tokenomics.volMcapRatio, '', 3)}`,
    ].join('\n')
    : 'N/A';

  const wyckBlock = wyckoff && typeof wyckoff === 'object'
    ? [
      `- Above Kijun 1D: ${wyckoff.aboveKijun === true ? 'YES' : wyckoff.aboveKijun === false ? 'NO' : 'N/A'}`,
      `- Crossed Kijun Today (KJ Today): ${wyckoff.crossedToday === true ? 'YES' : 'NO'}`,
      `- Strict Ignition Candle (KJ Ignition): ${wyckoff.isIgnition === true ? 'YES' : 'NO'}`,
      `- Kijun 26D: ${fmtOptPrice(wyckoff.kijunValue)} | Last 1D Close: ${fmtOptPrice(wyckoff.candleClose)} | Distance to Kijun: ${fmtOptNum(wyckoff.distKijunPct, '%')}`,
      `- RS vs BTC (14D): ${fmtOptNum(wyckoff.rsBtc14d, '%')}`,
      `- ATR Ratio (14/60 — compression < 1.0): ${fmtOptNum(wyckoff.atrRatio14_60, '', 2)}`,
      `- 30D Range Width: ${fmtOptNum(wyckoff.range30dPct, '%', 1)}`,
      `- 60D Range Position (0%=low, 100%=high): ${fmtOptNum(wyckoff.pos60dPct, '%', 1)}`,
      `- CMF 14D (money flow > 0 accumulation): ${fmtOptNum(wyckoff.cmf14, '', 2)}`,
      `- 1D Volume Change (24h%): ${fmtOptNum(wyckoff.volumeChange24h, '%', 1)}`,
    ].join('\n')
    : 'N/A';

  const chartBlock = chart && typeof chart === 'object'
    ? [
      `- Active Timeframe: ${chart.timeframe || '1d'} (${chart.candleCount || 0} candles loaded)`,
      `- Window Change: ${fmtOptNum(chart.windowChangePct, '%')} | High: ${fmtOptPrice(chart.windowHigh)} | Low: ${fmtOptPrice(chart.windowLow)} | Dist from Window High: ${fmtOptNum(chart.distFromHighPct, '%')}`,
      ...(chart.lastCandlesSummary ? [`- Last Closed Candles: ${chart.lastCandlesSummary}`] : []),
    ].join('\n')
    : 'N/A';

  const orderFlowBlock = orderFlow && typeof orderFlow === 'object'
    ? [
      `- Recent ${orderFlow.windowBars || ''} bars (${orderFlow.timeframe || '4h'}) Spot Delta: ${fmtOptSignedUsd(orderFlow.spotDeltaRecentUsd)} | Perp Delta: ${fmtOptSignedUsd(orderFlow.perpDeltaRecentUsd)}`,
      ...(orderFlow.cvdSignal ? [`- Spot vs Perp Signal: ${orderFlow.cvdSignal}`] : []),
      `- Open Interest: ${fmtOptCompactUsd(orderFlow.oiLatestUsd)} | 7D OI Change: ${fmtOptNum(orderFlow.oiChange7dPct, '%')}`,
      `- Funding Rate Latest: ${fmtOptNum(orderFlow.fundingLatestPct, '%', 4)} | Avg: ${fmtOptNum(orderFlow.fundingAvgPct, '%', 4)}`,
      `- Bid/Ask Ratio (±5%): ${Number.isFinite(orderFlow.bidRatio5Pct) ? `${orderFlow.bidRatio5Pct.toFixed(1)}% Bid / ${(100 - orderFlow.bidRatio5Pct).toFixed(1)}% Ask` : 'N/A'}`,
      ...(orderFlow.topBidWall ? [`- Largest Bid Wall: ${fmtOptCompactUsd(orderFlow.topBidWall.usd)} @ ${fmtOptPrice(orderFlow.topBidWall.price)}`] : []),
      ...(orderFlow.topAskWall ? [`- Largest Ask Wall: ${fmtOptCompactUsd(orderFlow.topAskWall.usd)} @ ${fmtOptPrice(orderFlow.topAskWall.price)}`] : []),
      ...(orderFlow.nearestShortLiqPrice ? [`- Est. Short Liq Cluster (model): ~${fmtOptPrice(orderFlow.nearestShortLiqPrice)}`] : []),
      ...(orderFlow.nearestLongLiqPrice ? [`- Est. Long Liq Cluster (model): ~${fmtOptPrice(orderFlow.nearestLongLiqPrice)}`] : []),
    ].join('\n')
    : 'N/A';

  return `Bạn là chuyên viên phân tích thị trường crypto chuyên sâu (theo phương pháp Wyckoff + đánh giá cơ bản & catalyst). Hãy viết bản tóm tắt phân tích ngắn gọn, thực tế, sắc nét bằng TIẾNG VIỆT cho ${name} (${symbol}) tính đến ${todayIso}.

PROJECT OVERVIEW:
${description || 'N/A'}

MARKET SNAPSHOT:
${tokBlock}

WYCKOFF & MOMENTUM (1D SNAPSHOT):
${wyckBlock}

ORDER FLOW & DERIVATIVES:
${orderFlowBlock}

CHART CONTEXT:
${chartBlock}

CATALYSTS & TIMELINE (30D):
${eventLines}

Chỉ trả về MỘT JSON object hợp lệ theo đúng cấu trúc sau (không kèm markdown giải thích ngoài JSON):
{
  "outlook": "bullish",
  "headline": "1 câu kết luận TL;DR ngắn gọn bằng tiếng Việt (tối đa 160 ký tự).",
  "positioning": "1 câu ngắn tiếng Việt đời thường định vị dự án thuộc mảng nào và làm sản phẩm gì (dựa trên PROJECT OVERVIEW; để '' nếu không có mô tả).",
  "sections": {
    "catalysts": [
      "1-3 gạch đầu dòng phân tích sâu theo tư duy Sự kiện -> Ý nghĩa (What -> So What?), tối đa 2-3 câu mỗi ý."
    ],
    "orderFlow": [
      "1-2 ý SIÊU GỌN (1 câu ngắn ~15-25 từ mỗi ý) về dòng tiền Spot vs Perp (CVD), OI, Funding và tường thanh khoản Bid/Ask. Trả [] nếu ORDER FLOW & DERIVATIVES là N/A."
    ],
    "wyckoff": [
      "1-2 ý SIÊU GỌN (1 câu ngắn ~15-25 từ mỗi ý), chỉ nêu kết luận chính về cấu trúc giá/Kijun, RS vs BTC, nén ATR và dòng tiền CMF."
    ]
  },
  "risk_note": "1-2 câu ngắn bằng tiếng Việt nêu rõ rủi ro chính cần dè chừng (nếu có)."
}

Quy tắc BẮT BUỘC:
- Viết toàn bộ nội dung bằng TIẾNG VIỆT tự nhiên, súc tích như chuyên viên phân tích cho trader (giữ nguyên các thuật ngữ chuẩn như Kijun, RS 14D, ATR, CMF, CVD, Spot/Perp, OI, Funding, Bid/Ask, LPS, SOS).
- Với mục "sections.catalysts" — KHÔNG CHỈ LẶP LẠI TIÊU ĐỀ TIN, hãy giải thích rõ "Tin này thì sao? (So What?)":
  1. Vai trò / bối cảnh: tin này chứng minh điều gì (traction sử dụng thực tế, xây nền sản phẩm/kỹ thuật, hay tác động cung/cầu trực tiếp)?
  2. Độ mạnh của catalyst: phân biệt rõ giữa tin tác động giá trực tiếp (listing/delist sàn lớn, buyback/burn, hack/exploit) với tin xây narrative/sản phẩm dài hạn.
  3. Tác động về token (Value Accrual): nếu dữ liệu KHÔNG nêu rõ cơ chế chia doanh thu/buyback/burn cho token thì PHẢI nói thẳng là "chưa rõ mức độ tích lũy giá trị trực tiếp về token" — tuyệt đối không tự bịa.
- Với "sections.orderFlow": 1-2 ý ngắn gọn (~15-25 từ/ý) nói thẳng lực Spot vs Perp, OI, Funding hoặc tường Bid/Ask (nếu có vùng Est. Liq chỉ nói là vùng ước lượng); nếu không có dữ liệu thì trả [].
- Với "sections.wyckoff": 1-2 ý hoàn toàn khác nhau, cô đọng (~15-25 từ mỗi ý), không lặp lại cùng một nhận định.
- KHÔNG thêm đoạn kết bài hay lời khuyên mua/bán tổng hợp ở cuối.
- "outlook": chọn 1 trong "bullish", "bearish", "mixed", hoặc "neutral".
- CHỈ dùng đúng các con số được cung cấp ở trên. TUYỆT ĐỐI KHÔNG tự bịa giá, target, sự kiện hay cơ chế tokenomics ngoài dữ liệu đã đưa.
- Nếu mục nào hoàn toàn không có dữ liệu (ví dụ toàn N/A), trả mảng [] cho mục đó. Nếu không có sự kiện timeline, ghi 1 ý thực tế ngắn gọn về việc chưa ghi nhận catalyst nổi bật trong 30 ngày qua.
- "risk_note": chỉ ra rủi ro thật (giá chạy quá xa Kijun dễ điều chỉnh, CMF âm phân phối, thanh khoản mỏng, tin xấu bảo mật/delist, hoặc thiếu catalyst). Nếu không có rủi ro đáng kể thì để "".`;
}

function buildGeminiTimelinePrompt({
  name,
  symbol,
  websiteUrl = '',
  xHandles = [],
  description = '',
  candidates = [],
  existingEvents = [],
}) {
  const todayIso = new Date().toISOString().slice(0, 10);

  const identityLines = [
    `- Name: ${name}`,
    `- Ticker: ${symbol}`,
    ...(xHandles.length ? [`- Official X: ${xHandles.map((h) => `@${String(h).replace(/^@+/, '')}`).join(', ')}`] : []),
    ...(websiteUrl ? [`- Website: ${websiteUrl}`] : []),
    ...(description ? [`- Description: ${description}`] : []),
  ];

  const listText = candidates
    .map((item) => {
      const matchHint = item.matchType ? ` | match:${item.matchType}` : '';
      return `[${item.rawId}] channel:${item.sourceChannel} | source:${item.sourceLabel}${matchHint} | date:${item.publishedIso} | ${item.title}`;
    })
    .join('\n');

  const existingBlock = existingEvents.length
    ? `\nEXISTING TIMELINE EVENTS (already saved in the last 30 days):\n${existingEvents
      .map((ev) => `- id:"${ev.id}" | channel:${ev.sourceChannel} | date:${ev.date} | ${ev.title}`)
      .join('\n')}\n`
    : '';

  return `You are a crypto research analyst curating a high-signal, zero-duplicate English project timeline for ${name} (${symbol}) as of ${todayIso}.

PROJECT IDENTITY:
${identityLines.join('\n')}
${existingBlock}
NEW CANDIDATE ITEMS (from official blog/GitHub releases, official/founder X posts, and Tree News):
${listText}

Select UP TO 10 meaningful, distinct NEW events from the numbered candidate list above ONLY.
Quality strictly beats quantity: if only 2-4 real developments exist, return only those. Return [] if every item is noise, unrelated, or already saved.

CATEGORIES ("type" — pick the single best fit):
- "product": mainnet/testnet launch, protocol upgrade, new feature, app/SDK release, GitHub release
- "partnership": strategic partnership, ecosystem integration, acquisition, institutional adoption
- "tokenomics": token unlock, burn, buyback, staking change, emission, fee switch, airdrop
- "exchange": CEX/DEX listing, delisting, perpetual launch, deposit/withdrawal notice
- "funding": fundraising round, grant, treasury move, governance vote, ETF, legal/regulatory update
- "security": hack, exploit, outage, bug disclosure, security patch, recovery plan
- "ecosystem": notable founder announcement, hackathon, community milestone, narrative catalyst
- "other": meaningful event that does not fit above

HOMONYM & ENTITY CHECK (CRITICAL):
- Many crypto names are common English words (e.g., "lighter", "home", "move", "sign", "open", "safe", "mask", "tree").
- Pay extra attention when match:text-only appears.
- EXCLUDE any article where the word is used in its ordinary English sense (e.g., "lighter regulatory standards", "move higher", "open interest") or refers to a different company/project unrelated to the PROJECT IDENTITY above.
- Keep EVERY genuine development about this specific crypto project.

SINGLE-STORY DEDUPLICATION & HARD SOURCE PRIORITY (CRITICAL):
- Hard source priority (highest to lowest): blog / github > x > tree_news.
- Every real-world story must appear AT MOST ONCE in the output.
- If multiple candidates report the SAME event within ~48 hours — even from different outlets, at slightly different hours, or with slightly updated figures (e.g., two reports about the same buyback or the same integration) — merge them mentally and emit ONLY ONE entry using the highest-priority source's primary_raw_id.
- When EXISTING TIMELINE EVENTS are listed above:
  * If a candidate describes the SAME story as an existing event and the existing event has equal or higher source priority -> OMIT it completely.
  * If a candidate describes the SAME story as an existing event AND the new candidate has a STRICTLY HIGHER source priority (e.g., replacing tree_news with official x, blog, or github) -> return the new entry and set "replaces_existing_id" to that existing event's exact "id".
  * Otherwise set "replaces_existing_id": null.

STRICTLY EXCLUDE:
- Casual posts ("GM", memes, giveaways, engagement bait, vague hype)
- Pure price action (pumps/dumps %, volume spikes, liquidations, ATH recaps without a real underlying catalyst)
- Price predictions, forecasts, or chart/technical analysis

Return ONLY a valid JSON object matching this exact schema (no markdown commentary):
{
  "events": [
    {
      "primary_raw_id": 1,
      "replaces_existing_id": null,
      "title": "Concise factual headline under 68 chars",
      "content": "1-2 concise factual sentences in English summarizing what happened and why it matters.",
      "type": "product",
      "sentiment": "bullish"
    }
  ],
  "empty_note": ""
}

Rules:
- "primary_raw_id" MUST be an exact integer ID from the numbered candidate list above.
- "replaces_existing_id" MUST be null or an exact string ID copied verbatim from EXISTING TIMELINE EVENTS.
- If "events" is empty ([]), write a blunt, factual 1-sentence English "empty_note" summarizing what you saw across the scanned posts (e.g., "Recent posts from @SuperVerse are mostly promotional / community hype with no major product, tokenomics, or exchange catalysts."). If "events" is non-empty, set "empty_note" to "".
- Write all titles, summaries, and empty_note in clear, objective English.
- Do NOT invent URLs, dates, or numbers not present in the source text.
- "sentiment" must be one of "bullish", "bearish", or "neutral".
- Sort "events" newest first.`;
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

/**
 * Owner-only serverless endpoint that aggregates X (SocialData), Blog/GitHub RSS,
 * and Tree News, then uses Gemini Free API to deduplicate,
 * classify, and summarize English timeline events with server-verified URLs & timestamps.
 * POST /api/events
 * Headers: Authorization: Bearer <supabase_access_token>
 * Body: { symbol, name, xHandles?, blogUrls?, githubUrl?, websiteUrl?, description?, existingEvents?, sinceIso?, sinceTweetId? }
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey) {
    return res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server.',
      code: 'MISSING_KEY',
    });
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return res.status(503).json({
      error: 'Supabase environment variables are not configured on the server.',
      code: 'MISSING_SUPABASE',
    });
  }

  const authHeader = String(req.headers?.authorization || '');
  const accessToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!accessToken) {
    return res.status(401).json({ error: 'Sign in is required to use AI features.' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }

  const symbol = normalizeSymbol(String(body?.symbol || '').slice(0, 24));
  const name = String(body?.name || symbol).trim().slice(0, 80);
  if (!symbol) {
    return res.status(400).json({ error: 'Missing coin symbol.' });
  }

  const action = body?.action === 'summarize' ? 'summarize' : 'sync';
  let access;
  try {
    access = await verifyAiAccess({
      action,
      symbol,
      accessToken,
      supabaseUrl,
      supabaseAnonKey,
    });
  } catch (err) {
    console.error('AI access verification failed:', err);
    return res.status(502).json({ error: 'Unable to verify account session with Supabase.' });
  }
  if (!access.allowed) {
    return res.status(access.status || 403).json({
      error: access.error,
      code: access.code,
    });
  }

  const preferredModel = String(process.env.GEMINI_TIMELINE_MODEL || '').trim();
  const modelChain = [...new Set([
    preferredModel || PRIMARY_GEMINI_MODEL,
    FALLBACK_GEMINI_MODEL,
  ].filter(Boolean))];

  // Vietnamese full-brief summary (persisted to public.coin_ai_summaries for everyone to read)
  if (action === 'summarize') {
    const rawList = Array.isArray(body?.events) ? body.events.slice(0, 25) : [];
    const cleanEvents = rawList
      .filter((ev) => ev && typeof ev.title === 'string' && ev.title.trim())
      .map((ev) => ({
        date: String(ev.date || '').trim().slice(0, 32),
        type: String(ev.type || 'other').trim().slice(0, 24),
        sentiment: String(ev.sentiment || 'neutral').trim().slice(0, 16),
        sourceLabel: String(ev.sourceLabel || ev.sourceChannel || '').trim().slice(0, 40),
        title: truncateText(ev.title, 120),
        content: truncateText(String(ev.content || ''), 240),
      }));

    const tokenomics = body?.tokenomics && typeof body.tokenomics === 'object' ? body.tokenomics : null;
    const wyckoff = body?.wyckoff && typeof body.wyckoff === 'object' ? body.wyckoff : null;
    const chart = body?.chart && typeof body.chart === 'object' ? body.chart : null;
    const orderFlow = body?.orderFlow && typeof body.orderFlow === 'object' ? body.orderFlow : null;
    const timelineEmptyNote = typeof body?.timelineEmptyNote === 'string'
      ? body.timelineEmptyNote.trim().slice(0, 240)
      : '';

    if (!cleanEvents.length && !tokenomics && !wyckoff && !chart && !orderFlow) {
      return res.status(400).json({ error: 'Không có đủ dữ liệu để tạo bản phân tích AI.' });
    }

    const description = typeof body?.description === 'string' ? body.description.trim().slice(0, 300) : '';
    const prompt = buildGeminiSummaryPrompt({
      name,
      symbol,
      description,
      events: cleanEvents,
      timelineEmptyNote,
      tokenomics,
      wyckoff,
      chart,
      orderFlow,
    });
    try {
      const { payload, modelUsed } = await callGeminiWithFallback({
        models: modelChain,
        prompt,
        apiKey: geminiKey,
      });
      const parts = payload?.candidates?.[0]?.content?.parts || [];
      const text = parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n').trim();
      const summary = parseGeminiSummaryResponse(text);
      if (!summary) {
        return res.status(502).json({
          error: 'Gemini không trả về JSON phân tích hợp lệ. Vui lòng thử lại.',
        });
      }

      const generatedAt = new Date().toISOString();
      let saved = false;
      if (!access.legacyFallback) {
        const saveRpc = await callSupabaseRpc(
          'save_coin_ai_summary',
          {
            p_symbol: symbol,
            p_summary: summary,
            p_model: modelUsed,
            p_event_count: cleanEvents.length,
            p_generated_at: generatedAt,
          },
          accessToken,
          supabaseUrl,
          supabaseAnonKey,
        );
        if (!saveRpc.ok && !saveRpc.missingFunction) {
          const isQuotaErr = /SUMMARY_DAILY_LIMIT|DAILY_LIMIT|COIN_COOLDOWN/i.test(saveRpc.errorText);
          return res.status(isQuotaErr ? 429 : 502).json({
            error: saveRpc.errorText || 'Không thể lưu bản Summary vào Supabase.',
          });
        }
        saved = saveRpc.ok;
      }

      return res.status(200).json({
        symbol,
        model: modelUsed,
        generatedAt,
        eventCount: cleanEvents.length,
        summary,
        saved,
      });
    } catch (err) {
      console.error('Gemini summary failed:', err);
      const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 502;
      return res.status(status).json({ error: err?.message || 'Unable to generate AI summary.' });
    }
  }

  const xHandles = Array.isArray(body?.xHandles) ? body.xHandles.slice(0, 10) : [];
  const blogUrls = Array.isArray(body?.blogUrls) ? body.blogUrls.slice(0, MAX_BLOG_URLS) : [];
  const githubUrl = typeof body?.githubUrl === 'string' ? body.githubUrl.trim() : '';
  const websiteUrl = typeof body?.websiteUrl === 'string' ? body.websiteUrl.trim().slice(0, 200) : '';
  const description = typeof body?.description === 'string' ? body.description.trim().slice(0, 300) : '';
  const rawExistingEvents = Array.isArray(body?.existingEvents) ? body.existingEvents.slice(0, 30) : [];
  const existingEvents = rawExistingEvents
    .filter((ev) => ev && typeof ev.id === 'string' && ev.id.trim() && typeof ev.title === 'string' && ev.title.trim())
    .map((ev) => ({
      id: ev.id.trim().slice(0, 100),
      date: String(ev.date || '').trim().slice(0, 40),
      title: String(ev.title || '').trim().slice(0, 120),
      sourceChannel: String(ev.sourceChannel || 'tree_news').trim().slice(0, 20),
    }));
  const validExistingIds = new Set(existingEvents.map((ev) => ev.id));
  const rawSinceTweetId = String(body?.sinceTweetId || '').trim();
  const sinceTweetId = TWEET_ID_RE.test(rawSinceTweetId) ? rawSinceTweetId : '';

  const nowMs = Date.now();
  const minAllowedMs = nowMs - MAX_LOOKBACK_DAYS * DAY_MS;
  const parsedSinceMs = body?.sinceIso ? Date.parse(String(body.sinceIso)) : NaN;
  const effectiveSinceMs = Number.isFinite(parsedSinceMs) && parsedSinceMs >= minAllowedMs && parsedSinceMs < nowMs
    ? Math.max(minAllowedMs, parsedSinceMs - DAY_MS) // 1-day buffer for timezone safety
    : nowMs - DEFAULT_LOOKBACK_DAYS * DAY_MS;
  const lookbackDays = Math.max(1, Math.min(MAX_LOOKBACK_DAYS, Math.ceil((nowMs - effectiveSinceMs) / DAY_MS)));
  const sinceDateIso = new Date(effectiveSinceMs).toISOString().slice(0, 10);

  const warnings = [];
  const socialDataKey = process.env.SOCIALDATA_API_KEY || '';

  const xTask = (async () => {
    if (!xHandles.length) return { items: [], latestTweetId: '' };
    if (!socialDataKey) {
      warnings.push('X source skipped: SOCIALDATA_API_KEY is not configured.');
      return { items: [], latestTweetId: '' };
    }
    return fetchSocialDataXPosts({ xHandles, sinceDateIso, sinceTweetId, apiKey: socialDataKey });
  })();

  const blogTask = fetchBlogAndGithubItems({ blogUrls, githubUrl, sinceMs: effectiveSinceMs });
  const treeNewsTask = (async () => {
    const feed = await fetchTreeNewsFeed();
    return filterTreeNewsForCoin(feed, { symbol, name, days: lookbackDays, nowMs });
  })();

  const [xRes, blogRes, treeRes] = await Promise.allSettled([
    xTask,
    blogTask,
    treeNewsTask,
  ]);

  const xItems = xRes.status === 'fulfilled' ? xRes.value.items : [];
  const xLatestTweetId = xRes.status === 'fulfilled' ? xRes.value.latestTweetId : '';
  const latestXTweetId = pickMaxTweetId(sinceTweetId, xLatestTweetId);
  if (xRes.status === 'rejected') {
    warnings.push(`X sync skipped: ${xRes.reason?.message || 'SocialData error'}`);
  }

  let blogItems = [];
  if (blogRes.status === 'fulfilled') {
    blogItems = blogRes.value.items;
    warnings.push(...blogRes.value.warnings);
  } else {
    warnings.push(`Blog/GitHub skipped: ${blogRes.reason?.message || 'fetch error'}`);
  }

  const treeItems = treeRes.status === 'fulfilled' ? treeRes.value : [];
  if (treeRes.status === 'rejected') {
    warnings.push(`Tree News skipped: ${treeRes.reason?.message || 'API error'}`);
  }

  const stats = {
    x: xItems.length,
    blog: blogItems.length,
    treeNews: treeItems.length,
    totalRaw: 0,
  };

  // Priority order before deduping: official blog/github -> official/founder X -> Tree News
  const merged = [...blogItems, ...xItems, ...treeItems];
  const deduped = [];
  const seenUrls = new Set();

  for (const item of merged) {
    if (!item || !Number.isFinite(item.publishedMs) || item.publishedMs < effectiveSinceMs) continue;
    const urlKey = normalizeUrlForDedupe(item.url);
    if (urlKey && seenUrls.has(urlKey)) continue;
    if (urlKey) seenUrls.add(urlKey);
    deduped.push(item);
    if (deduped.length >= MAX_TOTAL_CANDIDATES) break;
  }

  stats.totalRaw = deduped.length;

  if (!deduped.length) {
    const generatedAt = new Date().toISOString();
    const emptyNote = existingEvents.length
      ? ''
      : 'No recent posts or updates found across tracked sources in the last 30 days.';
    let savedOnServer = false;
    if (!access.legacyFallback) {
      const saveRpc = await callSupabaseRpc(
        'save_ai_sync_result',
        {
          p_symbol: symbol,
          p_events: [],
          p_replace_ids: [],
          p_synced_at: generatedAt,
          p_latest_x_tweet_id: latestXTweetId,
          p_empty_note: emptyNote,
          p_model: modelChain[0],
          p_prune_days: 30,
        },
        accessToken,
        supabaseUrl,
        supabaseAnonKey,
      );
      if (!saveRpc.ok && !saveRpc.missingFunction) {
        const isQuotaErr = /DAILY_LIMIT|COIN_COOLDOWN/i.test(saveRpc.errorText);
        return res.status(isQuotaErr ? 429 : 502).json({
          error: saveRpc.errorText || 'Unable to save timeline update to Supabase.',
        });
      }
      savedOnServer = saveRpc.ok;
    }

    return res.status(200).json({
      symbol,
      model: modelChain[0],
      stats,
      warnings,
      lookbackDays,
      latestXTweetId,
      replacesExistingIds: [],
      emptyNote,
      generatedAt,
      rawEvents: [],
      savedOnServer,
    });
  }

  const candidates = deduped.map((item, idx) => ({ ...item, rawId: idx + 1 }));
  const candidatesByRawId = new Map(candidates.map((item) => [item.rawId, item]));
  const prompt = buildGeminiTimelinePrompt({
    name,
    symbol,
    websiteUrl,
    xHandles,
    description,
    candidates,
    existingEvents,
  });

  try {
    const { payload, modelUsed } = await callGeminiWithFallback({
      models: modelChain,
      prompt,
      apiKey: geminiKey,
    });

    const parts = payload?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n').trim();
    const parsedResponse = parseGeminiTimelineResponse(text);
    if (!parsedResponse) {
      return res.status(502).json({
        error: 'Gemini did not return a valid JSON timeline response. Please try again.',
      });
    }

    const rawEvents = mapVerifiedGeminiEvents(
      parsedResponse.items,
      candidatesByRawId,
      validExistingIds,
    );
    const replacesExistingIds = [...new Set(
      rawEvents.map((ev) => ev.replacesExistingId).filter(Boolean),
    )];
    const emptyNote = rawEvents.length === 0 && existingEvents.length === 0
      ? (parsedResponse.emptyNote
        || 'Checked tracked sources — no notable product, tokenomics, or exchange updates found (mostly promotional or low-signal posts).')
      : '';
    const generatedAt = new Date().toISOString();

    let savedOnServer = false;
    if (!access.legacyFallback) {
      const dbEvents = rawEvents.map((ev) => ({
        id: randomUUID(),
        timestamp: Date.parse(ev.date) || Date.now(),
        date_only: false,
        title: ev.title,
        content: ev.content || '',
        url: ev.url || '',
        type: ev.type || 'other',
        sentiment: ev.sentiment || 'neutral',
        source_channel: ev.sourceChannel || 'tree_news',
        source_label: ev.sourceLabel || '',
      }));

      const saveRpc = await callSupabaseRpc(
        'save_ai_sync_result',
        {
          p_symbol: symbol,
          p_events: dbEvents,
          p_replace_ids: replacesExistingIds,
          p_synced_at: generatedAt,
          p_latest_x_tweet_id: latestXTweetId,
          p_empty_note: emptyNote,
          p_model: modelUsed,
          p_prune_days: 30,
        },
        accessToken,
        supabaseUrl,
        supabaseAnonKey,
      );
      if (!saveRpc.ok && !saveRpc.missingFunction) {
        const isQuotaErr = /DAILY_LIMIT|COIN_COOLDOWN/i.test(saveRpc.errorText);
        return res.status(isQuotaErr ? 429 : 502).json({
          error: saveRpc.errorText || 'Unable to save timeline update to Supabase.',
        });
      }
      savedOnServer = saveRpc.ok;
    }

    return res.status(200).json({
      symbol,
      model: modelUsed,
      stats,
      warnings,
      lookbackDays,
      latestXTweetId,
      replacesExistingIds,
      emptyNote,
      generatedAt,
      rawEvents,
      savedOnServer,
    });
  } catch (err) {
    console.error('Gemini timeline sync failed:', err);
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 502;
    return res.status(status).json({
      error: err?.message || 'Unable to reach Gemini API.',
    });
  }
}
