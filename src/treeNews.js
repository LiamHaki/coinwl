export const TREE_NEWS_API_URL = 'https://news.treeofalpha.com/api/news?limit=2000';
export const TREE_NEWS_CACHE_TTL_MS = 2 * 60 * 1000;
export const MAX_TIMELINE_EVENTS = 20;

const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_DAYS = 30;

const NOISE_TITLE_RE = /\b(price prediction|price forecast|technical analysis|chart analysis|top(s)? (crypto )?(gainers?|losers?)|short liquidations?|long liquidations?|liquidation wave|why .* is (up|down) today|best crypto to buy|top \d+ (coins|cryptos|altcoins)|should you buy|is it time to buy)\b/i;
const LISTING_RE = /\b(listing|listed|delist|trading support|perpetual contract|launchpool|withdrawal|deposit)\b/i;
const PROTOCOL_RE = /\b(upgrade|mainnet|testnet|hard fork|soft fork|proposal|governance|exploit|hack|outage|v[234]\b|protocol|sdk|release)\b/i;
const MACRO_RE = /\b(etf|sec\b|cftc|fed\b|fomc|cpi\b|tariff|regulation|regulatory|lawsuit|senate|congress)\b/i;
const TOKENOMICS_RE = /\b(unlock|burn|buyback|airdrop|tokenomics|fee switch|emission|staking|supply)\b/i;

const EXCHANGE_SOURCES = new Set(['Upbit', 'Bithumb', 'Binance EN', 'Exchanges']);
const MACRO_SOURCES = new Set(['usGov', 'Bloomberg']);

