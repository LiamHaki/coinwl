import { supabase } from './lib/supabase';

export const EVENT_TYPES = [
  { id: 'product', label: 'Product' },
  { id: 'partnership', label: 'Partnership' },
  { id: 'tokenomics', label: 'Tokenomics' },
  { id: 'exchange', label: 'Exchange' },
  { id: 'funding', label: 'Funding' },
  { id: 'security', label: 'Security' },
  { id: 'ecosystem', label: 'Ecosystem' },
  { id: 'other', label: 'Other' },
];

export const SOURCE_CHANNEL_LABELS = {
  x: 'X',
  blog: 'Blog',
  github: 'GitHub',
  news: 'News',
  tree_news: 'Tree News',
  manual: 'Manual',
};

export const SENTIMENT_OPTIONS = [
  { id: 'bullish', label: 'Bullish', glyph: '▲' },
  { id: 'bearish', label: 'Bearish', glyph: '▼' },
  { id: 'neutral', label: 'Neutral', glyph: '●' },
];

const EVENTS_STORAGE_PREFIX = 'coinwatch-events-v1:';
const SHOW_EVENTS_STORAGE_KEY = 'coinwatch-show-events-v1';

const TYPE_LABEL_MAP = new Map(EVENT_TYPES.map((item) => [item.id, item.label]));

const TYPE_ALIASES = new Map([
  // New canonical types
  ['product', 'product'],
  ['product_launch', 'product'],
  ['protocol', 'product'],
  ['upgrade', 'product'],
  ['tech', 'product'],
  ['release', 'product'],
  ['mainnet', 'product'],
  ['testnet', 'product'],
  ['partnership', 'partnership'],
  ['integration', 'partnership'],
  ['adoption', 'partnership'],
  ['tokenomics', 'tokenomics'],
  ['unlock', 'tokenomics'],
  ['token_unlock', 'tokenomics'],
  ['burn', 'tokenomics'],
  ['buyback', 'tokenomics'],
  ['staking', 'tokenomics'],
  ['emission', 'tokenomics'],
  ['supply', 'tokenomics'],
  ['exchange', 'exchange'],
  ['listing', 'exchange'],
  ['delisting', 'exchange'],
  ['funding', 'funding'],
  ['governance', 'funding'],
  ['treasury', 'funding'],
  ['treasury_buyback', 'funding'],
  ['macro', 'funding'],
  ['regulation', 'funding'],
  ['legal', 'funding'],
  ['sec', 'funding'],
  ['etf', 'funding'],
  ['security', 'security'],
  ['hack', 'security'],
  ['exploit', 'security'],
  ['hack_exploit', 'security'],
  ['outage', 'security'],
  ['ecosystem', 'ecosystem'],
  ['team', 'ecosystem'],
  ['team_news', 'ecosystem'],
  ['team news', 'ecosystem'],
  ['leadership', 'ecosystem'],
  ['social', 'ecosystem'],
  ['social_hype', 'ecosystem'],
  ['social hype', 'ecosystem'],
  ['viral', 'ecosystem'],
  ['rumor', 'ecosystem'],
  ['sentiment', 'ecosystem'],
  ['airdrop', 'ecosystem'],
  ['other', 'other'],
  ['market', 'other'],
  ['market_wide', 'other'],
]);

const VALID_SOURCE_CHANNELS = new Set(['x', 'blog', 'github', 'news', 'tree_news', 'manual']);

const SENTIMENT_ALIASES = new Map([
  ['bullish', 'bullish'],
  ['positive', 'bullish'],
  ['up', 'bullish'],
  ['good', 'bullish'],
  ['bearish', 'bearish'],
  ['negative', 'bearish'],
  ['down', 'bearish'],
  ['bad', 'bearish'],
  ['neutral', 'neutral'],
  ['mixed', 'neutral'],
  ['info', 'neutral'],
]);

export function normalizeEventSymbol(symbol) {
  const upper = String(symbol || '').trim().toUpperCase();
  if (/^K[A-Z]{2,}$/.test(upper)) return upper.slice(1);
  if (/^1000[A-Z0-9]+$/.test(upper)) return upper.slice(4);
  return upper;
}

export function getEventTypeLabel(typeId) {
  const normalized = normalizeEventType(typeId);
  return TYPE_LABEL_MAP.get(normalized) || 'Other';
}

