// The Paper tab: my orders, robots, positions and history. The rules of trading are in paper.js.
{
const { $, el, pct, tone, num } = App, KEY = "minutt.paper", FRAMES = ["5m", "15m", "1h", "1D"];
const kr = v => Math.round(v).toLocaleString("en-GB") + " kr", signed = v => (v > 0 ? "+" : v < 0 ? "−" : "") + kr(Math.abs(v)), count = q => num(Math.abs(q), q % 1 ? 4 : 0);
const now = () => Data.oslo(Date.now() / 1000), id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const when = t => new Date(t * 1000).toLocaleString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const val = x => { const v = parseFloat(String(x).replace(/\s/g, "").replace(",", ".")); return isFinite(v) && v > 0 ? v : null; };
const swap = (s, x) => { for (const k in s) delete s[k]; Object.assign(s, x); }, say = t => { $("pmsg").textContent = t; };
let side = 1, broken = false, fxBars = {}, curve = [], state = read();

function read() { try { const s = JSON.parse(localStorage.getItem(KEY)); if (s?.v === 1) return s; } catch {} return Paper.fresh(100000, now()); }
function write() { try { localStorage.setItem(KEY, JSON.stringify(state)); broken = false; } catch { broken = true; } }
// Two open tabs share one account, so every change starts from what is saved and holds a lock.
const locked = f => navigator.locks ? navigator.locks.request("minutt-paper", f) : Promise.resolve(f());
const change = f => locked(() => { if (!broken) state = read(); f(state); write(); }).then(() => { draw(); return update(); });

/* what can be traded, and in which currency */
function item(s) {
  if (!s || ["Indices", "Currencies"].includes(s.group) || s.symbol.includes("=X")) return null;
  return { sym: s.id, name: s.name, ccy: s.currency || (s.symbol.endsWith(".OL") ? "NOK" : "USD"), group: s.group };
}
function fx(ccy, t) {
  if (ccy === "NOK") return 1;
  const a = fxBars[ccy]; if (!a?.length) return null;
  let i = a.length - 1; while (i > 0 && a[i].time > t) i--; return a[i].close;
}
async function loadFx(list) {
  const get = async sid => { const s = App.find(sid); return s ? Data.bars(s, "1D") : null; };
  for (const c of new Set(list)) if (c !== "NOK") try {
    let a = await get(c + "NOK_X");
    if (!a?.length) { // no direct rate: go through the euro
      const nok = await get("EURNOK_X"), per = await get(`EUR${c}_X`); if (!nok?.length || !per?.length) continue;
      let i = 0; a = per.filter(b => b.time >= nok[0].time).map(b => { while (i + 1 < nok.length && nok[i + 1].time <= b.time) i++; return { time: b.time, close: nok[i].close / b.close }; });
    }
    fxBars[c] = a;
  } catch {}
}

/* Catching up: every bar since the last visit is replayed, so robots trade as if the page had been open. */
let running = null, again = false;
function update() {
  if (running) { again = true; return running; }
  return running = (async () => { do { again = false; try { await work(); } catch (e) { console.warn("paper", e); } } while (again); })().finally(() => { running = null; });
}
async function work() {
  if (!App.current()) return;
  const s0 = read(), acct = Paper.account(s0), need = new Map(), want = (it, from) => need.set(it.sym, { item: it, from: Math.min(from, need.get(it.sym)?.from ?? Infinity) });
  for (const o of s0.orders) want(o.item, o.t);
  for (const key in s0.guards) {
    const [owner, sym] = key.split("|"), t = s0.trades.findLast(t => t.sym === sym);
    if (acct.pos[key] && !s0.bots.some(b => b.id === owner)) want(item(App.find(sym)) || { sym, name: t.name, ccy: t.ccy, group: "" }, s0.guards[key].t);
  }
  await loadFx([...s0.trades.map(t => t.ccy), ...s0.orders.map(o => o.item.ccy), ...s0.bots.map(b => b.item.ccy)]);
  const jobs = [];
  for (const { item: it, from } of need.values()) {
    const s = App.find(it.sym); if (!s) continue;
    // Use the finest bars that still reach back to when the order was placed.
    for (const tf of ["1m", "5m", "1D"]) { const bars = await Data.bars(s, tf); if (tf === "1D" || bars.length && bars[0].time <= from) { jobs.push({ item: it, bars, daily: tf === "1D", from }); break; } }
  }
  for (const b of s0.bots) { const s = App.find(b.item.sym); if (s) jobs.push({ item: b.item, bars: await Data.bars(s, b.tf), daily: b.tf === "1D", from: b.t, bot: b.id }); }
  let made = 0;
  await locked(() => {
    if (!broken) state = read(); // robots may have been changed or deleted meanwhile
    const live = jobs.map(j => j.bot ? { ...j, bot: state.bots.find(b => b.id === j.bot) || null } : j).filter(j => j.bot !== null);
    made = Paper.run(state, live, fx); write();
  });
  const daily = {}; for (const sym of new Set(state.trades.map(t => t.sym))) { const s = App.find(sym); if (s) daily[sym] = await Data.bars(s, "1D"); }
  curve = Paper.curve(state, daily, fx, { t: now(), v: worth().total });
  if (made) {
    const t = state.trades[state.trades.length - 1], text = `${made} new paper ${made === 1 ? "trade" : "trades"}. Last: ${t.qty > 0 ? "bought" : "sold"} ${t.name} at ${num(t.price)}.`; say(text);
    try { if (document.hidden && Notification.permission === "granted") new Notification("Minutt", { body: text }); } catch {}
    App.redraw();
  }
  draw();
}
function worth() {
  const a = Paper.account(state); let total = a.cash;
  const rows = Object.values(a.pos).map(p => {
    const t = state.trades.find(t => t.sym === p.sym), f = fx(t.ccy, now()) ?? t.fx, last = App.quotes()[p.sym]?.last ?? p.avg, value = p.qty * last * f; total += value;
    return { ...p, ccy: t.ccy, value, profit: Math.sign(p.qty) * (Math.abs(value) - p.cost) - p.fees - Paper.interest(p, Math.abs(p.qty), last, f, now()) };
  });
  return { a, rows, total, free: Math.max(0, total - rows.reduce((s, r) => s + Math.abs(r.value), 0)) };
}

/* drawing */
const line = (left, sub, right, rsub, cls, ...acts) => el("div", { className: "pline" }, el("div", {}, left, el("small", { textContent: sub })), el("div", { className: "n" }, right, rsub ? el("small", { className: cls || "", textContent: rsub }) : ""), el("div", { className: "acts" }, ...acts));
const go = (sym, name) => el("button", { type: "button", className: "link", textContent: name, onclick: () => App.pick(sym) }), act = (textContent, onclick, label) => el("button", { type: "button", textContent, onclick, ariaLabel: label || textContent });
const none = t => el("p", { className: "none", textContent: t });
function chart() {
  if (curve.length < 2) return "";
  const v = curve.map(c => c.v), lo = Math.min(...v, state.start), hi = Math.max(...v, state.start), y = x => 86 - (x - lo) / (hi - lo || 1) * 82, t0 = curve[0].t, t1 = curve[curve.length - 1].t, ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
  for (const [k, x] of Object.entries({ viewBox: "0 0 400 90", preserveAspectRatio: "none", role: "img", "aria-label": "Account value over time", class: tone(v[v.length - 1] - state.start) })) svg.setAttribute(k, x);
  const add = (tag, a) => { const e = document.createElementNS(ns, tag); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); };
  add("line", { x1: 0, x2: 400, y1: y(state.start), y2: y(state.start) }); add("polyline", { points: curve.map(c => `${((c.t - t0) / (t1 - t0 || 1) * 400).toFixed(1)},${y(c.v).toFixed(1)}`).join(" ") }); return svg;
}
function orderText(o) {
  const what = o.close ? "Close position" : `${o.side > 0 ? "Buy" : "Sell or short"} ${o.qty ? count(o.qty) : kr(o.amount)}`;
  return `${what}${o.type === "market" ? ", at the next price" : `, ${o.type} ${num(o.price)}`}. Placed ${when(o.t)}`;
}
function draw() {
  const w = worth(), gain = w.total - state.start, wins = w.a.closed.filter(c => c.profit > 0).length, n = w.a.closed.length, last = state.trades.slice(-25).reverse();
  $("pacct").replaceChildren(el("b", { textContent: kr(w.total) }), el("p", {}, el("span", { className: tone(gain), textContent: `${signed(gain)}, ${pct(gain / state.start * 100) || "0.00%"}` }), ` since ${when(state.since).split(",")[0]}. Free to use: ${kr(w.free)}.`), chart(), broken ? el("p", { className: "down", textContent: "This browser is not letting the page save, so the account disappears when you close it." }) : "");
  $("ppos").replaceChildren(...(w.rows.length ? w.rows.map(r => line(go(r.sym, r.name), `${r.qty > 0 ? "Owns" : "Short"} ${count(r.qty)} at ${num(r.avg)} ${r.ccy}${r.owner === "me" ? "" : `, robot: ${r.by}`}`, kr(Math.abs(r.value)), `${signed(r.profit)} (${pct(r.profit / r.cost * 100)})`, tone(r.profit), act("Close", () => close(r), `Close ${r.name}`))) : [none("Nothing yet.")]));
  $("porders").replaceChildren(...(state.orders.length ? [el("h2", { textContent: "Waiting orders" }), ...state.orders.map(o => line(go(o.item.sym, o.item.name), orderText(o), "", "", "", act("Cancel", () => change(s => { s.orders = s.orders.filter(x => x.id !== o.id); }))))] : []));
  $("pbots").replaceChildren(...(state.bots.length ? state.bots.map(b => {
    const done = w.a.closed.filter(c => c.owner === b.id), open = w.rows.find(r => r.owner === b.id), profit = done.reduce((s, c) => s + c.profit, 0) + (open?.profit || 0);
    const doing = b.paused ? "Paused" : open ? (open.qty > 0 ? "Owns it now" : "Short now") : b.wait ? "Stopped out, waiting for a new signal" : "Waiting for its rules";
    return line(go(b.item.sym, `${b.item.name}, ${b.tf}`), `${b.name}. ${doing}. ${kr(b.amount)} per trade${b.sl ? `, stop loss ${b.sl}%` : ""}${b.tp ? `, take profit ${b.tp}%` : ""}.`, signed(profit), `${done.length} closed`, "",
      act(b.paused ? "Resume" : "Pause", () => change(s => { const x = s.bots.find(x => x.id === b.id); if (x) { x.paused = !x.paused; if (!x.paused) x.t = now(); } })), act("Delete", () => change(s => remove(s, b)), `Delete robot on ${b.item.name}`));
  }) : [none("No robots yet. Create one below, or build a combination under Indicators and press “Trade this automatically”.")]));
  $("phist").replaceChildren(...(n ? [none(`${n} closed ${n === 1 ? "trade" : "trades"}, ${Math.round(wins / n * 100)}% made money.`)] : []), ...(last.length ? last.map(t => line(go(t.sym, t.name), `${when(t.t)}. ${t.why}${t.owner === "me" ? "" : `, robot: ${t.by}`}`, `${t.qty > 0 ? "+" : "−"}${count(t.qty)}`, `at ${num(t.price)} ${t.ccy}`)) : [none("No trades yet.")]), ...state.log.slice(0, 5).map(l => none(`${when(l.t)}: ${l.text}`)));
  if (document.activeElement !== $("pfee")) $("pfee").value = state.fee;
  ticket();
}
function remove(s, b) {
  s.bots = s.bots.filter(x => x.id !== b.id);
  if (Paper.account(s).pos[b.id + "|" + b.item.sym]) s.orders.push({ id: id(), t: now(), owner: b.id, by: b.name, item: b.item, type: "market", close: true });
}
function close(r) {
  const it = item(App.find(r.sym)) || { sym: r.sym, name: r.name, ccy: r.ccy, group: "" };
  say(`Closing ${r.name} at the next price.${state.bots.some(b => b.id === r.owner) ? " Its robot is paused." : ""}`);
  change(s => {
    if (s.orders.some(o => o.close && o.owner === r.owner && o.item.sym === r.sym)) return;
    const b = s.bots.find(b => b.id === r.owner); if (b) b.paused = true;
    s.orders.push({ id: id(), t: now(), owner: r.owner, by: r.by, item: it, type: "market", close: true });
  });
}

