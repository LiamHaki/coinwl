import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyTreeNewsType,
  clearTreeNewsCache,
  fetchTreeNewsForCoin,
  filterTreeNewsItems,
  inferTreeNewsSentiment,
  normalizeTreeNewsUrl,
  normalizeTreeSymbol,
  splitTreeNewsText,
} from './treeNews.js';

const NOW = Date.parse('2026-12-23T08:00:00.000Z');
const HOUR = 60 * 60 * 1000;

test('normalizeTreeSymbol and normalizeTreeNewsUrl handle edge cases', () => {
  assert.equal(normalizeTreeSymbol('kpepe'), 'PEPE');
  assert.equal(normalizeTreeSymbol('1000SHIB'), 'SHIB');
  assert.equal(normalizeTreeSymbol('sol'), 'SOL');

  assert.equal(
    normalizeTreeNewsUrl('https://x.com/WuBlockchain/status/123#'),
    'https://x.com/WuBlockchain/status/123',
  );
  assert.equal(normalizeTreeNewsUrl('javascript:alert(1)'), '');
  assert.equal(normalizeTreeNewsUrl(''), '');
});

test('splitTreeNewsText prefers English translation, splits multiline tweets, and splits long text', () => {
  const korean = splitTreeNewsText({
    title: '디아(DIA) 신규 거래지원 안내',
    en: 'Information on new transaction support for DIA',
  });
  assert.equal(korean.title, 'Information on new transaction support for DIA');
  assert.equal(korean.content, '');

  const multiline = splitTreeNewsText({
    title: 'Wu Blockchain (@WuBlockchain): Uniswap Processed $690B in 2026\n\nUniswap recorded record annual volume across EVM and Solana.',
  });
  assert.equal(multiline.title, 'Wu Blockchain (@WuBlockchain): Uniswap Processed $690B in 2026');
  assert.match(multiline.content, /record annual volume/);

  const longSingle = splitTreeNewsText({
    title: 'Solana Foundation publishes a detailed validator roadmap for 2027. Firedancer and new consensus upgrades will deploy in phased mainnet releases over the coming quarters.',
  });
  assert.ok(longSingle.title.length <= 125);
  assert.ok(longSingle.content.length > 0);
});

test('classifyTreeNewsType maps sources and keywords to timeline filter categories', () => {
  assert.equal(classifyTreeNewsType({ source: 'Upbit' }, 'New listing for DIA'), 'listing');
  assert.equal(classifyTreeNewsType({ source: 'Proposals' }, 'Zcash soft fork proposal'), 'protocol');
  assert.equal(classifyTreeNewsType({ source: 'usGov' }, 'FTC clears acquisition'), 'macro');
  assert.equal(classifyTreeNewsType({ source: 'Bloomberg' }, 'China tariff announcement'), 'macro');
  assert.equal(classifyTreeNewsType({ source: 'Blogs' }, 'Quarterly token burn completed'), 'tokenomics');
  assert.equal(classifyTreeNewsType({ source: 'Twitter' }, 'Founder shares thoughts on roadmap'), 'social_hype');
});

test('inferTreeNewsSentiment uses impact/reaction percentage thresholds', () => {
  assert.equal(inferTreeNewsSentiment({ impact: { pct: 2.1 } }), 'bullish');
  assert.equal(inferTreeNewsSentiment({ reaction: { pct: -1.8 } }), 'bearish');
  assert.equal(inferTreeNewsSentiment({ impact: { pct: 0.4 } }), 'neutral');
  assert.equal(inferTreeNewsSentiment({}), 'neutral');
});

