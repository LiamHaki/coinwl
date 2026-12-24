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

/**
 * Rolling N-day Relative Strength vs BTC:
 * At each candle t, computes:
 *   coinPct = ((coinClose_t - coinClose_{t - lookbackDays}) / coinClose_{t - lookbackDays}) * 100
 *   btcPct  = ((btcClose_t  - btcClose_{t - lookbackDays})  / btcClose_{t - lookbackDays})  * 100
 *   spreadPct = coinPct - btcPct
 * Above 0% = outperforming BTC over the rolling 14D window; below 0% = underperforming BTC.
 */
export function computeRollingVsBtc(
  coinCandles,
  btcCandles,
  { lookbackDays = 14, isDaily = true } = {},
) {
  if (!Array.isArray(coinCandles) || !Array.isArray(btcCandles)) return null;
  if (coinCandles.length < 2 || btcCandles.length < 2) return null;

  const days = Math.max(1, Math.floor(Number(lookbackDays) || 14));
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

  const aligned = [];
  for (const candle of coinCandles) {
    if (!candle || !Number.isFinite(candle.time)) continue;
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

  aligned.sort((a, b) => a.time - b.time);
  if (aligned.length < 2) return null;

  const targetSpanSec = days * 86400;
  const totalSpanSec = aligned[aligned.length - 1].time - aligned[0].time;
  const approxStepSec = (aligned[aligned.length - 1].time - aligned[0].time) / (aligned.length - 1);

  const spreadSeries = [];
  const coinSeries = [];
  const btcSeries = [];
  const points = [];

  if (totalSpanSec >= targetSpanSec && approxStepSec <= targetSpanSec) {
    const maxAllowedGapSec = Math.max(targetSpanSec * 1.6, targetSpanSec + approxStepSec * 2);
    let refIdx = 0;
    for (let i = 1; i < aligned.length; i += 1) {
      const targetTime = aligned[i].time - targetSpanSec;
      while (refIdx + 1 < i && aligned[refIdx + 1].time <= targetTime) {
        refIdx += 1;
      }
      const ref = aligned[refIdx];
      if (ref.time > targetTime) continue;
      if (aligned[i].time - ref.time > maxAllowedGapSec) continue;

      const coinPct = ((aligned[i].coinClose - ref.coinClose) / ref.coinClose) * 100;
      const btcPct = ((aligned[i].btcClose - ref.btcClose) / ref.btcClose) * 100;
      const spreadPct = coinPct - btcPct;
      const t = aligned[i].time;
      spreadSeries.push({ time: t, value: spreadPct });
      coinSeries.push({ time: t, value: coinPct });
      btcSeries.push({ time: t, value: btcPct });
      points.push({ time: t, coinPct, btcPct, spreadPct });
    }

    if (spreadSeries.length > 0) {
      return {
        spreadSeries,
        coinSeries,
        btcSeries,
        points,
        windowLabel: `${days}D`,
      };
    }
  }

  // Fallback when loaded intraday history is shorter than N days (e.g. 5m initial 1000 bars = 3.5 days)
  // or when viewing Monthly candles where 1 bar > N days.
  const fallbackBars = approxStepSec > targetSpanSec
    ? 1
    : Math.min(days, Math.max(1, Math.floor(aligned.length / 2)));
  for (let i = fallbackBars; i < aligned.length; i += 1) {
    const ref = aligned[i - fallbackBars];
    const coinPct = ((aligned[i].coinClose - ref.coinClose) / ref.coinClose) * 100;
    const btcPct = ((aligned[i].btcClose - ref.btcClose) / ref.btcClose) * 100;
    const spreadPct = coinPct - btcPct;
    const t = aligned[i].time;
    spreadSeries.push({ time: t, value: spreadPct });
    coinSeries.push({ time: t, value: coinPct });
    btcSeries.push({ time: t, value: btcPct });
    points.push({ time: t, coinPct, btcPct, spreadPct });
  }

  if (!spreadSeries.length) return null;
  return {
    spreadSeries,
    coinSeries,
    btcSeries,
    points,
    windowLabel: `${fallbackBars} bars`,
  };
}
