const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const TREE_NEWS_API_URL = 'https://news.treeofalpha.com/api/news?limit=2000';
const TREE_NEWS_CACHE_TTL_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_DAYS = 30;
const MAX_TREE_ARTICLES = 35;

const NOISE_TITLE_RE = /\b(price prediction|price forecast|technical analysis|chart analysis|top(s)? (crypto )?(gainers?|losers?)|short liquidations?|long liquidations?|liquidation wave|why .* is (up|down) today|best crypto to buy|top \d+ (coins|cryptos|altcoins)|should you buy|is it time to buy)\b/i;

const treeNewsCache = {
  fetchedAt: 0,
  items: [],
};

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractJsonArrayText(rawText) {
  const trimmed = String(rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) return '';
  return candidate.slice(start, end + 1);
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

  const collapsed = combined.replace(/\s+/g, ' ').trim();
  if (collapsed.length > 550) {
    return `${collapsed.slice(0, 547).trimEnd()}...`;
  }
  return collapsed;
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

export function filterTreeNewsForCoin(items, { symbol, name, days = LOOKBACK_DAYS, nowMs = Date.now() } = {}) {
  if (!Array.isArray(items) || !items.length) return [];

  const targetSymbol = normalizeSymbol(symbol);
  if (!targetSymbol) return [];

  const cleanName = String(name || '').trim();
  const minMs = nowMs - days * DAY_MS;
  const maxMs = nowMs + DAY_MS;

  const nameRe = cleanName.length >= 3 ? new RegExp(`\\b${escapeRegex(cleanName)}\\b`, 'i') : null;
  const cashtagRe = new RegExp(`\\$${escapeRegex(targetSymbol)}\\b`, 'i');
  const symbolRe = targetSymbol.length >= 3 ? new RegExp(`\\b${escapeRegex(targetSymbol)}\\b`, 'i') : null;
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

      // Avoid matching BNB on Binance exchange announcements for other tokens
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

    const importanceRaw = Number(item.importance);
    const candidate = {
      title: text,
      source: formatSourceLabel(item),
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

async function verifyOwnerToken(accessToken, supabaseUrl, supabaseAnonKey) {
  if (!accessToken || !supabaseUrl || !supabaseAnonKey) return false;
  const cleanUrl = supabaseUrl.replace(/\/+$/, '');
  const response = await fetch(`${cleanUrl}/rest/v1/rpc/is_watchlist_owner`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${accessToken}`,
    },
    body: '{}',
  });
  if (!response.ok) return false;
  const result = await response.json();
  return result === true;
}

function buildGeminiTimelinePrompt({ name, symbol, articles }) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const listText = articles
    .map((article, index) => (
      `[${index + 1}] ${article.publishedIso} | ${article.source} | importance:${article.importance} | ${article.title} | ${article.url || '(no url)'}`
    ))
    .join('\n');

  return `You are a crypto research analyst curating a high-signal project timeline for ${name} (${symbol}) up to ${todayIso}.

Here are real recent items fetched from Tree News (crypto news outlets, X/Twitter posts, exchange announcements/listings, governance proposals, and blogs):
${listText}

Select UP TO 8 meaningful events or narratives from the list above ONLY. Keep every genuine feature update, listing/delisting, governance proposal, partnership, or narrative/social catalyst even if the headline also mentions a price move. Quality strictly beats quantity: if only 1-3 real stories exist, return only those 1-3; only return [] if all items are pure price-ticker/prediction/irrelevant noise.

INCLUDE (prioritize these):
- Product & feature updates, protocol/network upgrades, mainnet/testnet launches, SDK/app releases
- Exchange listings, delistings, withdrawal/deposit notices with real impact (Binance, Upbit, Bithumb, Coinbase, etc.)
- Governance proposals, soft/hard forks, security incidents (hacks, exploits, outages, recovery plans)
- Social, narrative & ecosystem catalysts: notable X/Twitter posts from founders/teams/Wu Blockchain, community sentiment shifts, and related-entity narratives
- Partnerships, integrations, acquisitions, fundraising, and tokenomics changes (unlocks, burns, buybacks, fee switches)
- ETF, legal, or regulatory updates

STRICTLY EXCLUDE (noise with no real underlying story for ${symbol}):
- Items that only mention ${symbol} in passing while actually being about a completely different project
- Leaderboard or price-only recaps with no real catalyst (e.g., "Tops gainers with 17% rise", "Price gains on short liquidations", "X rises/drops 5% today")
- Price predictions, price forecasts, or technical/chart analysis
- Promotional earn/yield-arena campaigns unless paired with a major listing or tokenomics change
- Duplicate coverage of the same story (keep ONLY the single best/highest-importance entry per story)

Return ONLY a valid JSON array with no commentary outside the JSON. Use this exact schema for every item:
[
  {
    "date": "2026-12-21T04:47:00.000Z",
    "dateOnly": false,
    "title": "Short factual headline under 65 characters",
    "content": "Concise 1-2 sentence factual summary based strictly on the selected item.",
    "url": "exact URL copied verbatim from the selected item, or empty string if (no url)",
    "type": "social_hype",
    "sentiment": "bullish"
  }
]

Rules:
- STRICT: Only use events from the numbered Tree News list above. NEVER invent events or include older historical events.
- "date": copy the exact ISO timestamp from the selected item and set "dateOnly": false.
- "url": copy the exact URL from the selected item verbatim, or "" if the item has (no url). Never fabricate or alter URLs.
- "type": one of "team_news", "social_hype", "protocol", "listing", "tokenomics", "macro", "other".
- "sentiment": one of "bullish", "bearish", "neutral".
- Keep entries factual, non-duplicative, and sorted newest first.`;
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
 * Owner-only serverless endpoint that fetches real live crypto news from Tree News
 * and uses Gemini API (free tier) to curate & summarize timeline events.
 * POST /api/events
 * Headers: Authorization: Bearer <supabase_access_token>
 * Body: { symbol, name, website?, twitter?, github? }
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
    return res.status(401).json({ error: 'Owner sign-in is required to generate project timelines.' });
  }

  try {
    const isOwner = await verifyOwnerToken(accessToken, supabaseUrl, supabaseAnonKey);
    if (!isOwner) {
      return res.status(403).json({ error: 'Only the owner account can generate project timelines.' });
    }
  } catch (err) {
    console.error('Owner verification failed:', err);
    return res.status(502).json({ error: 'Unable to verify owner session with Supabase.' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }

  const symbol = String(body?.symbol || '').trim().toUpperCase().slice(0, 24);
  const name = String(body?.name || symbol).trim().slice(0, 80);
  if (!symbol) {
    return res.status(400).json({ error: 'Missing coin symbol.' });
  }

  const model = process.env.GEMINI_TIMELINE_MODEL || DEFAULT_GEMINI_MODEL;

  let articles;
  try {
    const feed = await fetchTreeNewsFeed();
    articles = filterTreeNewsForCoin(feed, { symbol, name, days: LOOKBACK_DAYS });
  } catch (err) {
    console.error('Tree News fetch failed:', err);
    return res.status(502).json({ error: 'Unable to fetch Tree News feed.' });
  }

  if (!articles.length) {
    return res.status(200).json({
      symbol,
      source: 'Tree News',
      model,
      articlesScanned: 0,
      lookbackDays: LOOKBACK_DAYS,
      generatedAt: new Date().toISOString(),
      rawEvents: [],
    });
  }

  const prompt = buildGeminiTimelinePrompt({ name, symbol, articles });
  const geminiUrl = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;

  try {
    const upstream = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!upstream.ok) {
      let detail = '';
      try {
        const errJson = await upstream.json();
        detail = errJson?.error?.message ? String(errJson.error.message).slice(0, 200) : '';
      } catch {
        // ignore
      }
      return res.status(upstream.status).json({
        error: detail
          ? `Gemini API HTTP ${upstream.status}: ${detail}`
          : `Gemini API returned HTTP ${upstream.status}`,
      });
    }

    const payload = await upstream.json();
    const parts = payload?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n').trim();
    const jsonText = extractJsonArrayText(text);
    if (!jsonText) {
      return res.status(502).json({
        error: 'Gemini did not return a valid JSON event list. Please try again.',
      });
    }

    let rawEvents;
    try {
      rawEvents = JSON.parse(jsonText);
    } catch {
      return res.status(502).json({
        error: 'Unable to parse Gemini JSON output. Please try again.',
      });
    }

    if (!Array.isArray(rawEvents)) {
      return res.status(502).json({ error: 'Gemini response was not a JSON array.' });
    }

    // Strict server-side cutoff: reject anything older than 31 days
    const cutoffMs = Date.now() - (LOOKBACK_DAYS + 1) * DAY_MS;
    const filteredEvents = rawEvents.filter((item) => {
      if (!item || typeof item !== 'object') return false;
      const ms = Date.parse(String(item.date || ''));
      return Number.isFinite(ms) && ms >= cutoffMs;
    });

    return res.status(200).json({
      symbol,
      source: 'Tree News',
      model,
      articlesScanned: articles.length,
      lookbackDays: LOOKBACK_DAYS,
      generatedAt: new Date().toISOString(),
      rawEvents: filteredEvents,
    });
  } catch (err) {
    console.error('Gemini timeline generation failed:', err);
    return res.status(502).json({ error: 'Unable to reach Gemini API.' });
  }
}
