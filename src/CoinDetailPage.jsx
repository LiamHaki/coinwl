import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
} from 'lightweight-charts';
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Check,
  Code2,
  Compass,
  ExternalLink,
  FileText,
  Globe,
  LoaderCircle,
  MessageSquare,
  RefreshCw,
} from 'lucide-react';
import { dedupeAndSortCandles, fetchCandlesPage, getTimeframeConfig, TIMEFRAME_OPTIONS } from './marketCandles';
import { fetchCoinMetadata } from './coinMetadata';
import {
  deleteSupabaseCoinEvent,
  fetchSupabaseCoinEvents,
  generateCoinEventsWithGemini,
  loadCoinEvents,
  loadShowEventsPref,
  mergeCoinEvents,
  replaceSupabaseCoinEvents,
  saveCoinEvents,
  saveShowEventsPref,
  sortEventsDesc,
  upsertSupabaseCoinEvents,
} from './coinEvents';
import CoinEventsOverlay from './CoinEventsOverlay';
import CoinTimelineSection from './CoinTimelineSection';
import CoinOnChainSection from './CoinOnChainSection';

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

function computeKijunSeries(candles, period = 26) {
  if (!Array.isArray(candles) || candles.length < period) return [];
  const points = [];
  for (let i = period - 1; i < candles.length; i += 1) {
    let highestHigh = -Infinity;
    let lowestLow = Infinity;
    for (let j = i - period + 1; j <= i; j += 1) {
      if (candles[j].high > highestHigh) highestHigh = candles[j].high;
      if (candles[j].low < lowestLow) lowestLow = candles[j].low;
    }
    points.push({
      time: candles[i].time,
      value: (highestHigh + lowestLow) / 2,
    });
  }
  return points;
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
  isOwner = false,
  accessToken = '',
}) {
  const [timeframe, setTimeframe] = useState('1d');
  const [chartType, setChartType] = useState('candles');
  const [showKijun, setShowKijun] = useState(true);
  const [candles, setCandles] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [error, setError] = useState('');
  const [hoveredCandle, setHoveredCandle] = useState(null);
  const [metadata, setMetadata] = useState(null);
  const [isLoadingMetadata, setIsLoadingMetadata] = useState(false);
  const [showEvents, setShowEvents] = useState(loadShowEventsPref);
  const [events, setEvents] = useState(() => loadCoinEvents(coin.symbol));
  const [isLoadingEvents, setIsLoadingEvents] = useState(false);
  const [isGeneratingEvents, setIsGeneratingEvents] = useState(false);
  const [eventsError, setEventsError] = useState('');
  const [eventsStatus, setEventsStatus] = useState('');
  const [eventFilter, setEventFilter] = useState('all');
  const [selectedEventId, setSelectedEventId] = useState(null);
  const [hoveredEventId, setHoveredEventId] = useState(null);
  const [focusScrollNonce, setFocusScrollNonce] = useState(0);
  const [activeTab, setActiveTab] = useState('fa');
  const [chartRevision, setChartRevision] = useState(0);

  const chartHostRef = useRef(null);
  const chartRef = useRef(null);
  const priceSeriesRef = useRef(null);
  const kijunSeriesRef = useRef(null);
  const volumeSeriesRef = useRef(null);
  const kijunLineRef = useRef(null);
  const candlesRef = useRef([]);
  const requestIdRef = useRef(0);
  const isLoadingOlderRef = useRef(false);
  const hasMoreOlderRef = useRef(false);
  const shouldFitRef = useRef(true);
  const preserveRangeRef = useRef(null);

  const timeframeConfig = useMemo(() => getTimeframeConfig(timeframe), [timeframe]);
  const marketUrl = getMarketUrl(coin);

  const loadCandles = useCallback(async (nextTimeframe = timeframe) => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    isLoadingOlderRef.current = false;
    setIsLoadingOlder(false);
    setHasMoreOlder(false);
    hasMoreOlderRef.current = false;
    shouldFitRef.current = true;
    preserveRangeRef.current = null;
    setIsLoading(true);
    setError('');
    try {
      const page = await fetchCandlesPage(coin, nextTimeframe);
      if (requestIdRef.current !== requestId) return;
      if (!page.candles.length) {
        setCandles([]);
        setError('No chart candles returned by the exchange for this interval.');
      } else {
        setCandles(page.candles);
        hasMoreOlderRef.current = page.hasMore;
        setHasMoreOlder(page.hasMore);
      }
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      console.error('Unable to load candles:', err);
      setError('Unable to load chart data from the exchange. Please try again.');
    } finally {
      if (requestIdRef.current === requestId) setIsLoading(false);
    }
  }, [coin, timeframe]);

  const loadOlderCandles = useCallback(async () => {
    if (isLoadingOlderRef.current || !hasMoreOlderRef.current) return;
    const currentCandles = candlesRef.current;
    if (!currentCandles.length) return;

    const requestId = requestIdRef.current;
    const oldestTimeSec = currentCandles[0].time;
    isLoadingOlderRef.current = true;
    setIsLoadingOlder(true);

    try {
      const page = await fetchCandlesPage(coin, timeframe, { beforeTimeSec: oldestTimeSec });
      if (requestIdRef.current !== requestId) return;

      const merged = dedupeAndSortCandles([...page.candles, ...candlesRef.current]);
      const addedCount = merged.length - candlesRef.current.length;
      if (addedCount > 0) {
        const visibleRange = chartRef.current?.timeScale()?.getVisibleLogicalRange();
        if (visibleRange) {
          preserveRangeRef.current = {
            from: visibleRange.from + addedCount,
            to: visibleRange.to + addedCount,
          };
        }
        shouldFitRef.current = false;
        setCandles(merged);
      }

      const canLoadMore = page.hasMore && addedCount > 0;
      hasMoreOlderRef.current = canLoadMore;
      setHasMoreOlder(canLoadMore);
    } catch (err) {
      console.error('Unable to load older candles:', err);
    } finally {
      if (requestIdRef.current === requestId) {
        isLoadingOlderRef.current = false;
        setIsLoadingOlder(false);
      }
    }
  }, [coin, timeframe]);

  useEffect(() => {
    loadCandles(timeframe);
  }, [coin.provider, coin.instrument, timeframe, loadCandles]);

  // Automatically load older candles when user scrolls/pans near the left edge.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return undefined;
    const timeScale = chart.timeScale();
    const handleLogicalRangeChange = (range) => {
      if (!range || isLoading || isLoadingOlderRef.current || !hasMoreOlderRef.current) return;
      if (range.from < 40) {
        loadOlderCandles();
      }
    };
    timeScale.subscribeVisibleLogicalRangeChange(handleLogicalRangeChange);
    return () => {
      timeScale.unsubscribeVisibleLogicalRangeChange(handleLogicalRangeChange);
    };
  }, [chartRevision, isLoading, loadOlderCandles]);

  useEffect(() => {
    let cancelled = false;
    setIsLoadingMetadata(true);
    setMetadata(null);
    fetchCoinMetadata(coin.symbol)
      .then((data) => {
        if (!cancelled) setMetadata(data);
      })
      .catch((err) => {
        console.error('Unable to load project metadata:', err);
        if (!cancelled) setMetadata({ unavailable: true });
      })
      .finally(() => {
        if (!cancelled) setIsLoadingMetadata(false);
      });
    return () => {
      cancelled = true;
    };
  }, [coin.symbol]);

  useEffect(() => {
    setActiveTab('fa');
  }, [coin.provider, coin.instrument]);

  useEffect(() => {
    if (activeTab !== 'fa') return undefined;
    const frame = window.requestAnimationFrame(() => {
      const host = chartHostRef.current;
      const chart = chartRef.current;
      if (host && chart && host.clientWidth > 0 && host.clientHeight > 0) {
        chart.resize(host.clientWidth, host.clientHeight);
      }
      setChartRevision((current) => current + 1);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeTab]);

  useEffect(() => {
    let cancelled = false;
    setEvents(loadCoinEvents(coin.symbol));
    setEventFilter('all');
    setSelectedEventId(null);
    setHoveredEventId(null);
    setEventsError('');
    setEventsStatus('');
    setIsLoadingEvents(true);

    fetchSupabaseCoinEvents(coin.symbol)
      .then(({ events: remoteEvents, fromSupabase }) => {
        if (cancelled) return;
        if (fromSupabase) {
          setEvents(remoteEvents);
          saveCoinEvents(coin.symbol, remoteEvents);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingEvents(false);
      });

    return () => {
      cancelled = true;
    };
  }, [coin.symbol]);

  const handleToggleEvents = useCallback(() => {
    setShowEvents((current) => {
      const next = !current;
      saveShowEventsPref(next);
      return next;
    });
  }, []);

  const handleSaveEvent = useCallback(async (eventItem) => {
    if (!isOwner) return;
    setEventsError('');
    setEventsStatus('');
    const normalized = { ...eventItem, source: eventItem.source || 'manual' };
    setEvents((current) => {
      const exists = current.some((item) => item.id === normalized.id);
      const next = sortEventsDesc(
        exists
          ? current.map((item) => (item.id === normalized.id ? normalized : item))
          : [...current, normalized],
      );
      saveCoinEvents(coin.symbol, next);
      return next;
    });
    setSelectedEventId(normalized.id);

    const { error: saveError } = await upsertSupabaseCoinEvents(coin.symbol, [normalized], normalized.source);
    if (saveError) {
      console.error('Unable to save event to Supabase:', saveError);
      setEventsError('Saved locally, but could not sync to Supabase. Check the coin_events migration and owner permissions.');
    } else {
      setEventsStatus('Event saved and published.');
    }
  }, [coin.symbol, isOwner]);

  const handleDeleteEvent = useCallback(async (eventId) => {
    if (!isOwner) return;
    setEventsError('');
    setEventsStatus('');
    setEvents((current) => {
      const next = current.filter((item) => item.id !== eventId);
      saveCoinEvents(coin.symbol, next);
      return next;
    });
    setSelectedEventId((current) => (current === eventId ? null : current));
    setHoveredEventId((current) => (current === eventId ? null : current));

    const { error: deleteError } = await deleteSupabaseCoinEvent(eventId);
    if (deleteError) {
      console.error('Unable to delete event from Supabase:', deleteError);
      setEventsError('Removed locally, but could not delete from Supabase.');
    } else {
      setEventsStatus('Event deleted.');
    }
  }, [coin.symbol, isOwner]);

  const handleImportEvents = useCallback(async (incoming, strategy) => {
    if (!isOwner) return;
    setEventsError('');
    setEventsStatus('');
    const taggedIncoming = incoming.map((item) => ({ ...item, source: item.source || 'import' }));
    let mergedResult = null;
    setEvents((current) => {
      if (strategy === 'replace') {
        const next = sortEventsDesc(taggedIncoming);
        mergedResult = { next, added: next.length, skipped: 0 };
        saveCoinEvents(coin.symbol, next);
        return next;
      }
      const merged = mergeCoinEvents(current, taggedIncoming);
      mergedResult = { next: merged.events, added: merged.added, skipped: merged.skipped };
      saveCoinEvents(coin.symbol, merged.events);
      return merged.events;
    });
    setEventFilter('all');

    const { error: syncError } = strategy === 'replace'
      ? await replaceSupabaseCoinEvents(coin.symbol, mergedResult?.next || taggedIncoming, 'import')
      : await upsertSupabaseCoinEvents(coin.symbol, mergedResult?.next || taggedIncoming, 'import');
    if (syncError) {
      console.error('Unable to sync imported events to Supabase:', syncError);
      setEventsError('Imported locally, but could not sync to Supabase. Check the coin_events migration.');
    } else {
      const count = mergedResult?.added ?? taggedIncoming.length;
      setEventsStatus(`Published ${count} event${count === 1 ? '' : 's'} to Supabase.`);
    }
  }, [coin.symbol, isOwner]);

  const handleGenerateEvents = useCallback(async () => {
    if (!isOwner) return;
    if (!accessToken) {
      setEventsError('Sign in as Owner to generate timelines with Gemini.');
      return;
    }
    setIsGeneratingEvents(true);
    setEventsError('');
    setEventsStatus('');
    try {
      const { events: generated, model, articlesScanned } = await generateCoinEventsWithGemini({
        coin,
        metadata,
        accessToken,
      });
      if (!generated.length) {
        setEventsStatus(
          `No major news found for ${coin.symbol} in the last 30 days${articlesScanned ? ` (${articlesScanned} articles scanned)` : ''}.`,
        );
        return;
      }
      const next = sortEventsDesc(generated);
      setEvents(next);
      saveCoinEvents(coin.symbol, next);
      setEventFilter('all');
      setSelectedEventId(null);
      setHoveredEventId(null);

      const { error: syncError } = await replaceSupabaseCoinEvents(coin.symbol, next, 'gemini');
      if (syncError) {
        console.error('Unable to save Gemini events to Supabase:', syncError);
        setEventsError('Generated with Gemini and cached locally, but could not sync to Supabase. Run the coin_events migration first.');
      } else {
        setEventsStatus(
          `Updated ${next.length} event${next.length === 1 ? '' : 's'} from last 30 days (${model}) and published for all visitors.`,
        );
      }
    } catch (err) {
      console.error('Unable to generate events with Gemini:', err);
      setEventsError(err?.message || 'Unable to generate timeline with Gemini. Please try again.');
    } finally {
      setIsGeneratingEvents(false);
    }
  }, [accessToken, coin, isOwner, metadata]);

  const handleSelectEventFromChart = useCallback((eventId) => {
    setSelectedEventId(eventId);
    setFocusScrollNonce((n) => n + 1);
  }, []);

  const handleSelectEventFromTimeline = useCallback((eventId) => {
    setSelectedEventId((current) => (current === eventId ? null : eventId));
  }, []);

  const visibleEvents = useMemo(() => {
    if (eventFilter === 'all') return events;
    return events.filter((item) => item.type === eventFilter);
  }, [eventFilter, events]);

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

  const kijunPoints = useMemo(
    () => (showKijun ? computeKijunSeries(candles, 26) : []),
    [candles, showKijun],
  );
  const kijunByTime = useMemo(
    () => new Map(kijunPoints.map((point) => [point.time, point.value])),
    [kijunPoints],
  );

  const activeCandle = hoveredCandle || (candles.length ? candles[candles.length - 1] : null);
  const activeKijun = activeCandle ? kijunByTime.get(activeCandle.time) ?? null : null;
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
      height: host.clientHeight || 600,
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
      const height = Math.max(320, Math.floor(entry.contentRect.height));
      chartRef.current.applyOptions({ width, height });
    });
    observer.observe(host);

    return () => {
      observer.disconnect();
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
      priceSeriesRef.current = null;
      kijunSeriesRef.current = null;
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
    if (kijunSeriesRef.current) {
      chart.removeSeries(kijunSeriesRef.current);
      kijunSeriesRef.current = null;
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

    if (kijunValue !== null && (!showKijun || !timeframeConfig.isDaily)) {
      kijunLineRef.current = priceSeries.createPriceLine({
        price: kijunValue,
        color: colors.kijun,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'KJ 26 (1D)',
      });
    }

    if (showKijun && kijunPoints.length) {
      const kijunSeries = chart.addSeries(LineSeries, {
        color: colors.kijun,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        crosshairMarkerVisible: true,
        priceFormat,
        title: 'KJ 26',
      });
      kijunSeries.setData(kijunPoints);
      kijunSeriesRef.current = kijunSeries;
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
    if (preserveRangeRef.current) {
      chart.timeScale().setVisibleLogicalRange(preserveRangeRef.current);
      preserveRangeRef.current = null;
    } else if (shouldFitRef.current) {
      chart.timeScale().fitContent();
      shouldFitRef.current = false;
    }
    setChartRevision((n) => n + 1);
  }, [candles, chartType, theme, kijunValue, isWindowPositive, showKijun, kijunPoints, timeframeConfig.isDaily]);

  return (
    <div className="coin-detail-view">
      <section className="coin-detail-header">
        <div className="hero coin-detail-hero">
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
        </div>

        {(isLoadingMetadata || (metadata && !metadata.unavailable)) && (
          <div className="coin-info-inline" aria-label="Project links and overview">
            {isLoadingMetadata && (
              <span className="coin-info-loading">
                <LoaderCircle className="is-spinning" size={13} /> Loading project links…
              </span>
            )}
            {metadata && !metadata.unavailable && (
              <>
                <div className="coin-info-links">
                  {metadata.website && (
                    <a className="coin-info-link" href={metadata.website} target="_blank" rel="noreferrer">
                      <Globe size={13} /> Website <ExternalLink size={11} />
                    </a>
                  )}
                  {metadata.twitter && (
                    <a className="coin-info-link" href={metadata.twitter} target="_blank" rel="noreferrer">
                      <MessageSquare size={13} /> X / Twitter <ExternalLink size={11} />
                    </a>
                  )}
                  {metadata.github && (
                    <a className="coin-info-link" href={metadata.github} target="_blank" rel="noreferrer">
                      <Code2 size={13} /> GitHub <ExternalLink size={11} />
                    </a>
                  )}
                  {metadata.explorer && (
                    <a className="coin-info-link" href={metadata.explorer} target="_blank" rel="noreferrer">
                      <Compass size={13} /> Explorer <ExternalLink size={11} />
                    </a>
                  )}
                  {metadata.whitepaper && (
                    <a className="coin-info-link" href={metadata.whitepaper} target="_blank" rel="noreferrer">
                      <FileText size={13} /> Whitepaper <ExternalLink size={11} />
                    </a>
                  )}
                  {metadata.reddit && (
                    <a className="coin-info-link" href={metadata.reddit} target="_blank" rel="noreferrer">
                      <MessageSquare size={13} /> Reddit <ExternalLink size={11} />
                    </a>
                  )}
                </div>
                {metadata.description && (
                  <p className="coin-info-description">{metadata.description}</p>
                )}
              </>
            )}
          </div>
        )}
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
            {timeframeConfig.id === '1d'
              ? 'All daily history'
              : timeframeConfig.isWeekly
                ? 'All weekly history'
                : timeframeConfig.isMonthly
                  ? 'All monthly history'
                  : `${timeframeConfig.label} candles`}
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

      <div className="detail-tabs" role="tablist" aria-label="Coin analysis views">
        <button
          id="coin-tab-fa"
          type="button"
          role="tab"
          className={`detail-tab ${activeTab === 'fa' ? 'is-active' : ''}`}
          aria-selected={activeTab === 'fa'}
          aria-controls="coin-panel-fa"
          title="Fundamental Analytics"
          onClick={() => setActiveTab('fa')}
        >
          FA
        </button>
        <button
          id="coin-tab-onchain"
          type="button"
          role="tab"
          className={`detail-tab ${activeTab === 'onchain' ? 'is-active' : ''}`}
          aria-selected={activeTab === 'onchain'}
          aria-controls="coin-panel-onchain"
          title="On-chain Top Holders"
          onClick={() => setActiveTab('onchain')}
        >
          On-chain
        </button>
      </div>

      <div
        id="coin-panel-fa"
        role="tabpanel"
        aria-labelledby="coin-tab-fa"
        className="detail-tab-panel"
        hidden={activeTab !== 'fa'}
      >
        <section className="watchlist-panel coin-chart-panel">
        <div className="coin-chart-toolbar">
          <div className="coin-chart-toolbar-left">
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
            <button
              type="button"
              className={`chart-indicator-toggle ${showKijun ? 'is-active' : ''}`}
              aria-pressed={showKijun}
              onClick={() => setShowKijun((current) => !current)}
            >
              KJ 26
            </button>
            <button
              type="button"
              className={`chart-indicator-toggle ${showEvents ? 'is-active' : ''}`}
              aria-pressed={showEvents}
              onClick={handleToggleEvents}
              title={showEvents ? 'Hide project events on chart' : 'Show project events on chart'}
            >
              Events{events.length > 0 ? ` (${visibleEvents.length})` : ''}
            </button>
          </div>

          <div className="timeframe-group" role="group" aria-label="Candle interval">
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
              {activeKijun !== null && (
                <span className="ohlc-kijun">KJ 26 <strong>{formatPrice(activeKijun)}</strong></span>
              )}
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
          {showEvents && !isLoading && !error && candles.length > 0 && visibleEvents.length > 0 && (
            <CoinEventsOverlay
              chartRef={chartRef}
              priceSeriesRef={priceSeriesRef}
              hostRef={chartHostRef}
              candles={candles}
              events={visibleEvents}
              chartRevision={chartRevision}
              theme={theme}
              selectedEventId={selectedEventId}
              hoveredEventId={hoveredEventId}
              onSelectEvent={handleSelectEventFromChart}
              onHoverEvent={setHoveredEventId}
            />
          )}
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
            {candles.length} candles
            {windowStats.firstTime ? ` · Since ${new Date(windowStats.firstTime * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}
            {isLoadingOlder ? ' · Loading older…' : hasMoreOlder ? ' · Scroll left for older' : ' · All history loaded'}
          </span>
          <span className="footer-source">
            <span className="status-dot" /> Data source <strong>{coin.exchange}</strong>
          </span>
        </div>
      </section>

      <CoinTimelineSection
        coin={coin}
        metadata={metadata}
        candles={candles}
        events={events}
        isOwner={isOwner}
        isLoadingEvents={isLoadingEvents}
        isGeneratingEvents={isGeneratingEvents}
        eventsError={eventsError}
        eventsStatus={eventsStatus}
        activeFilter={eventFilter}
        onFilterChange={setEventFilter}
        selectedEventId={selectedEventId}
        hoveredEventId={hoveredEventId}
        onSelectEvent={handleSelectEventFromTimeline}
        onHoverEvent={setHoveredEventId}
        onSaveEvent={handleSaveEvent}
        onDeleteEvent={handleDeleteEvent}
        onImportEvents={handleImportEvents}
        onGenerateEvents={handleGenerateEvents}
        focusScrollNonce={focusScrollNonce}
      />
      </div>

      {activeTab === 'onchain' && (
        <div
          id="coin-panel-onchain"
          role="tabpanel"
          aria-labelledby="coin-tab-onchain"
          className="detail-tab-panel"
        >
          <CoinOnChainSection
            coin={coin}
            metadata={metadata}
            isLoadingMetadata={isLoadingMetadata}
            currentPrice={currentPrice}
          />
        </div>
      )}
    </div>
  );
}