export function normalizeSourceChannel(rawChannel) {
  const key = String(rawChannel || '').trim().toLowerCase();
  return VALID_SOURCE_CHANNELS.has(key) ? key : 'tree_news';
}

export function getSourceChannelLabel(channelId) {
  return SOURCE_CHANNEL_LABELS[normalizeSourceChannel(channelId)] || 'News';
}

export function getSentimentMeta(sentimentId) {
  return SENTIMENT_OPTIONS.find((item) => item.id === sentimentId) || SENTIMENT_OPTIONS[2];
}

export function normalizeEventType(rawType) {
  const key = String(rawType || '').trim().toLowerCase();
  return TYPE_ALIASES.get(key) || 'other';
}

export function normalizeSentiment(rawSentiment) {
  const key = String(rawSentiment || '').trim().toLowerCase();
  return SENTIMENT_ALIASES.get(key) || 'neutral';
}

export function sanitizeEventUrl(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str) return '';
  try {
    const parsed = new URL(str);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function createEventId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `evt_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function loadShowEventsPref() {
  try {
    const raw = window.localStorage.getItem(SHOW_EVENTS_STORAGE_KEY);
    if (raw === null) return true;
    return raw === '1';
  } catch {
    return true;
  }
}

export function saveShowEventsPref(enabled) {
  try {
    window.localStorage.setItem(SHOW_EVENTS_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function sortEventsDesc(events) {
  return [...events].sort((a, b) => b.timestamp - a.timestamp);
}

export function loadCoinEvents(symbol) {
  const cleanSymbol = normalizeEventSymbol(symbol);
  if (!cleanSymbol) return [];
  try {
    const raw = window.localStorage.getItem(`${EVENTS_STORAGE_PREFIX}${cleanSymbol}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortEventsDesc(
      parsed.filter(
        (item) =>
          item
          && typeof item.id === 'string'
          && Number.isFinite(item.timestamp)
          && typeof item.title === 'string'
          && item.title.trim().length > 0,
      ),
    );
  } catch {
    return [];
  }
}

export function saveCoinEvents(symbol, events) {
  const cleanSymbol = normalizeEventSymbol(symbol);
  if (!cleanSymbol) return;
  try {
    const sorted = sortEventsDesc(events);
    window.localStorage.setItem(`${EVENTS_STORAGE_PREFIX}${cleanSymbol}`, JSON.stringify(sorted));
  } catch {
    // Ignore storage quota errors
  }
}

function getEventDedupeKey(event) {
  const dayBucket = Math.floor(event.timestamp / 86400000);
  const titleKey = String(event.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return `${dayBucket}:${titleKey}`;
}

export function mergeCoinEvents(existing, incoming) {
  const byKey = new Map();
  for (const item of existing) {
    byKey.set(getEventDedupeKey(item), item);
  }
  let added = 0;
  let skipped = 0;
  for (const item of incoming) {
    const key = getEventDedupeKey(item);
    if (byKey.has(key)) {
      skipped += 1;
      continue;
    }
    byKey.set(key, item);
    added += 1;
  }
  return {
    events: sortEventsDesc([...byKey.values()]),
    added,
    skipped,
  };
}

function parseTimestampValue(rawDate, rawDateOnly) {
  if (typeof rawDate === 'number' && Number.isFinite(rawDate)) {
    const ms = rawDate < 1e12 ? rawDate * 1000 : rawDate;
    return { timestamp: ms, dateOnly: Boolean(rawDateOnly) };
  }
  const str = String(rawDate || '').trim();
  if (!str) return null;

  // Date-only YYYY-MM-DD
  const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (isoDateOnly) {
    const [, year, month, day] = isoDateOnly;
    const ms = Date.UTC(Number(year), Number(month) - 1, Number(day), 12, 0, 0);
    return { timestamp: ms, dateOnly: rawDateOnly !== false };
  }

  const parsedMs = Date.parse(str);
  if (!Number.isFinite(parsedMs)) return null;
  return { timestamp: parsedMs, dateOnly: Boolean(rawDateOnly) };
}

function stripCodeFences(rawText) {
  const trimmed = String(rawText || '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced) return fenced[1].trim();
  return trimmed;
}

export function parseEventsJson(rawText) {
  const cleaned = stripCodeFences(rawText);
  if (!cleaned) {
    return { events: [], errors: ['Paste a JSON array of events from Grok first.'], totalRaw: 0 };
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      events: [],
      errors: [`Invalid JSON syntax: ${err.message}`],
      totalRaw: 0,
    };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.events)
      ? parsed.events
      : null;

  if (!list) {
    return {
      events: [],
      errors: ['JSON must be an array of events ([...]) or an object with an "events" array.'],
      totalRaw: 0,
    };
  }

  const events = [];
  const errors = [];

  list.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      errors.push(`Item #${index + 1}: must be an object.`);
      return;
    }

    const title = String(raw.title || raw.headline || '').trim();
    if (!title) {
      errors.push(`Item #${index + 1}: missing "title".`);
      return;
    }

    const rawDate = raw.date ?? raw.timestamp ?? raw.time ?? raw.datetime;
    const parsedTime = parseTimestampValue(rawDate, raw.dateOnly ?? raw.date_only);
    if (!parsedTime) {
      errors.push(`Item #${index + 1} ("${title.slice(0, 32)}"): invalid or missing "date".`);
      return;
    }

    const content = String(raw.content || raw.summary || raw.description || '').trim();
    const url = sanitizeEventUrl(raw.url || raw.link || raw.sourceUrl || raw.source_url || raw.xUrl || raw.x_url);
    events.push({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : createEventId(),
      timestamp: parsedTime.timestamp,
      dateOnly: parsedTime.dateOnly,
      title,
      content,
      url,
      type: normalizeEventType(raw.type || raw.category),
      sentiment: normalizeSentiment(raw.sentiment || raw.direction || raw.impactDirection),
      sourceChannel: normalizeSourceChannel(raw.sourceChannel || raw.source_channel || 'tree_news'),
      sourceLabel: String(raw.sourceLabel || raw.source_label || '').trim(),
    });
  });

  return {
    events: sortEventsDesc(events),
    errors,
    totalRaw: list.length,
  };
}

