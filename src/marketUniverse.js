import { seedCoins } from './data/seedCoins.js';

const BINANCE_EXCHANGE_INFO_URL = 'https://api.binance.com/api/v3/exchangeInfo';
const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info';

function assertExchangePayloads(binanceInfo, hyperliquidInfo) {
  if (!Array.isArray(binanceInfo?.symbols)) {
    throw new Error('Binance returned invalid exchange metadata.');
  }
  if (!Array.isArray(hyperliquidInfo)
    || !Array.isArray(hyperliquidInfo[0]?.universe)) {
    throw new Error('Hyperliquid returned invalid perpetual metadata.');
  }
}

export function buildMarketUniverse(binanceInfo, hyperliquidInfo) {
  assertExchangePayloads(binanceInfo, hyperliquidInfo);

  const knownCoins = new Map(seedCoins.map((coin) => [coin.symbol, coin]));
  const binanceMarkets = new Map();
  for (const pair of binanceInfo.symbols) {
    if (pair.status !== 'TRADING'
      || pair.isSpotTradingAllowed !== true
      || pair.quoteAsset !== 'USDT'
      || !pair.baseAsset
      || !pair.symbol) continue;

    const symbol = String(pair.baseAsset).toUpperCase();
    const knownCoin = knownCoins.get(symbol);
    if (!binanceMarkets.has(symbol)) {
      binanceMarkets.set(symbol, {
        symbol,
        name: knownCoin?.name || symbol,
        instrument: pair.symbol,
        provider: 'binance-spot',
        exchange: 'Binance Spot',
        market_cap_rank: knownCoin?.market_cap_rank ?? null,
      });
    }
  }

  const hyperliquidMarkets = new Map();
  for (const asset of hyperliquidInfo[0].universe) {
    if (!asset?.name || asset.isDelisted === true || String(asset.name).startsWith('@')) continue;
    const symbol = String(asset.name).toUpperCase();
    if (binanceMarkets.has(symbol) || hyperliquidMarkets.has(symbol)) continue;
    hyperliquidMarkets.set(symbol, {
      symbol,
      name: symbol,
      instrument: `${symbol}-USD`,
      provider: 'hyperliquid',
      exchange: 'Hyperliquid Perpetual',
      market_cap_rank: null,
    });
  }

  const sortBySymbol = (left, right) => left.symbol.localeCompare(right.symbol);
  return [
    ...[...binanceMarkets.values()].sort(sortBySymbol),
    ...[...hyperliquidMarkets.values()].sort(sortBySymbol),
  ];
}

export async function fetchMarketUniverse(fetchImplementation = fetch) {
  const [binanceResponse, hyperliquidResponse] = await Promise.all([
    fetchImplementation(BINANCE_EXCHANGE_INFO_URL),
    fetchImplementation(HYPERLIQUID_INFO_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
    }),
  ]);
  if (!binanceResponse.ok) throw new Error(`Binance returned HTTP ${binanceResponse.status}.`);
  if (!hyperliquidResponse.ok) throw new Error(`Hyperliquid returned HTTP ${hyperliquidResponse.status}.`);

  const [binanceInfo, hyperliquidInfo] = await Promise.all([
    binanceResponse.json(),
    hyperliquidResponse.json(),
  ]);
  return buildMarketUniverse(binanceInfo, hyperliquidInfo);
}
