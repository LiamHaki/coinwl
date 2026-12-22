import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  DRPC_ARCHIVE_RPCS,
  computeHolderDeltas,
  fetchGoldRushHolders,
  fetchLiveEthereumHolders,
  fetchMulticallHistoricalHolders,
  fetchRoutescanErc20Holders,
  fetchRoutescanNativeHolders,
  fetchRugCheckSolanaHolders,
  formatSignedTokenAmount,
  formatTokenAmount,
  formatUsdValue,
  getChainInfo,
  getNativeLiveSource,
  getNativeRichListInfo,
  getSupportedContracts,
  getTodayIso,
  GOLDRUSH_SUPPORTED_CHAINS,
  shortenAddress,
  subtractDaysIso,
} from './onChainHolders';
import {
  hasCommunityLabelDataset,
  loadWalletLabels,
  resolveWalletLabel,
} from './walletLabels';

const RANGE_OPTIONS = [
  { id: '24h', label: '24H', days: 1 },
  { id: '7d', label: '7D', days: 7 },
  { id: '30d', label: '30D', days: 30 },
  { id: 'custom', label: 'Custom', days: null },
];

const SOURCE_LABELS = {
  goldrush: 'GoldRush API (zero DB)',
  ethplorer: 'Ethplorer free API (live)',
  routescan: 'Routescan free API (live)',
  rugcheck: 'RugCheck free API (live)',
};

