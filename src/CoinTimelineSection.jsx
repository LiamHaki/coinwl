import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react';
import {
  formatEventTime,
  getEventTypeLabel,
  getSentimentMeta,
  getSourceChannelLabel,
  isSameVietnamDay,
  matchEventToCandle,
  normalizeEventType,
  sanitizeEventUrl,
} from './coinEvents';

function formatShortSourceLabel(event) {
  const raw = String(event?.sourceLabel || '').trim();
  if (raw) return raw;
  return getSourceChannelLabel(event?.sourceChannel || event?.source || 'tree_news');
}

export default function CoinTimelineSection({
  coin,
  candles,
  events,
  isLoadingEvents = false,
  eventsError = '',
  selectedEventId,
  hoveredEventId,
  onSelectEvent,
  onHoverEvent,
  onRefreshEvents,
  focusScrollNonce,
  isOwner = false,
  canUseAI = false,
  coinSources = null,
  isSavingSources = false,
  isSyncingAI = false,
  syncStatus = null,
  onDismissSyncStatus = null,
  onSaveSources = null,
  onSyncAI = null,
  hasSavedAiEvents = false,
  timelineSyncedAt = null,
  timelineEmptyNote = '',
  timelineSummary = null,
  isSummarizingTimeline = false,
  summaryError = '',
  onSummarizeAI = null,
}) {
  const rowRefs = useRef(new Map());
  const canRunAI = Boolean(isOwner || canUseAI);
  const [panelTab, setPanelTab] = useState('timeline');
  const [showSources, setShowSources] = useState(false);
  const [xHandlesInput, setXHandlesInput] = useState('');
  const [blogUrlsInput, setBlogUrlsInput] = useState('');
  const [githubUrlInput, setGithubUrlInput] = useState('');
  const [tokenomistInput, setTokenomistInput] = useState('');
  const [sourcesError, setSourcesError] = useState('');

  const COOLDOWN_MS = 6 * 60 * 60 * 1000;
  const syncedAtMs = timelineSyncedAt ? Date.parse(timelineSyncedAt) : NaN;
  const remainingCooldownMins = (
    !isOwner
    && canRunAI
    && Number.isFinite(syncedAtMs)
    && (Date.now() - syncedAtMs) < COOLDOWN_MS
  )
    ? Math.max(1, Math.ceil((COOLDOWN_MS - (Date.now() - syncedAtMs)) / 60000))
    : 0;
  const isSummaryGeneratedToday = Boolean(
    timelineSummary?.generatedAt && isSameVietnamDay(timelineSummary.generatedAt),
  );
  const isMemberSummaryLockedToday = !isOwner && canRunAI && isSummaryGeneratedToday;

  useEffect(() => {
    setPanelTab('timeline');
    setShowSources(false);
    setSourcesError('');
  }, [coin.symbol]);

  useEffect(() => {
    if (!showSources) return;
    const handles = Array.isArray(coinSources?.x_handles) ? coinSources.x_handles : [];
    const blogs = Array.isArray(coinSources?.blog_urls) ? coinSources.blog_urls : [];
    setXHandlesInput(handles.join(', '));
    setBlogUrlsInput(blogs.join('\n'));
    setGithubUrlInput(coinSources?.github_url || '');
    setTokenomistInput(coinSources?.tokenomist_slug || '');
    setSourcesError('');
  }, [showSources, coinSources]);

  useEffect(() => {
    if (!selectedEventId || !focusScrollNonce) return;
    const node = rowRefs.current.get(selectedEventId);
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedEventId, focusScrollNonce]);

  const inWindowMap = useMemo(() => {
    const map = new Map();
    for (const item of events) {
      map.set(item.id, Boolean(matchEventToCandle(item, candles)));
    }
    return map;
  }, [candles, events]);

  const handleSaveSourcesSubmit = async (event) => {
    event.preventDefault();
    if (!onSaveSources) return;
    setSourcesError('');
    try {
      await onSaveSources({
        x_handles: xHandlesInput,
        blog_urls: blogUrlsInput,
        github_url: githubUrlInput,
        tokenomist_slug: tokenomistInput,
      });
      setShowSources(false);
    } catch (err) {
      setSourcesError(err?.message || 'Unable to save sources.');
    }
  };

  const subtitle = hasSavedAiEvents || timelineSyncedAt
    ? `Curated timeline for ${coin.name}. Click any row or pin to highlight.`
    : `Live news for ${coin.name} from Tree News. Click any row or pin to highlight.`;

  const lastCheckedLabel = timelineSyncedAt
    ? new Date(timelineSyncedAt).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
    : '';

  return (
    <section className="watchlist-panel coin-timeline-panel" aria-label={`${coin.symbol} project timeline`}>
      <div className="panel-heading coin-timeline-heading">
        <div>
          <div className="panel-title-row">
            <h2>Project timeline</h2>
            <span className="timeline-count-meta">
              {events.length} {events.length === 1 ? 'event' : 'events'}
            </span>
          </div>
          <p>{subtitle}</p>
        </div>

        <div className="coin-timeline-actions">
          {isOwner && onSaveSources && (
            <button
              type="button"
              className={`button button-secondary timeline-icon-btn ${showSources ? 'is-active' : ''}`}
              title="Manage project sources (X handles, Blog/RSS, GitHub)"
              aria-label="Manage project sources"
              aria-expanded={showSources}
              onClick={() => setShowSources((current) => !current)}
            >
              <Settings2 size={14} />
            </button>
          )}
          {canRunAI && onSyncAI && (
            <button
              type="button"
              className="button button-secondary timeline-action-btn timeline-sync-btn"
              disabled={isSyncingAI || remainingCooldownMins > 0}
              title={
                remainingCooldownMins > 0
                  ? `Vừa cập nhật gần đây — thử lại sau ${remainingCooldownMins} phút (cooldown 6h)`
                  : (!isOwner
                    ? 'Update timeline (tối đa 5 lượt/ngày, cooldown 6h/coin)'
                    : 'Update timeline from X, Blog/GitHub & Tree News')
              }
              onClick={onSyncAI}
            >
              {isSyncingAI ? (
                <LoaderCircle size={13} className="is-spinning" />
              ) : (
                <Sparkles size={13} />
              )}
              <span>{isSyncingAI ? 'Updating…' : 'Update'}</span>
            </button>
          )}
          <button
            type="button"
            className={`button button-secondary ${canRunAI ? 'timeline-icon-btn' : 'timeline-action-btn'}`}
            disabled={isLoadingEvents}
            title="Refresh live Tree News"
            aria-label="Refresh timeline"
            onClick={onRefreshEvents}
          >
            <RefreshCw size={14} className={isLoadingEvents ? 'is-spinning' : ''} />
            {!canRunAI && <span>{isLoadingEvents ? 'Loading…' : 'Refresh'}</span>}
          </button>
        </div>
      </div>

      {isOwner && showSources && (
        <form className="timeline-sources-drawer" onSubmit={handleSaveSourcesSubmit}>
          <div className="timeline-sources-head">
            <span>Coin sources ({coin.symbol})</span>
            <button
              type="button"
              className="timeline-sources-close"
              aria-label="Close sources"
              onClick={() => setShowSources(false)}
            >
              <X size={14} />
            </button>
          </div>
          <label className="timeline-source-field">
            <span>X handles (project + founders)</span>
            <input
              type="text"
              value={xHandlesInput}
              onChange={(e) => setXHandlesInput(e.target.value)}
              placeholder="HyperliquidX, chameleon_jeff"
            />
          </label>
          <label className="timeline-source-field">
            <span>Blog / RSS URLs (one per line)</span>
            <textarea
              rows={2}
              value={blogUrlsInput}
              onChange={(e) => setBlogUrlsInput(e.target.value)}
              placeholder="https://medium.com/@project&#10;https://project.substack.com"
            />
          </label>
          <label className="timeline-source-field">
            <span>GitHub repo URL</span>
            <input
              type="url"
              value={githubUrlInput}
              onChange={(e) => setGithubUrlInput(e.target.value)}
              placeholder="https://github.com/org/repo"
            />
          </label>
          <label className="timeline-source-field">
            <span>Tokenomist slug (optional)</span>
            <input
              type="text"
              value={tokenomistInput}
              onChange={(e) => setTokenomistInput(e.target.value)}
              placeholder="arbitrum"
            />
          </label>
          {sourcesError && (
            <p className="timeline-sources-error" role="alert">{sourcesError}</p>
          )}
          <div className="timeline-sources-footer">
            <button
              type="button"
              className="button button-secondary timeline-action-btn"
              onClick={() => setShowSources(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="button button-primary timeline-action-btn"
              disabled={isSavingSources}
            >
              {isSavingSources ? 'Saving…' : 'Save sources'}
            </button>
          </div>
        </form>
      )}

      {syncStatus && (
        <div
          className={`timeline-status-banner timeline-sync-banner ${syncStatus.tone === 'error' ? 'is-error' : ''}`}
          role="status"
        >
          <div className="timeline-sync-banner-copy">
            <span>{syncStatus.message}</span>
            {Array.isArray(syncStatus.warnings) && syncStatus.warnings.length > 0 && (
              <small>{syncStatus.warnings[0]}</small>
            )}
          </div>
          {onDismissSyncStatus && (
            <button
              type="button"
              className="timeline-sources-close"
              aria-label="Dismiss sync status"
              onClick={onDismissSyncStatus}
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}

      <div className="timeline-subtabs" role="tablist" aria-label="Project timeline views">
        <button
          type="button"
          role="tab"
          aria-selected={panelTab === 'timeline'}
          className={`timeline-subtab ${panelTab === 'timeline' ? 'is-active' : ''}`}
          onClick={() => setPanelTab('timeline')}
        >
          Timeline <span>{events.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={panelTab === 'summary'}
          className={`timeline-subtab ${panelTab === 'summary' ? 'is-active' : ''}`}
          onClick={() => setPanelTab('summary')}
        >
          <Sparkles size={12} /> Summary
        </button>
      </div>

      {eventsError && (
        <div className="timeline-status-banner is-error" role="alert">
          <span>{eventsError}</span>
        </div>
      )}

      {panelTab === 'summary' ? (
        <div className="timeline-summary-pane" role="tabpanel">
          {summaryError && (
            <div className="timeline-status-banner is-error" role="alert">
              <span>{summaryError}</span>
            </div>
          )}

          {!timelineSummary?.summary ? (
            canRunAI && onSummarizeAI ? (
              <div className="timeline-empty-state timeline-summary-cta">
                <p className="timeline-empty-headline">Phân tích tổng hợp (Summary)</p>
                <p className="timeline-empty-note">
                  Gemini tổng hợp dữ liệu hiện có của {coin.symbol} (Catalysts 30D · Dòng tiền &amp; Phái sinh · Phân tích kỹ thuật) bằng tiếng Việt và lưu lên hệ thống để mọi người cùng xem.
                </p>
                <button
                  type="button"
                  className="button button-primary timeline-action-btn timeline-sync-btn"
                  disabled={isSummarizingTimeline}
                  onClick={onSummarizeAI}
                >
                  {isSummarizingTimeline ? (
                    <LoaderCircle size={13} className="is-spinning" />
                  ) : (
                    <Sparkles size={13} />
                  )}
                  <span>{isSummarizingTimeline ? 'Đang phân tích…' : 'Tạo Summary'}</span>
                </button>
              </div>
            ) : (
              <div className="timeline-empty-state timeline-summary-cta">
                <p className="timeline-empty-headline">Chưa có bản Summary cho {coin.symbol}</p>
                <p className="timeline-empty-note">
                  Bản phân tích tổng hợp chưa được tạo cho đồng coin này.
                </p>
              </div>
            )
          ) : (() => {
            const s = timelineSummary.summary;
            const sections = s.sections || {};
            const sectionDefs = [
              { key: 'catalysts', title: 'Catalysts & Cơ bản (30D)', items: sections.catalysts || [] },
              { key: 'orderFlow', title: 'Dòng tiền & Phái sinh', items: sections.orderFlow || [] },
              { key: 'wyckoff', title: 'Phân tích kỹ thuật', items: sections.wyckoff || [] },
            ].filter((sec) => Array.isArray(sec.items) && sec.items.length > 0);
            const fallbackBullets = !sectionDefs.length && Array.isArray(s.bullets) ? s.bullets : [];

            return (
              <div className="timeline-summary-card">
                <div className="timeline-summary-top">
                  <div className="timeline-summary-badges">
                    <span className={`timeline-outlook-badge is-${s.outlook}`}>
                      {s.outlook.charAt(0).toUpperCase() + s.outlook.slice(1)}
                    </span>
                    <span className="timeline-count-meta">
                      {timelineSummary.eventCount} tin · Full Brief
                    </span>
                  </div>
                  {canRunAI && onSummarizeAI && (
                    <button
                      type="button"
                      className="button button-secondary timeline-action-btn timeline-sync-btn"
                      disabled={isSummarizingTimeline || isMemberSummaryLockedToday}
                      title={
                        isMemberSummaryLockedToday
                          ? 'Mỗi coin chỉ tạo Summary 1 lần/ngày. Quay lại vào ngày mai.'
                          : 'Tạo lại bản Summary mới (ghi đè bản cũ)'
                      }
                      onClick={onSummarizeAI}
                    >
                      {isSummarizingTimeline ? (
                        <LoaderCircle size={12} className="is-spinning" />
                      ) : (
                        <RefreshCw size={12} />
                      )}
                      <span>
                        {isSummarizingTimeline
                          ? 'Đang cập nhật…'
                          : (isMemberSummaryLockedToday ? 'Đã tạo hôm nay' : 'Tạo lại')}
                      </span>
                    </button>
                  )}
                </div>

                {s.headline && (
                  <p className="timeline-summary-headline">{s.headline}</p>
                )}

                {s.positioning && (
                  <p className="timeline-summary-positioning">{s.positioning}</p>
                )}

                {sectionDefs.map((sec) => (
                  <div key={sec.key} className="timeline-summary-section">
                    <h3 className="timeline-summary-section-title">{sec.title}</h3>
                    <ul className="timeline-summary-bullets">
                      {sec.items.map((bullet, idx) => (
                        <li key={idx}>{bullet}</li>
                      ))}
                    </ul>
                  </div>
                ))}

                {fallbackBullets.length > 0 && (
                  <ul className="timeline-summary-bullets">
                    {fallbackBullets.map((bullet, idx) => (
                      <li key={idx}>{bullet}</li>
                    ))}
                  </ul>
                )}

                {s.riskNote && (
                  <div className="timeline-summary-risk">
                    <strong>Rủi ro / Lưu ý:</strong> {s.riskNote}
                  </div>
                )}

                <div className="timeline-summary-meta">
                  Cập nhật {new Date(timelineSummary.generatedAt).toLocaleString('vi-VN', {
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  })} · {timelineSummary.model}
                </div>
              </div>
            );
          })()}
        </div>
      ) : events.length === 0 ? (
        <div className="timeline-empty-state">
          {isLoadingEvents ? (
            <p>
              <LoaderCircle className="is-spinning" size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Loading live news from Tree News…
            </p>
          ) : timelineSyncedAt ? (
            <>
              <p className="timeline-empty-headline">No major updates in the last 30 days</p>
              <p className="timeline-empty-note">
                {timelineEmptyNote || 'Checked tracked sources — no notable product, tokenomics, or exchange catalysts found.'}
              </p>
              {lastCheckedLabel && (
                <span className="timeline-empty-meta">Last AI check: {lastCheckedLabel}</span>
              )}
            </>
          ) : (
            <>
              <p>No recent Tree News items found for {coin.symbol}.</p>
              <div className="timeline-empty-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={onRefreshEvents}
                >
                  <RefreshCw size={15} />
                  <span>Refresh</span>
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="timeline-table-wrap">
          <table className="timeline-table">
            <thead>
              <tr>
                <th scope="col" className="timeline-col-time">Time</th>
                <th scope="col" className="timeline-col-event">Event</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => {
                const sentimentMeta = getSentimentMeta(event.sentiment);
                const normalizedType = normalizeEventType(event.type);
                const typeLabel = getEventTypeLabel(normalizedType);
                const sourceTag = formatShortSourceLabel(event);
                const isSelected = event.id === selectedEventId;
                const isHovered = event.id === hoveredEventId;
                const isInWindow = inWindowMap.get(event.id);
                const safeUrl = sanitizeEventUrl(event.url);

                return (
                  <tr
                    key={event.id}
                    ref={(node) => {
                      if (node) rowRefs.current.set(event.id, node);
                      else rowRefs.current.delete(event.id);
                    }}
                    className={`timeline-row ${isSelected ? 'is-selected' : ''} ${isHovered ? 'is-hovered' : ''} ${!isInWindow ? 'is-outside-window' : ''}`}
                    onMouseEnter={() => onHoverEvent(event.id)}
                    onMouseLeave={() => onHoverEvent(null)}
                    onClick={() => onSelectEvent(event.id)}
                  >
                    <td className="timeline-cell-time">
                      <span className="timeline-time-value">{formatEventTime(event)}</span>
                      <span className={`timeline-cat-badge is-${normalizedType}`}>
                        {typeLabel}
                      </span>
                      {sourceTag && (
                        <span className="timeline-source-tag" title={sourceTag}>
                          {sourceTag}
                        </span>
                      )}
                    </td>

                    <td className="timeline-cell-event">
                      <div className="timeline-event-head">
                        <span
                          className={`event-glyph is-${event.sentiment}`}
                          title={sentimentMeta.label}
                          aria-label={sentimentMeta.label}
                        >
                          {sentimentMeta.glyph}
                        </span>
                        {safeUrl ? (
                          <a
                            className="timeline-event-title timeline-event-title-link"
                            href={safeUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span>{event.title}</span>
                            <ExternalLink size={12} className="timeline-event-link-icon" aria-hidden="true" />
                          </a>
                        ) : (
                          <span className="timeline-event-title">{event.title}</span>
                        )}
                      </div>
                      {event.content && (
                        <p className="timeline-event-content">{event.content}</p>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
