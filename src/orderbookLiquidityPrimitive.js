function formatCompactUsdShort(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}

/**
 * lightweight-charts v5 primitive drawing horizontal Bid (green) / Ask (red)
 * liquidity wall bars anchored to the right edge of the main price pane.
 */
export class OrderbookLiquidityPrimitive {
  constructor(orderbook = null, options = {}) {
    this._orderbook = orderbook;
    this._isDark = options.isDark !== false;
    this._series = null;
    this._renderBars = [];
    this._topBidBar = null;
    this._topAskBar = null;

    this._renderer = {
      draw: (target) => {
        const bars = this._renderBars;
        if (!bars.length) return;
        const isDark = this._isDark;

        target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr }) => {
          const maxUsd = bars.reduce((max, b) => (b.usd > max ? b.usd : max), 0);
          if (maxUsd <= 0) return;

          const paneWidth = bitmapSize.width;
          const maxBarWidth = Math.max(40 * hpr, paneWidth * 0.17);
          const rightEdge = paneWidth;

          ctx.save();
          for (let i = 0; i < bars.length; i += 1) {
            const bar = bars[i];
            const ratio = Math.min(1, Math.max(0.03, bar.usd / maxUsd));
            const width = ratio * maxBarWidth;
            const yTop = Math.min(bar.yLow, bar.yHigh) * vpr;
            const yBottom = Math.max(bar.yLow, bar.yHigh) * vpr;
            const height = Math.max(1.5 * vpr, yBottom - yTop - 0.5 * vpr);
            const alpha = 0.14 + ratio * 0.34;
            ctx.fillStyle = bar.side === 'bid'
              ? `rgba(34, 197, 94, ${alpha.toFixed(3)})`
              : `rgba(239, 68, 68, ${alpha.toFixed(3)})`;
            ctx.fillRect(rightEdge - width, yTop, width, height);
          }

          // Label largest Bid wall and largest Ask wall cleanly
          const fontSize = Math.max(9, Math.round(10 * Math.min(hpr, vpr)));
          ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'right';

          const drawLabel = (bar, color) => {
            if (!bar) return;
            const text = formatCompactUsdShort(bar.usd);
            if (!text) return;
            const yMid = ((bar.yLow + bar.yHigh) / 2) * vpr;
            const padX = 6 * hpr;
            const metrics = ctx.measureText(text);
            const boxW = metrics.width + 8 * hpr;
            const boxH = fontSize + 4 * vpr;
            ctx.fillStyle = isDark ? 'rgba(20, 21, 22, 0.78)' : 'rgba(255, 255, 255, 0.85)';
            ctx.fillRect(rightEdge - padX - boxW, yMid - boxH / 2, boxW, boxH);
            ctx.fillStyle = color;
            ctx.fillText(text, rightEdge - padX - 4 * hpr, yMid);
          };

          drawLabel(this._topBidBar, isDark ? '#6DD58C' : '#15803d');
          drawLabel(this._topAskBar, isDark ? '#F28B82' : '#b91c1c');
          ctx.restore();
        });
      },
    };

    this._paneView = {
      zOrder: () => 'bottom',
      renderer: () => this._renderer,
    };
    this._paneViews = [this._paneView];
  }

  attached({ series }) {
    this._series = series;
    this.updateAllViews();
  }

  detached() {
    this._series = null;
    this._renderBars = [];
    this._topBidBar = null;
    this._topAskBar = null;
  }

  updateAllViews() {
    const buckets = this._orderbook?.buckets;
    if (!this._series || !Array.isArray(buckets) || !buckets.length) {
      this._renderBars = [];
      this._topBidBar = null;
      this._topAskBar = null;
      return;
    }

    const mapped = [];
    let topBid = null;
    let topAsk = null;

    for (let i = 0; i < buckets.length; i += 1) {
      const b = buckets[i];
      const yLow = this._series.priceToCoordinate(b.priceLow);
      const yHigh = this._series.priceToCoordinate(b.priceHigh);
      if (yLow === null || yHigh === null || !Number.isFinite(yLow) || !Number.isFinite(yHigh)) {
        continue;
      }
      const entry = { yLow, yHigh, side: b.side, usd: b.usd };
      mapped.push(entry);
      if (b.side === 'bid' && (!topBid || b.usd > topBid.usd)) topBid = entry;
      if (b.side === 'ask' && (!topAsk || b.usd > topAsk.usd)) topAsk = entry;
    }

    this._renderBars = mapped;
    this._topBidBar = topBid;
    this._topAskBar = topAsk;
  }

  paneViews() {
    return this._paneViews;
  }
}
