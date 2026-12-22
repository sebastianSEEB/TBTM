// Reads the price files from GitHub and turns them into chart bars.
const Data = (() => {
  const cfg = window.MINUTT, raw = `https://raw.githubusercontent.com/${cfg.repo}/`;
  let base = null, cache = new Map();

  const github = {
    // raw.githubusercontent.com caches a branch for about five minutes. Asking for the newest
    // commit id first and reading files at that id gets around the wait. GitHub allows 60 such
    // questions an hour without a login, hence the 75 second refresh.
    async refresh() {
      const last = base;
      try {
        const r = await fetch(`https://api.github.com/repos/${cfg.repo}/commits/${cfg.branch}`, { headers: { Accept: "application/vnd.github.sha" }, cache: "no-store" });
        if (!r.ok) throw 0;
        base = raw + (await r.text()).trim() + "/";
      } catch { base = raw + cfg.branch + "/"; }
      return base !== last || base.endsWith(cfg.branch + "/");
    },
    async text(path) {
      // The all-Europe files sit on their own branch, saved about every ten minutes.
      const r = await fetch(path.startsWith("eu/") ? raw + cfg.wideBranch + path.slice(2) : base + path); if (r.status === 404) return ""; if (!r.ok) throw Error("HTTP " + r.status); return r.text(); },
  };
  // The private site: our own server holds the GitHub key and hands out the files.
  const heads = {};
  const get = async path => { const r = await fetch("/data/" + path); if (r.status === 404) return ""; if (!r.ok || r.redirected) throw Error("HTTP " + r.status); return r.text(); };
  const head = async branch => { const sha = (await get("head/" + branch)).trim(); if (!/^[0-9a-f]{40}$/.test(sha)) throw Error("No prices in " + branch); const same = heads[branch] === sha; heads[branch] = sha; return !same; };
  const proxy = {
    refresh: () => head("data"),
    async text(path) {
      if (!path.startsWith("eu/")) return get(`at/${heads.data}/${path}`);
      if (path === "eu/europe.json" || !heads["data-europe"]) await head("data-europe");
      return get(`at/${heads["data-europe"]}/${path.slice(3)}`);
    },
  };
  const src = window.MINUTT_SOURCE || (cfg.proxy ? proxy : github);

  const json = async p => { const t = await src.text(p); return t ? JSON.parse(t) : null; };
  const parse = t => t.split("\n").filter(Boolean).map(l => { const p = l.split(",").map(Number); return { time: p[0], open: p[1], high: p[2], low: p[3], close: p[4], volume: p[5] }; });
  // Finished days never change, so they are fetched once per visit.
  async function file(path, keep) {
    if (keep && cache.has(path)) return cache.get(path);
    const v = parse(await src.text(path)); if (keep) cache.set(path, v); return v;
  }

  // The chart library only knows UTC, so times are moved to Oslo time before drawing.
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Oslo", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric" });
  const offs = new Map();
  function oslo(t) {
    const h = Math.floor(t / 3600);
    if (!offs.has(h)) { const p = Object.fromEntries(fmt.formatToParts(h * 3600000).map(x => [x.type, +x.value])); offs.set(h, Date.UTC(p.year, p.month - 1, p.day, p.hour) / 1000 - h * 3600); }
    return t + offs.get(h);
  }
  const local = bars => bars.map(b => ({ ...b, time: oslo(b.time) }));

  function group(bars, key) {
    const out = [];
    for (const b of bars) {
      const k = key(b.time), p = out[out.length - 1];
      if (p && p.time === k) { p.high = Math.max(p.high, b.high); p.low = Math.min(p.low, b.low); p.close = b.close; p.volume += b.volume; }
      else if (!p || k > p.time) out.push({ ...b, time: k });
    }
    return out;
  }
  const floor = s => t => t - t % s;
  const week = t => { const d = Math.floor(t / 86400); return (d - (d + 3) % 7) * 86400; };
  const month = t => { const d = new Date(t * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000; };

  // Insider trades and forum activity for Oslo stocks, one line per day. Each line only holds
  // what was known by 16:00 that day. Days before a source existed stay empty, not zero.
  let meta = null;
  const covered = async () => { try { meta ??= await json("signals/meta.json"); } catch {} return meta?.symbols || []; };
  async function addSignals(sym, daily) {
    if (!sym.symbol?.endsWith(".OL")) return;
    try {
      meta ??= await json("signals/meta.json"); if (!meta?.symbols.includes(sym.id)) return;
      const t = await src.text(`signals/${sym.id}.csv`), rows = t.split("\n").filter(Boolean).map(l => l.split(",").map(Number)), day = d => d ? Date.parse(d + "T00:00Z") / 1000 : Infinity;
      const a = day(meta.insider_from), b = day(meta.forum_from); let k = 0;
      for (const bar of daily) {
        let buy = 0, sell = 0, posts = 0, mood = 0;
        for (; k < rows.length && rows[k][0] <= bar.time; k++) { const r = rows[k]; if (r[0] >= a) { buy += r[1]; sell += r[2]; } if (r[0] >= b) { posts += r[3]; mood += r[4] * r[3]; } }
        if (bar.time >= a) { bar.buy = buy / 1e6; bar.sell = sell / 1e6; }
        if (bar.time >= b) { bar.posts = posts; bar.mood = posts ? mood / posts : 0; }
      }
    } catch {} // the chart must work without them
  }

  async function bars(sym, tf) {
    const root = sym.eu ? "eu/" : "", days = sym.days.slice(sym.eu && tf !== "1m" ? -10 : -5), newest = days[days.length - 1];
    const min = local((await Promise.all(days.map(d => file(`${root}1m/${sym.id}/${d}.csv`, d !== newest)))).flat());
    if (tf === "1m") return min;
    if (["5m", "15m", "1h"].includes(tf)) {
      const s = { "5m": 300, "15m": 900, "1h": 3600 }[tf], start = min.length ? floor(3600)(min[0].time) : Infinity;
      const older = local(await file(`${root}${tf === "1h" ? "1h" : "5m"}/${sym.id}.csv`, true)).filter(b => b.time < start);
      return group([...older, ...min], floor(s));
    }
    const daily = (await file(`${root}1d/${sym.id}.csv`, true)).slice();
    // Days newer than the daily file are built from minute bars.
    for (const d of group(min, floor(86400))) {
      const end = daily[daily.length - 1];
      if (!end || d.time > end.time) daily.push(d);
      else if (d.time === end.time) daily[daily.length - 1] = { ...end, high: Math.max(end.high, d.high), low: Math.min(end.low, d.low), close: d.close, volume: Math.max(end.volume, d.volume) };
    }
    if (tf === "1D") await addSignals(sym, daily);
    return tf === "1D" ? daily : group(daily, tf === "1W" ? week : month);
  }
  return { refresh: () => src.refresh(), index: () => json("index.json"), quotes: () => json("quotes.json"), europe: () => json("eu/europe.json").catch(() => null), bars, oslo, covered };
})();