test('filterTreeNewsItems filters duplicates, emoji tweets, noise, and unrelated BNB Binance notices', () => {
  const items = [
    {
      _id: 'upbit1',
      title: '솔라나(SOL) 입출금 안내',
      en: 'Notice on Solana (SOL) network upgrade and temporary deposit pause',
      source: 'Upbit',
      url: 'https://upbit.com/service_center/notice?id=1',
      time: NOW - 2 * HOUR,
      symbols: ['SOL_USDT'],
      suggestions: [{ coin: 'SOL', found: ['SOL'] }],
      importance: 8.2,
      impact: { pct: 2.3 },
    },
    {
      _id: 'dup1',
      title: 'Notice on Solana (SOL) network upgrade and temporary deposit pause',
      source: 'Twitter',
      url: 'https://x.com/example/status/1#',
      time: NOW - HOUR,
      suggestions: [{ coin: 'SOL', found: ['SOL'] }],
      repeatOf: 'upbit1',
      importance: 9.5,
    },
    {
      _id: 'emoji1',
      title: 'Elon Musk (@elonmusk): ❤️',
      source: 'Twitter',
      url: 'https://x.com/elonmusk/status/2#',
      time: NOW - HOUR,
      suggestions: [{ coin: 'SOL', found: ['SOL'] }],
      importance: 5,
    },
    {
      _id: 'noise1',
      title: 'Solana price prediction: will SOL hit $500 this month?',
      source: 'Blogs',
      url: 'https://example.com/pred',
      time: NOW - HOUR,
      suggestions: [{ coin: 'SOL', found: ['Solana'] }],
      importance: 4,
    },
    {
      _id: 'mon1',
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
    {
      _id: 'bnb1',
      title: 'BNB Chain completes quarterly BNB auto-burn removing 1.5M tokens',
      source: 'Blogs',
      sourceName: 'THE BLOCK',
      url: 'https://www.theblock.co/bnb-burn',
      time: NOW - 4 * HOUR,
      suggestions: [{ coin: 'BNB', found: ['BNB'] }],
      importance: 6.5,
      impact: { pct: -2.0 },
    },
  ];

  const sol = filterTreeNewsItems(items, { symbol: 'SOL', name: 'Solana', nowMs: NOW });
  assert.equal(sol.length, 1);
  assert.equal(sol[0].id, 'tree_upbit1');
  assert.equal(sol[0].type, 'listing');
  assert.equal(sol[0].sentiment, 'bullish');
  assert.equal(sol[0].source, 'tree_news');
  assert.equal(sol[0].sourceLabel, 'Upbit');

  const bnb = filterTreeNewsItems(items, { symbol: 'BNB', name: 'BNB', nowMs: NOW });
  assert.equal(bnb.length, 1);
  assert.equal(bnb[0].type, 'tokenomics');
  assert.equal(bnb[0].sentiment, 'bearish');
  assert.equal(bnb[0].sourceLabel, 'THE BLOCK');
});

test('fetchTreeNewsForCoin caches feed across calls and bypasses cache on forceRefresh', async () => {
  clearTreeNewsCache();
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return {
      ok: true,
      async json() {
        return [
          {
            _id: `item_${calls}`,
            title: 'Solana Foundation releases major Firedancer validator update for mainnet',
            source: 'Twitter',
            url: 'https://x.com/solana/status/1#',
            time: Date.now() - 60_000,
            suggestions: [{ coin: 'SOL', found: ['Solana'] }],
            importance: 8,
          },
        ];
      },
    };
  };

  const first = await fetchTreeNewsForCoin({ symbol: 'SOL', name: 'Solana', fetchImplementation: mockFetch });
  const second = await fetchTreeNewsForCoin({ symbol: 'SOL', name: 'Solana', fetchImplementation: mockFetch });
  assert.equal(calls, 1);
  assert.equal(first[0].id, 'tree_item_1');
  assert.equal(second[0].id, 'tree_item_1');

  const refreshed = await fetchTreeNewsForCoin({
    symbol: 'SOL',
    name: 'Solana',
    forceRefresh: true,
    fetchImplementation: mockFetch,
  });
  assert.equal(calls, 2);
  assert.equal(refreshed[0].id, 'tree_item_2');
});

test('filterTreeNewsItems avoids matching ordinary English words for ticker SUPER and keeps real matches', () => {
  const items = [
    {
      _id: 'elon1',
      title: 'Elon Musk (@elonmusk): Digital super intelligence will exceed almost all humans in 2027',
      source: 'Twitter',
      url: 'https://x.com/elonmusk/status/1',
      time: NOW - HOUR,
    },
    {
      _id: 'elon2',
      title: 'Elon Musk (@elonmusk): Catching Super Heavy booster on the tower today',
      source: 'Twitter',
      url: 'https://x.com/elonmusk/status/2',
      time: NOW - 2 * HOUR,
    },
    {
      _id: 'vit1',
      title: 'vitalik.eth (@VitalikButerin): Even if you could super-optimize the obfuscation protocol here',
      source: 'Twitter',
      url: 'https://x.com/VitalikButerin/status/3',
      time: NOW - 3 * HOUR,
    },
    {
      _id: 'real1',
      title: 'SuperVerse launches a new gaming integration supporting $SUPER staking rewards',
      source: 'Twitter',
      url: 'https://x.com/SuperVerse/status/4',
      time: NOW - 4 * HOUR,
    },
    {
      _id: 'real2',
      title: 'Upbit announces trading support for SUPER on KRW market',
      source: 'Upbit',
      url: 'https://upbit.com/notice/5',
      time: NOW - 5 * HOUR,
    },
  ];

  const results = filterTreeNewsItems(items, { symbol: 'SUPER', name: 'SUPER', nowMs: NOW });
  assert.equal(results.length, 2);
  assert.ok(results.some((r) => r.id === 'tree_real1'));
  assert.ok(results.some((r) => r.id === 'tree_real2'));
});