let cachedFeed = [];
let cachedAt = 0;
let inFlightPromise = null;

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function truncateText(text, maxLen) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 3);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}...`;
}

export function normalizeTreeSymbol(rawSymbol) {
  const upper = String(rawSymbol || '').trim().toUpperCase();
  if (/^K[A-Z]{2,}$/.test(upper)) return upper.slice(1);
  if (/^1000[A-Z0-9]+$/.test(upper)) return upper.slice(4);
  return upper;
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

export function splitTreeNewsText(item) {
  if (!item || typeof item !== 'object') return { title: '', content: '' };

  const en = typeof item.en === 'string' ? item.en.trim() : '';
  const rawTitle = typeof item.title === 'string' ? item.title.trim() : '';
  const rawBody = typeof item.body === 'string' ? item.body.trim() : '';

  const primary = en || rawTitle;
  const extraBody = rawBody && (!primary || !primary.includes(rawBody)) ? rawBody : '';

  if (!primary && !extraBody) return { title: '', content: '' };

  // Prefer explicit headline/body newline split (common on Wu Blockchain / Twitter threads)
  const lines = primary
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (lines.length >= 2 && lines[0].length <= 140) {
    const rest = [lines.slice(1).join(' '), extraBody].filter(Boolean).join(' ');
    return {
      title: lines[0],
      content: rest ? truncateText(rest, 260) : '',
    };
  }

  const collapsed = primary.replace(/\s+/g, ' ').trim();
  if (!collapsed) {
    return {
      title: truncateText(extraBody, 125),
      content: extraBody.length > 125 ? truncateText(extraBody, 260) : '',
    };
  }

  if (collapsed.length <= 125) {
    return {
      title: collapsed,
      content: extraBody ? truncateText(extraBody, 260) : '',
    };
  }

  // Split cleanly at a sentence or word boundary near 110 chars
  const windowStr = collapsed.slice(0, 125);
  const sentenceBreak = Math.max(
    windowStr.lastIndexOf('. '),
    windowStr.lastIndexOf('! '),
    windowStr.lastIndexOf('? '),
    windowStr.lastIndexOf('; '),
  );
  let splitIdx = -1;
  if (sentenceBreak >= 50) {
    splitIdx = sentenceBreak + 1;
  } else {
    const spaceBreak = windowStr.lastIndexOf(' ', 112);
    if (spaceBreak >= 40) splitIdx = spaceBreak;
  }

  if (splitIdx === -1) {
    return {
      title: truncateText(collapsed, 125),
      content: truncateText([collapsed, extraBody].filter(Boolean).join(' '), 260),
    };
  }

  const titlePart = collapsed.slice(0, splitIdx).trim();
  const bodyPart = [collapsed.slice(splitIdx).trim(), extraBody].filter(Boolean).join(' ');
  return {
    title: titlePart,
    content: bodyPart ? truncateText(bodyPart, 260) : '',
  };
}

export function classifyTreeNewsType(item, fullText = '') {
  const source = String(item?.source || '').trim();
  const text = String(fullText || `${item?.en || ''} ${item?.title || ''} ${item?.body || ''}`);

  if (EXCHANGE_SOURCES.has(source) || LISTING_RE.test(text)) return 'listing';
  if (source === 'Proposals' || PROTOCOL_RE.test(text)) return 'protocol';
  if (MACRO_SOURCES.has(source) || item?.macro === true || MACRO_RE.test(text)) return 'macro';
  if (TOKENOMICS_RE.test(text)) return 'tokenomics';
  if (source === 'Twitter') return 'social_hype';
  return 'team_news';
}

export function inferTreeNewsSentiment(item) {
  const rawPct = item?.impact?.pct ?? item?.reaction?.pct;
  if (rawPct === null || rawPct === undefined || rawPct === '') return 'neutral';
  const pct = Number(rawPct);
  if (!Number.isFinite(pct)) return 'neutral';
  if (pct >= 1.5) return 'bullish';
  if (pct <= -1.5) return 'bearish';
  return 'neutral';
}

function formatSourceLabel(item) {
  const sourceRaw = String(item?.source || '').trim();
  const sourceName = String(item?.sourceName || '').trim();
  if (sourceName && sourceRaw && sourceName.toLowerCase() !== sourceRaw.toLowerCase()) {
    return sourceName;
  }
  return sourceName || sourceRaw || 'Tree News';
}

function comparePriority(left, right) {
  if (left._isPrimary !== right._isPrimary) return left._isPrimary ? -1 : 1;
  if (left._importance !== right._importance) return right._importance - left._importance;
  return right.timestamp - left.timestamp;
}

export function filterTreeNewsItems(
  items,
  { symbol, name, maxEvents = MAX_TIMELINE_EVENTS, nowMs = Date.now() } = {},
) {
  if (!Array.isArray(items) || !items.length) return [];

  const targetSymbol = normalizeTreeSymbol(symbol);
  if (!targetSymbol) return [];

  const cleanName = String(name || '').trim();
  const minMs = nowMs - LOOKBACK_DAYS * DAY_MS;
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

    const timestamp = Number(item.time);
    if (!Number.isFinite(timestamp) || timestamp < minMs || timestamp > maxMs) continue;

    const { title, content } = splitTreeNewsText(item);
    const fullText = [title, content].filter(Boolean).join(' ').trim();
    if (!title || !fullText) continue;

    const contentWithoutAuthor = fullText.replace(/^[^:]{1,60}\(@[^)]+\):\s*/, '').trim();
    if (contentWithoutAuthor.length < 20) continue;

    if (NOISE_TITLE_RE.test(fullText)) continue;

    const sourceRaw = String(item.source || '').trim();
    const isExchangeSource = sourceRaw === 'Binance EN' || sourceRaw === 'Exchanges';
    const suggestions = Array.isArray(item.suggestions) ? item.suggestions : [];
    const symbols = Array.isArray(item.symbols) ? item.symbols : [];

    let suggestionMatchIdx = -1;
    for (let i = 0; i < suggestions.length; i += 1) {
      const s = suggestions[i];
      const coin = String(s?.coin || '').trim().toUpperCase();
      if (coin !== targetSymbol) continue;

      if (targetSymbol === 'BNB' && isExchangeSource && !explicitBnbRe.test(fullText)) {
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
      (nameRe && nameRe.test(fullText))
      || cashtagRe.test(fullText)
      || (symbolRe && symbolRe.test(fullText)),
    );

    if (suggestionMatchIdx === -1 && !symbolsMatch && !textMatches) continue;

    const lead = fullText.slice(0, 160);
    const isPrimary = suggestionMatchIdx === 0
      || symbolsMatch
      || Boolean((nameRe && nameRe.test(lead)) || cashtagRe.test(lead));

    const prefixKey = fullText.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 50);
    if (!prefixKey) continue;

    const importanceRaw = Number(item.importance);
    const rawId = item._id || `${timestamp}_${prefixKey.slice(0, 12)}`;
    const candidate = {
      id: `tree_${String(rawId)}`,
      timestamp,
      dateOnly: false,
      title,
      content,
      url: normalizeTreeNewsUrl(item.url),
      type: classifyTreeNewsType(item, fullText),
      sentiment: inferTreeNewsSentiment(item),
      source: 'tree_news',
      sourceLabel: formatSourceLabel(item),
      _isPrimary: isPrimary,
      _importance: Number.isFinite(importanceRaw) ? importanceRaw : 0,
    };

    const existing = byPrefix.get(prefixKey);
    if (!existing || comparePriority(candidate, existing) < 0) {
      byPrefix.set(prefixKey, candidate);
    }
  }

  return [...byPrefix.values()]
    .sort(comparePriority)
    .slice(0, maxEvents)
    .sort((left, right) => right.timestamp - left.timestamp)
    .map(({ _isPrimary, _importance, ...event }) => event);
}

export function clearTreeNewsCache() {
  cachedFeed = [];
  cachedAt = 0;
  inFlightPromise = null;
}

export async function fetchTreeNewsFeed({
  forceRefresh = false,
  fetchImplementation = fetch,
} = {}) {
  const now = Date.now();
  if (
    !forceRefresh
    && cachedFeed.length > 0
    && now - cachedAt < TREE_NEWS_CACHE_TTL_MS
  ) {
    return cachedFeed;
  }

  if (!forceRefresh && inFlightPromise) {
    return inFlightPromise;
  }

  const request = (async () => {
    const response = await fetchImplementation(TREE_NEWS_API_URL, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`Tree News API returned HTTP ${response.status}.`);
    }
    const payload = await response.json();
    if (!Array.isArray(payload)) {
      throw new Error('Tree News API did not return a valid list.');
    }
    cachedFeed = payload;
    cachedAt = Date.now();
    return payload;
  })();

  if (!forceRefresh) {
    inFlightPromise = request;
  }

  try {
    return await request;
  } finally {
    if (inFlightPromise === request) {
      inFlightPromise = null;
    }
  }
}

export async function fetchTreeNewsForCoin({
  symbol,
  name,
  forceRefresh = false,
  fetchImplementation = fetch,
} = {}) {
  const feed = await fetchTreeNewsFeed({ forceRefresh, fetchImplementation });
  return filterTreeNewsItems(feed, { symbol, name });
}
