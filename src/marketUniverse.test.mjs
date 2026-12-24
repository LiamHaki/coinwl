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
      { name: 'kPEPE' },
      { name: 'xyz' },
      { name: '@107' },
      { name: 'DELISTED', isDelisted: true },
    ] }],
    [
      // Duplicates existing Binance/HL/alias symbols -> skipped
      { id: 'BTC-USD', base_currency: 'BTC', quote_currency: 'USD', status: 'online' },
      { id: 'HYPE-USD', base_currency: 'HYPE', quote_currency: 'USD', status: 'online' },
      { id: 'PEPE-USD', base_currency: 'PEPE', quote_currency: 'USD', status: 'online' },
      // Excluded USDT & inactive / non-USD(T)
      { id: 'USDT-USD', base_currency: 'USDT', quote_currency: 'USD', status: 'online' },
      { id: 'EURC-EUR', base_currency: 'EURC', quote_currency: 'EUR', status: 'online' },
      { id: 'DEAD-USD', base_currency: 'DEAD', quote_currency: 'USD', status: 'online', trading_disabled: true },
      // Unique Coinbase Spot with both USDT and USD -> prefer USD
      { id: 'AIOZ-USDT', base_currency: 'AIOZ', quote_currency: 'USDT', status: 'online' },
      { id: 'AIOZ-USD', base_currency: 'AIOZ', quote_currency: 'USD', status: 'online' },
      { id: 'TON-USD', base_currency: 'TON', quote_currency: 'USD', status: 'online' },
    ],
  ];
}

test('builds a Binance -> Hyperliquid -> Coinbase catalog, filters inactive pairs, and deduplicates symbols', () => {
  const catalog = buildMarketUniverse(...marketMetadata());

  assert.deepEqual(catalog.map(({ provider, symbol }) => `${provider}:${symbol}`), [
    'binance-spot:BTC',
    'binance-spot:ETH',
    'hyperliquid:HYPE',
    'hyperliquid:KPEPE',
    'hyperliquid:XYZ',
    'coinbase:AIOZ',
    'coinbase:TON',
  ]);
  assert.equal(catalog[0].instrument, 'BTCUSDT');
  assert.equal(catalog[2].instrument, 'HYPE-USD');
  assert.equal(catalog[5].instrument, 'AIOZ-USD');
  assert.equal(catalog[6].exchange, 'Coinbase Spot');
});

test('fetches all three public exchange metadata endpoints, degrades gracefully on Coinbase error, and rejects Binance/HL failures', async () => {
  const requests = [];
  const fetchImplementation = async (url, options) => {
    requests.push({ url, options });
    if (url.includes('binance.com')) return new Response(JSON.stringify(marketMetadata()[0]), { status: 200 });
    if (url.includes('hyperliquid.xyz')) return new Response(JSON.stringify(marketMetadata()[1]), { status: 200 });
    return new Response(JSON.stringify(marketMetadata()[2]), { status: 200 });
  };

  const catalog = await fetchMarketUniverse(fetchImplementation);
  assert.equal(catalog.length, 7);
  assert.equal(requests.length, 3);
  assert.equal(requests.find(({ url }) => url.includes('hyperliquid.xyz')).options.method, 'POST');

  // Coinbase failure should degrade gracefully to Binance + Hyperliquid
  const degraded = await fetchMarketUniverse(async (url) => {
    if (url.includes('coinbase.com')) return new Response('', { status: 503 });
    if (url.includes('binance.com')) return new Response(JSON.stringify(marketMetadata()[0]), { status: 200 });
    return new Response(JSON.stringify(marketMetadata()[1]), { status: 200 });
  });
  assert.equal(degraded.length, 5);

  await assert.rejects(
    fetchMarketUniverse(async (url) => {
      if (url.includes('coinbase.com')) return new Response('[]', { status: 200 });
      return new Response('', { status: 503 });
    }),
    /HTTP 503/,
  );
});
