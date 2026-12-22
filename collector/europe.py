"""Collects every EU/EEA stock in universe.csv.

Asking Yahoo for thousands of stocks every single minute is not possible. But one request
returns every minute bar of the day, so going round the list in turn still stores each
minute. Only the delay differs: a stock is as fresh as its last turn.

The newest minute files are kept on a branch without history, which caps the repo's size.
"""
import argparse
import csv
import json
import time
from datetime import datetime, time as clock, timedelta
from pathlib import Path

import quotes
import source
from branch import DataBranch
from collect import HERE, OSLO
from store import Store, slug, write_json

OPEN, CLOSE = clock(8, 58), clock(17, 55)  # Oslo time, covers every EEA exchange plus feed delay
KEEP_DAYS = 10       # minute files kept per stock
BATCH = 50           # stocks per download
PAUSE = 6            # seconds between downloads, grows when Yahoo asks us to slow down
SAVE_EVERY = 600     # seconds between pushes
DAY = 86400


def last_close(now):
    """The latest weekday close that has already happened."""
    d = now.replace(hour=CLOSE.hour, minute=CLOSE.minute, second=0, microsecond=0)
    while d > now or d.weekday() > 4:
        d = (d - timedelta(days=1)).replace(hour=CLOSE.hour, minute=CLOSE.minute)
    return d


def market_open(now):
    return now.weekday() < 5 and OPEN <= now.time() < CLOSE


class Europe:
    def __init__(self, store, stocks):
        self.store, self.stocks = store, {s["symbol"]: s for s in stocks}
        path = store.root / "state.json"
        saved = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        # symbol: [last turn, last daily download, daily downloads in a row that gave nothing]
        self.state = {s: saved.get(s, [0, 0, 0]) for s in self.stocks}
        path = store.root / "europe.json"
        rows = json.loads(path.read_text(encoding="utf-8"))["rows"] if path.exists() else []
        self.rows = {r[1]: r for r in rows if r[1] in self.stocks}

    def due(self, now):
        """Stocks in turn, longest wait first. Dead symbols are only retried monthly."""
        t = now.timestamp()
        alive = [s for s, (seen, _, miss) in self.state.items() if miss < 3 or t - seen > 30 * DAY]
        if not market_open(now):
            alive = [s for s in alive if self.state[s][0] < last_close(now).timestamp()]
        return sorted(alive, key=lambda s: self.state[s][0])

    def turn(self, batch, t):
        daily = [s for s in batch if t - self.state[s][1] > (0.8 if self.state[s][2] else 5) * DAY]
        # A stock seen within the last 12 hours only needs today, otherwise fill five days.
        recent = [s for s in batch if t - self.state[s][0] < DAY / 2]
        got_daily = source.fetch(daily, "1d", "2y", strict=True)
        minutes = source.fetch(recent, "1m", "1d", strict=True)
        minutes.update(source.fetch([s for s in batch if s not in recent], "1m", "5d", strict=True))
        for s in batch:
            sid, st = slug(s), self.state[s]
            if s in got_daily:
                self.store.put_series(sid, "1d", got_daily[s])
            if s in minutes:
                self.store.add_minutes(sid, minutes[s])
                for day in self.store.days(sid)[:-KEEP_DAYS]:
                    self.store.minute_path(sid, day).unlink()
            if s in daily:
                st[1], st[2] = t, 0 if s in got_daily else st[2] + 1
            st[0] = t
            self.price(s)
        return len(minutes)

    def price(self, s):
        info, sid = self.stocks[s], slug(s)
        q = quotes.quote(self.store, {"symbol": s, "group": "Europe"})
        if not q:  # not traded lately: fall back to the daily bars
            d = self.store.series(sid, "1d")
            if not d:
                self.rows.pop(s, None)
                return
            q = {"last": d[-1][4], "prev": d[-2][4] if len(d) > 1 else None, "high": d[-1][2],
                 "low": d[-1][3], "volume": d[-1][5], "t": d[-1][0]}
        r = lambda x: None if x is None else float(f"{x:.7g}")
        self.rows[s] = [sid, s, info["name"], info["country"], info["currency"], r(q["last"]),
                        r(q["prev"]), r(q["high"]), r(q["low"]), q["volume"], q["t"]]

    def write(self):
        days = sorted({d.stem for d in (self.store.root / "1m").glob("*/*.csv")})[-KEEP_DAYS:]
        write_json(self.store.root / "state.json", self.state)
        write_json(self.store.root / "europe.json", {
            "updated": int(time.time()), "days": days,
            "rows": sorted(self.rows.values(), key=lambda r: r[2].lower())})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-push", action="store_true")
    ap.add_argument("--out", default=str(HERE.parent / "_europe"))
    ap.add_argument("--minutes", type=float, default=335, help="stop after this many minutes")
    a = ap.parse_args()
    with open(HERE / "universe.csv", encoding="utf-8", newline="") as f:
        stocks = list(csv.DictReader(f))
    branch = None if a.no_push else DataBranch(HERE.parent, a.out, "data-europe", history=False)
    if branch:
        branch.open()
    eu = Europe(Store(a.out), stocks)

    def save():
        eu.write()
        if branch:
            branch.save()

    began = saved = time.time()
    pause, errors, done, hits = PAUSE, 0, 0, 0
    while time.time() - began < a.minutes * 60:
        now = datetime.now(OSLO)
        batch = eu.due(now)[:BATCH]
        if not batch:
            print("Everything is up to date and markets are closed.")
            break
        try:
            hits += eu.turn(batch, time.time())
            done, errors, pause = done + len(batch), 0, max(PAUSE, pause * 0.9)
        except Exception as e:  # the batch keeps its place in the queue and is tried again
            errors += 1
            pause = min(600, max(30, pause * 2))
            print(f"slowing down to {pause:.0f} s: {e or type(e).__name__}", flush=True)
            if errors >= 10:
                save()
                raise SystemExit("Ten failures in a row, stopping. The next run carries on from here.")
        if time.time() - saved > SAVE_EVERY:
            try:
                save()
                print(f"{now:%H:%M} saved, {done} turns, {hits} with minute bars", flush=True)
            except RuntimeError as e:
                print(f"save failed, trying again later: {e}", flush=True)
            saved = time.time()
        time.sleep(pause)
    save()
    print(f"finished: {done} turns, {hits} with minute bars, {len(eu.rows)} stocks priced")


if __name__ == "__main__":
    main()
