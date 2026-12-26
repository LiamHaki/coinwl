import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  BaselineSeries,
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
  ChevronLeft,
  ChevronRight,
  Code2,
  Compass,
  ExternalLink,
  FileText,
  Globe,
  LoaderCircle,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelRight,
  RefreshCw,
  SlidersHorizontal,
  ThumbsDown,
  ThumbsUp,
  X,
  Zap,
} from 'lucide-react';
import {
  dedupeAndSortCandles,
  fetchCandlesPage,
  fetchFootprintSubCandles,
  getFootprintSubInterval,
  getTimeframeConfig,
  TIMEFRAME_OPTIONS,
} from './marketCandles';
import { fetchCoinMetadata } from './coinMetadata';
import {
  alignDerivativesSeriesToCandles,
  fetchDerivativesWithFallback,
  hasUsableDerivativesData,
} from './derivativesClient';
import { isStablecoinMarket } from './kijun';
import {
  DEFAULT_INDICATORS,
  buildFutureTimestamps,
  buildOrderFlowSummarySnapshot,
  computeATR,
  computeBollingerBands,
  computeCVD,
  computeEMA,
  computeEstimatedLiquidationHeatmap,
  computeFootprintProfiles,
  computeIchimoku,
  computeMACD,
  computeRSI,
  computeSMA,
  computeSpotVsPerpCVD,
  computeStochRSI,
  computeSupertrend,
  computeVWAP,
  computeVolumeDelta,
  loadIndicatorPrefs,
  saveIndicatorPrefs,
} from './chartIndicators';
import { IchimokuCloudPrimitive } from './ichimokuCloudPrimitive';
import { OrderbookLiquidityPrimitive } from './orderbookLiquidityPrimitive';
import { LiquidationHeatmapPrimitive } from './liquidationHeatmapPrimitive';
import { FootprintPrimitive } from './footprintPrimitive';
import TradingViewWidget from './TradingViewWidget';
import {
  deleteSupabaseCoinEvent,
  fetchSupabaseCoinEvents,
  fetchSupabaseCoinSummary,
  loadShowEventsPref,
  pruneOldSupabaseCoinEvents,
  saveShowEventsPref,
  sortEventsDesc,
  summarizeCoinTimelineWithAI,
  syncCoinTimelineWithAI,
  upsertSupabaseCoinEvents,
} from './coinEvents';
import {
  buildDefaultCoinSources,
  coinSourcesToMetadata,
  didXHandlesChange,
  fetchCoinSources,
  normalizeXHandles,
  pickMaxTweetId,
  upsertCoinSources,
} from './coinSources';
import { fetchTreeNewsForCoin } from './treeNews';
import { getCoinVoteScore, getTodayVoteCounts } from './coinVotes';
import CoinEventsOverlay from './CoinEventsOverlay';
import CoinTimelineSection from './CoinTimelineSection';
import CoinOnChainSection from './CoinOnChainSection';
import { BTC_BENCHMARK_MARKET, computeRollingVsBtc } from './btcComparison';

const BTC_BENCHMARK_CACHE_TTL_MS = 5 * 60 * 1000;
const btcBenchmarkCache = new Map();

async function loadBtcBenchmarkCandles(timeframeId) {
  const cached = btcBenchmarkCache.get(timeframeId);
  if (cached && Date.now() - cached.fetchedAt < BTC_BENCHMARK_CACHE_TTL_MS) {
    return cached.candles;
  }
  const page = await fetchCandlesPage(BTC_BENCHMARK_MARKET, timeframeId);
  const rows = Array.isArray(page?.candles) ? page.candles : [];
  if (rows.length) {
    btcBenchmarkCache.set(timeframeId, { fetchedAt: Date.now(), candles: rows });
  }
  return rows;
}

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
    kijun: '#d92d20',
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

