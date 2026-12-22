// Paper trading engine. No page code, so it can be tested on its own.
// The list of trades is the only record of money: cash, positions and profit are worked out from it.
// Times are seconds on the Oslo clock, the same as the bars. Money is in NOK.
const PaperLab = typeof Lab !== "undefined" ? Lab : require("./lab.js");
const Paper = {
  BORROW: 3, // % a year for holding a short
  fresh: (start, now) => ({ v: 1, start, fee: .1, since: now, trades: [], orders: [], bots: [], guards: {}, log: [] }),

  // When a bar begins. A daily bar begins when its exchange opens, not at midnight.
  moment: (bar, daily, group) => bar.time + (daily ? (group === "US" ? 55800 : group === "Crypto" ? 3600 : 32400) : 0),

  book: start => ({ cash: start, pos: {}, closed: [] }),
  apply(book, t) {
    const key = t.owner + "|" + t.sym, p = book.pos[key] ??= { owner: t.owner, by: t.by, sym: t.sym, name: t.name, qty: 0, avg: 0, cost: 0, fees: 0, since: t.t };
    book.cash -= t.qty * t.price * t.fx + t.fee;
    const same = p.qty === 0 || Math.sign(p.qty) === Math.sign(t.qty), out = same ? 0 : Math.min(Math.abs(p.qty), Math.abs(t.qty)), add = Math.abs(t.qty) - out;
    if (out) {
      const part = out / Math.abs(p.qty), side = Math.sign(p.qty), fee = t.fee * out / Math.abs(t.qty) + p.fees * part;
      book.closed.push({ owner: p.owner, sym: p.sym, name: p.name, t: t.t, profit: side * (out * t.price * t.fx - p.cost * part) - fee });
      p.cost -= p.cost * part; p.fees -= p.fees * part; p.qty += Math.sign(t.qty) * out;
      if (Math.abs(p.qty) < 1e-9) { p.qty = 0; p.cost = p.fees = 0; }
    }
    if (add) {
      if (!p.qty) { p.avg = 0; p.since = t.t; }
      p.avg = (p.avg * Math.abs(p.qty) + t.price * add) / (Math.abs(p.qty) + add);
      p.cost += add * t.price * t.fx; p.fees += t.fee * add / Math.abs(t.qty); p.qty += Math.sign(t.qty) * add;
    }
    if (!p.qty) delete book.pos[key];
  },
  account(state) { const b = Paper.book(state.start); for (const t of state.trades) Paper.apply(b, t); return b; },
  interest: (p, qty, price, fx, t) => p.qty < 0 ? qty * price * fx * Paper.BORROW / 100 * Math.max(0, t - p.since) / 31536000 : 0,

  /* Runs everything that has happened since last time.
     jobs: [{ item, bars, daily, bot }], item = { sym, name, ccy, group }, bot missing = my own orders
     fx(ccy, time) gives NOK for one unit, or null. */
  run(state, jobs, fx) {
    const book = Paper.account(state), px = {}, rate = {}, before = state.trades.length;
    const equity = () => Object.values(book.pos).reduce((s, p) => s + p.qty * (px[p.sym] ?? p.avg) * (rate[p.sym] ?? p.cost / Math.abs(p.qty) / p.avg), book.cash);
    const gross = () => Object.values(book.pos).reduce((s, p) => s + Math.abs(p.qty) * (px[p.sym] ?? p.avg) * (rate[p.sym] ?? p.cost / Math.abs(p.qty) / p.avg), 0);
    const note = (t, text) => { state.log.unshift({ t, text }); state.log.length = Math.min(state.log.length, 40); };

    // qty null = as many as "amount" buys. Longs and shorts together may never exceed the account's value.
    function fill({ item, owner, by, side, qty, amount, close, price, t, why, shrink }) {
      const f = fx(item.ccy, t), p = book.pos[owner + "|" + item.sym]; if (!f) { note(t, `${item.name}: no exchange rate for ${item.ccy}, so nothing was traded.`); return false; }
      px[item.sym] = price; rate[item.sym] = f;
      const whole = item.group === "Crypto" ? x => Math.floor(x * 1e6) / 1e6 : Math.floor;
      if (close) { if (!p) return false; side = -Math.sign(p.qty); qty = Math.abs(p.qty); } else qty = whole(qty ?? amount / (price * f));
      const out = p && Math.sign(p.qty) !== side ? Math.min(Math.abs(p.qty), qty) : 0, c = state.fee / 100, room = equity() - gross() + out * price * f; // what is closed frees its own value
      let add = qty - out; const most = whole(Math.max(0, room) / (price * f * (1 + c)));
      if (add > most) { if (shrink || out) add = Math.min(add, most); else { note(t, `${item.name}: not enough money, the order was dropped.`); return false; } }
      qty = out + add; if (!(qty > 0)) { note(t, `${item.name}: the amount is too small for one share, or the money is used up.`); return false; }
      const trade = { t, owner, by, sym: item.sym, name: item.name, ccy: item.ccy, qty: side * qty, price, fx: f, fee: qty * price * f * c + (out ? Paper.interest(p, out, price, f, t) : 0), why };
      state.trades.push(trade); Paper.apply(book, trade); return true;
    }
    // Stop loss and take profit. If one bar touches both, the loss is assumed.
    function guard(owner, item, b, m) {
      const key = owner + "|" + item.sym, p = book.pos[key], g = state.guards[key]; if (!p) { delete state.guards[key]; return null; }
      if (!g || m < g.t) return null;
      const s = Math.sign(p.qty), sl = g.sl ? p.avg * (1 - s * g.sl / 100) : null, tp = g.tp ? p.avg * (1 + s * g.tp / 100) : null, worst = s > 0 ? b.low : b.high, best = s > 0 ? b.high : b.low;
      const hit = sl != null && s * (worst - sl) <= 0 ? ["Stop loss", s > 0 ? Math.min(b.open, sl) : Math.max(b.open, sl)] : tp != null && s * (best - tp) >= 0 ? ["Take profit", s > 0 ? Math.max(b.open, tp) : Math.min(b.open, tp)] : null;
      if (!hit || !fill({ item, owner, by: p.by, close: true, price: hit[1], t: Math.max(m, g.t), why: hit[0] })) return null;
      delete state.guards[key]; return s;
    }

    const events = [];
    jobs.forEach((job, k) => {
      if (job.bot) { const st = job.bot.rules.map(r => PaperLab.states(job.bars, r)); job.on = i => i < 0 || st.some(s => i < s.ready) ? null : st.filter(s => s.on[i]).length >= job.bot.need; }
      job.bars.forEach((b, i) => { const m = Paper.moment(b, job.daily, job.item.group); if (m >= job.from) events.push([m, k, i]); });
    });
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);

    for (const [m, k, i] of events) {
      const { item, bot, bars, on } = jobs[k], b = bars[i];
      px[item.sym] = b.open; rate[item.sym] = fx(item.ccy, m) ?? rate[item.sym];
      if (!bot) {
        for (const o of state.orders.filter(o => o.item.sym === item.sym && m >= o.t)) {
          const up = o.side > 0; let price = null;
          if (o.type === "limit") { if (up ? b.low <= o.price : b.high >= o.price) price = up ? Math.min(b.open, o.price) : Math.max(b.open, o.price); }
          else if (o.type === "stop") { if (up ? b.high >= o.price : b.low <= o.price) price = up ? Math.max(b.open, o.price) : Math.min(b.open, o.price); }
          else price = b.open;
          if (price == null) continue;
          state.orders = state.orders.filter(x => x !== o);
          const key = o.owner + "|" + item.sym;
          if (fill({ ...o, item, price, t: m, why: o.close ? "Closed by me" : "My order" })) {
            // Inside this bar we cannot know if a limit filled before or after the low, so guards wait one bar.
            if (!book.pos[key]) delete state.guards[key]; else if (!o.close && (o.sl || o.tp)) state.guards[key] = { sl: o.sl, tp: o.tp, t: m + (o.type === "market" ? 0 : 1) }; else if (state.guards[key]) state.guards[key].t = m + 1;
          }
        }
        for (const key of Object.keys(book.pos)) { const [owner, sym] = key.split("|"); if (sym === item.sym && !jobs.some(j => j.bot?.id === owner)) guard(owner, item, b, m); }
      } else {
        const key = bot.id + "|" + item.sym;
        // A signal is read when a bar has closed, and traded at the open of the next.
        if (m >= bot.t && b.time > (bot.last ?? -Infinity) && !bot.paused) {
          bot.last = b.time;
          const s = on(i - 1), want = s == null ? 0 : bot.mode === "long" ? +s : bot.mode === "short" ? -s : s ? 1 : -1;
          if (bot.wait && bot.wait !== want) bot.wait = 0;
          const has = Math.sign(book.pos[key]?.qty || 0);
          if (want !== has && !bot.wait) {
            if (has) { fill({ item, owner: bot.id, by: bot.name, close: true, price: b.open, t: m, why: "Rules off" }); delete state.guards[key]; }
            if (want && fill({ item, owner: bot.id, by: bot.name, side: want, amount: bot.amount, price: b.open, t: m, why: "Rules on", shrink: true })) state.guards[key] = { sl: bot.sl, tp: bot.tp, t: m };
          }
        }
        const stopped = guard(bot.id, item, b, m); if (stopped) bot.wait = stopped; // stay out until the signal has changed
      }
      px[item.sym] = b.close;
    }
    return state.trades.length - before;
  },

  // Account value at the end of each day. daily: { sym: bars }, fx as above.
  curve(state, daily, fx, now) {
    const days = new Set(); for (const s in daily) for (const b of daily[s]) if (b.time + 86400 > state.since) days.add(b.time);
    const at = (sym, t) => { const a = daily[sym] || []; let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; a[m].time <= t ? lo = m + 1 : hi = m; } return a[lo - 1]?.close; };
    const book = Paper.book(state.start), out = [{ t: state.since, v: state.start }]; let k = 0;
    for (const d of [...days].sort((a, b) => a - b)) {
      while (k < state.trades.length && state.trades[k].t < d + 86400) Paper.apply(book, state.trades[k++]);
      let v = book.cash; for (const p of Object.values(book.pos)) v += p.qty * (at(p.sym, d) ?? p.avg) * (fx(state.trades.find(t => t.sym === p.sym).ccy, d + 86399) ?? 1);
      out.push({ t: d + 86399, v });
    }
    if (now != null) { while (out.length > 1 && out[out.length - 1].t >= now.t - 86400) out.pop(); out.push(now); }
    return out;
  },
};
if (typeof module !== "undefined") module.exports = Paper;