/* my own orders */
function ticket() {
  const s = App.current(), it = item(s), tf = App.frame();
  $("ptitle").textContent = it ? `Trade ${it.name}` : `${s?.name || "This"} can’t be traded`; $("pgo").disabled = !it;
  $("pside").querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", (i ? -1 : 1) === side));
  $("pgo").textContent = it ? `${side > 0 ? "Buy" : "Sell or short"} ${it.name}` : "Pick a stock, a commodity or a coin"; $("pprice").disabled = $("ptype").value === "market";
  $("botwhere").textContent = !it ? "Open a stock first." : FRAMES.includes(tf) ? `Trades ${it.name} on ${tf} bars, the chart you have open.` : "Switch the chart to 5m, 15m, 1h or 1D first.";
}
$("pside").replaceChildren(...[["Buy", 1], ["Sell or short", -1]].map(([textContent, k]) => el("button", { type: "button", textContent, onclick: () => { side = k; ticket(); } })));
$("ptype").onchange = () => { ticket(); if (!$("pprice").disabled && !$("pprice").value) $("pprice").value = App.quotes()[App.current()?.id]?.last ?? ""; };
const percent = (box, what) => { if (!box.value.trim()) return null; const v = val(box.value); if (!v || v >= 100) throw Error(`${what} must be a number between 0 and 100, or empty.`); return v; };
$("pticket").onsubmit = e => {
  e.preventDefault();
  try {
    const it = item(App.current()), n = val($("pamount").value), type = $("ptype").value, p = type === "market" ? null : val($("pprice").value); if (!it) return;
    if (!n) throw Error("Type an amount first."); if (type !== "market" && !p) throw Error("Type a price for the order.");
    const o = { id: id(), t: now(), owner: "me", by: "Me", item: it, side, type, price: p, sl: percent($("psl"), "Stop loss"), tp: percent($("ptp"), "Take profit"), ...($("punit").value === "qty" ? { qty: n } : { amount: n }) };
    say(type === "market" ? "Order placed. It fills at the first price after now, so expect a wait: Oslo prices lag about 15 minutes, and closed markets fill at the next open." : "Order placed. It waits until the price gets there.");
    keepSafe(); change(s => { s.orders.push(o); });
  } catch (err) { say(err.message); }
};
const keepSafe = () => { try { navigator.storage?.persist?.().catch?.(() => {}); if (window.Notification?.permission === "default") Notification.requestPermission()?.catch?.(() => {}); } catch {} };

