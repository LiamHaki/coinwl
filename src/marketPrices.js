const BINANCE_SPOT_API = 'https://api.binance.com/api/v3';
const BINANCE_FUTURES_API = 'https://fapi.binance.com/fapi/v1';
const HYPERLIQUID_INFO_API = 'https://api.hyperliquid.xyz/info';
const COINBASE_EXCHANGE_API = 'https://api.exchange.coinbase.com';
const BINANCE_BATCH_SIZE = 100;

async function fetchJson(url, options, fetchImplementation) {
  const response = await fetchImplementation(url, options);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function normalizeTicker(price, change, high, low, volume) {
  return {
    price: Number(price),
    change: Number(change),
    high: Number(high),
    low: Number(low),
    volume: Number(volume),
  };
}

function toTicker(ticker) {
  return normalizeTicker(
    ticker.lastPrice,
    ticker.priceChangePercent,
    ticker.highPrice,
    ticker.lowPrice,
    ticker.quoteVolume,
  );
}

async function fetchBinancePrices(coins, provider, fetchImplementation) {
  const api = provider === 'binance-spot' ? BINANCE_SPOT_API : BINANCE_FUTURES_API;
  const batches = [];
  for (let offset = 0; offset < coins.length; offset += BINANCE_BATCH_SIZE) {
    batches.push(coins.slice(offset, offset + BINANCE_BATCH_SIZE));
  }
  const tickersByBatch = await Promise.all(batches.map((batch) => fetchJson(`${api}/ticker/24hr?${new URLSearchParams({
      symbols: JSON.stringify(batch.map((coin) => coin.instrument)),
    })}`, undefined, fetchImplementation)));
  if (tickersByBatch.some((tickers) => !Array.isArray(tickers))) {
    throw new Error(`${provider} returned invalid ticker data.`);
  }
  const entries = tickersByBatch.flatMap((tickers) => (
    tickers.map((ticker) => [ticker.symbol, toTicker(ticker)])
  ));
  const prices = Object.fromEntries(entries);
  const hasMissingTickers = coins.some((coin) => !prices[coin.instrument]);
  return { entries, hasFailures: hasMissingTickers };
}

async function fetchHyperliquidPrices(coins, fetchImplementation) {
  const [metadata, contexts] = await fetchJson(HYPERLIQUID_INFO_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
  }, fetchImplementation);
  if (!Array.isArray(metadata?.universe) || !Array.isArray(contexts)) {
    throw new Error('Hyperliquid returned invalid ticker data.');
  }

  const contextBySymbol = new Map(metadata.universe.map((asset, index) => [
    String(asset.name).toUpperCase(),
    contexts[index],
  ]));
  const entries = [];
  let hasFailures = false;
  for (const coin of coins) {
    const context = contextBySymbol.get(coin.symbol.toUpperCase());
    if (!context) {
      hasFailures = true;
      console.error(`Hyperliquid did not return ticker data for ${coin.symbol}.`);
      continue;
    }
    const price = Number(context.markPx);
    const previousPrice = Number(context.prevDayPx);
    entries.push([coin.instrument, normalizeTicker(
      price,
      Number.isFinite(previousPrice) && previousPrice !== 0
        ? ((price - previousPrice) / previousPrice) * 100
        : NaN,
      NaN,
      NaN,
      context.dayNtlVlm,
    )]);
  }
  return { entries, hasFailures };
}

async function fetchCoinbasePrices(coins, fetchImplementation) {
  const statsMap = await fetchJson(
    `${COINBASE_EXCHANGE_API}/products/stats`,
    undefined,
    fetchImplementation,
  );
  if (!statsMap || typeof statsMap !== 'object' || Array.isArray(statsMap)) {
    throw new Error('Coinbase returned invalid stats data.');
  }

  const entries = [];
  let hasFailures = false;
  for (const coin of coins) {
    const s = statsMap[coin.instrument]?.stats_24hour;
    if (!s || s.last === undefined || s.last === null) {
      hasFailures = true;
      continue;
    }
    const price = Number(s.last);
    const open = Number(s.open);
    const change = Number.isFinite(open) && open > 0 ? ((price - open) / open) * 100 : NaN;
    entries.push([coin.instrument, normalizeTicker(
      price,
      change,
      s.high,
      s.low,
      Number(s.volume) * price,
    )]);
  }
  return { entries, hasFailures };
}

async function fetchIndividualMarketPrice(market, fetchImplementation) {
  if (market.provider === 'okx') {
    const result = await fetchJson(
      `https://www.okx.com/api/v5/market/ticker?instId=${market.instrument}`,
      undefined,
      fetchImplementation,
    );
    const ticker = result.data?.[0];
    if (result.code !== '0' || !ticker) throw new Error('OKX did not return a ticker');
    const price = Number(ticker.last);
    const open = Number(ticker.open24h);
    return normalizeTicker(
      price,
      ((price - open) / open) * 100,
      ticker.high24h,
      ticker.low24h,
      Number(ticker.vol24h) * price,
    );
  }

  throw new Error(`Unsupported ticker provider: ${market.provider}`);
}

export async function fetchMarketPrices(coins, { fetchImplementation = fetch } = {}) {
  const groupedCoins = new Map();
  for (const coin of coins) {
    const group = groupedCoins.get(coin.provider) || [];
    group.push(coin);
    groupedCoins.set(coin.provider, group);
  }

  const results = [];
  let hasFailures = false;
  const batchProviders = ['binance-spot', 'binance-futures'];
  const batchResults = await Promise.all(batchProviders.map(async (provider) => {
    const markets = groupedCoins.get(provider) || [];
    if (!markets.length) return null;
    try {
      return await fetchBinancePrices(markets, provider, fetchImplementation);
    } catch (error) {
      console.error(`Unable to refresh ${provider} tickers:`, error);
      return { entries: [], hasFailures: true };
    }
  }));
  for (const batch of batchResults.filter(Boolean)) {
    results.push(...batch.entries);
    if (batch.hasFailures) hasFailures = true;
  }

  const hyperliquidMarkets = groupedCoins.get('hyperliquid') || [];
  if (hyperliquidMarkets.length) {
    try {
      const batch = await fetchHyperliquidPrices(hyperliquidMarkets, fetchImplementation);
      results.push(...batch.entries);
      hasFailures ||= batch.hasFailures;
    } catch (error) {
      console.error('Unable to refresh Hyperliquid tickers:', error);
      hasFailures = true;
    }
  }

  const coinbaseMarkets = groupedCoins.get('coinbase') || [];
  if (coinbaseMarkets.length) {
    try {
      const batch = await fetchCoinbasePrices(coinbaseMarkets, fetchImplementation);
      results.push(...batch.entries);
      hasFailures ||= batch.hasFailures;
    } catch (error) {
      console.error('Unable to refresh Coinbase tickers:', error);
      hasFailures = true;
    }
  }

  const individualMarkets = coins.filter(
    (coin) => !batchProviders.includes(coin.provider)
      && coin.provider !== 'hyperliquid'
      && coin.provider !== 'coinbase',
  );
  const individualResults = await Promise.all(individualMarkets.map(async (market) => {
    try {
      return [market.instrument, await fetchIndividualMarketPrice(market, fetchImplementation)];
    } catch (error) {
      console.error(`Unable to refresh ${market.exchange} ticker for ${market.instrument}:`, error);
      hasFailures = true;
      return null;
    }
  }));
  results.push(...individualResults.filter(Boolean));

  return {
    prices: Object.fromEntries(results),
    hasFailures,
  };
}
