import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSocialDataSearchQuery,
  callGeminiWithFallback,
  extractTreeNewsText,
  filterTreeNewsForCoin,
  mapVerifiedGeminiEvents,
  normalizeFeedCandidateUrl,
  normalizeSymbol,
  normalizeTreeNewsUrl,
  parseGeminiTimelineResponse,
  parseGeminiSummaryResponse,
  parseRssOrAtomXml,
  pickMaxTweetId,
  verifyAiAccess,
} from './events.js';

const NOW = Date.parse('2026-12-23T08:00:00.000Z');
const HOUR = 60 * 60 * 1000;

test('normalizeSymbol strips Hyperliquid k and Binance 1000 prefixes', () => {
  assert.equal(normalizeSymbol('kpepe'), 'PEPE');
  assert.equal(normalizeSymbol('1000SHIB'), 'SHIB');
  assert.equal(normalizeSymbol('sol'), 'SOL');
});

test('extractTreeNewsText prefers English translation over Korean title and handles Twitter', () => {
  const upbitItem = {
    title: '디아(DIA) 신규 거래지원 안내',
    en: 'Information on new transaction support for DIA',
  };
  assert.equal(extractTreeNewsText(upbitItem), 'Information on new transaction support for DIA');

  const twitterItem = {
    title: 'Wu Blockchain (@WuBlockchain): Solana v2 upgrade ships to mainnet today.\n\nDetails follow.',
    en: '',
    body: '',
  };
  assert.equal(
    extractTreeNewsText(twitterItem),
    'Wu Blockchain (@WuBlockchain): Solana v2 upgrade ships to mainnet today. Details follow.',
  );

  const withBody = {
    title: 'Protocol Upgrade',
    body: 'Validators approved the scheduled fork for block 1000.',
  };
  assert.equal(
    extractTreeNewsText(withBody),
    'Protocol Upgrade — Validators approved the scheduled fork for block 1000.',
  );
});

test('normalizeTreeNewsUrl strips trailing # and rejects non-http(s) URLs', () => {
  assert.equal(
    normalizeTreeNewsUrl('https://x.com/WuBlockchain/status/123456#'),
    'https://x.com/WuBlockchain/status/123456',
  );
  assert.equal(normalizeTreeNewsUrl('javascript:alert(1)'), '');
  assert.equal(normalizeTreeNewsUrl(''), '');
});

