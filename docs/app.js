{
const $ = id => document.getElementById(id), LC = LightweightCharts;
const load = (k, d) => { try { return JSON.parse(localStorage.getItem("minutt." + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem("minutt." + k, JSON.stringify(v)); } catch {} };

const S = { sym: load("sym", "EQNR_OL"), tf: load("tf", "5m"), kind: load("kind", "Candles"), log: load("log", false), on: load("on", ["ema20", "volume"]), draw: load("draw", {}), alerts: load("alerts", []), theme: load("theme", null), stars: load("stars", []), where: "mine", order: "name" };
let europe = [], euUpdated = 0, limit = 60, overlay = null;
let index = [], quotes = {}, updated = 0, bars = [], tool = null, pending = null, shown = "", job = 0;

const INDICATORS = { volume: "Volume", ema20: "EMA 20", ema50: "EMA 50", sma200: "SMA 200", boll: "Bollinger bands 20, 2", vwap: "VWAP, daily reset", rsi: "RSI 14", macd: "MACD 12, 26, 9", insiders: "Insider trades (Oslo, 1D)", forum: "3-star forum sentiment graph (Oslo, 1D)" };
const KINDS = { Candles: LC.CandlestickSeries, Bars: LC.BarSeries, Line: LC.LineSeries, Area: LC.AreaSeries };
const HINTS = { trend: "Click two points on the chart", level: "Click a price on the chart", fib: "Click the start of the move, then the end" };
const intraday = () => ["1m", "5m", "15m", "1h"].includes(S.tf);

const digits = v => { const a = Math.abs(v); return a >= 1000 ? 1 : a >= 20 ? 2 : a >= 1 ? 3 : 5; };
const num = (v, d = digits(v)) => v == null ? "" : v.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
const big = v => v.toLocaleString("en-GB", { notation: "compact", maximumFractionDigits: 1 });
const move = q => q.prev ? (q.last / q.prev - 1) * 100 : null;
const pct = v => v == null ? "" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2) + "%";
const tone = v => v > 0 ? "up" : v < 0 ? "down" : "";
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const find = id => index.find(s => s.id === id) || europe.find(s => s.id === id), current = () => find(S.sym);

/* colours, read from the stylesheet so both themes stay in one place */
const probe = document.body.appendChild(el("i", { hidden: true }));
const col = n => { probe.style.color = `var(--${n})`; return getComputedStyle(probe).color; };
const fade = (c, a) => c.replace("rgb(", "rgba(").replace(")", `,${a})`);
let C = {};

const chart = LC.createChart($("chart"), { autoSize: true, layout: { attributionLogo: false, fontFamily: "'Schibsted Grotesk',sans-serif", fontSize: 12 }, crosshair: { mode: LC.CrosshairMode.Normal }, rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, rightOffset: 6 } });
const drawings = new Drawings();
let main = null, extra = [], alertLines = [];

function paint() {
  if (S.theme) document.documentElement.dataset.theme = S.theme;
  C = Object.fromEntries(["panel", "ink", "soft", "line", "up", "down"].map(k => [k, col(k)]));
  Drawings.ink = C.ink;
  $("theme").textContent = getComputedStyle(document.documentElement).colorScheme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme:dark)").matches) ? "Light" : "Dark";
  chart.applyOptions({ layout: { background: { color: C.panel }, textColor: C.soft, panes: { separatorColor: C.line } }, grid: { vertLines: { visible: false }, horzLines: { color: fade(C.line, .5) } } });
}

