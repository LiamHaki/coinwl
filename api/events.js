const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GOOGLE_NEWS_RSS_BASE = 'https://news.google.com/rss/search';
const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_DAYS = 30;
const MAX_RSS_ARTICLES = 30;

const NOISE_TITLE_RE = /\b(price prediction|price forecast|technical analysis|chart analysis|top(s)? (crypto )?(gainers?|losers?)|short liquidations?|long liquidations?|liquidation wave|why .* is (up|down) today|best crypto to buy|top \d+ (coins|cryptos|altcoins)|should you buy|is it time to buy)\b/i;

const REPUTABLE_SOURCES = new Set([
  'coindesk',
  'the block',
  'blockworks',
  'decrypt',
  'cointelegraph',
  'bloomberg',
  'reuters',
  'dl news',
  'the defiant',
  'cnbc',
  'wsj',
  'financial times',
  'binance',
  'coinbase',
  'kraken',
  'fortune',
  'forbes',
  'yahoo finance',
  'unchained',
  'messari',
]);

function isReputableSource(sourceName) {
  const lower = String(sourceName || '').toLowerCase();
  for (const name of REPUTABLE_SOURCES) {
    if (lower.includes(name)) return true;
  }
  return false;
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

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .trim();
}

function parseGoogleNewsRss(xmlText, days = LOOKBACK_DAYS) {
  const nowMs = Date.now();
  const minMs = nowMs - days * DAY_MS;
  const maxMs = nowMs + DAY_MS;
  const seenPrefixes = new Set();
  const articles = [];

  for (const match of String(xmlText || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = match[1];
    const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/) || [])[1];
    const rawPubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1];
    const rawLink = (block.match(/<link>([\s\S]*?)<\/link>/) || [])[1];
    const rawSource = (block.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1];

    const title = decodeXmlEntities(rawTitle);
    const pubDate = decodeXmlEntities(rawPubDate);
    const url = decodeXmlEntities(rawLink);
    const source = decodeXmlEntities(rawSource);
    const publishedMs = Date.parse(pubDate);

    if (!title || !Number.isFinite(publishedMs)) continue;
    if (publishedMs < minMs || publishedMs > maxMs) continue;

    // Strip trailing " - Source" from Google News title for better dedupe
    const cleanTitle = source && title.endsWith(` - ${source}`)
      ? title.slice(0, -(` - ${source}`.length)).trim()
      : title;
    if (NOISE_TITLE_RE.test(cleanTitle)) continue;

    const prefixKey = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 45);
    if (!prefixKey || seenPrefixes.has(prefixKey)) continue;
    seenPrefixes.add(prefixKey);

    articles.push({
      title: cleanTitle,
      source: source || 'News',
      reputable: isReputableSource(source),
      url: /^https?:\/\//i.test(url) ? url : '',
      publishedMs,
      publishedIso: new Date(publishedMs).toISOString(),
    });
  }

  return articles
    .sort((left, right) => {
      if (left.reputable !== right.reputable) return left.reputable ? -1 : 1;
      return right.publishedMs - left.publishedMs;
    })
    .slice(0, MAX_RSS_ARTICLES)
    .sort((left, right) => right.publishedMs - left.publishedMs);
}

async function fetchRssQuery(query, days) {
  const params = new URLSearchParams({
    q: query,
    hl: 'en-US',
    gl: 'US',
    ceid: 'US:en',
  });
  const response = await fetch(`${GOOGLE_NEWS_RSS_BASE}?${params}`, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!response.ok) {
    throw new Error(`Google News RSS HTTP ${response.status}`);
  }
  const xml = await response.text();
  return parseGoogleNewsRss(xml, days);
}

async function fetchRecentNewsArticles({ name, symbol, days = LOOKBACK_DAYS }) {
  const cleanName = String(name || symbol).trim();
  const cleanSymbol = String(symbol || '').trim();
  const primaryQuery = `("${cleanName}" OR ${cleanSymbol}) crypto -prediction -"price prediction" -"technical analysis" -"best crypto" -"top cryptos" when:${days}d`;
  const primary = await fetchRssQuery(primaryQuery, days);
  if (primary.length >= 5) return primary;

  const fallbackQuery = `${cleanName} ${cleanSymbol} crypto when:${days}d`;
  const fallback = await fetchRssQuery(fallbackQuery, days);
  const mergedMap = new Map();
  for (const item of [...primary, ...fallback]) {
    const key = item.title.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 45);
    if (!mergedMap.has(key)) mergedMap.set(key, item);
  }
  return [...mergedMap.values()]
    .sort((left, right) => right.publishedMs - left.publishedMs)
    .slice(0, MAX_RSS_ARTICLES);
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