export function buildGrokPrompt({ coin, metadata }) {
  const name = metadata?.name || coin.name || coin.symbol;
  const symbol = normalizeEventSymbol(coin.symbol);
  const links = [];
  if (metadata?.website) links.push(`- Website: ${metadata.website}`);
  if (metadata?.twitter) links.push(`- X / Twitter: ${metadata.twitter}`);
  if (metadata?.github) links.push(`- GitHub: ${metadata.github}`);

  const linksBlock = links.length
    ? `\nOfficial links:\n${links.join('\n')}\n`
    : '';

  return `Search X and reliable crypto news for major recent events, updates, and catalysts for ${name} (${symbol}) over the last 90 days (or key historical milestones if notable).${linksBlock}
Return ONLY a valid JSON array with no extra commentary outside the code block. Use this exact schema for every item:
[
  {
    "date": "2026-12-21T04:47:00Z",
    "dateOnly": false,
    "title": "Short headline (under 65 chars)",
    "content": "Concise 1-2 sentence factual summary of what happened and why it matters.",
    "url": "https://x.com/handle/status/1234567890",
    "type": "team_news",
    "sentiment": "bearish"
  }
]

Rules:
- "date": ISO-8601 UTC timestamp when exact time is known; if only the date is known, use "YYYY-MM-DD" and set "dateOnly": true.
- "url": direct X (Twitter) post link for the event (or official announcement URL if no X post exists); use "" if unavailable. Never invent links.
- "type": choose one of "team_news", "social_hype", "protocol", "listing", "tokenomics", "macro", "other".
- "sentiment": choose one of "bullish", "bearish", "neutral".
- Keep entries factual, non-duplicative, and sorted newest first.`;
}