export default function CoinOnChainSection({ coin, metadata, isLoadingMetadata, currentPrice }) {
  const contracts = useMemo(() => getSupportedContracts(metadata), [metadata]);
  const nativeLiveSource = useMemo(() => getNativeLiveSource(coin.symbol), [coin.symbol]);
  const nativeRichList = useMemo(() => getNativeRichListInfo(coin.symbol, metadata), [coin.symbol, metadata]);

  const [selectedChain, setSelectedChain] = useState('');
  const [rangeId, setRangeId] = useState('7d');
  const [customFrom, setCustomFrom] = useState(() => subtractDaysIso(getTodayIso(), 14));
  const [customTo, setCustomTo] = useState(() => getTodayIso());
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedAddress, setCopiedAddress] = useState('');

  const [currentSnapshot, setCurrentSnapshot] = useState(null);
  const [historicalSnapshots, setHistoricalSnapshots] = useState({ d1: null, d7: null, d30: null, custom: null });
  const [periodLoading, setPeriodLoading] = useState({ d1: false, d7: false, d30: false });
  const [dataSource, setDataSource] = useState(''); // 'goldrush' | 'ethplorer' | 'routescan' | 'rugcheck' | ''
  const [goldrushNote, setGoldrushNote] = useState('');
  const [isUsingWrappedProxy, setIsUsingWrappedProxy] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingCustom, setIsLoadingCustom] = useState(false);
  const [error, setError] = useState('');
  const [labelData, setLabelData] = useState({ map: null, count: 0, source: '' });
  const requestIdRef = useRef(0);

  const activeContract = useMemo(() => {
    if (!contracts.length) return null;
    return contracts.find((item) => item.chain === selectedChain) || contracts[0];
  }, [contracts, selectedChain]);

  useEffect(() => {
    if (contracts.length && !contracts.some((item) => item.chain === selectedChain)) {
      setSelectedChain(contracts[0].chain);
    }
  }, [contracts, selectedChain]);

  const fetchEthereumWithFallback = useCallback(async (address, bypassCache) => {
    try {
      const snapshot = await fetchLiveEthereumHolders(address, { limit: 100, bypassCache });
      if (snapshot?.holders?.length) return { snapshot, source: 'ethplorer' };
    } catch {
      // Fallback to Routescan if Ethplorer rate-limits or fails
    }
    const snapshot = await fetchRoutescanErc20Holders('ethereum', address, { limit: 100, bypassCache });
    return { snapshot, source: 'routescan' };
  }, []);

  const loadStandardData = useCallback(async ({ bypassCache = false } = {}) => {
    if (!activeContract && !nativeLiveSource) {
      setCurrentSnapshot(null);
      setHistoricalSnapshots({ d1: null, d7: null, d30: null, custom: null });
      setDataSource('');
      setIsUsingWrappedProxy(false);
      setError('');
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setIsLoading(true);
    setPeriodLoading({ d1: false, d7: false, d30: false });
    setError('');
    setGoldrushNote('');
    setIsUsingWrappedProxy(false);

    const isTransientGrError = (err) => /\b(502|503|504|554)\b|timed out/i.test(String(err?.message || ''));
    const fetchGrWithRetry = async (chain, addr, dateStr) => {
      try {
        return await fetchGoldRushHolders(chain, addr, dateStr, { pageSize: 100, bypassCache });
      } catch (err) {
        if (!isTransientGrError(err)) throw err;
        await new Promise((resolve) => window.setTimeout(resolve, 700));
        return fetchGoldRushHolders(chain, addr, dateStr, { pageSize: 100, bypassCache });
      }
    };

    const loadMulticallPeriods = async (chain, addr, baseSnapshot) => {
      if (!DRPC_ARCHIVE_RPCS[chain] || !baseSnapshot?.holders?.length) return;
      const today = getTodayIso();
      const periods = [
        { key: 'd1', date: subtractDaysIso(today, 1) },
        { key: 'd7', date: subtractDaysIso(today, 7) },
        { key: 'd30', date: subtractDaysIso(today, 30) },
      ];
      setPeriodLoading({ d1: true, d7: true, d30: true });

      await Promise.all(periods.map(async (period) => {
        try {
          const snap = await fetchMulticallHistoricalHolders(chain, addr, baseSnapshot, period.date, { bypassCache });
          if (requestIdRef.current !== requestId) return;
          if (snap) {
            setHistoricalSnapshots((prev) => ({ ...prev, [period.key]: snap }));
          }
        } catch (err) {
          console.error(`Multicall ${period.key} failed:`, err);
        } finally {
          if (requestIdRef.current === requestId) {
            setPeriodLoading((prev) => ({ ...prev, [period.key]: false }));
          }
        }
      }));
    };

    try {
      // 1. Direct native L1 accounts (ETH, AVAX, MNT) via Routescan free API
      if (!activeContract && nativeLiveSource?.kind === 'routescan-native') {
        const snapshot = await fetchRoutescanNativeHolders(nativeLiveSource, { limit: 100, bypassCache });
        if (requestIdRef.current !== requestId) return;
        setCurrentSnapshot(snapshot);
        setHistoricalSnapshots({ d1: null, d7: null, d30: null, custom: null });
        setDataSource('routescan');
        return;
      }

      // Determine contract target: either coin's real contract or bridged wSOL/WBTC proxy
      const targetChain = activeContract?.chain || nativeLiveSource?.chain || '';
      const targetAddress = activeContract?.address || nativeLiveSource?.contractAddress || '';
      const usingProxy = !activeContract && nativeLiveSource?.kind === 'wrapped-erc20';

      if (targetChain && targetAddress) {
        // 2. Try zero-DB GoldRush proxy first for current Top 100 on supported chains (skip Solana SPL: GoldRush returns 501).
        if (GOLDRUSH_SUPPORTED_CHAINS.has(targetChain)) {
          let grErrorNote = '';
          const grCurrent = await fetchGrWithRetry(targetChain, targetAddress, '').catch((err) => {
            grErrorNote = err?.message || 'GoldRush proxy request failed';
            return { snapshot: null, unavailable: true };
          });
          if (requestIdRef.current !== requestId) return;
          if (grErrorNote) {
            setGoldrushNote(grErrorNote);
          } else if (grCurrent.unavailable && grCurrent.reason) {
            setGoldrushNote(grErrorNote || grCurrent.reason);
          }

          if (!grCurrent.unavailable && grCurrent.snapshot) {
            setCurrentSnapshot(grCurrent.snapshot);
            setHistoricalSnapshots({ d1: null, d7: null, d30: null, custom: null });
            setDataSource('goldrush');
            setIsUsingWrappedProxy(usingProxy);
            setIsLoading(false);
            await loadMulticallPeriods(targetChain, targetAddress, grCurrent.snapshot);
            return;
          }
        } else if (targetChain === 'solana') {
          setGoldrushNote('GoldRush does not support Solana SPL historical holders yet.');
        }

        // 3. Free live fallback by chain (zero API key, zero database, CORS enabled)
        if (targetChain === 'ethereum') {
          const { snapshot, source } = await fetchEthereumWithFallback(targetAddress, bypassCache);
          if (requestIdRef.current !== requestId) return;
          setCurrentSnapshot(snapshot);
          setHistoricalSnapshots({ d1: null, d7: null, d30: null, custom: null });
          setDataSource(source);
          setIsUsingWrappedProxy(usingProxy);
          setIsLoading(false);
          await loadMulticallPeriods(targetChain, targetAddress, snapshot);
          return;
        }

        if (targetChain === 'solana') {
          const snapshot = await fetchRugCheckSolanaHolders(targetAddress, { limit: 100, bypassCache });
          if (requestIdRef.current !== requestId) return;
          setCurrentSnapshot(snapshot);
          setHistoricalSnapshots({ d1: null, d7: null, d30: null, custom: null });
          setDataSource('rugcheck');
          setIsUsingWrappedProxy(false);
          return;
        }

        if (targetChain === 'avalanche' || targetChain === 'mantle') {
          const snapshot = await fetchRoutescanErc20Holders(targetChain, targetAddress, { limit: 100, bypassCache });
          if (requestIdRef.current !== requestId) return;
          setCurrentSnapshot(snapshot);
          setHistoricalSnapshots({ d1: null, d7: null, d30: null, custom: null });
          setDataSource('routescan');
          setIsUsingWrappedProxy(false);
          setIsLoading(false);
          await loadMulticallPeriods(targetChain, targetAddress, snapshot);
          return;
        }
      }

      setCurrentSnapshot(null);
      setHistoricalSnapshots({ d1: null, d7: null, d30: null, custom: null });
      setDataSource('');
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      console.error('Unable to load on-chain holders:', err);
      setError('Unable to load holder data right now. Public explorer API rate limits may apply.');
    } finally {
      if (requestIdRef.current === requestId) {
        setIsLoading(false);
      }
    }
  }, [activeContract, fetchEthereumWithFallback, nativeLiveSource]);

  useEffect(() => {
    if (isLoadingMetadata) return;
    loadStandardData({ bypassCache: false });
  }, [isLoadingMetadata, loadStandardData]);

  const loadCustomRange = useCallback(async () => {
    const targetChain = activeContract?.chain || (isUsingWrappedProxy ? nativeLiveSource?.chain : '');
    const targetAddress = activeContract?.address || (isUsingWrappedProxy ? nativeLiveSource?.contractAddress : '');
    if (!targetChain || !targetAddress || !DRPC_ARCHIVE_RPCS[targetChain] || !currentSnapshot) return;
    if (!customFrom || !customTo || customFrom >= customTo) return;
    setIsLoadingCustom(true);
    try {
      const today = getTodayIso();
      const [endSnap, startSnap] = await Promise.all([
        customTo >= today
          ? Promise.resolve(currentSnapshot)
          : fetchMulticallHistoricalHolders(targetChain, targetAddress, currentSnapshot, customTo),
        fetchMulticallHistoricalHolders(targetChain, targetAddress, currentSnapshot, customFrom),
      ]);
      setHistoricalSnapshots((prev) => ({
        ...prev,
        custom: endSnap && startSnap ? { end: endSnap, start: startSnap } : null,
      }));
    } catch (err) {
      console.error('Unable to load custom range holders:', err);
    } finally {
      setIsLoadingCustom(false);
    }
  }, [activeContract, currentSnapshot, customFrom, customTo, isUsingWrappedProxy, nativeLiveSource]);

  useEffect(() => {
    if (rangeId === 'custom' && currentSnapshot && DRPC_ARCHIVE_RPCS[activeContract?.chain || (isUsingWrappedProxy ? nativeLiveSource?.chain : '')]) {
      loadCustomRange();
    }
  }, [activeContract, currentSnapshot, isUsingWrappedProxy, loadCustomRange, nativeLiveSource, rangeId]);

  const activeEndSnapshot = rangeId === 'custom' && historicalSnapshots.custom?.end
    ? historicalSnapshots.custom.end
    : currentSnapshot;

  const activePastSnapshot = useMemo(() => {
    if (rangeId === 'custom') return historicalSnapshots.custom?.start || null;
    if (rangeId === '24h') return historicalSnapshots.d1;
    if (rangeId === '7d') return historicalSnapshots.d7;
    if (rangeId === '30d') return historicalSnapshots.d30;
    return null;
  }, [historicalSnapshots, rangeId]);

  const { rows, exits, summary } = useMemo(
    () => computeHolderDeltas(activeEndSnapshot, activePastSnapshot),
    [activeEndSnapshot, activePastSnapshot],
  );

  const periodMaps = useMemo(() => {
    if (!currentSnapshot || !DRPC_ARCHIVE_RPCS[activeContract?.chain || (isUsingWrappedProxy ? nativeLiveSource?.chain : '')]) return null;
    const makeMap = (past) => {
      if (!past) return null;
      const computed = computeHolderDeltas(currentSnapshot, past);
      return new Map(computed.rows.map((item) => [item.address.toLowerCase(), item]));
    };
    return {
      d1: makeMap(historicalSnapshots.d1),
      d7: makeMap(historicalSnapshots.d7),
      d30: makeMap(historicalSnapshots.d30),
    };
  }, [activeContract, currentSnapshot, historicalSnapshots, isUsingWrappedProxy, nativeLiveSource]);

  const activeChainId = activeEndSnapshot?.chain || activeContract?.chain || nativeLiveSource?.chain || '';

  useEffect(() => {
    if (!activeChainId) {
      setLabelData({ map: null, count: 0, source: '' });
      return undefined;
    }
    let cancelled = false;
    loadWalletLabels(activeChainId).then((result) => {
      if (!cancelled) setLabelData(result);
    });
    return () => {
      cancelled = true;
    };
  }, [activeChainId]);

  const enrichedRows = useMemo(
    () => rows.map((row) => ({
      ...row,
      resolvedLabel: resolveWalletLabel(row.address, row.label, labelData.map),
    })),
    [labelData.map, rows],
  );

  const labeledCount = useMemo(
    () => enrichedRows.filter((row) => Boolean(row.resolvedLabel)).length,
    [enrichedRows],
  );

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return enrichedRows;
    return enrichedRows.filter(
      (row) =>
        row.address.toLowerCase().includes(query)
        || (row.label && row.label.toLowerCase().includes(query))
        || (row.resolvedLabel?.name && row.resolvedLabel.name.toLowerCase().includes(query))
        || (row.resolvedLabel?.category && row.resolvedLabel.category.toLowerCase().includes(query)),
    );
  }, [enrichedRows, searchQuery]);

  const chainInfo = getChainInfo(activeChainId);
  const displaySymbol = isUsingWrappedProxy ? nativeLiveSource.displaySymbol : coin.symbol;
  const hasHistoricalDeltas = Boolean(
    currentSnapshot
    && (dataSource === 'goldrush' || dataSource === 'ethplorer' || dataSource === 'routescan')
    && DRPC_ARCHIVE_RPCS[activeChainId],
  );
  const showUsdColumn = !hasHistoricalDeltas && summary.hasUsdValue;
  const deltaLabel = rangeId === 'custom' ? 'Range Δ' : `${rangeId.toUpperCase()} Δ`;
  const hasTarget = Boolean(activeContract || nativeLiveSource);

  const handleCopyAddress = async (address) => {
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      const el = document.createElement('textarea');
      el.value = address;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopiedAddress(address);
    window.setTimeout(() => {
      setCopiedAddress((current) => (current === address ? '' : current));
    }, 1500);
  };

  const formatSignedUsd = (value) => {
    if (!Number.isFinite(value) || value === 0) return '';
    const prefix = value > 0 ? '+' : '-';
    return `${prefix}${formatUsdValue(Math.abs(value))}`;
  };

  const renderDeltaCell = (entry, isColLoading = false) => {
    if (isColLoading && !entry) return <span className="onchain-delta-loading">Loading…</span>;
    if (!entry) return <span className="muted-value">—</span>;
    if (entry.isNew) return <span className="onchain-new-flag">New</span>;
    if (!Number.isFinite(entry.deltaBalance)) return <span className="muted-value">—</span>;
    if (entry.deltaBalance === 0) return <span className="muted-value">0</span>;
    const isPositive = entry.deltaBalance > 0;
    const usdDelta = Number.isFinite(currentPrice) ? Math.abs(entry.deltaBalance * currentPrice) : NaN;
    const currentBal = Number.isFinite(entry.balance) ? entry.balance : 0;
    const prevBal = currentBal - entry.deltaBalance;
    let deltaRatioPct = 100;
    if (isPositive && currentBal > 0) {
      deltaRatioPct = prevBal > 0 ? (entry.deltaBalance / currentBal) * 100 : 100;
    } else if (!isPositive && prevBal > 0) {
      deltaRatioPct = (Math.abs(entry.deltaBalance) / prevBal) * 100;
    }
    deltaRatioPct = Math.min(100, Math.max(4, deltaRatioPct));
    const baseRatioPct = 100 - deltaRatioPct;
    const pctTooltip = Number.isFinite(entry.deltaPct)
      ? `${entry.deltaPct > 0 ? '+' : ''}${entry.deltaPct.toFixed(1)}%`
      : '';
    return (
      <span className={`onchain-delta ${isPositive ? 'is-pos' : 'is-neg'}`} title={pctTooltip}>
        <span>
          {formatSignedTokenAmount(entry.deltaBalance)}
          {Number.isFinite(usdDelta) && <span className="onchain-inline-usd"> ({formatUsdValue(usdDelta)})</span>}
        </span>
        <span className={`onchain-delta-bar ${isPositive ? 'is-pos' : 'is-neg'}`} aria-hidden="true">
          <span className="onchain-delta-fill" style={{ width: `${deltaRatioPct}%` }} />
          <span className="onchain-delta-thumb" style={{ left: `${Math.min(96, Math.max(4, deltaRatioPct))}%` }} />
        </span>
      </span>
    );
  };

  const columnCount = hasHistoricalDeltas
    ? (rangeId === 'custom' ? 5 : 7)
    : (showUsdColumn ? 5 : 4);

  return (
    <section className="watchlist-panel onchain-panel" aria-label={`${coin.symbol} on-chain top holders`}>
      <div className="panel-heading onchain-heading">
        <div>
          <div className="panel-title-row">
            <h2>Top holders</h2>
            {activeEndSnapshot && (
              <span className="timeline-count-meta">
                {isUsingWrappedProxy ? nativeLiveSource.badge : chainInfo.label} · Top {rows.length}
              </span>
            )}
          </div>
          <p>
            Largest wallet balances for {coin.name} — fetched live with zero database storage.
          </p>
        </div>

        <div className="onchain-controls">
          {contracts.length > 1 && (
            <select
              className="form-input onchain-chain-select"
              aria-label="Select blockchain network"
              value={activeContract?.chain || ''}
              onChange={(e) => setSelectedChain(e.target.value)}
            >
              {contracts.map((item) => (
                <option key={`${item.chain}:${item.address}`} value={item.chain}>
                  {getChainInfo(item.chain).label}
                </option>
              ))}
            </select>
          )}

          {hasHistoricalDeltas && (
            <div className="timeframe-group" role="group" aria-label="Change period">
              {RANGE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`timeframe-button ${rangeId === option.id ? 'is-active' : ''}`}
                  aria-pressed={rangeId === option.id}
                  onClick={() => setRangeId(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            className={`icon-button refresh-button ${isLoading || isLoadingCustom ? 'is-spinning' : ''}`}
            title="Refresh holders"
            aria-label="Refresh holders"
            disabled={isLoading || isLoadingCustom || !hasTarget}
            onClick={() => loadStandardData({ bypassCache: true })}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>

      {hasHistoricalDeltas && rangeId === 'custom' && (
        <div className="onchain-custom-range">
          <label>
            <span>From</span>
            <input
              type="date"
              className="form-input onchain-date-input"
              value={customFrom}
              max={customTo || undefined}
              onChange={(e) => setCustomFrom(e.target.value)}
            />
          </label>
          <label>
            <span>To</span>
            <input
              type="date"
              className="form-input onchain-date-input"
              value={customTo}
              min={customFrom || undefined}
              max={getTodayIso()}
              onChange={(e) => setCustomTo(e.target.value)}
            />
          </label>
          {isLoadingCustom && (
            <span className="onchain-range-hint">
              <LoaderCircle className="is-spinning" size={13} /> Loading custom range…
            </span>
          )}
        </div>
      )}

      {activeEndSnapshot && (
        <div className="onchain-summary-strip">
          <span>
            Top {rows.length} hold <strong>{formatTokenAmount(summary.topHoldersBalance)} {displaySymbol}</strong>
            {Number.isFinite(currentPrice) && Number.isFinite(summary.topHoldersBalance) && (
              <span className="onchain-inline-usd"> ({formatUsdValue(summary.topHoldersBalance * currentPrice)})</span>
            )}
            {Number.isFinite(summary.topHoldersPct) && ` · ${summary.topHoldersPct.toFixed(2)}% supply`}
          </span>
          {summary.hasComparison && (
            <span>
              Net {deltaLabel}:{' '}
              <strong className={summary.netDeltaBalance >= 0 ? 'ohlc-pos' : 'ohlc-neg'}>
                {formatSignedTokenAmount(summary.netDeltaBalance)} {displaySymbol}
                {Number.isFinite(currentPrice) && summary.netDeltaBalance !== 0 && ` (${formatSignedUsd(summary.netDeltaBalance * currentPrice)})`}
              </strong>
              {' '}({activePastSnapshot.snapshotDate} → {activeEndSnapshot.snapshotDate})
            </span>
          )}
          <div className="onchain-search-wrap">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              placeholder="Filter address or label..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>
      )}

      {isLoadingMetadata || isLoading ? (
        <div className="onchain-state-box">
          <LoaderCircle className="is-spinning" size={18} />
          <span>Fetching live top holders…</span>
        </div>
      ) : error ? (
        <div className="onchain-state-box">
          <p>{error}</p>
          <button type="button" className="button button-secondary" onClick={() => loadStandardData({ bypassCache: true })}>
            Retry
          </button>
        </div>
      ) : !activeEndSnapshot && !activeContract ? (
        <div className="onchain-state-box">
          <p>
            <strong>{coin.symbol}</strong> is a native Layer 1 coin without a public keyless rich-list API.
            View the largest addresses directly on its network explorer.
          </p>
          {nativeRichList && (
            <a className="button button-secondary" href={nativeRichList.url} target="_blank" rel="noreferrer">
              <span>{nativeRichList.label}</span>
              <ExternalLink size={14} />
            </a>
          )}
        </div>
      ) : !activeEndSnapshot && activeContract ? (
        <div className="onchain-state-box">
          <p>
            Live holder lookup for <strong>{coin.symbol}</strong> on {getChainInfo(activeContract.chain).label} requires <code>GOLDRUSH_API_KEY</code> on the server host. You can inspect holders directly on the explorer in the meantime.
          </p>
          <a
            className="button button-secondary"
            href={getChainInfo(activeContract.chain).tokenHoldersUrl(activeContract.address)}
            target="_blank"
            rel="noreferrer"
          >
            <span>Open on {getChainInfo(activeContract.chain).label} explorer</span>
            <ExternalLink size={14} />
          </a>
        </div>
      ) : (
        <>
          {isUsingWrappedProxy && nativeLiveSource?.note && (
            <div className="onchain-notice onchain-notice-row">
              <span>{nativeLiveSource.note}</span>
              {nativeRichList && (
                <a className="onchain-notice-link" href={nativeRichList.url} target="_blank" rel="noreferrer">
                  {nativeRichList.label} <ExternalLink size={12} />
                </a>
              )}
            </div>
          )}

          {!hasHistoricalDeltas && !isUsingWrappedProxy && (
            <div className="onchain-notice">
              {goldrushNote ? (
                <>
                  Showing live snapshot fallback — <code>/api/holders</code> returned <strong>{goldrushNote}</strong>. Check your <code>GOLDRUSH_API_KEY</code> and Vercel function logs.
                </>
              ) : (
                <>
                  Live snapshot loaded with zero API key. Add <code>GOLDRUSH_API_KEY</code> on your server host (<code>/api/holders</code>) to unlock 24H / 7D / 30D / custom historical deltas with zero database storage.
                </>
              )}
            </div>
          )}

          <div className="onchain-table-wrap">
            <table className="onchain-table">
              <thead>
                <tr>
                  <th scope="col" className="onchain-col-rank">#</th>
                  <th scope="col" className="onchain-col-address">Address</th>
                  <th scope="col" className="onchain-col-num">Balance ({displaySymbol})</th>
                  {showUsdColumn && (
                    <th scope="col" className="onchain-col-num">Est. Value</th>
                  )}
                  <th scope="col" className="onchain-col-num">% Supply</th>
                  {hasHistoricalDeltas && (rangeId === 'custom' ? (
                    <th scope="col" className="onchain-col-num">{deltaLabel}</th>
                  ) : (
                    <>
                      <th scope="col" className="onchain-col-num">24H Δ</th>
                      <th scope="col" className="onchain-col-num">7D Δ</th>
                      <th scope="col" className="onchain-col-num">30D Δ</th>
                    </>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={columnCount} className="empty-cell">
                      No addresses match “{searchQuery}”.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const explorerUrl = chainInfo.addressUrl(row.address);
                    const isCopied = copiedAddress === row.address;
                    return (
                      <tr key={row.address} className="onchain-row">
                        <td className="onchain-col-rank">{row.rank}</td>
                        <td className="onchain-col-address">
                          <div className="onchain-addr-cell">
                            <span className="onchain-addr-mono" title={row.address}>
                              {shortenAddress(row.address)}
                            </span>
                            {row.resolvedLabel && (
                              <span
                                className={`onchain-label-badge is-${row.resolvedLabel.category}`}
                                title={[
                                  row.resolvedLabel.name,
                                  row.resolvedLabel.tags?.length ? `[${row.resolvedLabel.tags.join(', ')}]` : '',
                                ].filter(Boolean).join(' ')}
                              >
                                {row.resolvedLabel.name}
                              </span>
                            )}
                            <button
                              type="button"
                              className="onchain-addr-action"
                              title="Copy address"
                              aria-label={`Copy ${row.address}`}
                              onClick={() => handleCopyAddress(row.address)}
                            >
                              {isCopied ? <Check size={12} /> : <Copy size={12} />}
                            </button>
                            {explorerUrl && (
                              <a
                                className="onchain-addr-action"
                                href={explorerUrl}
                                target="_blank"
                                rel="noreferrer"
                                title={`View on ${chainInfo.label} explorer`}
                                aria-label={`View ${row.address} on explorer`}
                              >
                                <ExternalLink size={12} />
                              </a>
                            )}
                          </div>
                        </td>
                        <td className="onchain-col-num onchain-balance-cell">
                          <span>{formatTokenAmount(row.balance)}</span>
                          {Number.isFinite(currentPrice) && (
                            <span className="onchain-inline-usd"> ({formatUsdValue(row.balance * currentPrice)})</span>
                          )}
                        </td>
                        {showUsdColumn && (
                          <td className="onchain-col-num muted-value">
                            {formatUsdValue(row.usdValue)}
                          </td>
                        )}
                        <td className="onchain-col-num">
                          {Number.isFinite(row.share) ? `${row.share.toFixed(2)}%` : '—'}
                        </td>
                        {hasHistoricalDeltas && (rangeId === 'custom' ? (
                          <td className="onchain-col-num">{renderDeltaCell(row, isLoadingCustom)}</td>
                        ) : (
                          <>
                            <td className="onchain-col-num">
                              {renderDeltaCell(periodMaps?.d1?.get(row.address.toLowerCase()), periodLoading.d1)}
                            </td>
                            <td className="onchain-col-num">
                              {renderDeltaCell(periodMaps?.d7?.get(row.address.toLowerCase()), periodLoading.d7)}
                            </td>
                            <td className="onchain-col-num">
                              {renderDeltaCell(periodMaps?.d30?.get(row.address.toLowerCase()), periodLoading.d30)}
                            </td>
                          </>
                        ))}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {exits.length > 0 && (
            <div className="onchain-exits">
              <span>Dropped out of Top {rows.length} since {activePastSnapshot.snapshotDate}:</span>
              {exits.slice(0, 5).map((item) => (
                <a
                  key={item.address}
                  href={chainInfo.addressUrl(item.address)}
                  target="_blank"
                  rel="noreferrer"
                  className="onchain-exit-link"
                >
                  {shortenAddress(item.address)} ({formatTokenAmount(item.balance)})
                </a>
              ))}
            </div>
          )}

          <div className="table-footer">
            <span>
              As of {activeEndSnapshot.snapshotDate}
              {activeEndSnapshot.contractAddress && ` · Contract ${shortenAddress(activeEndSnapshot.contractAddress)}`}
              {labeledCount > 0 && ` · ${labeledCount} labeled`}
            </span>
            <span className="footer-source">
              Source <strong>{SOURCE_LABELS[dataSource] || 'Live API'}</strong>
              {hasCommunityLabelDataset(activeChainId) && labelData.count > 0 && (
                <> · Labels <strong>etherscan-labels ({labelData.count.toLocaleString()})</strong></>
              )}
            </span>
          </div>
        </>
      )}
    </section>
  );
}
