import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createChart,
  AreaSeries,
  CandlestickSeries,
  HistogramSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
} from 'lightweight-charts';
import {
  Activity,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  CandlestickChart,
  Check,
  Clock3,
  DollarSign,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { TIMEFRAME_OPTIONS, fetchCandles, getTimeframeConfig } from './marketCandles';

const CHART_HEIGHT = 420;

function formatSignedPct(value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`;
}

function isDailyTimeframe(timeframeId) {
  return timeframeId === '90d' || timeframeId === '1y' || timeframeId === 'all';
}

function formatOhlcTime(timeSec, timeframeId) {
  const date = new Date(timeSec * 1000);
  if (isDailyTimeframe(timeframeId)) {
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function getPriceFormat(candles) {
  const sample = candles.reduce((min, item) => (item.close < min ? item.close : min), Infinity);
  if (!Number.isFinite(sample) || sample <= 0) return { type: 'price', precision: 2, minMove: 0.01 };
  if (sample < 0.0001) return { type: 'price', precision: 8, minMove: 0.00000001 };
  if (sample < 0.01) return { type: 'price', precision: 6, minMove: 0.000001 };
  if (sample < 1) return { type: 'price', precision: 4, minMove: 0.0001 };
  if (sample < 10) return { type: 'price', precision: 3, minMove: 0.001 };
  return { type: 'price', precision: 2, minMove: 0.01 };
}

function getThemePalette(theme) {
  if (theme === 'dark') {
    return {
      background: '#1E1F20',
      textColor: '#9AA0A6',
      gridColor: 'rgba(51, 53, 55, 0.85)',
      borderColor: '#333537',
      crosshairColor: 'rgba(154, 160, 166, 0.65)',
      labelBg: '#282A2C',
      upColor: '#6DD58C',
      downColor: '#F28B82',
      upAreaTop: 'rgba(109, 213, 140, 0.24)',
      upAreaBottom: 'rgba(109, 213, 140, 0.01)',
      downAreaTop: 'rgba(242, 139, 130, 0.24)',
      downAreaBottom: 'rgba(242, 139, 130, 0.01)',
      volumeUp: 'rgba(109, 213, 140, 0.30)',
      volumeDown: 'rgba(242, 139, 130, 0.30)',
      kijunColor: '#8AB4F8',
    };
  }
  return {
    background: '#FFFFFF',
    textColor: '#6B7280',
    gridColor: 'rgba(203, 213, 225, 0.5)',
    borderColor: 'rgba(203, 213, 225, 0.85)',
    crosshairColor: 'rgba(107, 114, 128, 0.55)',
    labelBg: '#163A4A',
    upColor: '#2E6F54',
    downColor: '#B84A4A',
    upAreaTop: 'rgba(46, 111, 84, 0.20)',
    upAreaBottom: 'rgba(46, 111, 84, 0.01)',
    downAreaTop: 'rgba(184, 74, 74, 0.20)',
    downAreaBottom: 'rgba(184, 74, 74, 0.01)',
    volumeUp: 'rgba(46, 111, 84, 0.28)',
    volumeDown: 'rgba(184, 74, 74, 0.28)',
    kijunColor: '#163A4A',
  };
}

function normalizeChartBars(candles) {
  const byTime = new Map();
  for (const candle of candles) {
    const timeSec = Math.floor(candle.time / 1000);
    if (!Number.isFinite(timeSec)) continue;
    byTime.set(timeSec, {
      time: timeSec,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: Number.isFinite(candle.volume) ? candle.volume : 0,
    });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export function CoinDetailPage({
  coin,
  ticker,
  kijunSignal,
  theme = 'light',
  onBack,
  CoinAvatar,
  formatPrice,
  formatCompact,
  formatPercent,
  getMarketUrl,
}) {
  const [timeframeId, setTimeframeId] = useState('7d');
  const [chartType, setChartType] = useState('line');
  const [chartState, setChartState] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [hoveredBar, setHoveredBar] = useState(null);

  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const priceSeriesRef = useRef(null);
  const volumeSeriesRef = useRef(null);
  const kijunLineRef = useRef(null);
  const barsByTimeRef = useRef(new Map());
  const requestIdRef = useRef(0);

  const loadCandles = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setIsLoading(true);
    setError('');
    setHoveredBar(null);
    try {
      const config = getTimeframeConfig(timeframeId);
      const rawCandles = await fetchCandles(coin, timeframeId);
      if (requestIdRef.current !== requestId) return;
      const bars = normalizeChartBars(rawCandles);
      if (!bars.length) {
        throw new Error(`No candle data available for ${coin.instrument}.`);
      }
      const firstClose = bars[0].close;
      const lastClose = bars[bars.length - 1].close;
      const high = Math.max(...bars.map((item) => item.high));
      const low = Math.min(...bars.map((item) => item.low));
      setChartState({
        config,
        intervalLabel: coin.provider === 'coinbase' && timeframeId === '30d' ? '6h' : config.interval,
        bars,
        high,
        low,
        changePct: ((lastClose - firstClose) / firstClose) * 100,
      });
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      console.error('Unable to load chart candles:', err);
      setError(`Unable to load chart data from ${coin.exchange}. Please try again.`);
      setChartState(null);
    } finally {
      if (requestIdRef.current === requestId) {
        setIsLoading(false);
      }
    }
  }, [coin, timeframeId]);

  useEffect(() => {
    loadCandles();
  }, [loadCandles]);

  // Create chart instance once and keep it resized responsively.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const palette = getThemePalette(theme);
    const chart = createChart(container, {
      width: Math.max(300, Math.floor(container.clientWidth)),
      height: CHART_HEIGHT,
      layout: {
        background: { type: ColorType.Solid, color: palette.background },
        textColor: palette.textColor,
        fontFamily: '"Plus Jakarta Sans", "Inter", system-ui, sans-serif',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: palette.gridColor },
        horzLines: { color: palette.gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: palette.crosshairColor,
          style: LineStyle.Dashed,
          labelBackgroundColor: palette.labelBg,
        },
        horzLine: {
          color: palette.crosshairColor,
          style: LineStyle.Dashed,
          labelBackgroundColor: palette.labelBg,
        },
      },
      rightPriceScale: {
        borderColor: palette.borderColor,
        scaleMargins: { top: 0.12, bottom: 0.26 },
      },
      timeScale: {
        borderColor: palette.borderColor,
        timeVisible: true,
        secondsVisible: false,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: true,
      },
    });

    const handleCrosshairMove = (param) => {
      if (!param || param.time === undefined) {
        setHoveredBar(null);
        return;
      }
      const matched = barsByTimeRef.current.get(param.time);
      setHoveredBar(matched || null);
    };

    chart.subscribeCrosshairMove(handleCrosshairMove);
    chartRef.current = chart;

    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver((entries) => {
        const nextWidth = Math.floor(entries[0]?.contentRect?.width || container.clientWidth);
        if (nextWidth > 0) {
          chart.applyOptions({ width: nextWidth });
        }
      })
      : null;
    observer?.observe(container);

    return () => {
      observer?.disconnect();
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
      chart.remove();
      chartRef.current = null;
      priceSeriesRef.current = null;
      volumeSeriesRef.current = null;
      kijunLineRef.current = null;
    };
  }, []);

  // Keep chart palette synchronized whenever the user switches light/dark mode.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const palette = getThemePalette(theme);
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: palette.background },
        textColor: palette.textColor,
      },
      grid: {
        vertLines: { color: palette.gridColor },
        horzLines: { color: palette.gridColor },
      },
      crosshair: {
        vertLine: {
          color: palette.crosshairColor,
          labelBackgroundColor: palette.labelBg,
        },
        horzLine: {
          color: palette.crosshairColor,
          labelBackgroundColor: palette.labelBg,
        },
      },
      rightPriceScale: { borderColor: palette.borderColor },
      timeScale: {
        borderColor: palette.borderColor,
        timeVisible: !isDailyTimeframe(timeframeId),
      },
    });
  }, [theme, timeframeId]);

  // Populate/rebuild price + volume series when data, chartType, theme, or Kijun changes.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    if (kijunLineRef.current && priceSeriesRef.current) {
      priceSeriesRef.current.removePriceLine(kijunLineRef.current);
      kijunLineRef.current = null;
    }
    if (priceSeriesRef.current) {
      chart.removeSeries(priceSeriesRef.current);
      priceSeriesRef.current = null;
    }
    if (volumeSeriesRef.current) {
      chart.removeSeries(volumeSeriesRef.current);
      volumeSeriesRef.current = null;
    }

    const bars = chartState?.bars || [];
    barsByTimeRef.current = new Map(bars.map((bar) => [bar.time, bar]));
    if (!bars.length) return;

    const palette = getThemePalette(theme);
    const isPositiveWindow = (chartState?.changePct ?? 0) >= 0;
    const priceFormat = getPriceFormat(bars);

    let priceSeries;
    if (chartType === 'candles') {
      priceSeries = chart.addSeries(CandlestickSeries, {
        upColor: palette.upColor,
        downColor: palette.downColor,
        borderVisible: false,
        wickUpColor: palette.upColor,
        wickDownColor: palette.downColor,
        priceFormat,
      });
      priceSeries.setData(bars.map((bar) => ({
        time: bar.time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
      })));
    } else {
      priceSeries = chart.addSeries(AreaSeries, {
        lineColor: isPositiveWindow ? palette.upColor : palette.downColor,
        lineWidth: 2,
        topColor: isPositiveWindow ? palette.upAreaTop : palette.downAreaTop,
        bottomColor: isPositiveWindow ? palette.upAreaBottom : palette.downAreaBottom,
        crosshairMarkerVisible: true,
        crosshairMarkerRadius: 4,
        priceFormat,
      });
      priceSeries.setData(bars.map((bar) => ({
        time: bar.time,
        value: bar.close,
      })));
    }

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
    });
    volumeSeries.setData(bars.map((bar) => ({
      time: bar.time,
      value: bar.volume,
      color: bar.close >= bar.open ? palette.volumeUp : palette.volumeDown,
    })));

    if (Number.isFinite(kijunSignal?.kijunValue)) {
      kijunLineRef.current = priceSeries.createPriceLine({
        price: kijunSignal.kijunValue,
        color: palette.kijunColor,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'Kijun 26',
      });
    }

    priceSeriesRef.current = priceSeries;
    volumeSeriesRef.current = volumeSeries;
    chart.timeScale().fitContent();
  }, [chartState, chartType, kijunSignal?.kijunValue, theme]);

  const bars = chartState?.bars || [];
  const lastBar = bars[bars.length - 1] || null;
  const activeBar = hoveredBar || lastBar;
  const activeBarIsUp = activeBar ? activeBar.close >= activeBar.open : true;
  const activeBarChangePct = activeBar && activeBar.open > 0
    ? ((activeBar.close - activeBar.open) / activeBar.open) * 100
    : NaN;

  const displayPrice = ticker?.price ?? lastBar?.close ?? NaN;
  const display24hChange = ticker?.change ?? NaN;
  const isPositive24h = (display24hChange ?? 0) >= 0;
  const windowChangePct = chartState?.changePct ?? NaN;
  const isPositiveWindow = (windowChangePct ?? 0) >= 0;
  const marketUrl = useMemo(() => getMarketUrl(coin), [coin, getMarketUrl]);
  const windowLabel = chartState?.config?.label || timeframeId.toUpperCase();
  const hasKijunValue = Number.isFinite(kijunSignal?.kijunValue);

  return (
    <div className="coin-detail">
      <section className="hero coin-detail-hero">
        <div className="hero-copy">
          <div className="coin-detail-identity">
            <CoinAvatar symbol={coin.symbol} provider={coin.provider} />
            <div>
              <div className="eyebrow hero-eyebrow">
                {coin.exchange.toUpperCase()} · {coin.instrument}
              </div>
              <div className="coin-detail-title-row">
                <h1>
                  {coin.name} <span>{coin.symbol}</span>
                </h1>
                {kijunSignal?.status === 'yes' && (
                  <span className="coin-signal-badge">
                    <Check size={12} /> KJ Today
                  </span>
                )}
                {kijunSignal?.aboveKijun === true && (
                  <span className="coin-signal-badge">
                    <ArrowUpRight size={12} /> Above KJ
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="hero-meta">
            <span><span className="status-dot" /> Live market feed</span>
            <span className="meta-separator">/</span>
            <span>{coin.provider === 'coinbase' || coin.provider === 'hyperliquid' ? 'Priced in USD' : 'Priced in USDT'}</span>
            <span className="meta-separator">/</span>
            <span className="update-meta"><Clock3 size={13} /> Auto-updates every 30s</span>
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

      <section className="stats-grid" aria-label={`${coin.symbol} key metrics`}>
        <article className="stat-card stat-card-primary">
          <div className="stat-top">
            <span className="stat-label">CURRENT PRICE</span>
            <span className="stat-icon"><DollarSign size={16} /></span>
          </div>
          <div className="stat-value">{formatPrice(displayPrice)}</div>
          <div className="stat-foot">
            <span className={`stat-foot-dot ${Number.isFinite(display24hChange) ? (isPositive24h ? 'dot-green' : 'dot-red') : ''}`} />
            {Number.isFinite(display24hChange)
              ? `${formatPercent(display24hChange)} in last 24h`
              : `Pair ${coin.instrument}`}
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span className="stat-label">{windowLabel} CHANGE</span>
            <span className={`stat-icon ${Number.isFinite(windowChangePct) ? (isPositiveWindow ? 'stat-icon-green' : 'stat-icon-red') : ''}`}>
              {isPositiveWindow ? <ArrowUpRight size={17} /> : <ArrowDownRight size={17} />}
            </span>
          </div>
          <div className={`stat-value ${Number.isFinite(windowChangePct) ? (isPositiveWindow ? 'stat-value-green' : 'stat-value-red') : ''}`}>
            {formatSignedPct(windowChangePct, 2)}
          </div>
          <div className="stat-foot">
            <span className={`stat-foot-dot ${Number.isFinite(windowChangePct) ? (isPositiveWindow ? 'dot-green' : 'dot-red') : ''}`} />
            {chartState ? `${chartState.intervalLabel} candles` : 'Loading window'}
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span className="stat-label">24H VOLUME</span>
            <span className="stat-icon"><BarChart3 size={16} /></span>
          </div>
          <div className="stat-value">{ticker ? formatCompact(ticker.volume) : '—'}</div>
          <div className="stat-foot">
            <span className="stat-foot-dot" />
            {coin.exchange}
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span className="stat-label">{hasKijunValue ? 'KIJUN 26 (1D)' : `${windowLabel} HIGH / LOW`}</span>
            <span className="stat-icon"><Activity size={16} /></span>
          </div>
          <div className="stat-value coin-stat-value-compact">
            {hasKijunValue
              ? formatPrice(kijunSignal.kijunValue)
              : chartState
                ? `${formatPrice(chartState.high)}`
                : '—'}
          </div>
          <div className="stat-foot">
            <span className={`stat-foot-dot ${hasKijunValue ? (kijunSignal.aboveKijun ? 'dot-green' : 'dot-red') : ''}`} />
            {hasKijunValue
              ? (kijunSignal.aboveKijun ? 'Closed above Kijun' : 'Closed at or below Kijun')
              : chartState
                ? `Low ${formatPrice(chartState.low)}`
                : 'Waiting for chart data'}
          </div>
        </article>
      </section>

      <section className="watchlist-panel coin-chart-panel">
        <div className="panel-heading coin-chart-panel-heading">
          <div>
            <div className="panel-title-row">
              <h2>Price chart</h2>
              <span className="count-badge">{windowLabel}</span>
            </div>
            <p>
              {chartState
                ? `${coin.exchange} · ${chartState.intervalLabel} candles for ${coin.instrument} · Scroll to zoom, drag to pan`
                : 'Loading live market candles...'}
            </p>
          </div>
          <div className="panel-tools coin-chart-toolbar">
            <div className="timeframe-group chart-type-group" role="group" aria-label="Chart type">
              <button
                type="button"
                className={`timeframe-button chart-type-button ${chartType === 'line' ? 'timeframe-button-active' : ''}`}
                aria-pressed={chartType === 'line'}
                title="Line chart"
                onClick={() => setChartType('line')}
              >
                <TrendingUp size={14} />
                <span>Line</span>
              </button>
              <button
                type="button"
                className={`timeframe-button chart-type-button ${chartType === 'candles' ? 'timeframe-button-active' : ''}`}
                aria-pressed={chartType === 'candles'}
                title="Candlestick chart"
                onClick={() => setChartType('candles')}
              >
                <CandlestickChart size={14} />
                <span>Candles</span>
              </button>
            </div>

            <div className="timeframe-group" role="group" aria-label="Chart timeframe">
              {TIMEFRAME_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`timeframe-button ${timeframeId === option.id ? 'timeframe-button-active' : ''}`}
                  aria-pressed={timeframeId === option.id}
                  onClick={() => setTimeframeId(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`icon-button refresh-button ${isLoading ? 'is-spinning' : ''}`}
              title="Refresh chart"
              aria-label="Refresh chart"
              onClick={loadCandles}
              disabled={isLoading}
            >
              <RefreshCw size={16} />
            </button>
          </div>
        </div>

        <div className="coin-chart-surface">
          {activeBar && !error && (
            <div className="chart-ohlc-strip" aria-live="polite">
              <span className="chart-ohlc-time">{formatOhlcTime(activeBar.time, timeframeId)}</span>
              <span>O <strong className={activeBarIsUp ? 'change-positive' : 'change-negative'}>{formatPrice(activeBar.open)}</strong></span>
              <span>H <strong className={activeBarIsUp ? 'change-positive' : 'change-negative'}>{formatPrice(activeBar.high)}</strong></span>
              <span>L <strong className={activeBarIsUp ? 'change-positive' : 'change-negative'}>{formatPrice(activeBar.low)}</strong></span>
              <span>C <strong className={activeBarIsUp ? 'change-positive' : 'change-negative'}>{formatPrice(activeBar.close)}</strong></span>
              {Number.isFinite(activeBarChangePct) && (
                <span className={activeBarIsUp ? 'change-positive' : 'change-negative'}>
                  {formatSignedPct(activeBarChangePct, 2)}
                </span>
              )}
              <span>Vol <strong>{formatCompact(activeBar.volume)}</strong></span>
            </div>
          )}

          <div
            className={`chart-lwc-host ${isLoading && bars.length ? 'is-refreshing' : ''}`}
            ref={containerRef}
            style={{ height: `${CHART_HEIGHT}px` }}
          />

          {error && (
            <div className="coin-chart-overlay">
              <p>{error}</p>
              <button type="button" className="button button-secondary" onClick={loadCandles}>
                Retry
              </button>
            </div>
          )}

          {isLoading && !bars.length && !error && (
            <div className="coin-chart-overlay">
              <LoaderCircle className="is-spinning" size={20} />
              <span>Loading {coin.symbol} chart...</span>
            </div>
          )}
        </div>

        <div className="table-footer coin-chart-panel-footer">
          <span>
            {chartState ? (
              <>
                Range <strong>{formatPrice(chartState.low)}</strong> – <strong>{formatPrice(chartState.high)}</strong>
                {bars.length > 0 && isDailyTimeframe(timeframeId) && (
                  <>
                    {' · '}Since <strong>{new Date(bars[0].time * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</strong>
                    {' '}({bars.length} days)
                  </>
                )}
              </>
            ) : 'Waiting for market candles'}
          </span>
          <span className="footer-source">
            <span className="status-dot" />
            Price source <strong>{coin.exchange} API</strong>
          </span>
        </div>
      </section>
    </div>
  );
}
