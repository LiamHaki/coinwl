import React, { useCallback, useEffect, useState } from 'react';
import { getSentimentMeta, matchEventToCandle } from './coinEvents';

const LABEL_HEIGHT = 20;
const LABEL_TOP_BASE = 10;
const LABEL_LANE_GAP = 24;
const MAX_LANES = 4;
const MAX_TITLE_CHARS = 32;

function truncateLabel(text) {
  const clean = String(text || '').trim();
  if (clean.length <= MAX_TITLE_CHARS) return clean;
  return `${clean.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`;
}

function estimateLabelWidth(text) {
  return Math.min(220, Math.max(72, text.length * 6.5 + 22));
}

function getSentimentColor(sentiment, isDark) {
  if (sentiment === 'bullish') return isDark ? '#6DD58C' : '#2E6F54';
  if (sentiment === 'bearish') return isDark ? '#F28B82' : '#B84A4A';
  return isDark ? '#9AA0A6' : '#6B7280';
}

function computeOverlayItems({ chart, series, candles, events, hostWidth, hostHeight }) {
  if (!chart || !series || !candles.length || !events.length || hostWidth <= 0 || hostHeight <= 0) {
    return [];
  }

  const timeScale = chart.timeScale();
  const plotRightEdge = Math.max(120, hostWidth - 70);
  const rawItems = [];

  for (const event of events) {
    const candle = matchEventToCandle(event, candles);
    if (!candle) continue;

    const x = timeScale.timeToCoordinate(candle.time);
    const y = series.priceToCoordinate(candle.close);
    if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < 4 || x > plotRightEdge) continue;

    const labelText = truncateLabel(event.title);
    const labelWidth = estimateLabelWidth(labelText);
    rawItems.push({
      event,
      candle,
      x,
      y: Math.max(LABEL_TOP_BASE + 8, Math.min(hostHeight - 36, y)),
      labelText,
      labelWidth,
    });
  }

  // Sort left-to-right so lane staggering avoids horizontal label collisions.
  rawItems.sort((a, b) => a.x - b.x);
  const laneRightEdges = Array(MAX_LANES).fill(-Infinity);

  return rawItems.map((item) => {
    const preferLeftAlign = item.x + item.labelWidth > plotRightEdge - 8;
    const labelLeft = preferLeftAlign
      ? Math.max(6, item.x - item.labelWidth)
      : Math.max(6, Math.min(plotRightEdge - item.labelWidth, item.x));
    const labelRight = labelLeft + item.labelWidth;

    let lane = 0;
    for (let i = 0; i < MAX_LANES; i += 1) {
      if (labelLeft > laneRightEdges[i] + 8) {
        lane = i;
        break;
      }
      if (i === MAX_LANES - 1) {
        // Pick the lane that frees earliest
        let minEdge = laneRightEdges[0];
        lane = 0;
        for (let j = 1; j < MAX_LANES; j += 1) {
          if (laneRightEdges[j] < minEdge) {
            minEdge = laneRightEdges[j];
            lane = j;
          }
        }
      }
    }

    laneRightEdges[lane] = labelRight;
    const labelY = LABEL_TOP_BASE + lane * LABEL_LANE_GAP;
    const stemTop = Math.min(item.y, labelY + LABEL_HEIGHT - 2);
    const stemBottom = Math.max(item.y, labelY + LABEL_HEIGHT - 2);

    return {
      ...item,
      lane,
      labelLeft,
      labelY,
      preferLeftAlign,
      stemTop,
      stemBottom,
    };
  });
}

