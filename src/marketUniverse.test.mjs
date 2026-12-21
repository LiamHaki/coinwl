import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMarketUniverse, fetchMarketUniverse } from './marketUniverse.js';

function marketMetadata() {
  return [
    {
      symbols: [
        { baseAsset: 'BTC', quoteAsset: 'USDT', symbol: 'BTCUSDT', status: 'TRADING', isSpotTradingAllowed: true },
        { baseAsset: 'ETH', quoteAsset: 'USDT', symbol: 'ETHUSDT', status: 'TRADING', isSpotTradingAllowed: true },
        { baseAsset: 'NOPE', quoteAsset: 'USDT', symbol: 'NOPEUSDT', status: 'BREAK', isSpotTradingAllowed: true },
        { baseAsset: 'ALT', quoteAsset: 'USDC', symbol: 'ALTUSDC', status: 'TRADING', isSpotTradingAllowed: true },
        { baseAsset: 'MARGIN', quoteAsset: 'USDT', symbol: 'MARGINUSDT', status: 'TRADING', isSpotTradingAllowed: false },
      ],
    },
    [{ universe: [
      { name: 'BTC' },
      { name: 'ETH' },
      { name: 'HYPE' },
      { name: 'xyz' },
      { name: '@107' },
      { name: 'DELISTED', isDelisted: true },
    ] }],
  ];
}

test('builds a Binance-first catalog, filters inactive pairs, and deduplicates symbols', () => {
  const catalog = buildMarketUniverse(...marketMetadata());

  assert.deepEqual(catalog.map(({ provider, symbol }) => `${provider}:${symbol}`), [
    'binance-spot:BTC',
    'binance-spot:ETH',
    'hyperliquid:HYPE',
    'hyperliquid:XYZ',
  ]);
  assert.equal(catalog[0].instrument, 'BTCUSDT');
  assert.equal(catalog[2].instrument, 'HYPE-USD');
});

test('fetches both public exchange metadata endpoints and rejects HTTP failures', async () => {
  const requests = [];
  const fetchImplementation = async (url, options) => {
    requests.push({ url, options });
    const payload = url.includes('binance.com')
      ? marketMetadata()[0]
      : marketMetadata()[1];
    return new Response(JSON.stringify(payload), { status: 200 });
  };

  const catalog = await fetchMarketUniverse(fetchImplementation);

  assert.equal(catalog.length, 4);
  assert.equal(requests.length, 2);
  assert.equal(requests.find(({ url }) => url.includes('hyperliquid.xyz')).options.method, 'POST');
  await assert.rejects(
    fetchMarketUniverse(async () => new Response('', { status: 503 })),
    /HTTP 503/,
  );
});