function build() {
  for (const s of extra) chart.removeSeries(s);
  if (main) chart.removeSeries(main);
  extra = []; alertLines = [];
  while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1);
  const oc = S.kind === "Candles" || S.kind === "Bars", ref = bars.length ? bars[bars.length - 1].close : 1, d = digits(ref);
  const look = { Candles: { upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down }, Bars: { upColor: C.up, downColor: C.down }, Line: { color: C.ink, lineWidth: 2 }, Area: { lineColor: C.ink, lineWidth: 2, topColor: fade(C.ink, .22), bottomColor: fade(C.ink, 0) } }[S.kind];
  main = chart.addSeries(KINDS[S.kind], { ...look, priceFormat: { type: "price", precision: d, minMove: 10 ** -d } });
  main.setData(oc ? bars : bars.map(b => ({ time: b.time, value: b.close })));
  chart.priceScale("right").applyOptions({ mode: S.log ? 1 : 0, scaleMargins: { top: .1, bottom: S.on.includes("volume") ? .22 : .06 } });
  chart.timeScale().applyOptions({ timeVisible: intraday(), secondsVisible: false });
  main.attachPrimitive(drawings);
  const inside = S.on.includes("insiders") ? bars.filter(b => b.buy + b.sell >= .1).map(b => { const net = b.buy - b.sell; return { time: b.time, position: net >= 0 ? "belowBar" : "aboveBar", shape: "circle", color: net >= 0 ? C.up : C.down, text: innerWidth > 900 ? `${net >= 0 ? "Bought" : "Sold"} ${num(Math.abs(net), 1)}m` : "" }; }) : [];
  if (inside.length) LC.createSeriesMarkers(main, inside);
  const mine = window.PaperUI?.marks(bars, S.sym) || [];
  if (mine.length) LC.createSeriesMarkers(main, mine.map(t => ({ time: t.time, position: t.buy ? "belowBar" : "aboveBar", shape: "square", color: t.buy ? C.up : C.down, text: t.text })));
  const combo = window.Combine?.(bars), marks = overlay || combo?.trades;
  if (marks) LC.createSeriesMarkers(main, marks.map(t => ({ time: t.time, position: t.buy ? "belowBar" : "aboveBar", shape: t.buy ? "arrowUp" : "arrowDown", color: t.buy ? C.up : C.down, text: innerWidth > 900 && marks.length < 40 ? (t.buy ? "Buy" : "Sell") : "" })));

  const close = bars.map(b => b.close), at = a => bars.map((b, i) => a[i] == null ? { time: b.time } : { time: b.time, value: a[i] });
  const add = (type, data, opt, pane = 0) => { const s = chart.addSeries(type, { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...opt }, pane); s.setData(data); extra.push(s); return s; };
  const line = (a, color, opt = {}, pane) => add(LC.LineSeries, at(a), { color, lineWidth: 1, ...opt }, pane);
  const on = k => S.on.includes(k);
  if (on("volume")) {
    const v = add(LC.HistogramSeries, bars.map(b => ({ time: b.time, value: b.volume, color: fade(b.close >= b.open ? C.up : C.down, .35) })), { priceScaleId: "vol", priceFormat: { type: "volume" } });
    v.priceScale().applyOptions({ scaleMargins: { top: .84, bottom: 0 } });
  }
  if (on("ema20")) line(Ind.ema(close, 20), "#d18a00", { lineWidth: 2 });
  if (on("ema50")) line(Ind.ema(close, 50), "#3f7fb5", { lineWidth: 2 });
  if (on("sma200")) line(Ind.sma(close, 200), "#8a6d5a", { lineWidth: 2 });
  if (on("vwap") && intraday()) line(Ind.vwap(bars), C.ink, { lineStyle: 2 });
  if (on("boll")) { const b = Ind.bollinger(close, 20, 2); line(b.up, C.soft); line(b.low, C.soft); }
  let pane = 1; const label = (i, text) => LC.createTextWatermark(chart.panes()[i], { horzAlign: "left", vertAlign: "top", lines: [{ text, color: C.soft, fontSize: 12, fontFamily: "'Schibsted Grotesk',sans-serif" }] });
  if (on("rsi")) { const s = line(Ind.rsi(close, 14), C.ink, { lineWidth: 2, title: "RSI", lastValueVisible: true }, pane); for (const price of [30, 70]) s.createPriceLine({ price, color: C.line, lineStyle: 2, axisLabelVisible: false }); chart.panes()[pane++].setStretchFactor(.28); }
  if (on("macd")) {
    const m = Ind.macd(close);
    add(LC.HistogramSeries, bars.map((b, i) => m.hist[i] == null ? { time: b.time } : { time: b.time, value: m.hist[i], color: fade(m.hist[i] >= 0 ? C.up : C.down, .5) }), {}, pane);
    line(m.line, C.ink, { lineWidth: 2, title: "MACD" }, pane); line(m.signal, "#d18a00", { lineWidth: 2 }, pane); chart.panes()[pane++].setStretchFactor(.28);
  }
  if (on("forum") && bars.some(b => b.posts != null)) { // bars: that day, line: last five days, zero in the middle
    const pf = { priceFormat: { type: "price", precision: 2, minMove: .01 } }, up = C.up, down = C.down;
    add(LC.HistogramSeries, bars.map(b => b.posts ? { time: b.time, value: b.mood, color: fade(b.mood >= 0 ? up : down, .35) } : { time: b.time }), pf, pane);
    add(LC.BaselineSeries, at(Lab.operand(bars, "mood", 5)), { ...pf, baseValue: { type: "price", price: 0 }, topLineColor: up, bottomLineColor: down, topFillColor1: fade(up, .3), topFillColor2: fade(up, .03), bottomFillColor1: fade(down, .03), bottomFillColor2: fade(down, .3), lineWidth: 2, lastValueVisible: true }, pane)
      .createPriceLine({ price: 0, color: C.soft, lineStyle: 0, lineWidth: 1, axisLabelVisible: false });
    label(pane, "3-star sentiment: line is the last 5 days, bars are each day"); chart.panes()[pane++].setStretchFactor(.32);
  }
  if (combo) { // return in % from the first to the last chosen day
    const pf = { priceFormat: { type: "custom", minMove: .01, formatter: v => pct(v) } }, line = k => { const m = new Map(combo.line.map(p => [p.time, p[k]])); return bars.map(b => m.has(b.time) ? { time: b.time, value: m.get(b.time) } : { time: b.time }); };
    add(LC.LineSeries, line("hold"), { ...pf, color: C.soft, lineWidth: 1 }, pane);
    add(LC.BaselineSeries, line("value"), { ...pf, baseValue: { type: "price", price: 0 }, topLineColor: C.up, bottomLineColor: C.down, topFillColor1: fade(C.up, .25), topFillColor2: fade(C.up, .02), bottomFillColor1: fade(C.down, .02), bottomFillColor2: fade(C.down, .25), lineWidth: 2, lastValueVisible: true }, pane);
    label(pane, `Combination ${pct(combo.result)}, holding ${pct(combo.hold)} (thin line)`); chart.panes()[pane++].setStretchFactor(.4);
  }
  if (pane > 1) chart.panes()[0].setStretchFactor(1);
  drawings.set(S.draw[S.sym] || [], bars.map(b => b.time));
  showAlerts(); legend(); signalNote(); window.RelateUI?.(bars, S.on, INDICATORS);
}

