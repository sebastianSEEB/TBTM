"""Price source. To use another provider, keep fetch()'s signature and swap the inside."""
import logging
import math


class RateLimited(Exception):
    pass


class _Watch(logging.Handler):
    """yfinance only logs it when Yahoo asks us to slow down, so listen for that."""
    hit = False

    def emit(self, record):
        text = record.getMessage().lower().replace("-", " ").replace("ratelimit", "rate limit")
        if "rate limit" in text or "too many requests" in text:
            self.hit = True


def frame_to_bars(df, seconds):
    """yfinance frame to bars. Yahoo's newest row can carry the time of the last trade
    instead of the start of its minute, so rows that land in the same slot are combined."""
    out = []
    for ts, r in df.iterrows():
        o, h, l, c = (float(r[k]) for k in ("Open", "High", "Low", "Close"))
        if any(math.isnan(x) or x <= 0 for x in (o, h, l, c)):
            continue
        v = float(r.get("Volume", 0) or 0)
        v = 0 if math.isnan(v) else int(v)
        if seconds == 86400:
            t = int(ts.tz_localize(None).normalize().tz_localize("UTC").timestamp())
        else:
            t = int(ts.timestamp())
            t -= t % seconds
        if out and out[-1][0] == t:
            p = out[-1]
            out[-1] = (t, p[1], max(p[2], h), min(p[3], l), c, max(p[5], v))
        else:
            out.append((t, o, h, l, c, v))
    return out


INTERVALS = {"1m": 60, "5m": 300, "1h": 3600, "1d": 86400}


def fetch(symbols, interval, period, strict=False):
    """Returns {symbol: [bars]}. Symbols that failed are simply missing.
    With strict, being told to slow down raises RateLimited."""
    import yfinance as yf

    if not symbols:
        return {}
    watch, log = _Watch(), logging.getLogger("yfinance")
    log.addHandler(watch)
    try:
        df = yf.download(symbols, interval=interval, period=period, group_by="ticker",
                         auto_adjust=False, prepost=False, progress=False, threads=8)
    finally:
        log.removeHandler(watch)
    if strict and watch.hit:
        raise RateLimited
    if df is None or df.empty:
        return {}
    out = {}
    for s in symbols:
        try:
            bars = frame_to_bars(df[s].dropna(how="all"), INTERVALS[interval])
        except KeyError:
            continue
        if bars:
            out[s] = bars
    return out
