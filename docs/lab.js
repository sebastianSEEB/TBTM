// Strategy lab engine. No page code in here, so it runs in a worker and in tests.
// A rule is on or off at every bar. A combination holds the stock while its rules agree.
if (typeof importScripts === "function") importScripts("indicators.js");
const LabInd = typeof Ind !== "undefined" ? Ind : require("./indicators.js");

const Lab = {
  // Things a rule can compare. "n" is the usual setting; null means it takes none.
  OPERANDS: {
    close: ["Price", null], num: ["Number", 50], ema: ["EMA", 20], sma: ["SMA", 50], rsi: ["RSI", 14], macd: ["MACD line", null], signal: ["MACD signal", null],
    upper: ["Bollinger upper", 20], lower: ["Bollinger lower", 20], high: ["Highest high before", 20], low: ["Lowest low before", 20],
    change: ["Change in % over", 20], volume: ["Volume", null], volavg: ["Average volume", 20], vwap: ["VWAP", null],
    insider: ["Net insider buying, million NOK, over", 20], insell: ["Insider sales, million NOK, over", 20], posts: ["3-star forum posts over", 5], mood: ["3-star forum mood, -1 to 1, over", 5],
  },
  DAILY: ["insider", "insell", "posts", "mood"], // only exist on daily bars of Oslo stocks
  uses: (rule, kinds) => [rule.in, rule.out].some(c => c && (kinds.includes(c[0]) || kinds.includes(c[3]))),
  RULES: [
    { id: "p-ema20", name: "Price above EMA 20", in: ["close", 0, ">", "ema", 20] },
    { id: "ema20-50", name: "EMA 20 above EMA 50", in: ["ema", 20, ">", "ema", 50] },
    { id: "p-sma200", name: "Price above SMA 200", in: ["close", 0, ">", "sma", 200] },
    { id: "sma50-200", name: "SMA 50 above SMA 200", in: ["sma", 50, ">", "sma", 200] },
    { id: "macd", name: "MACD above its signal", in: ["macd", 0, ">", "signal", 0] },
    { id: "rsi50", name: "RSI above 50", in: ["rsi", 14, ">", "num", 50] },
    { id: "rsi70", name: "RSI not overbought (below 70)", in: ["rsi", 14, "<", "num", 70] },
    { id: "rsidip", name: "RSI dip: in below 30, out above 55", in: ["rsi", 14, "<", "num", 30], out: ["rsi", 14, ">", "num", 55] },
    { id: "bollup", name: "Bollinger breakout: in above upper, out below SMA 20", in: ["close", 0, ">", "upper", 20], out: ["close", 0, "<", "sma", 20] },
    { id: "bolldip", name: "Bollinger dip: in below lower, out above SMA 20", in: ["close", 0, "<", "lower", 20], out: ["close", 0, ">", "sma", 20] },
    { id: "break20", name: "Breakout: in above 20-bar high, out below 10-bar low", in: ["close", 0, ">", "high", 20], out: ["close", 0, "<", "low", 10] },
    { id: "mom60", name: "Up over the last 60 bars", in: ["change", 60, ">", "num", 0] },
    { id: "vol", name: "Volume above its 20-bar average", in: ["volume", 0, ">", "volavg", 20] },
    { id: "vwap", name: "Price above VWAP", in: ["close", 0, ">", "vwap", 0], intraday: true },
    { id: "insbuy", name: "Insiders bought 0.5m NOK or more, net, in 20 days", in: ["insider", 20, ">", "num", 0.5] },
    { id: "insnosell", name: "No insider sales above 0.5m NOK in 20 days", in: ["insell", 20, "<", "num", 0.5] },
    { id: "star3", name: "3-star users positive in the last 5 days", in: ["mood", 5, ">", "num", 0.3] },
  ],

  operand(bars, kind, n) {
    const c = bars.map(b => b.close), ext = (f, k) => bars.map((_, i) => { if (i < n) return null; let x = bars[i - 1][k]; for (let j = i - n; j < i - 1; j++) x = f(x, bars[j][k]); return x; });
    const sum = f => { const v = bars.map(b => f(b) ?? null); return v.map((_, i) => { if (i < n - 1 || v[i - n + 1] == null) return null; let s = 0; for (let j = i - n + 1; j <= i; j++) s += v[j]; return s; }); };
    switch (kind) {
      case "close": return c;
      case "num": return c.map(() => n);
      case "ema": return LabInd.ema(c, n);
      case "sma": return LabInd.sma(c, n);
      case "rsi": return LabInd.rsi(c, n);
      case "macd": return LabInd.macd(c).line;
      case "signal": return LabInd.macd(c).signal;
      case "upper": return LabInd.bollinger(c, n, 2).up;
      case "lower": return LabInd.bollinger(c, n, 2).low;
      case "high": return ext(Math.max, "high");
      case "low": return ext(Math.min, "low");
      case "change": return c.map((x, i) => i < n ? null : (x / c[i - n] - 1) * 100);
      case "volume": return bars.map(b => b.volume);
      case "volavg": return LabInd.sma(bars.map(b => b.volume), n);
      case "vwap": return LabInd.vwap(bars);
      case "insider": return sum(b => b.buy == null ? null : b.buy - b.sell);
      case "insell": return sum(b => b.sell);
      case "posts": return sum(b => b.posts);
      case "mood": { // weighted by posts, so one post does not count as much as fifty
        const w = sum(b => b.posts), m = sum(b => b.posts == null ? null : b.posts * b.mood); return w.map((x, i) => x == null ? null : x ? m[i] / x : 0);
      }
    }
    throw Error("Unknown indicator " + kind);
  },

  // Returns {on: 0/1 per bar, ready: first bar where every input exists}
  states(bars, rule) {
    const test = ([a, an, op, b, bn]) => { const x = Lab.operand(bars, a, an), y = Lab.operand(bars, b, bn); return i => x[i] == null || y[i] == null ? null : op === ">" ? x[i] > y[i] : x[i] < y[i]; };
    const enter = test(rule.in), leave = rule.out && test(rule.out), on = new Uint8Array(bars.length);
    let ready = -1, held = 0;
    for (let i = 0; i < bars.length; i++) {
      const e = enter(i), x = leave ? leave(i) : false;
      if (e == null || x == null) continue;
      if (ready < 0) ready = i;
      held = leave ? (held ? (x ? 0 : 1) : (e && !x ? 1 : 0)) : +e;
      on[i] = held;
    }
    return { on, ready: ready < 0 ? bars.length : ready };
  },

  count: n => { const all = 2 ** n - 1; return all + (all - n - n * (n - 1) / 2); },

  prepare(bars, rules, share) {
    const st = rules.map(r => Lab.states(bars, r)), n = bars.length;
    const mask = new Int32Array(n), gain = new Float64Array(n);
    st.forEach((s, k) => { for (let i = 0; i < n; i++) if (s.on[i]) mask[i] |= 1 << k; });
    // A signal seen at the close of bar i is traded at the open of bar i+1, never earlier.
    for (let i = 0; i < n - 1; i++) gain[i] = Math.log((i + 2 < n ? bars[i + 2].open : bars[n - 1].close) / bars[i + 1].open);
    const from = Math.max(...st.map(s => s.ready)), to = n - 1, cut = from + Math.floor((to - from) * share);
    return { mask, gain, from, cut, to };
  },

  bits(x) { let c = 0; while (x) { x &= x - 1; c++; } return c; },

  // Log result, squared sum and number of buys for one combination over one stretch.
  run(p, combo, need, a, b, cost) {
    const { mask, gain } = p, all = need === Lab.bits(combo);
    let pos = 0, s = 0, q = 0, buys = 0;
    for (let i = a; i < b; i++) {
      const m = mask[i] & combo; let on;
      if (all) on = m === combo ? 1 : 0; else { let v = m, c = 0; while (v) { v &= v - 1; c++; } on = c >= need ? 1 : 0; }
      let x = on ? gain[i] : 0;
      if (on !== pos) { x += cost; if (on) buys++; pos = on; }
      s += x; q += x * x;
    }
    if (pos) s += cost; // sell at the end
    return { s, q, buys };
  },

  hold(p, a, b, cost) { let s = 2 * cost, q = 0; for (let i = a; i < b; i++) { s += p.gain[i]; q += p.gain[i] ** 2; } return { s, q, buys: 1 }; },
  risk(r, len) { const v = r.q / len - (r.s / len) ** 2; return v > 1e-14 ? r.s / len / Math.sqrt(v) : 0; },

  search({ bars, rules, fee, rank, share = .7, minTrades = 5, keep = 25 }, progress = () => {}) {
    if (!rules.length) throw Error("Tick at least one rule.");
    const p = Lab.prepare(bars, rules, share), cost = Math.log(1 - fee / 100), len = [p.cut - p.from, p.to - p.cut];
    if (len[0] < 100 || len[1] < 40) throw Error("Too little history for these rules. Use a longer bar length or untick slow rules such as SMA 200.");
    const score = rank === "return" ? r => r.s : (r, l) => Lab.risk(r, l), total = 2 ** rules.length;
    const hold = [Lab.hold(p, p.from, p.cut, cost), Lab.hold(p, p.cut, p.to, cost)], bar = score(hold[1], len[1]);
    let top = [], floor = -Infinity, tested = 0, beat = 0, usable = 0;
    const trim = () => { top.sort((x, y) => y.score - x.score || x.size - y.size); const seen = new Set(); top = top.filter(t => { const k = t.train.s.toFixed(10) + t.train.buys + t.test.s.toFixed(10); return !seen.has(k) && seen.add(k); }).slice(0, keep * 4); floor = top.length === keep * 4 ? top[top.length - 1].score : -Infinity; };
    for (let combo = 1; combo < total; combo++) {
      const size = Lab.bits(combo);
      for (const need of size > 2 ? [size, (size >> 1) + 1] : [size]) {
        tested++;
        const train = Lab.run(p, combo, need, p.from, p.cut, cost); if (train.buys < minTrades) continue;
        const test = Lab.run(p, combo, need, p.cut, p.to, cost); usable++;
        if (score(test, len[1]) > bar) beat++;
        const sc = score(train, len[0]);
        if (sc >= floor) { top.push({ combo, need, size, train, test, score: sc }); if (top.length > keep * 40) trim(); }
      }
      if ((combo & 2047) === 0) progress(combo / total);
    }
    trim(); top = top.slice(0, keep);
    const pc = s => (Math.exp(s) - 1) * 100;
    return {
      tested, usable, beatAll: usable ? beat / usable : 0, beatTop: top.filter(t => score(t.test, len[1]) > bar).length,
      span: [p.from, p.cut, p.to].map(i => bars[Math.min(i + 1, bars.length - 1)].time), hold: hold.map(h => pc(h.s)),
      top: top.map(t => ({ ids: rules.filter((_, k) => t.combo >> k & 1).map(r => r.id), need: t.need, train: pc(t.train.s), test: pc(t.test.s), buys: [t.train.buys, t.test.buys], beats: score(t.test, len[1]) > bar })),
    };
  },

  // One chosen combination between two dates (times in seconds). Buys and sells at the open
  // after a signal, is in cash otherwise, and is valued at every close. All figures in %.
  between({ bars, rules, need, fee, from = -Infinity, to = Infinity }) {
    const st = rules.map(r => Lab.states(bars, r)), ready = Math.max(...st.map(s => s.ready)), f = 1 - fee / 100;
    let i = Math.max(ready + 1, bars.findIndex(b => b.time >= from)), last = bars.length - 1;
    while (last >= 0 && bars[last].time > to) last--;
    if (bars.length && bars[bars.length - 1].time < from) i = bars.length;
    if (i > last) return null;
    const first = i, entry = bars[i].open, line = [], trades = [];
    let cash = 1, shares = 0, inside = 0, peak = 1, fall = 0;
    for (; i <= last; i++) {
      const b = bars[i], on = st.filter(s => s.on[i - 1]).length >= need;
      if (on && !shares) { shares = cash * f / b.open; cash = 0; trades.push({ time: b.time, buy: true }); }
      else if (!on && shares) { cash = shares * b.open * f; shares = 0; trades.push({ time: b.time, buy: false }); }
      if (shares) inside++;
      const v = shares ? shares * b.close * (i === last ? f : 1) : cash; // sold at the end
      peak = Math.max(peak, v); fall = Math.max(fall, 1 - v / peak);
      line.push({ time: b.time, value: (v - 1) * 100, hold: (f * b.close / entry * (i === last ? f : 1) - 1) * 100 });
    }
    const end = line[line.length - 1];
    return { start: bars[first].time, end: end.time, late: bars[first - 1].time >= from && first === ready + 1, result: end.value, hold: end.hold, buys: trades.filter(t => t.buy).length, inside: inside / line.length * 100, fall: fall * 100, line, trades };
  },

  // Full detail for one combination: trades and value over time, both starting at 100.
  detail({ bars, rules, fee, share = .7 }, need) {
    const p = Lab.prepare(bars, rules, share), cost = Math.log(1 - fee / 100), trades = [], line = [], full = (1 << rules.length) - 1;
    let pos = 0, s = 0, h = cost, peak = 0, dd = 0;
    for (let i = p.from; i < p.to; i++) {
      // The two stretches are scored separately, so the position restarts at the cut here too.
      if (i === p.cut && pos) { s += cost; pos = 0; trades.push({ time: bars[i + 1].time, buy: false }); }
      const on = Lab.bits(p.mask[i] & full) >= need ? 1 : 0;
      if (on !== pos) { s += cost; pos = on; trades.push({ time: bars[i + 1].time, buy: !!on }); }
      if (on) s += p.gain[i]; h += p.gain[i];
      peak = Math.max(peak, s); dd = Math.max(dd, 1 - Math.exp(s - peak));
      line.push([Math.exp(s) * 100, Math.exp(h) * 100]);
    }
    return { trades, line, cut: p.cut - p.from, drawdown: dd * 100 };
  },
};
if (typeof importScripts === "function") onmessage = e => {
  let last = 0;
  try { postMessage({ done: Lab.search(e.data, f => { const now = Date.now(); if (now - last > 100) { last = now; postMessage({ progress: f }); } }) }); }
  catch (err) { postMessage({ error: err.message }); }
};
if (typeof module !== "undefined") module.exports = Lab;
