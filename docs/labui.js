{
const { $, el, load, save, pct, tone } = App;
let own = load("ownrules", []), ticked = new Set(load("ticked", Lab.RULES.filter(r => !r.intraday && !Lab.uses(r, Lab.DAILY)).map(r => r.id))), worker = null, last = null;
const MAX = 18, FORUM = ["posts", "mood"], NEED = 165;
const has = k => App.bars().some(b => b[k] != null), forumDays = () => App.bars().filter(b => b.posts != null).length;
// Rules that cannot work on this chart are left out. Forum rules show greyed until there is enough history.
const usable = () => [...Lab.RULES, ...own].filter(r => (App.intraday() || !Lab.uses(r, ["vwap"])) && (!Lab.uses(r, Lab.DAILY) || App.frame() === "1D" && has("buy")));
const waiting = r => Lab.uses(r, FORUM) && forumDays() < NEED, chosen = () => usable().filter(r => ticked.has(r.id) && !waiting(r));
const number = v => parseFloat(String(v).replace(",", "."));

function list() {
  $("rules").replaceChildren(...usable().map(r => {
    const box = el("input", { type: "checkbox", id: "r-" + r.id, checked: ticked.has(r.id) && !waiting(r), disabled: waiting(r), onchange: e => { e.target.checked ? ticked.add(r.id) : ticked.delete(r.id); save("ticked", [...ticked]); count(); } });
    const row = el("div", { className: "rule" }, el("label", { className: "check" }, box, el("span", { textContent: r.name }, waiting(r) ? el("small", { textContent: `Needs about ${NEED} days of forum history, has ${forumDays()}` }) : "")));
    if (own.includes(r)) row.append(el("button", { type: "button", textContent: "Delete", ariaLabel: "Delete " + r.name, onclick: () => { own = own.filter(x => x !== r); ticked.delete(r.id); save("ownrules", own); save("ticked", [...ticked]); list(); } }));
    return row;
  }));
  count();
}
function count() {
  const n = chosen().length, b = $("runlab"); if (worker) return;
  b.disabled = !n || n > MAX;
  b.textContent = !n ? "Tick at least one rule" : n > MAX ? `Tick ${MAX} rules or fewer` : `Test all ${Lab.count(n).toLocaleString("en-GB")} combinations`;
}

/* own rules */
function condition(id, d) {
  const pick = (v, label) => { const s = el("select", { ariaLabel: label }, ...Object.entries(Lab.OPERANDS).map(([value, [textContent]]) => el("option", { value, textContent }))); s.value = v; return s; };
  const a = pick(d[0], "First indicator"), an = el("input", { value: d[1], inputMode: "decimal", ariaLabel: "First setting" }), b = pick(d[3], "Second indicator"), bn = el("input", { value: d[4], inputMode: "decimal", ariaLabel: "Second setting" });
  const op = el("select", { ariaLabel: "Comparison" }, el("option", { value: ">", textContent: "is above" }), el("option", { value: "<", textContent: "is below" })); op.value = d[2];
  const fit = (s, n, reset) => { const def = Lab.OPERANDS[s.value][1]; n.hidden = def == null; if (reset && def != null) n.value = def; };
  a.onchange = () => fit(a, an, true); b.onchange = () => fit(b, bn, true); fit(a, an); fit(b, bn);
  $(id).replaceChildren(a, an, op, b, bn);
  return () => {
    const val = (s, n) => { if (n.hidden) return 0; const v = number(n.value), whole = s.value !== "num"; if (!isFinite(v) || whole && (v < 2 || v > 400 || v % 1)) throw Error(whole ? "Settings must be whole numbers from 2 to 400." : "Type a number to compare with."); return v; };
    return [a.value, val(a, an), op.value, b.value, val(b, bn)];
  };
}
const readIn = condition("cond-in", ["rsi", 10, ">", "num", 55]), readOut = condition("cond-out", ["close", 0, "<", "ema", 20]);
const words = ([a, an, op, b, bn]) => { const w = (k, n) => k === "num" ? n : Lab.OPERANDS[k][0] + (Lab.OPERANDS[k][1] == null ? "" : " " + n); return `${w(a, an)} ${op === ">" ? "above" : "below"} ${w(b, bn)}`; };
$("hasout").onchange = () => { $("cond-out").hidden = !$("hasout").checked; };
$("ownform").onsubmit = e => {
  e.preventDefault();
  try {
    const r = { id: "own-" + Date.now().toString(36), in: readIn() }; if ($("hasout").checked) r.out = readOut();
    r.name = $("ruletitle").value.trim() || words(r.in) + (r.out ? ", out when " + words(r.out) : "");
    own.push(r); ticked.add(r.id); save("ownrules", own); save("ticked", [...ticked]); $("ruletitle").value = ""; $("own").open = false; list();
    $("labmsg").textContent = `Added “${r.name}”.${usable().includes(r) ? "" : Lab.uses(r, ["vwap"]) ? " VWAP rules show on 1m to 1h charts." : " It shows on daily charts of Oslo stocks."}`;
  } catch (err) { $("labmsg").textContent = err.message; }
};

/* testing */
function stop() { worker?.terminate(); worker = null; count(); }
$("runlab").onclick = () => {
  if (worker) { stop(); $("labmsg").textContent = "Stopped."; return; }
  const fee = number($("fee").value); if (!(fee >= 0 && fee < 10)) { $("labmsg").textContent = "Cost must be a number from 0 to 10."; return; }
  const job = { bars: App.bars(), rules: chosen(), fee, rank: $("rank").value };
  $("result").replaceChildren(); App.overlay(null); $("labmsg").textContent = "Testing"; $("runlab").textContent = "Stop";
  worker = new Worker("lab.js");
  worker.onerror = () => { stop(); $("labmsg").textContent = "The test could not start in this browser."; };
  worker.onmessage = ({ data }) => {
    if (data.progress) { $("labmsg").textContent = `Testing, ${Math.round(data.progress * 100)}% done`; return; }
    stop();
    if (data.error) { $("labmsg").textContent = data.error; return; }
    last = job; show(data.done);
  };
  worker.postMessage(job);
};

const day = t => new Date(t * 1000).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
function show(r) {
  $("labmsg").textContent = "";
  if (!r.top.length) { $("labmsg").textContent = "No combination traded at least 5 times, so there is nothing to rank. Try a longer history or other rules."; return; }
  const n = r.top.length, share = Math.round(r.beatAll * 100), measure = last.rank === "return" ? "on return" : "on return for the risk";
  const cards = r.top.map((t, i) => {
    const names = t.ids.map(id => last.rules.find(x => x.id === id).name), b = el("button", { type: "button", className: "combo", onclick: () => open(t, b) },
      el("strong", { textContent: `${i + 1}. ${names.length === 1 ? names[0] : t.need === names.length ? `All ${names.length} agree` : `At least ${t.need} of ${names.length} agree`}` }),
      names.length > 1 ? el("span", { className: "names", textContent: names.join(" + ") }) : "",
      el("span", { className: "figs" }, el("span", {}, "Learned ", el("b", { className: tone(t.train), textContent: pct(t.train) })), el("span", {}, "Unseen ", el("b", { className: tone(t.test), textContent: pct(t.test) })), el("span", { textContent: `${t.buys[0] + t.buys[1]} buys` })));
    return b;
  });
  $("result").replaceChildren(
    el("h2", { textContent: `Best on ${App.title()}, ${App.frame()} bars` }),
    el("p", { textContent: `${r.tested.toLocaleString("en-GB")} combinations tested. Ranked on ${day(r.span[0])} to ${day(r.span[1])} (“learned”), then checked on ${day(r.span[1])} to ${day(r.span[2])} (“unseen”). Just holding gave ${pct(r.hold[0])} and ${pct(r.hold[1])}.` }),
    el("p", { className: "verdict", textContent: `${r.beatTop} of the top ${n} beat holding ${measure} in the unseen period. Picking any combination at random did so ${share}% of the time. ${r.beatTop / n > r.beatAll + .15 ? "The ranking did better than chance here, but the top ones are close relatives and this is one stock in one period, so treat it as weak evidence." : "So the ranking added little here, and the learned figures are mostly luck."}` }),
    el("div", { id: "detail" }), ...cards);
  open(r.top[0], cards[0]);
}
function open(t, b) {
  $("result").querySelectorAll(".combo").forEach(x => x.setAttribute("aria-pressed", x === b));
  const d = Lab.detail({ ...last, rules: last.rules.filter(r => t.ids.includes(r.id)) }, t.need), step = Math.max(1, Math.floor(d.line.length / 300)), pts = d.line.filter((_, i) => i % step === 0 || i === d.line.length - 1);
  const v = pts.flat(), lo = Math.log(Math.min(...v)), hi = Math.log(Math.max(...v)), X = i => i / (pts.length - 1) * 380, Y = y => 118 - (Math.log(y) - lo) / (hi - lo || 1) * 112, path = k => pts.map((p, i) => X(i).toFixed(1) + "," + Y(p[k]).toFixed(1)).join(" ");
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), add = (tag, a) => { const e = document.createElementNS(ns, tag); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); };
  svg.setAttribute("viewBox", "0 0 380 122"); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "Value over time, the strategy against holding");
  const cut = d.cut / d.line.length * 380;
  add("rect", { x: cut, y: 0, width: 380 - cut, height: 122, class: "unseen" }); add("polyline", { points: path(1), class: "holding" }); add("polyline", { points: path(0), class: "strategy" });
  $("detail").replaceChildren(svg, el("p", { textContent: `Thick line: this combination. Thin line: holding. Shaded: unseen. Deepest fall along the way ${d.drawdown.toFixed(1)}%. Buys and sells are marked on the chart.` }));
  App.overlay(d.trades);
}
addEventListener("minutt:chart", () => { if (worker) stop(); $("result").replaceChildren(); $("labmsg").textContent = ""; last = null; list(); });
list();
}
