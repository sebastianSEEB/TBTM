// Trend lines, horizontal lines and Fibonacci levels, drawn as a chart plug-in.
class Drawings {
  constructor() { this.items = []; this.ghost = null; this.times = []; this.view = { zOrder: () => "top", renderer: () => ({ draw: t => this.draw(t) }) }; }
  attached({ chart, series, requestUpdate }) { this.chart = chart; this.series = series; this.update = requestUpdate; }
  detached() { this.update = null; }
  paneViews() { return [this.view]; }
  set(items, times) { this.items = items; if (times) this.times = times; this.update?.(); }
  // A saved point may fall between two bars after the bar length changes, so find its place among them.
  x(time) {
    const a = this.times; if (!a.length) return null;
    let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; a[m] < time ? lo = m + 1 : hi = m; }
    let i = lo;
    if (lo === a.length) i = a.length - 1 + (a.length > 1 ? (time - a[a.length - 1]) / (a[a.length - 1] - a[a.length - 2]) : 0);
    else if (lo > 0 && a[lo] !== time) i = lo - 1 + (time - a[lo - 1]) / (a[lo] - a[lo - 1]);
    else if (lo === 0 && time < a[0]) i = -(a[0] - time) / ((a[1] - a[0]) || 60);
    // The library rounds to whole bars, so work out the fraction from two neighbours.
    const ts = this.chart.timeScale(), f = Math.floor(i), p = ts.logicalToCoordinate(f), q = ts.logicalToCoordinate(f + 1);
    return p == null || q == null ? null : p + (q - p) * (i - f);
  }
  draw(target) {
    target.useMediaCoordinateSpace(({ context: c, mediaSize }) => {
      const css = getComputedStyle(document.documentElement), ink = Drawings.ink || css.color;
      c.font = "12px 'Schibsted Grotesk',sans-serif"; c.lineWidth = 1.5;
      for (const d of this.ghost ? [...this.items, this.ghost] : this.items) {
        c.strokeStyle = c.fillStyle = ink;
        const y = d.p.map(p => this.series.priceToCoordinate(p.price)); if (y.some(v => v == null)) continue;
        const line = (x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
        if (d.kind === "level") { line(0, y[0], mediaSize.width, y[0]); continue; }
        if (d.p.length < 2) continue;
        const x = d.p.map(p => this.x(p.time)); if (x.some(v => v == null)) continue;
        if (d.kind === "trend") { line(x[0], y[0], x[1], y[1]); for (const i of [0, 1]) { c.beginPath(); c.arc(x[i], y[i], 3, 0, 7); c.fill(); } continue; }
        const a = Math.min(...x), b = Math.max(...x, a + 60), [p0, p1] = d.p.map(p => p.price);
        for (const f of [0, .236, .382, .5, .618, .786, 1]) {
          const price = p1 + (p0 - p1) * f, yy = this.series.priceToCoordinate(price); if (yy == null) continue;
          line(a, yy, b, yy); c.fillText(`${(f * 100).toFixed(1)}%  ${this.series.priceFormatter().format(price)}`, a + 4, yy - 4);
        }
      }
    });
  }
}