export function formatEventTime(event) {
  const date = new Date(event.timestamp);
  if (event.dateOnly) {
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatInputDateValue(timestamp, dateOnly) {
  const date = new Date(timestamp);
  const pad = (n) => String(n).padStart(2, '0');
  if (dateOnly) {
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function matchEventToCandle(event, candles) {
  if (!Array.isArray(candles) || !candles.length) return null;
  const targetSec = Math.floor(event.timestamp / 1000);
  const firstSec = candles[0].time;
  const lastSec = candles[candles.length - 1].time;

  let stepSec = 86400;
  if (candles.length >= 2) {
    stepSec = Math.max(60, Math.abs(candles[candles.length - 1].time - candles[candles.length - 2].time));
  }
  const toleranceSec = Math.max(stepSec * 1.5, event.dateOnly ? 86400 : stepSec);

  if (targetSec < firstSec - toleranceSec || targetSec > lastSec + toleranceSec) {
    return null;
  }

  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < targetSec) lo = mid + 1;
    else hi = mid;
  }

  let best = candles[lo];
  if (lo > 0) {
    const prev = candles[lo - 1];
    if (Math.abs(prev.time - targetSec) < Math.abs(best.time - targetSec)) {
      best = prev;
    }
  }
  return best;
}

function isMissingEventColumnError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return code === '42703'
    || code === 'PGRST204'
    || /column .* does not exist|could not find .* column/i.test(msg);
}

function toSupabaseEventRow(symbol, event, defaultSource = 'manual', includeChannelFields = true) {
  const validSource = ['gemini', 'ai_sync', 'import', 'manual'].includes(event.source)
    ? event.source
    : defaultSource;
  const row = {
    id: event.id,
    symbol,
    timestamp: Math.round(Number(event.timestamp)),
    date_only: Boolean(event.dateOnly),
    title: String(event.title || '').trim(),
    content: String(event.content || '').trim(),
    url: sanitizeEventUrl(event.url),
    type: normalizeEventType(event.type),
    sentiment: normalizeSentiment(event.sentiment),
    source: validSource,
    updated_at: new Date().toISOString(),
  };
  if (includeChannelFields) {
    row.source_channel = normalizeSourceChannel(event.sourceChannel || 'tree_news');
    row.source_label = String(event.sourceLabel || '').trim();
  }
  return row;
}

function fromSupabaseEventRow(row) {
  return {
    id: String(row.id),
    timestamp: Number(row.timestamp),
    dateOnly: Boolean(row.date_only),
    title: String(row.title || '').trim(),
    content: String(row.content || '').trim(),
    url: sanitizeEventUrl(row.url),
    type: normalizeEventType(row.type),
    sentiment: normalizeSentiment(row.sentiment),
    source: row.source || 'manual',
    sourceChannel: normalizeSourceChannel(row.source_channel || 'tree_news'),
    sourceLabel: String(row.source_label || '').trim(),
  };
}

export async function fetchSupabaseCoinEvents(symbol) {
  const cleanSymbol = normalizeEventSymbol(symbol);
  if (!cleanSymbol || !supabase) {
    return { events: loadCoinEvents(symbol), fromSupabase: false, error: null };
  }

  let { data, error } = await supabase
    .from('coin_events')
    .select('id, symbol, timestamp, date_only, title, content, url, type, sentiment, source, source_channel, source_label')
    .eq('symbol', cleanSymbol)
    .order('timestamp', { ascending: false });

  if (error && isMissingEventColumnError(error)) {
    ({ data, error } = await supabase
      .from('coin_events')
      .select('id, symbol, timestamp, date_only, title, content, url, type, sentiment, source')
      .eq('symbol', cleanSymbol)
      .order('timestamp', { ascending: false }));
  }

  if (error) {
    return { events: loadCoinEvents(symbol), fromSupabase: false, error };
  }

  const events = sortEventsDesc((data || []).map(fromSupabaseEventRow));
  return { events, fromSupabase: true, error: null };
}

export async function upsertSupabaseCoinEvents(symbol, events, source = 'manual') {
  const cleanSymbol = normalizeEventSymbol(symbol);
  if (!cleanSymbol || !supabase || !Array.isArray(events) || !events.length) return { error: null };

  // Prefer deduping on (symbol, url) when URLs exist, otherwise upsert by id
  const withUrl = events.filter((e) => sanitizeEventUrl(e.url));
  const withoutUrl = events.filter((e) => !sanitizeEventUrl(e.url));

  const tryUpsert = async (batch, onConflict, includeChannelFields) => {
    if (!batch.length) return { error: null };
    const rows = batch.map((event) => toSupabaseEventRow(cleanSymbol, event, source, includeChannelFields));
    const { error } = await supabase
      .from('coin_events')
      .upsert(rows, { onConflict });
    return { error };
  };

  let resUrl = await tryUpsert(withUrl, 'symbol,url', true);
  if (resUrl.error && (isMissingEventColumnError(resUrl.error) || /no unique or exclusion constraint/i.test(String(resUrl.error.message || '')))) {
    resUrl = await tryUpsert(withUrl, 'id', !isMissingEventColumnError(resUrl.error));
  }
  if (resUrl.error) return resUrl;

  let resNoUrl = await tryUpsert(withoutUrl, 'id', true);
  if (resNoUrl.error && isMissingEventColumnError(resNoUrl.error)) {
    resNoUrl = await tryUpsert(withoutUrl, 'id', false);
  }
  return resNoUrl;
}

export async function deleteSupabaseCoinEvent(eventId) {
  if (!supabase || !eventId) return { error: null };
  const { error } = await supabase
    .from('coin_events')
    .delete()
    .eq('id', eventId);
  return { error };
}

export async function pruneOldSupabaseCoinEvents(symbol, maxAgeDays = 30) {
  const cleanSymbol = normalizeEventSymbol(symbol);
  if (!cleanSymbol || !supabase) return { error: null };
  const cutoffMs = Date.now() - Math.max(1, Number(maxAgeDays) || 30) * 86400000;
  const { error } = await supabase
    .from('coin_events')
    .delete()
    .eq('symbol', cleanSymbol)
    .lt('timestamp', cutoffMs);
  return { error };
}

export async function replaceSupabaseCoinEvents(symbol, events, source = 'import') {
  const cleanSymbol = normalizeEventSymbol(symbol);
  if (!cleanSymbol || !supabase) return { error: null };
  const { error: deleteError } = await supabase
    .from('coin_events')
    .delete()
    .eq('symbol', cleanSymbol);
  if (deleteError) return { error: deleteError };
  if (!Array.isArray(events) || !events.length) return { error: null };
  const rows = events.map((event) => toSupabaseEventRow(cleanSymbol, event, source));
  const { error: insertError } = await supabase
    .from('coin_events')
    .insert(rows);
  return { error: insertError };
}

async function parseApiJsonOrThrow(response, label, timeoutMessage) {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (response.status === 504) {
      throw new Error(timeoutMessage);
    }
    if (response.status >= 500) {
      throw new Error(`${label} server error (HTTP ${response.status}) — please try again.`);
    }
    throw new Error(`${label} (/api/events) is not available on this host.`);
  }

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload?.error || `${label} returned HTTP ${response.status}.`);
  }
  return payload;
}

