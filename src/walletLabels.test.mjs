import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyWalletLabel,
  hasCommunityLabelDataset,
  loadWalletLabels,
  resolveWalletLabel,
} from './walletLabels.js';

test('maps supported EVM chains to community label datasets', () => {
  assert.equal(hasCommunityLabelDataset('ethereum'), true);
  assert.equal(hasCommunityLabelDataset('arbitrum'), true);
  assert.equal(hasCommunityLabelDataset('bsc'), true);
  assert.equal(hasCommunityLabelDataset('polygon'), true);
  assert.equal(hasCommunityLabelDataset('optimism'), true);
  assert.equal(hasCommunityLabelDataset('avalanche'), true);
  assert.equal(hasCommunityLabelDataset('solana'), false);
  assert.equal(hasCommunityLabelDataset('base'), false);
});

test('classifies wallet labels into color categories accurately', () => {
  assert.equal(classifyWalletLabel('Binance 14', ['binance']), 'cex');
  assert.equal(classifyWalletLabel('Coinbase 10', ['coinbase']), 'cex');
  assert.equal(classifyWalletLabel('Wintermute', ['market-maker']), 'mm');
  assert.equal(classifyWalletLabel('Hyperliquid: Bridge', ['bridge']), 'bridge');
  assert.equal(classifyWalletLabel('Uniswap V3: Pool', ['dex']), 'dex');
  assert.equal(classifyWalletLabel('Tether: Treasury', ['treasury']), 'treasury');
  assert.equal(classifyWalletLabel('Null: 0x00...dEaD', ['burn']), 'burn');
  assert.equal(classifyWalletLabel('Random Entity', []), 'default');
});

test('resolves labels with curated priority, then community map, then API label', () => {
  const map = {
    '0x28c6c06298d514db089934071355e5743bf21d60': { name: 'Binance 14', labels: ['binance'] },
    '0x1111111111111111111111111111111111111111': { name: 'Community Label', labels: ['dex'] },
  };

  // Curated address always wins
  const curated = resolveWalletLabel('0x2DF1c51E09aecf9cacB7bc98cb1742757f163dF7', 'API Name', map);
  assert.equal(curated.name, 'Hyperliquid: Bridge');
  assert.equal(curated.category, 'bridge');
  assert.equal(curated.source, 'curated');

  // Community dump fills missing API label
  const community = resolveWalletLabel('0x28C6c06298d514dB089934071355E5743bf21d60', '', map);
  assert.equal(community.name, 'Binance 14');
  assert.equal(community.category, 'cex');
  assert.equal(community.source, 'community');

  // Falls back to API label if unknown
  const apiOnly = resolveWalletLabel('0x2222222222222222222222222222222222222222', 'OKX Hot Wallet', map);
  assert.equal(apiOnly.name, 'OKX Hot Wallet');
  assert.equal(apiOnly.category, 'cex');
  assert.equal(apiOnly.source, 'api');

  // Returns null if unlabeled everywhere
  assert.equal(resolveWalletLabel('0x3333333333333333333333333333333333333333', '', map), null);
});

test('loadWalletLabels fetches and normalizes jsDelivr JSON with fallback on failure', async () => {
  const result = await loadWalletLabels('polygon', {
    fetchImplementation: async () => ({
      ok: true,
      json: async () => ({
        '0xAbCdEf0000000000000000000000000000000001': { name: 'QuickSwap: Router', labels: ['dex'] },
      }),
    }),
  });
  assert.equal(result.count, 1);
  assert.equal(result.source, 'brianleect/polygonscan');
  assert.equal(result.map['0xabcdef0000000000000000000000000000000001'].name, 'QuickSwap: Router');

  // Fallback for unsupported chain
  const unsupported = await loadWalletLabels('base');
  assert.equal(unsupported.count, 0);
  assert.equal(unsupported.source, 'curated');
});
