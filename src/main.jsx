import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Copy,
  ExternalLink,
  Eye,
  LoaderCircle,
  LogIn,
  LogOut,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sun,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import { seedCoins } from './data/seedCoins';
import { supabase } from './lib/supabase';
import { fetchMarketUniverse } from './marketUniverse';
import { fetchMarketPrices } from './marketPrices';
import { fetchMarketCaps, getCoinMarketCap } from './marketCaps';
import {
  applyDailyVoteToggle,
  compareCoinVotes,
  fetchAllCoinVotes,
  getCoinVoteScore,
  getVotedCoinsList,
  persistCoinVote,
} from './coinVotes';
import CoinDetailPage from './CoinDetailPage';
import {
  countKijunSignals,
  countAboveKijunSignals,
  getKijunYesMarkets,
  getAboveKijunMarkets,
  getKijunSignalKey,
  isStablecoinMarket,
} from './kijun';
import './styles.css';

const BINANCE_API = 'https://api.binance.com/api/v3';
const REFRESH_INTERVAL = 30_000;
const KIJUN_REFRESH_INTERVAL = 15 * 60_000;
const CATALOG_REFRESH_INTERVAL = 6 * 60 * 60_000;
const MARKET_CAP_REFRESH_INTERVAL = 10 * 60_000;
const TABLE_PAGE_SIZE = 100;
const DEFAULT_WATCHLIST_NAME = 'Danh sách mặc định';
const KIJUN_SIGNAL_DESCRIPTION = 'A daily task updates the 1D candle snapshot after 07:05 UTC+7 (00:05 UTC). YES when low < Kijun, close > Kijun, and close > open on the closed 1D candle.';
const ABOVE_KIJUN_DESCRIPTION = 'The closing price of the latest closed 1D candle is above the Kijun 26 line (close > Kijun).';
const CUSTOM_MARKETS = [
  { symbol: 'NMR', name: 'Numeraire', instrument: 'NMRUSDT', exchange: 'Binance Perpetual', provider: 'binance-futures' },
  { symbol: 'LIT', name: 'LIT', instrument: 'LIT-USDT', exchange: 'OKX Spot', provider: 'okx' },
  { symbol: 'ENA', name: 'Ethena', instrument: 'ENAUSDT', exchange: 'Binance Spot', provider: 'binance-spot' },
  { symbol: 'TAO', name: 'Bittensor', instrument: 'TAOUSDT', exchange: 'Binance Spot', provider: 'binance-spot' },
  { symbol: 'VVV', name: 'Venice Token', instrument: 'VVV-USD', exchange: 'Coinbase Spot', provider: 'coinbase' },
  { symbol: 'GRAM', name: 'Gram', instrument: 'GRAMUSDT', exchange: 'Binance Spot', provider: 'binance-spot' },
  { symbol: 'XTEN', name: 'XTEN', instrument: 'XTEN-USD', exchange: 'Hyperliquid Perpetual', provider: 'hyperliquid' },
  { symbol: 'USELESS', name: 'Useless', instrument: 'USELESSUSDT', exchange: 'Binance Perpetual', provider: 'binance-futures' },
];

function isDefaultWatchlist(list) {
  return list.name.trim().toLocaleLowerCase('vi-VN')
    === DEFAULT_WATCHLIST_NAME.toLocaleLowerCase('vi-VN');
}

function getMarketUrl(coin) {
  if (coin.provider === 'hyperliquid') {
    return `https://app.hyperliquid.xyz/trade/${encodeURIComponent(coin.symbol)}`;
  }
  if (coin.provider === 'binance-futures') {
    return `https://www.binance.com/en/futures/${encodeURIComponent(coin.instrument)}`;
  }
  if (coin.provider === 'okx') {
    return `https://www.okx.com/trade-spot/${encodeURIComponent(coin.instrument.toLowerCase())}`;
  }
  if (coin.provider === 'coinbase') {
    return `https://www.coinbase.com/advanced-trade/spot/${encodeURIComponent(coin.instrument)}`;
  }
  return `https://www.binance.com/en/trade/${encodeURIComponent(coin.symbol)}_USDT`;
}

function parseCoinFromHash() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const raw = params.get('coin');
  if (!raw || !raw.includes(':')) return null;
  const separatorIndex = raw.indexOf(':');
  const provider = raw.slice(0, separatorIndex).trim();
  const instrument = raw.slice(separatorIndex + 1).trim();
  if (!provider || !instrument) return null;
  return `${provider}:${instrument}`;
}

function buildFallbackCoinFromKey(key) {
  const separatorIndex = key.indexOf(':');
  const provider = key.slice(0, separatorIndex);
  const instrument = key.slice(separatorIndex + 1);
  const exchangeMap = {
    'binance-spot': 'Binance Spot',
    'binance-futures': 'Binance Perpetual',
    okx: 'OKX Spot',
    coinbase: 'Coinbase Spot',
    hyperliquid: 'Hyperliquid Perpetual',
  };
  const symbol = instrument
    .replace(/-(USDT|USD)$/i, '')
    .replace(/USDT$/i, '') || instrument;
  return {
    provider,
    instrument,
    symbol,
    name: symbol,
    exchange: exchangeMap[provider] || provider,
  };
}

function getCoinDetailHref(coin) {
  const key = getKijunSignalKey(coin);
  const params = new URLSearchParams(window.location.hash.slice(1));
  params.set('coin', key);
  return `#${params.toString()}`;
}

async function fetchKijunSnapshot(markets) {
  const { data: runs, error: runError } = await supabase
    .from('kijun_scan_runs')
    .select('id, candle_close_at, status')
    .in('status', ['completed', 'partial'])
    .order('candle_close_at', { ascending: false })
    .limit(1);
  if (runError) throw runError;

  const run = runs?.[0];
  if (!run) {
    return {
      signals: Object.fromEntries(markets.map((market) => [
        getKijunSignalKey(market),
        {
          status: 'unavailable',
          reason: 'No completed Kijun snapshot yet. Run the Kijun scanner locally.',
        },
      ])),
      candleCloseAt: null,
    };
  }

  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase
      .from('market_kijun_signals')
      .select('provider, instrument, status, error_code, kijun_value, candle_close, volume_change_24h')
      .eq('run_id', run.id)
      .range(offset, offset + 499);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < 500) break;
  }

  const signals = Object.fromEntries((rows || []).map((row) => {
    const kijunValue = row.kijun_value === null || row.kijun_value === undefined ? null : Number(row.kijun_value);
    const candleClose = row.candle_close === null || row.candle_close === undefined ? null : Number(row.candle_close);
    const volumeChange24h = row.volume_change_24h === null || row.volume_change_24h === undefined ? null : Number(row.volume_change_24h);
    const aboveKijun = Number.isFinite(kijunValue) && Number.isFinite(candleClose)
      ? candleClose > kijunValue
      : null;
    return [
      getKijunSignalKey(row),
      {
        status: row.status,
        aboveKijun,
        kijunValue,
        candleClose,
        volumeChange24h: Number.isFinite(volumeChange24h) ? volumeChange24h : null,
        reason: row.error_code
          ? `No 1D candle data (${row.error_code}).`
          : 'No 1D candle data in snapshot.',
      },
    ];
  }));
  for (const market of markets) {
    const key = getKijunSignalKey(market);
    if (!signals[key]) {
      signals[key] = {
        status: 'unavailable',
        reason: 'Market not included in the latest Kijun snapshot.',
      };
    }
  }
  return { signals, candleCloseAt: run.candle_close_at };
}

function KijunSignal({ signal }) {
  if (!signal || signal.status === 'loading') {
    return (
      <span className="kijun-signal kijun-signal-loading" aria-label="Loading 1D Kijun signal" title="Loading closed 1D candle">
        <LoaderCircle size={14} />
      </span>
    );
  }
  if (signal.status === 'yes') {
    return (
      <span className="kijun-signal kijun-signal-positive" aria-label="YES: bullish 1D candle crossed above Kijun" title="Bullish candle: close > open; low below Kijun and close above Kijun">
        <Check size={15} />
      </span>
    );
  }
  if (signal.status === 'unavailable') {
    return (
      <span className="kijun-signal kijun-signal-unavailable" aria-label={signal.reason} title={signal.reason}>
        !
      </span>
    );
  }
  return (
    <span className="kijun-signal kijun-signal-neutral" aria-label="No bullish Kijun signal on the closed 1D candle" title="Requires bullish candle (close > open), low below Kijun, and close above Kijun">
      —
    </span>
  );
}

function AboveKijunSignal({ signal }) {
  if (!signal || signal.status === 'loading') {
    return (
      <span className="kijun-signal kijun-signal-loading" aria-label="Loading Above KJ data" title="Loading closed 1D candle">
        <LoaderCircle size={14} />
      </span>
    );
  }
  if (signal.status === 'unavailable' || signal.aboveKijun === null || signal.aboveKijun === undefined) {
    return (
      <span className="kijun-signal kijun-signal-unavailable" aria-label={signal.reason} title={signal.reason}>
        !
      </span>
    );
  }
  if (signal.aboveKijun) {
    const tip = Number.isFinite(signal.candleClose) && Number.isFinite(signal.kijunValue)
      ? `Close 1D (${formatPrice(signal.candleClose)}) > Kijun (${formatPrice(signal.kijunValue)})`
      : '1D closing price is above Kijun';
    return (
      <span className="kijun-signal kijun-signal-positive" aria-label="YES: 1D closing price is above Kijun" title={tip}>
        <Check size={15} />
      </span>
    );
  }
  const tip = Number.isFinite(signal.candleClose) && Number.isFinite(signal.kijunValue)
    ? `Close 1D (${formatPrice(signal.candleClose)}) ≤ Kijun (${formatPrice(signal.kijunValue)})`
    : '1D closing price is not above Kijun';
  return (
    <span className="kijun-signal kijun-signal-neutral" aria-label="1D closing price is not above Kijun" title={tip}>
      —
    </span>
  );
}

function formatPrice(value) {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: value < 1 ? 6 : 2,
    minimumFractionDigits: value < 1 && value >= 0.0001 ? 4 : 2,
  }).format(value);
}

