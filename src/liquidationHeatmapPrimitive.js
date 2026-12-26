function getHeatColor(intensity, isDark) {
  const t = Math.min(1, Math.max(0, Number(intensity) || 0));
  if (t >= 0.78) {
    return isDark ? 'rgba(250, 204, 21, 0.30)' : 'rgba(234, 179, 8, 0.28)';
  }
  if (t >= 0.55) {
    return isDark ? 'rgba(45, 212, 191, 0.22)' : 'rgba(13, 148, 136, 0.20)';
  }
  if (t >= 0.35) {
    return isDark ? 'rgba(56, 189, 248, 0.16)' : 'rgba(2, 132, 199, 0.14)';
  }
  return isDark ? 'rgba(129, 140, 248, 0.12)' : 'rgba(99, 102, 241, 0.10)';
}

/**
 * lightweight-charts v5 primitive rendering estimated liquidation cluster bands
 * behind candlesticks (10x / 25x / 50x swing-OI model).
 */
export class LiquidationHeatmapPrimitive {
  constructor(bands = [], options = {}) {
    this._bands = Array.isArray(bands) ? bands : [];
    this._isDark = options.isDark !== false;
    this._chart = null;
    this._series = null;
    this._renderBands = [];

    this._renderer = {
      draw: (target) => {
        const bands = this._renderBands;
        if (!bands.length) return;
        const isDark = this._isDark;

        target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr }) => {
          const rightEdge = bitmapSize.width;
          ctx.save();
          for (let i = 0; i < bands.length; i += 1) {
            const band = bands[i];
            const xStart = Math.max(0, band.xStart * hpr);
            if (xStart >= rightEdge) continue;
            const yTop = Math.min(band.yLow, band.yHigh) * vpr;
            const yBottom = Math.max(band.yLow, band.yHigh) * vpr;
            const height = Math.max(2 * vpr, yBottom - yTop);
            ctx.fillStyle = getHeatColor(band.intensity, isDark);
            ctx.fillRect(xStart, yTop, rightEdge - xStart, height);
          }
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

  attached({ chart, series }) {
    this._chart = chart;
    this._series = series;
    this.updateAllViews();
  }

  detached() {
    this._chart = null;
    this._series = null;
    this._renderBands = [];
  }

  updateAllViews() {
    if (!this._chart || !this._series || !this._bands.length) {
      this._renderBands = [];
      return;
    }

    const timeScale = this._chart.timeScale();
    const mapped = [];
    for (let i = 0; i < this._bands.length; i += 1) {
      const b = this._bands[i];
      const yLow = this._series.priceToCoordinate(b.priceLow);
      const yHigh = this._series.priceToCoordinate(b.priceHigh);
      if (yLow === null || yHigh === null || !Number.isFinite(yLow) || !Number.isFinite(yHigh)) {
        continue;
      }
      const rawX = timeScale.timeToCoordinate(b.startTime);
      const xStart = (rawX !== null && Number.isFinite(rawX)) ? rawX : 0;
      mapped.push({
        xStart,
        yLow,
        yHigh,
        intensity: b.intensity,
      });
    }
    this._renderBands = mapped;
  }

  paneViews() {
    return this._paneViews;
  }
}
