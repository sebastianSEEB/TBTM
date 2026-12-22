"""Fetches prices every minute while a market is open and stores them in the repo.

  python collector/collect.py                 run until markets close, push every minute
  python collector/collect.py --once          one pass, then stop
  python collector/collect.py --once --no-push --out sample_dir
"""
import argparse
import json
import time
from datetime import datetime, time as clock
from pathlib import Path
from zoneinfo import ZoneInfo

import quotes
import signals
import source
from branch import DataBranch
from store import Store, slug

HERE = Path(__file__).resolve().parent
OSLO, NEW_YORK = ZoneInfo("Europe/Oslo"), ZoneInfo("America/New_York")


def is_open(group, now):
    """Opening hours, with slack at the close because the feed can lag about 15 minutes."""
    def between(zone, a, b):
        n = now.astimezone(zone)
        return n.weekday() < 5 and a <= n.time() <= b

    oslo = between(OSLO, clock(8, 58), clock(16, 50))
    us = between(NEW_YORK, clock(9, 28), clock(16, 20))
    return {"Oslo": oslo, "Shipping": oslo, "US": us, "Indices": oslo or us}.get(group, True)


def any_exchange_open(now):
    return is_open("Oslo", now) or is_open("US", now)


def start_up(store, symbols):
    """Fill gaps since the last run, refresh daily bars, extend the roll-ups."""
    names = [s["symbol"] for s in symbols]
    for sym, bars in source.fetch(names, "1m", "5d").items():
        store.add_minutes(slug(sym), bars)
    for sym, bars in source.fetch(names, "1d", "10y").items():
        store.put_series(slug(sym), "1d", bars)
    for kind, period, seconds, keep in (("5m", "1mo", 300, 120), ("1h", "1y", 3600, 1100)):
        new = [n for n in names if not store.series(slug(n), kind)]
        for sym, bars in source.fetch(new, kind, period).items():
            store.put_series(slug(sym), kind, bars)
        for n in names:
            store.rollup(slug(n), kind, seconds, keep)


def one_minute(store, symbols, now):
    live = [s["symbol"] for s in symbols if is_open(s["group"], now)]
    got = source.fetch(live, "1m", "1d")
    for sym, bars in got.items():
        store.add_minutes(slug(sym), bars)
    return len(got), len(live)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--no-push", action="store_true")
    ap.add_argument("--out", default=str(HERE.parent / "_data"))
    ap.add_argument("--minutes", type=float, default=335, help="stop after this many minutes")
    a = ap.parse_args()

    symbols = json.loads((HERE / "symbols.json").read_text(encoding="utf-8"))
    branch = None if a.no_push else DataBranch(HERE.parent, a.out)
    if branch:
        branch.open()
    store = Store(a.out)

    def save(label):
        n = quotes.publish(store, symbols, time.time())
        if not n:
            raise SystemExit("No prices came back at all. Check the network and yfinance version.")
        pushed = branch.save() if branch else False
        print(f"{datetime.now(OSLO):%H:%M:%S} {label}, {n} symbols{', pushed' if pushed else ''}", flush=True)

    began, failures = time.time(), 0
    start_up(store, symbols)
    save("start-up")
    try:  # an extra: prices must keep flowing even if the other repo changes
        print(f"signals for {signals.update(store)} Oslo stocks", flush=True)
        save("signals")
    except Exception as e:
        print(f"no new signals: {e}", flush=True)
    while not a.once and time.time() - began < a.minutes * 60:
        now = datetime.now(OSLO)
        if not any_exchange_open(now):
            print("Markets are closed, stopping.")
            break
        time.sleep(60 - time.time() % 60 + 3)  # three seconds past each minute
        try:
            ok, asked = one_minute(store, symbols, datetime.now(OSLO))
            if asked and not ok:
                raise RuntimeError("feed returned nothing")
            save(f"{ok}/{asked} updated")
            failures = 0
        except Exception as e:  # one bad minute must not end the day: the next pass refills it
            failures += 1
            print(f"minute failed ({failures}): {e}", flush=True)
            if failures >= 15:
                raise
            time.sleep(min(300, 30 * failures))


if __name__ == "__main__":
    main()