test('filterTreeNewsForCoin filters duplicates, emoji tweets, noise, and unrelated BNB Binance notices', () => {
  const items = [
    // Valid Upbit listing (matches symbols + en translation)
    {
      title: '솔라나(SOL) 입출금 안내',
      en: 'Notice on Solana (SOL) network upgrade and temporary deposit pause',
      source: 'Upbit',
      url: 'https://upbit.com/service_center/notice?id=1',
      time: NOW - 2 * HOUR,
      symbols: ['SOL_USDT'],
      suggestions: [{ coin: 'SOL', found: ['SOL'] }],
      importance: 8.2,
    },
    // Repeat duplicate should be skipped
    {
      title: 'Notice on Solana (SOL) network upgrade and temporary deposit pause',
      source: 'Twitter',
      url: 'https://x.com/example/status/1#',
      time: NOW - HOUR,
      symbols: ['SOL_USDT'],
      suggestions: [{ coin: 'SOL', found: ['SOL'] }],
      repeatOf: '123',
      importance: 9.5,
    },
    // Emoji-only tweet should be skipped
    {
      title: 'Elon Musk (@elonmusk): ❤️',
      source: 'Twitter',
      url: 'https://x.com/elonmusk/status/2#',
      time: NOW - HOUR,
      suggestions: [{ coin: 'SOL', found: ['SOL'] }],
      importance: 5,
    },
    // Noise price prediction should be skipped
    {
      title: 'Solana price prediction: will SOL hit $500 this month?',
      source: 'Blogs',
      url: 'https://example.com/pred',
      time: NOW - HOUR,
      suggestions: [{ coin: 'SOL', found: ['Solana'] }],
      importance: 4,
    },
    // Secondary mention with lower importance (mentioned only after the lead)
    {
      title: 'Uniswap v4 expands cross-chain DEX volume to record levels in 2026 as stablecoin swaps, tokenized stocks, and institutional routing grow significantly across major Ethereum L2 rollups, EVM chains, and Solana',
      source: 'Twitter',
      url: 'https://x.com/WuBlockchain/status/3#',
      time: NOW - 3 * HOUR,
      suggestions: [
        { coin: 'UNI', found: ['Uniswap'] },
        { coin: 'SOL', found: ['Solana'] },
      ],
      importance: 3,
    },
    // Binance Earn announcement for MON that only mentions "Binance" -> must NOT match BNB
    {
      title: 'Binance Earn Yield Arena: Share 349.8 Million MON With New Offers',
      en: 'Binance Earn Yield Arena: Share 349.8 Million MON With New Offers',
      source: 'Binance EN',
      url: 'https://tree.news/preview_article?id=99',
      time: NOW - HOUR,
      symbols: ['MON_USDT'],
      suggestions: [
        { coin: 'MON', found: ['MON'] },
        { coin: 'BNB', found: ['Binance'] },
      ],
      importance: 2,
    },
    // Real BNB announcement mentioning BNB explicitly -> MUST match BNB
    {
      title: 'BNB Chain completes quarterly BNB auto-burn removing 1.5M tokens',
      source: 'Blogs',
      sourceName: 'THE BLOCK',
      url: 'https://www.theblock.co/bnb-burn',
      time: NOW - 4 * HOUR,
      suggestions: [{ coin: 'BNB', found: ['BNB'] }],
      importance: 6.5,
    },
    // Too old (> 30 days)
    {
      title: 'Ancient Solana upgrade from two months ago',
      source: 'Blogs',
      url: 'https://example.com/old',
      time: NOW - 45 * 24 * HOUR,
      suggestions: [{ coin: 'SOL', found: ['Solana'] }],
      importance: 9,
    },
  ];

  const solResults = filterTreeNewsForCoin(items, { symbol: 'SOL', name: 'Solana', nowMs: NOW });
  assert.equal(solResults.length, 2);
  assert.equal(solResults[0].source, 'Upbit');
  assert.equal(solResults[0].isPrimary, true);
  assert.equal(solResults[0].matchType, 'tagged');
  assert.equal(solResults[1].url, 'https://x.com/WuBlockchain/status/3');
  assert.equal(solResults[1].isPrimary, false);
  assert.equal(solResults[1].matchType, 'tagged');

  const textOnlyRes = filterTreeNewsForCoin([{
    title: 'SEC Crypto Custody Rule: Lighter Standards Ahead?',
    source: 'Blogs',
    url: 'https://example.com/sec-lighter',
    time: NOW - HOUR,
    suggestions: [],
    symbols: [],
    importance: 5,
  }], { symbol: 'LIT', name: 'Lighter', nowMs: NOW });
  assert.equal(textOnlyRes.length, 1);
  assert.equal(textOnlyRes[0].matchType, 'text-only');

  const superNoiseRes = filterTreeNewsForCoin([
    {
      title: 'Elon Musk (@elonmusk): Digital super intelligence will exceed almost all humans in 2027',
      source: 'Twitter',
      url: 'https://x.com/elonmusk/status/1',
      time: NOW - HOUR,
    },
    {
      title: 'vitalik.eth (@VitalikButerin): Even if you could super-optimize this protocol',
      source: 'Twitter',
      url: 'https://x.com/VitalikButerin/status/2',
      time: NOW - HOUR,
    },
    {
      title: 'SuperVerse launches a major new ecosystem partnership for $SUPER holders',
      source: 'Twitter',
      url: 'https://x.com/SuperVerse/status/3',
      time: NOW - HOUR,
    },
  ], { symbol: 'SUPER', name: 'SUPER', nowMs: NOW });
  assert.equal(superNoiseRes.length, 1);
  assert.equal(superNoiseRes[0].url, 'https://x.com/SuperVerse/status/3');

  const bnbResults = filterTreeNewsForCoin(items, { symbol: 'BNB', name: 'BNB', nowMs: NOW });
  assert.equal(bnbResults.length, 1);
  assert.equal(bnbResults[0].source, 'THE BLOCK (Blogs)');
  assert.match(bnbResults[0].title, /auto-burn/);
});

