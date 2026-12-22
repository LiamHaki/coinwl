import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FileJson,
  LoaderCircle,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  EVENT_TYPES,
  SENTIMENT_OPTIONS,
  buildGrokPrompt,
  createEventId,
  formatEventTime,
  formatInputDateValue,
  getEventTypeLabel,
  getSentimentMeta,
  matchEventToCandle,
  parseEventsJson,
  sanitizeEventUrl,
} from './coinEvents';

function ImportEventsModal({ coin, metadata, hasExisting, onClose, onImport }) {
  const [rawJson, setRawJson] = useState('');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const promptText = useMemo(() => buildGrokPrompt({ coin, metadata }), [coin, metadata]);
  const preview = useMemo(() => (rawJson.trim() ? parseEventsJson(rawJson) : null), [rawJson]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(promptText);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      // Fallback for non-secure contexts
      const el = document.createElement('textarea');
      el.value = promptText;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 1800);
    }
  };

  const canApply = Boolean(preview && preview.events.length > 0);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal event-modal event-import-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-events-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-heading">
          <div>
            <div className="eyebrow">ZERO-API WORKFLOW</div>
            <h2 id="import-events-title">Import {coin.symbol} events from Grok</h2>
          </div>
          <button type="button" className="icon-button modal-close" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-form">
          <p className="modal-description">
            Copy the prompt below, run it in Grok, then paste the returned JSON array here. Events are saved locally in your browser.
          </p>

          <div className="event-prompt-box">
            <div className="event-prompt-header">
              <span>Step 1 · Grok prompt{metadata?.website || metadata?.twitter ? ' (official links included)' : ''}</span>
              <button
                type="button"
                className="event-copy-button"
                onClick={handleCopyPrompt}
              >
                {copiedPrompt ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy prompt</>}
              </button>
            </div>
            <pre className="event-prompt-preview">{promptText}</pre>
          </div>

          <label className="field-label" htmlFor="grok-json-input">
            Step 2 · Paste JSON output
          </label>
          <textarea
            id="grok-json-input"
            className="event-textarea"
            rows={7}
            placeholder={'[\n  {\n    "date": "2026-12-21T04:47:00Z",\n    "dateOnly": false,\n    "title": "Mainnet upgrade live",\n    "content": "Concise factual summary...",\n    "url": "https://x.com/handle/status/...",\n    "type": "protocol",\n    "sentiment": "bullish"\n  }\n]'}
            value={rawJson}
            onChange={(e) => setRawJson(e.target.value)}
          />

          {preview && (
            <div className="event-parse-feedback">
              {preview.events.length > 0 ? (
                <div className="event-parse-ok">
                  <Check size={14} />
                  <span>
                    Ready to import <strong>{preview.events.length}</strong> valid event{preview.events.length === 1 ? '' : 's'}
                    {preview.errors.length > 0 ? ` (${preview.errors.length} skipped)` : ''}.
                  </span>
                </div>
              ) : null}

              {preview.events.length > 0 && (
                <ul className="event-preview-list">
                  {preview.events.slice(0, 3).map((item) => (
                    <li key={item.id}>
                      <span className={`event-glyph is-${item.sentiment}`}>
                        {getSentimentMeta(item.sentiment).glyph}
                      </span>
                      <span className="event-preview-title">
                        {item.title}
                        {item.url && <ExternalLink size={11} className="event-preview-link-icon" aria-label="Has link" />}
                      </span>
                      <span className="event-preview-type">{getEventTypeLabel(item.type)}</span>
                    </li>
                  ))}
                  {preview.events.length > 3 && (
                    <li className="event-preview-more">+{preview.events.length - 3} more</li>
                  )}
                </ul>
              )}

              {preview.errors.length > 0 && (
                <div className="form-error">
                  {preview.errors[0]}
                  {preview.errors.length > 1 ? ` (+${preview.errors.length - 1} more issues)` : ''}
                </div>
              )}
            </div>
          )}

          <div className="event-modal-actions">
            <button type="button" className="button button-secondary" onClick={onClose}>
              Cancel
            </button>
            <div className="event-modal-actions-right">
              {hasExisting && (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={!canApply}
                  onClick={() => onImport(preview.events, 'replace')}
                >
                  Replace all
                </button>
              )}
              <button
                type="button"
                className="button button-primary"
                disabled={!canApply}
                onClick={() => onImport(preview.events, 'append')}
              >
                {hasExisting ? 'Append events' : 'Import events'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function EventFormModal({ coin, initialEvent, onClose, onSave }) {
  const isEditing = Boolean(initialEvent);
  const [dateOnly, setDateOnly] = useState(Boolean(initialEvent?.dateOnly));
  const [dateValue, setDateValue] = useState(() =>
    formatInputDateValue(initialEvent?.timestamp ?? Date.now(), Boolean(initialEvent?.dateOnly)),
  );
  const [title, setTitle] = useState(initialEvent?.title || '');
  const [content, setContent] = useState(initialEvent?.content || '');
  const [url, setUrl] = useState(initialEvent?.url || '');
  const [type, setType] = useState(initialEvent?.type || 'team_news');
  const [sentiment, setSentiment] = useState(initialEvent?.sentiment || 'neutral');
  const [formError, setFormError] = useState('');

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleToggleDateOnly = (checked) => {
    setDateOnly(checked);
    const parsedMs = dateValue ? Date.parse(dateValue) : Date.now();
    const safeMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
    setDateValue(formatInputDateValue(safeMs, checked));
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setFormError('Please enter an event title.');
      return;
    }

    const trimmedUrl = url.trim();
    const safeUrl = trimmedUrl ? sanitizeEventUrl(trimmedUrl) : '';
    if (trimmedUrl && !safeUrl) {
      setFormError('Please enter a valid http:// or https:// link.');
      return;
    }

    let timestamp;
    if (dateOnly) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);
      if (!match) {
        setFormError('Please pick a valid date.');
        return;
      }
      timestamp = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0);
    } else {
      timestamp = Date.parse(dateValue);
      if (!Number.isFinite(timestamp)) {
        setFormError('Please pick a valid date and time.');
        return;
      }
    }

    onSave({
      id: initialEvent?.id || createEventId(),
      timestamp,
      dateOnly,
      title: cleanTitle,
      content: content.trim(),
      url: safeUrl,
      type,
      sentiment,
    });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal event-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-form-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-heading">
          <div>
            <div className="eyebrow">{coin.symbol} TIMELINE</div>
            <h2 id="event-form-title">{isEditing ? 'Edit event' : 'Add event'}</h2>
          </div>
          <button type="button" className="icon-button modal-close" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form className="modal-form" onSubmit={handleSubmit}>
          <div className="event-date-row">
            <div className="event-date-field">
              <label className="field-label" htmlFor="event-date-input">
                {dateOnly ? 'Date' : 'Date & time'}
              </label>
              <input
                id="event-date-input"
                type={dateOnly ? 'date' : 'datetime-local'}
                className="form-input event-input"
                value={dateValue}
                onChange={(e) => setDateValue(e.target.value)}
                required
              />
            </div>
            <label className="event-date-only-toggle">
              <input
                type="checkbox"
                checked={dateOnly}
                onChange={(e) => handleToggleDateOnly(e.target.checked)}
              />
              <span>Date only</span>
            </label>
          </div>

          <label className="field-label" htmlFor="event-title-input">Title</label>
          <input
            id="event-title-input"
            type="text"
            className="form-input event-input"
            placeholder="e.g. Mainnet v2 launch announced"
            value={title}
            maxLength={120}
            onChange={(e) => {
              setTitle(e.target.value);
              if (formError) setFormError('');
            }}
            required
          />

          <label className="field-label" htmlFor="event-content-input">
            Content <span className="optional-label">(optional summary)</span>
          </label>
          <textarea
            id="event-content-input"
            className="event-textarea"
            rows={4}
            placeholder="Summarize what happened and why it matters for the project..."
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />

          <label className="field-label" htmlFor="event-url-input">
            X / Source link <span className="optional-label">(optional)</span>
          </label>
          <input
            id="event-url-input"
            type="url"
            className="form-input event-input"
            placeholder="https://x.com/handle/status/..."
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (formError) setFormError('');
            }}
          />

          <div className="event-meta-row">
            <div>
              <label className="field-label" htmlFor="event-type-select">Type</label>
              <select
                id="event-type-select"
                className="form-input event-select"
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                {EVENT_TYPES.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </div>

            <div>
              <span className="field-label">Direction</span>
              <div className="event-sentiment-group" role="group" aria-label="Event sentiment">
                {SENTIMENT_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={`event-sentiment-button is-${option.id} ${sentiment === option.id ? 'is-active' : ''}`}
                    aria-pressed={sentiment === option.id}
                    onClick={() => setSentiment(option.id)}
                  >
                    <span>{option.glyph}</span>
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {formError && <p className="form-error">{formError}</p>}

          <div className="event-modal-actions">
            <button type="button" className="button button-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="button button-primary">
              {isEditing ? 'Save changes' : 'Add event'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function CoinTimelineSection({
  coin,
  metadata,
  candles,
  events,
  isOwner = false,
  isLoadingEvents = false,
  isGeneratingEvents = false,
  eventsError = '',
  eventsStatus = '',
  activeFilter,
  onFilterChange,
  selectedEventId,
  hoveredEventId,
  onSelectEvent,
  onHoverEvent,
  onSaveEvent,
  onDeleteEvent,
  onImportEvents,
  onGenerateEvents,
  focusScrollNonce,
}) {
  const [modalState, setModalState] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [copiedQuickPrompt, setCopiedQuickPrompt] = useState(false);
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

  const handleQuickCopyPrompt = async () => {
    const text = buildGrokPrompt({ coin, metadata });
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopiedQuickPrompt(true);
    window.setTimeout(() => setCopiedQuickPrompt(false), 1800);
  };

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
            Key updates and catalysts for {coin.name}. Click any row or chart label to highlight it across both views.
          </p>
        </div>

        {isOwner && (
          <div className="coin-timeline-actions">
            <button
              type="button"
              className="button button-primary timeline-action-btn"
              disabled={isGeneratingEvents}
              onClick={onGenerateEvents}
              title="Generate and publish timeline events via Gemini API (owner only)"
            >
              {isGeneratingEvents
                ? <><LoaderCircle className="is-spinning" size={15} /><span>Generating…</span></>
                : <><Sparkles size={15} /><span>Fetch with Gemini</span></>}
            </button>
            <button
              type="button"
              className="button button-secondary timeline-action-btn"
              onClick={() => setModalState({ mode: 'import' })}
            >
              <FileJson size={15} />
              <span>Import JSON</span>
            </button>
            <button
              type="button"
              className="button button-secondary timeline-action-btn"
              onClick={() => setModalState({ mode: 'add' })}
            >
              <Plus size={15} />
              <span>Add event</span>
            </button>
          </div>
        )}
      </div>

      {(eventsError || eventsStatus) && (
        <div
          className={`timeline-status-banner ${eventsError ? 'is-error' : 'is-success'}`}
          role={eventsError ? 'alert' : 'status'}
        >
          <span>{eventsError || eventsStatus}</span>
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
              Loading project timeline…
            </p>
          ) : isOwner ? (
            <>
              <p>
                No events published for {coin.symbol} yet. Generate them automatically with Gemini, import JSON, or add manually.
              </p>
              <div className="timeline-empty-actions">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={isGeneratingEvents}
                  onClick={onGenerateEvents}
                >
                  {isGeneratingEvents
                    ? <><LoaderCircle className="is-spinning" size={15} /><span>Generating…</span></>
                    : <><Sparkles size={15} /><span>Fetch with Gemini</span></>}
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={handleQuickCopyPrompt}
                >
                  {copiedQuickPrompt ? <><Check size={15} /> Prompt copied</> : <><Copy size={15} /> Copy prompt</>}
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setModalState({ mode: 'add' })}
                >
                  <Plus size={15} />
                  <span>Add manually</span>
                </button>
              </div>
            </>
          ) : (
            <p>No project timeline events have been published for {coin.symbol} yet.</p>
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
                const isConfirmingDelete = confirmDeleteId === event.id;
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
                      {event.dateOnly && <span className="timeline-time-note">Date only</span>}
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
                      {isOwner && (
                        <div
                          className="timeline-row-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className="timeline-icon-action"
                            title="Edit event"
                            aria-label={`Edit ${event.title}`}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setModalState({ mode: 'edit', event });
                            }}
                          >
                            <Pencil size={14} />
                          </button>
                          {isConfirmingDelete ? (
                            <button
                              type="button"
                              className="timeline-confirm-delete"
                              onClick={() => {
                                onDeleteEvent(event.id);
                                setConfirmDeleteId(null);
                              }}
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="timeline-icon-action is-danger"
                              title="Delete event"
                              aria-label={`Delete ${event.title}`}
                              onClick={() => setConfirmDeleteId(event.id)}
                              onBlur={() => {
                                window.setTimeout(() => {
                                  setConfirmDeleteId((current) => (current === event.id ? null : current));
                                }, 150);
                              }}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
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
            Shared via Supabase · Owner-curated
          </span>
        </div>
      )}

      {isOwner && modalState?.mode === 'import' && (
        <ImportEventsModal
          coin={coin}
          metadata={metadata}
          hasExisting={events.length > 0}
          onClose={() => setModalState(null)}
          onImport={(imported, strategy) => {
            onImportEvents(imported, strategy);
            setModalState(null);
          }}
        />
      )}

      {isOwner && (modalState?.mode === 'add' || modalState?.mode === 'edit') && (
        <EventFormModal
          coin={coin}
          initialEvent={modalState.mode === 'edit' ? modalState.event : null}
          onClose={() => setModalState(null)}
          onSave={(eventItem) => {
            onSaveEvent(eventItem);
            setModalState(null);
          }}
        />
      )}
    </section>
  );
}
