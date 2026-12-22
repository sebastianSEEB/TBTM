// The panel beside the chart: how each ticked indicator lines up with the stock's own moves.
const Relate = {
  SPAN: 5,
  // Levels such as an EMA follow the price by construction, so what is compared is the distance to them.
  signals(bars, I = Ind) {
    const c = bars.map(b => b.close), gap = a => c.map((x, i) => a[i] == null ? null : x / a[i] - 1), roll = (f, n) => bars.map((_, i) => { if (i < n - 1) return null; let s = 0; for (let j = i - n + 1; j <= i; j++) { const v = f(bars[j]); if (v == null) return null; s += v; } return s; });
    return {
      volume: () => { const a = I.sma(bars.map(b => b.volume), 20); return bars.map((b, i) => a[i] ? b.volume / a[i] : null); },
      ema20: () => gap(I.ema(c, 20)), ema50: () => gap(I.ema(c, 50)), sma200: () => gap(I.sma(c, 200)),
      boll: () => { const b = I.bollinger(c, 20, 2); return c.map((x, i) => b.up[i] == null || b.up[i] === b.low[i] ? null : (x - b.low[i]) / (b.up[i] - b.low[i])); },
      vwap: () => gap(I.vwap(bars)), rsi: () => I.rsi(c, 14), macd: () => I.macd(c).hist.map((x, i) => x == null ? null : x / c[i]),
      insiders: () => roll(b => b.buy == null ? null : b.buy - b.sell, 20),
      forum: () => { const n = roll(b => b.posts, 5), m = roll(b => b.posts == null ? null : b.posts * b.mood, 5); return n.map((x, i) => x ? m[i] / x : null); },
    };
  },
  ranks(v) { const o = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), r = Array(v.length); for (let i = 0; i < o.length;) { let j = i; while (j < o.length && o[j][0] === o[i][0]) j++; for (let k = i; k < j; k++) r[o[k][1]] = (i + j - 1) / 2; i = j; } return r; },
  // Rank correlation, so one extreme day cannot decide it.
  corr(x, y) {
    const keep = x.map((_, i) => i).filter(i => x[i] != null && y[i] != null), n = keep.length; if (n < 3) return { r: null, n };
    const a = Relate.ranks(keep.map(i => x[i])), b = Relate.ranks(keep.map(i => y[i])), m = (n - 1) / 2; let s = 0, p = 0, q = 0;
    for (let i = 0; i < n; i++) { s += (a[i] - m) * (b[i] - m); p += (a[i] - m) ** 2; q += (b[i] - m) ** 2; } return { r: p && q ? s / Math.sqrt(p * q) : null, n };
  },
  measure(bars, signal) {
    const k = Relate.SPAN, c = bars.map(b => b.close), past = c.map((x, i) => i < k ? null : x / c[i - k] - 1), next = c.map((x, i) => i + k >= c.length ? null : c[i + k] / x - 1);
    // Neighbouring 5-bar moves overlap, so only a fifth of the bars count as separate evidence.
    const f = y => { const { r, n } = Relate.corr(signal, y), luck = 2 / Math.sqrt(Math.max(1, n / k)); return { r, n, enough: n >= 60, luck, clear: r != null && n >= 60 && Math.abs(r) > luck }; };
    return { past: f(past), next: f(next) };
  },
};
if (typeof module !== "undefined") module.exports = Relate;
else {
  const { $, el, load, save } = App; let open = load("relate", true);
  const word = m => m.r == null || !m.enough ? "too little data" : !m.clear ? "could be luck" : Math.abs(m.r) < .1 ? "very weak" : Math.abs(m.r) < .3 ? "weak" : Math.abs(m.r) < .6 ? "medium" : "strong";
  const meter = (label, m) => {
    const bar = el("span", { className: "meter" }), v = m.enough && m.r != null ? m.r : 0, fill = el("i"); fill.style.cssText = `left:${v < 0 ? 50 + v * 50 : 50}%;width:${Math.abs(v) * 50}%`; fill.className = m.clear ? (v < 0 ? "neg" : "pos") : "";
    bar.append(fill); return el("div", { className: "pair" }, el("span", { textContent: label }), el("b", { textContent: m.enough && m.r != null ? (m.r < 0 ? "−" : "+") + Math.abs(m.r).toFixed(2) : "n/a" }), bar, el("small", { textContent: word(m) }));
  };
  window.RelateUI = (bars, on, names) => {
    $("relbtn").setAttribute("aria-pressed", open); $("relate").hidden = !open; if (!open) return;
    const sig = Relate.signals(bars), rows = on.filter(k => sig[k] && !(k === "vwap" && !App.intraday())).map(k => [k, sig[k]()]).filter(([, v]) => v.some(x => x != null));
    $("relrows").replaceChildren(...(rows.length ? rows.map(([k, v]) => { const m = Relate.measure(bars, v); return el("div", { className: "rel" }, el("h3", { textContent: names[k].replace(/ \(.*| graph.*/, "") }), meter("Last 5 bars", m.past), meter("Next 5 bars", m.next)); }) : [el("p", { textContent: "Tick an indicator to see how it follows the stock." })]));
    $("relnote").textContent = `Measured on all ${bars.length.toLocaleString("en-GB")} bars of this chart. +1 moves together, −1 opposite, 0 no link. Only “next” can help you predict.`;
  };
  $("relbtn").onclick = () => { open = !open; save("relate", open); App.redraw(); };
}
