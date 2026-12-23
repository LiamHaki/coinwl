import { supabase } from './lib/supabase';

export const EVENT_TYPES = [
  { id: 'team_news', label: 'Team news' },
  { id: 'social_hype', label: 'Social hype' },
  { id: 'protocol', label: 'Protocol' },
  { id: 'listing', label: 'Listing' },
  { id: 'tokenomics', label: 'Tokenomics' },
  { id: 'macro', label: 'Macro' },
  { id: 'other', label: 'Other' },
];

export const SENTIMENT_OPTIONS = [
  { id: 'bullish', label: 'Bullish', glyph: '▲' },
  { id: 'bearish', label: 'Bearish', glyph: '▼' },
  { id: 'neutral', label: 'Neutral', glyph: '●' },
];

const EVENTS_STORAGE_PREFIX = 'coinwatch-events-v1:';
const SHOW_EVENTS_STORAGE_KEY = 'coinwatch-show-events-v1';

const TYPE_LABEL_MAP = new Map(EVENT_TYPES.map((item) => [item.id, item.label]));

const TYPE_ALIASES = new Map([
  ['team', 'team_news'],
  ['team_news', 'team_news'],
  ['team news', 'team_news'],
  ['leadership', 'team_news'],
  ['governance', 'team_news'],
  ['partnership', 'team_news'],
  ['social', 'social_hype'],
  ['social_hype', 'social_hype'],
  ['social hype', 'social_hype'],
  ['viral', 'social_hype'],
  ['rumor', 'social_hype'],
  ['sentiment', 'social_hype'],
  ['protocol', 'protocol'],
  ['upgrade', 'protocol'],
  ['tech', 'protocol'],
  ['release', 'protocol'],
  ['security', 'protocol'],
  ['hack', 'protocol'],
  ['exploit', 'protocol'],
  ['mainnet', 'protocol'],
  ['listing', 'listing'],
  ['exchange', 'listing'],
  ['delisting', 'listing'],
  ['tokenomics', 'tokenomics'],
  ['unlock', 'tokenomics'],
  ['burn', 'tokenomics'],
  ['airdrop', 'tokenomics'],
  ['supply', 'tokenomics'],
  ['macro', 'macro'],
  ['regulation', 'macro'],
  ['legal', 'macro'],
  ['sec', 'macro'],
  ['etf', 'macro'],
  ['market', 'macro'],
  ['other', 'other'],
]);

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
  return TYPE_LABEL_MAP.get(typeId) || 'Other';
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

function toSupabaseEventRow(symbol, event, defaultSource = 'manual') {
  const validSource = ['gemini', 'import', 'manual'].includes(event.source)
    ? event.source
    : defaultSource;
  return {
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
  };
}

export async function fetchSupabaseCoinEvents(symbol) {
  const cleanSymbol = normalizeEventSymbol(symbol);
  if (!cleanSymbol || !supabase) {
    return { events: loadCoinEvents(symbol), fromSupabase: false, error: null };
  }

  const { data, error } = await supabase
    .from('coin_events')
    .select('id, symbol, timestamp, date_only, title, content, url, type, sentiment, source')
    .eq('symbol', cleanSymbol)
    .order('timestamp', { ascending: false });

  if (error) {
    return { events: loadCoinEvents(symbol), fromSupabase: false, error };
  }

  const events = sortEventsDesc((data || []).map(fromSupabaseEventRow));
  return { events, fromSupabase: true, error: null };
}

export async function upsertSupabaseCoinEvents(symbol, events, source = 'manual') {
  const cleanSymbol = normalizeEventSymbol(symbol);
  if (!cleanSymbol || !supabase || !Array.isArray(events) || !events.length) return { error: null };
  const rows = events.map((event) => toSupabaseEventRow(cleanSymbol, event, source));
  const { error } = await supabase
    .from('coin_events')
    .upsert(rows, { onConflict: 'id' });
  return { error };
}

export async function deleteSupabaseCoinEvent(eventId) {
  if (!supabase || !eventId) return { error: null };
  const { error } = await supabase
    .from('coin_events')
    .delete()
    .eq('id', eventId);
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

export async function generateCoinEventsWithGemini({
  coin,
  metadata,
  accessToken,
  fetchImplementation = fetch,
}) {
  if (!accessToken) {
    throw new Error('Owner sign-in is required to generate project timelines.');
  }

  const response = await fetchImplementation('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      symbol: normalizeEventSymbol(coin.symbol),
      name: metadata?.name || coin.name || coin.symbol,
      website: metadata?.website || '',
      twitter: metadata?.twitter || '',
      github: metadata?.github || '',
    }),
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('Timeline API (/api/events) is not available on this host.');
  }

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload?.error || `Gemini API returned HTTP ${response.status}.`);
  }

  const rawList = Array.isArray(payload.rawEvents) ? payload.rawEvents : [];
  if (!rawList.length) {
    return {
      events: [],
      model: payload.model || 'gemini-3.5-flash-lite',
      newsSource: payload.source || 'Tree News',
      articlesScanned: Number(payload.articlesScanned || 0),
      generatedAt: payload.generatedAt || new Date().toISOString(),
    };
  }

  const parsed = parseEventsJson(JSON.stringify(rawList));
  if (!parsed.events.length) {
    throw new Error(parsed.errors?.[0] || 'Gemini did not return any valid events.');
  }

  return {
    events: parsed.events.map((item) => ({ ...item, source: 'gemini' })),
    model: payload.model || 'gemini-3.5-flash-lite',
    newsSource: payload.source || 'Tree News',
    articlesScanned: Number(payload.articlesScanned || 0),
    generatedAt: payload.generatedAt || new Date().toISOString(),
  };
}