test('filterTreeNewsForCoin ranks primary and high-importance items before slicing', () => {
  const items = [];
  for (let i = 0; i < 40; i += 1) {
    items.push({
      title: `OtherProject announcement #${i} briefly mentions Solana ecosystem support`,
      source: 'Blogs',
      url: `https://example.com/${i}`,
      time: NOW - i * 60 * 1000,
      suggestions: [
        { coin: 'OTHER', found: ['OtherProject'] },
        { coin: 'SOL', found: ['Solana'] },
      ],
      importance: 1,
    });
  }
  items.push({
    title: 'Solana Foundation releases major Firedancer validator update for mainnet',
    source: 'Twitter',
    url: 'https://x.com/solana/status/999#',
    time: NOW - 20 * 24 * HOUR,
    suggestions: [{ coin: 'SOL', found: ['Solana'] }],
    importance: 9.1,
  });

  const results = filterTreeNewsForCoin(items, { symbol: 'SOL', name: 'Solana', nowMs: NOW });
  assert.equal(results.length, 15);
  assert.ok(results.some((r) => r.url === 'https://x.com/solana/status/999'));
  // Final list is sorted newest first
  assert.ok(results[0].publishedMs >= results[results.length - 1].publishedMs);
});

test('buildSocialDataSearchQuery sanitizes handles, excludes retweets/replies, and appends since date or since_id', () => {
  assert.equal(
    buildSocialDataSearchQuery(['@HyperliquidX', 'chameleon_jeff', 'invalid handle!'], '2026-12-20'),
    '(from:HyperliquidX OR from:chameleon_jeff) -filter:retweets -filter:replies since:2026-12-20',
  );
  assert.equal(
    buildSocialDataSearchQuery(['@opentensor'], '2026-12-22'),
    'from:opentensor -filter:retweets -filter:replies since:2026-12-22',
  );
  assert.equal(
    buildSocialDataSearchQuery(['@pumpdotfun', 'a1lon9'], '2026-12-20', '1900000000000000250'),
    '(from:pumpdotfun OR from:a1lon9) -filter:retweets -filter:replies since_id:1900000000000000250',
  );
  assert.equal(buildSocialDataSearchQuery([], '2026-12-22'), '');
});

test('pickMaxTweetId compares 19-digit Snowflake IDs accurately using BigInt', () => {
  assert.equal(
    pickMaxTweetId('1900000000000000100', '1900000000000000250'),
    '1900000000000000250',
  );
  assert.equal(
    pickMaxTweetId('1900000000000000251', '1900000000000000250'),
    '1900000000000000251',
  );
  assert.equal(pickMaxTweetId('', '1900000000000000250'), '1900000000000000250');
  assert.equal(pickMaxTweetId('invalid', 'bad'), '');
});

test('normalizeFeedCandidateUrl converts Medium, Substack, and GitHub URLs into feeds', () => {
  assert.equal(
    normalizeFeedCandidateUrl('https://medium.com/@bittensor/some-post'),
    'https://medium.com/feed/@bittensor',
  );
  assert.equal(
    normalizeFeedCandidateUrl('https://hyperliquid.substack.com/'),
    'https://hyperliquid.substack.com/feed',
  );
  assert.equal(
    normalizeFeedCandidateUrl('https://github.com/opentensor/bittensor'),
    'https://github.com/opentensor/bittensor/releases.atom',
  );
});

