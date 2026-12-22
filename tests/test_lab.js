// node tests/test_lab.js
const assert = require("assert"), Lab = require("../docs/lab.js");
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
let p = 100; const bars = Array.from({ length: 900 }, (_, i) => { const open = p * (1 + (rnd() - .5) * .004); p = open * (1 + (rnd() - .497) * .03); return { time: i * 86400, open, high: Math.max(open, p) * 1.004, low: Math.min(open, p) * .996, close: p, volume: 1000 + rnd() * 900 }; });
const rules = Lab.RULES.filter(r => !r.intraday && !Lab.uses(r, Lab.DAILY) && !/200/.test(r.id)).slice(0, 7);

// 1. Every combination is visited, and each subset exactly once per mode.
const all = Lab.search({ bars, rules, fee: .1, rank: "return", minTrades: 0, keep: 1e4 });
assert.equal(all.tested, Lab.count(7)); assert.equal(Lab.count(7), 127 + 99);

// 2. A slow, separate simulation with cash and shares gives the same result.
function slow(ids, need, a, b, fee) {
  const st = ids.map(id => Lab.states(bars, rules.find(r => r.id === id)).on); let cash = 100, sh = 0;
  for (let i = a; i < b; i++) { const on = st.filter(s => s[i]).length >= need, px = bars[i + 1].open; if (on && !sh) { sh = cash * (1 - fee) / px; cash = 0; } else if (!on && sh) { cash = sh * px * (1 - fee); sh = 0; } }
  const end = b + 1 < bars.length ? bars[b + 1].open : bars[bars.length - 1].close; return sh ? sh * end * (1 - fee) - 100 : cash - 100;
}
const q = Lab.prepare(bars, rules, .7);
for (const t of all.top.slice(0, 60)) { assert(Math.abs(slow(t.ids, t.need, q.from, q.cut, .001) - t.train) < 1e-6); assert(Math.abs(slow(t.ids, t.need, q.cut, q.to, .001) - t.test) < 1e-6); }

// 3. No peeking: changing later bars must not change earlier signals.
const extra = bars.map((b, i) => i < 100 ? b : { ...b, buy: i % 90 === 0 ? 2 : 0, sell: i % 130 === 0 ? 1 : 0, posts: i % 7, mood: Math.sin(i) });
const cutAt = 500, other = extra.map((b, i) => i > cutAt ? { ...b, open: 1, high: 2, low: .5, close: 1.5, volume: 1, buy: 99, sell: 0, posts: 500, mood: -1 } : b);
for (const r of Lab.RULES) assert.deepEqual(Lab.states(extra, r).on.slice(0, cutAt + 1), Lab.states(other, r).on.slice(0, cutAt + 1), r.id);

const ins = Lab.states(extra, Lab.RULES.find(r => r.id === "insbuy")); assert.equal(ins.ready, 119); // no data is not the same as no buying
assert.deepEqual([...ins.on].map((x, i) => x ? i : -1).filter(i => i >= 0 && i < 300), [...Array(20).keys()].flatMap(k => [180 + k, 270 + k]).sort((a, b) => a - b));

// 4. Ranking uses the learning stretch only.
const twist = bars.map((b, i) => i > q.cut + 1 ? { ...b, open: b.open * (1 + i / 900), close: b.close * (1 + i / 900) } : b);
const A = Lab.search({ bars, rules, fee: .1, rank: "risk" }), B = Lab.search({ bars: twist, rules, fee: .1, rank: "risk" });
assert.deepEqual(A.top.slice(0, 5).map(t => t.train.toFixed(6)), B.top.slice(0, 5).map(t => t.train.toFixed(6)));

// 5. The detail view agrees with the table.
const best = A.top[0], d = Lab.detail({ bars, rules: rules.filter(r => best.ids.includes(r.id)), fee: .1 }, best.need);
const end = d.line[d.line.length - 1][0] / 100, want = (1 + best.train / 100) * (1 + best.test / 100); assert(Math.abs(end / want - 1) < .0011);

// 6. A chosen period gives the same return as the search engine over the same bars, and stays inside its dates.
for (const t of A.top.slice(0, 10)) {
  const rs = rules.filter(r => t.ids.includes(r.id)), pp = Lab.prepare(bars, rs, .7), a = 300, b = 600, full = (1 << rs.length) - 1;
  const w = Lab.between({ bars, rules: rs, need: t.need, fee: .1, from: bars[a + 1].time, to: bars[b].time }), x = Lab.run(pp, full, t.need, a, b, Math.log(.999));
  // run() ends at the open after the last bar, between() at its close
  const held = w.line.length && rs.filter(r => Lab.states(bars, r).on[b - 1]).length >= t.need;
  assert(Math.abs((1 + w.result / 100) * (held ? bars[b + 1].open / bars[b].close : 1) / Math.exp(x.s) - 1) < 1e-9);
  assert.equal(w.buys, x.buys); assert.equal(w.start, bars[a + 1].time); assert.equal(w.end, bars[b].time);
}
assert.equal(Lab.between({ bars, rules: rules.slice(0, 1), need: 1, fee: .1, from: 1e12 }), null);

const big = Lab.RULES.filter(r => !r.intraday && !Lab.uses(r, Lab.DAILY)), t0 = Date.now(), many = []; while (many.length < 2500) many.push(...bars.map((b, i) => ({ ...b, time: (many.length + i) * 86400 })));
const r = Lab.search({ bars: many.slice(0, 2500), rules: big, fee: .1, rank: "risk" }); console.log("all lab checks pass;", r.tested, "combinations on 2500 bars in", Date.now() - t0, "ms");