function formatCompact(value) {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPercent(value) {
  if (!Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function getCoinColor(symbol) {
  const colors = {
    BTC: '#f7931a', ETH: '#8797f8', USDC: '#2775ca', BNB: '#f3ba2f',
    XRP: '#5d667a', SOL: '#a78bfa', TRX: '#ef4444', HYPE: '#7c93ff',
    DOGE: '#c3a634', LINK: '#2a5ada', ADA: '#3468d4', XLM: '#6f7dff',
    AVAX: '#e84142', SUI: '#69c5f3', DOT: '#e6007a', SHIB: '#ed6b37',
    PEPE: '#80bd49', TON: '#5c9bff', LTC: '#a8b1c2', BCH: '#8dc351',
  };
  if (colors[symbol]) return colors[symbol];
  const palette = ['#2E6F54', '#163A4A', '#3B82F6', '#6366F1', '#8B5CF6', '#D97706', '#0D9488', '#4F46E5', '#B84A4A', '#475569'];
  let hash = 0;
  for (let i = 0; i < symbol.length; i += 1) hash = (hash * 31 + symbol.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}

const HYPERLIQUID_LOGO_SYMBOLS = new Set(['LIT', 'ENA', 'TAO', 'VVV', 'GRAM', 'XTEN', 'USELESS']);

function getLogoSymbolCandidates(symbol, provider) {
  const upper = symbol.trim().toUpperCase();
  const candidates = [upper];
  // Normalize Hyperliquid 1000x prefix (e.g., kPEPE -> PEPE) and Binance 1000x prefix (e.g., 1000SATS -> SATS)
  if (/^k[A-Z]{2,}$/.test(symbol.trim()) && upper.length > 3) {
    candidates.push(upper.slice(1));
  }
  if (/^1000[A-Z0-9]+$/.test(upper) && upper.length > 4) {
    candidates.push(upper.slice(4));
  }
  return [...new Set(candidates)];
}

function buildCoinLogoUrls(symbol, provider) {
  const candidates = getLogoSymbolCandidates(symbol, provider);
  const preferHyperliquid = provider === 'hyperliquid' || HYPERLIQUID_LOGO_SYMBOLS.has(symbol.trim().toUpperCase());
  const urls = [];

  if (preferHyperliquid) {
    candidates.forEach((sym) => {
      urls.push(`https://app.hyperliquid.xyz/coins/${encodeURIComponent(sym)}.svg`);
    });
  }

  candidates.forEach((sym) => {
    const lower = encodeURIComponent(sym.toLowerCase());
    urls.push(`https://assets.coincap.io/assets/icons/${lower}@2x.png`);
  });

  candidates.forEach((sym) => {
    const lower = encodeURIComponent(sym.toLowerCase());
    urls.push(`https://www.okx.com/cdn/oksupport/asset/currency/icon/${lower}.png`);
  });

  candidates.forEach((sym) => {
    const lower = encodeURIComponent(sym.toLowerCase());
    urls.push(`https://icon.gateimg.com/images/coin_icon/64/${lower}.png`);
  });

  if (!preferHyperliquid) {
    candidates.forEach((sym) => {
      urls.push(`https://app.hyperliquid.xyz/coins/${encodeURIComponent(sym)}.svg`);
    });
  }

  return [...new Set(urls)];
}

function CoinAvatarImage({ symbol, provider }) {
  const [logoIndex, setLogoIndex] = useState(0);
  const logoUrls = buildCoinLogoUrls(symbol, provider);

  if (logoIndex >= logoUrls.length) return symbol.slice(0, 1);

  return (
    <img
      src={logoUrls[logoIndex]}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setLogoIndex((index) => index + 1)}
    />
  );
}

function CoinAvatar({ symbol, provider }) {
  return (
    <span className="coin-avatar" style={{ '--coin-color': getCoinColor(symbol) }}>
      <CoinAvatarImage key={`${provider || ''}:${symbol}`} symbol={symbol} provider={provider} />
    </span>
  );
}

function Modal({ title, eyebrow, onClose, children, className = '' }) {
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className={`modal ${className}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-heading">
          <div>
            <p className="eyebrow">{eyebrow}</p>
            <h2 id="modal-title">{title}</h2>
          </div>
          <button className="icon-button modal-close" type="button" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

function App() {
  const [watchlists, setWatchlists] = useState([]);
  const [marketUniverse, setMarketUniverse] = useState([]);
  const [marketCaps, setMarketCaps] = useState({});
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [activeMarketWatchlistId, setActiveMarketWatchlistId] = useState('');
  const [activeMultiWatchlistId, setActiveMultiWatchlistId] = useState('');
  const [activeTab, setActiveTab] = useState('catalog');
  const [activeNavTarget, setActiveNavTarget] = useState('');
  const [theme, setTheme] = useState(() => (
    window.localStorage.getItem('coinwatch-theme') === 'dark' ? 'dark' : 'light'
  ));
  const [prices, setPrices] = useState({});
  const [customPrices, setCustomPrices] = useState({});
  const [kijunSignals, setKijunSignals] = useState({});
  const [kijunSnapshotAt, setKijunSnapshotAt] = useState(null);
  const [kijunSnapshotError, setKijunSnapshotError] = useState(false);
  const [marketKijunSignals, setMarketKijunSignals] = useState({});
  const [marketKijunSnapshotAt, setMarketKijunSnapshotAt] = useState(null);
  const [marketKijunSnapshotError, setMarketKijunSnapshotError] = useState(false);
  const [isLoadingMarketKijunSignals, setIsLoadingMarketKijunSignals] = useState(false);
  const [customLastUpdated, setCustomLastUpdated] = useState(null);
  const [customPriceError, setCustomPriceError] = useState(false);
  const [isRefreshingCustom, setIsRefreshingCustom] = useState(false);
  const [session, setSession] = useState(null);
  const [isOwner, setIsOwner] = useState(false);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('volume');
  const [sortDirection, setSortDirection] = useState('desc');
  const [page, setPage] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [priceError, setPriceError] = useState('');
  const [dataError, setDataError] = useState('');
  const [modal, setModal] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [marketSearch, setMarketSearch] = useState('');
  const [marketName, setMarketName] = useState('');
  const [markets, setMarkets] = useState([]);
  const [selectedMarket, setSelectedMarket] = useState(null);
  const [isLoadingMarkets, setIsLoadingMarkets] = useState(false);
  const [isSavingCoin, setIsSavingCoin] = useState(false);
  const [coinError, setCoinError] = useState('');
  const [watchlistName, setWatchlistName] = useState('');
  const [watchlistError, setWatchlistError] = useState('');
  const [isSavingWatchlist, setIsSavingWatchlist] = useState(false);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState('');
  const [starTargetCoin, setStarTargetCoin] = useState(null);
  const [starSelectedIds, setStarSelectedIds] = useState([]);
  const [isSavingStar, setIsSavingStar] = useState(false);
  const [starError, setStarError] = useState('');
  const [coinVotesByKey, setCoinVotesByKey] = useState({});
  const [isSavingVote, setIsSavingVote] = useState(false);
  const [wishlistAboveKjOnly, setWishlistAboveKjOnly] = useState(true);
  const exchangeInfoRef = useRef(null);
  const sharedWatchlistIdRef = useRef(
    new URLSearchParams(window.location.hash.slice(1)).get('watchlist')
  );
  const [selectedCoinKey, setSelectedCoinKey] = useState(() => parseCoinFromHash());
  const [selectedCoinFallbackTicker, setSelectedCoinFallbackTicker] = useState(null);

  useEffect(() => {
    const handleHashChange = () => {
      setSelectedCoinKey(parseCoinFromHash());
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const openCoinDetail = useCallback((coin) => {
    const key = getKijunSignalKey(coin);
    setSelectedCoinFallbackTicker(null);
    setSelectedCoinKey(key);
    const params = new URLSearchParams(window.location.hash.slice(1));
    params.set('coin', key);
    window.location.hash = params.toString();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const closeCoinDetail = useCallback(() => {
    setSelectedCoinKey(null);
    setSelectedCoinFallbackTicker(null);
    const params = new URLSearchParams(window.location.hash.slice(1));
    params.delete('coin');
    const nextHash = params.toString();
    if (nextHash) {
      window.location.hash = nextHash;
    } else {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  useEffect(() => {
    window.localStorage.setItem('coinwatch-theme', theme);
    document.documentElement.dataset.theme = theme;
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute('content', theme === 'dark' ? '#181a20' : '#ffffff');
  }, [theme]);

  const showToast = useCallback((message) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 2800);
  }, []);

  const refreshMarketCatalog = useCallback(async () => {
    setIsLoadingCatalog(true);
    try {
      const catalog = await fetchMarketUniverse();
      setMarketUniverse(catalog);
      setCatalogError('');
    } catch (error) {
      console.error('Unable to load the full exchange market catalog:', error);
      setCatalogError('Unable to load the Binance Spot and Hyperliquid catalog. Please try again.');
    } finally {
      setIsLoadingCatalog(false);
    }
  }, []);

  useEffect(() => {
    refreshMarketCatalog();
    const intervalId = window.setInterval(refreshMarketCatalog, CATALOG_REFRESH_INTERVAL);
    return () => window.clearInterval(intervalId);
  }, [refreshMarketCatalog]);

  useEffect(() => {
    let cancelled = false;
    const loadMarketCaps = async () => {
      try {
        const nextCaps = await fetchMarketCaps();
        if (!cancelled) setMarketCaps(nextCaps);
      } catch (error) {
        console.error('Unable to load market caps:', error);
      }
    };
    loadMarketCaps();
    const intervalId = window.setInterval(loadMarketCaps, MARKET_CAP_REFRESH_INTERVAL);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, []);

  const loadWatchlist = useCallback(async () => {
    if (!supabase) return;
    const { data: lists, error: listsError } = await supabase
      .from('watchlists')
      .select('id, name, position, market_type')
      .order('position', { ascending: true });

    if (listsError) {
      console.error('Unable to load watchlists:', listsError);
      setDataError('Unable to load watchlists from Supabase. Check your configuration and run the migrations listed in the README.');
      return;
    }

    const listIds = (lists || []).map((list) => list.id);
    let entries = [];
    if (listIds.length) {
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase
          .from('watchlist_coins')
          .select('watchlist_id, symbol, name, instrument, provider, exchange, market_cap_rank, position')
          .in('watchlist_id', listIds)
          .order('position', { ascending: true })
          .range(offset, offset + 499);
        if (error) {
          console.error('Unable to load watchlist coins:', error);
          setDataError('Unable to load coins in the watchlist. Check migrations and access permissions.');
          return;
        }
        entries.push(...(data || []));
        if ((data || []).length < 500) break;
      }
    }

    const nextWatchlists = (lists || []).map((list) => ({
      ...list,
      coins: entries.filter((coin) => coin.watchlist_id === list.id),
    }));
    setDataError('');
    setWatchlists(nextWatchlists);
    const spotLists = nextWatchlists.filter((list) => list.market_type === 'binance-spot');
    const navigableSpotLists = spotLists.filter((list) => !isDefaultWatchlist(list));
    const multiExchangeLists = nextWatchlists.filter((list) => list.market_type === 'multi-exchange');
    setActiveMarketWatchlistId((current) => (
      spotLists.some((list) => list.id === current) ? current : navigableSpotLists[0]?.id || ''
    ));
    setActiveMultiWatchlistId((current) => (
      multiExchangeLists.some((list) => list.id === current) ? current : multiExchangeLists[0]?.id || ''
    ));
    if (sharedWatchlistIdRef.current) {
      const sharedWatchlist = nextWatchlists.find((list) => list.id === sharedWatchlistIdRef.current);
      if (sharedWatchlist) {
        setActiveNavTarget(sharedWatchlist.id);
        setActiveTab(sharedWatchlist.market_type === 'binance-spot' ? 'market' : 'watchlist');
        setSortBy(sharedWatchlist.market_type === 'binance-spot' ? 'market_cap_rank' : 'volume');
        setSortDirection(sharedWatchlist.market_type === 'binance-spot' ? 'asc' : 'desc');
        setPage(0);
        if (sharedWatchlist.market_type === 'binance-spot') setActiveMarketWatchlistId(sharedWatchlist.id);
        else setActiveMultiWatchlistId(sharedWatchlist.id);
        setSearch('');
      } else {
        showToast('The watchlist in the shared link no longer exists.');
      }
      sharedWatchlistIdRef.current = null;
    }
  }, [showToast]);

  const loadCoinVotes = useCallback(async () => {
    if (!supabase) return;
    const { votesByKey, error } = await fetchAllCoinVotes(supabase);
    if (error) {
      console.error('Unable to load coin votes:', error);
      return;
    }
    setCoinVotesByKey(votesByKey);
  }, []);

  useEffect(() => {
    if (!supabase) return undefined;

    let active = true;
    const checkOwner = async (user) => {
      if (!user) {
        setIsOwner(false);
        return;
      }

      const { data, error } = await supabase.rpc('is_watchlist_owner');
      if (!active) return;
      setIsOwner(!error && data === true);
    };

    supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        setLoginError('Unable to verify sign-in session.');
        return;
      }
      if (!active) return;
      setSession(data.session);
      checkOwner(data.session?.user);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, currentSession) => {
      setSession(currentSession);
      checkOwner(currentSession?.user);
      if (currentSession) setModal('');
    });

    loadWatchlist();
    loadCoinVotes();
    const watchlistInterval = window.setInterval(() => {
      loadWatchlist();
      loadCoinVotes();
    }, REFRESH_INTERVAL);
    return () => {
      active = false;
      window.clearInterval(watchlistInterval);
      authListener.subscription.unsubscribe();
    };
  }, [loadCoinVotes, loadWatchlist]);

  const marketWatchlists = watchlists.filter((list) => list.market_type === 'binance-spot');
  const navigableMarketWatchlists = marketWatchlists.filter((list) => !isDefaultWatchlist(list));
  const multiExchangeWatchlists = watchlists.filter((list) => list.market_type === 'multi-exchange');
  const navWatchlists = [
    ...navigableMarketWatchlists,
    ...multiExchangeWatchlists,
  ];
  const globalKijunMarkets = useMemo(() => {
    const marketsByKey = new Map();
    for (const market of [
      ...marketUniverse,
      ...watchlists.flatMap((list) => list.coins),
      ...Object.values(coinVotesByKey),
    ]) {
      const key = getKijunSignalKey(market);
      if (!marketsByKey.has(key)) marketsByKey.set(key, market);
    }
    return [...marketsByKey.values()];
  }, [coinVotesByKey, marketUniverse, watchlists]);
  const isMarketNavActive = activeTab === 'catalog';
  const activeWatchlist = activeTab === 'market'
    ? marketWatchlists.find((list) => list.id === activeMarketWatchlistId) || navigableMarketWatchlists[0] || null
    : activeTab === 'watchlist'
      ? multiExchangeWatchlists.find((list) => list.id === activeMultiWatchlistId) || multiExchangeWatchlists[0] || null
      : null;
  const fallbackCoins = useMemo(() => (activeTab === 'market'
    ? seedCoins.map((coin) => ({
      ...coin,
      instrument: coin.binance_symbol,
      provider: 'binance-spot',
      exchange: 'Binance Spot',
    }))
    : CUSTOM_MARKETS), [activeTab]);
  const wishlistBaseCoins = useMemo(
    () => getVotedCoinsList(coinVotesByKey),
    [coinVotesByKey],
  );
  const coins = useMemo(() => (activeTab === 'catalog'
    ? marketUniverse
    : activeTab === 'kijun-today'
      ? getKijunYesMarkets(globalKijunMarkets, marketKijunSignals)
      : activeTab === 'above-kj'
        ? getAboveKijunMarkets(globalKijunMarkets, marketKijunSignals)
        : activeTab === 'conviction'
          ? (wishlistAboveKjOnly
            ? wishlistBaseCoins.filter((coin) => (
              !isStablecoinMarket(coin)
              && marketKijunSignals[getKijunSignalKey(coin)]?.aboveKijun === true
            ))
            : wishlistBaseCoins)
          : activeWatchlist?.coins || (supabase ? [] : fallbackCoins)), [
    activeTab,
    activeWatchlist,
    fallbackCoins,
    globalKijunMarkets,
    marketKijunSignals,
    marketUniverse,
    wishlistAboveKjOnly,
    wishlistBaseCoins,
  ]);
  const isGlobalKijunView = activeTab === 'catalog'
    || activeTab === 'kijun-today'
    || activeTab === 'above-kj'
    || activeTab === 'conviction';
  const isUniverseView = isGlobalKijunView;
  const isMarketView = activeTab === 'market' || isUniverseView;
  const activeKijunSignals = isGlobalKijunView ? marketKijunSignals : kijunSignals;
  const activeKijunSnapshotAt = isGlobalKijunView ? marketKijunSnapshotAt : kijunSnapshotAt;
  const activeKijunSnapshotError = isGlobalKijunView ? marketKijunSnapshotError : kijunSnapshotError;

  const selectedCoin = useMemo(() => {
    if (!selectedCoinKey) return null;
    const match = [
      ...marketUniverse,
      ...watchlists.flatMap((list) => list.coins),
      ...Object.values(coinVotesByKey),
      ...CUSTOM_MARKETS,
      ...seedCoins.map((coin) => ({
        ...coin,
        instrument: coin.binance_symbol,
        provider: 'binance-spot',
        exchange: 'Binance Spot',
      })),
    ].find((item) => getKijunSignalKey(item) === selectedCoinKey);
    return match || buildFallbackCoinFromKey(selectedCoinKey);
  }, [coinVotesByKey, marketUniverse, selectedCoinKey, watchlists]);

  const selectedCoinTicker = selectedCoin
    ? prices[selectedCoin.instrument] || customPrices[selectedCoin.instrument] || selectedCoinFallbackTicker
    : null;

  const selectedCoinKijunSignal = selectedCoin
    ? marketKijunSignals[getKijunSignalKey(selectedCoin)] || kijunSignals[getKijunSignalKey(selectedCoin)] || null
    : null;

  useEffect(() => {
    if (!selectedCoin) return undefined;
    if (prices[selectedCoin.instrument] || customPrices[selectedCoin.instrument]) return undefined;
    let cancelled = false;
    const refreshSingle = async () => {
      try {
        const { prices: next } = await fetchMarketPrices([selectedCoin]);
        if (!cancelled && next[selectedCoin.instrument]) {
          setSelectedCoinFallbackTicker(next[selectedCoin.instrument]);
        }
      } catch (error) {
        console.error('Unable to refresh selected coin ticker:', error);
      }
    };
    refreshSingle();
    const intervalId = window.setInterval(refreshSingle, REFRESH_INTERVAL);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [selectedCoin, prices, customPrices]);
  const globalKijunMarketsKey = globalKijunMarkets
    .map((market) => `${getKijunSignalKey(market)}:${market.symbol}`)
    .sort()
    .join('|');
  const kijunMarketsKey = coins
    .map((market) => `${getKijunSignalKey(market)}:${market.symbol}`)
    .sort()
    .join('|');

  const refreshPrices = useCallback(async () => {
    if (!coins.length || !isMarketView) return;
    setIsRefreshing(true);
    try {
      const { prices: nextPrices, hasFailures } = await fetchMarketPrices(coins);
      setPrices(nextPrices);
      setLastUpdated(new Date());
      setPriceError(hasFailures ? 'Some assets do not have fresh prices yet; retrying automatically.' : '');
    } catch (error) {
      console.error('Unable to refresh market ticker data:', error);
      setPriceError('Unable to update market prices. Retrying automatically.');
    } finally {
      setIsRefreshing(false);
    }
  }, [coins, isMarketView]);

  const refreshCustomPrices = useCallback(async () => {
    if (!coins.length || activeTab !== 'watchlist') return;
    setIsRefreshingCustom(true);
    try {
      const { prices: nextPrices, hasFailures } = await fetchMarketPrices(coins);
      setCustomPrices(nextPrices);
      setCustomPriceError(hasFailures);
      setCustomLastUpdated(new Date());
    } catch (error) {
      console.error('Unable to refresh multi-exchange watchlist prices:', error);
      setCustomPriceError(true);
    } finally {
      setIsRefreshingCustom(false);
    }
  }, [activeTab, coins]);

  useEffect(() => {
    if (!isMarketView || !coins.length) return undefined;
    refreshPrices();
    const intervalId = window.setInterval(refreshPrices, REFRESH_INTERVAL);
    return () => window.clearInterval(intervalId);
  }, [isMarketView, coins, refreshPrices]);

  useEffect(() => {
    if (activeTab !== 'watchlist') return undefined;
    refreshCustomPrices();
    const intervalId = window.setInterval(refreshCustomPrices, REFRESH_INTERVAL);
    return () => window.clearInterval(intervalId);
  }, [activeTab, refreshCustomPrices]);

  useEffect(() => {
    if (isGlobalKijunView) return undefined;
    if (!coins.length) {
      setKijunSignals({});
      setKijunSnapshotAt(null);
      setKijunSnapshotError(false);
      return undefined;
    }

    let active = true;
    let requestId = 0;
    const refresh = async () => {
      const currentRequestId = ++requestId;
      setKijunSignals(Object.fromEntries(
        coins.map((market) => [getKijunSignalKey(market), { status: 'loading' }]),
      ));
      setKijunSnapshotError(false);
      if (!supabase) {
        setKijunSignals(Object.fromEntries(
          coins.map((market) => [getKijunSignalKey(market), {
            status: 'unavailable',
            reason: 'Supabase configuration is required to read Kijun snapshots.',
          }]),
        ));
        setKijunSnapshotError(true);
        return;
      }

      try {
        const snapshot = await fetchKijunSnapshot(coins);
        if (active && currentRequestId === requestId) {
          setKijunSignals(snapshot.signals);
          setKijunSnapshotAt(snapshot.candleCloseAt);
          setKijunSnapshotError(false);
        }
      } catch (error) {
        console.error('Unable to load daily Kijun snapshot:', error);
        if (active && currentRequestId === requestId) {
          setKijunSignals(Object.fromEntries(
            coins.map((market) => [getKijunSignalKey(market), {
              status: 'unavailable',
              reason: 'Unable to load Kijun snapshot from Supabase.',
            }]),
          ));
          setKijunSnapshotAt(null);
          setKijunSnapshotError(true);
        }
      }
    };

    refresh();
    const intervalId = window.setInterval(refresh, KIJUN_REFRESH_INTERVAL);
    return () => {
      active = false;
      requestId += 1;
      window.clearInterval(intervalId);
    };
  }, [activeTab, isGlobalKijunView, kijunMarketsKey]);

  useEffect(() => {
    if (!globalKijunMarkets.length) {
      setMarketKijunSignals({});
      setMarketKijunSnapshotAt(null);
      setMarketKijunSnapshotError(false);
      setIsLoadingMarketKijunSignals(false);
      return undefined;
    }

    let active = true;
    let requestId = 0;
    const refresh = async () => {
      const currentRequestId = ++requestId;
      setIsLoadingMarketKijunSignals(true);
      if (!supabase) {
        setMarketKijunSignals(Object.fromEntries(
          globalKijunMarkets.map((market) => [getKijunSignalKey(market), {
            status: 'unavailable',
            reason: 'Supabase configuration is required to read Kijun snapshots.',
          }]),
        ));
        setMarketKijunSnapshotAt(null);
        setMarketKijunSnapshotError(true);
        setIsLoadingMarketKijunSignals(false);
        return;
      }

      try {
        const snapshot = await fetchKijunSnapshot(globalKijunMarkets);
        if (active && currentRequestId === requestId) {
          setMarketKijunSignals(snapshot.signals);
          setMarketKijunSnapshotAt(snapshot.candleCloseAt);
          setMarketKijunSnapshotError(false);
        }
      } catch (error) {
        console.error('Unable to load the full-market Kijun snapshot:', error);
        if (active && currentRequestId === requestId) {
          setMarketKijunSignals(Object.fromEntries(
            globalKijunMarkets.map((market) => [getKijunSignalKey(market), {
              status: 'unavailable',
              reason: 'Unable to load Kijun snapshot from Supabase.',
            }]),
          ));
          setMarketKijunSnapshotAt(null);
          setMarketKijunSnapshotError(true);
        }
      } finally {
        if (active && currentRequestId === requestId) {
          setIsLoadingMarketKijunSignals(false);
        }
      }
    };

    refresh();
    const intervalId = window.setInterval(refresh, KIJUN_REFRESH_INTERVAL);
    return () => {
      active = false;
      requestId += 1;
      window.clearInterval(intervalId);
    };
  }, [globalKijunMarketsKey]);

  useEffect(() => {
    if (modal !== 'add') {
      if (!markets.length) exchangeInfoRef.current = null;
      return undefined;
    }
    if (exchangeInfoRef.current !== null) return undefined;

    let active = true;
    exchangeInfoRef.current = [];
    setIsLoadingMarkets(true);
    fetch(`${BINANCE_API}/exchangeInfo`)
      .then((response) => {
        if (!response.ok) throw new Error(`Binance returned HTTP ${response.status}`);
        return response.json();
      })
      .then((data) => {
        if (!active) return;
        const available = data.symbols
          .filter((pair) => pair.status === 'TRADING'
            && pair.isSpotTradingAllowed
            && pair.quoteAsset === 'USDT')
          .map((pair) => ({
            symbol: pair.baseAsset,
            instrument: pair.symbol,
            provider: 'binance-spot',
            exchange: 'Binance Spot',
          }))
          .sort((a, b) => a.symbol.localeCompare(b.symbol));
        exchangeInfoRef.current = available;
        setMarkets(available);
      })
      .catch((error) => {
        console.error('Unable to load Binance Spot markets:', error);
        if (active) setCoinError('Unable to load the coin list from Binance. Please try again.');
      })
      .finally(() => {
        if (active) setIsLoadingMarkets(false);
      });

    return () => { active = false; };
  }, [markets.length, modal]);

  const visibleCoins = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return coins
      .filter((coin) => !normalizedSearch
        || coin.name.toLowerCase().includes(normalizedSearch)
        || coin.symbol.toLowerCase().includes(normalizedSearch))
      .sort((left, right) => {
        if (activeTab === 'catalog' || activeTab === 'kijun-today' || activeTab === 'above-kj') {
          const providerPriority = (left.provider === 'binance-spot' ? 0 : 1)
            - (right.provider === 'binance-spot' ? 0 : 1);
          if (providerPriority) return providerPriority;
        }

        let comparison = 0;
        if (sortBy === 'price' || sortBy === 'change' || sortBy === 'volume') {
          const field = { price: 'price', change: 'change', volume: 'volume' }[sortBy];
          const leftValue = prices[left.instrument]?.[field];
          const rightValue = prices[right.instrument]?.[field];
          const leftHasValue = Number.isFinite(leftValue);
          const rightHasValue = Number.isFinite(rightValue);
          if (leftHasValue !== rightHasValue) return leftHasValue ? -1 : 1;
          comparison = leftHasValue ? leftValue - rightValue : left.symbol.localeCompare(right.symbol);
        } else if (sortBy === 'volumeChange24h') {
          const leftValue = activeKijunSignals[getKijunSignalKey(left)]?.volumeChange24h;
          const rightValue = activeKijunSignals[getKijunSignalKey(right)]?.volumeChange24h;
          const leftHasValue = Number.isFinite(leftValue);
          const rightHasValue = Number.isFinite(rightValue);
          if (leftHasValue !== rightHasValue) return leftHasValue ? -1 : 1;
          comparison = leftHasValue ? leftValue - rightValue : left.symbol.localeCompare(right.symbol);
        } else if (sortBy === 'marketCap') {
          const leftValue = getCoinMarketCap(left.symbol, marketCaps);
          const rightValue = getCoinMarketCap(right.symbol, marketCaps);
          const leftHasValue = Number.isFinite(leftValue);
          const rightHasValue = Number.isFinite(rightValue);
          if (leftHasValue !== rightHasValue) return leftHasValue ? -1 : 1;
          comparison = leftHasValue ? leftValue - rightValue : left.symbol.localeCompare(right.symbol);
        } else if (sortBy === 'conviction') {
          const leftVote = coinVotesByKey[getKijunSignalKey(left)] || { likes: 0, dislikes: 0, symbol: left.symbol };
          const rightVote = coinVotesByKey[getKijunSignalKey(right)] || { likes: 0, dislikes: 0, symbol: right.symbol };
          comparison = -compareCoinVotes(leftVote, rightVote);
        } else if (sortBy === 'symbol') {
          comparison = left.symbol.localeCompare(right.symbol);
        } else {
          const leftRank = left.market_cap_rank;
          const rightRank = right.market_cap_rank;
          const leftHasRank = Number.isFinite(leftRank);
          const rightHasRank = Number.isFinite(rightRank);
          if (leftHasRank !== rightHasRank) return leftHasRank ? -1 : 1;
          comparison = leftHasRank ? leftRank - rightRank : left.symbol.localeCompare(right.symbol);
        }
        return comparison * (sortDirection === 'asc' ? 1 : -1);
      });
  }, [activeKijunSignals, activeTab, coinVotesByKey, coins, marketCaps, prices, search, sortBy, sortDirection]);

  const gainers = useMemo(
    () => coins.filter((coin) => (prices[coin.instrument]?.change ?? 0) > 0).length,
    [coins, prices],
  );
  const losers = useMemo(
    () => coins.filter((coin) => (prices[coin.instrument]?.change ?? 0) < 0).length,
    [coins, prices],
  );
  const customGainers = useMemo(
    () => coins.filter((coin) => (customPrices[coin.instrument]?.change ?? 0) > 0).length,
    [coins, customPrices],
  );
  const customLosers = useMemo(
    () => coins.filter((coin) => (customPrices[coin.instrument]?.change ?? 0) < 0).length,
    [coins, customPrices],
  );
  const activeCoinCount = coins.length;
  const signalScopeMarkets = isGlobalKijunView ? globalKijunMarkets : coins;
  const kijunSignalCount = countKijunSignals(signalScopeMarkets, activeKijunSignals);
  const aboveKijunSignalCount = countAboveKijunSignals(signalScopeMarkets, activeKijunSignals);
  const kijunUnavailableCount = signalScopeMarkets.filter(
    (market) => !isStablecoinMarket(market)
      && activeKijunSignals[getKijunSignalKey(market)]?.status === 'unavailable',
  ).length;
  const snapshotDateLabel = activeKijunSnapshotAt
    ? new Date(activeKijunSnapshotAt).toLocaleDateString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' })
    : null;
  const isLoadingKijunSignals = isGlobalKijunView
    ? isLoadingMarketKijunSignals
    : coins.length > 0 && coins.some((market) => {
      const status = kijunSignals[getKijunSignalKey(market)]?.status;
      return !status || status === 'loading';
    });
  const activeGainers = activeTab === 'watchlist' ? customGainers : gainers;
  const activeLosers = activeTab === 'watchlist' ? customLosers : losers;
  const activeLastUpdated = activeTab === 'watchlist' ? customLastUpdated : lastUpdated;
  const isActiveRefreshing = activeTab === 'watchlist' ? isRefreshingCustom : isRefreshing;
  const showMarketRowActions = activeTab === 'market' && isOwner;
  const visibleCustomMarkets = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return coins
      .filter((market) => !normalizedSearch
        || market.name.toLowerCase().includes(normalizedSearch)
        || market.symbol.toLowerCase().includes(normalizedSearch)
        || market.instrument.toLowerCase().includes(normalizedSearch)
        || market.exchange.toLowerCase().includes(normalizedSearch))
      .sort((left, right) => {
        let comparison = 0;
        if (sortBy === 'volume') {
          const leftValue = customPrices[left.instrument]?.volume;
          const rightValue = customPrices[right.instrument]?.volume;
          const leftHasValue = Number.isFinite(leftValue);
          const rightHasValue = Number.isFinite(rightValue);
          if (leftHasValue !== rightHasValue) return leftHasValue ? -1 : 1;
          comparison = leftHasValue ? leftValue - rightValue : left.symbol.localeCompare(right.symbol);
        } else if (sortBy === 'volumeChange24h') {
          const leftValue = activeKijunSignals[getKijunSignalKey(left)]?.volumeChange24h;
          const rightValue = activeKijunSignals[getKijunSignalKey(right)]?.volumeChange24h;
          const leftHasValue = Number.isFinite(leftValue);
          const rightHasValue = Number.isFinite(rightValue);
          if (leftHasValue !== rightHasValue) return leftHasValue ? -1 : 1;
          comparison = leftHasValue ? leftValue - rightValue : left.symbol.localeCompare(right.symbol);
        } else if (sortBy === 'marketCap') {
          const leftValue = getCoinMarketCap(left.symbol, marketCaps);
          const rightValue = getCoinMarketCap(right.symbol, marketCaps);
          const leftHasValue = Number.isFinite(leftValue);
          const rightHasValue = Number.isFinite(rightValue);
          if (leftHasValue !== rightHasValue) return leftHasValue ? -1 : 1;
          comparison = leftHasValue ? leftValue - rightValue : left.symbol.localeCompare(right.symbol);
        } else {
          return 0;
        }
        return comparison * (sortDirection === 'asc' ? 1 : -1);
      });
  }, [activeKijunSignals, coins, customPrices, marketCaps, search, sortBy, sortDirection]);
  const pageCount = Math.max(1, Math.ceil(visibleCoins.length / TABLE_PAGE_SIZE));
  const pageStart = visibleCoins.length ? page * TABLE_PAGE_SIZE + 1 : 0;
  const pageEnd = Math.min((page + 1) * TABLE_PAGE_SIZE, visibleCoins.length);
  const paginatedCoins = visibleCoins.slice(page * TABLE_PAGE_SIZE, (page + 1) * TABLE_PAGE_SIZE);
  const customPageCount = Math.max(1, Math.ceil(visibleCustomMarkets.length / TABLE_PAGE_SIZE));
  const customPageStart = visibleCustomMarkets.length ? page * TABLE_PAGE_SIZE + 1 : 0;
  const customPageEnd = Math.min((page + 1) * TABLE_PAGE_SIZE, visibleCustomMarkets.length);
  const paginatedCustomMarkets = visibleCustomMarkets.slice(
    page * TABLE_PAGE_SIZE,
    (page + 1) * TABLE_PAGE_SIZE,
  );
  const activePageCount = activeTab === 'watchlist' ? customPageCount : pageCount;

  useEffect(() => {
    setPage((current) => Math.min(current, activePageCount - 1));
  }, [activePageCount]);

  const filteredMarkets = useMemo(() => {
    const query = marketSearch.trim().toLowerCase();
    const existing = new Set(coins.map((coin) => coin.instrument));
    const availableMarkets = activeWatchlist?.market_type === 'multi-exchange'
      ? [...markets, ...CUSTOM_MARKETS]
      : markets;
    return availableMarkets
      .filter((market, index, list) => (
        list.findIndex((item) => item.instrument === market.instrument) === index
      ))
      .filter((market) => !existing.has(market.instrument)
        && (!query
          || market.symbol.toLowerCase().includes(query)
          || market.instrument.toLowerCase().includes(query)
          || market.exchange.toLowerCase().includes(query)))
      .slice(0, 7);
  }, [activeWatchlist, coins, marketSearch, markets]);

  const changeSort = (field) => {
    setPage(0);
    if (sortBy === field) {
      setSortDirection((current) => current === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(field);
      setSortDirection(field === 'change' || field === 'conviction' ? 'desc' : 'asc');
    }
  };

  const handleLogin = async (event) => {
    event.preventDefault();
    if (!supabase) return;
    setIsLoggingIn(true);
    setLoginError('');
    const { error } = await supabase.auth.signInWithPassword({
      email: loginEmail.trim(),
      password: loginPassword,
    });
    setIsLoggingIn(false);
    if (error) setLoginError('Sign in failed. Check your email and password.');
  };

  const handleLogout = async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) {
      setLoginError('Unable to sign out. Please try again.');
      return;
    }
    setIsOwner(false);
    showToast('Signed out of owner account.');
  };

  const openAddModal = () => {
    setCoinError('');
    setMarketSearch('');
    setMarketName('');
    setSelectedMarket(null);
    setModal('add');
  };

  const openWatchlistModal = (action) => {
    setWatchlistError('');
    setWatchlistName(action === 'rename' ? activeWatchlist?.name || '' : '');
    setModal(action === 'rename' ? 'rename-watchlist' : 'create-watchlist');
  };

  const handleCreateWatchlist = async (event) => {
    event.preventDefault();
    const name = watchlistName.trim();
    if (!supabase || !isOwner || !name) return;
    const marketType = activeTab === 'market' ? 'binance-spot' : 'multi-exchange';
    const categoryLists = watchlists.filter((list) => list.market_type === marketType);
    setIsSavingWatchlist(true);
    setWatchlistError('');
    const { data, error } = await supabase
      .from('watchlists')
      .insert({ name, position: categoryLists.length + 1, market_type: marketType })
      .select('id, name, position, market_type')
      .single();
    setIsSavingWatchlist(false);
    if (error) {
      console.error('Unable to create watchlist:', error);
      setWatchlistError('Unable to create watchlist. Check owner permissions and try again.');
      return;
    }

    setWatchlists((current) => [...current, { ...data, coins: [] }]);
    if (marketType === 'binance-spot') setActiveMarketWatchlistId(data.id);
    else setActiveMultiWatchlistId(data.id);
    setActiveNavTarget(data.id);
    setSearch('');
    setModal('');
    showToast(`Created watchlist “${data.name}”.`);
  };

  const handleRenameWatchlist = async (event) => {
    event.preventDefault();
    const name = watchlistName.trim();
    if (!supabase || !isOwner || !activeWatchlist || !name) return;
    setIsSavingWatchlist(true);
    setWatchlistError('');
    const { error } = await supabase
      .from('watchlists')
      .update({ name })
      .eq('id', activeWatchlist.id);
    setIsSavingWatchlist(false);
    if (error) {
      console.error('Unable to rename watchlist:', error);
      setWatchlistError('Unable to rename watchlist. Check owner permissions and try again.');
      return;
    }

    setWatchlists((current) => current.map((list) => (
      list.id === activeWatchlist.id ? { ...list, name } : list
    )));
    setModal('');
    showToast(`Renamed watchlist to “${name}”.`);
  };

  const handleDeleteWatchlist = async () => {
    if (!supabase || !isOwner || !activeWatchlist) return;
    const categoryLists = watchlists.filter((list) => list.market_type === activeWatchlist.market_type);
    if (categoryLists.length === 1) {
      showToast('Create another watchlist before deleting the last one of this type.');
      return;
    }
    if (!window.confirm(`Delete watchlist “${activeWatchlist.name}” and all coins inside?`)) return;

    const { error } = await supabase
      .from('watchlists')
      .delete()
      .eq('id', activeWatchlist.id);
    if (error) {
      console.error('Unable to delete watchlist:', error);
      showToast('Unable to delete watchlist. Please try again.');
      return;
    }

    const remaining = categoryLists.filter((list) => list.id !== activeWatchlist.id);
    setWatchlists((current) => current.filter((list) => list.id !== activeWatchlist.id));
    if (activeWatchlist.market_type === 'binance-spot') setActiveMarketWatchlistId(remaining[0]?.id || '');
    else setActiveMultiWatchlistId(remaining[0]?.id || '');
    setActiveNavTarget(remaining[0]?.id || '');
    showToast(`Deleted watchlist “${activeWatchlist.name}”.`);
  };

  const starredCoinKeys = useMemo(() => new Set(
    navWatchlists.flatMap((list) => list.coins.map((item) => getKijunSignalKey(item))),
  ), [navWatchlists]);

  const isCoinInWatchlist = useCallback((list, coin) => (
    list.coins.some((item) => getKijunSignalKey(item) === getKijunSignalKey(coin)
      || (item.provider === coin.provider && item.symbol === coin.symbol))
  ), []);

  const isWatchlistCompatibleWithCoin = useCallback((list, coin) => (
    list.market_type === 'multi-exchange' || coin.provider === 'binance-spot'
  ), []);

  const openStarModal = (coin) => {
    if (!supabase) {
      showToast('Configure Supabase to save watchlists.');
      return;
    }
    if (!isOwner) {
      openLogin();
      return;
    }
    setStarTargetCoin(coin);
    setStarSelectedIds(
      navWatchlists
        .filter((list) => isCoinInWatchlist(list, coin))
        .map((list) => list.id),
    );
    setStarError('');
    setModal('star-picker');
  };

  const toggleStarWatchlist = (watchlistId) => {
    setStarSelectedIds((current) => (
      current.includes(watchlistId)
        ? current.filter((id) => id !== watchlistId)
        : [...current, watchlistId]
    ));
  };

  const handleSaveStarWatchlists = async (event) => {
    event.preventDefault();
    if (!supabase || !isOwner || !starTargetCoin) return;
    setIsSavingStar(true);
    setStarError('');

    const targetIdSet = new Set(starSelectedIds);
    const toAdd = navWatchlists.filter((list) => (
      targetIdSet.has(list.id)
      && isWatchlistCompatibleWithCoin(list, starTargetCoin)
      && !isCoinInWatchlist(list, starTargetCoin)
    ));
    const toRemove = navWatchlists.filter((list) => (
      !targetIdSet.has(list.id) && isCoinInWatchlist(list, starTargetCoin)
    ));

    try {
      const operations = [
        ...toAdd.map(async (list) => {
          const newCoin = {
            symbol: starTargetCoin.symbol,
            name: starTargetCoin.name || starTargetCoin.symbol,
            instrument: starTargetCoin.instrument,
            provider: starTargetCoin.provider,
            exchange: starTargetCoin.exchange,
            market_cap_rank: starTargetCoin.market_cap_rank ?? null,
            position: list.coins.reduce((max, item) => Math.max(max, item.position ?? 0), 0) + 1,
          };
          const { error } = await supabase
            .from('watchlist_coins')
            .insert({ ...newCoin, watchlist_id: list.id });
          if (error && error.code !== '23505') throw error;
          return { type: 'add', listId: list.id, coin: newCoin };
        }),
        ...toRemove.map(async (list) => {
          const { error } = await supabase
            .from('watchlist_coins')
            .delete()
            .eq('watchlist_id', list.id)
            .eq('symbol', starTargetCoin.symbol);
          if (error) throw error;
          return { type: 'remove', listId: list.id };
        }),
      ];

      await Promise.all(operations);

      const addByListId = new Map();
      const removeListIds = new Set(toRemove.map((list) => list.id));
      for (const list of toAdd) {
        addByListId.set(list.id, {
          symbol: starTargetCoin.symbol,
          name: starTargetCoin.name || starTargetCoin.symbol,
          instrument: starTargetCoin.instrument,
          provider: starTargetCoin.provider,
          exchange: starTargetCoin.exchange,
          market_cap_rank: starTargetCoin.market_cap_rank ?? null,
          position: list.coins.reduce((max, item) => Math.max(max, item.position ?? 0), 0) + 1,
        });
      }

      setWatchlists((current) => current.map((list) => {
        if (addByListId.has(list.id)) {
          return { ...list, coins: [...list.coins, addByListId.get(list.id)] };
        }
        if (removeListIds.has(list.id)) {
          return {
            ...list,
            coins: list.coins.filter((item) => !(
              getKijunSignalKey(item) === getKijunSignalKey(starTargetCoin)
              || (item.provider === starTargetCoin.provider && item.symbol === starTargetCoin.symbol)
            )),
          };
        }
        return list;
      }));

      setModal('');
      setStarTargetCoin(null);
      showToast(`Updated watchlists for ${starTargetCoin.symbol}.`);
    } catch (error) {
      console.error('Unable to update watchlists:', error);
      setStarError('Unable to update watchlists. Please try again.');
    } finally {
      setIsSavingStar(false);
    }
  };

  const handleAddCoin = async (event) => {
    event.preventDefault();
    if (!supabase || !isOwner || !activeWatchlist || !selectedMarket) return;
    setIsSavingCoin(true);
    setCoinError('');

    const newCoin = {
      symbol: selectedMarket.symbol,
      name: marketName.trim() || selectedMarket.symbol,
      instrument: selectedMarket.instrument,
      provider: selectedMarket.provider,
      exchange: selectedMarket.exchange,
      market_cap_rank: null,
      position: coins.reduce((max, coin) => Math.max(max, coin.position ?? 0), 0) + 1,
    };
    const { error } = await supabase
      .from('watchlist_coins')
      .insert({ ...newCoin, watchlist_id: activeWatchlist.id });
    setIsSavingCoin(false);
    if (error) {
      console.error('Unable to add coin to the watchlist:', error);
      setCoinError(error.code === '23505'
        ? 'This coin is already in the watchlist.'
        : 'Unable to add coin. Check owner permissions and try again.');
      return;
    }

    setWatchlists((current) => current.map((list) => (
      list.id === activeWatchlist.id
        ? { ...list, coins: [...list.coins, newCoin] }
        : list
    )));
    setModal('');
    showToast(`${newCoin.symbol} was added to the watchlist.`);
  };

  const handleVoteCoin = useCallback(async (coin, action) => {
    if (!supabase || !isOwner || !coin?.provider || !coin?.instrument) return;
    const marketKey = getKijunSignalKey(coin);
    const previousVotes = coinVotesByKey;
    const current = previousVotes[marketKey] || {
      market_key: marketKey,
      symbol: coin.symbol,
      name: coin.name || coin.symbol,
      provider: coin.provider,
      instrument: coin.instrument,
      exchange: coin.exchange || coin.provider,
      likes: 0,
      dislikes: 0,
      today_likes: 0,
      today_dislikes: 0,
      last_vote_date: null,
      last_vote_type: null,
    };

    const next = applyDailyVoteToggle(current, action);
    if (!next) return;

    setCoinVotesByKey((prev) => {
      const nextMap = { ...prev };
      if (next.likes === 0 && next.dislikes === 0) {
        delete nextMap[marketKey];
      } else {
        nextMap[marketKey] = {
          ...current,
          likes: next.likes,
          dislikes: next.dislikes,
          today_likes: next.todayLikes,
          today_dislikes: next.todayDislikes,
          last_vote_date: next.lastVoteDate,
          last_vote_type: next.lastVoteType,
          updated_at: new Date().toISOString(),
        };
      }
      return nextMap;
    });

    setIsSavingVote(true);
    const { row, error } = await persistCoinVote(supabase, coin, next);
    setIsSavingVote(false);

    if (error) {
      console.error('Unable to save coin vote:', error);
      setCoinVotesByKey(previousVotes);
      showToast('Unable to save vote. Run the latest coin_votes Supabase migration first.');
      return;
    }

    if (row) {
      setCoinVotesByKey((prev) => ({ ...prev, [marketKey]: row }));
    }
  }, [coinVotesByKey, isOwner, showToast]);

  const handleRemoveCoin = async (coin) => {
    if (!supabase || !isOwner || !activeWatchlist) return;
    const { error } = await supabase
      .from('watchlist_coins')
      .delete()
      .eq('watchlist_id', activeWatchlist.id)
      .eq('symbol', coin.symbol);
    if (error) {
      console.error('Unable to remove coin from the watchlist:', error);
      showToast('Unable to remove coin. Please try again.');
      return;
    }
    setWatchlists((current) => current.map((list) => (
      list.id === activeWatchlist.id
        ? { ...list, coins: list.coins.filter((item) => item.symbol !== coin.symbol) }
        : list
    )));
    showToast(`${coin.symbol} was removed.`);
  };

  const shareWatchlist = async () => {
    if (!activeWatchlist) return;
    try {
      const shareUrl = new URL(window.location.href);
      shareUrl.hash = new URLSearchParams({ watchlist: activeWatchlist.id }).toString();
      window.history.replaceState(null, '', shareUrl.toString());
      await navigator.clipboard.writeText(shareUrl.toString());
      setCopied(true);
      showToast('Watchlist link copied to clipboard.');
      window.setTimeout(() => setCopied(false), 1800);
    } catch (error) {
      console.error('Unable to copy the watchlist link:', error);
      showToast('Unable to copy link. Please copy the URL from your address bar.');
    }
  };

  const openLogin = () => {
    setLoginError('');
    setLoginPassword('');
    setModal('login');
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <a
          className="brand"
          href="#"
          aria-label="Coinwatch home"
          onClick={(event) => {
            event.preventDefault();
            closeCoinDetail();
          }}
        >
          <span className="brand-mark"><span /></span>
          <span>coin<span className="brand-accent">watch</span></span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          <button
            className={`nav-link ${isMarketNavActive ? 'nav-link-active' : ''}`}
            type="button"
            aria-pressed={isMarketNavActive}
            onClick={() => {
              closeCoinDetail();
              setActiveNavTarget('market');
              setActiveTab('catalog');
              setSortBy('volume');
              setSortDirection('desc');
              setPage(0);
              setSearch('');
            }}
          >
            Markets
          </button>
          <button
            className={`nav-link ${activeTab === 'kijun-today' ? 'nav-link-active' : ''}`}
            type="button"
            aria-pressed={activeTab === 'kijun-today'}
            onClick={() => {
              closeCoinDetail();
              setActiveNavTarget('kijun-today');
              setActiveTab('kijun-today');
              setSortBy('volume');
              setSortDirection('desc');
              setPage(0);
              setSearch('');
            }}
          >
            KJ Today
          </button>
          <button
            className={`nav-link ${activeTab === 'conviction' ? 'nav-link-active' : ''}`}
            type="button"
            aria-pressed={activeTab === 'conviction'}
            onClick={() => {
              closeCoinDetail();
              setActiveNavTarget('conviction');
              setActiveTab('conviction');
              setSortBy('conviction');
              setSortDirection('desc');
              setPage(0);
              setSearch('');
            }}
          >
            Wishlist
          </button>
          {navWatchlists.map((list) => {
            const isActive = activeNavTarget === list.id
              || (!activeNavTarget && activeWatchlist?.id === list.id);
            return (
              <button
                className={`nav-link ${isActive ? 'nav-link-active' : ''}`}
                type="button"
                key={list.id}
                aria-pressed={isActive}
                onClick={() => {
                  closeCoinDetail();
                  if (list.market_type === 'binance-spot') setActiveMarketWatchlistId(list.id);
                  else setActiveMultiWatchlistId(list.id);
                  setActiveNavTarget(list.id);
                  setActiveTab(list.market_type === 'binance-spot' ? 'market' : 'watchlist');
                  setSortBy(list.market_type === 'binance-spot' ? 'market_cap_rank' : 'volume');
                  setSortDirection(list.market_type === 'binance-spot' ? 'asc' : 'desc');
                  setPage(0);
                  setSearch('');
                }}
              >
                {list.name}
              </button>
            );
          })}
          {!navWatchlists.length && !supabase && (
            <button
              className={`nav-link ${activeNavTarget !== 'market' && activeTab === 'watchlist' ? 'nav-link-active' : ''}`}
              type="button"
              aria-pressed={activeNavTarget !== 'market' && activeTab === 'watchlist'}
              onClick={() => {
                closeCoinDetail();
                setActiveNavTarget('');
                setActiveTab('watchlist');
                setPage(0);
                setSearch('');
              }}
            >
              Watchlist
            </button>
          )}
        </nav>
        <div className="topbar-right">
          <span className="market-status"><span className="status-dot" /> Markets live</span>
          <span className="topbar-divider" />
          <button
            className="icon-button theme-toggle"
            type="button"
            title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            onClick={() => setTheme((current) => current === 'light' ? 'dark' : 'light')}
          >
            {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
          </button>
          {isOwner ? (
            <div className="account-menu">
              <span className="account-label"><ShieldCheck size={15} /> Owner</span>
              <button className="text-button" type="button" onClick={handleLogout} title="Sign out">
                <LogOut size={15} /><span>Sign out</span>
              </button>
            </div>
          ) : (
            <button className="text-button login-trigger" type="button" onClick={openLogin} disabled={!supabase}>
              <LogIn size={16} /><span>Sign in</span>
            </button>
          )}
        </div>
      </header>

      <main className="main-content">
        {selectedCoin ? (
          <CoinDetailPage
            coin={selectedCoin}
            ticker={selectedCoinTicker}
            kijunSignal={selectedCoinKijunSignal}
            marketCap={selectedCoin ? getCoinMarketCap(selectedCoin.symbol, marketCaps) : null}
            theme={theme}
            onBack={closeCoinDetail}
            CoinAvatar={CoinAvatar}
            formatPrice={formatPrice}
            formatCompact={formatCompact}
            formatPercent={formatPercent}
            getMarketUrl={getMarketUrl}
            isOwner={isOwner}
            accessToken={session?.access_token || ''}
            coinVote={selectedCoin ? coinVotesByKey[getKijunSignalKey(selectedCoin)] || null : null}
            onVoteCoin={handleVoteCoin}
            isSavingVote={isSavingVote}
          />
        ) : <>
        <section className="hero" id="overview">
          <div className="hero-copy">
            <div className="eyebrow hero-eyebrow"><Sparkles size={14} /> MARKET OVERVIEW</div>
            <h1>Crypto markets,<br /><span>tracked your way.</span></h1>
            <p>{activeTab === 'watchlist'
              ? 'Track the markets you care about across multiple exchanges.'
              : activeTab === 'catalog'
                ? 'Explore all Binance Spot USDT pairs and exclusive Hyperliquid Perpetual contracts.'
                : activeTab === 'kijun-today'
                  ? 'Coins with a Kijun YES signal in the latest snapshot.'
                  : activeTab === 'above-kj'
                    ? 'Coins whose latest closed 1D candle closed above Kijun 26.'
                    : activeTab === 'conviction'
                      ? 'Owner wishlist coins (+1 or higher), filtered by Above KJ by default.'
                      : 'Track your personal Binance Spot watchlist.'}</p>
            <div className="hero-meta">
              <span><span className="status-dot" /> {activeTab === 'watchlist'
                ? 'Multi-exchange'
                : isGlobalKijunView
                  ? 'Binance Spot + Hyperliquid'
                  : 'Binance Spot'}</span>
              <span className="meta-separator">/</span>
              <span>{activeTab === 'watchlist'
                ? 'Priced in each market’s quote currency'
                : isGlobalKijunView
                  ? 'Priced in USDT / USD'
                  : 'Priced in USDT'}</span>
              <span className="meta-separator">/</span>
              <span className="update-meta"><Clock3 size={13} /> Auto-updates every 30s</span>
            </div>
          </div>
          <div className="hero-actions">
            {activeWatchlist && (
              <button className="button button-secondary" type="button" onClick={shareWatchlist}>
                {copied ? <Check size={16} /> : <Copy size={16} />}
                <span>{copied ? 'Copied' : 'Share watchlist'}</span>
              </button>
            )}
            {isOwner && !isGlobalKijunView && (
              <button className="button button-primary" type="button" onClick={() => openWatchlistModal('create')}>
                <Plus size={17} /><span>Create watchlist</span>
              </button>
            )}
            {isOwner && activeWatchlist && (
              <button className="button button-secondary" type="button" onClick={openAddModal}>
                <Plus size={17} /><span>Add coin</span>
              </button>
            )}
          </div>
        </section>

        {!supabase && (
          <div className="notice notice-info">
            <CircleHelp size={17} />
            <span>Viewing public sample mode. Configure Supabase to save watchlists and enable owner management.</span>
          </div>
        )}
        {dataError && (
          <div className="notice notice-error">
            <CircleHelp size={17} /><span>{dataError}</span>
          </div>
        )}
        {isGlobalKijunView && catalogError && (
          <div className="notice notice-warning">
            <CircleHelp size={17} /><span>{catalogError}</span>
            <button type="button" className="notice-action" onClick={refreshMarketCatalog} disabled={isLoadingCatalog}>
              {isLoadingCatalog ? 'Loading...' : 'Retry'}
            </button>
          </div>
        )}
        {(activeTab === 'kijun-today' || activeTab === 'above-kj')
          && !isLoadingCatalog
          && !isLoadingMarketKijunSignals
          && (marketKijunSnapshotError || !marketKijunSnapshotAt) && (
            <div className="notice notice-warning">
              <CircleHelp size={17} />
              <span>{marketKijunSnapshotError
                ? 'Unable to read Kijun snapshot. Check Supabase migrations and run the scanner.'
                : 'No Kijun snapshot yet. This list will populate after the next daily scan.'}</span>
            </div>
          )}
        {isMarketView && priceError && (
          <div className="notice notice-warning">
            <CircleHelp size={17} /><span>{priceError}</span>
            <button type="button" className="notice-action" onClick={refreshPrices}>Retry</button>
          </div>
        )}
        {activeTab === 'watchlist' && customPriceError && (
          <div className="notice notice-warning">
            <CircleHelp size={17} />
            <span>Some exchanges did not return price data. Those markets will be retried automatically.</span>
            <button type="button" className="notice-action" onClick={refreshCustomPrices}>Retry</button>
          </div>
        )}

        <section className="stats-grid" aria-label="Watchlist overview">
          <article className="stat-card stat-card-primary">
            <div className="stat-top"><span className="stat-label">TRACKED ASSETS</span><span className="stat-icon"><Eye size={16} /></span></div>
            <div className="stat-value">{activeCoinCount.toString().padStart(2, '0')}<span className="stat-unit"> coins</span></div>
            <div className="stat-foot"><span className="stat-foot-dot" /> {activeTab === 'watchlist'
              ? 'Multi-exchange list'
              : activeTab === 'catalog' ? 'Market catalog' : activeTab === 'kijun-today'
                ? 'KJ Today signals'
                : activeTab === 'above-kj'
                  ? 'Close above Kijun'
                  : 'Personal list'}</div>
          </article>
          <article className="stat-card">
            <div className="stat-top"><span className="stat-label">GAINERS</span><span className="stat-icon stat-icon-green"><ArrowUpRight size={17} /></span></div>
            <div className="stat-value stat-value-green">{activeGainers.toString().padStart(2, '0')}<span className="stat-unit"> assets</span></div>
            <div className="stat-foot"><span className="stat-foot-dot dot-green" /> 24h change</div>
          </article>
          <article className="stat-card">
            <div className="stat-top"><span className="stat-label">LOSERS</span><span className="stat-icon stat-icon-red"><ArrowDownRight size={17} /></span></div>
            <div className="stat-value stat-value-red">{activeLosers.toString().padStart(2, '0')}<span className="stat-unit"> assets</span></div>
            <div className="stat-foot"><span className="stat-foot-dot dot-red" /> 24h change</div>
          </article>
          <article className="stat-card stat-card-update">
            <div className="stat-top"><span className="stat-label">LAST UPDATED</span><span className="stat-icon"><RefreshCw size={15} /></span></div>
            <div className="stat-value stat-time">{activeLastUpdated ? activeLastUpdated.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'Loading'}</div>
            <div className="stat-foot">
              <span className={`stat-foot-dot ${isActiveRefreshing ? 'dot-loading' : ''}`} />
              {isActiveRefreshing
                ? 'Syncing data'
                : `Live prices from ${activeTab === 'watchlist'
                  ? 'exchanges'
                  : isGlobalKijunView
                    ? 'Binance and Hyperliquid'
                    : 'Binance'}`}
            </div>
          </article>
        </section>

        <section className="signal-stats-grid" aria-label="Kijun signal filters">
          <button
            type="button"
            className={`stat-card stat-card-button ${activeTab === 'kijun-today' ? 'stat-card-active' : ''}`}
            onClick={() => {
              setActiveNavTarget('kijun-today');
              setActiveTab('kijun-today');
              setSearch('');
              setPage(0);
            }}
            aria-pressed={activeTab === 'kijun-today'}
          >
            <div className="stat-top"><span className="stat-label">KJ Today</span><span className="stat-icon stat-icon-green"><Check size={16} /></span></div>
            <div className={`stat-value ${kijunSignalCount ? 'stat-value-green' : ''}`}>
              {isLoadingKijunSignals ? '…' : kijunSignalCount.toString().padStart(2, '0')}
              <span className="stat-unit"> signals</span>
            </div>
            <div className="stat-foot" aria-live="polite">
              <span className={`stat-foot-dot ${isLoadingKijunSignals ? 'dot-loading' : kijunUnavailableCount ? 'dot-red' : 'dot-green'}`} />
              {isLoadingKijunSignals
                ? 'Loading snapshot'
                : activeKijunSnapshotError
                  ? 'Unable to load snapshot'
                  : !activeKijunSnapshotAt
                    ? 'No snapshot yet'
                    : kijunUnavailableCount
                      ? `${kijunUnavailableCount} coins missing data · Snapshot ${snapshotDateLabel}`
                      : `Snapshot ${snapshotDateLabel} · Click to view list`}
            </div>
          </button>

          <button
            type="button"
            className={`stat-card stat-card-button ${activeTab === 'above-kj' ? 'stat-card-active' : ''}`}
            onClick={() => {
              setActiveNavTarget('above-kj');
              setActiveTab('above-kj');
              setSearch('');
              setPage(0);
            }}
            aria-pressed={activeTab === 'above-kj'}
          >
            <div className="stat-top"><span className="stat-label">Above KJ</span><span className="stat-icon stat-icon-green"><ArrowUpRight size={16} /></span></div>
            <div className={`stat-value ${aboveKijunSignalCount ? 'stat-value-green' : ''}`}>
              {isLoadingKijunSignals ? '…' : aboveKijunSignalCount.toString().padStart(2, '0')}
              <span className="stat-unit"> coins</span>
            </div>
            <div className="stat-foot" aria-live="polite">
              <span className={`stat-foot-dot ${isLoadingKijunSignals ? 'dot-loading' : kijunUnavailableCount ? 'dot-red' : 'dot-green'}`} />
              {isLoadingKijunSignals
                ? 'Loading snapshot'
                : activeKijunSnapshotError
                  ? 'Unable to load snapshot'
                  : !activeKijunSnapshotAt
                    ? 'No snapshot yet'
                    : `Close 1D > Kijun 26 · Snapshot ${snapshotDateLabel}`}
            </div>
          </button>
        </section>

        {activeTab !== 'watchlist' ? <section className="watchlist-panel" id="market-list">
          <div className="panel-heading">
            <div>
              <div className="panel-title-row">
                <h2>{activeTab === 'catalog'
                  ? 'Market catalog'
                  : activeTab === 'kijun-today'
                    ? 'KJ Today'
                    : activeTab === 'above-kj'
                      ? 'Above KJ'
                      : activeTab === 'conviction'
                        ? 'Wishlist'
                        : activeWatchlist?.name || 'Watchlist'}</h2>
                <span className="count-badge">{coins.length}</span>
              </div>
              <p>{activeTab === 'catalog'
                ? 'Binance Spot USDT pairs first, followed by unique Hyperliquid Perpetual contracts.'
                : activeTab === 'kijun-today'
                  ? 'Auto-updates with coins showing a YES signal in the latest Kijun snapshot.'
                  : activeTab === 'above-kj'
                    ? 'Auto-updates with coins whose latest closed 1D candle is above Kijun 26.'
                    : activeTab === 'conviction'
                      ? (wishlistAboveKjOnly
                        ? 'Showing +1 coins currently Above KJ (1D close > Kijun 26).'
                        : 'Showing all +1 coins, ranked by likes − dislikes.')
                      : 'Your Binance Spot coin list.'}</p>
            </div>
            <div className="panel-tools">
              {activeTab === 'market'
                && supabase
                && activeWatchlist
                && !isDefaultWatchlist(activeWatchlist) && (
                <select
                  className="watchlist-select"
                  aria-label="Select watchlist"
                  value={activeWatchlist?.id || ''}
                  onChange={(event) => {
                    setActiveMarketWatchlistId(event.target.value);
                    setActiveNavTarget(event.target.value);
                    setPage(0);
                    setSearch('');
                  }}
                  disabled={!activeWatchlist}
                >
                  {navigableMarketWatchlists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
                </select>
              )}
              {isOwner && activeWatchlist && (
                <>
                  <button className="icon-button" type="button" title="Rename watchlist" aria-label="Rename watchlist" onClick={() => openWatchlistModal('rename')}>
                    <Pencil size={15} />
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    title="Delete watchlist"
                    aria-label="Delete watchlist"
                    onClick={handleDeleteWatchlist}
                    disabled={(activeWatchlist.market_type === 'binance-spot' ? marketWatchlists : multiExchangeWatchlists).length <= 1}
                  >
                    <Trash2 size={15} />
                  </button>
                </>
              )}
              {activeTab === 'conviction' && (
                <button
                  type="button"
                  className={`wishlist-filter-toggle ${wishlistAboveKjOnly ? 'is-active' : ''}`}
                  aria-pressed={wishlistAboveKjOnly}
                  title="Only show wishlist coins whose 1D close is above Kijun 26"
                  onClick={() => {
                    setWishlistAboveKjOnly((current) => !current);
                    setPage(0);
                  }}
                >
                  <ArrowUpRight size={14} />
                  <span>Above KJ only</span>
                </button>
              )}
              <label className="search-box">
                <Search size={16} />
                <input
                  type="search"
                  placeholder="Search coins..."
                  aria-label="Search coins"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(0);
                  }}
                />
                {search && <button type="button" aria-label="Clear search" onClick={() => {
                  setSearch('');
                  setPage(0);
                }}><X size={14} /></button>}
              </label>
              <button
                className={`icon-button refresh-button ${isRefreshing ? 'is-spinning' : ''}`}
                type="button"
                title="Refresh prices"
                aria-label="Refresh prices"
                onClick={refreshPrices}
                disabled={isRefreshing || !coins.length}
              >
                <RefreshCw size={16} />
              </button>
              <button
                className="icon-button filter-button"
                type="button"
                title={isUniverseView ? 'Sort by 24h volume' : 'Sort by market cap'}
                onClick={() => changeSort(isUniverseView ? 'volume' : 'market_cap_rank')}
              >
                <SlidersHorizontal size={16} />
              </button>
            </div>
          </div>

          <div className="table-scroll">
            <table className="watchlist-table">
              <thead>
                <tr>
                  <th className="star-col"><span className="sr-only">Watchlist</span></th>
                  <th className="rank-col">{isUniverseView
                    ? '#'
                    : <button type="button" className="sort-heading" onClick={() => changeSort('market_cap_rank')}># <ChevronDown size={12} /></button>}</th>
                  <th>ASSET</th>
                  <th><button type="button" className="sort-heading" onClick={() => changeSort('price')}>PRICE <ChevronDown size={12} /></button></th>
                  <th><button type="button" className="sort-heading" onClick={() => changeSort('change')}>24H <ChevronDown size={12} /></button></th>
                  <th title={KIJUN_SIGNAL_DESCRIPTION}>KJ Today</th>
                  <th title={ABOVE_KIJUN_DESCRIPTION}>Above KJ</th>
                  <th><button type="button" className="sort-heading" onClick={() => changeSort('volume')}>24H VOLUME <ChevronDown size={12} /></button></th>
                  <th title="Volume change between the latest closed 1D candle and the previous 1D candle"><button type="button" className="sort-heading" onClick={() => changeSort('volumeChange24h')}>Volume (24h%) <ChevronDown size={12} /></button></th>
                  <th><button type="button" className="sort-heading" onClick={() => changeSort('marketCap')}>MARKET CAP <ChevronDown size={12} /></button></th>
                  {activeTab === 'conviction' && (
                    <th><button type="button" className="sort-heading" onClick={() => changeSort('conviction')}>SCORE <ChevronDown size={12} /></button></th>
                  )}
                  {showMarketRowActions && <th className="action-heading"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {paginatedCoins.map((coin, coinIndex) => {
                  const ticker = prices[coin.instrument];
                  const isPositive = (ticker?.change ?? 0) >= 0;
                  return (
                    <tr
                      key={`${coin.provider}:${coin.instrument}`}
                      className="clickable-row"
                      onClick={(event) => {
                        if (event.target.closest('a, button')) return;
                        openCoinDetail(coin);
                      }}
                    >
                      <td className="star-cell">
                        <button
                          type="button"
                          className={`star-button ${starredCoinKeys.has(getKijunSignalKey(coin)) ? 'is-starred' : ''}`}
                          title={starredCoinKeys.has(getKijunSignalKey(coin)) ? 'Manage watchlists' : 'Add to watchlists'}
                          aria-label={`Manage watchlists for ${coin.symbol}`}
                          onClick={() => openStarModal(coin)}
                        >
                          <Star size={15} fill={starredCoinKeys.has(getKijunSignalKey(coin)) ? 'currentColor' : 'none'} />
                        </button>
                      </td>
                      <td className="rank-cell">{isUniverseView
                        ? page * TABLE_PAGE_SIZE + coinIndex + 1
                        : coin.market_cap_rank ? `#${coin.market_cap_rank}` : '—'}</td>
                      <td>
                        <a
                          className="asset-cell asset-cell-link"
                          href={getCoinDetailHref(coin)}
                          onClick={(event) => {
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
                              return;
                            }
                            event.preventDefault();
                            openCoinDetail(coin);
                          }}
                        >
                          <CoinAvatar symbol={coin.symbol} provider={coin.provider} />
                          <span className="asset-name">{coin.name}<small>{coin.symbol}</small></span>
                        </a>
                      </td>
                      <td className="price-cell">{ticker ? formatPrice(ticker.price) : <span className="muted-value">—</span>}</td>
                      <td>
                        <span className={`change-pill ${ticker ? (isPositive ? 'change-positive' : 'change-negative') : 'change-neutral'}`}>
                          {ticker ? formatPercent(ticker.change) : '—'}
                        </span>
                      </td>
                      <td className="kijun-cell">
                        {isStablecoinMarket(coin)
                          ? <span className="kijun-signal kijun-signal-neutral" title="Stablecoin excluded from Kijun signals">—</span>
                          : <KijunSignal signal={activeKijunSignals[getKijunSignalKey(coin)]} />}
                      </td>
                      <td className="kijun-cell">
                        {isStablecoinMarket(coin)
                          ? <span className="kijun-signal kijun-signal-neutral" title="Stablecoin excluded from Kijun signals">—</span>
                          : <AboveKijunSignal signal={activeKijunSignals[getKijunSignalKey(coin)]} />}
                      </td>
                      <td className="volume-cell">{ticker ? formatCompact(ticker.volume) : <span className="muted-value">—</span>}</td>
                      <td>
                        {(() => {
                          const volChange = activeKijunSignals[getKijunSignalKey(coin)]?.volumeChange24h;
                          if (!Number.isFinite(volChange)) return <span className="change-pill change-neutral">—</span>;
                          return (
                            <span className={`change-pill ${volChange >= 0 ? 'change-positive' : 'change-negative'}`}>
                              {formatPercent(volChange)}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="volume-cell">
                        {(() => {
                          const mcap = getCoinMarketCap(coin.symbol, marketCaps);
                          return mcap !== null ? formatCompact(mcap) : <span className="muted-value">—</span>;
                        })()}
                      </td>
                      {activeTab === 'conviction' && (
                        <td className="conviction-cell">
                          {(() => {
                            const vote = coinVotesByKey[getKijunSignalKey(coin)] || { likes: 0, dislikes: 0 };
                            const score = getCoinVoteScore(vote);
                            return (
                              <div className="conviction-pill">
                                <span className="conviction-like"><ThumbsUp size={12} /> {vote.likes}</span>
                                <span className="conviction-sep">·</span>
                                <span className="conviction-dislike"><ThumbsDown size={12} /> {vote.dislikes}</span>
                                <span className={`conviction-score ${score > 0 ? 'is-positive' : score < 0 ? 'is-negative' : 'is-neutral'}`}>
                                  {score > 0 ? `+${score}` : score}
                                </span>
                              </div>
                            );
                          })()}
                        </td>
                      )}
                      {showMarketRowActions && (
                        <td className="action-cell">
                          <button className="row-action" type="button" title={`Remove ${coin.symbol}`} aria-label={`Remove ${coin.symbol}`} onClick={() => handleRemoveCoin(coin)}>
                            <Trash2 size={15} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {!visibleCoins.length && (
                  <tr><td className="empty-cell" colSpan={showMarketRowActions || activeTab === 'conviction' ? 11 : 10}>
                    {activeTab === 'catalog' && isLoadingCatalog
                      ? <><LoaderCircle className="is-spinning" size={16} /> Loading market catalog...</>
                      : (activeTab === 'kijun-today' || activeTab === 'above-kj') && (isLoadingCatalog || isLoadingMarketKijunSignals)
                        ? <><LoaderCircle className="is-spinning" size={16} /> Loading Kijun signals...</>
                        : activeTab === 'kijun-today'
                          ? <><Search size={18} /> No coins with a YES signal today.</>
                          : activeTab === 'above-kj'
                            ? <><Search size={18} /> No coins closed above Kijun.</>
                            : activeTab === 'conviction'
                              ? (wishlistAboveKjOnly && (isLoadingCatalog || isLoadingMarketKijunSignals)
                                ? <><LoaderCircle className="is-spinning" size={16} /> Loading Kijun signals...</>
                                : wishlistAboveKjOnly && wishlistBaseCoins.length > 0
                                  ? <><ArrowUpRight size={18} /> No wishlist coins are currently Above KJ. Turn off “Above KJ only” to view all {wishlistBaseCoins.length} coins.</>
                                  : <><ThumbsUp size={18} /> No coins in Wishlist yet. Open any coin detail page as Owner to like a coin.</>)
                      : <><Search size={18} /> No matching coins found.</>}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="table-footer">
            <span>Showing <strong>{pageStart}–{pageEnd}</strong> of {visibleCoins.length} results · {coins.length} assets</span>
            <div className="pagination-controls" aria-label="Catalog pagination">
              <button type="button" onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={page === 0}>
                Prev
              </button>
              <span>{page + 1} / {pageCount}</span>
              <button type="button" onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))} disabled={page >= pageCount - 1}>
                Next
              </button>
            </div>
            <span className="footer-source"><span className="status-dot" /> {(activeTab === 'kijun-today' || activeTab === 'above-kj') ? 'Signal source' : 'Price source'} <strong>{isGlobalKijunView ? 'Binance + Hyperliquid' : 'Binance Spot API'}</strong></span>
          </div>
        </section> : <section className="watchlist-panel" id="watchlist">
          <div className="panel-heading">
            <div>
              <div className="panel-title-row"><h2>{activeWatchlist?.name || 'Watchlist'}</h2><span className="count-badge">{coins.length}</span></div>
              <p>Prices and 24h changes from each market’s exchange.</p>
            </div>
            <div className="panel-tools">
              {supabase && (
                <select
                  className="watchlist-select"
                  aria-label="Select watchlist"
                  value={activeWatchlist?.id || ''}
                  onChange={(event) => {
                    setActiveMultiWatchlistId(event.target.value);
                    setActiveNavTarget(event.target.value);
                    setPage(0);
                    setSearch('');
                  }}
                  disabled={!activeWatchlist}
                >
                  {multiExchangeWatchlists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
                </select>
              )}
              {isOwner && activeWatchlist && (
                <>
                  <button className="icon-button" type="button" title="Rename watchlist" aria-label="Rename watchlist" onClick={() => openWatchlistModal('rename')}>
                    <Pencil size={15} />
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    title="Delete watchlist"
                    aria-label="Delete watchlist"
                    onClick={handleDeleteWatchlist}
                    disabled={multiExchangeWatchlists.length <= 1}
                  >
                    <Trash2 size={15} />
                  </button>
                </>
              )}
              <label className="search-box">
                <Search size={16} />
                <input
                  type="search"
                  placeholder="Search coin or exchange..."
                  aria-label="Search coin or exchange"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(0);
                  }}
                />
                {search && <button type="button" aria-label="Clear search" onClick={() => {
                  setSearch('');
                  setPage(0);
                }}><X size={14} /></button>}
              </label>
              <button
                className={`icon-button refresh-button ${isRefreshingCustom ? 'is-spinning' : ''}`}
                type="button"
                title="Refresh prices"
                aria-label="Refresh prices"
                onClick={refreshCustomPrices}
                disabled={isRefreshingCustom}
              >
                <RefreshCw size={16} />
              </button>
            </div>
          </div>
          <div className="table-scroll">
            <table className="watchlist-table custom-watchlist-table">
              <thead>
                <tr>
                  <th className="star-col"><span className="sr-only">Watchlist</span></th>
                  <th>ASSET</th>
                  <th>LAST PRICE</th>
                  <th>24H</th>
                  <th title={KIJUN_SIGNAL_DESCRIPTION}>KJ Today</th>
                  <th title={ABOVE_KIJUN_DESCRIPTION}>Above KJ</th>
                  <th><button type="button" className="sort-heading" onClick={() => changeSort('volume')}>24H VOLUME <ChevronDown size={12} /></button></th>
                  <th title="Volume change between the latest closed 1D candle and the previous 1D candle"><button type="button" className="sort-heading" onClick={() => changeSort('volumeChange24h')}>Volume (24h%) <ChevronDown size={12} /></button></th>
                  <th><button type="button" className="sort-heading" onClick={() => changeSort('marketCap')}>MARKET CAP <ChevronDown size={12} /></button></th>
                  {isOwner && <th className="action-heading"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {paginatedCustomMarkets.map((market) => {
                  const ticker = customPrices[market.instrument];
                  const isPositive = (ticker?.change ?? 0) >= 0;
                  return (
                    <tr
                      key={market.instrument}
                      className="clickable-row"
                      onClick={(event) => {
                        if (event.target.closest('a, button')) return;
                        openCoinDetail(market);
                      }}
                    >
                      <td className="star-cell">
                        <button
                          type="button"
                          className={`star-button ${starredCoinKeys.has(getKijunSignalKey(market)) ? 'is-starred' : ''}`}
                          title={starredCoinKeys.has(getKijunSignalKey(market)) ? 'Manage watchlists' : 'Add to watchlists'}
                          aria-label={`Manage watchlists for ${market.symbol}`}
                          onClick={() => openStarModal(market)}
                        >
                          <Star size={15} fill={starredCoinKeys.has(getKijunSignalKey(market)) ? 'currentColor' : 'none'} />
                        </button>
                      </td>
                      <td>
                        <a
                          className="asset-cell asset-cell-link"
                          href={getCoinDetailHref(market)}
                          onClick={(event) => {
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
                              return;
                            }
                            event.preventDefault();
                            openCoinDetail(market);
                          }}
                        >
                          <CoinAvatar symbol={market.symbol} provider={market.provider} />
                          <span className="asset-name">{market.name}<small>{market.instrument}</small></span>
                        </a>
                      </td>
                      <td className="price-cell">{ticker ? formatPrice(ticker.price) : <span className="muted-value">—</span>}</td>
                      <td>
                        <span className={`change-pill ${ticker ? (isPositive ? 'change-positive' : 'change-negative') : 'change-neutral'}`}>
                          {ticker ? formatPercent(ticker.change) : '—'}
                        </span>
                      </td>
                      <td className="kijun-cell">
                        {isStablecoinMarket(market)
                          ? <span className="kijun-signal kijun-signal-neutral" title="Stablecoin excluded from Kijun signals">—</span>
                          : <KijunSignal signal={activeKijunSignals[getKijunSignalKey(market)]} />}
                      </td>
                      <td className="kijun-cell">
                        {isStablecoinMarket(market)
                          ? <span className="kijun-signal kijun-signal-neutral" title="Stablecoin excluded from Kijun signals">—</span>
                          : <AboveKijunSignal signal={activeKijunSignals[getKijunSignalKey(market)]} />}
                      </td>
                      <td className="volume-cell">{ticker ? formatCompact(ticker.volume) : <span className="muted-value">—</span>}</td>
                      <td>
                        {(() => {
                          const volChange = activeKijunSignals[getKijunSignalKey(market)]?.volumeChange24h;
                          if (!Number.isFinite(volChange)) return <span className="change-pill change-neutral">—</span>;
                          return (
                            <span className={`change-pill ${volChange >= 0 ? 'change-positive' : 'change-negative'}`}>
                              {formatPercent(volChange)}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="volume-cell">
                        {(() => {
                          const mcap = getCoinMarketCap(market.symbol, marketCaps);
                          return mcap !== null ? formatCompact(mcap) : <span className="muted-value">—</span>;
                        })()}
                      </td>
                      {isOwner && (
                        <td className="action-cell">
                          <button className="row-action" type="button" title={`Remove ${market.symbol}`} aria-label={`Remove ${market.symbol}`} onClick={() => handleRemoveCoin(market)}>
                            <Trash2 size={15} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {!visibleCustomMarkets.length && (
                  <tr><td className="empty-cell" colSpan={isOwner ? 10 : 9}><Search size={18} /> No matching coins found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="table-footer">
            <span>Showing <strong>{customPageStart}–{customPageEnd}</strong> of {visibleCustomMarkets.length} results · {coins.length} assets</span>
            <div className="pagination-controls" aria-label="Watchlist pagination">
              <button type="button" onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={page === 0}>
                Prev
              </button>
              <span>{page + 1} / {customPageCount}</span>
              <button type="button" onClick={() => setPage((current) => Math.min(customPageCount - 1, current + 1))} disabled={page >= customPageCount - 1}>
                Next
              </button>
            </div>
            <span className="footer-source"><span className="status-dot" /> Price source <strong>Exchange APIs</strong></span>
          </div>
        </section>}
        </>}

        <footer className="page-footer">
          <span><span className="brand-mini">cw</span> Coinwatch <span className="footer-divider">·</span> Personal watchlist</span>
          <span>Prices may be delayed. This is not financial advice.</span>
        </footer>
      </main>

      {modal === 'login' && (
        <Modal title="Owner sign in" eyebrow="OWNER ACCESS ONLY" onClose={() => setModal('')}>
          <form className="modal-form" onSubmit={handleLogin}>
            <p className="modal-description">Sign in with the owner email and password created in Supabase. Viewers do not need to sign in.</p>
            <label className="field-label" htmlFor="login-email">Email</label>
            <input id="login-email" className="form-input" type="email" autoComplete="email" required value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} placeholder="you@example.com" />
            <label className="field-label" htmlFor="login-password">Password</label>
            <input id="login-password" className="form-input" type="password" autoComplete="current-password" required value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} placeholder="••••••••" />
            {loginError && <p className="form-error">{loginError}</p>}
            <button className="button button-primary modal-submit" type="submit" disabled={isLoggingIn}>
              {isLoggingIn ? <LoaderCircle className="is-spinning" size={16} /> : <LogIn size={16} />}
              {isLoggingIn ? 'Signing in...' : 'Sign in'}
            </button>
            <div className="security-note"><ShieldCheck size={15} /> Edit permissions are enforced at the database level.</div>
          </form>
        </Modal>
      )}

      {(modal === 'create-watchlist' || modal === 'rename-watchlist') && (
        <Modal
          title={modal === 'create-watchlist' ? 'Create new watchlist' : 'Rename watchlist'}
          eyebrow={activeTab === 'market' ? 'BINANCE SPOT · USDT' : 'MULTI-EXCHANGE'}
          onClose={() => setModal('')}
        >
          <form
            className="modal-form"
            onSubmit={modal === 'create-watchlist' ? handleCreateWatchlist : handleRenameWatchlist}
          >
            <p className="modal-description">
              {activeTab === 'market'
                ? 'This list contains Binance Spot coins.'
                : 'This list can include markets from Binance, OKX, Coinbase, and Hyperliquid.'}
              {' '}Only the owner account can manage watchlists.
            </p>
            <label className="field-label" htmlFor="watchlist-name">Watchlist name</label>
            <input
              id="watchlist-name"
              className="form-input"
              type="text"
              maxLength={60}
              required
              autoFocus
              value={watchlistName}
              onChange={(event) => {
                setWatchlistName(event.target.value);
                setWatchlistError('');
              }}
              placeholder="e.g., Coins to watch"
            />
            {watchlistError && <p className="form-error">{watchlistError}</p>}
            <button className="button button-primary modal-submit" type="submit" disabled={isSavingWatchlist || !watchlistName.trim()}>
              {isSavingWatchlist ? <LoaderCircle className="is-spinning" size={16} /> : <Check size={16} />}
              {isSavingWatchlist
                ? 'Saving...'
                : modal === 'create-watchlist' ? 'Create watchlist' : 'Save name'}
            </button>
          </form>
        </Modal>
      )}

      {modal === 'add' && (
        <Modal
          title="Add asset"
          eyebrow={activeWatchlist?.market_type === 'multi-exchange' ? 'MULTI-EXCHANGE' : 'BINANCE SPOT · USDT'}
          onClose={() => setModal('')}
          className="add-modal"
        >
          <form className="modal-form" onSubmit={handleAddCoin}>
            <p className="modal-description">
              {activeWatchlist?.market_type === 'multi-exchange'
                ? 'Choose an available market from the supported exchanges.'
                : 'Choose a coin trading on Binance Spot.'}
              {' '}Only the owner account can add coins.
            </p>
            <label className="field-label" htmlFor="coin-search">Search coin or trading pair</label>
            <div className="market-search-wrap">
              <Search size={16} />
              <input
                id="coin-search"
                className="market-search-input"
                type="search"
                autoComplete="off"
                placeholder="e.g., BTC or BTCUSDT"
                value={marketSearch}
                onChange={(event) => {
                  setMarketSearch(event.target.value);
                  setSelectedMarket(null);
                  setCoinError('');
                }}
              />
              {isLoadingMarkets && <LoaderCircle className="is-spinning" size={16} />}
            </div>
            {selectedMarket ? (
              <div className="selected-market">
                <CoinAvatar symbol={selectedMarket.symbol} provider={selectedMarket.provider} />
                <span><strong>{selectedMarket.instrument}</strong><small>{selectedMarket.exchange}</small></span>
                <Check size={17} />
              </div>
            ) : (
              <div className="market-results">
                {filteredMarkets.map((market) => (
                  <button className="market-result" type="button" key={market.instrument} onClick={() => {
                    setSelectedMarket(market);
                    setMarketSearch(market.instrument);
                    setMarketName('');
                    setCoinError('');
                  }}>
                    <CoinAvatar symbol={market.symbol} provider={market.provider} />
                    <span><strong>{market.symbol}</strong><small>{market.instrument} · {market.exchange}</small></span>
                    <Plus size={16} />
                  </button>
                ))}
                {!isLoadingMarkets && !filteredMarkets.length && (
                  <div className="market-empty">{markets.length ? 'No matching markets found.' : 'Unable to load the market list.'}</div>
                )}
              </div>
            )}
            {selectedMarket && (
              <>
                <label className="field-label" htmlFor="coin-name">Display name <span className="optional-label">optional</span></label>
                <input id="coin-name" className="form-input" type="text" maxLength={60} value={marketName} onChange={(event) => setMarketName(event.target.value)} placeholder={selectedMarket.symbol} />
              </>
            )}
            {coinError && <p className="form-error">{coinError}</p>}
            <button className="button button-primary modal-submit" type="submit" disabled={!selectedMarket || isSavingCoin}>
              {isSavingCoin ? <LoaderCircle className="is-spinning" size={16} /> : <Plus size={17} />}
              {isSavingCoin ? 'Adding...' : 'Add to watchlist'}
            </button>
          </form>
        </Modal>
      )}
      {modal === 'star-picker' && starTargetCoin && (
        <Modal
          title={`Save ${starTargetCoin.symbol}`}
          eyebrow={`${starTargetCoin.exchange} · ${starTargetCoin.instrument}`}
          onClose={() => setModal('')}
        >
          <form className="modal-form" onSubmit={handleSaveStarWatchlists}>
            <p className="modal-description">Select one or more watchlists to include this coin.</p>
            <div className="watchlist-picker-list">
              {navWatchlists.map((list) => {
                const compatible = isWatchlistCompatibleWithCoin(list, starTargetCoin);
                const checked = starSelectedIds.includes(list.id);
                return (
                  <label
                    key={list.id}
                    className={`watchlist-picker-item ${checked ? 'is-checked' : ''} ${!compatible ? 'is-disabled' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!compatible || isSavingStar}
                      onChange={() => toggleStarWatchlist(list.id)}
                    />
                    <span className="watchlist-picker-info">
                      <strong>{list.name}</strong>
                      <small>
                        {list.market_type === 'multi-exchange' ? 'Multi-exchange' : 'Binance Spot'}
                        {!compatible ? ' · Binance Spot only' : ` · ${list.coins.length} coins`}
                      </small>
                    </span>
                  </label>
                );
              })}
            </div>
            {starError && <p className="form-error">{starError}</p>}
            <button className="button button-primary modal-submit" type="submit" disabled={isSavingStar}>
              {isSavingStar ? <LoaderCircle className="is-spinning" size={16} /> : <Check size={16} />}
              {isSavingStar ? 'Saving...' : 'Save watchlists'}
            </button>
          </form>
        </Modal>
      )}
      {toast && <div className="toast-message"><Check size={16} /> {toast}</div>}
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