test('parseRssOrAtomXml parses RSS 2.0 CDATA items and Atom release entries', () => {
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Official Blog</title>
    <item>
      <title><![CDATA[Mainnet v2 &amp; Staking Upgrade]]></title>
      <link>https://example.com/blog/v2</link>
      <pubDate>Wed, 23 Dec 2026 12:00:00 GMT</pubDate>
      <description><![CDATA[<p>Launching native staking support.</p>]]></description>
    </item>
  </channel></rss>`;
  const rssItems = parseRssOrAtomXml(rss, { defaultSourceLabel: 'Example', defaultChannel: 'blog' });
  assert.equal(rssItems.length, 1);
  assert.equal(rssItems[0].sourceChannel, 'blog');
  assert.equal(rssItems[0].url, 'https://example.com/blog/v2');
  assert.match(rssItems[0].title, /Mainnet v2 & Staking Upgrade/);

  const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Repo Releases</title>
    <entry>
      <title>v3.4.0 Release</title>
      <link rel="alternate" href="https://github.com/org/repo/releases/tag/v3.4.0" />
      <updated>2026-12-24T08:00:00Z</updated>
      <summary>Faster finality and memory fixes.</summary>
    </entry>
  </feed>`;
  const atomItems = parseRssOrAtomXml(atom, { defaultSourceLabel: 'GitHub', defaultChannel: 'github' });
  assert.equal(atomItems.length, 1);
  assert.equal(atomItems[0].sourceChannel, 'github');
  assert.equal(atomItems[0].url, 'https://github.com/org/repo/releases/tag/v3.4.0');
  assert.equal(atomItems[0].publishedIso, '2026-12-24T08:00:00.000Z');
});

test('mapVerifiedGeminiEvents preserves real URL/date from source candidate and rejects hallucinated IDs', () => {
  const candidatesByRawId = new Map([
    [1, {
      rawId: 1,
      publishedIso: '2026-12-24T07:45:00.000Z',
      url: 'https://x.com/HyperliquidX/status/123456',
      sourceChannel: 'x',
      sourceLabel: '@HyperliquidX',
    }],
  ]);

  const validExistingIds = new Set(['evt-old-tree-1']);
  const mapped = mapVerifiedGeminiEvents([
    {
      primary_raw_id: 1,
      replaces_existing_id: 'evt-old-tree-1',
      title: 'Network Upgrade Scheduled',
      content: 'Hyperliquid announced a scheduled 10-minute upgrade.',
      type: 'product',
      sentiment: 'neutral',
      url: 'https://fake-hallucinated.example/evil',
      date: '1999-01-01T00:00:00Z',
    },
    {
      primary_raw_id: 999,
      title: 'Hallucinated Event',
      content: 'Should be rejected because raw_id 999 does not exist.',
      type: 'partnership',
      sentiment: 'bullish',
    },
  ], candidatesByRawId, validExistingIds);

  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].url, 'https://x.com/HyperliquidX/status/123456');
  assert.equal(mapped[0].date, '2026-12-24T07:45:00.000Z');
  assert.equal(mapped[0].sourceChannel, 'x');
  assert.equal(mapped[0].sourceLabel, '@HyperliquidX');
  assert.equal(mapped[0].source, 'ai_sync');
  assert.equal(mapped[0].replacesExistingId, 'evt-old-tree-1');

  const mappedInvalidReplace = mapVerifiedGeminiEvents([
    {
      primary_raw_id: 1,
      replaces_existing_id: 'evt-not-in-db',
      title: 'Network Upgrade Scheduled',
      content: 'Summary.',
      type: 'product',
      sentiment: 'neutral',
    },
  ], candidatesByRawId, validExistingIds);
  assert.equal(mappedInvalidReplace[0].replacesExistingId, '');
});

