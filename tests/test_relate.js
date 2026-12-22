// node tests/test_relate.js
const assert = require("assert"), R = require("../docs/relate.js"), Ind = require("../docs/indicators.js");
let s = 5; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647, near = (a, b) => assert(Math.abs(a - b) < 1e-9, `${a} ${b}`);
near(R.corr([1, 2, 3, 4], [10, 20, 25, 900]).r, 1); near(R.corr([1, 2, 3, 4], [4, 3, 2, 1]).r, -1); near(R.corr([1, 2, 2, 3], [1, 2, 3, 4]).r, 0.9486832980505138); assert.equal(R.corr([1, 1, 1], [1, 2, 3]).r, null); assert.equal(R.corr([1, null, 2, 3], [1, 2, null, 4]).n, 2);
let p = 100; const bars = Array.from({ length: 1500 }, (_, i) => { const o = p; p *= 1 + (rnd() - .5) * .03; return { time: i * 86400, open: o, high: Math.max(o, p), low: Math.min(o, p), close: p, volume: 100 + rnd() * 50 }; });
const c = bars.map(b => b.close), seer = c.map((x, i) => i + 5 < c.length ? c[i + 5] / x : null), m = R.measure(bars, seer); near(m.next.r, 1); assert(m.next.clear); assert.equal(m.next.n, 1495); // looks the right way in time
near(R.measure(bars, c.map((x, i) => i < 5 ? null : x / c[i - 5])).past.r, 1);
const sig = R.signals(bars, Ind); for (const k of ["ema20", "rsi", "boll"]) { const x = R.measure(bars, sig[k]()); assert(x.past.r > .5, k); assert(!x.next.clear || Math.abs(x.next.r) < .15, k); } // on random prices: follows, does not predict
assert(!R.measure(bars.slice(0, 50), sig.rsi().slice(0, 50)).next.enough); console.log("all correlation checks pass");