function legend(b = bars[bars.length - 1]) {
  if (!b) { $("legend").textContent = ""; return; }
  const c = tone(b.close - b.open);
  $("legend").replaceChildren(...[["Open", b.open], ["High", b.high], ["Low", b.low], ["Close", b.close]].map(([k, v]) => el("span", {}, k + " ", el("b", { className: c, textContent: num(v) }))), el("span", {}, "Volume ", el("b", { textContent: big(b.volume) })));
}

function quote() {
  const s = current(), q = quotes[S.sym]; if (!s || !q) return;
  const m = move(q);
  $("name").textContent = s.name; $("sub").textContent = `${s.symbol}, ${s.group}${s.currency ? ", " + s.currency : ""}`;
  $("star").hidden = !s.eu; $("star").textContent = S.stars.includes(s.id) ? "Remove from my list" : "Add to my list";
  $("last").textContent = num(q.last); $("chg").textContent = m == null ? "" : `${q.last >= q.prev ? "+" : "−"}${num(Math.abs(q.last - q.prev), digits(q.last))}  ${pct(m)}`; $("chg").className = tone(m);
  $("stats").replaceChildren(...[["Previous close", num(q.prev)], ["Day low", num(q.low)], ["Day high", num(q.high)], ["Volume", q.volume ? big(q.volume) : "n/a"]].map(([k, v]) => el("div", {}, el("dt", { textContent: k }), el("dd", { textContent: v }))));
  document.title = `${num(q.last)} ${s.name} | Minutt`;
}

function spark(q) {
  const v = q.spark, lo = Math.min(...v, q.prev ?? Infinity), hi = Math.max(...v, q.prev ?? -Infinity), y = x => 24 - (x - lo) / (hi - lo || 1) * 22;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("viewBox", "0 0 62 26"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("class", tone(move(q)));
  const p = document.createElementNS(svg.namespaceURI, "polyline"); p.setAttribute("points", v.map((x, i) => `${(i / (v.length - 1 || 1) * 60 + 1).toFixed(1)},${y(x).toFixed(1)}`).join(" ")); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "1.5");
  svg.append(p); return svg;
}

