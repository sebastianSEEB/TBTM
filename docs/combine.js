// The Combine section of the Indicators menu: one combination, one period, one return.
{
const { $, el, load, save, pct, tone } = App;
const C = load("combine", { ids: [], need: "all", from: "", to: "" });
const all = () => [...Lab.RULES, ...load("ownrules", [])], sec = d => Date.parse(d + "T00:00Z") / 1000, iso = t => new Date(t * 1000).toISOString().slice(0, 10);
const day = t => new Date(t * 1000).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const fits = r => Lab.uses(r, Lab.DAILY) ? App.frame() === "1D" && App.bars().some(b => b.buy != null) : App.intraday() || !Lab.uses(r, ["vwap"]);
const need = n => C.need === "all" ? n : C.need === "any" ? 1 : (n >> 1) + 1;
const set = () => { save("combine", C); App.redraw(); };

function parts() {
  $("cparts").replaceChildren(...all().map(r => {
    const ok = fits(r), box = el("input", { type: "checkbox", id: "c-" + r.id, checked: C.ids.includes(r.id), disabled: !ok && !Lab.uses(r, Lab.DAILY) && !C.ids.includes(r.id), onchange: e => { if (e.target.checked && Lab.uses(r, Lab.DAILY)) App.needDaily(); C.ids = e.target.checked ? [...C.ids, r.id] : C.ids.filter(x => x !== r.id); set(); } });
    return el("label", {}, box, el("span", { textContent: r.name + (ok ? "" : Lab.uses(r, ["vwap"]) ? " (1m to 1h only)" : " (Oslo stocks, 1D only)") }));
  }));
}
function say(...x) { $("cresult").replaceChildren(...x.map(t => typeof t === "string" ? el("p", { textContent: t }) : t)); }

// Called by the chart each time it is drawn. Returns what to draw, or nothing.
window.Combine = bars => {
  const rules = all().filter(r => C.ids.includes(r.id));
  if (!rules.length) { say(); return null; }
  const off = rules.filter(r => !fits(r));
  if (off.length) { say(`“${off[0].name}” has no data on this chart. ${Lab.uses(off[0], ["vwap"]) ? "Pick 1m to 1h" : "Pick an Oslo stock and 1D"}, or untick it.`); return null; }
  const a = C.from ? sec(C.from) : -Infinity, b = C.to ? sec(C.to) + 86399 : Infinity;
  if (a > b) { say("The from date is after the to date."); return null; }
  const typed = parseFloat($("fee").value.replace(",", ".")), fee = typed >= 0 && typed < 10 ? typed : .1, r = Lab.between({ bars, rules, need: need(rules.length), fee, from: a, to: b });
  if (!r) { say("These indicators have no data in that period. Try a later or longer one."); return null; }
  const out = [el("b", { className: "big " + tone(r.result), textContent: pct(r.result) }), `${day(r.start)} to ${day(r.end)}. Just holding gave ${pct(r.hold)}.`, `${r.buys} ${r.buys === 1 ? "buy" : "buys"}, in the stock ${Math.round(r.inside)}% of the time, deepest fall ${r.fall.toFixed(1)}%. Cost ${fee}% per trade.`];
  if (r.late) out.push("It starts here because that is the first day all the ticked indicators have data.");
  if (r.buys < 10) out.push(el("p", { className: "warn", textContent: r.buys ? `Only ${r.buys} ${r.buys === 1 ? "buy" : "buys"}, so luck can explain this result.` : "It never bought, so the money stayed in cash." }));
  if (["5m", "15m", "1h", "1D"].includes(App.frame())) out.push(el("button", { type: "button", textContent: "Trade this automatically", onclick: () => { $("indbox").open = false; PaperUI.robot(C); } }));
  say(...out); return r;
};

$("cneed").value = C.need; $("cfrom").value = C.from; $("cto").value = C.to;
$("cneed").onchange = () => { C.need = $("cneed").value; set(); };
for (const k of ["from", "to"]) $("c" + k).onchange = () => { C[k] = $("c" + k).value; set(); };
const period = from => { C.from = from; C.to = ""; $("cfrom").value = from; $("cto").value = ""; set(); };
const back = m => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - m); return iso(d / 1000); };
$("cquick").replaceChildren(...[["1 month", () => back(1)], ["6 months", () => back(6)], ["1 year", () => back(12)], ["All", () => ""]].map(([textContent, f]) => el("button", { type: "button", textContent, onclick: () => period(f()) })));
$("fee").addEventListener("change", () => App.redraw());
$("indbox").addEventListener("toggle", () => { if ($("indbox").open) parts(); }); // picks up own rules and the open chart
addEventListener("minutt:chart", parts); parts();
}
