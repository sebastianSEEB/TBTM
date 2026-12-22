"""Daily signals for Oslo stocks from the nordnet-scraper repo.

Writes signals/<id>.csv with one line per day that has something:
  t (UTC midnight of the trading day), insider buys and sales in NOK, forum posts, forum mood -1 to 1
Only daily totals are stored, never names or post texts.
signals/meta.json says from which day each source exists, so "no data" is not read as "nothing happened".
"""
import importlib.util
import json
import subprocess
import sys
import tempfile
from collections import defaultdict
from datetime import datetime, time as clock, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from store import slug, write_json, write_text

REPO = "https://github.com/sebastianSEEB/nordnet-scraper"
OSLO = ZoneInfo("Europe/Oslo")
CUTOFF = clock(16, 0)  # later than this counts for the next trading day


def trading_day(iso):
    d = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(OSLO)
    day = d.date() + timedelta(days=d.time() >= CUTOFF)
    while day.weekday() > 4:
        day += timedelta(days=1)
    return day


def lines(path):
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.strip():
                yield json.loads(line)


def insider_trades(repo):
    """The scraper's own parser reads the announcements, so both projects agree."""
    sys.path.insert(0, str(repo))
    try:
        spec = importlib.util.spec_from_file_location("nordnet_insiders", repo / "copytrade" / "insiders.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod.load_trades(str(repo / "nordnet_data" / "news"))
    finally:
        sys.path.remove(str(repo))


def build(repo, store):
    data = Path(repo) / "nordnet_data"
    tickers = json.loads((data / "prices" / "ticker_map.json").read_text(encoding="utf-8"))["tickers"]
    known = set(tickers.values())
    rows = defaultdict(lambda: [0.0, 0.0, 0, 0.0, 0.0])  # buys, sales, posts, mood * weight, weight

    for t in insider_trades(Path(repo)):
        ticker = f"{t['issuer']}.OL"
        if t["noise"] or not t["value_nok"] or not t["direction"] or ticker not in known:
            continue
        rows[ticker, trading_day(t["published"])][0 if t["direction"] > 0 else 1] += t["value_nok"]
    first_news = min(p.stem[-7:] for p in (data / "news").glob("messages_*.jsonl")) + "-01"

    score = {s["key"]: s for s in lines(data / "sentiment" / "scores.jsonl")}
    per_day, seen = defaultdict(int), set()
    for path in sorted((data / "archive").glob("posts_*.jsonl")):
        for p in lines(path):
            ticker = tickers.get(p["slug"])
            if not ticker or p["key"] in seen or not p.get("posted_at"):
                continue
            seen.add(p["key"])
            day = trading_day(p["posted_at"])
            per_day[day] += 1
            r, s = rows[ticker, day], score.get(p["key"])
            r[2] += 1
            if s and s["relevance"] > 0:
                r[3] += s["sentiment"] * s["relevance"]
                r[4] += s["relevance"]
    # The archive has stray old posts. The forum starts on the first day of steady collection.
    first_forum = min((d for d, n in per_day.items() if n >= 100), default=None)

    out = defaultdict(list)
    for (ticker, day), (buy, sell, posts, mood, weight) in sorted(rows.items(), key=lambda x: (x[0][0], x[0][1])):
        t = int(datetime(day.year, day.month, day.day, tzinfo=timezone.utc).timestamp())
        out[ticker].append(f"{t},{buy:.0f},{sell:.0f},{posts},{mood / weight if weight else 0:.3f}\n")
    for ticker in known:
        write_text(store.root / "signals" / f"{slug(ticker)}.csv", "".join(out[ticker]))
    write_json(store.root / "signals" / "meta.json", {
        "insider_from": first_news, "forum_from": first_forum.isoformat() if first_forum else None,
        "symbols": sorted(slug(t) for t in known)})
    return len(known)


def update(store):
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "nordnet-scraper"
        subprocess.run(["git", "clone", "-q", "--depth", "1", REPO, str(repo)], check=True, timeout=600)
        return build(repo, store)
