import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
} from 'lightweight-charts';
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Check,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
} from 'lucide-react';
import { fetchCandles, getTimeframeConfig, TIMEFRAME_OPTIONS } from './marketCandles';

function getPriceFormat(referencePrice) {
  if (!Number.isFinite(referencePrice) || referencePrice <= 0) {
    return { type: 'price', precision: 2, minMove: 0.01 };
  }
  if (referencePrice >= 1000) return { type: 'price', precision: 2, minMove: 0.01 };
  if (referencePrice >= 1) return { type: 'price', precision: 4, minMove: 0.0001 };
  if (referencePrice >= 0.01) return { type: 'price', precision: 5, minMove: 0.00001 };
  if (referencePrice >= 0.0001) return { type: 'price', precision: 6, minMove: 0.000001 };
  return { type: 'price', precision: 8, minMove: 0.00000001 };
}

function getThemeColors(theme) {
  const isDark = theme === 'dark';
  return {
    bg: isDark ? '#1E1F20' : '#F7F8FA',
    text: isDark ? '#9AA0A6' : '#6B7280',
    grid: isDark ? 'rgba(51, 53, 55, 0.7)' : 'rgba(203, 213, 225, 0.45)',
    border: isDark ? '#333537' : 'rgba(203, 213, 225, 0.8)',
    crosshair: isDark ? '#8AB4F8' : '#163A4A',
    up: isDark ? '#6DD58C' : '#2E6F54',
    down: isDark ? '#F28B82' : '#B84A4A',
    volUp: isDark ? 'rgba(109, 213, 140, 0.28)' : 'rgba(46, 111, 84, 0.24)',
    volDown: isDark ? 'rgba(242, 139, 130, 0.28)' : 'rgba(184, 74, 74, 0.24)',
    areaTop: isDark ? 'rgba(109, 213, 140, 0.28)' : 'rgba(46, 111, 84, 0.24)',
    areaBottom: isDark ? 'rgba(109, 213, 140, 0.0)' : 'rgba(46, 111, 84, 0.0)',
    areaTopDown: isDark ? 'rgba(242, 139, 130, 0.26)' : 'rgba(184, 74, 74, 0.22)',
    areaBottomDown: isDark ? 'rgba(242, 139, 130, 0.0)' : 'rgba(184, 74, 74, 0.0)',
    kijun: isDark ? '#8AB4F8' : '#163A4A',
  };
}