export default function CoinEventsOverlay({
  chartRef,
  priceSeriesRef,
  hostRef,
  candles,
  events,
  chartRevision,
  theme,
  selectedEventId,
  hoveredEventId,
  onSelectEvent,
  onHoverEvent,
}) {
  const [layout, setLayout] = useState({ width: 0, height: 0, items: [] });

  const recompute = useCallback(() => {
    const host = hostRef.current;
    const chart = chartRef.current;
    const series = priceSeriesRef.current;
    if (!host || !chart || !series) {
      setLayout({ width: 0, height: 0, items: [] });
      return;
    }

    const width = Math.floor(host.clientWidth);
    const height = Math.floor(host.clientHeight);
    const items = computeOverlayItems({
      chart,
      series,
      candles,
      events,
      hostWidth: width,
      hostHeight: height,
    });
    setLayout({ width, height, items });
  }, [candles, chartRef, events, hostRef, priceSeriesRef]);

  useEffect(() => {
    let rafId = null;
    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        recompute();
      });
    };

    schedule();
    const chart = chartRef.current;
    const host = hostRef.current;
    const timeScale = chart?.timeScale();

    timeScale?.subscribeVisibleLogicalRangeChange(schedule);
    timeScale?.subscribeVisibleTimeRangeChange(schedule);

    const observer = typeof ResizeObserver !== 'undefined' && host
      ? new ResizeObserver(schedule)
      : null;
    if (host) observer?.observe(host);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      timeScale?.unsubscribeVisibleLogicalRangeChange(schedule);
      timeScale?.unsubscribeVisibleTimeRangeChange(schedule);
      observer?.disconnect();
    };
  }, [chartRef, chartRevision, hostRef, recompute]);

  if (!layout.items.length || layout.width <= 0 || layout.height <= 0) {
    return null;
  }

  const isDark = theme === 'dark';
  const labelBg = isDark ? 'rgba(30, 31, 32, 0.90)' : 'rgba(247, 248, 250, 0.92)';
  const labelBorder = isDark ? 'rgba(82, 86, 92, 0.7)' : 'rgba(203, 213, 225, 0.95)';
  const labelTextPrimary = isDark ? '#E3E3E3' : '#1F2937';

  // Render active item last so it sits cleanly on top of neighboring stems/labels.
  const ordered = [...layout.items].sort((a, b) => {
    const aActive = a.event.id === selectedEventId || a.event.id === hoveredEventId ? 1 : 0;
    const bActive = b.event.id === selectedEventId || b.event.id === hoveredEventId ? 1 : 0;
    return aActive - bActive;
  });

  return (
    <svg
      className="chart-events-overlay"
      width={layout.width}
      height={layout.height}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      aria-label="Project event markers"
    >
      {ordered.map((item) => {
        const { event, x, y, labelLeft, labelY, labelWidth, labelText, stemTop, stemBottom } = item;
        const isSelected = event.id === selectedEventId;
        const isHovered = event.id === hoveredEventId;
        const isActive = isSelected || isHovered;
        const color = getSentimentColor(event.sentiment, isDark);
        const sentimentMeta = getSentimentMeta(event.sentiment);
        const dashArray = event.dateOnly ? '2 4' : '4 3';

        return (
          <g
            key={event.id}
            className={`chart-event-marker ${isActive ? 'is-active' : ''}`}
          >
            <line
              x1={x}
              y1={stemTop}
              x2={x}
              y2={stemBottom}
              stroke={color}
              strokeWidth={isActive ? 1.75 : 1.15}
              strokeDasharray={dashArray}
              strokeOpacity={isActive ? 0.95 : 0.6}
            />

            <circle
              cx={x}
              cy={y}
              r={isActive ? 5.5 : 4}
              fill={color}
              stroke={isDark ? '#1E1F20' : '#FFFFFF'}
              strokeWidth={1.5}
              className="chart-event-hit"
              onMouseEnter={() => onHoverEvent(event.id)}
              onMouseLeave={() => onHoverEvent(null)}
              onClick={() => onSelectEvent(event.id)}
            >
              <title>{event.title}</title>
            </circle>

            <g
              className="chart-event-hit"
              role="button"
              tabIndex={0}
              aria-label={`Inspect event: ${event.title}`}
              onMouseEnter={() => onHoverEvent(event.id)}
              onMouseLeave={() => onHoverEvent(null)}
              onClick={() => onSelectEvent(event.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectEvent(event.id);
                }
              }}
            >
              <title>{event.title}</title>
              <rect
                x={labelLeft}
                y={labelY}
                width={labelWidth}
                height={LABEL_HEIGHT}
                rx={6}
                fill={labelBg}
                stroke={isActive ? color : labelBorder}
                strokeWidth={isActive ? 1.25 : 0.75}
              />
              <text
                x={labelLeft + 7}
                y={labelY + 13.5}
                fontSize={10.5}
                fontWeight={600}
                fill={color}
              >
                {sentimentMeta.glyph}
              </text>
              <text
                x={labelLeft + 18}
                y={labelY + 13.5}
                fontSize={11}
                fontWeight={isActive ? 700 : 600}
                fill={labelTextPrimary}
              >
                {labelText}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}
