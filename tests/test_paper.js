// node tests/test_paper.js
const assert = require("assert"), Paper = require("../docs/paper.js"), Lab = require("../docs/lab.js");
const item = { sym: "X", name: "X", ccy: "NOK", group: "Oslo" }, one = () => 1, near = (a, b, m) => assert(Math.abs(a - b) < 1e-6, `${m || ""} ${a} vs ${b}`);
const bar = (time, open, high, low, close) => ({ time, open, high, low, close, volume: 1 });
const order = o => ({ id: "1", t: 100, owner: "me", item, side: 1, type: "market", ...o }), fresh = () => ({ ...Paper.fresh(10000, 0), fee: 0 });
const go = (s, bars, more = {}) => Paper.run(s, [{ item, bars, daily: false, from: 0, ...more }], more.fx || one);

{ // never fills on a price from before the order, and only once
  const s = fresh(); s.orders = [order({ qty: 10 })]; const bars = [bar(60, 50, 50, 50, 50), bar(120, 55, 60, 54, 58)];
  assert.equal(go(s, bars.slice(0, 1)), 0); assert.equal(go(s, bars), 1); assert.equal(go(s, bars), 0);
  assert.equal(s.trades[0].price, 55); near(Paper.account(s).cash, 10000 - 550);
  s.orders = [order({ t: 130, close: true })]; go(s, [...bars, bar(180, 60, 60, 60, 60)]); near(Paper.account(s).cash, 10050); near(Paper.account(s).closed[0].profit, 50);
}
{ // short earns when the price falls; stop loss on a gap fills at the worse price
  const s = fresh(); s.orders = [order({ side: -1, amount: 1000, sl: 10 })]; go(s, [bar(120, 100, 101, 99, 100), bar(180, 90, 90, 90, 90)]);
  let a = Paper.account(s); assert.equal(a.pos["me|X"].qty, -10); near(a.cash + a.pos["me|X"].qty * 90, 10100);
  go(s, [bar(120, 100, 101, 99, 100), bar(180, 90, 90, 90, 90), bar(240, 120, 125, 119, 121)]); assert.equal(s.trades[1].price, 120); assert.equal(s.trades[1].why, "Stop loss"); { const c = Paper.account(s).cash; assert(c < 9800 && c > 9799.99, "gap plus two minutes of borrowing"); } 
}
{ // limits, take profit, flips, currency, costs and money limits
  const s = fresh(); s.orders = [order({ qty: 10, type: "limit", price: 95, tp: 10 })]; const b = [bar(120, 100, 101, 96, 98), bar(180, 97, 97, 94, 96), bar(240, 100, 106, 99, 105)];
  go(s, b); assert.deepEqual(s.trades.map(t => +t.price.toFixed(6)), [95, 104.5]);
  const u = Paper.fresh(10000, 0); u.fee = 1; u.orders = [order({ amount: 1000, item: { ...item, ccy: "USD" } })]; go(u, b, { fx: c => c === "USD" ? 10 : 1, item: { ...item, ccy: "USD" } }); assert.equal(u.trades[0].qty, 1); near(Paper.account(u).cash, 10000 - 1000 - 10);
  const f = fresh(); f.orders = [order({ qty: 10 }), order({ id: "2", t: 130, side: -1, qty: 25 })]; go(f, b); const a = Paper.account(f); assert.equal(a.pos["me|X"].qty, -15); assert.equal(a.pos["me|X"].avg, 97); near(a.closed[0].profit, -30);
  const r = fresh(); r.orders = [order({ qty: 101 }), order({ id: "2", qty: 60 }), order({ id: "3", side: -1, qty: 200, t: 130 })]; go(r, b);
  assert(r.log.length >= 1); const x = Paper.account(r).pos["me|X"]; assert(Math.abs(x.qty) * 97 <= 10000);
  const n = fresh(); n.orders = [order({ qty: 1, item: { ...item, ccy: "SEK" } })]; go(n, b, { item: { ...item, ccy: "SEK" }, fx: () => null }); assert.equal(n.trades.length, 0); assert(/exchange rate/.test(n.log[0].text));
}
let seed = 11, p = 100; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const days = Array.from({ length: 700 }, (_, i) => { const o = p * (1 + (rnd() - .5) * .01); p = o * (1 + (rnd() - .49) * .04); return bar(i * 86400, o, Math.max(o, p) * 1.01, Math.min(o, p) * .99, p); });
const rules = ["ema20-50", "rsi50"].map(id => Lab.RULES.find(r => r.id === id)), bot = o => ({ id: "b", name: "b", item, rules, need: 2, mode: "long", amount: 1e9, t: 300 * 86400, ...o });
const bigItem = { ...item, group: "Crypto" }, start = i => ({ ...Paper.fresh(1e6, 0), fee: .1, bots: [bot(i)] }), play = (s, b) => Paper.run(s, [{ item: bigItem, bars: b, daily: true, from: 0, bot: s.bots[0] }], one);
{ // the robot agrees with the backtest
  const s = start(); play(s, days); const a = Paper.account(s), v = a.cash + Object.values(a.pos).reduce((x, q) => x + q.qty * days[699].close * .999, 0);
  const w = Lab.between({ bars: days, rules, need: 2, fee: .1, from: 300 * 86400 }); assert.equal(s.trades.filter(t => t.qty > 0).length, w.buys); assert(Math.abs(v / 1e6 - 1 - w.result / 100) < 2e-3, `${v / 1e6 - 1} ${w.result / 100}`);
}
for (const o of [{}, { mode: "short", sl: 5 }, { mode: "both", sl: 4, tp: 9 }]) { // being away changes nothing: many small visits = one long absence
  const a = start(o), b = start(o); play(a, days);
  for (let i = 280; i <= 700; i += 1 + Math.floor(rnd() * 25)) { play(b, days.slice(0, i)); Object.assign(b, JSON.parse(JSON.stringify(b))); } play(b, days);
  assert.deepEqual(b.trades, a.trades); assert(a.trades.length > 6); assert(a.trades.every(t => t.t >= 300 * 86400));
  const acc = Paper.account(a), v = acc.cash + Object.values(acc.pos).reduce((x, q) => x + q.qty * days[699].close, 0), c = Paper.curve(a, { X: days }, one); near(c[c.length - 1].v, v, "curve");
}
{ const s = start({ paused: true }); play(s, days); assert.equal(s.trades.length, 0); }
console.log("all paper trading checks pass");