// The search box looks through everything. Without a search, the menu decides what is listed.
function matches() {
  const f = $("search").value.trim().toLowerCase(), has = s => quotes[s.id], mine = () => [...S.stars.map(find).filter(Boolean).map(s => ({ ...s, group: "Added by me" })), ...index];
  let list = f ? [...index, ...europe].filter(s => `${s.name} ${s.symbol}`.toLowerCase().includes(f)) : S.where === "mine" ? mine() : S.where === "all" ? europe : europe.filter(s => s.group === S.where);
  list = list.filter(has);
  if (f) { const rank = s => s.symbol.toLowerCase().startsWith(f) || s.name.toLowerCase().startsWith(f) ? 0 : 1; return list.sort((a, b) => rank(a) - rank(b)); }
  if (S.where === "mine" || S.order === "name") return list;
  // Movers: only stocks that traded in the newest session, so a week-old jump does not lead.
  const newest = Math.max(...list.map(s => quotes[s.id].t)), sign = S.order === "up" ? -1 : 1;
  return list.filter(s => move(quotes[s.id]) != null && quotes[s.id].t > newest - 57600).sort((a, b) => sign * (move(quotes[a.id]) - move(quotes[b.id])));
}
function board() {
  const out = [], list = matches(), grouped = S.where === "mine" && !$("search").value.trim(); let g = null;
  for (const s of list.slice(0, limit)) {
    const q = quotes[s.id], m = move(q);
    if (grouped && s.group !== g) out.push(el("h2", { textContent: g = s.group }));
    const b = el("button", { type: "button", className: "row", onclick: () => pick(s.id) }, el("span", { textContent: s.name }, el("small", { textContent: s.symbol })), q.spark ? spark(q) : el("small", { textContent: s.currency || "" }), el("span", { className: "n", textContent: num(q.last) }, el("small", { className: tone(m), textContent: pct(m) })));
    b.setAttribute("aria-current", s.id === S.sym); out.push(b);
  }
  if (list.length > limit) out.push(el("button", { type: "button", id: "more", textContent: `Show more, ${(list.length - limit).toLocaleString("en-GB")} left`, onclick: () => { limit += 120; board(); } }));
  if (!list.length) out.push(el("p", { className: "lead", textContent: !europe.length && S.where !== "mine" ? "No European prices stored yet. Start the “Collect all of Europe” workflow on GitHub." : "No match." }));
  const at = $("board").contains(document.activeElement) ? [...$("board").querySelectorAll("button")].indexOf(document.activeElement) : -1;
  $("board").replaceChildren(...out); if (at >= 0) $("board").querySelectorAll("button")[at]?.focus();
}
function places() {
  const n = {}; for (const s of europe) n[s.group] = (n[s.group] || 0) + 1;
  $("where").replaceChildren(...[["mine", "My list"], ["all", `All of Europe (${europe.length.toLocaleString("en-GB")})`], ...Object.keys(n).sort().map(c => [c, `${c} (${n[c]})`])].map(([value, textContent]) => el("option", { value, textContent })));
  $("where").value = S.where;
}
places();
async function loadEurope() {
  const e = await Data.europe(); euUpdated = Date.now(); if (!e) return;
  europe = e.rows.map(r => ({ id: r[0], symbol: r[1], name: r[2], group: r[3], currency: r[4], days: e.days, eu: true }));
  for (const r of e.rows) quotes[r[0]] = { last: r[5], prev: r[6], high: r[7], low: r[8], volume: r[9], t: r[10] };
  places();
}

async function show() {
  const s = current(); if (!s) return;
  const mine = ++job, key = S.sym + S.tf;
  let b; try { b = await Data.bars(s, S.tf); } catch { if (mine === job) message("Could not load this chart. Trying again at the next refresh."); return; }
  if (mine !== job) return; // the user has already moved on to something else
  const changed = shown !== key; if (changed) overlay = null;
  message(b.length ? "" : "No prices stored for this view yet.");
  const range = shown === key ? chart.timeScale().getVisibleLogicalRange() : null, grew = b.length - bars.length, follow = range && range.to >= bars.length - 1;
  bars = b; build();
  if (range) chart.timeScale().setVisibleLogicalRange(follow ? { from: range.from + grew, to: range.to + grew } : range);
  else { chart.priceScale("right").applyOptions({ autoScale: true }); chart.timeScale().setVisibleLogicalRange({ from: b.length - Math.min(b.length, innerWidth < 900 ? 70 : 160), to: b.length + 5 }); }
  shown = key; if (changed) dispatchEvent(new Event("minutt:chart"));
}
const message = t => { $("empty").textContent = t; $("empty").hidden = !t; };

