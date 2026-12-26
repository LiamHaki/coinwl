/**
 * Custom lightweight-charts v5 series primitive that fills the Ichimoku Kumo Cloud
 * behind candlesticks, handling Kumo Twists (Senkou A / B crossovers) cleanly.
 */
export class IchimokuCloudPrimitive {
  constructor(cloudPoints = [], options = {}) {
    this._cloudPoints = Array.isArray(cloudPoints) ? cloudPoints : [];
    this._bullishFill = options.bullishFill || 'rgba(34, 197, 94, 0.16)';
    this._bearishFill = options.bearishFill || 'rgba(239, 68, 68, 0.16)';
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
    this._renderPoints = [];

    this._renderer = {
      draw: (target) => {
        const pts = this._renderPoints;
        if (pts.length < 2) return;
        const bullishFill = this._bullishFill;
        const bearishFill = this._bearishFill;

        target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr }) => {
          ctx.save();
          for (let i = 0; i < pts.length - 1; i += 1) {
            const p0 = pts[i];
            const p1 = pts[i + 1];
            const x0 = p0.x * hpr;
            const x1 = p1.x * hpr;
            const yA0 = p0.yA * vpr;
            const yB0 = p0.yB * vpr;
            const yA1 = p1.yA * vpr;
            const yB1 = p1.yB * vpr;

            const d0 = p0.senkouA - p0.senkouB;
            const d1 = p1.senkouA - p1.senkouB;

            if ((d0 >= 0 && d1 >= 0) || (d0 <= 0 && d1 <= 0)) {
              const isBullish = d0 > 0 || (d0 === 0 && d1 >= 0);
              ctx.fillStyle = isBullish ? bullishFill : bearishFill;
              ctx.beginPath();
              ctx.moveTo(x0, yA0);
              ctx.lineTo(x1, yA1);
              ctx.lineTo(x1, yB1);
              ctx.lineTo(x0, yB0);
              ctx.closePath();
              ctx.fill();
            } else {
              // Kumo Twist: interpolate exact crossing point so colors switch smoothly
              const denom = Math.abs(d0) + Math.abs(d1);
              const t = denom > 0 ? Math.abs(d0) / denom : 0.5;
              const xm = x0 + (x1 - x0) * t;
              const ym = yA0 + (yA1 - yA0) * t;

              ctx.fillStyle = d0 >= 0 ? bullishFill : bearishFill;
              ctx.beginPath();
              ctx.moveTo(x0, yA0);
              ctx.lineTo(xm, ym);
              ctx.lineTo(x0, yB0);
              ctx.closePath();
              ctx.fill();

              ctx.fillStyle = d1 >= 0 ? bullishFill : bearishFill;
              ctx.beginPath();
              ctx.moveTo(xm, ym);
              ctx.lineTo(x1, yA1);
              ctx.lineTo(x1, yB1);
              ctx.closePath();
              ctx.fill();
            }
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

  attached({ chart, series, requestUpdate }) {
    this._chart = chart;
    this._series = series;
    this._requestUpdate = requestUpdate;
    this.updateAllViews();
  }

  detached() {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
    this._renderPoints = [];
  }

  updateAllViews() {
    if (!this._chart || !this._series || !this._cloudPoints.length) {
      this._renderPoints = [];
      return;
    }
    const timeScale = this._chart.timeScale();
    const mapped = [];
    for (let i = 0; i < this._cloudPoints.length; i += 1) {
      const pt = this._cloudPoints[i];
      const x = timeScale.timeToCoordinate(pt.time);
      const yA = this._series.priceToCoordinate(pt.senkouA);
      const yB = this._series.priceToCoordinate(pt.senkouB);
      if (
        x === null || yA === null || yB === null
        || !Number.isFinite(x) || !Number.isFinite(yA) || !Number.isFinite(yB)
      ) {
        continue;
      }
      mapped.push({
        x,
        yA,
        yB,
        senkouA: pt.senkouA,
        senkouB: pt.senkouB,
      });
    }
    this._renderPoints = mapped;
  }

  paneViews() {
    return this._paneViews;
  }
}
