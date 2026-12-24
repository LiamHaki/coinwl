import { seedCoins } from './data/seedCoins.js';

const BINANCE_EXCHANGE_INFO_URL = 'https://api.binance.com/api/v3/exchangeInfo';
const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info';
const COINBASE_PRODUCTS_URL = 'https://api.exchange.coinbase.com/products';

function assertExchangePayloads(binanceInfo, hyperliquidInfo) {
  if (!Array.isArray(binanceInfo?.symbols)) {
    throw new Error('Binance returned invalid exchange metadata.');
  }
  if (!Array.isArray(hyperliquidInfo)
    || !Array.isArray(hyperliquidInfo[0]?.universe)) {
    throw new Error('Hyperliquid returned invalid perpetual metadata.');
  }
}

function addSymbolWithAliases(set, rawSymbol) {
  const upper = String(rawSymbol || '').trim().toUpperCase();
  if (!upper) return;
  set.add(upper);
  if (/^K[A-Z]{2,}$/.test(upper)) set.add(upper.slice(1));
  if (/^1000[A-Z0-9]+$/.test(upper)) set.add(upper.slice(4));
}

export function buildMarketUniverse(binanceInfo, hyperliquidInfo, coinbaseProducts = []) {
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

  const existingSymbols = new Set();
  for (const symbol of binanceMarkets.keys()) addSymbolWithAliases(existingSymbols, symbol);
  for (const symbol of hyperliquidMarkets.keys()) addSymbolWithAliases(existingSymbols, symbol);

  const coinbasePairsByBase = new Map();
  if (Array.isArray(coinbaseProducts)) {
    for (const pair of coinbaseProducts) {
      if (!pair
        || pair.status !== 'online'
        || pair.trading_disabled
        || pair.cancel_only
        || pair.limit_only
        || pair.post_only
        || pair.auction_mode
        || !pair.base_currency
        || !pair.id) continue;

      const quote = String(pair.quote_currency || '').toUpperCase();
      if (quote !== 'USD' && quote !== 'USDT') continue;

      const symbol = String(pair.base_currency).trim().toUpperCase();
      if (!symbol || symbol === 'USDT' || existingSymbols.has(symbol)) continue;

      const prev = coinbasePairsByBase.get(symbol);
      if (!prev || (prev.quote_currency !== 'USD' && quote === 'USD')) {
        coinbasePairsByBase.set(symbol, pair);
      }
    }
  }

  const coinbaseMarkets = [...coinbasePairsByBase.entries()].map(([symbol, pair]) => {
    const knownCoin = knownCoins.get(symbol);
    return {
      symbol,
      name: knownCoin?.name || symbol,
      instrument: pair.id,
      provider: 'coinbase',
      exchange: 'Coinbase Spot',
      market_cap_rank: knownCoin?.market_cap_rank ?? null,
    };
  });

  const sortBySymbol = (left, right) => left.symbol.localeCompare(right.symbol);
  return [
    ...[...binanceMarkets.values()].sort(sortBySymbol),
    ...[...hyperliquidMarkets.values()].sort(sortBySymbol),
    ...coinbaseMarkets.sort(sortBySymbol),
  ];
}

export async function fetchMarketUniverse(fetchImplementation = fetch) {
  const coinbasePromise = fetchImplementation(COINBASE_PRODUCTS_URL)
    .then(async (response) => {
      if (!response.ok) {
        console.warn(`Coinbase products HTTP ${response.status}; continuing with Binance and Hyperliquid.`);
        return [];
      }
      const data = await response.json();
      return Array.isArray(data) ? data : [];
    })
    .catch((error) => {
      console.warn('Coinbase products fetch failed; continuing with Binance and Hyperliquid:', error?.message || error);
      return [];
    });

  const [binanceResponse, hyperliquidResponse, coinbaseProducts] = await Promise.all([
    fetchImplementation(BINANCE_EXCHANGE_INFO_URL),
    fetchImplementation(HYPERLIQUID_INFO_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
    }),
    coinbasePromise,
  ]);
  if (!binanceResponse.ok) throw new Error(`Binance returned HTTP ${binanceResponse.status}.`);
  if (!hyperliquidResponse.ok) throw new Error(`Hyperliquid returned HTTP ${hyperliquidResponse.status}.`);

  const [binanceInfo, hyperliquidInfo] = await Promise.all([
    binanceResponse.json(),
    hyperliquidResponse.json(),
  ]);
  return buildMarketUniverse(binanceInfo, hyperliquidInfo, coinbaseProducts);
}
