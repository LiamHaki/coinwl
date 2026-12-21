import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchMarketPrices } from './marketPrices.js';

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

function binanceTicker(symbol) {
  return {
    symbol,
    lastPrice: '101',
    priceChangePercent: '1',
    highPrice: '110',
    lowPrice: '90',
    quoteVolume: '1000',
  };
}

test('batches Binance symbols and makes one Hyperliquid metadata request for the entire group', async () => {
  const coins = Array.from({ length: 101 }, (_, index) => ({
    symbol: `B${index}`,
    instrument: `B${index}USDT`,
    provider: 'binance-spot',
  }));
  coins.push({
    symbol: 'HLONLY',
    instrument: 'HLONLY-USD',
    provider: 'hyperliquid',
  });
  const requests = [];
  const fetchImplementation = async (input, options) => {
    const url = new URL(input);
    requests.push({ url, options });
    if (url.hostname === 'api.binance.com') {
      const symbols = JSON.parse(url.searchParams.get('symbols'));
      return jsonResponse(symbols.map(binanceTicker));
    }
    return jsonResponse([
      { universe: [{ name: 'HLONLY' }] },
      [{ markPx: '10', prevDayPx: '8', dayNtlVlm: '500' }],
    ]);
  };

  const result = await fetchMarketPrices(coins, { fetchImplementation });

  assert.equal(requests.filter(({ url }) => url.hostname === 'api.binance.com').length, 2);
  assert.equal(requests.filter(({ url }) => url.hostname === 'api.hyperliquid.xyz').length, 1);
  assert.ok(requests.filter(({ url }) => url.hostname === 'api.binance.com')
    .every(({ url }) => JSON.parse(url.searchParams.get('symbols')).length <= 100));
  assert.equal(result.prices['B100USDT'].price, 101);
  assert.equal(result.prices['HLONLY-USD'].price, 10);
  assert.equal(result.hasFailures, false);
});

test('reports missing exchange tickers without discarding successful prices', async () => {
  const result = await fetchMarketPrices([
    { symbol: 'BTC', instrument: 'BTCUSDT', provider: 'binance-spot' },
    { symbol: 'MISSING', instrument: 'MISSINGUSDT', provider: 'binance-spot' },
  ], {
    fetchImplementation: async () => jsonResponse([binanceTicker('BTCUSDT')]),
  });

  assert.equal(result.prices.BTCUSDT.price, 101);
  assert.equal(result.hasFailures, true);
});