function buildGeminiTimelinePrompt({ name, symbol, articles, days = LOOKBACK_DAYS }) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const listText = articles
    .map((article, index) => `[${index + 1}] ${article.publishedIso} | ${article.source}${article.reputable ? ' (reputable)' : ''} | ${article.title} | ${article.url}`)
    .join('\n');

  return `You are a crypto research analyst curating a high-signal project timeline for ${name} (${symbol}) covering ONLY the last ${days} days (up to ${todayIso}).

Here are real recent news articles fetched from the last ${days} days:
${listText}

Select UP TO 8 meaningful events or narratives from the list above ONLY. Keep every genuine feature update, partnership, or narrative/social catalyst even if the headline also mentions a price move. Quality strictly beats quantity: if only 1-3 real stories exist, return only those 1-3; only return [] if all articles are pure price-ticker/prediction noise.

INCLUDE (prioritize these):
- Product & feature updates, protocol/network upgrades, mainnet/testnet launches, SDK/app releases
- Social, narrative & ecosystem catalysts: notable social media discussions, founder/team statements, community/KOL sentiment shifts, major regional interest surges, and related-entity narratives (e.g., an OpenAI IPO narrative driving Sam Altman-linked Worldcoin)
- Partnerships, integrations, acquisitions, fundraising, or CEX/DEX listings/delistings
- Tokenomics changes (unlocks, burns, buybacks, fee switches, supply changes)
- ETF, legal, or regulatory updates, security incidents (hacks, exploits, outages), and major governance proposals

STRICTLY EXCLUDE (pure mechanical market-ticker noise with no underlying story):
- Leaderboard or price-only recaps with no real catalyst (e.g., "Tops gainers with 17% rise", "Price gains on short liquidations", "X rises/drops 5% today")
- Price predictions, price forecasts, or technical/chart analysis
- "Best crypto to buy" / "should you buy" listicles or generic newsletter roundups
- Duplicate coverage of the same story (keep ONLY the single best reputable source per story)

Source preference: when multiple outlets cover the same event, prefer reputable sources (CoinDesk, The Block, Blockworks, Decrypt, Cointelegraph, Bloomberg, Reuters, DL News, official announcements).

Return ONLY a valid JSON array with no commentary outside the JSON. Use this exact schema for every item:
[
  {
    "date": "2026-12-21T04:47:00.000Z",
    "dateOnly": false,
    "title": "Short factual headline under 65 characters",
    "content": "Concise 1-2 sentence factual summary based strictly on the selected article.",
    "url": "exact URL copied verbatim from the selected article",
    "type": "social_hype",
    "sentiment": "bullish"
  }
]

Rules:
- STRICT: Only use events from the numbered article list above. NEVER invent events or include older historical events.
- "date": copy the exact ISO timestamp from the selected article and set "dateOnly": false.
- "url": copy the exact URL from the selected article. Never fabricate or alter URLs.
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
 * Owner-only serverless endpoint that fetches real live news from the last 30 days
 * (Google News RSS, free/keyless) and uses Gemini API (free tier) to curate & summarize timeline events.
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
    articles = await fetchRecentNewsArticles({ name, symbol, days: LOOKBACK_DAYS });
  } catch (err) {
    console.error('Google News RSS fetch failed:', err);
    return res.status(502).json({ error: 'Unable to fetch recent 30-day news feed.' });
  }

  if (!articles.length) {
    return res.status(200).json({
      symbol,
      model,
      articlesScanned: 0,
      lookbackDays: LOOKBACK_DAYS,
      generatedAt: new Date().toISOString(),
      rawEvents: [],
    });
  }

  const prompt = buildGeminiTimelinePrompt({ name, symbol, articles, days: LOOKBACK_DAYS });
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