/* robots */
const allRules = () => [...Lab.RULES, ...App.load("ownrules", [])], fits = r => Lab.uses(r, Lab.DAILY) ? App.frame() === "1D" && App.bars().some(b => b.buy != null) : App.intraday() || !Lab.uses(r, ["vwap"]);
let picked = new Set();
const ruleList = () => { $("botrules").replaceChildren(...allRules().filter(fits).map(r => el("label", { className: "check" }, el("input", { type: "checkbox", id: "b-" + r.id, checked: picked.has(r.id), onchange: e => { e.target.checked ? picked.add(r.id) : picked.delete(r.id); } }), r.name))); ticket(); };
$("pnew").addEventListener("toggle", () => { if ($("pnew").open) ruleList(); });
$("botform").onsubmit = e => {
  e.preventDefault();
  try {
    const it = item(App.current()), tf = App.frame(), rules = allRules().filter(r => picked.has(r.id) && fits(r)), amount = val($("botamount").value), how = $("botneed").value, mode = $("botmode").value, n = rules.length;
    if (!it) throw Error("Open a stock first."); if (!FRAMES.includes(tf)) throw Error("Switch the chart to 5m, 15m, 1h or 1D first."); if (!n) throw Error("Tick at least one rule."); if (!amount) throw Error("Type how many NOK to use per trade.");
    const bot = { id: id(), t: now(), item: it, tf, rules, need: how === "all" ? n : how === "any" ? 1 : (n >> 1) + 1, mode, amount, sl: percent($("botsl"), "Stop loss"), tp: percent($("bottp"), "Take profit"),
      name: `${{ long: "Buys", short: "Shorts", both: "Buys or shorts" }[mode]} on ${n === 1 ? rules[0].name : `${how} of ${n} rules`}` };
    $("pnew").open = false; keepSafe(); change(s => { s.bots.push(bot); });
    say(`Robot started on ${it.name}. It acts at the open of the next ${tf === "1D" ? "trading day" : tf + " bar"}, also while this page is closed: it catches up when you come back.`);
  } catch (err) { say(err.message); }
  $("pmsg").scrollIntoView({ block: "center" });
};