test('parseGeminiTimelineResponse handles object with empty_note, fenced JSON, and legacy array', () => {
  const emptyObj = parseGeminiTimelineResponse(
    '```json\n{"events":[],"empty_note":"Recent posts from @SuperVerse are mostly promotional hype with no major catalysts."}\n```',
  );
  assert.deepEqual(emptyObj.items, []);
  assert.match(emptyObj.emptyNote, /mostly promotional hype/);

  const populatedObj = parseGeminiTimelineResponse(
    '{"events":[{"primary_raw_id":1,"title":"Test"}],"empty_note":""}',
  );
  assert.equal(populatedObj.items.length, 1);
  assert.equal(populatedObj.emptyNote, '');

  const legacyArr = parseGeminiTimelineResponse('[{"primary_raw_id":2,"title":"Legacy"}]');
  assert.equal(legacyArr.items.length, 1);
  assert.equal(legacyArr.emptyNote, '');

  assert.equal(parseGeminiTimelineResponse('not valid json'), null);
});

test('parseGeminiSummaryResponse parses positioning, longer What->So What bullets, flat fallback, and risk_note', () => {
  const longCatalyst = 'Đạt 5.2M private AI inferences (120B tokens, 730K reqs/tuần) cho thấy traction sử dụng thực tế thay vì chỉ bán ý tưởng AI trên giấy; đây là tín hiệu xây nền sản phẩm dài hạn hỗ trợ narrative hơn là catalyst đẩy giá tức thì, và hiện chưa rõ mức độ tích lũy giá trị trực tiếp về token.';
  const parsedSections = parseGeminiSummaryResponse(
    JSON.stringify({
      outlook: 'mixed',
      headline: 'Sản phẩm có traction thật nhưng cung lưu hành thấp.',
      positioning: 'OpenGradient là hạ tầng AI phi tập trung cung cấp private AI inference và studio tạo video on-chain.',
      sections: {
        catalysts: [longCatalyst],
        orderFlow: ['Spot CVD dương mạnh trong khi Perps âm cho thấy lực hấp thụ thật.'],
        tokenomics: ['Lưu hành 19%, FDV cao', 'Ý thừa thứ hai phải bị cắt'],
        wyckoff: ['Trên Kijun, ATR nén 0.85'],
      },
      risk_note: 'Áp lực pha loãng dài hạn.',
    }),
  );
  assert.equal(parsedSections.outlook, 'mixed');
  assert.match(parsedSections.positioning, /hạ tầng AI phi tập trung/);
  assert.equal(parsedSections.sections.catalysts[0], longCatalyst);
  assert.ok(parsedSections.sections.catalysts[0].length > 260);
  assert.equal(parsedSections.sections.orderFlow.length, 1);
  assert.equal(parsedSections.sections.tokenomics, undefined);
  assert.equal(parsedSections.sections.wyckoff.length, 1);
  assert.equal(parsedSections.riskNote, 'Áp lực pha loãng dài hạn.');

  const parsedFlat = parseGeminiSummaryResponse(
    '{"outlook":"bullish","headline":"Động lượng tích cực.","bullets":["Ý 1","Ý 2"]}',
  );
  assert.equal(parsedFlat.outlook, 'bullish');
  assert.equal(parsedFlat.bullets.length, 2);

  const invalidOutlook = parseGeminiSummaryResponse(
    '{"outlook":"to_the_moon","headline":"Steady progress.","bullets":[]}',
  );
  assert.equal(invalidOutlook.outlook, 'neutral');
  assert.equal(parseGeminiSummaryResponse('{"headline":"","bullets":[]}'), null);
  assert.equal(parseGeminiSummaryResponse('not json'), null);
});

