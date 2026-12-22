// Each function takes bars {time,open,high,low,close,volume} and returns arrays aligned
// with them, holding null until there is enough history.
const Ind = {
  sma(v, n) { let s = 0; return v.map((x, i) => { s += x; if (i >= n) s -= v[i - n]; return i >= n - 1 ? s / n : null; }); },
  ema(v, n) {
    const k = 2 / (n + 1), out = []; let e = null, sum = 0, seen = 0;
    for (const x of v) {
      if (x == null) { out.push(null); continue; }
      seen++;
      if (seen < n) { sum += x; out.push(null); continue; }
      e = seen === n ? (sum + x) / n : x * k + e * (1 - k);
      out.push(e);
    }
    return out;
  },
  bollinger(v, n, mult) {
    const mid = Ind.sma(v, n), up = [], low = [];
    v.forEach((_, i) => {
      if (mid[i] == null) { up.push(null); low.push(null); return; }
      let q = 0; for (let j = i - n + 1; j <= i; j++) q += (v[j] - mid[i]) ** 2;
      const d = mult * Math.sqrt(q / n); up.push(mid[i] + d); low.push(mid[i] - d);
    });
    return { up, low };
  },
  rsi(v, n) { // Wilder smoothing
    const out = [null]; let g = 0, l = 0;
    for (let i = 1; i < v.length; i++) {
      const d = v[i] - v[i - 1], a = Math.max(d, 0), b = Math.max(-d, 0);
      if (i <= n) { g += a / n; l += b / n; } else { g = (g * (n - 1) + a) / n; l = (l * (n - 1) + b) / n; }
      out.push(i < n ? null : l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l));
    }
    return out;
  },
  macd(v) {
    const a = Ind.ema(v, 12), b = Ind.ema(v, 26);
    const line = v.map((_, i) => b[i] == null ? null : a[i] - b[i]), signal = Ind.ema(line, 9);
    return { line, signal, hist: line.map((x, i) => signal[i] == null ? null : x - signal[i]) };
  },
  vwap(bars) { // restarts every day
    let day = null, pv = 0, vol = 0;
    return bars.map(b => {
      const d = Math.floor(b.time / 86400); if (d !== day) { day = d; pv = vol = 0; }
      pv += (b.high + b.low + b.close) / 3 * b.volume; vol += b.volume;
      return vol ? pv / vol : null;
    });
  },
};
if (typeof module !== "undefined") module.exports = Ind;