function formatTokenSupply(value) {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1_000_000_000_000) return `${(value / 1_000_000_000_000).toFixed(2)}T`;
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(2)}K`;
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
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

const DERIVATIVES_CACHE_TTL_MS = 60 * 1000;
const derivativesCache = new Map();
const footprintCache = new Map();
const DATA_WINDOW_STORAGE_KEY = 'coinwatch-chart-data-window-v1';

function loadDataWindowPref() {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(DATA_WINDOW_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

function formatSignedCompactUsd(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const sign = n < 0 ? '-' : (n > 0 ? '+' : '');
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function formatCompactUsdAxis(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function getDefaultVisibleBars(timeframeId) {
  if (timeframeId === '1w' || timeframeId === '1M') return 120;
  if (timeframeId === '1h') return 168;
  if (timeframeId === '15m' || timeframeId === '5m') return 150;
  return 180;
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
  canUseAI = false,
  accessToken = '',
  marketCap = null,
  marketStats = null,
  coinVote = null,
  onVoteCoin = null,
  isSavingVote = false,
  prevCoin = null,
  nextCoin = null,
  coinPositionLabel = '',
  onNavigateCoin = null,
}) {
  const [timeframe, setTimeframe] = useState('1d');
  const [chartType, setChartType] = useState('candles');
  const [candles, setCandles] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [error, setError] = useState('');
  const [hoveredCandle, setHoveredCandle] = useState(null);
  const [metadata, setMetadata] = useState(null);
  const [isLoadingMetadata, setIsLoadingMetadata] = useState(false);
  const [showEvents, setShowEvents] = useState(loadShowEventsPref);
  const [events, setEvents] = useState([]);
  const [isLoadingEvents, setIsLoadingEvents] = useState(false);
  const [eventsError, setEventsError] = useState('');
  const [coinSources, setCoinSources] = useState(null);
  const canUseAiFeatures = Boolean(isOwner || canUseAI);
  const [isSavingSources, setIsSavingSources] = useState(false);
  const [isSyncingAI, setIsSyncingAI] = useState(false);
  const [syncStatus, setSyncStatus] = useState(null);
  const [hasSavedAiEvents, setHasSavedAiEvents] = useState(false);
  const [timelineSummary, setTimelineSummary] = useState(null);
  const [isSummarizingTimeline, setIsSummarizingTimeline] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [eventFilter, setEventFilter] = useState('all');
  const [selectedEventId, setSelectedEventId] = useState(null);
  const [hoveredEventId, setHoveredEventId] = useState(null);
  const [focusScrollNonce, setFocusScrollNonce] = useState(0);
  const [activeTab, setActiveTab] = useState('fa');
  const [chartRevision, setChartRevision] = useState(0);
  const [indicators, setIndicators] = useState(() => loadIndicatorPrefs());
  const [showIndicatorsMenu, setShowIndicatorsMenu] = useState(false);
  const [indicatorSearch, setIndicatorSearch] = useState('');
  const [btcCandles, setBtcCandles] = useState([]);
  const [derivativesData, setDerivativesData] = useState(null);
  const [isLoadingDerivatives, setIsLoadingDerivatives] = useState(false);
  const [footprintSubCandles, setFootprintSubCandles] = useState([]);
  const [isLoadingFootprint, setIsLoadingFootprint] = useState(false);
  const [isChartFullscreen, setIsChartFullscreen] = useState(false);
  const isChartFullscreenRef = useRef(false);
  const [showDataWindow, setShowDataWindow] = useState(loadDataWindowPref);

  const handleToggleDataWindow = useCallback(() => {
    setShowDataWindow((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(DATA_WINDOW_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    isChartFullscreenRef.current = isChartFullscreen;
  }, [isChartFullscreen]);

  useEffect(() => {
    if (!isChartFullscreen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !showIndicatorsMenu) {
        setIsChartFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isChartFullscreen, showIndicatorsMenu]);

  useEffect(() => {
    if (!onNavigateCoin || (!prevCoin && !nextCoin)) return undefined;
    const handleKeyDown = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (
        target
        && (target.tagName === 'INPUT'
          || target.tagName === 'TEXTAREA'
          || target.tagName === 'SELECT'
          || target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'ArrowLeft' && prevCoin) {
        event.preventDefault();
        onNavigateCoin(prevCoin);
      } else if (event.key === 'ArrowRight' && nextCoin) {
        event.preventDefault();
        onNavigateCoin(nextCoin);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [nextCoin, onNavigateCoin, prevCoin]);

  const chartHostRef = useRef(null);
  const indicatorsMenuRef = useRef(null);
  const chartRef = useRef(null);
  const priceSeriesRef = useRef(null);
  const kijunSeriesRef = useRef(null);
  const volumeSeriesRef = useRef(null);
  const kijunLineRef = useRef(null);
  const indicatorSeriesRef = useRef([]);
  const candlesRef = useRef([]);
  const candlesByTimeRef = useRef(new Map());
  const requestIdRef = useRef(0);
  const eventsRequestIdRef = useRef(0);
  const savedDbEventsRef = useRef([]);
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
    setIsLoading(true);
    setError('');
    try {
      const page = await fetchCandlesPage(coin, nextTimeframe);
      if (requestIdRef.current !== requestId) return;
      if (!page.candles.length) {
        setCandles([]);
        setError('No chart candles returned by the exchange for this interval.');
      } else {
        shouldFitRef.current = true;
        preserveRangeRef.current = null;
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

    (async () => {
      try {
        const dbResult = await fetchCoinSources(coin.symbol);
        if (cancelled) return;
        const dbRow = dbResult?.data || null;
        if (dbRow) {
          setCoinSources(dbRow);
          const dbMeta = coinSourcesToMetadata(dbRow, coin.name);
          if (dbMeta) {
            setMetadata(dbMeta);
            setIsLoadingMetadata(false);
            return;
          }
        }
      } catch (err) {
        console.warn('Unable to read coin_sources, falling back to CoinPaprika:', err);
      }

      try {
        const fallbackMeta = await fetchCoinMetadata(coin.symbol);
        if (!cancelled) setMetadata(fallbackMeta);
      } catch (err) {
        console.error('Unable to load project metadata:', err);
        if (!cancelled) setMetadata({ unavailable: true });
      } finally {
        if (!cancelled) setIsLoadingMetadata(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [coin.symbol, coin.name]);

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

  const effectiveCoinSources = useMemo(() => {
    const defaults = buildDefaultCoinSources(coin.symbol, metadata);
    if (!coinSources) return defaults;
    return {
      ...defaults,
      ...coinSources,
      x_handles: coinSources.x_handles?.length ? coinSources.x_handles : defaults.x_handles,
      blog_urls: Array.isArray(coinSources.blog_urls) ? coinSources.blog_urls : [],
      website_url: coinSources.website_url || defaults.website_url,
      github_url: coinSources.github_url || defaults.github_url,
      docs_url: coinSources.docs_url || defaults.docs_url,
    };
  }, [coin.symbol, coinSources, metadata]);

  const mergeSavedAndLiveEvents = useCallback((savedEvents, liveTreeItems, syncedAtIso) => {
    const hasSaved = Array.isArray(savedEvents) && savedEvents.length > 0;
    const isAiSynced = Boolean(syncedAtIso);
    if (!hasSaved && !isAiSynced) {
      return Array.isArray(liveTreeItems) ? liveTreeItems : [];
    }
    const cutoffMs = isAiSynced ? Date.parse(syncedAtIso) : savedEvents[0].timestamp;
    const seenUrls = new Set();
    const seenTitles = new Set();
    for (const item of (hasSaved ? savedEvents : [])) {
      const cleanUrl = String(item.url || '').replace(/\/+$/, '').toLowerCase();
      if (cleanUrl) seenUrls.add(cleanUrl);
      const titleKey = String(item.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 42);
      if (titleKey) seenTitles.add(titleKey);
    }

    const freshLive = (Array.isArray(liveTreeItems) ? liveTreeItems : []).filter((item) => {
      if (!Number.isFinite(cutoffMs) || item.timestamp <= cutoffMs) return false;
      const cleanUrl = String(item.url || '').replace(/\/+$/, '').toLowerCase();
      if (cleanUrl && seenUrls.has(cleanUrl)) return false;
      const titleKey = String(item.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 42);
      if (titleKey && seenTitles.has(titleKey)) return false;
      return true;
    });

    return sortEventsDesc([...freshLive, ...(hasSaved ? savedEvents : [])]);
  }, []);

  const loadTreeNews = useCallback(async (forceRefresh = false) => {
    const requestId = eventsRequestIdRef.current + 1;
    eventsRequestIdRef.current = requestId;
    setIsLoadingEvents(true);
    setEventsError('');

    try {
      const [sourcesRes, savedRes, summaryRes, liveRes] = await Promise.allSettled([
        fetchCoinSources(coin.symbol),
        fetchSupabaseCoinEvents(coin.symbol),
        fetchSupabaseCoinSummary(coin.symbol),
        fetchTreeNewsForCoin({
          symbol: coin.symbol,
          name: metadata?.name || coin.name || coin.symbol,
          forceRefresh,
        }),
      ]);

      if (eventsRequestIdRef.current !== requestId) return;

      const loadedSources = sourcesRes.status === 'fulfilled' ? sourcesRes.value?.data : null;
      if (loadedSources) setCoinSources(loadedSources);

      const loadedSummary = summaryRes.status === 'fulfilled' ? summaryRes.value?.summary : null;
      setTimelineSummary(loadedSummary || null);

      const savedEvents = savedRes.status === 'fulfilled' && savedRes.value?.fromSupabase
        ? savedRes.value.events
        : [];
      savedDbEventsRef.current = savedEvents;
      const liveItems = liveRes.status === 'fulfilled' ? liveRes.value : [];

      if (liveRes.status === 'rejected' && !savedEvents.length) {
        console.error('Unable to load Tree News feed:', liveRes.reason);
        setEventsError(liveRes.reason?.message || 'Unable to load live news from Tree News.');
      }

      setHasSavedAiEvents(savedEvents.length > 0);
      setEvents(mergeSavedAndLiveEvents(savedEvents, liveItems, loadedSources?.timeline_synced_at));
    } catch (err) {
      if (eventsRequestIdRef.current !== requestId) return;
      console.error('Unable to load project timeline:', err);
      setEventsError(err?.message || 'Unable to load project timeline.');
    } finally {
      if (eventsRequestIdRef.current === requestId) {
        setIsLoadingEvents(false);
      }
    }
  }, [coin.symbol, coin.name, metadata?.name, mergeSavedAndLiveEvents]);

  const handleSaveCoinSources = useCallback(async (draft) => {
    setIsSavingSources(true);
    try {
      const nextHandles = normalizeXHandles(draft.x_handles);
      const handlesChanged = didXHandlesChange(effectiveCoinSources.x_handles, nextHandles);
      const nextExtraLinks = {
        ...(effectiveCoinSources.extra_links || {}),
        manual_override: true,
      };
      if (handlesChanged) {
        delete nextExtraLinks.last_x_tweet_id;
      }

      const payload = {
        ...effectiveCoinSources,
        ...draft,
        x_handles: nextHandles,
        extra_links: nextExtraLinks,
      };
      if (handlesChanged) {
        payload.timeline_synced_at = null;
      }

      const { data, tableMissing, error } = await upsertCoinSources(coin.symbol, payload);
      if (tableMissing) {
        throw new Error('Table coin_sources is not created yet. Run the latest SQL migration in Supabase.');
      }
      if (error) throw error;
      setCoinSources(data);
      const nextMeta = coinSourcesToMetadata(data, coin.name);
      if (nextMeta) {
        setMetadata((prev) => ({
          ...nextMeta,
          description: nextMeta.description || prev?.description || '',
          contracts: nextMeta.contracts?.length ? nextMeta.contracts : (prev?.contracts || []),
        }));
      }
      setSyncStatus({
        tone: 'info',
        message: handlesChanged
          ? `Saved sources for ${coin.symbol}. Next Sync AI will rescan the last 30 days for the updated X handles.`
          : `Saved sources for ${coin.symbol}.`,
        warnings: [],
      });
    } finally {
      setIsSavingSources(false);
    }
  }, [coin.symbol, effectiveCoinSources]);

  const handleSyncTimelineAI = useCallback(async () => {
    if (!canUseAiFeatures || isSyncingAI) return;
    setIsSyncingAI(true);
    setSyncStatus(null);
    setEventsError('');

    try {
      const cutoff30dMs = Date.now() - 30 * 86400000;
      const recentExisting = savedDbEventsRef.current.filter(
        (ev) => Number.isFinite(ev.timestamp) && ev.timestamp >= cutoff30dMs,
      );

      const result = await syncCoinTimelineWithAI({
        coin,
        metadata,
        sources: effectiveCoinSources,
        existingEvents: recentExisting,
        accessToken,
      });

      const stats = result.stats || {};
      const statsText = `X: ${stats.x || 0} · Blog: ${stats.blog || 0} · Tree: ${stats.treeNews || 0}`;

      if (!result.savedOnServer && isOwner) {
        if (Array.isArray(result.replacesExistingIds) && result.replacesExistingIds.length > 0) {
          await Promise.allSettled(
            result.replacesExistingIds.map((oldId) => deleteSupabaseCoinEvent(oldId)),
          );
        }

        if (result.events.length > 0) {
          const { error: upsertError } = await upsertSupabaseCoinEvents(coin.symbol, result.events, 'ai_sync');
          if (upsertError) {
            throw new Error(upsertError.message || 'Unable to save updated events to Supabase.');
          }
        }

        // Automatically prune saved timeline events older than 30 days on every Update
        await pruneOldSupabaseCoinEvents(coin.symbol, 30);

        const nextTweetId = pickMaxTweetId(
          effectiveCoinSources?.extra_links?.last_x_tweet_id,
          result.latestXTweetId,
        );
        const replacedSet = new Set(Array.isArray(result.replacesExistingIds) ? result.replacesExistingIds : []);
        const remainingExistingCount = recentExisting.filter((ev) => !replacedSet.has(ev.id)).length;
        const totalEventsAfterSync = result.events.length + remainingExistingCount;

        const nextExtraLinks = { ...(effectiveCoinSources.extra_links || {}) };
        if (nextTweetId) nextExtraLinks.last_x_tweet_id = nextTweetId;
        if (totalEventsAfterSync > 0) {
          delete nextExtraLinks.timeline_empty_note;
        } else {
          nextExtraLinks.timeline_empty_note = result.emptyNote
            || 'Checked tracked sources — no notable product, tokenomics, or exchange updates found in the last 30 days.';
        }

        const { data: updatedSources, tableMissing } = await upsertCoinSources(coin.symbol, {
          ...effectiveCoinSources,
          extra_links: nextExtraLinks,
          timeline_synced_at: result.generatedAt,
        });
        if (!tableMissing && updatedSources) {
          setCoinSources(updatedSources);
        }
      }

      await loadTreeNews(true);

      setSyncStatus({
        tone: 'info',
        message: result.events.length > 0
          ? `Updated ${result.events.length} event${result.events.length === 1 ? '' : 's'} (${statsText})`
          : `No new key events (${statsText})`,
        warnings: result.warnings || [],
      });
    } catch (err) {
      setSyncStatus({
        tone: 'error',
        message: err?.message || 'Unable to update timeline.',
        warnings: [],
      });
    } finally {
      setIsSyncingAI(false);
    }
  }, [accessToken, canUseAiFeatures, coin, effectiveCoinSources, isOwner, isSyncingAI, loadTreeNews, metadata]);

  useEffect(() => {
    setEvents([]);
    setCoinSources(null);
    setHasSavedAiEvents(false);
    setSyncStatus(null);
    setTimelineSummary(null);
    setSummaryError('');
    setEventFilter('all');
    setSelectedEventId(null);
    setHoveredEventId(null);
    setEventsError('');
    loadTreeNews(false);

    return () => {
      eventsRequestIdRef.current += 1;
    };
  }, [loadTreeNews]);

  const handleToggleEvents = useCallback(() => {
    setShowEvents((current) => {
      const next = !current;
      saveShowEventsPref(next);
      return next;
    });
  }, []);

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

  const kijunIndicator = useMemo(
    () => indicators.find((item) => item.kind === 'kijun') || null,
    [indicators],
  );
  const showKijun = Boolean(kijunIndicator?.enabled);
  const kijunPeriod = kijunIndicator?.period || 26;
  const kijunPoints = useMemo(
    () => (showKijun ? computeKijunSeries(candles, kijunPeriod) : []),
    [candles, showKijun, kijunPeriod],
  );
  const kijunByTime = useMemo(
    () => new Map(kijunPoints.map((point) => [point.time, point.value])),
    [kijunPoints],
  );

  const isBtcCoin = String(coin?.symbol || '').trim().toUpperCase() === 'BTC';
  const enabledIndicators = useMemo(
    () => indicators.filter((item) => item.enabled && !(item.kind === 'vsBtc' && isBtcCoin)),
    [indicators, isBtcCoin],
  );
  const isVsBtcEnabled = !isBtcCoin && enabledIndicators.some((item) => item.kind === 'vsBtc');
  const footprintIndicator = enabledIndicators.find((item) => item.kind === 'footprint') || null;
  const isFootprintEnabled = Boolean(footprintIndicator);
  const needsDerivatives = enabledIndicators.some((item) => (
    item.kind === 'spotPerpCvd'
    || item.kind === 'openInterest'
    || item.kind === 'fundingRate'
    || item.kind === 'orderbookLiquidity'
    || item.kind === 'liqHeatmap'
  ));

  const fetchDerivativesCached = useCallback(async (rawSymbol, tf) => {
    const cleanSymbol = String(rawSymbol || '').trim().toUpperCase();
    if (!cleanSymbol) return null;
    const key = `${cleanSymbol}:${tf}`;
    const hit = derivativesCache.get(key);
    const ttl = hit?.usable ? DERIVATIVES_CACHE_TTL_MS : 10 * 1000;
    if (hit && (Date.now() - hit.at) < ttl) {
      return hit.data;
    }
    const data = await fetchDerivativesWithFallback(cleanSymbol, tf);
    derivativesCache.set(key, {
      at: Date.now(),
      data,
      usable: hasUsableDerivativesData(data),
    });
    return data;
  }, []);

  useEffect(() => {
    setDerivativesData(null);
    setFootprintSubCandles([]);
  }, [coin.symbol, timeframe]);

  useEffect(() => {
    if (!isFootprintEnabled) return undefined;
    const key = `${coin.provider}:${coin.instrument || coin.symbol}:${timeframe}`;
    const hit = footprintCache.get(key);
    if (hit && (Date.now() - hit.at) < DERIVATIVES_CACHE_TTL_MS) {
      setFootprintSubCandles(hit.data);
      return undefined;
    }

    let cancelled = false;
    setIsLoadingFootprint(true);
    fetchFootprintSubCandles(coin, timeframe)
      .then((rows) => {
        if (cancelled) return;
        footprintCache.set(key, { at: Date.now(), data: rows });
        setFootprintSubCandles(rows);
      })
      .catch((err) => {
        console.error('Unable to load footprint sub-candles:', err);
        if (!cancelled) setFootprintSubCandles([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingFootprint(false);
      });

    return () => {
      cancelled = true;
    };
  }, [coin, isFootprintEnabled, timeframe]);

  useEffect(() => {
    if (!needsDerivatives) return undefined;
    let cancelled = false;
    setIsLoadingDerivatives(true);
    fetchDerivativesCached(coin.symbol, timeframe)
      .then((data) => {
        if (!cancelled) setDerivativesData(data || null);
      })
      .catch((err) => {
        console.error('Unable to load derivatives data:', err);
        if (!cancelled) setDerivativesData(null);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingDerivatives(false);
      });
    return () => {
      cancelled = true;
    };
  }, [coin.symbol, fetchDerivativesCached, needsDerivatives, timeframe]);

  useEffect(() => {
    if (!isVsBtcEnabled) return undefined;
    let cancelled = false;
    loadBtcBenchmarkCandles(timeframe)
      .then((rows) => {
        if (!cancelled) setBtcCandles(rows);
      })
      .catch((err) => {
        console.error('Unable to load BTC benchmark candles:', err);
        if (!cancelled) setBtcCandles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isVsBtcEnabled, timeframe]);

  const activeOscillatorCount = useMemo(
    () => enabledIndicators.filter((item) => item.group === 'oscillator').length,
    [enabledIndicators],
  );
  const chartHeight = 600 + activeOscillatorCount * 150;

  const computedIndicators = useMemo(() => {
    if (!candles.length || !enabledIndicators.length) return [];
    return enabledIndicators.map((ind) => {
      if (ind.kind === 'ema') return { ind, data: computeEMA(candles, ind.period) };
      if (ind.kind === 'sma') return { ind, data: computeSMA(candles, ind.period) };
      if (ind.kind === 'bb') return { ind, data: computeBollingerBands(candles, ind.period, ind.stdDev) };
      if (ind.kind === 'vwap') return { ind, data: computeVWAP(candles) };
      if (ind.kind === 'supertrend') return { ind, data: computeSupertrend(candles, ind.period, ind.multiplier) };
      if (ind.kind === 'ichimoku') return { ind, data: computeIchimoku(candles, ind.tenkan, ind.kijun, ind.senkouB) };
      if (ind.kind === 'orderbookLiquidity') return { ind, data: derivativesData?.orderbook || null };
      if (ind.kind === 'liqHeatmap') {
        return {
          ind,
          data: computeEstimatedLiquidationHeatmap(candles, derivativesData?.openInterest || []),
        };
      }
      if (ind.kind === 'footprint') {
        const { parentStepSec } = getFootprintSubInterval(timeframe);
        return {
          ind,
          data: footprintSubCandles.length
            ? computeFootprintProfiles(candles, footprintSubCandles, {
              rows: ind.rows || 10,
              parentStepSec,
            })
            : [],
        };
      }
      if (ind.kind === 'rsi') return { ind, data: computeRSI(candles, ind.period) };
      if (ind.kind === 'macd') return { ind, data: computeMACD(candles, ind.fast, ind.slow, ind.signal) };
      if (ind.kind === 'atr') return { ind, data: computeATR(candles, ind.period) };
      if (ind.kind === 'stochRsi') return { ind, data: computeStochRSI(candles, ind.rsiPeriod, ind.stochPeriod, ind.kSmooth, ind.dSmooth) };
      if (ind.kind === 'volumeDelta') return { ind, data: computeVolumeDelta(candles) };
      if (ind.kind === 'cvd') return { ind, data: computeCVD(candles) };
      if (ind.kind === 'spotPerpCvd') {
        return {
          ind,
          data: derivativesData?.perpCandles?.length
            ? computeSpotVsPerpCVD(candles, derivativesData.perpCandles, 300)
            : null,
        };
      }
      if (ind.kind === 'openInterest') {
        return {
          ind,
          data: alignDerivativesSeriesToCandles(derivativesData?.openInterest || [], candles, {
            valueKey: 'oiUsd',
            agg: 'last',
          }),
        };
      }
      if (ind.kind === 'fundingRate') {
        return {
          ind,
          data: alignDerivativesSeriesToCandles(derivativesData?.fundingRates || [], candles, {
            valueKey: 'rate',
            agg: 'avg',
          }),
        };
      }
      if (ind.kind === 'vsBtc') {
        return {
          ind,
          data: (!isBtcCoin && btcCandles.length)
            ? computeRollingVsBtc(candles, btcCandles, {
              lookbackDays: ind.period || 14,
              isDaily: timeframeConfig.isDaily,
            })
            : null,
        };
      }
      return { ind, data: [] };
    });
  }, [btcCandles, candles, derivativesData, enabledIndicators, footprintSubCandles, isBtcCoin, timeframe, timeframeConfig.isDaily]);

  const indicatorReadoutMaps = useMemo(() => {
    return computedIndicators.map(({ ind, data }) => {
      if (ind.kind === 'ema' || ind.kind === 'sma' || ind.kind === 'vwap' || ind.kind === 'rsi' || ind.kind === 'atr') {
        const tag = ind.period ? `${ind.label} ${ind.period}` : ind.label;
        return {
          id: ind.id,
          label: tag,
          color: ind.color,
          kind: ind.kind,
          map: new Map(data.map((p) => [p.time, p.value])),
        };
      }
      if (ind.kind === 'supertrend') {
        return {
          id: ind.id,
          label: `ST ${ind.period}`,
          color: '#22c55e',
          kind: ind.kind,
          map: new Map(data.map((p) => [p.time, p.value])),
        };
      }
      if (ind.kind === 'macd') {
        return {
          id: ind.id,
          label: 'MACD',
          color: '#3b82f6',
          kind: ind.kind,
          map: new Map(data.macd.map((p) => [p.time, p.value])),
        };
      }
      if (ind.kind === 'stochRsi') {
        return {
          id: ind.id,
          label: 'StochRSI %K',
          color: '#3b82f6',
          kind: ind.kind,
          map: new Map(data.k.map((p) => [p.time, p.value])),
        };
      }
      if (ind.kind === 'vsBtc' && data?.points?.length) {
        return {
          id: ind.id,
          label: `VS BTC ${data.windowLabel || `${ind.period || 14}D`}`,
          color: ind.color,
          kind: 'vsBtc',
          map: new Map(data.points.map((p) => [p.time, p])),
        };
      }
      if (ind.kind === 'volumeDelta' && Array.isArray(data) && data.length) {
        return {
          id: ind.id,
          label: 'Delta',
          color: ind.color,
          kind: 'volumeDelta',
          map: new Map(data.map((p) => [p.time, p.value])),
        };
      }
      if (ind.kind === 'cvd' && Array.isArray(data) && data.length) {
        return {
          id: ind.id,
          label: 'CVD',
          color: ind.color,
          kind: 'cvd',
          map: new Map(data.map((p) => [p.time, p.value])),
        };
      }
      if (ind.kind === 'spotPerpCvd' && data?.spot?.length) {
        const perpMap = new Map(data.perp.map((p) => [p.time, p.value]));
        return {
          id: ind.id,
          label: 'Spot/Perp CVD',
          color: '#f59e0b',
          kind: 'spotPerpCvd',
          map: new Map(data.spot.map((p) => [p.time, { spot: p.value, perp: perpMap.get(p.time) }])),
        };
      }
      if (ind.kind === 'openInterest' && Array.isArray(data) && data.length) {
        return {
          id: ind.id,
          label: 'OI',
          color: ind.color,
          kind: 'openInterest',
          map: new Map(data.map((p) => [p.time, p.oiUsd])),
        };
      }
      if (ind.kind === 'fundingRate' && Array.isArray(data) && data.length) {
        return {
          id: ind.id,
          label: 'Funding',
          color: ind.color,
          kind: 'fundingRate',
          map: new Map(data.map((p) => [p.time, p.rate * 100])),
        };
      }
      return null;
    }).filter(Boolean);
  }, [computedIndicators]);

  const updateIndicators = useCallback((updater) => {
    setIndicators((current) => {
      const next = typeof updater === 'function' ? updater(current) : updater;
      saveIndicatorPrefs(next);
      return next;
    });
  }, []);

  const toggleIndicator = useCallback((id) => {
    updateIndicators((current) => current.map((item) => (
      item.id === id ? { ...item, enabled: !item.enabled } : item
    )));
  }, [updateIndicators]);

  const updateIndicatorParam = useCallback((id, key, value) => {
    updateIndicators((current) => current.map((item) => (
      item.id === id ? { ...item, [key]: value } : item
    )));
  }, [updateIndicators]);

  useEffect(() => {
    if (!showIndicatorsMenu) return undefined;
    const handleMouseDown = (event) => {
      if (indicatorsMenuRef.current && !indicatorsMenuRef.current.contains(event.target)) {
        setShowIndicatorsMenu(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setShowIndicatorsMenu(false);
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showIndicatorsMenu]);

  const filteredIndicators = useMemo(() => {
    const base = isBtcCoin ? indicators.filter((item) => item.kind !== 'vsBtc') : indicators;
    const q = indicatorSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter((item) => (
      item.label.toLowerCase().includes(q)
      || item.kind.toLowerCase().includes(q)
      || String(item.period || '').includes(q)
    ));
  }, [indicatorSearch, indicators, isBtcCoin]);

  const activeCandle = hoveredCandle || (candles.length ? candles[candles.length - 1] : null);
  const activeKijun = activeCandle ? kijunByTime.get(activeCandle.time) ?? null : null;
  const activeCandleChange = activeCandle && activeCandle.open > 0
    ? ((activeCandle.close - activeCandle.open) / activeCandle.open) * 100
    : null;

  const dataWindowSections = useMemo(() => {
    if (!activeCandle) return [];
    const t = activeCandle.time;
    const priceTone = activeCandle.close >= activeCandle.open ? 'pos' : 'neg';

    const priceRows = [
      { id: 'open', label: 'Open', value: formatPrice(activeCandle.open) },
      { id: 'high', label: 'High', value: formatPrice(activeCandle.high) },
      { id: 'low', label: 'Low', value: formatPrice(activeCandle.low) },
      { id: 'close', label: 'Close', value: formatPrice(activeCandle.close), tone: priceTone },
      {
        id: 'change',
        label: 'Change',
        value: activeCandleChange !== null ? formatPercent(activeCandleChange) : '—',
        tone: activeCandleChange === null ? undefined : (activeCandleChange >= 0 ? 'pos' : 'neg'),
      },
      { id: 'volume', label: 'Volume', value: formatCompact(activeCandle.volume) },
    ];

    const flowRows = [];
    const techRows = [];

    if (showKijun) {
      techRows.push({
        id: 'kijun-main',
        label: `Kijun ${kijunPeriod}`,
        color: '#d92d20',
        value: activeKijun !== null ? formatPrice(activeKijun) : '—',
      });
    }

    for (const { ind, data } of computedIndicators) {
      if (ind.kind === 'volumeDelta') {
        const pt = Array.isArray(data) ? data.find((p) => p.time === t) : null;
        flowRows.push({
          id: `${ind.id}-delta`,
          label: 'Delta',
          value: pt && Number.isFinite(pt.value) ? formatSignedCompactUsd(pt.value) : '—',
          tone: pt && Number.isFinite(pt.value) ? (pt.value >= 0 ? 'pos' : 'neg') : undefined,
        });
        flowRows.push({
          id: `${ind.id}-buy`,
          label: 'Buy Vol',
          color: '#22c55e',
          value: pt && Number.isFinite(pt.buy) ? formatCompact(pt.buy) : '—',
        });
        flowRows.push({
          id: `${ind.id}-sell`,
          label: 'Sell Vol',
          color: '#ef4444',
          value: pt && Number.isFinite(pt.sell) ? formatCompact(pt.sell) : '—',
        });
      } else if (ind.kind === 'cvd') {
        const pt = Array.isArray(data) ? data.find((p) => p.time === t) : null;
        flowRows.push({
          id: ind.id,
          label: 'CVD',
          color: ind.color,
          value: pt && Number.isFinite(pt.value) ? formatSignedCompactUsd(pt.value) : '—',
        });
      } else if (ind.kind === 'spotPerpCvd') {
        const spotPt = data?.spot?.find((p) => p.time === t);
        const perpPt = data?.perp?.find((p) => p.time === t);
        flowRows.push({
          id: `${ind.id}-spot`,
          label: 'Spot CVD',
          color: '#22c55e',
          value: spotPt && Number.isFinite(spotPt.value) ? formatSignedCompactUsd(spotPt.value) : '—',
        });
        flowRows.push({
          id: `${ind.id}-perp`,
          label: 'Perp CVD',
          color: '#f59e0b',
          value: perpPt && Number.isFinite(perpPt.value) ? formatSignedCompactUsd(perpPt.value) : '—',
        });
      } else if (ind.kind === 'openInterest') {
        const pt = Array.isArray(data) ? data.find((p) => p.time === t) : null;
        flowRows.push({
          id: ind.id,
          label: 'OI',
          color: ind.color,
          value: pt && Number.isFinite(pt.oiUsd) ? formatCompact(pt.oiUsd) : '—',
        });
      } else if (ind.kind === 'fundingRate') {
        const pt = Array.isArray(data) ? data.find((p) => p.time === t) : null;
        const pct = pt && Number.isFinite(pt.rate) ? pt.rate * 100 : null;
        flowRows.push({
          id: ind.id,
          label: 'Funding',
          value: pct !== null ? `${pct > 0 ? '+' : ''}${pct.toFixed(4)}%` : '—',
          tone: pct !== null ? (pct >= 0 ? 'pos' : 'neg') : undefined,
        });
      } else if (ind.kind === 'footprint') {
        const fp = Array.isArray(data) ? data.find((p) => p.time === t) : null;
        const pocBin = fp?.rows?.[fp.pocIndex];
        const pocPrice = pocBin ? (pocBin.priceLow + pocBin.priceHigh) / 2 : null;
        flowRows.push({
          id: `${ind.id}-poc`,
          label: 'FP POC',
          color: ind.color,
          value: Number.isFinite(pocPrice) ? formatPrice(pocPrice) : '—',
        });
        flowRows.push({
          id: `${ind.id}-buy`,
          label: 'FP Buy',
          color: '#22c55e',
          value: fp && Number.isFinite(fp.totalBuy) ? formatCompact(fp.totalBuy) : '—',
        });
        flowRows.push({
          id: `${ind.id}-sell`,
          label: 'FP Sell',
          color: '#ef4444',
          value: fp && Number.isFinite(fp.totalSell) ? formatCompact(fp.totalSell) : '—',
        });
        flowRows.push({
          id: `${ind.id}-delta`,
          label: 'FP Delta',
          value: fp && Number.isFinite(fp.delta) ? formatSignedCompactUsd(fp.delta) : '—',
          tone: fp && Number.isFinite(fp.delta) ? (fp.delta >= 0 ? 'pos' : 'neg') : undefined,
        });
      } else if (ind.kind === 'orderbookLiquidity') {
        const ob = derivativesData?.orderbook;
        flowRows.push({
          id: `${ind.id}-ratio`,
          label: 'Bid/Ask ±5%',
          color: '#22c55e',
          value: Number.isFinite(ob?.bidRatio5Pct)
            ? `${(ob.bidRatio5Pct * 100).toFixed(0)}% / ${((1 - ob.bidRatio5Pct) * 100).toFixed(0)}%`
            : '—',
        });
        if (ob?.topBidWall) {
          flowRows.push({
            id: `${ind.id}-bid-wall`,
            label: 'Top Bid',
            color: '#22c55e',
            value: `${formatPrice(ob.topBidWall.price)} (${formatCompact(ob.topBidWall.usd)})`,
          });
        }
        if (ob?.topAskWall) {
          flowRows.push({
            id: `${ind.id}-ask-wall`,
            label: 'Top Ask',
            color: '#ef4444',
            value: `${formatPrice(ob.topAskWall.price)} (${formatCompact(ob.topAskWall.usd)})`,
          });
        }
      } else if (ind.kind === 'ichimoku') {
        const tenkanPt = data?.tenkan?.find((p) => p.time === t);
        const kijunPt = data?.kijun?.find((p) => p.time === t);
        const spanAPt = data?.senkouA?.find((p) => p.time === t);
        const spanBPt = data?.senkouB?.find((p) => p.time === t);
        const chikouPt = data?.chikou?.find((p) => p.time === t);
        techRows.push({
          id: `${ind.id}-tenkan`,
          label: 'Tenkan',
          color: 'rgba(41, 98, 255, 0.9)',
          value: tenkanPt ? formatPrice(tenkanPt.value) : '—',
        });
        techRows.push({
          id: `${ind.id}-kijun`,
          label: 'Ichi Kijun',
          color: '#d92d20',
          value: kijunPt ? formatPrice(kijunPt.value) : '—',
        });
        techRows.push({
          id: `${ind.id}-spana`,
          label: 'Span A',
          value: spanAPt ? formatPrice(spanAPt.value) : '—',
        });
        techRows.push({
          id: `${ind.id}-spanb`,
          label: 'Span B',
          color: '#e5989b',
          value: spanBPt ? formatPrice(spanBPt.value) : '—',
        });
        techRows.push({
          id: `${ind.id}-chikou`,
          label: 'Chikou',
          color: 'rgba(76, 175, 80, 0.9)',
          value: chikouPt ? formatPrice(chikouPt.value) : '—',
        });
      } else if (ind.kind === 'rsi') {
        const pt = Array.isArray(data) ? data.find((p) => p.time === t) : null;
        techRows.push({
          id: ind.id,
          label: `RSI ${ind.period}`,
          color: ind.color,
          value: pt && Number.isFinite(pt.value) ? pt.value.toFixed(1) : '—',
        });
      } else if (ind.kind === 'macd') {
        const macdPt = data?.macd?.find((p) => p.time === t);
        const sigPt = data?.signal?.find((p) => p.time === t);
        const histPt = data?.histogram?.find((p) => p.time === t);
        techRows.push({
          id: `${ind.id}-macd`,
          label: 'MACD',
          color: '#3b82f6',
          value: macdPt && Number.isFinite(macdPt.value) ? macdPt.value.toFixed(4) : '—',
        });
        techRows.push({
          id: `${ind.id}-sig`,
          label: 'Signal',
          color: '#f59e0b',
          value: sigPt && Number.isFinite(sigPt.value) ? sigPt.value.toFixed(4) : '—',
        });
        techRows.push({
          id: `${ind.id}-hist`,
          label: 'Hist',
          value: histPt && Number.isFinite(histPt.value) ? histPt.value.toFixed(4) : '—',
          tone: histPt && Number.isFinite(histPt.value) ? (histPt.value >= 0 ? 'pos' : 'neg') : undefined,
        });
      } else if (ind.kind === 'atr') {
        const pt = Array.isArray(data) ? data.find((p) => p.time === t) : null;
        techRows.push({
          id: ind.id,
          label: `ATR ${ind.period}`,
          color: ind.color,
          value: pt && Number.isFinite(pt.value) ? formatPrice(pt.value) : '—',
        });
      } else if (ind.kind === 'stochRsi') {
        const kPt = data?.k?.find((p) => p.time === t);
        const dPt = data?.d?.find((p) => p.time === t);
        techRows.push({
          id: `${ind.id}-k`,
          label: 'Stoch %K',
          color: '#3b82f6',
          value: kPt && Number.isFinite(kPt.value) ? kPt.value.toFixed(1) : '—',
        });
        techRows.push({
          id: `${ind.id}-d`,
          label: 'Stoch %D',
          color: '#f59e0b',
          value: dPt && Number.isFinite(dPt.value) ? dPt.value.toFixed(1) : '—',
        });
      } else if (ind.kind === 'vsBtc') {
        const pt = data?.points?.find((p) => p.time === t);
        const label = `VS BTC ${data?.windowLabel || `${ind.period || 14}D`}`;
        techRows.push({
          id: `${ind.id}-spread`,
          label,
          value: pt && Number.isFinite(pt.spreadPct) ? formatPercent(pt.spreadPct) : '—',
          tone: pt && Number.isFinite(pt.spreadPct) ? (pt.spreadPct >= 0 ? 'pos' : 'neg') : undefined,
        });
        techRows.push({
          id: `${ind.id}-coin`,
          label: coin.symbol,
          value: pt && Number.isFinite(pt.coinPct) ? formatPercent(pt.coinPct) : '—',
          tone: pt && Number.isFinite(pt.coinPct) ? (pt.coinPct >= 0 ? 'pos' : 'neg') : undefined,
        });
        techRows.push({
          id: `${ind.id}-btc`,
          label: 'BTC',
          value: pt && Number.isFinite(pt.btcPct) ? formatPercent(pt.btcPct) : '—',
          tone: pt && Number.isFinite(pt.btcPct) ? (pt.btcPct >= 0 ? 'pos' : 'neg') : undefined,
        });
      }
    }

    const sections = [{ id: 'price', title: 'Price & Volume', rows: priceRows }];
    if (flowRows.length) {
      sections.push({ id: 'flow', title: 'Order Flow & Derivatives', rows: flowRows });
    }
    if (techRows.length) {
      sections.push({ id: 'tech', title: 'Overlays & Technicals', rows: techRows });
    }
    return sections;
  }, [
    activeCandle,
    activeCandleChange,
    activeKijun,
    coin.symbol,
    computedIndicators,
    derivativesData?.orderbook,
    formatCompact,
    formatPercent,
    formatPrice,
    kijunPeriod,
    showKijun,
  ]);

  const currentPrice = ticker?.price ?? (candles.length ? candles[candles.length - 1].close : NaN);
  const isWindowPositive = (windowStats.change ?? 0) >= 0;
  const kijunValue = Number.isFinite(kijunSignal?.kijunValue) ? kijunSignal.kijunValue : null;

  const handleSummarizeTimelineAI = useCallback(async () => {
    if (!canUseAiFeatures || isSummarizingTimeline) return;
    setIsSummarizingTimeline(true);
    setSummaryError('');
    try {
      const supplyCap = marketStats?.maxSupply ?? marketStats?.totalSupply ?? null;
      const fdv = (supplyCap && Number.isFinite(currentPrice) && currentPrice > 0)
        ? supplyCap * currentPrice
        : (marketStats?.fdv ?? null);
      const mcapFdvRatio = (Number.isFinite(marketCap) && marketCap > 0 && Number.isFinite(fdv) && fdv > 0)
        ? marketCap / fdv
        : null;
      const volume24h = ticker && Number.isFinite(ticker.volume) ? ticker.volume : null;
      const volMcapRatio = (Number.isFinite(volume24h) && volume24h >= 0 && Number.isFinite(marketCap) && marketCap > 0)
        ? volume24h / marketCap
        : null;
      const circulatingSupply = marketStats?.circulatingSupply
        ?? (Number.isFinite(marketCap) && Number.isFinite(currentPrice) && currentPrice > 0
          ? marketCap / currentPrice
          : null);
      const circulatingPct = (Number.isFinite(circulatingSupply) && Number.isFinite(supplyCap) && supplyCap > 0)
        ? Math.min(100, Math.max(0, (circulatingSupply / supplyCap) * 100))
        : null;

      const tokenomicsPayload = {
        price: Number.isFinite(currentPrice) ? currentPrice : null,
        change24h: Number.isFinite(ticker?.change) ? ticker.change : null,
        change7d: Number.isFinite(marketStats?.change7d) ? marketStats.change7d : null,
        volume24h,
        marketCap: Number.isFinite(marketCap) ? marketCap : null,
        marketCapChange24h: Number.isFinite(marketStats?.marketCapChange24h) ? marketStats.marketCapChange24h : null,
        rank: coin.market_cap_rank || marketStats?.rank || null,
        fdv: Number.isFinite(fdv) ? fdv : null,
        mcapFdvRatio,
        volMcapRatio,
        circulatingPct,
      };

      const wyckoffPayload = kijunSignal ? {
        aboveKijun: kijunSignal.aboveKijun ?? null,
        crossedToday: kijunSignal.status === 'yes',
        isIgnition: kijunSignal.isIgnition === true,
        kijunValue: Number.isFinite(kijunSignal.kijunValue) ? kijunSignal.kijunValue : null,
        candleClose: Number.isFinite(kijunSignal.candleClose) ? kijunSignal.candleClose : null,
        distKijunPct: Number.isFinite(kijunSignal.distKijunPct) ? kijunSignal.distKijunPct : null,
        rsBtc14d: Number.isFinite(kijunSignal.rsBtc14d) ? kijunSignal.rsBtc14d : null,
        atrRatio14_60: Number.isFinite(kijunSignal.atrRatio14_60) ? kijunSignal.atrRatio14_60 : null,
        range30dPct: Number.isFinite(kijunSignal.range30dPct) ? kijunSignal.range30dPct : null,
        pos60dPct: Number.isFinite(kijunSignal.pos60dPct) ? kijunSignal.pos60dPct : null,
        cmf14: Number.isFinite(kijunSignal.cmf14) ? kijunSignal.cmf14 : null,
        volumeChange24h: Number.isFinite(kijunSignal.volumeChange24h) ? kijunSignal.volumeChange24h : null,
      } : null;

      const lastFive = Array.isArray(candles) ? candles.slice(-5) : [];
      const lastCandlesSummary = lastFive.length
        ? lastFive.map((c) => {
          const d = new Date(c.time * 1000).toISOString().slice(0, 10);
          return `${d}(C:${c.close},L:${c.low},H:${c.high})`;
        }).join(', ')
        : '';
      const distFromHighPct = (windowStats?.high && Number.isFinite(currentPrice) && windowStats.high > 0)
        ? ((currentPrice - windowStats.high) / windowStats.high) * 100
        : null;
      const chartPayload = Array.isArray(candles) && candles.length > 0 ? {
        timeframe,
        candleCount: candles.length,
        windowChangePct: Number.isFinite(windowStats?.change) ? windowStats.change : null,
        windowHigh: Number.isFinite(windowStats?.high) ? windowStats.high : null,
        windowLow: Number.isFinite(windowStats?.low) ? windowStats.low : null,
        distFromHighPct,
        lastCandlesSummary,
      } : null;

      const resolvedDeriv = derivativesData || await fetchDerivativesCached(coin.symbol, timeframe).catch(() => null);
      const orderFlowPayload = buildOrderFlowSummarySnapshot({
        candles,
        perpCandles: resolvedDeriv?.perpCandles || [],
        derivativesData: resolvedDeriv,
        timeframe,
      });

      const result = await summarizeCoinTimelineWithAI({
        coin,
        metadata,
        events,
        timelineEmptyNote: effectiveCoinSources?.extra_links?.timeline_empty_note || '',
        tokenomics: tokenomicsPayload,
        wyckoff: wyckoffPayload,
        chart: chartPayload,
        orderFlow: orderFlowPayload,
        accessToken,
      });
      setTimelineSummary(result);
    } catch (err) {
      setSummaryError(err?.message || 'Không thể tạo phân tích AI.');
    } finally {
      setIsSummarizingTimeline(false);
    }
  }, [
    accessToken,
    candles,
    coin,
    currentPrice,
    derivativesData,
    effectiveCoinSources?.extra_links?.timeline_empty_note,
    events,
    canUseAiFeatures,
    fetchDerivativesCached,
    isSummarizingTimeline,
    kijunSignal,
    marketCap,
    marketStats,
    metadata,
    ticker,
    timeframe,
    windowStats,
  ]);

  useEffect(() => {
    candlesRef.current = candles;
    candlesByTimeRef.current = new Map(candles.map((item) => [item.time, item]));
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
      const match = candlesByTimeRef.current.get(param.time) || null;
      setHoveredCandle(match);
    };
    chart.subscribeCrosshairMove(handleCrosshairMove);

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !chartRef.current) return;
      const width = Math.max(200, Math.floor(entry.contentRect.width));
      const height = Math.max(320, Math.floor(entry.contentRect.height));
      chartRef.current.applyOptions({ width, height });
      setChartRevision((n) => n + 1);
    });
    observer.observe(host);

    return () => {
      observer.disconnect();
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
      priceSeriesRef.current = null;
      kijunSeriesRef.current = null;
      volumeSeriesRef.current = null;
      kijunLineRef.current = null;
      indicatorSeriesRef.current = [];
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

    const existingRange = (!shouldFitRef.current && !preserveRangeRef.current)
      ? chart.timeScale().getVisibleLogicalRange()
      : null;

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
    for (const extraSeries of indicatorSeriesRef.current) {
      try {
        chart.removeSeries(extraSeries);
      } catch {
        // Ignore if already removed with its pane
      }
    }
    indicatorSeriesRef.current = [];
    while (chart.panes().length > 1) {
      chart.removePane(chart.panes().length - 1);
    }

    if (!candles.length || chartType === 'tradingview') return;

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

    const futureWhitespace = buildFutureTimestamps(candles, 365).map((time) => ({ time }));
    priceSeries.setData(
      chartType === 'candles'
        ? [
          ...candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })),
          ...futureWhitespace,
        ]
        : [
          ...candles.map(({ time, close }) => ({ time, value: close })),
          ...futureWhitespace,
        ],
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
        title: `KJ ${kijunPeriod}`,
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

    const addedIndicatorSeries = [];
    const registerSeries = (s) => {
      if (s) addedIndicatorSeries.push(s);
      return s;
    };

    const mainPane = chart.panes()[0];
    if (mainPane) mainPane.setStretchFactor(1);

    // Overlays (pane 0)
    for (const { ind, data } of computedIndicators) {
      if (ind.group !== 'overlay') continue;
      if ((ind.kind === 'ema' || ind.kind === 'sma' || ind.kind === 'vwap') && data.length) {
        const s = registerSeries(chart.addSeries(LineSeries, {
          color: ind.color,
          lineWidth: 1.5,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          priceFormat,
        }));
        s.setData(data);
      } else if (ind.kind === 'bb' && data.middle?.length) {
        const opts = {
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          priceFormat,
        };
        const upperS = registerSeries(chart.addSeries(LineSeries, { ...opts, color: ind.color, lineWidth: 1, lineStyle: LineStyle.Dashed }));
        const midS = registerSeries(chart.addSeries(LineSeries, { ...opts, color: ind.color, lineWidth: 1 }));
        const lowerS = registerSeries(chart.addSeries(LineSeries, { ...opts, color: ind.color, lineWidth: 1, lineStyle: LineStyle.Dashed }));
        upperS.setData(data.upper);
        midS.setData(data.middle);
        lowerS.setData(data.lower);
      } else if (ind.kind === 'supertrend' && data.length) {
        const s = registerSeries(chart.addSeries(LineSeries, {
          color: colors.up,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          priceFormat,
        }));
        s.setData(data.map((p) => ({
          time: p.time,
          value: p.value,
          color: p.direction === 1 ? colors.up : colors.down,
        })));
      } else if (ind.kind === 'ichimoku') {
        const opts = {
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          priceFormat,
        };
        const isDarkTheme = theme === 'dark';
        const tenkanColor = 'rgba(41, 98, 255, 0.80)';
        const kijunColor = '#d92d20';
        const chikouColor = 'rgba(76, 175, 80, 0.80)';
        const spanBColor = isDarkTheme ? 'rgba(229, 152, 155, 0.78)' : 'rgba(219, 112, 147, 0.78)';
        if (data.tenkan?.length) {
          registerSeries(chart.addSeries(LineSeries, { ...opts, color: tenkanColor, lineWidth: 1 })).setData(data.tenkan);
        }
        if (data.kijun?.length) {
          registerSeries(chart.addSeries(LineSeries, { ...opts, color: kijunColor, lineWidth: 2 })).setData(data.kijun);
        }
        if (data.chikou?.length) {
          registerSeries(chart.addSeries(LineSeries, { ...opts, color: chikouColor, lineWidth: 1 })).setData(data.chikou);
        }
        let senkouASeries = null;
        if (data.senkouA?.length) {
          // Keep Senkou A data attached invisibly so time scale & autoscale stay aligned with the cloud
          senkouASeries = registerSeries(chart.addSeries(LineSeries, {
            ...opts,
            color: 'rgba(0, 0, 0, 0)',
            lineVisible: false,
            lineWidth: 1,
          }));
          senkouASeries.setData(data.senkouA);
        }
        let senkouBSeries = null;
        if (data.senkouB?.length) {
          senkouBSeries = registerSeries(chart.addSeries(LineSeries, {
            ...opts,
            color: spanBColor,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
          }));
          senkouBSeries.setData(data.senkouB);
        }
        const cloudHostSeries = senkouASeries || senkouBSeries;
        if (cloudHostSeries && data.cloud?.length) {
          cloudHostSeries.attachPrimitive(new IchimokuCloudPrimitive(data.cloud, {
            bullishFill: 'rgba(67, 160, 71, 0.10)',
            bearishFill: 'rgba(239, 83, 80, 0.10)',
          }));
        }
      } else if (ind.kind === 'orderbookLiquidity' && data?.buckets?.length) {
        priceSeries.attachPrimitive(new OrderbookLiquidityPrimitive(data, {
          isDark: theme === 'dark',
        }));
      } else if (ind.kind === 'liqHeatmap' && Array.isArray(data) && data.length) {
        priceSeries.attachPrimitive(new LiquidationHeatmapPrimitive(data, {
          isDark: theme === 'dark',
        }));
      } else if (ind.kind === 'footprint' && Array.isArray(data) && data.length) {
        priceSeries.attachPrimitive(new FootprintPrimitive(data, {
          isDark: theme === 'dark',
        }));
      }
    }

    // Oscillators (dedicated sub-panes)
    for (const { ind, data } of computedIndicators) {
      if (ind.group !== 'oscillator') continue;
      if (ind.kind === 'rsi' && data.length) {
        const pane = chart.addPane();
        pane.setStretchFactor(0.28);
        const s = registerSeries(pane.addSeries(LineSeries, {
          color: ind.color,
          lineWidth: 1.5,
          priceLineVisible: false,
          lastValueVisible: true,
          title: `RSI ${ind.period}`,
        }));
        s.setData(data);
        s.createPriceLine({ price: 70, color: 'rgba(242, 139, 130, 0.55)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
        s.createPriceLine({ price: 30, color: 'rgba(109, 213, 140, 0.55)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
      } else if (ind.kind === 'macd' && data.macd?.length) {
        const pane = chart.addPane();
        pane.setStretchFactor(0.3);
        const hist = registerSeries(pane.addSeries(HistogramSeries, {
          priceLineVisible: false,
          lastValueVisible: false,
        }));
        hist.setData(data.histogram.map((p) => ({
          time: p.time,
          value: p.value,
          color: p.value >= 0 ? colors.volUp : colors.volDown,
        })));
        const macdS = registerSeries(pane.addSeries(LineSeries, {
          color: '#3b82f6',
          lineWidth: 1.5,
          priceLineVisible: false,
          lastValueVisible: true,
          title: 'MACD',
        }));
        macdS.setData(data.macd);
        const sigS = registerSeries(pane.addSeries(LineSeries, {
          color: '#f59e0b',
          lineWidth: 1.5,
          priceLineVisible: false,
          lastValueVisible: true,
          title: 'Signal',
        }));
        sigS.setData(data.signal);
      } else if (ind.kind === 'atr' && data.length) {
        const pane = chart.addPane();
        pane.setStretchFactor(0.26);
        const s = registerSeries(pane.addSeries(LineSeries, {
          color: ind.color,
          lineWidth: 1.5,
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat,
          title: `ATR ${ind.period}`,
        }));
        s.setData(data);
      } else if (ind.kind === 'stochRsi' && data.k?.length) {
        const pane = chart.addPane();
        pane.setStretchFactor(0.28);
        const kS = registerSeries(pane.addSeries(LineSeries, {
          color: '#3b82f6',
          lineWidth: 1.5,
          priceLineVisible: false,
          lastValueVisible: true,
          title: '%K',
        }));
        kS.setData(data.k);
        const dS = registerSeries(pane.addSeries(LineSeries, {
          color: '#f59e0b',
          lineWidth: 1.5,
          priceLineVisible: false,
          lastValueVisible: true,
          title: '%D',
        }));
        dS.setData(data.d);
        kS.createPriceLine({ price: 80, color: 'rgba(242, 139, 130, 0.55)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
        kS.createPriceLine({ price: 20, color: 'rgba(109, 213, 140, 0.55)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
      } else if (ind.kind === 'vsBtc' && data?.spreadSeries?.length) {
        const pane = chart.addPane();
        pane.setStretchFactor(0.3);
        const pctFormat = {
          type: 'custom',
          minMove: 0.01,
          formatter: (v) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(1)}%` : '0%'),
        };
        const rsTitle = `VS BTC ${data.windowLabel || `${ind.period || 14}D`}`;
        const rsSeries = registerSeries(pane.addSeries(BaselineSeries, {
          baseValue: { type: 'price', price: 0 },
          topLineColor: colors.up,
          topFillColor1: colors.areaTop,
          topFillColor2: colors.areaBottom,
          bottomLineColor: colors.down,
          bottomFillColor1: colors.areaBottomDown,
          bottomFillColor2: colors.areaTopDown,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
          crosshairMarkerVisible: true,
          priceFormat: pctFormat,
          title: rsTitle,
        }));
        rsSeries.setData(data.spreadSeries);
        rsSeries.createPriceLine({
          price: 0,
          color: theme === 'dark' ? 'rgba(154, 160, 166, 0.45)' : 'rgba(107, 114, 128, 0.4)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
        });
      } else if (ind.kind === 'volumeDelta' && Array.isArray(data) && data.length) {
        const pane = chart.addPane();
        pane.setStretchFactor(0.28);
        const usdFormat = {
          type: 'custom',
          minMove: 1,
          formatter: formatCompactUsdAxis,
        };
        const deltaSeries = registerSeries(pane.addSeries(HistogramSeries, {
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: usdFormat,
          title: 'Delta',
        }));
        deltaSeries.setData(data.map((p) => ({
          time: p.time,
          value: p.value,
          color: p.value >= 0 ? colors.up : colors.down,
        })));
      } else if (ind.kind === 'cvd' && Array.isArray(data) && data.length) {
        const pane = chart.addPane();
        pane.setStretchFactor(0.28);
        const usdFormat = {
          type: 'custom',
          minMove: 1,
          formatter: formatCompactUsdAxis,
        };
        const cvdSeries = registerSeries(pane.addSeries(LineSeries, {
          color: ind.color,
          lineWidth: 1.5,
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: usdFormat,
          title: 'CVD',
        }));
        cvdSeries.setData(data);
      } else if (ind.kind === 'spotPerpCvd' && data?.spot?.length) {
        const pane = chart.addPane();
        pane.setStretchFactor(0.32);
        const usdFormat = {
          type: 'custom',
          minMove: 1,
          formatter: formatCompactUsdAxis,
        };
        const spotS = registerSeries(pane.addSeries(LineSeries, {
          color: '#22c55e',
          lineWidth: 1.8,
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: usdFormat,
          title: 'Spot CVD',
        }));
        spotS.setData(data.spot);
        const perpS = registerSeries(pane.addSeries(LineSeries, {
          color: '#f59e0b',
          lineWidth: 1.5,
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: usdFormat,
          title: 'Perp CVD',
        }));
        perpS.setData(data.perp);
        spotS.createPriceLine({
          price: 0,
          color: theme === 'dark' ? 'rgba(154, 160, 166, 0.35)' : 'rgba(107, 114, 128, 0.35)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
        });
      } else if (ind.kind === 'openInterest' && Array.isArray(data) && data.length) {
        const pane = chart.addPane();
        pane.setStretchFactor(0.28);
        const usdFormat = {
          type: 'custom',
          minMove: 1,
          formatter: formatCompactUsdAxis,
        };
        const oiSeries = registerSeries(pane.addSeries(AreaSeries, {
          lineColor: ind.color,
          topColor: theme === 'dark' ? 'rgba(56, 189, 248, 0.24)' : 'rgba(2, 132, 199, 0.20)',
          bottomColor: 'rgba(56, 189, 248, 0.0)',
          lineWidth: 1.8,
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: usdFormat,
          title: 'OI',
        }));
        oiSeries.setData(data.map((p) => ({ time: p.time, value: p.oiUsd })));
      } else if (ind.kind === 'fundingRate' && Array.isArray(data) && data.length) {
        const pane = chart.addPane();
        pane.setStretchFactor(0.24);
        const rateFormat = {
          type: 'custom',
          minMove: 0.0001,
          formatter: (v) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(4)}%` : '0%'),
        };
        const fundingSeries = registerSeries(pane.addSeries(HistogramSeries, {
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: rateFormat,
          title: 'Funding',
        }));
        fundingSeries.setData(data.map((p) => ({
          time: p.time,
          value: p.rate * 100,
          color: p.rate >= 0 ? colors.up : colors.down,
        })));
      }
    }

    indicatorSeriesRef.current = addedIndicatorSeries;
    if (chartHostRef.current) {
      const targetHeight = isChartFullscreenRef.current
        ? Math.max(320, chartHostRef.current.clientHeight || chartHeight)
        : chartHeight;
      chart.applyOptions({
        width: Math.max(200, chartHostRef.current.clientWidth || 640),
        height: targetHeight,
      });
    }

    const applyDefaultVisibleRange = () => {
      const hasIchimoku = computedIndicators.some((entry) => entry.ind.kind === 'ichimoku');
      const rightPad = hasIchimoku ? 30 : 12;
      const defaultBars = getDefaultVisibleBars(timeframe);
      const lastIdx = Math.max(0, candles.length - 1);
      const from = Math.max(0, lastIdx - defaultBars + 1);
      const to = lastIdx + rightPad;
      chart.timeScale().setVisibleLogicalRange({ from, to });
    };

    if (preserveRangeRef.current) {
      chart.timeScale().setVisibleLogicalRange(preserveRangeRef.current);
      preserveRangeRef.current = null;
    } else if (shouldFitRef.current) {
      applyDefaultVisibleRange();
      shouldFitRef.current = false;
    } else if (existingRange && existingRange.from <= candles.length + 60) {
      chart.timeScale().setVisibleLogicalRange(existingRange);
    } else {
      applyDefaultVisibleRange();
    }
    setChartRevision((n) => n + 1);
  }, [candles, chartHeight, chartType, computedIndicators, theme, kijunValue, isWindowPositive, showKijun, kijunPeriod, kijunPoints, timeframe, timeframeConfig.isDaily]);

  return (
    <div className="coin-detail-view">
      <section className="coin-detail-header">
        <div className="hero coin-detail-hero">
          <div className="coin-detail-identity">
            <CoinAvatar symbol={coin.symbol} provider={coin.provider} />
            <div>
              <div className="coin-detail-title-row">
                <h1>{coin.name} <span>{coin.symbol}</span></h1>
                {!isStablecoinMarket(coin) && kijunSignal?.status === 'yes' && (
                  <span className="detail-badge detail-badge-green"><Check size={12} /> KJ Today</span>
                )}
                {!isStablecoinMarket(coin) && kijunSignal?.aboveKijun === true && (
                  <span className="detail-badge detail-badge-green"><ArrowUpRight size={12} /> Above KJ</span>
                )}
                {!isStablecoinMarket(coin) && kijunSignal?.isIgnition === true && (
                  <span className="detail-badge detail-badge-green"><Zap size={12} /> KJ Ignition</span>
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
        {(() => {
          const change24h = Number.isFinite(ticker?.change) ? ticker.change : null;
          const is24hPositive = (change24h ?? 0) >= 0;
          const volume24h = ticker && Number.isFinite(ticker.volume) ? ticker.volume : null;
          const mcapChange24h = Number.isFinite(marketStats?.marketCapChange24h)
            ? marketStats.marketCapChange24h
            : null;
          const isMcapChangePos = (mcapChange24h ?? 0) >= 0;
          const displayRank = coin.market_cap_rank || marketStats?.rank || null;
          const supplyCap = marketStats?.maxSupply ?? marketStats?.totalSupply ?? null;
          const supplyCapLabel = marketStats?.maxSupply ? 'max' : (marketStats?.totalSupply ? 'total' : '');
          const fdv = (supplyCap && Number.isFinite(currentPrice) && currentPrice > 0)
            ? supplyCap * currentPrice
            : (marketStats?.fdv ?? null);
          const mcapToFdv = (Number.isFinite(marketCap) && marketCap > 0 && Number.isFinite(fdv) && fdv > 0)
            ? marketCap / fdv
            : null;
          const volToMcap = (Number.isFinite(volume24h) && volume24h >= 0 && Number.isFinite(marketCap) && marketCap > 0)
            ? volume24h / marketCap
            : null;
          const circulatingSupply = marketStats?.circulatingSupply
            ?? (Number.isFinite(marketCap) && Number.isFinite(currentPrice) && currentPrice > 0
              ? marketCap / currentPrice
              : null);
          const supplyPct = (Number.isFinite(circulatingSupply) && Number.isFinite(supplyCap) && supplyCap > 0)
            ? Math.min(100, Math.max(0, (circulatingSupply / supplyCap) * 100))
            : null;

          return (
            <>
              <article className="stat-card">
                <div className="stat-top"><span className="stat-label">MARKET CAP</span></div>
                <div className="stat-value">{Number.isFinite(marketCap) ? formatCompact(marketCap) : '—'}</div>
                <div className="stat-foot">
                  {mcapChange24h !== null ? (
                    <>
                      <span className={`stat-foot-dot ${isMcapChangePos ? 'dot-green' : 'dot-red'}`} />
                      <span className={isMcapChangePos ? 'ohlc-pos' : 'ohlc-neg'}>
                        {formatPercent(mcapChange24h)} (24h)
                      </span>
                      {displayRank ? <span>· #{displayRank}</span> : null}
                    </>
                  ) : (
                    <>
                      <span className="stat-foot-dot" />
                      {displayRank ? `Rank #${displayRank} · Live market cap` : 'Live market cap'}
                    </>
                  )}
                </div>
              </article>

              <article className="stat-card">
                <div className="stat-top"><span className="stat-label">FULLY DILUTED VALUATION</span></div>
                <div className="stat-value">{Number.isFinite(fdv) ? formatCompact(fdv) : '—'}</div>
                <div className="stat-foot">
                  <span className="stat-foot-dot" />
                  {mcapToFdv !== null ? `Mcap / FDV: ${mcapToFdv.toFixed(2)}` : 'FDV unavailable'}
                </div>
              </article>

              <article className="stat-card">
                <div className="stat-top"><span className="stat-label">CURRENT PRICE</span></div>
                <div className="stat-value">{Number.isFinite(currentPrice) ? formatPrice(currentPrice) : '—'}</div>
                <div className="stat-foot">
                  <span className="stat-foot-dot dot-green" /> Live from {coin.exchange}
                </div>
              </article>

              <article className="stat-card">
                <div className="stat-top"><span className="stat-label">24H CHANGE</span></div>
                <div className={`stat-value ${change24h === null ? '' : is24hPositive ? 'stat-value-green' : 'stat-value-red'}`}>
                  {change24h !== null ? formatPercent(change24h) : '—'}
                </div>
                <div className="stat-foot">
                  <span className={`stat-foot-dot ${change24h === null ? '' : is24hPositive ? 'dot-green' : 'dot-red'}`} />
                  24h price change
                </div>
              </article>

              <article className="stat-card">
                <div className="stat-top"><span className="stat-label">24H VOLUME</span></div>
                <div className="stat-value">{volume24h !== null ? formatCompact(volume24h) : '—'}</div>
                <div className="stat-foot">
                  <span className="stat-foot-dot" />
                  {volToMcap !== null
                    ? `Vol / M.Cap: ${volToMcap.toFixed(volToMcap < 1 ? 3 : 2)}`
                    : 'Quote volume (24h)'}
                </div>
              </article>

              <article className="stat-card">
                <div className="stat-top"><span className="stat-label">CIRCULATING SUPPLY</span></div>
                <div className="stat-value stat-value-supply">
                  {Number.isFinite(circulatingSupply) ? `${formatTokenSupply(circulatingSupply)} ` : '—'}
                  {Number.isFinite(circulatingSupply) && <span className="stat-unit">{coin.symbol}</span>}
                </div>
                {supplyPct !== null && (
                  <div className="supply-progress-track" aria-label={`${Math.round(supplyPct)}% of ${supplyCapLabel} supply circulating`}>
                    <div className="supply-progress-fill" style={{ width: `${supplyPct.toFixed(1)}%` }} />
                  </div>
                )}
                <div className="stat-foot">
                  {supplyPct !== null
                    ? `${Math.round(supplyPct)}% of ${supplyCapLabel} ${formatTokenSupply(supplyCap)}`
                    : (Number.isFinite(circulatingSupply) ? 'No max supply cap' : 'Supply unavailable')}
                </div>
              </article>
            </>
          );
        })()}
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
        className="detail-tab-panel coin-fa-split"
        hidden={activeTab !== 'fa'}
      >
        <section className={`watchlist-panel coin-chart-panel ${isChartFullscreen ? 'is-fullscreen' : ''}`}>
        <div className="coin-chart-toolbar">
          <div className="coin-chart-toolbar-left">
            {isChartFullscreen && (
              <span className="chart-fullscreen-coin">
                {coin.name} <span>{coin.symbol}</span>
              </span>
            )}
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
              <button
                type="button"
                className={`chart-type-button ${chartType === 'tradingview' ? 'is-active' : ''}`}
                onClick={() => setChartType('tradingview')}
                title="Switch to full TradingView widget (100+ indicators & drawing tools)"
              >
                TradingView
              </button>
            </div>
            {chartType !== 'tradingview' && (
              <>
                <div className="indicators-menu-wrap" ref={indicatorsMenuRef}>
                  <button
                    type="button"
                    className={`chart-indicator-toggle ${showIndicatorsMenu || enabledIndicators.length > 0 ? 'is-active' : ''}`}
                    aria-expanded={showIndicatorsMenu}
                    aria-haspopup="dialog"
                    onClick={() => setShowIndicatorsMenu((current) => !current)}
                  >
                    <SlidersHorizontal size={13} />
                    <span>Indicators{enabledIndicators.length > 0 ? ` (${enabledIndicators.length})` : ''}</span>
                  </button>
                  {showIndicatorsMenu && (
                    <div className="indicators-popover" role="dialog" aria-label="Chart indicators">
                      <div className="indicators-popover-header">
                        <strong>Indicators</strong>
                        <button
                          type="button"
                          className="indicators-close-btn"
                          aria-label="Close indicators menu"
                          onClick={() => setShowIndicatorsMenu(false)}
                        >
                          <X size={14} />
                        </button>
                      </div>
                      <input
                        type="search"
                        className="indicators-search"
                        placeholder="Search indicators..."
                        value={indicatorSearch}
                        onChange={(e) => setIndicatorSearch(e.target.value)}
                      />
                      <div className="indicators-list">
                        {['overlay', 'oscillator'].map((groupName) => {
                          const items = filteredIndicators.filter((item) => item.group === groupName);
                          if (!items.length) return null;
                          return (
                            <div key={groupName} className="indicators-group">
                              <div className="indicators-group-label">
                                {groupName === 'overlay' ? 'Overlays' : 'Oscillators (Sub-panes)'}
                              </div>
                              {items.map((item) => (
                                <div key={item.id} className="indicator-row">
                                  <label className="indicator-check">
                                    <input
                                      type="checkbox"
                                      checked={item.enabled}
                                      onChange={() => toggleIndicator(item.id)}
                                    />
                                    {item.color && (
                                      <span className="indicator-dot" style={{ backgroundColor: item.color }} />
                                    )}
                                    <span>{item.label}</span>
                                  </label>
                                  {'period' in item && (
                                    <input
                                      type="number"
                                      min="2"
                                      max="500"
                                      className="indicator-period-input"
                                      aria-label={`${item.label} period`}
                                      value={item.period}
                                      onChange={(e) => updateIndicatorParam(item.id, 'period', Number(e.target.value) || item.period)}
                                    />
                                  )}
                                  {item.kind === 'macd' && (
                                    <span className="indicator-meta-tag">{item.fast},{item.slow},{item.signal}</span>
                                  )}
                                  {item.kind === 'ichimoku' && (
                                    <span className="indicator-meta-tag">{item.tenkan},{item.kijun},{item.senkouB}</span>
                                  )}
                                  {item.kind === 'footprint' && (
                                    <input
                                      type="number"
                                      min="6"
                                      max="20"
                                      className="indicator-period-input"
                                      title="Price rows per candle (6–20)"
                                      aria-label="Footprint rows per candle"
                                      value={item.rows || 10}
                                      onChange={(e) => {
                                        const val = Math.min(20, Math.max(6, Math.floor(Number(e.target.value) || 10)));
                                        updateIndicatorParam(item.id, 'rows', val);
                                      }}
                                    />
                                  )}
                                  {item.kind === 'stochRsi' && (
                                    <span className="indicator-meta-tag">{item.rsiPeriod},{item.stochPeriod}</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          );
                        })}
                        {!filteredIndicators.length && (
                          <div className="indicators-empty">No indicators match “{indicatorSearch}”.</div>
                        )}
                      </div>
                      <div className="indicators-footer">
                        <button
                          type="button"
                          className="indicators-footer-btn"
                          onClick={() => updateIndicators(DEFAULT_INDICATORS.map((d) => ({ ...d })))}
                        >
                          Reset / Clear all
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className={`chart-indicator-toggle ${showEvents ? 'is-active' : ''}`}
                  aria-pressed={showEvents}
                  onClick={handleToggleEvents}
                  title={showEvents ? 'Hide project events on chart' : 'Show project events on chart'}
                >
                  Events{events.length > 0 ? ` (${visibleEvents.length})` : ''}
                </button>
              </>
            )}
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

          <div className="coin-chart-toolbar-actions">
            {chartType !== 'tradingview' && (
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
            )}
            {chartType !== 'tradingview' && (
              <button
                type="button"
                className={`icon-button chart-data-window-toggle ${showDataWindow ? 'is-active' : ''}`}
                title={showDataWindow ? 'Hide Data Window' : 'Show Data Window'}
                aria-label={showDataWindow ? 'Hide Data Window' : 'Show Data Window'}
                aria-pressed={showDataWindow}
                onClick={handleToggleDataWindow}
              >
                <PanelRight size={16} />
              </button>
            )}
            <button
              type="button"
              className={`icon-button chart-fullscreen-button ${isChartFullscreen ? 'is-active' : ''}`}
              title={isChartFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen chart'}
              aria-label={isChartFullscreen ? 'Exit fullscreen chart' : 'Expand chart to fullscreen'}
              aria-pressed={isChartFullscreen}
              onClick={() => setIsChartFullscreen((current) => !current)}
            >
              {isChartFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          </div>
        </div>

        {chartType !== 'tradingview' && (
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
                  <span className="ohlc-kijun">KJ {kijunPeriod} <strong>{formatPrice(activeKijun)}</strong></span>
                )}
                {indicatorReadoutMaps.map((entry) => {
                  const val = entry.map.get(activeCandle.time);
                  if (entry.kind === 'vsBtc') {
                    if (!val) return null;
                    return (
                      <React.Fragment key={entry.id}>
                        <span className={val.spreadPct >= 0 ? 'ohlc-pos' : 'ohlc-neg'}>
                          {entry.label} <strong>{formatPercent(val.spreadPct)}</strong>
                        </span>
                        <span className="muted-value">
                          ({coin.symbol} {formatPercent(val.coinPct)} / BTC {formatPercent(val.btcPct)})
                        </span>
                      </React.Fragment>
                    );
                  }
                  if (entry.kind === 'spotPerpCvd') {
                    if (!val || (!Number.isFinite(val.spot) && !Number.isFinite(val.perp))) return null;
                    return (
                      <span key={entry.id} style={{ color: entry.color }}>
                        S/P CVD <strong>{formatSignedCompactUsd(val.spot)} / {formatSignedCompactUsd(val.perp)}</strong>
                      </span>
                    );
                  }
                  if (entry.kind === 'volumeDelta') {
                    if (!Number.isFinite(val)) return null;
                    return (
                      <span key={entry.id} className={val >= 0 ? 'ohlc-pos' : 'ohlc-neg'}>
                        {entry.label} <strong>{formatSignedCompactUsd(val)}</strong>
                      </span>
                    );
                  }
                  if (entry.kind === 'cvd') {
                    if (!Number.isFinite(val)) return null;
                    return (
                      <span key={entry.id} style={{ color: entry.color }}>
                        {entry.label} <strong>{formatSignedCompactUsd(val)}</strong>
                      </span>
                    );
                  }
                  if (entry.kind === 'openInterest') {
                    if (!Number.isFinite(val)) return null;
                    return (
                      <span key={entry.id} style={{ color: entry.color }}>
                        {entry.label} <strong>{formatCompact(val)}</strong>
                      </span>
                    );
                  }
                  if (entry.kind === 'fundingRate') {
                    if (!Number.isFinite(val)) return null;
                    return (
                      <span key={entry.id} className={val >= 0 ? 'ohlc-pos' : 'ohlc-neg'}>
                        {entry.label} <strong>{`${val > 0 ? '+' : ''}${val.toFixed(4)}%`}</strong>
                      </span>
                    );
                  }
                  if (!Number.isFinite(val)) return null;
                  const formatted = (entry.kind === 'rsi' || entry.kind === 'stochRsi')
                    ? val.toFixed(1)
                    : (entry.kind === 'macd' ? val.toFixed(4) : formatPrice(val));
                  return (
                    <span key={entry.id} style={{ color: entry.color }}>
                      {entry.label} <strong>{formatted}</strong>
                    </span>
                  );
                })}
                {activeCandleChange !== null && (
                  <span className={activeCandleChange >= 0 ? 'ohlc-pos' : 'ohlc-neg'}>
                    {formatPercent(activeCandleChange)}
                  </span>
                )}
                {enabledIndicators.some((item) => item.kind === 'orderbookLiquidity')
                  && Number.isFinite(derivativesData?.orderbook?.bidRatio5Pct) && (
                    <span className="ohlc-flow-pill">
                      Bid/Ask ±5%: {(derivativesData.orderbook.bidRatio5Pct * 100).toFixed(0)}% / {((1 - derivativesData.orderbook.bidRatio5Pct) * 100).toFixed(0)}%
                    </span>
                )}
                {enabledIndicators.some((item) => item.kind === 'liqHeatmap') && (
                  <>
                    <span className="ohlc-flow-pill">Est. Liq (Model)</span>
                    <a
                      className="ohlc-coinglass-link"
                      href={derivativesData?.coinglassUrl || `https://www.coinglass.com/pro/futures/LiquidationHeatMap?coin=${encodeURIComponent(coin.symbol)}`}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      CoinGlass <ExternalLink size={11} />
                    </a>
                  </>
                )}
                {needsDerivatives && isLoadingDerivatives && (
                  <span className="ohlc-flow-pill">Loading flow…</span>
                )}
                {isFootprintEnabled && (
                  <span className="ohlc-flow-pill">
                    {isLoadingFootprint
                      ? 'Loading footprint…'
                      : `Footprint (${footprintIndicator?.rows || 10} rows · Zoom in for Bid×Ask)`}
                  </span>
                )}
              </>
            ) : (
              <span className="muted-value">Hover the chart to inspect OHLCV values.</span>
            )}
          </div>
        )}

        {chartType === 'tradingview' && (
          <TradingViewWidget coin={coin} theme={theme} timeframe={timeframe} />
        )}

        <div
          className={`coin-chart-body ${showDataWindow ? 'has-data-window' : ''}`}
          hidden={chartType === 'tradingview'}
        >
          <div
            className="coin-chart-stage"
            style={isChartFullscreen ? undefined : { height: `${chartHeight}px`, minHeight: `${chartHeight}px` }}
          >
            <div
              ref={chartHostRef}
              className="chart-lwc-host"
              style={isChartFullscreen ? undefined : { height: `${chartHeight}px` }}
            />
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

          {showDataWindow && (
            <aside className="chart-data-window" aria-label="Chart data window">
              <div className="chart-data-window-header">
                <div className="chart-data-window-title-row">
                  <span className="chart-data-window-title">Data Window</span>
                  <span className={`chart-data-window-badge ${hoveredCandle ? 'is-live' : ''}`}>
                    {hoveredCandle ? 'Cursor' : 'Latest'}
                  </span>
                </div>
                <div className="chart-data-window-time">
                  {activeCandle ? formatCandleTime(activeCandle.time, timeframeConfig.isDaily) : '—'}
                </div>
              </div>

              {dataWindowSections.length > 0 ? (
                dataWindowSections.map((section) => (
                  <div key={section.id} className="chart-data-window-section">
                    <div className="chart-data-window-section-title">{section.title}</div>
                    <div className="chart-data-window-rows">
                      {section.rows.map((row) => (
                        <div key={row.id} className="chart-data-window-row">
                          <span className="chart-data-window-label">
                            {row.color && (
                              <span
                                className="chart-data-window-dot"
                                style={{ backgroundColor: row.color }}
                              />
                            )}
                            {row.label}
                          </span>
                          <span
                            className={`chart-data-window-value${row.tone === 'pos' ? ' is-pos' : ''}${row.tone === 'neg' ? ' is-neg' : ''}`}
                          >
                            {row.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              ) : (
                <div className="chart-data-window-empty">Hover chart to inspect values.</div>
              )}
            </aside>
          )}
        </div>

        <div className="table-footer">
          {chartType === 'tradingview' ? (
            <>
              <span>Full TradingView chart with 100+ indicators & drawing tools · Switch to Candles/Line for Event Pins.</span>
              <span className="footer-source">
                <span className="status-dot" /> Powered by <strong>TradingView</strong>
              </span>
            </>
          ) : (
            <>
              <span>
                {candles.length} candles
                {windowStats.firstTime ? ` · Since ${new Date(windowStats.firstTime * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}
                {isLoadingOlder ? ' · Loading older…' : hasMoreOlder ? ' · Scroll left for older' : ' · All history loaded'}
              </span>
              <span className="footer-source">
                <span className="status-dot" /> Data source <strong>{coin.exchange}</strong>
              </span>
            </>
          )}
        </div>
      </section>

      <div className="coin-timeline-slot">
        <CoinTimelineSection
          coin={coin}
          candles={candles}
          events={events}
          isLoadingEvents={isLoadingEvents}
          eventsError={eventsError}
          selectedEventId={selectedEventId}
          hoveredEventId={hoveredEventId}
          onSelectEvent={handleSelectEventFromTimeline}
          onHoverEvent={setHoveredEventId}
          onRefreshEvents={() => loadTreeNews(true)}
          focusScrollNonce={focusScrollNonce}
          isOwner={isOwner}
          canUseAI={canUseAiFeatures}
          coinSources={effectiveCoinSources}
          isSavingSources={isSavingSources}
          isSyncingAI={isSyncingAI}
          syncStatus={syncStatus}
          onDismissSyncStatus={() => setSyncStatus(null)}
          onSaveSources={handleSaveCoinSources}
          onSyncAI={handleSyncTimelineAI}
          hasSavedAiEvents={hasSavedAiEvents}
          timelineSyncedAt={effectiveCoinSources?.timeline_synced_at || null}
          timelineEmptyNote={effectiveCoinSources?.extra_links?.timeline_empty_note || ''}
          timelineSummary={timelineSummary}
          isSummarizingTimeline={isSummarizingTimeline}
          summaryError={summaryError}
          onSummarizeAI={handleSummarizeTimelineAI}
        />
      </div>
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

      {(() => {
        const totalLikes = Number(coinVote?.likes) || 0;
        const totalDislikes = Number(coinVote?.dislikes) || 0;
        const totalScore = getCoinVoteScore(coinVote);
        const today = getTodayVoteCounts(coinVote);
        const canVote = Boolean(isOwner && onVoteCoin && !isSavingVote);
        const scoreTooltip = `Today: ${today.score > 0 ? `+${today.score}` : today.score} · Total Wishlist Score: ${totalScore > 0 ? `+${totalScore}` : totalScore} (${totalLikes} like / ${totalDislikes} dislike)`;
        return (
          <>
            <aside className="coin-vote-dock" aria-label="Coin wishlist voting">
              <button
                type="button"
                className={`coin-vote-btn is-like ${today.likes > 0 ? 'is-voted-today' : ''}`}
                disabled={!canVote}
                onClick={() => onVoteCoin?.(coin, 'like')}
                title={isOwner ? (today.likes > 0 ? "Click again to undo today's like" : 'Like today (+1)') : 'Owner only'}
                aria-label={`Like ${coin.symbol} today (${today.likes})`}
                aria-pressed={today.likes > 0}
              >
                <ThumbsUp size={17} />
                <span className="coin-vote-count">{today.likes}</span>
              </button>

              <span
                className={`coin-vote-score ${today.score > 0 ? 'is-positive' : today.score < 0 ? 'is-negative' : 'is-neutral'}`}
                title={scoreTooltip}
              >
                {today.score > 0 ? `+${today.score}` : today.score}
              </span>

              <button
                type="button"
                className={`coin-vote-btn is-dislike ${today.dislikes > 0 ? 'is-voted-today' : ''}`}
                disabled={!canVote}
                onClick={() => onVoteCoin?.(coin, 'dislike')}
                title={isOwner ? (today.dislikes > 0 ? "Click again to undo today's dislike" : 'Dislike today (+1)') : 'Owner only'}
                aria-label={`Dislike ${coin.symbol} today (${today.dislikes})`}
                aria-pressed={today.dislikes > 0}
              >
                <ThumbsDown size={17} />
                <span className="coin-vote-count">{today.dislikes}</span>
              </button>
            </aside>

            {(prevCoin || nextCoin) && onNavigateCoin && (
              <nav className="coin-nav-dock" aria-label="Navigate coins">
                <button
                  type="button"
                  className="coin-nav-dock-btn"
                  disabled={!prevCoin}
                  onClick={() => prevCoin && onNavigateCoin(prevCoin)}
                  title={prevCoin ? `Previous: ${prevCoin.symbol} (←)` : 'First coin in list'}
                  aria-label="Previous coin"
                >
                  <ChevronLeft size={17} />
                </button>
                {coinPositionLabel && (
                  <span className="coin-nav-dock-pos" title="Position in list (← / →)">
                    {coinPositionLabel}
                  </span>
                )}
                <button
                  type="button"
                  className="coin-nav-dock-btn"
                  disabled={!nextCoin}
                  onClick={() => nextCoin && onNavigateCoin(nextCoin)}
                  title={nextCoin ? `Next: ${nextCoin.symbol} (→)` : 'Last coin in list'}
                  aria-label="Next coin"
                >
                  <ChevronRight size={17} />
                </button>
              </nav>
            )}
          </>
        );
      })()}
    </div>
  );
}
