import React, { useEffect, useMemo, useRef } from 'react';
import { ExternalLink, LoaderCircle, RefreshCw } from 'lucide-react';
import {
  EVENT_TYPES,
  formatEventTime,
  getEventTypeLabel,
  getSentimentMeta,
  matchEventToCandle,
  sanitizeEventUrl,
} from './coinEvents';

export default function CoinTimelineSection({
  coin,
  candles,
  events,
  isLoadingEvents = false,
  eventsError = '',
  activeFilter,
  onFilterChange,
  selectedEventId,
  hoveredEventId,
  onSelectEvent,
  onHoverEvent,
  onRefreshEvents,
  focusScrollNonce,
}) {
  const rowRefs = useRef(new Map());

  const availableTypes = useMemo(() => {
    const present = new Set(events.map((item) => item.type));
    return EVENT_TYPES.filter((item) => present.has(item.id));
  }, [events]);

  useEffect(() => {
    if (activeFilter !== 'all' && !availableTypes.some((item) => item.id === activeFilter)) {
      onFilterChange('all');
    }
  }, [activeFilter, availableTypes, onFilterChange]);

  useEffect(() => {
    if (!selectedEventId || !focusScrollNonce) return;
    const node = rowRefs.current.get(selectedEventId);
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedEventId, focusScrollNonce]);

  const filteredEvents = useMemo(() => {
    if (activeFilter === 'all') return events;
    return events.filter((item) => item.type === activeFilter);
  }, [activeFilter, events]);

  const inWindowMap = useMemo(() => {
    const map = new Map();
    for (const item of filteredEvents) {
      map.set(item.id, Boolean(matchEventToCandle(item, candles)));
    }
    return map;
  }, [candles, filteredEvents]);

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
          <p>
            Live news and updates for {coin.name} from Tree News. Click any row or chart label to highlight it across both views.
          </p>
        </div>

        <div className="coin-timeline-actions">
          <button
            type="button"
            className="button button-secondary timeline-action-btn"
            disabled={isLoadingEvents}
            onClick={onRefreshEvents}
          >
            <RefreshCw size={15} className={isLoadingEvents ? 'is-spinning' : ''} />
            <span>{isLoadingEvents ? 'Loading…' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {eventsError && (
        <div className="timeline-status-banner is-error" role="alert">
          <span>{eventsError}</span>
        </div>
      )}

      {availableTypes.length > 0 && (
        <div className="timeline-filter-bar" role="group" aria-label="Filter events by type">
          <button
            type="button"
            className={`timeline-filter-button ${activeFilter === 'all' ? 'is-active' : ''}`}
            aria-pressed={activeFilter === 'all'}
            onClick={() => onFilterChange('all')}
          >
            All
          </button>
          {availableTypes.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`timeline-filter-button ${activeFilter === item.id ? 'is-active' : ''}`}
              aria-pressed={activeFilter === item.id}
              onClick={() => onFilterChange(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {events.length === 0 ? (
        <div className="timeline-empty-state">
          {isLoadingEvents ? (
            <p>
              <LoaderCircle className="is-spinning" size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Loading live news from Tree News…
            </p>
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
                <th scope="col" className="timeline-col-type">Type</th>
              </tr>
            </thead>
            <tbody>
              {filteredEvents.map((event) => {
                const sentimentMeta = getSentimentMeta(event.sentiment);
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

                    <td className="timeline-cell-type">
                      <span className="timeline-type-label">{getEventTypeLabel(event.type)}</span>
                      {event.sourceLabel && (
                        <span className="timeline-time-note">{event.sourceLabel}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {events.length > 0 && (
        <div className="table-footer">
          <span>
            Showing <strong>{filteredEvents.length}</strong> of <strong>{events.length}</strong> event{events.length === 1 ? '' : 's'}
          </span>
          <span className="footer-source">
            <span className="status-dot" /> Live feed via <strong>Tree News</strong>
          </span>
        </div>
      )}
    </section>
  );
}