/* alerts: checked against the bars between two refreshes, so a quick spike still counts */
function checkAlerts(before) {
  for (const a of S.alerts) {
    const q = quotes[a.sym], old = before[a.sym]; if (a.hit || !q || !old) continue;
    const lo = Math.min(old.last, q.last, q.low < old.low ? q.low : Infinity), hi = Math.max(old.last, q.last, q.high > old.high ? q.high : -Infinity);
    if (a.price < lo || a.price > hi) continue;
    a.hit = true;
    const text = `${find(a.sym)?.name || a.sym} crossed ${num(a.price)}`;
    $("hint").textContent = text;
    try { if (Notification.permission === "granted") new Notification("Minutt", { body: text }); } catch {}
  }
  save("alerts", S.alerts);
}
function showAlerts() {
  for (const l of alertLines) main.removePriceLine(l);
  const mine = S.alerts.filter(a => a.sym === S.sym);
  alertLines = main ? mine.filter(a => !a.hit).map(a => main.createPriceLine({ price: a.price, color: C.down, lineStyle: 2, title: "Alert" })) : [];
  $("alerts").replaceChildren(...mine.map(a => el("li", { className: a.hit ? "hit" : "" }, `${num(a.price)}${a.hit ? " crossed" : ""}`, el("button", { type: "button", textContent: "Remove", onclick: () => { S.alerts = S.alerts.filter(x => x !== a); save("alerts", S.alerts); showAlerts(); } }))));
}
$("alertform").onsubmit = e => {
  e.preventDefault();
  const price = parseFloat($("alertprice").value.replace(/\s/g, "").replace(",", "."));
  if (!(price > 0)) { $("hint").textContent = "Type a price first"; return; }
  S.alerts.push({ sym: S.sym, price }); save("alerts", S.alerts); $("alertprice").value = ""; showAlerts();
  try { if (Notification.permission === "default") Notification.requestPermission()?.catch?.(() => {}); } catch {}
};

/* Insider trades and sentiment only exist for some stocks and only on 1D, so say why nothing shows. */
let noted = 0;
async function signalNote() {
  const mine = ++noted, box = $("signote"), want = ["insiders", "forum"].filter(k => S.on.includes(k)); if (!want.length) { box.hidden = true; return; }
  const list = await Data.covered(); if (mine !== noted) return;
  const name = current()?.name || "This stock", out = [], button = (textContent, onclick) => el("button", { type: "button", textContent, onclick });
  if (!list.includes(S.sym)) {
    out.push(el("span", { textContent: `${name} has no insider or forum data, because nordnet-scraper does not follow it. Try:` }), ...index.filter(s => list.includes(s.id)).slice(0, 6).map(s => button(s.name, () => { if (S.tf !== "1D") setFrame("1D"); pick(s.id); })));
  } else if (S.tf !== "1D") out.push(el("span", { textContent: "Insider trades and sentiment show on 1D." }), button("Switch to 1D", () => setFrame("1D")));
  else {
    const day = t => new Date(t * 1000).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
    if (S.on.includes("insiders")) {
      let i = bars.length - 1; while (i >= 0 && !(bars[i].buy + bars[i].sell >= .1)) i--;
      if (i < 0) out.push(el("span", { textContent: "No insider trades found since 2020." }));
      else { const n = bars[i].buy - bars[i].sell; out.push(el("span", { textContent: `Last insider trade: ${n >= 0 ? "bought" : "sold"} ${num(Math.abs(n), 1)}m NOK on ${day(bars[i].time)}.` }), button("Show it", () => chart.timeScale().setVisibleLogicalRange({ from: i - 60, to: i + 60 }))); }
    }
    if (S.on.includes("forum")) { const n = bars.filter(b => b.posts).length, f = bars.findIndex(b => b.posts != null); out.push(el("span", { textContent: n ? `3-star posts on ${n} ${n === 1 ? "day" : "days"} since 17 November.` : "No posts by 3-star users since 17 November." })); if (n) out.push(button("Zoom to sentiment", () => chart.timeScale().setVisibleLogicalRange({ from: f - 8, to: bars.length + 2 }))); }
  }
  box.replaceChildren(...out); box.hidden = false;
}
function setFrame(k) { S.tf = k; save("tf", k); mark("tf", k); show(); }
// Ticking something that needs daily bars moves the chart there by itself.
async function needDaily() { if (S.tf !== "1D" && (await Data.covered()).includes(S.sym)) setFrame("1D"); }

