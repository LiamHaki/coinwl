function formatFootprintVol(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return `${Math.round(n)}`;
}

function formatFootprintDelta(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '';
  const sign = n < 0 ? '-' : (n > 0 ? '+' : '');
  return `${sign}${formatFootprintVol(Math.abs(n))}`;
}

/**
 * lightweight-charts v5 zoom-aware Sub-candle Footprint primitive.
 * - Zoomed out (barSpacing < 46px): draws only clean POC amber lines per candle.
 * - Zoomed in (barSpacing >= 46px): draws grouped Sell | Buy bars, POC border,
 *   imbalance highlights, numeric cell labels, and candle Delta below the wick.
 */
export class FootprintPrimitive {
  constructor(profiles = [], options = {}) {
    this._profiles = Array.isArray(profiles) ? profiles : [];
    this._isDark = options.isDark !== false;
    this._chart = null;
    this._series = null;
    this._renderProfiles = [];
    this._barSpacing = 12;

    this._renderer = {
      draw: (target) => {
        const items = this._renderProfiles;
        if (!items.length) return;
        const isDark = this._isDark;
        const barSpacing = this._barSpacing;

        target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr }) => {
          const paneW = bitmapSize.width;
          const paneH = bitmapSize.height;
          ctx.save();

          // Compact POC-only mode when zoomed out so candles stay clean
          if (barSpacing < 46) {
            const halfW = Math.max(2, Math.min(14, barSpacing * 0.38)) * hpr;
            ctx.lineWidth = Math.max(1.5, 1.8 * vpr);
            ctx.strokeStyle = isDark ? 'rgba(245, 158, 11, 0.85)' : 'rgba(217, 119, 6, 0.85)';
            for (let i = 0; i < items.length; i += 1) {
              const p = items[i];
              const x = p.x * hpr;
              if (x < -halfW || x > paneW + halfW) continue;
              const poc = p.rows[p.pocIndex];
              if (!poc) continue;
              const yMid = ((poc.yTop + poc.yBottom) / 2) * vpr;
              if (yMid < -4 || yMid > paneH + 4) continue;
              ctx.beginPath();
              ctx.moveTo(x - halfW, yMid);
              ctx.lineTo(x + halfW, yMid);
              ctx.stroke();
            }
            ctx.restore();
            return;
          }

          // Full Footprint table mode when zoomed in
          const boxW = Math.min(barSpacing * 0.92, 122) * hpr;
          const halfBoxW = boxW / 2;
          const showText = barSpacing >= 56;
          const showDelta = barSpacing >= 50;
          const scaleRatio = Math.min(hpr, vpr);

          for (let i = 0; i < items.length; i += 1) {
            const p = items[i];
            const xCenter = p.x * hpr;
            if (xCenter + halfBoxW < 0 || xCenter - halfBoxW > paneW) continue;

            const leftX = xCenter - halfBoxW;
            const maxRowTotal = p.maxRowTotal || 1;
            let lowestY = -Infinity;

            // Subtle backing panel per candle footprint
            let topBound = Infinity;
            for (let r = 0; r < p.rows.length; r += 1) {
              const row = p.rows[r];
              const y0 = Math.min(row.yTop, row.yBottom) * vpr;
              const y1 = Math.max(row.yTop, row.yBottom) * vpr;
              if (y0 < topBound) topBound = y0;
              if (y1 > lowestY) lowestY = y1;
            }
            if (!Number.isFinite(topBound) || !Number.isFinite(lowestY) || lowestY <= topBound) continue;

            ctx.fillStyle = isDark ? 'rgba(20, 22, 24, 0.72)' : 'rgba(248, 250, 252, 0.80)';
            ctx.fillRect(leftX, topBound, boxW, lowestY - topBound);

            // Center divider line between Sell (left) and Buy (right)
            ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.14)';
            ctx.lineWidth = Math.max(1, 1 * hpr);
            ctx.beginPath();
            ctx.moveTo(xCenter, topBound);
            ctx.lineTo(xCenter, lowestY);
            ctx.stroke();

            for (let r = 0; r < p.rows.length; r += 1) {
              const row = p.rows[r];
              const yTop = Math.min(row.yTop, row.yBottom) * vpr;
              const yBottom = Math.max(row.yTop, row.yBottom) * vpr;
              const rowH = yBottom - yTop;
              if (rowH < 1 || yBottom < 0 || yTop > paneH) continue;

              const sellRatio = Math.min(1, row.sell / maxRowTotal);
              const buyRatio = Math.min(1, row.buy / maxRowTotal);

              // Left side: Sell (Market Sell hitting Bid)
              if (row.sell > 0) {
                const sw = Math.max(2 * hpr, sellRatio * halfBoxW);
                const alpha = row.sellImbalance ? 0.52 : (0.14 + sellRatio * 0.24);
                ctx.fillStyle = `rgba(239, 68, 68, ${alpha.toFixed(3)})`;
                ctx.fillRect(xCenter - sw, yTop + 0.5 * vpr, sw, Math.max(1, rowH - 1 * vpr));
              }

              // Right side: Buy (Market Buy lifting Ask)
              if (row.buy > 0) {
                const bw = Math.max(2 * hpr, buyRatio * halfBoxW);
                const alpha = row.buyImbalance ? 0.52 : (0.14 + buyRatio * 0.24);
                ctx.fillStyle = `rgba(34, 197, 94, ${alpha.toFixed(3)})`;
                ctx.fillRect(xCenter, yTop + 0.5 * vpr, bw, Math.max(1, rowH - 1 * vpr));
              }

              // POC row outline
              if (row.isPoc) {
                ctx.strokeStyle = isDark ? 'rgba(250, 204, 21, 0.90)' : 'rgba(217, 119, 6, 0.90)';
                ctx.lineWidth = Math.max(1.2, 1.4 * scaleRatio);
                ctx.strokeRect(leftX + 0.5, yTop + 0.5, boxW - 1, Math.max(1, rowH - 1));
              }

              // Numeric Sell | Buy labels when row is tall enough
              if (showText && (rowH / vpr) >= 11) {
                const fontSize = Math.max(8, Math.min(10, Math.floor((rowH / vpr) * 0.72))) * scaleRatio;
                const yMid = yTop + rowH / 2;
                ctx.textBaseline = 'middle';

                if (p.hasBuySellSplit) {
                  // Sell text (left-aligned to center divider)
                  ctx.font = `${row.sellImbalance ? '700' : '500'} ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
                  ctx.textAlign = 'right';
                  ctx.fillStyle = row.sellImbalance
                    ? (isDark ? '#fecaca' : '#991b1b')
                    : (isDark ? 'rgba(241, 245, 249, 0.82)' : 'rgba(15, 23, 42, 0.78)');
                  ctx.fillText(formatFootprintVol(row.sell), xCenter - 3 * hpr, yMid);

                  // Buy text (right-aligned from center divider)
                  ctx.font = `${row.buyImbalance ? '700' : '500'} ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
                  ctx.textAlign = 'left';
                  ctx.fillStyle = row.buyImbalance
                    ? (isDark ? '#bbf7d0' : '#166534')
                    : (isDark ? 'rgba(241, 245, 249, 0.82)' : 'rgba(15, 23, 42, 0.78)');
                  ctx.fillText(formatFootprintVol(row.buy), xCenter + 3 * hpr, yMid);
                } else {
                  ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
                  ctx.textAlign = 'center';
                  ctx.fillStyle = isDark ? 'rgba(241, 245, 249, 0.85)' : 'rgba(15, 23, 42, 0.85)';
                  ctx.fillText(formatFootprintVol(row.total), xCenter, yMid);
                }
              }
            }

            // Delta summary badge just beneath candle low
            if (showDelta && p.hasBuySellSplit) {
              const deltaText = formatFootprintDelta(p.delta);
              const dFont = Math.max(9, Math.round(9.5 * scaleRatio));
              ctx.font = `700 ${dFont}px "Plus Jakarta Sans", system-ui, sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'top';
              const yDelta = lowestY + 3 * vpr;
              if (yDelta + dFont < paneH) {
                ctx.fillStyle = p.delta >= 0
                  ? (isDark ? '#6DD58C' : '#15803d')
                  : (isDark ? '#F28B82' : '#b91c1c');
                ctx.fillText(deltaText, xCenter, yDelta);
              }
            }
          }

          ctx.restore();
        });
      },
    };

    this._paneView = {
      zOrder: () => 'top',
      renderer: () => this._renderer,
    };
    this._paneViews = [this._paneView];
  }

  attached({ chart, series }) {
    this._chart = chart;
    this._series = series;
    this.updateAllViews();
  }

  detached() {
    this._chart = null;
    this._series = null;
    this._renderProfiles = [];
  }

  updateAllViews() {
    if (!this._chart || !this._series || !this._profiles.length) {
      this._renderProfiles = [];
      return;
    }

    const timeScale = this._chart.timeScale();
    const mapped = [];
    for (let i = 0; i < this._profiles.length; i += 1) {
      const p = this._profiles[i];
      const x = timeScale.timeToCoordinate(p.time);
      if (x === null || !Number.isFinite(x)) continue;

      const mappedRows = [];
      let maxRowTotal = 0;
      for (let r = 0; r < p.rows.length; r += 1) {
        const row = p.rows[r];
        const yTop = this._series.priceToCoordinate(row.priceHigh);
        const yBottom = this._series.priceToCoordinate(row.priceLow);
        if (yTop === null || yBottom === null || !Number.isFinite(yTop) || !Number.isFinite(yBottom)) {
          continue;
        }
        if (row.total > maxRowTotal) maxRowTotal = row.total;
        mappedRows.push({
          ...row,
          yTop,
          yBottom,
        });
      }
      if (!mappedRows.length) continue;
      mapped.push({
        x,
        delta: p.delta,
        hasBuySellSplit: p.hasBuySellSplit,
        pocIndex: p.pocIndex,
        maxRowTotal,
        rows: mappedRows,
      });
    }

    let spacing = Number(timeScale.options?.()?.barSpacing) || 12;
    if (mapped.length >= 2) {
      let minDiff = Infinity;
      for (let i = 1; i < mapped.length; i += 1) {
        const diff = Math.abs(mapped[i].x - mapped[i - 1].x);
        if (diff > 1 && diff < minDiff) minDiff = diff;
      }
      if (Number.isFinite(minDiff)) spacing = minDiff;
    }

    this._barSpacing = spacing;
    this._renderProfiles = mapped;
  }

  paneViews() {
    return this._paneViews;
  }
}