export function isSameVietnamDay(isoA, isoB = new Date().toISOString()) {
  const msA = typeof isoA === 'number' ? isoA : Date.parse(String(isoA || ''));
  const msB = typeof isoB === 'number' ? isoB : Date.parse(String(isoB || ''));
  if (!Number.isFinite(msA) || !Number.isFinite(msB)) return false;
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(new Date(msA)) === fmt.format(new Date(msB));
}

function isMissingSummaryTableError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return code === '42P01'
    || code === 'PGRST205'
    || /relation .*coin_ai_summaries.* does not exist|could not find the table .*coin_ai_summaries/i.test(msg);
}

export async function fetchSupabaseCoinSummary(symbol) {
  const cleanSymbol = normalizeEventSymbol(symbol);
  if (!cleanSymbol || !supabase) {
    return { summary: null, tableMissing: false, error: null };
  }

  const { data, error } = await supabase
    .from('coin_ai_summaries')
    .select('symbol, summary, model, event_count, generated_at')
    .eq('symbol', cleanSymbol)
    .maybeSingle();

  if (error) {
    return {
      summary: null,
      tableMissing: isMissingSummaryTableError(error),
      error,
    };
  }

  if (!data || !data.summary) {
    return { summary: null, tableMissing: false, error: null };
  }

  return {
    summary: {
      symbol: cleanSymbol,
      summary: data.summary,
      model: String(data.model || ''),
      eventCount: Number(data.event_count || 0),
      generatedAt: data.generated_at || '',
    },
    tableMissing: false,
    error: null,
  };
}

