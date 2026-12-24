import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fetchMarketCaps,
  getCoinMarketCap,
  getCoinMarketStats,
  normalizeMarketCapSymbol,
} from './marketCaps.js';

test('normalizeMarketCapSymbol strips Hyperliquid k and Binance 1000 prefixes safely', () => {
  assert.equal(normalizeMarketCapSymbol('kPEPE'), 'PEPE');
  assert.equal(normalizeMarketCapSymbol('1000SATS'), 'SATS');
  assert.equal(normalizeMarketCapSymbol('KAITO'), 'KAITO');
  assert.equal(normalizeMarketCapSymbol('btc'), 'BTC');
});

test('getCoinMarketCap resolves direct symbols and prefixed aliases', () => {
  const caps = { BTC: 950_000_000_000, PEPE: 4_000_000_000, SATS: 500_000_000, KAITO: 200_000_000 };
  assert.equal(getCoinMarketCap('BTC', caps), 950_000_000_000);
  assert.equal(getCoinMarketCap('kPEPE', caps), 4_000_000_000);
  assert.equal(getCoinMarketCap('1000SATS', caps), 500_000_000);
  assert.equal(getCoinMarketCap('KAITO', caps), 200_000_000);
  assert.equal(getCoinMarketCap('UNKNOWN', caps), null);
});

test('fetchMarketCaps prefers canonical lower rank on duplicate symbols', async () => {
  const caps = await fetchMarketCaps({
    bypassCache: true,
    fetchImplementation: async () => ({
      ok: true,
      json: async () => [
        { symbol: 'BTC', rank: 999, quotes: { USD: { market_cap: 123 } } },
        { symbol: 'BTC', rank: 1, quotes: { USD: { market_cap: 950_000_000_000 } } },
        { symbol: 'ETH', rank: 2, quotes: { USD: { market_cap: 185_000_000_000 } } },
        { symbol: 'ZERO', rank: 500, quotes: { USD: { market_cap: 0 } } },
      ],
    }),
  });
  assert.equal(caps.BTC, 950_000_000_000);
  assert.equal(caps.ETH, 185_000_000_000);
  assert.equal(caps.ZERO, undefined);
});

test('fetchMarketCaps falls back to CoinGecko when CoinPaprika fails', async () => {
  const calls = [];
  const caps = await fetchMarketCaps({
    bypassCache: true,
    fetchImplementation: async (url) => {
      calls.push(url);
      if (url.includes('coinpaprika')) {
        return { ok: false, status: 500 };
      }
      return {
        ok: true,
        json: async () => [
          { symbol: 'btc', market_cap: 940_000_000_000 },
          { symbol: 'btc', market_cap: 100 },
          { symbol: 'sol', market_cap: 35_000_000_000 },
        ],
      };
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(caps.BTC, 940_000_000_000);
  assert.equal(caps.SOL, 35_000_000_000);
});

test('getCoinMarketStats exposes FDV, supply, rank, and 24h market cap change from CoinPaprika rows', async () => {
  await fetchMarketCaps({
    bypassCache: true,
    fetchImplementation: async () => ({
      ok: true,
      json: async () => [
        {
          symbol: 'SENT',
          rank: 120,
          total_supply: 34_360_000_000,
          max_supply: 34_360_000_000,
          quotes: {
            USD: {
              price: 0.0281912,
              market_cap: 204_050_000,
              market_cap_change_24h: 3.35,
              percent_change_7d: 12.4,
            },
          },
        },
      ],
    }),
  });

  const stats = getCoinMarketStats('SENT');
  assert.ok(stats);
  assert.equal(stats.rank, 120);
  assert.equal(stats.marketCap, 204_050_000);
  assert.equal(stats.marketCapChange24h, 3.35);
  assert.equal(stats.change7d, 12.4);
  assert.equal(stats.maxSupply, 34_360_000_000);
  assert.equal(stats.totalSupply, 34_360_000_000);
  assert.ok(stats.circulatingSupply > 7_000_000_000 && stats.circulatingSupply < 7_500_000_000);
  assert.ok(stats.fdv > 960_000_000 && stats.fdv < 975_000_000);
});
