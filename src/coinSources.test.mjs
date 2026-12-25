import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultCoinSources,
  coinSourcesToMetadata,
  didXHandlesChange,
  extractXHandle,
  normalizeSourceUrls,
  normalizeXHandles,
  pickMaxTweetId,
} from './coinSources.js';

test('extractXHandle parses plain handles, @handles, and X/Twitter URLs', () => {
  assert.equal(extractXHandle('@HyperliquidX'), 'HyperliquidX');
  assert.equal(extractXHandle('https://x.com/chameleon_jeff'), 'chameleon_jeff');
  assert.equal(extractXHandle('https://twitter.com/opentensor?lang=en'), 'opentensor');
  assert.equal(extractXHandle('https://x.com/i/events/12345'), '');
  assert.equal(extractXHandle('https://x.com/search?q=BTC'), '');
  assert.equal(extractXHandle('not a valid handle!'), '');
});

test('normalizeXHandles deduplicates case-insensitively and splits delimiters', () => {
  assert.deepEqual(
    normalizeXHandles('@HyperliquidX, hyperliquidx\nhttps://x.com/chameleon_jeff; invalid!'),
    ['HyperliquidX', 'chameleon_jeff'],
  );
});

test('normalizeSourceUrls validates http(s) URLs and deduplicates trailing slashes', () => {
  assert.deepEqual(
    normalizeSourceUrls('https://medium.com/@project/\nhttps://medium.com/@project\njavascript:alert(1)\nhttps://project.substack.com'),
    ['https://medium.com/@project/', 'https://project.substack.com/'],
  );
});

test('buildDefaultCoinSources derives initial values from coin metadata', () => {
  const defaults = buildDefaultCoinSources('kpepe', {
    twitter: 'https://twitter.com/pepecoineth',
    website: 'https://www.pepe.vip/',
    github: 'https://github.com/pepecoin/pepe',
    whitepaper: 'https://docs.pepe.vip',
  });
  assert.equal(defaults.symbol, 'PEPE');
  assert.deepEqual(defaults.x_handles, ['pepecoineth']);
  assert.equal(defaults.website_url, 'https://www.pepe.vip/');
  assert.equal(defaults.github_url, 'https://github.com/pepecoin/pepe');
  assert.equal(defaults.docs_url, 'https://docs.pepe.vip/');
  assert.equal(defaults.timeline_synced_at, null);
});

test('didXHandlesChange ignores casing and ordering but detects added/removed handles', () => {
  assert.equal(
    didXHandlesChange(['PumpDotFun', 'a1lon9'], ['@a1lon9', 'pumpdotfun']),
    false,
  );
  assert.equal(
    didXHandlesChange(['pumpdotfun'], ['pumpdotfun', 'a1lon9']),
    true,
  );
  assert.equal(
    didXHandlesChange(['pumpdotfun', 'a1lon9'], ['pumpdotfun']),
    true,
  );
});

test('pickMaxTweetId compares 19-digit Snowflake IDs safely', () => {
  assert.equal(
    pickMaxTweetId('1900000000000000100', '1900000000000000999'),
    '1900000000000000999',
  );
  assert.equal(pickMaxTweetId('1900000000000000999', ''), '1900000000000000999');
  assert.equal(pickMaxTweetId('abc', '123'), '');
});

test('coinSourcesToMetadata maps DB row and extra_links into CoinDetailPage metadata', () => {
  const meta = coinSourcesToMetadata({
    symbol: 'ARB',
    x_handles: ['arbitrum', 'offchainlabs'],
    website_url: 'https://arbitrum.io/',
    github_url: 'https://github.com/OffchainLabs/nitro',
    docs_url: 'https://docs.arbitrum.io/',
    extra_links: {
      explorer_url: 'https://arbiscan.io/token/0x912ce59144191c1204e64559fe8253a0e49e6548',
      reddit_url: 'https://www.reddit.com/r/arbitrum',
      description: 'Layer 2 scaling solution for Ethereum.',
      contracts: [{ chain: 'arbitrum', address: '0x912ce59144191c1204e64559fe8253a0e49e6548' }],
    },
  }, 'Arbitrum');

  assert.equal(meta.fromDatabase, true);
  assert.equal(meta.name, 'Arbitrum');
  assert.equal(meta.twitter, 'https://x.com/arbitrum');
  assert.equal(meta.website, 'https://arbitrum.io/');
  assert.equal(meta.github, 'https://github.com/OffchainLabs/nitro');
  assert.equal(meta.whitepaper, 'https://docs.arbitrum.io/');
  assert.equal(meta.explorer, 'https://arbiscan.io/token/0x912ce59144191c1204e64559fe8253a0e49e6548');
  assert.equal(meta.reddit, 'https://www.reddit.com/r/arbitrum');
  assert.equal(meta.contracts.length, 1);
  assert.equal(coinSourcesToMetadata({ symbol: 'EMPTY', x_handles: [], extra_links: {} }), null);
});