/* controls */
const segment = (id, items, active, act) => { $(id).replaceChildren(...items.map(([k, label]) => { const b = el("button", { type: "button", textContent: label, onclick: () => act(k) }); b.dataset.k = k; return b; })); mark(id, active); };
const mark = (id, k) => $(id).querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.k === k));
segment("tf", ["1m", "5m", "15m", "1h", "1D", "1W", "1M"].map(x => [x, x]), S.tf, setFrame);
segment("kind", Object.keys(KINDS).map(x => [x, x]), S.kind, k => { S.kind = k; save("kind", k); mark("kind", k); redraw(); });
segment("draw", [["trend", "Trend line"], ["level", "Level"], ["fib", "Fibonacci"]], null, k => arm(tool === k ? null : k));
$("ind").replaceChildren(...Object.entries(INDICATORS).map(([k, label]) => el("label", {}, el("input", { type: "checkbox", id: "i-" + k, checked: S.on.includes(k), onchange: e => { S.on = e.target.checked ? [...S.on, k] : S.on.filter(x => x !== k); save("on", S.on); redraw(); if (e.target.checked && ["insiders", "forum"].includes(k)) needDaily(); } }), label)));
document.addEventListener("click", e => { if (!$("indbox").contains(e.target)) $("indbox").open = false; });
$("log").setAttribute("aria-pressed", S.log);
$("log").onclick = () => { S.log = !S.log; save("log", S.log); $("log").setAttribute("aria-pressed", S.log); redraw(); };
$("theme").onclick = () => { S.theme = $("theme").textContent.toLowerCase(); save("theme", S.theme); paint(); redraw(); };
$("search").oninput = () => { limit = 60; board(); };
$("where").onchange = () => { S.where = $("where").value; $("search").value = ""; limit = 60; $("order").disabled = S.where === "mine"; board(); };
$("order").onchange = () => { S.order = $("order").value; limit = 60; board(); };
$("order").disabled = true;
$("star").onclick = () => { S.stars = S.stars.includes(S.sym) ? S.stars.filter(x => x !== S.sym) : [...S.stars, S.sym]; save("stars", S.stars); quote(); board(); };
segment("side", [["prices", "Prices"], ["lab", "Strategy lab"], ["paper", "Paper"]], "prices", side);
function side(k) { mark("side", k); for (const x of ["prices", "lab", "paper"]) $(x).hidden = k !== x; document.querySelector("main").classList.toggle("wide", k !== "prices"); }
$("search").onkeydown = e => { if (e.key === "Enter") { const m = matches()[0]; if (m) { $("search").value = ""; pick(m.id); $("search").blur(); } } };
addEventListener("keydown", e => {
  if (e.target.matches("input,select") || e.ctrlKey || e.metaKey) return;
  if (e.key === "/") { e.preventDefault(); $("side").firstChild.click(); $("search").focus(); }
  if (e.key === "Escape") { arm(null); $("indbox").open = false; }
});
$("csv").onclick = () => {
  const text = "time,open,high,low,close,volume\n" + bars.map(b => [new Date(b.time * 1000).toISOString().slice(0, intraday() ? 16 : 10).replace("T", " "), b.open, b.high, b.low, b.close, b.volume].join()).join("\n");
  const a = el("a", { href: URL.createObjectURL(new Blob([text], { type: "text/csv" })), download: `${S.sym}_${S.tf}.csv` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
function redraw() { if (!bars.length) return; const r = chart.timeScale().getVisibleLogicalRange(); build(); if (r) chart.timeScale().setVisibleLogicalRange(r); }
function pick(id) { S.sym = id; save("sym", id); arm(null); quote(); board(); show(); if (innerWidth <= 900) scrollTo({ top: 0 }); }

/* drawing */
function arm(k) { tool = k; pending = null; drawings.ghost = null; drawings.update?.(); mark("draw", k); $("hint").textContent = k ? HINTS[k] : ""; $("chart").classList.toggle("drawing", !!k); }
function point(x, y) {
  if (!main || !bars.length || y > chart.panes()[0].getHeight()) return null;
  const price = main.coordinateToPrice(y), i = chart.timeScale().coordinateToLogical(x); if (price == null || i == null) return null;
  const n = bars.length - 1, step = n ? bars[n].time - bars[n - 1].time : 60;
  return { price, time: i > n ? bars[n].time + (i - n) * step : bars[Math.max(0, i)].time };
}
function keep(items) { S.draw[S.sym] = items; save("draw", S.draw); drawings.set(items); }
// Own click handling: the library ignores a second click that follows the first quickly.
let press = null;
$("chart").addEventListener("pointerdown", e => { press = [e.clientX, e.clientY]; }, true);
$("chart").addEventListener("pointerup", e => {
  if (!tool || !press || Math.hypot(e.clientX - press[0], e.clientY - press[1]) > 6) return;
  const r = $("chart").getBoundingClientRect(), a = point(e.clientX - r.left, e.clientY - r.top); if (!a) return;
  if (tool !== "level" && !pending) { pending = a; return; }
  keep([...(S.draw[S.sym] || []), { kind: tool, p: tool === "level" ? [a] : [pending, a] }]); arm(null);
}, true);
chart.subscribeCrosshairMove(p => {
  legend(p.logical != null && bars[p.logical] ? bars[p.logical] : undefined);
  if (tool && pending && p.point && !p.paneIndex) { const a = point(p.point.x, p.point.y); if (a) { drawings.ghost = { kind: tool, p: [pending, a] }; drawings.update?.(); } }
});
$("undo").onclick = () => keep((S.draw[S.sym] || []).slice(0, -1));
$("clear").onclick = () => keep([]);

/* refresh */
function status() {
  if (!updated) return;
  const m = Math.max(0, Math.floor((Date.now() / 1000 - updated) / 60));
  $("status").textContent = m < 5 ? `Prices saved ${m < 1 ? "just now" : m + " min ago"}` : `Last saved ${new Date(updated * 1000).toLocaleString("en-GB", { timeZone: "Europe/Oslo", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
}
async function tick() {
  try {
    if (await Data.refresh() || !index.length) {
      const [i, q] = await Promise.all([Data.index(), Data.quotes()]);
      if (!i || !q) throw Error("empty");
      const before = quotes; index = i.symbols; quotes = { ...quotes, ...q.quotes };
      if (Date.now() - euUpdated > 600000) {
        const job = loadEurope().then(board).catch(() => {}); job.then(() => dispatchEvent(new Event("minutt:data")));
        if (!current()) await job; // the last stock looked at is a European one
      }
      if (!current()) S.sym = index[0].id;
      const fresh = q.updated !== updated; updated = q.updated;
      if (fresh) { checkAlerts(before); quote(); board(); await show(); dispatchEvent(new Event("minutt:data")); }
    }
    status();
  } catch (e) {
    if (index.length) $("status").textContent = "Could not reach GitHub. Trying again shortly.";
    else { $("status").textContent = "No prices yet"; message("No prices found in the repo yet. Start the “Collect prices” workflow under the Actions tab on GitHub. The first run takes a few minutes, and this page picks it up by itself."); }
  }
}
let lastTick = 0; const every = window.MINUTT.refreshSeconds * 1000;
const beat = () => { if (Date.now() - lastTick >= every - 500 && (!document.hidden || S.alerts.some(a => !a.hit) || window.PaperUI?.active())) { lastTick = Date.now(); tick(); } };
paint(); matchMedia("(prefers-color-scheme:dark)").addEventListener("change", () => { paint(); redraw(); });
if (window.MINUTT_NOTICE) { $("notice").textContent = window.MINUTT_NOTICE; $("notice").hidden = false; }
beat(); setInterval(beat, 5000); setInterval(status, 20000); document.addEventListener("visibilitychange", beat);
window.App = { side, find, pick, num, current, quotes: () => quotes, redraw, needDaily, $, el, load, save, pct, tone, bars: () => bars, frame: () => S.tf, title: () => current()?.name, intraday, col, overlay(t) { overlay = t; redraw(); } };
}
