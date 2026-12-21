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
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { seedCoins } from './data/seedCoins';
import { supabase } from './lib/supabase';
import './styles.css';

const BINANCE_API = 'https://api.binance.com/api/v3';
const REFRESH_INTERVAL = 30_000;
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

async function fetchJson(url, options) {
  const response = await fetch(url, options);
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

async function fetchCustomMarketPrice(market) {
  if (market.provider === 'binance-spot' || market.provider === 'binance-futures') {
    const endpoint = market.provider === 'binance-spot'
      ? `${BINANCE_API}/ticker/24hr?symbol=${market.instrument}`
      : `https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${market.instrument}`;
    const ticker = await fetchJson(endpoint);
    return normalizeTicker(
      ticker.lastPrice,
      ticker.priceChangePercent,
      ticker.highPrice,
      ticker.lowPrice,
      ticker.quoteVolume,
    );
  }

  if (market.provider === 'okx') {
    const result = await fetchJson(`https://www.okx.com/api/v5/market/ticker?instId=${market.instrument}`);
    const ticker = result.data?.[0];
    if (result.code !== '0' || !ticker) throw new Error('OKX không trả về ticker');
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

  if (market.provider === 'coinbase') {
    const product = encodeURIComponent(market.instrument);
    const [ticker, stats] = await Promise.all([
      fetchJson(`https://api.exchange.coinbase.com/products/${product}/ticker`),
      fetchJson(`https://api.exchange.coinbase.com/products/${product}/stats`),
    ]);
    const price = Number(ticker.price);
    const open = Number(stats.open);
    return normalizeTicker(
      price,
      ((price - open) / open) * 100,
      stats.high,
      stats.low,
      Number(stats.volume) * price,
    );
  }

  const [metadata, contexts] = await fetchJson('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
  });
  const index = metadata.universe.findIndex((asset) => asset.name === market.symbol);
  const context = contexts[index];
  if (!context) throw new Error('Hyperliquid không trả về ticker');
  const price = Number(context.markPx);
  const previousPrice = Number(context.prevDayPx);
  return normalizeTicker(
    price,
    ((price - previousPrice) / previousPrice) * 100,
    NaN,
    NaN,
    context.dayNtlVlm,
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
  return colors[symbol] || '#38c8a4';
}

function CoinAvatar({ symbol }) {
  return (
    <span className="coin-avatar" style={{ '--coin-color': getCoinColor(symbol) }}>
      {symbol.slice(0, 1)}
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
          <button className="icon-button modal-close" type="button" aria-label="Đóng" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

function App() {
  const [coins, setCoins] = useState(supabase ? [] : seedCoins);
  const [activeTab, setActiveTab] = useState('watchlist');
  const [theme, setTheme] = useState(() => (
    window.localStorage.getItem('coinwatch-theme') === 'dark' ? 'dark' : 'light'
  ));
  const [prices, setPrices] = useState({});
  const [customPrices, setCustomPrices] = useState({});
  const [customLastUpdated, setCustomLastUpdated] = useState(null);
  const [customPriceError, setCustomPriceError] = useState(false);
  const [isRefreshingCustom, setIsRefreshingCustom] = useState(false);
  const [session, setSession] = useState(null);
  const [isOwner, setIsOwner] = useState(false);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('market_cap_rank');
  const [sortDirection, setSortDirection] = useState('asc');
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
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState('');
  const exchangeInfoRef = useRef(null);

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

  const loadWatchlist = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from('watchlist')
      .select('symbol, name, binance_symbol, market_cap_rank, position')
      .order('position', { ascending: true });

    if (error) {
      setDataError('Không tải được watchlist từ Supabase. Kiểm tra cấu hình và chạy migration theo README.');
      return;
    }

    setDataError('');
    setCoins(data || []);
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
        setLoginError('Không thể kiểm tra phiên đăng nhập.');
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
    const watchlistInterval = window.setInterval(loadWatchlist, REFRESH_INTERVAL);
    return () => {
      active = false;
      window.clearInterval(watchlistInterval);
      authListener.subscription.unsubscribe();
    };
  }, [loadWatchlist]);

  const refreshPrices = useCallback(async () => {
    if (!coins.length) return;
    setIsRefreshing(true);
    try {
      const symbols = coins.map((coin) => coin.binance_symbol);
      const query = new URLSearchParams({ symbols: JSON.stringify(symbols) });
      const response = await fetch(`${BINANCE_API}/ticker/24hr?${query}`);
      if (!response.ok) throw new Error(`Binance trả về HTTP ${response.status}`);
      const tickers = await response.json();
      const nextPrices = Object.fromEntries(tickers.map((ticker) => [ticker.symbol, {
        price: Number(ticker.lastPrice),
        change: Number(ticker.priceChangePercent),
        high: Number(ticker.highPrice),
        low: Number(ticker.lowPrice),
        volume: Number(ticker.quoteVolume),
      }]));
      setPrices(nextPrices);
      setLastUpdated(new Date());
      setPriceError('');
    } catch (error) {
      console.error('Unable to refresh Binance ticker data:', error);
      setPriceError('Chưa thể cập nhật giá từ Binance. Dữ liệu sẽ được thử lại tự động.');
    } finally {
      setIsRefreshing(false);
    }
  }, [coins]);

  const refreshCustomPrices = useCallback(async () => {
    setIsRefreshingCustom(true);
    const results = await Promise.all(CUSTOM_MARKETS.map(async (market) => {
      try {
        return [market.instrument, await fetchCustomMarketPrice(market)];
      } catch (error) {
        console.error(`Unable to refresh ${market.exchange} ticker for ${market.instrument}:`, error);
        return [market.instrument, null];
      }
    }));
    const nextPrices = Object.fromEntries(results.filter(([, ticker]) => ticker));
    setCustomPrices((current) => ({ ...current, ...nextPrices }));
    setCustomPriceError(results.some(([, ticker]) => !ticker));
    setCustomLastUpdated(new Date());
    setIsRefreshingCustom(false);
  }, []);

  useEffect(() => {
    if (!coins.length) return undefined;
    refreshPrices();
    const intervalId = window.setInterval(refreshPrices, REFRESH_INTERVAL);
    return () => window.clearInterval(intervalId);
  }, [coins, refreshPrices]);

  useEffect(() => {
    if (activeTab !== 'watchlist') return undefined;
    refreshCustomPrices();
    const intervalId = window.setInterval(refreshCustomPrices, REFRESH_INTERVAL);
    return () => window.clearInterval(intervalId);
  }, [activeTab, refreshCustomPrices]);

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
        if (!response.ok) throw new Error(`Binance trả về HTTP ${response.status}`);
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
            binance_symbol: pair.symbol,
          }))
          .sort((a, b) => a.symbol.localeCompare(b.symbol));
        exchangeInfoRef.current = available;
        setMarkets(available);
      })
      .catch((error) => {
        console.error('Unable to load Binance Spot markets:', error);
        if (active) setCoinError('Không tải được danh sách coin từ Binance. Hãy thử lại.');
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
        let comparison = 0;
        if (sortBy === 'price' || sortBy === 'change' || sortBy === 'volume') {
          const field = { price: 'price', change: 'change', volume: 'volume' }[sortBy];
          comparison = (prices[left.binance_symbol]?.[field] ?? -Infinity)
            - (prices[right.binance_symbol]?.[field] ?? -Infinity);
        } else {
          comparison = (left.market_cap_rank ?? Number.MAX_SAFE_INTEGER)
            - (right.market_cap_rank ?? Number.MAX_SAFE_INTEGER);
        }
        return comparison * (sortDirection === 'asc' ? 1 : -1);
      });
  }, [coins, prices, search, sortBy, sortDirection]);

  const gainers = useMemo(
    () => coins.filter((coin) => (prices[coin.binance_symbol]?.change ?? 0) > 0).length,
    [coins, prices],
  );
  const losers = useMemo(
    () => coins.filter((coin) => (prices[coin.binance_symbol]?.change ?? 0) < 0).length,
    [coins, prices],
  );
  const customGainers = useMemo(
    () => CUSTOM_MARKETS.filter((market) => (customPrices[market.instrument]?.change ?? 0) > 0).length,
    [customPrices],
  );
  const customLosers = useMemo(
    () => CUSTOM_MARKETS.filter((market) => (customPrices[market.instrument]?.change ?? 0) < 0).length,
    [customPrices],
  );
  const activeCoinCount = activeTab === 'watchlist' ? CUSTOM_MARKETS.length : coins.length;
  const activeGainers = activeTab === 'watchlist' ? customGainers : gainers;
  const activeLosers = activeTab === 'watchlist' ? customLosers : losers;
  const activeLastUpdated = activeTab === 'watchlist' ? customLastUpdated : lastUpdated;
  const isActiveRefreshing = activeTab === 'watchlist' ? isRefreshingCustom : isRefreshing;
  const visibleCustomMarkets = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return CUSTOM_MARKETS.filter((market) => !normalizedSearch
      || market.name.toLowerCase().includes(normalizedSearch)
      || market.symbol.toLowerCase().includes(normalizedSearch)
      || market.instrument.toLowerCase().includes(normalizedSearch)
      || market.exchange.toLowerCase().includes(normalizedSearch));
  }, [search]);

  const filteredMarkets = useMemo(() => {
    const query = marketSearch.trim().toLowerCase();
    const existing = new Set(coins.map((coin) => coin.binance_symbol));
    return markets
      .filter((market) => !existing.has(market.binance_symbol)
        && (!query
          || market.symbol.toLowerCase().includes(query)
          || market.binance_symbol.toLowerCase().includes(query)))
      .slice(0, 7);
  }, [coins, marketSearch, markets]);

  const changeSort = (field) => {
    if (sortBy === field) {
      setSortDirection((current) => current === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(field);
      setSortDirection(field === 'change' ? 'desc' : 'asc');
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
    if (error) setLoginError('Đăng nhập không thành công. Kiểm tra email và mật khẩu.');
  };

  const handleLogout = async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) {
      setLoginError('Không thể đăng xuất. Hãy thử lại.');
      return;
    }
    setIsOwner(false);
    showToast('Đã đăng xuất tài khoản quản lý.');
  };

  const openAddModal = () => {
    setCoinError('');
    setMarketSearch('');
    setMarketName('');
    setSelectedMarket(null);
    setModal('add');
  };

  const handleAddCoin = async (event) => {
    event.preventDefault();
    if (!supabase || !isOwner || !selectedMarket) return;
    setIsSavingCoin(true);
    setCoinError('');

    const newCoin = {
      symbol: selectedMarket.symbol,
      name: marketName.trim() || selectedMarket.symbol,
      binance_symbol: selectedMarket.binance_symbol,
      market_cap_rank: null,
      position: coins.reduce((max, coin) => Math.max(max, coin.position ?? 0), 0) + 1,
    };
    const { error } = await supabase.from('watchlist').insert(newCoin);
    setIsSavingCoin(false);
    if (error) {
      console.error('Unable to add coin to the watchlist:', error);
      setCoinError(error.code === '23505'
        ? 'Coin này đã có trong watchlist.'
        : 'Không thể thêm coin. Kiểm tra quyền quản lý và thử lại.');
      return;
    }

    setCoins((current) => [...current, newCoin]);
    setModal('');
    showToast(`${newCoin.symbol} đã được thêm vào watchlist.`);
  };

  const handleRemoveCoin = async (coin) => {
    if (!supabase || !isOwner) return;
    const { error } = await supabase.from('watchlist').delete().eq('symbol', coin.symbol);
    if (error) {
      console.error('Unable to remove coin from the watchlist:', error);
      showToast('Không thể xóa coin. Hãy thử lại.');
      return;
    }
    setCoins((current) => current.filter((item) => item.symbol !== coin.symbol));
    showToast(`${coin.symbol} đã được xóa.`);
  };

  const shareWatchlist = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      showToast('Đã sao chép link watchlist.');
      window.setTimeout(() => setCopied(false), 1800);
    } catch (error) {
      console.error('Unable to copy the watchlist link:', error);
      showToast('Không thể sao chép link. Hãy copy URL trên thanh địa chỉ.');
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
        <a className="brand" href="#" aria-label="Coinwatch trang chủ">
          <span className="brand-mark"><span /></span>
          <span>coin<span className="brand-accent">watch</span></span>
        </a>
        <nav className="main-nav" aria-label="Điều hướng chính">
          <button
            className={`nav-link ${activeTab === 'market' ? 'nav-link-active' : ''}`}
            type="button"
            aria-pressed={activeTab === 'market'}
            onClick={() => setActiveTab('market')}
          >
            Thị trường
          </button>
          <button
            className={`nav-link ${activeTab === 'watchlist' ? 'nav-link-active' : ''}`}
            type="button"
            aria-pressed={activeTab === 'watchlist'}
            onClick={() => setActiveTab('watchlist')}
          >
            Watchlist
          </button>
        </nav>
        <div className="topbar-right">
          <span className="market-status"><span className="status-dot" /> Thị trường đang mở</span>
          <span className="topbar-divider" />
          <button
            className="icon-button theme-toggle"
            type="button"
            title={theme === 'light' ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'}
            aria-label={theme === 'light' ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'}
            onClick={() => setTheme((current) => current === 'light' ? 'dark' : 'light')}
          >
            {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
          </button>
          {isOwner ? (
            <div className="account-menu">
              <span className="account-label"><ShieldCheck size={15} /> Quản lý</span>
              <button className="text-button" type="button" onClick={handleLogout} title="Đăng xuất">
                <LogOut size={15} /><span>Thoát</span>
              </button>
            </div>
          ) : (
            <button className="text-button login-trigger" type="button" onClick={openLogin} disabled={!supabase}>
              <LogIn size={16} /><span>Đăng nhập</span>
            </button>
          )}
        </div>
      </header>

      <main className="main-content">
        <section className="hero" id="overview">
          <div className="hero-copy">
            <div className="eyebrow hero-eyebrow"><Sparkles size={14} /> TỔNG QUAN THỊ TRƯỜNG</div>
            <h1>Thị trường crypto,<br /><span>theo dõi theo cách của bạn.</span></h1>
            <p>{activeTab === 'watchlist'
              ? 'Theo dõi các thị trường bạn quan tâm trên nhiều sàn giao dịch.'
              : 'Cập nhật giá Binance Spot và những tài sản bạn quan tâm.'}</p>
            <div className="hero-meta">
              <span><span className="status-dot" /> {activeTab === 'watchlist' ? 'Đa sàn' : 'Binance Spot'}</span>
              <span className="meta-separator">/</span>
              <span>{activeTab === 'watchlist' ? 'Giá theo đồng định giá của từng thị trường' : 'Định giá theo USDT'}</span>
              <span className="meta-separator">/</span>
              <span className="update-meta"><Clock3 size={13} /> Tự cập nhật 30 giây</span>
            </div>
          </div>
          <div className="hero-actions">
            {activeTab === 'market' && (
              <button className="button button-secondary" type="button" onClick={shareWatchlist}>
                {copied ? <Check size={16} /> : <Copy size={16} />}
                <span>{copied ? 'Đã sao chép' : 'Chia sẻ watchlist'}</span>
              </button>
            )}
            {isOwner && (
              <button className="button button-primary" type="button" onClick={openAddModal}>
                <Plus size={17} /><span>Thêm coin</span>
              </button>
            )}
          </div>
        </section>

        {!supabase && (
          <div className="notice notice-info">
            <CircleHelp size={17} />
            <span>Đang xem bản mẫu công khai. Cấu hình Supabase để lưu watchlist và bật quyền quản lý riêng cho bạn.</span>
          </div>
        )}
        {dataError && (
          <div className="notice notice-error">
            <CircleHelp size={17} /><span>{dataError}</span>
          </div>
        )}
        {activeTab === 'market' && priceError && (
          <div className="notice notice-warning">
            <CircleHelp size={17} /><span>{priceError}</span>
            <button type="button" className="notice-action" onClick={refreshPrices}>Thử lại</button>
          </div>
        )}
        {activeTab === 'watchlist' && customPriceError && (
          <div className="notice notice-warning">
            <CircleHelp size={17} />
            <span>Một số sàn chưa trả được dữ liệu giá. Các thị trường đó sẽ tự được thử lại sau.</span>
            <button type="button" className="notice-action" onClick={refreshCustomPrices}>Thử lại</button>
          </div>
        )}

        <section className="stats-grid" aria-label="Tổng quan watchlist">
          <article className="stat-card stat-card-primary">
            <div className="stat-top"><span className="stat-label">TÀI SẢN THEO DÕI</span><span className="stat-icon"><Eye size={16} /></span></div>
            <div className="stat-value">{activeCoinCount.toString().padStart(2, '0')}<span className="stat-unit"> coins</span></div>
            <div className="stat-foot"><span className="stat-foot-dot" /> {activeTab === 'watchlist' ? 'Danh sách đa sàn' : 'Danh sách cá nhân'}</div>
          </article>
          <article className="stat-card">
            <div className="stat-top"><span className="stat-label">ĐANG TĂNG</span><span className="stat-icon stat-icon-green"><ArrowUpRight size={17} /></span></div>
            <div className="stat-value stat-value-green">{activeGainers.toString().padStart(2, '0')}<span className="stat-unit"> assets</span></div>
            <div className="stat-foot"><span className="stat-foot-dot dot-green" /> Biến động 24 giờ</div>
          </article>
          <article className="stat-card">
            <div className="stat-top"><span className="stat-label">ĐANG GIẢM</span><span className="stat-icon stat-icon-red"><ArrowDownRight size={17} /></span></div>
            <div className="stat-value stat-value-red">{activeLosers.toString().padStart(2, '0')}<span className="stat-unit"> assets</span></div>
            <div className="stat-foot"><span className="stat-foot-dot dot-red" /> Biến động 24 giờ</div>
          </article>
          <article className="stat-card stat-card-update">
            <div className="stat-top"><span className="stat-label">CẬP NHẬT GẦN NHẤT</span><span className="stat-icon"><RefreshCw size={15} /></span></div>
            <div className="stat-value stat-time">{activeLastUpdated ? activeLastUpdated.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'Đang tải'}</div>
            <div className="stat-foot">
              <span className={`stat-foot-dot ${isActiveRefreshing ? 'dot-loading' : ''}`} />
              {isActiveRefreshing ? 'Đang đồng bộ dữ liệu' : `Giá trực tiếp từ ${activeTab === 'watchlist' ? 'các sàn' : 'Binance'}`}
            </div>
          </article>
        </section>

        {activeTab === 'market' ? <section className="watchlist-panel" id="market-list">
          <div className="panel-heading">
            <div>
              <div className="panel-title-row"><h2>Watchlist</h2><span className="count-badge">{coins.length}</span></div>
              <p>Top 50 theo vốn hóa có cặp USDT Spot trên Binance · mẫu 20/12/2026</p>
            </div>
            <div className="panel-tools">
              <label className="search-box">
                <Search size={16} />
                <input
                  type="search"
                  placeholder="Tìm coin..."
                  aria-label="Tìm coin"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                {search && <button type="button" aria-label="Xóa tìm kiếm" onClick={() => setSearch('')}><X size={14} /></button>}
              </label>
              <button
                className={`icon-button refresh-button ${isRefreshing ? 'is-spinning' : ''}`}
                type="button"
                title="Làm mới giá"
                aria-label="Làm mới giá"
                onClick={refreshPrices}
                disabled={isRefreshing || !coins.length}
              >
                <RefreshCw size={16} />
              </button>
              <button className="icon-button filter-button" type="button" title="Sắp xếp theo vốn hóa" onClick={() => changeSort('market_cap_rank')}>
                <SlidersHorizontal size={16} />
              </button>
            </div>
          </div>

          <div className="table-scroll">
            <table className="watchlist-table">
              <thead>
                <tr>
                  <th className="rank-col"><button type="button" className="sort-heading" onClick={() => changeSort('market_cap_rank')}># <ChevronDown size={12} /></button></th>
                  <th>TÀI SẢN</th>
                  <th><button type="button" className="sort-heading" onClick={() => changeSort('price')}>GIÁ <ChevronDown size={12} /></button></th>
                  <th><button type="button" className="sort-heading" onClick={() => changeSort('change')}>24H <ChevronDown size={12} /></button></th>
                  <th className="range-heading">BIÊN ĐỘ 24H</th>
                  <th><button type="button" className="sort-heading" onClick={() => changeSort('volume')}>KHỐI LƯỢNG 24H <ChevronDown size={12} /></button></th>
                  <th className="chart-heading">BINANCE</th>
                  {isOwner && <th className="action-heading"><span className="sr-only">Thao tác</span></th>}
                </tr>
              </thead>
              <tbody>
                {visibleCoins.map((coin) => {
                  const ticker = prices[coin.binance_symbol];
                  const isPositive = (ticker?.change ?? 0) >= 0;
                  return (
                    <tr key={coin.symbol}>
                      <td className="rank-cell">{coin.market_cap_rank ? `#${coin.market_cap_rank}` : '—'}</td>
                      <td>
                        <div className="asset-cell">
                          <CoinAvatar symbol={coin.symbol} />
                          <span className="asset-name">{coin.name}<small>{coin.symbol}</small></span>
                        </div>
                      </td>
                      <td className="price-cell">{ticker ? formatPrice(ticker.price) : <span className="muted-value">—</span>}</td>
                      <td>
                        <span className={`change-pill ${ticker ? (isPositive ? 'change-positive' : 'change-negative') : 'change-neutral'}`}>
                          {ticker && (isPositive ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />)}
                          {ticker ? formatPercent(ticker.change) : '—'}
                        </span>
                      </td>
                      <td>
                        {ticker ? (
                          <div className="range-cell">
                            <div className="range-values"><span>{formatPrice(ticker.low)}</span><span>{formatPrice(ticker.high)}</span></div>
                            <div className="range-track"><span style={{ left: `${Math.min(96, Math.max(4, ((ticker.price - ticker.low) / (ticker.high - ticker.low || 1)) * 100))}%` }} /></div>
                          </div>
                        ) : <span className="muted-value">—</span>}
                      </td>
                      <td className="volume-cell">{ticker ? formatCompact(ticker.volume) : <span className="muted-value">—</span>}</td>
                      <td>
                        <a className="market-link" href={`https://www.binance.com/en/trade/${coin.symbol}_USDT`} target="_blank" rel="noreferrer" aria-label={`Mở ${coin.symbol}/USDT trên Binance`}>
                          Spot <ExternalLink size={12} />
                        </a>
                      </td>
                      {isOwner && (
                        <td className="action-cell">
                          <button className="row-action" type="button" title={`Xóa ${coin.symbol}`} aria-label={`Xóa ${coin.symbol}`} onClick={() => handleRemoveCoin(coin)}>
                            <Trash2 size={15} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {!visibleCoins.length && (
                  <tr><td className="empty-cell" colSpan={isOwner ? 8 : 7}><Search size={18} /> Không tìm thấy coin phù hợp.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="table-footer">
            <span>Hiển thị <strong>{visibleCoins.length}</strong> / {coins.length} tài sản</span>
            <span className="footer-source"><span className="status-dot" /> Nguồn giá <strong>Binance Spot API</strong></span>
          </div>
        </section> : <section className="watchlist-panel" id="watchlist">
          <div className="panel-heading">
            <div>
              <div className="panel-title-row"><h2>Watchlist</h2><span className="count-badge">{CUSTOM_MARKETS.length}</span></div>
              <p>Giá và biến động 24 giờ từ sàn giao dịch của từng thị trường.</p>
            </div>
            <div className="panel-tools">
              <label className="search-box">
                <Search size={16} />
                <input
                  type="search"
                  placeholder="Tìm coin hoặc sàn..."
                  aria-label="Tìm coin hoặc sàn"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                {search && <button type="button" aria-label="Xóa tìm kiếm" onClick={() => setSearch('')}><X size={14} /></button>}
              </label>
              <button
                className={`icon-button refresh-button ${isRefreshingCustom ? 'is-spinning' : ''}`}
                type="button"
                title="Làm mới giá"
                aria-label="Làm mới giá"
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
                  <th>TÀI SẢN</th>
                  <th>GIÁ CUỐI</th>
                  <th>24H</th>
                  <th>DOANH SỐ 24H</th>
                  <th>SÀN</th>
                </tr>
              </thead>
              <tbody>
                {visibleCustomMarkets.map((market) => {
                  const ticker = customPrices[market.instrument];
                  const isPositive = (ticker?.change ?? 0) >= 0;
                  const marketUrl = market.provider === 'binance-futures'
                    ? `https://www.binance.com/en/futures/${market.instrument}`
                    : market.provider === 'binance-spot'
                      ? `https://www.binance.com/en/trade/${market.symbol}_USDT?type=spot`
                      : market.provider === 'okx'
                        ? `https://www.okx.com/trade-spot/${market.instrument.toLowerCase()}`
                        : market.provider === 'coinbase'
                          ? `https://www.coinbase.com/advanced-trade/spot/${market.instrument}`
                          : `https://app.hyperliquid.xyz/trade/${market.symbol}`;
                  return (
                    <tr key={market.instrument}>
                      <td>
                        <div className="asset-cell">
                          <CoinAvatar symbol={market.symbol} />
                          <span className="asset-name">{market.name}<small>{market.instrument}</small></span>
                        </div>
                      </td>
                      <td className="price-cell">{ticker ? formatPrice(ticker.price) : <span className="muted-value">—</span>}</td>
                      <td>
                        <span className={`change-pill ${ticker ? (isPositive ? 'change-positive' : 'change-negative') : 'change-neutral'}`}>
                          {ticker && (isPositive ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />)}
                          {ticker ? formatPercent(ticker.change) : '—'}
                        </span>
                      </td>
                      <td className="volume-cell">{ticker ? formatCompact(ticker.volume) : <span className="muted-value">—</span>}</td>
                      <td>
                        <a className="market-link" href={marketUrl} target="_blank" rel="noreferrer">
                          {market.exchange} <ExternalLink size={12} />
                        </a>
                      </td>
                    </tr>
                  );
                })}
                {!visibleCustomMarkets.length && (
                  <tr><td className="empty-cell" colSpan={5}><Search size={18} /> Không tìm thấy coin phù hợp.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="table-footer">
            <span>Hiển thị <strong>{visibleCustomMarkets.length}</strong> / {CUSTOM_MARKETS.length} tài sản</span>
            <span className="footer-source"><span className="status-dot" /> Nguồn giá <strong>API của từng sàn</strong></span>
          </div>
        </section>}

        <footer className="page-footer">
          <span><span className="brand-mini">cw</span> Coinwatch <span className="footer-divider">·</span> Watchlist cá nhân</span>
          <span>Giá có thể chậm trễ. Đây không phải lời khuyên đầu tư.</span>
        </footer>
      </main>

      {modal === 'login' && (
        <Modal title="Đăng nhập quản lý" eyebrow="CHỈ DÀNH CHO CHỦ SỞ HỮU" onClose={() => setModal('')}>
          <form className="modal-form" onSubmit={handleLogin}>
            <p className="modal-description">Đăng nhập bằng tài khoản chủ sở hữu đã được tạo trong Supabase. Người xem không cần đăng nhập.</p>
            <label className="field-label" htmlFor="login-email">Email</label>
            <input id="login-email" className="form-input" type="email" autoComplete="email" required value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} placeholder="you@example.com" />
            <label className="field-label" htmlFor="login-password">Mật khẩu</label>
            <input id="login-password" className="form-input" type="password" autoComplete="current-password" required value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} placeholder="••••••••" />
            {loginError && <p className="form-error">{loginError}</p>}
            <button className="button button-primary modal-submit" type="submit" disabled={isLoggingIn}>
              {isLoggingIn ? <LoaderCircle className="is-spinning" size={16} /> : <LogIn size={16} />}
              {isLoggingIn ? 'Đang đăng nhập...' : 'Đăng nhập'}
            </button>
            <div className="security-note"><ShieldCheck size={15} /> Quyền chỉnh sửa được kiểm tra tại database.</div>
          </form>
        </Modal>
      )}

      {modal === 'add' && (
        <Modal title="Thêm tài sản" eyebrow="BINANCE SPOT · USDT" onClose={() => setModal('')} className="add-modal">
          <form className="modal-form" onSubmit={handleAddCoin}>
            <p className="modal-description">Chọn một coin đang giao dịch trên Binance Spot. Chỉ tài khoản chủ sở hữu mới có quyền thêm.</p>
            <label className="field-label" htmlFor="coin-search">Tìm coin hoặc cặp giao dịch</label>
            <div className="market-search-wrap">
              <Search size={16} />
              <input
                id="coin-search"
                className="market-search-input"
                type="search"
                autoComplete="off"
                placeholder="Ví dụ: BTC hoặc BTCUSDT"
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
                <CoinAvatar symbol={selectedMarket.symbol} />
                <span><strong>{selectedMarket.symbol}/USDT</strong><small>Binance Spot</small></span>
                <Check size={17} />
              </div>
            ) : (
              <div className="market-results">
                {filteredMarkets.map((market) => (
                  <button className="market-result" type="button" key={market.binance_symbol} onClick={() => {
                    setSelectedMarket(market);
                    setMarketSearch(`${market.symbol}/USDT`);
                    setMarketName('');
                    setCoinError('');
                  }}>
                    <CoinAvatar symbol={market.symbol} />
                    <span><strong>{market.symbol}</strong><small>{market.binance_symbol}</small></span>
                    <Plus size={16} />
                  </button>
                ))}
                {!isLoadingMarkets && !filteredMarkets.length && (
                  <div className="market-empty">{markets.length ? 'Không tìm thấy cặp USDT phù hợp.' : 'Không tải được danh sách thị trường.'}</div>
                )}
              </div>
            )}
            {selectedMarket && (
              <>
                <label className="field-label" htmlFor="coin-name">Tên hiển thị <span className="optional-label">không bắt buộc</span></label>
                <input id="coin-name" className="form-input" type="text" maxLength={60} value={marketName} onChange={(event) => setMarketName(event.target.value)} placeholder={selectedMarket.symbol} />
              </>
            )}
            {coinError && <p className="form-error">{coinError}</p>}
            <button className="button button-primary modal-submit" type="submit" disabled={!selectedMarket || isSavingCoin}>
              {isSavingCoin ? <LoaderCircle className="is-spinning" size={16} /> : <Plus size={17} />}
              {isSavingCoin ? 'Đang thêm...' : 'Thêm vào watchlist'}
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