test('callGeminiWithFallback falls back on 429/500-504 and TimeoutError, and returns 504 on final timeout', async () => {
  for (const status of [429, 500, 503, 504]) {
    const called = [];
    const fetchMock = async (url) => {
      called.push(url);
      if (called.length === 1) {
        return {
          ok: false,
          status,
          json: async () => ({ error: { message: `HTTP ${status} failure` } }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }),
      };
    };
    const res = await callGeminiWithFallback({
      models: ['gemini-primary', 'gemini-fallback'],
      prompt: 'hi',
      apiKey: 'test-key',
      fetchImpl: fetchMock,
    });
    assert.equal(res.modelUsed, 'gemini-fallback');
    assert.equal(called.length, 2);
  }

  let timeoutCalls = 0;
  const resTimeoutFallback = await callGeminiWithFallback({
    models: ['gemini-primary', 'gemini-fallback'],
    prompt: 'hi',
    apiKey: 'test-key',
    fetchImpl: async () => {
      timeoutCalls += 1;
      if (timeoutCalls === 1) {
        const err = new Error('timed out');
        err.name = 'TimeoutError';
        throw err;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }),
      };
    },
  });
  assert.equal(resTimeoutFallback.modelUsed, 'gemini-fallback');
  assert.equal(timeoutCalls, 2);

  await assert.rejects(
    () => callGeminiWithFallback({
      models: ['gemini-primary', 'gemini-fallback'],
      prompt: 'hi',
      apiKey: 'test-key',
      fetchImpl: async () => {
        const err = new Error('timed out');
        err.name = 'TimeoutError';
        throw err;
      },
    }),
    (err) => err?.status === 504 && /timed out/i.test(err?.message || ''),
  );
});

test('verifyAiAccess allows owner, maps member quota/cooldown to 429, suspended to 403, and falls back pre-migration', async () => {
  const baseArgs = {
    accessToken: 'jwt-test',
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: 'anon-key',
  };

  // Owner allowed
  const ownerRes = await verifyAiAccess({
    ...baseArgs,
    action: 'sync',
    symbol: 'SOL',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, role: 'owner' }),
    }),
  });
  assert.equal(ownerRes.allowed, true);
  assert.equal(ownerRes.role, 'owner');
  assert.equal(ownerRes.legacyFallback, false);

  // Member hitting quota/cooldown/summary limit -> 429
  for (const code of ['DAILY_LIMIT', 'COIN_COOLDOWN', 'SUMMARY_DAILY_LIMIT']) {
    const res = await verifyAiAccess({
      ...baseArgs,
      action: code === 'SUMMARY_DAILY_LIMIT' ? 'summarize' : 'sync',
      symbol: 'SOL',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ allowed: false, code, message: `Blocked: ${code}` }),
      }),
    });
    assert.equal(res.allowed, false);
    assert.equal(res.status, 429);
    assert.equal(res.code, code);
  }

  // Suspended -> 403
  const suspendedRes = await verifyAiAccess({
    ...baseArgs,
    action: 'sync',
    symbol: 'SOL',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: false, code: 'SUSPENDED', message: 'Account suspended.' }),
    }),
  });
  assert.equal(suspendedRes.allowed, false);
  assert.equal(suspendedRes.status, 403);

  // Missing check_ai_quota falls back to is_watchlist_owner
  const calledUrls = [];
  const fallbackRes = await verifyAiAccess({
    ...baseArgs,
    action: 'sync',
    symbol: 'SOL',
    fetchImpl: async (url) => {
      calledUrls.push(url);
      if (url.includes('check_ai_quota')) {
        return {
          ok: false,
          status: 404,
          json: async () => ({ code: 'PGRST202', message: 'Could not find the function public.check_ai_quota' }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => true,
      };
    },
  });
  assert.equal(fallbackRes.allowed, true);
  assert.equal(fallbackRes.role, 'owner');
  assert.equal(fallbackRes.legacyFallback, true);
  assert.equal(calledUrls.length, 2);
});
