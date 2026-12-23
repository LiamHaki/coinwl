import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractTreeNewsText,
  filterTreeNewsForCoin,
  normalizeSymbol,
  normalizeTreeNewsUrl,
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
  assert.equal(solResults[1].url, 'https://x.com/WuBlockchain/status/3');
  assert.equal(solResults[1].isPrimary, false);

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
  assert.equal(results.length, 35);
  assert.ok(results.some((r) => r.url === 'https://x.com/solana/status/999'));
  // Final list is sorted newest first
  assert.ok(results[0].publishedMs >= results[results.length - 1].publishedMs);
});