export async function syncCoinTimelineWithAI({
  coin,
  metadata,
  sources,
  existingEvents = [],
  accessToken,
  fetchImplementation = fetch,
}) {
  if (!accessToken) {
    throw new Error('Sign in is required to update project timelines.');
  }

  const compactExisting = (Array.isArray(existingEvents) ? existingEvents : [])
    .filter((ev) => ev && ev.id && ev.title)
    .slice(0, 30)
    .map((ev) => ({
      id: String(ev.id),
      date: Number.isFinite(ev.timestamp) ? new Date(ev.timestamp).toISOString() : '',
      title: String(ev.title || '').trim().slice(0, 120),
      sourceChannel: normalizeSourceChannel(ev.sourceChannel || ev.source || 'tree_news'),
    }));

  const response = await fetchImplementation('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      symbol: normalizeEventSymbol(coin.symbol),
      name: metadata?.name || coin.name || coin.symbol,
      xHandles: Array.isArray(sources?.x_handles) ? sources.x_handles : [],
      blogUrls: Array.isArray(sources?.blog_urls) ? sources.blog_urls : [],
      githubUrl: sources?.github_url || metadata?.github || '',
      websiteUrl: sources?.website_url || metadata?.website || '',
      description: metadata?.description || sources?.extra_links?.description || '',
      existingEvents: compactExisting,
      sinceIso: sources?.timeline_synced_at || '',
      sinceTweetId: String(sources?.extra_links?.last_x_tweet_id || '').trim(),
    }),
  });

  const payload = await parseApiJsonOrThrow(
    response,
    'Timeline update API',
    'Server timeout (HTTP 504) — Update took too long. Click Update to retry.',
  );

  const rawList = Array.isArray(payload.rawEvents) ? payload.rawEvents : [];
  const parsed = rawList.length ? parseEventsJson(JSON.stringify(rawList)) : { events: [], errors: [] };

  return {
    events: parsed.events.map((item) => ({ ...item, source: 'ai_sync' })),
    replacesExistingIds: Array.isArray(payload.replacesExistingIds) ? payload.replacesExistingIds : [],
    emptyNote: String(payload.emptyNote || '').trim(),
    stats: payload.stats || { x: 0, blog: 0, treeNews: 0, totalRaw: 0 },
    warnings: Array.isArray(payload.warnings) ? payload.warnings : [],
    latestXTweetId: String(payload.latestXTweetId || '').trim(),
    model: payload.model || 'gemini-3.5-flash',
    generatedAt: payload.generatedAt || new Date().toISOString(),
    savedOnServer: Boolean(payload.savedOnServer),
  };
}

export async function summarizeCoinTimelineWithAI({
  coin,
  metadata,
  events = [],
  timelineEmptyNote = '',
  tokenomics = null,
  wyckoff = null,
  chart = null,
  orderFlow = null,
  accessToken,
  fetchImplementation = fetch,
}) {
  if (!accessToken) {
    throw new Error('Sign in is required to generate a summary.');
  }
  const compactEvents = (Array.isArray(events) ? events : [])
    .filter((ev) => ev && ev.title)
    .slice(0, 25)
    .map((ev) => ({
      date: Number.isFinite(ev.timestamp) ? new Date(ev.timestamp).toISOString().slice(0, 10) : '',
      type: normalizeEventType(ev.type),
      sentiment: normalizeSentiment(ev.sentiment),
      sourceLabel: String(ev.sourceLabel || '').trim() || getSourceChannelLabel(ev.sourceChannel || ev.source),
      title: String(ev.title || '').trim(),
      content: String(ev.content || '').trim(),
    }));

  const response = await fetchImplementation('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      action: 'summarize',
      symbol: normalizeEventSymbol(coin.symbol),
      name: metadata?.name || coin.name || coin.symbol,
      description: metadata?.description || '',
      events: compactEvents,
      timelineEmptyNote: String(timelineEmptyNote || '').trim(),
      tokenomics,
      wyckoff,
      chart,
      orderFlow,
    }),
  });

  const payload = await parseApiJsonOrThrow(
    response,
    'Summary API',
    'Server timeout (HTTP 504) — Summary phản hồi quá lâu. Bấm Tạo lại để thử lại.',
  );

  return {
    summary: payload.summary,
    model: payload.model || 'gemini-3.5-flash',
    generatedAt: payload.generatedAt || new Date().toISOString(),
    eventCount: Number(payload.eventCount || compactEvents.length),
    saved: Boolean(payload.saved),
  };
}

export async function generateCoinEventsWithGemini({
  coin,
  metadata,
  accessToken,
  fetchImplementation = fetch,
}) {
  const result = await syncCoinTimelineWithAI({
    coin,
    metadata,
    sources: null,
    accessToken,
    fetchImplementation,
  });
  return {
    events: result.events,
    model: result.model,
    newsSource: 'Multi-source AI',
    articlesScanned: Number(result.stats?.totalRaw || 0),
    generatedAt: result.generatedAt,
  };
}
