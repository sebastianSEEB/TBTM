"""Builds quotes.json and index.json from what is on disk."""
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from store import read_bars, slug, write_json

OSLO = ZoneInfo("Europe/Oslo")


def quote(store, entry):
    sid = slug(entry["symbol"])
    days = store.days(sid)
    if not days:
        return None
    zone = timezone.utc if entry["group"] == "Crypto" else OSLO

    def date(t):
        return datetime.fromtimestamp(t, zone).date()

    bars = [b for d in days[-2:] for b in read_bars(store.minute_path(sid, d))]
    today = date(bars[-1][0])
    session = [b for b in bars if date(b[0]) == today]
    # Previous close: the latest earlier date we hold. On the same date a daily bar beats
    # the last minute bar, because it includes the closing auction.
    closes_by_date = {date(b[0]): b[4] for b in bars if date(b[0]) < today}
    for b in store.series(sid, "1d"):
        # Daily rows are stored at UTC midnight of their trading date.
        d = datetime.fromtimestamp(b[0], timezone.utc).date()
        if d < today:
            closes_by_date[d] = b[4]
    prev = closes_by_date[max(closes_by_date)] if closes_by_date else None
    step = max(1, len(session) // 40)
    closes = [b[4] for b in session]
    spark = closes[::step]
    if spark[-1] != closes[-1]:
        spark.append(closes[-1])
    return {"last": closes[-1], "prev": prev, "open": session[0][1],
            "high": max(b[2] for b in session), "low": min(b[3] for b in session),
            "volume": sum(b[5] for b in session), "t": session[-1][0], "spark": spark}


def publish(store, symbols, now):
    index, quotes = [], {}
    for e in symbols:
        sid = slug(e["symbol"])
        q = quote(store, e)
        if q:
            quotes[sid] = q
            index.append({"id": sid, **e, "days": store.days(sid)})
    write_json(store.root / "quotes.json", {"updated": int(now), "quotes": quotes})
    write_json(store.root / "index.json", {"symbols": index})
    return len(index)
