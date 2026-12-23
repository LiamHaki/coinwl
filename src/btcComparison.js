export const BTC_BENCHMARK_MARKET = {
  provider: 'binance-spot',
  instrument: 'BTCUSDT',
  symbol: 'BTC',
  name: 'Bitcoin',
  exchange: 'Binance Spot',
};

export const VS_BTC_RANGES = [
  { id: '7d', label: '7D', timeframeId: '1h', windowDays: 7, isDaily: false },
  { id: '30d', label: '30D', timeframeId: '1d', windowDays: 30, isDaily: true },
  { id: '90d', label: '90D', timeframeId: '1d', windowDays: 90, isDaily: true },
  { id: '1y', label: '1Y', timeframeId: '1d', windowDays: 365, isDaily: true },
  { id: 'all', label: 'ALL', timeframeId: '1d', windowDays: null, isDaily: true },
];

export function computeRelativePerformance(
  coinCandles,
  btcCandles,
  { windowDays = 30, isDaily = true } = {},
) {
  if (!Array.isArray(coinCandles) || !Array.isArray(btcCandles)) return null;
  if (coinCandles.length < 2 || btcCandles.length < 2) return null;

  const btcByExactTime = new Map();
  const btcByUtcDay = new Map();
  for (const candle of btcCandles) {
    if (!candle || !Number.isFinite(candle.time) || !Number.isFinite(candle.close) || candle.close <= 0) {
      continue;
    }
    btcByExactTime.set(candle.time, candle.close);
    if (isDaily) {
      btcByUtcDay.set(Math.floor(candle.time / 86400), candle.close);
    }
  }

  const latestCoinTime = coinCandles[coinCandles.length - 1]?.time;
  if (!Number.isFinite(latestCoinTime)) return null;
  const minTime = Number.isFinite(windowDays) ? latestCoinTime - windowDays * 86400 : -Infinity;

  const aligned = [];
  for (const candle of coinCandles) {
    if (!candle || !Number.isFinite(candle.time) || candle.time < minTime) continue;
    if (!Number.isFinite(candle.close) || candle.close <= 0) continue;

    let btcClose = btcByExactTime.get(candle.time);
    if (!Number.isFinite(btcClose) && isDaily) {
      btcClose = btcByUtcDay.get(Math.floor(candle.time / 86400));
    }
    if (!Number.isFinite(btcClose) || btcClose <= 0) continue;

    aligned.push({
      time: candle.time,
      coinClose: candle.close,
      btcClose,
    });
  }

  if (aligned.length < 2) return null;

  const baseCoin = aligned[0].coinClose;
  const baseBtc = aligned[0].btcClose;
  if (baseCoin <= 0 || baseBtc <= 0) return null;

  const coinSeries = [];
  const btcSeries = [];
  const points = [];

  for (const row of aligned) {
    const coinPct = ((row.coinClose - baseCoin) / baseCoin) * 100;
    const btcPct = ((row.btcClose - baseBtc) / baseBtc) * 100;
    const spreadPct = coinPct - btcPct;
    coinSeries.push({ time: row.time, value: coinPct });
    btcSeries.push({ time: row.time, value: btcPct });
    points.push({ time: row.time, coinPct, btcPct, spreadPct });
  }

  const last = points[points.length - 1];
  return {
    coinSeries,
    btcSeries,
    points,
    summary: {
      coinPct: last.coinPct,
      btcPct: last.btcPct,
      spreadPct: last.spreadPct,
      startTime: points[0].time,
      endTime: last.time,
    },
  };
}