/* settings */
$("pfee").onchange = () => { const v = parseFloat($("pfee").value.replace(",", ".")); if (v >= 0 && v < 10) change(s => { s.fee = v; }); else $("pfee").value = state.fee; };
let sure = 0;
$("preset").onclick = () => {
  const v = val($("pstart").value), b = $("preset"); if (!v) return;
  if (Date.now() - sure > 6000) { sure = Date.now(); b.textContent = "Press again to erase everything"; setTimeout(() => { b.textContent = "Start over"; }, 6000); return; }
  sure = 0; b.textContent = "Start over"; curve = []; say("New account started."); change(s => swap(s, Paper.fresh(v, now()))).then(() => App.redraw());
};
$("psave").onclick = () => { const a = el("a", { href: URL.createObjectURL(new Blob([JSON.stringify(state)], { type: "application/json" })), download: "minutt-paper-backup.json" }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
$("pload").onclick = () => $("pfile").click();
$("pfile").onchange = async () => {
  try {
    const s = JSON.parse(await $("pfile").files[0].text());
    if (s?.v !== 1 || !(s.start > 0) || !["trades", "orders", "bots", "log"].every(k => Array.isArray(s[k])) || !s.guards || !s.trades.every(t => [t.t, t.qty, t.price, t.fx, t.fee].every(Number.isFinite))) throw 0;
    say("Backup loaded."); await change(x => swap(x, s)); App.redraw();
  } catch { say("That file is not a Minutt backup, so nothing was changed."); }
  $("pfile").value = "";
};

window.PaperUI = {
  active: () => state.orders.length > 0 || state.bots.some(b => !b.paused) || Object.keys(state.guards).length > 0,
  marks(bars, sym) { const out = []; for (const t of state.trades) { if (t.sym !== sym || !bars.length || t.t < bars[0].time) continue; let i = bars.length - 1; while (i > 0 && bars[i].time > t.t) i--; out.push({ time: bars[i].time, buy: t.qty > 0, text: `Paper ${t.qty > 0 ? "buy" : "sell"}` }); } return out.sort((a, b) => a.time - b.time); },
  robot(c) { App.side("paper"); picked = new Set(c.ids); $("botneed").value = c.need; $("pnew").open = true; ruleList(); $("pnew").scrollIntoView({ block: "start" }); },
};
addEventListener("minutt:data", update);
addEventListener("minutt:chart", () => { $("pprice").value = ""; if ($("pnew").open) ruleList(); else ticket(); });
addEventListener("storage", e => { if (e.key === KEY) { state = read(); draw(); } });
draw(); update();
}
