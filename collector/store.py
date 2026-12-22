"""Bars on disk. A bar is (t, o, h, l, c, v) with t in UTC epoch seconds.

  1m/<id>/<YYYY-MM-DD>.csv   every minute bar, one file per UTC day, kept forever
  5m/<id>.csv, 1h/<id>.csv   roll-ups for longer views
  1d/<id>.csv                daily bars
  quotes.json, index.json    what the site loads first
"""
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path


def slug(symbol):
    return re.sub(r"[^A-Za-z0-9]+", "_", symbol).strip("_")


def utc_day(t):
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d")


def _num(x):
    return f"{x:.6f}".rstrip("0").rstrip(".")


def write_text(path, text):
    """Write via a temp file so a crash never leaves half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def write_json(path, obj):
    write_text(path, json.dumps(obj, ensure_ascii=False, separators=(",", ":")))


def read_bars(path):
    if not path.exists():
        return []
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        p = line.split(",")
        if len(p) == 6:
            out.append((int(p[0]), *map(float, p[1:5]), int(float(p[5]))))
    return out


def write_bars(path, bars):
    write_text(path, "".join(
        f"{b[0]},{_num(b[1])},{_num(b[2])},{_num(b[3])},{_num(b[4])},{int(b[5])}\n" for b in bars))


def aggregate(bars, seconds):
    out = []
    for t, o, h, l, c, v in bars:
        k = t - t % seconds
        if out and out[-1][0] == k:
            p = out[-1]
            out[-1] = (k, p[1], max(p[2], h), min(p[3], l), c, p[5] + v)
        else:
            out.append((k, o, h, l, c, v))
    return out


def merge(old, new):
    """Newer download wins for the same timestamp. Nothing is ever dropped."""
    d = {b[0]: b for b in old}
    d.update({b[0]: b for b in new})
    return [d[t] for t in sorted(d)]


class Store:
    def __init__(self, root):
        self.root = Path(root)

    def minute_path(self, sid, day):
        return self.root / "1m" / sid / f"{day}.csv"

    def days(self, sid):
        return sorted(p.stem for p in (self.root / "1m" / sid).glob("*.csv"))

    def add_minutes(self, sid, bars):
        """Merge minute bars into their day files. Returns how many files changed."""
        by_day, changed = {}, 0
        for b in bars:
            by_day.setdefault(utc_day(b[0]), []).append(b)
        for day, new in by_day.items():
            path = self.minute_path(sid, day)
            old = read_bars(path)
            merged = merge(old, new)
            if merged != old:
                write_bars(path, merged)
                changed += 1
        return changed

    def series(self, sid, kind):
        return read_bars(self.root / kind / f"{sid}.csv")

    def put_series(self, sid, kind, bars):
        write_bars(self.root / kind / f"{sid}.csv", bars)

    def rollup(self, sid, kind, seconds, keep_days):
        """Extend a roll-up file with every minute day it does not fully cover yet."""
        old = self.series(sid, kind)
        since = utc_day(old[-1][0]) if old else ""
        fresh = []
        for day in self.days(sid):
            if day >= since:
                fresh += aggregate(read_bars(self.minute_path(sid, day)), seconds)
        bars = merge(old, fresh)
        if bars:
            cut = bars[-1][0] - keep_days * 86400
            self.put_series(sid, kind, [b for b in bars if b[0] >= cut])