function formatCandleTime(timeSec, isDaily) {
  if (!Number.isFinite(timeSec)) return '';
  const date = new Date(timeSec * 1000);
  if (isDaily) {
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function CoinDetailPage({
  coin,
  ticker,
  kijunSignal,
  theme,
  onBack,
  CoinAvatar,
  formatPrice,
  formatCompact,
  formatPercent,
  getMarketUrl,
}) {
  const [timeframe, setTimeframe] = useState('7d');
  const [chartType, setChartType] = useState('line');
  const [candles, setCandles] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [hoveredCandle, setHoveredCandle] = useState(null);

  const chartHostRef = useRef(null);
  const chartRef = useRef(null);
  const priceSeriesRef = useRef(null);
  const volumeSeriesRef = useRef(null);
  const kijunLineRef = useRef(null);
  const candlesRef = useRef([]);
  const requestIdRef = useRef(0);

  const timeframeConfig = useMemo(() => getTimeframeConfig(timeframe), [timeframe]);
  const marketUrl = getMarketUrl(coin);

  const loadCandles = useCallback(async (nextTimeframe = timeframe) => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setIsLoading(true);
    setError('');
    try {
      const nextCandles = await fetchCandles(coin, nextTimeframe);
      if (requestIdRef.current !== requestId) return;
      if (!nextCandles.length) {
        setCandles([]);
        setError('No chart candles returned by the exchange for this timeframe.');
      } else {
        setCandles(nextCandles);
      }
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      console.error('Unable to load candles:', err);
      setError('Unable to load chart data from the exchange. Please try again.');
    } finally {
      if (requestIdRef.current === requestId) setIsLoading(false);
    }
  }, [coin, timeframe]);

  useEffect(() => {
    loadCandles(timeframe);
  }, [coin.provider, coin.instrument, timeframe, loadCandles]);

  const windowStats = useMemo(() => {
    if (!candles.length) {
      return { change: null, high: null, low: null, firstTime: null, lastTime: null, days: null };
    }
    const first = candles[0];
    const last = candles[candles.length - 1];
    const high = Math.max(...candles.map((item) => item.high));
    const low = Math.min(...candles.map((item) => item.low));
    const change = first.open > 0 ? ((last.close - first.open) / first.open) * 100 : null;
    const days = Math.max(1, Math.round((last.time - first.time) / 86400));
    return {
      change,
      high,
      low,
      firstTime: first.time,
      lastTime: last.time,
      days,
    };
  }, [candles]);

  const activeCandle = hoveredCandle || (candles.length ? candles[candles.length - 1] : null);
  const activeCandleChange = activeCandle && activeCandle.open > 0
    ? ((activeCandle.close - activeCandle.open) / activeCandle.open) * 100
    : null;

  const currentPrice = ticker?.price ?? (candles.length ? candles[candles.length - 1].close : NaN);
  const isWindowPositive = (windowStats.change ?? 0) >= 0;
  const kijunValue = Number.isFinite(kijunSignal?.kijunValue) ? kijunSignal.kijunValue : null;

  useEffect(() => {
    candlesRef.current = candles;
  }, [candles]);

  // Create chart instance once per host
  useEffect(() => {
    const host = chartHostRef.current;
    if (!host) return undefined;

    const colors = getThemeColors(theme);
    const chart = createChart(host, {
      height: 420,
      width: host.clientWidth || 640,
      layout: {
        background: { type: ColorType.Solid, color: colors.bg },
        textColor: colors.text,
        fontFamily: '"Plus Jakarta Sans", "Inter", system-ui, sans-serif',
      },
      grid: {
        vertLines: { color: colors.grid },
        horzLines: { color: colors.grid },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: colors.crosshair, width: 1, style: LineStyle.Dashed },
        horzLine: { color: colors.crosshair, width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor: colors.border,
      },
      timeScale: {
        borderColor: colors.border,
        timeVisible: !timeframeConfig.isDaily,
        secondsVisible: false,
      },
    });

    chartRef.current = chart;

    const handleCrosshairMove = (param) => {
      if (!param || !param.time) {
        setHoveredCandle(null);
        return;
      }
      const match = candlesRef.current.find((item) => item.time === param.time);
      setHoveredCandle(match || null);
    };
    chart.subscribeCrosshairMove(handleCrosshairMove);

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !chartRef.current) return;
      const width = Math.max(200, Math.floor(entry.contentRect.width));
      chartRef.current.applyOptions({ width });
    });
    observer.observe(host);

    return () => {
      observer.disconnect();
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
      priceSeriesRef.current = null;
      volumeSeriesRef.current = null;
      kijunLineRef.current = null;
      chartRef.current = null;
      chart.remove();
    };
  }, []);

  // Apply theme & timeScale options dynamically
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const colors = getThemeColors(theme);
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: colors.bg },
        textColor: colors.text,
      },
      grid: {
        vertLines: { color: colors.grid },
        horzLines: { color: colors.grid },
      },
      crosshair: {
        vertLine: { color: colors.crosshair },
        horzLine: { color: colors.crosshair },
      },
      rightPriceScale: { borderColor: colors.border },
      timeScale: {
        borderColor: colors.border,
        timeVisible: !timeframeConfig.isDaily,
        secondsVisible: false,
      },
    });
  }, [theme, timeframeConfig.isDaily]);

  // Populate / recreate series when chartType, candles, theme, or kijunValue change
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    if (priceSeriesRef.current) {
      chart.removeSeries(priceSeriesRef.current);
      priceSeriesRef.current = null;
      kijunLineRef.current = null;
    }
    if (volumeSeriesRef.current) {
      chart.removeSeries(volumeSeriesRef.current);
      volumeSeriesRef.current = null;
    }

    if (!candles.length) return;

    const colors = getThemeColors(theme);
    const refPrice = Number.isFinite(currentPrice) ? currentPrice : candles[candles.length - 1].close;
    const priceFormat = getPriceFormat(refPrice);

    const priceSeries = chartType === 'candles'
      ? chart.addSeries(CandlestickSeries, {
        upColor: colors.up,
        downColor: colors.down,
        borderVisible: false,
        wickUpColor: colors.up,
        wickDownColor: colors.down,
        priceFormat,
      })
      : chart.addSeries(AreaSeries, {
        lineColor: isWindowPositive ? colors.up : colors.down,
        topColor: isWindowPositive ? colors.areaTop : colors.areaTopDown,
        bottomColor: isWindowPositive ? colors.areaBottom : colors.areaBottomDown,
        lineWidth: 2,
        priceFormat,
      });

    priceSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.12, bottom: 0.26 },
    });

    priceSeries.setData(
      chartType === 'candles'
        ? candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }))
        : candles.map(({ time, close }) => ({ time, value: close })),
    );

    if (kijunValue !== null) {
      kijunLineRef.current = priceSeries.createPriceLine({
        price: kijunValue,
        color: colors.kijun,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'KJ 26',
      });
    }

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
    });
    volumeSeries.setData(
      candles.map((item) => ({
        time: item.time,
        value: item.volume,
        color: item.close >= item.open ? colors.volUp : colors.volDown,
      })),
    );

    priceSeriesRef.current = priceSeries;
    volumeSeriesRef.current = volumeSeries;
    chart.timeScale().fitContent();
  }, [candles, chartType, theme, kijunValue, isWindowPositive]);

  return (
    <div className="coin-detail-view">
      <section className="hero coin-detail-hero">
        <div className="coin-detail-identity">
          <CoinAvatar symbol={coin.symbol} provider={coin.provider} />
          <div>
            <div className="coin-detail-title-row">
              <h1>{coin.name} <span>{coin.symbol}</span></h1>
              {kijunSignal?.status === 'yes' && (
                <span className="detail-badge detail-badge-green"><Check size={12} /> KJ Today</span>
              )}
              {kijunSignal?.aboveKijun === true && (
                <span className="detail-badge detail-badge-green"><ArrowUpRight size={12} /> Above KJ</span>
              )}
            </div>
            <p className="coin-detail-meta">
              {coin.exchange} · {coin.instrument}
            </p>
          </div>
        </div>
        <div className="hero-actions">
          <button type="button" className="button button-secondary" onClick={onBack}>
            <ArrowLeft size={16} />
            <span>Back to list</span>
          </button>
          <a className="button button-primary" href={marketUrl} target="_blank" rel="noreferrer">
            <span>Trade on {coin.exchange}</span>
            <ExternalLink size={15} />
          </a>
        </div>
      </section>

      <section className="stats-grid coin-detail-stats" aria-label="Coin summary">
        <article className="stat-card">
          <div className="stat-top"><span className="stat-label">CURRENT PRICE</span></div>
          <div className="stat-value">{Number.isFinite(currentPrice) ? formatPrice(currentPrice) : '—'}</div>
          <div className="stat-foot">
            <span className="stat-foot-dot dot-green" /> Live from {coin.exchange}
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-top"><span className="stat-label">{timeframeConfig.label} CHANGE</span></div>
          <div className={`stat-value ${windowStats.change === null ? '' : isWindowPositive ? 'stat-value-green' : 'stat-value-red'}`}>
            {windowStats.change !== null ? formatPercent(windowStats.change) : '—'}
          </div>
          <div className="stat-foot">
            <span className={`stat-foot-dot ${isWindowPositive ? 'dot-green' : 'dot-red'}`} />
            {timeframeConfig.label} window
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-top"><span className="stat-label">24H VOLUME</span></div>
          <div className="stat-value">{ticker ? formatCompact(ticker.volume) : '—'}</div>
          <div className="stat-foot">
            <span className="stat-foot-dot" /> Quote volume (24h)
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span className="stat-label">{kijunValue !== null ? 'KIJUN 26 (1D)' : `${timeframeConfig.label} HIGH / LOW`}</span>
          </div>
          <div className="stat-value stat-time">
            {kijunValue !== null
              ? formatPrice(kijunValue)
              : windowStats.high !== null
                ? `${formatPrice(windowStats.high)}`
                : '—'}
          </div>
          <div className="stat-foot">
            <span className={`stat-foot-dot ${kijunValue !== null && kijunSignal?.aboveKijun ? 'dot-green' : ''}`} />
            {kijunValue !== null
              ? kijunSignal?.aboveKijun
                ? 'Close 1D above Kijun'
                : 'Close 1D at/below Kijun'
              : windowStats.low !== null
                ? `Low: ${formatPrice(windowStats.low)}`
                : 'No data'}
          </div>
        </article>
      </section>

      <section className="watchlist-panel coin-chart-panel">
        <div className="coin-chart-toolbar">
          <div className="chart-type-group" role="group" aria-label="Chart type">
            <button
              type="button"
              className={`chart-type-button ${chartType === 'line' ? 'is-active' : ''}`}
              onClick={() => setChartType('line')}
            >
              Line
            </button>
            <button
              type="button"
              className={`chart-type-button ${chartType === 'candles' ? 'is-active' : ''}`}
              onClick={() => setChartType('candles')}
            >
              <BarChart3 size={14} /> Candles
            </button>
          </div>

          <div className="timeframe-group" role="group" aria-label="Timeframe">
            {TIMEFRAME_OPTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`timeframe-button ${timeframe === item.id ? 'is-active' : ''}`}
                onClick={() => setTimeframe(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`icon-button refresh-button ${isLoading ? 'is-spinning' : ''}`}
            title="Refresh chart"
            aria-label="Refresh chart"
            onClick={() => loadCandles(timeframe)}
            disabled={isLoading}
          >
            <RefreshCw size={16} />
          </button>
        </div>

        <div className="chart-ohlc-strip" aria-live="polite">
          {activeCandle ? (
            <>
              <span className="ohlc-time">{formatCandleTime(activeCandle.time, timeframeConfig.isDaily)}</span>
              <span>O <strong>{formatPrice(activeCandle.open)}</strong></span>
              <span>H <strong>{formatPrice(activeCandle.high)}</strong></span>
              <span>L <strong>{formatPrice(activeCandle.low)}</strong></span>
              <span>C <strong>{formatPrice(activeCandle.close)}</strong></span>
              <span>V <strong>{formatCompact(activeCandle.volume)}</strong></span>
              {activeCandleChange !== null && (
                <span className={activeCandleChange >= 0 ? 'ohlc-pos' : 'ohlc-neg'}>
                  {formatPercent(activeCandleChange)}
                </span>
              )}
            </>
          ) : (
            <span className="muted-value">Hover the chart to inspect OHLCV values.</span>
          )}
        </div>

        <div className="coin-chart-stage">
          <div ref={chartHostRef} className="chart-lwc-host" />
          {(isLoading || error) && (
            <div className="coin-chart-overlay">
              {isLoading ? (
                <><LoaderCircle className="is-spinning" size={20} /> Loading {timeframeConfig.label} candles…</>
              ) : (
                <>
                  <span>{error}</span>
                  <button type="button" className="button button-secondary" onClick={() => loadCandles(timeframe)}>
                    Retry
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="table-footer">
          <span>
            {candles.length} candles · {timeframeConfig.isDaily && windowStats.firstTime
              ? `Since ${new Date(windowStats.firstTime * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} (${windowStats.days} days)`
              : `Window ${timeframeConfig.label}`}
          </span>
          <span className="footer-source">
            <span className="status-dot" /> Data source <strong>{coin.exchange}</strong>
          </span>
        </div>
      </section>
    </div>
  );
}
