import os, subprocess, sys, tempfile, unittest
from datetime import datetime
from pathlib import Path
from unittest import mock
import pandas as pd
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "collector"))
import branch, collect, quotes, source
from store import Store, aggregate, read_bars, slug

T0 = 1798012800  # 2026-12-23 08:00 UTC


def bar(i, c=10.0, v=5):
    return (T0 + i * 60, c, c + 1, c - 1, c, v)


class Tests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.s = Store(self.dir / "d")

    def test_merge_keeps_old_and_updates(self):
        self.s.add_minutes("A", [bar(0), bar(1)])
        self.assertEqual(self.s.add_minutes("A", [bar(1)]), 0)
        self.s.add_minutes("A", [bar(1, 12), bar(3)])
        got = read_bars(self.s.minute_path("A", "2026-12-23"))
        self.assertEqual([(b[0] - T0) // 60 for b in got], [0, 1, 3])
        self.assertEqual(got[1][4], 12)

    def test_split_by_day_and_rollup(self):
        self.s.add_minutes("A", [bar(i, 10 + i % 7) for i in range(0, 1500)])
        self.assertEqual(self.s.days("A"), ["2026-12-23", "2026-12-24"])
        for _ in range(2):  # running twice must not double the volume
            self.s.rollup("A", "5m", 300, 120)
        r = self.s.series("A", "5m")
        self.assertEqual(len(r), 300)
        self.assertEqual(sum(b[5] for b in r), 7500)
        self.assertEqual(r, aggregate([bar(i, 10 + i % 7) for i in range(1500)], 300))

    def test_frame(self):
        ix = pd.to_datetime([T0, T0 + 60, T0 + 97, T0 + 120], unit="s", utc=True).tz_convert("Europe/Oslo")
        df = pd.DataFrame({"Open": [1, 2, 3, None], "High": [1, 2, 5, None], "Low": [1, 2, 3, None],
                           "Close": [1, 2, 4, None], "Volume": [9, 8, 0, None]}, index=ix)
        self.assertEqual(source.frame_to_bars(df, 60), [(T0, 1, 1, 1, 1, 9), (T0 + 60, 2, 5, 2, 4, 8)])
        d = pd.DataFrame({k: [7.0] for k in ("Open", "High", "Low", "Close", "Volume")},
                         index=pd.DatetimeIndex(["2026-12-23"], tz="Europe/Oslo"))
        self.assertEqual(source.frame_to_bars(d, 86400)[0][0], T0 - 8 * 3600)

    def test_quote_uses_previous_close(self):
        self.s.add_minutes("X_OL", [bar(0, 20), bar(1, 22)])
        self.s.put_series("X_OL", "1d", [(T0 - 32 * 3600, 1, 1, 1, 19, 1), (T0 - 8 * 3600, 1, 1, 1, 21, 1)])
        q = quotes.quote(self.s, {"symbol": "X.OL", "group": "Oslo"})
        self.assertEqual((q["prev"], q["last"], q["high"]), (19, 22, 23))

    def test_quote_when_daily_is_stale(self):
        y = T0 - 86400
        self.s.add_minutes("X_OL", [(y, 5, 5, 5, 30, 1), bar(0, 20)])
        self.s.put_series("X_OL", "1d", [(T0 - 80 * 3600, 1, 1, 1, 19, 1)])
        self.assertEqual(quotes.quote(self.s, {"symbol": "X.OL", "group": "Oslo"})["prev"], 30)

    def test_europe_queue(self):
        import europe
        at = lambda x: datetime.fromisoformat(x).replace(tzinfo=europe.OSLO)
        self.assertEqual(europe.last_close(at("2026-12-21T09:00")), at("2026-12-18T17:55"))
        self.assertEqual(europe.last_close(at("2026-12-20T09:00")), at("2026-12-18T17:55"))
        self.assertEqual(europe.last_close(at("2026-12-21T18:00")), at("2026-12-21T17:55"))
        stocks = [{"symbol": x, "name": x, "country": "Norway", "currency": "NOK"} for x in ("A.OL", "B.OL", "DEAD.OL")]
        eu = europe.Europe(self.s, stocks)
        night, asked = at("2026-12-23T20:00"), []

        def fetch(syms, iv, per, strict=False):
            asked.append((tuple(syms), iv, per))
            n = 15 if iv == "1m" else 2
            return {x: [(T0 + (i - n + 1) * (86400 if iv == "1d" else 86400), 1, 2, 1, 2, 3) for i in range(n)] for x in syms if x != "DEAD.OL"}
        with mock.patch.object(source, "fetch", fetch):
            for d in range(3):
                t = night.timestamp() + d * 86400
                eu.turn(eu.due(night.replace(day=23 + d) if d < 3 else night)[:50] or list(eu.state), t)
        self.assertEqual(eu.state["DEAD.OL"][2], 3)
        self.assertNotIn("DEAD.OL", eu.due(at("2026-12-28T10:00")))
        self.assertEqual(len(self.s.days("A_OL")), europe.KEEP_DAYS)
        self.assertEqual(sum(iv == "1d" and "A.OL" in x for x, iv, _ in asked), 1)
        eu.write()
        again = europe.Europe(self.s, stocks)
        self.assertEqual((again.state, sorted(again.rows)), (eu.state, ["A.OL", "B.OL"]))

    def test_signal_day_never_early(self):
        import signals
        d = lambda x: signals.trading_day(x).isoformat()
        self.assertEqual(d("2026-12-22T14:59:00Z"), "2026-12-22")  # 15:59 in Oslo
        self.assertEqual(d("2026-12-22T15:00:00Z"), "2026-12-23")
        self.assertEqual(d("2026-12-18T20:00:00Z"), "2026-12-21")  # Friday evening counts on Monday
        self.assertEqual(d("2026-12-20T09:00:00Z"), "2026-12-21")

    def test_hours(self):
        at = lambda s: datetime.fromisoformat(s).replace(tzinfo=collect.OSLO)
        self.assertTrue(collect.is_open("Oslo", at("2026-12-22T09:00")))
        self.assertFalse(collect.is_open("Oslo", at("2026-12-22T17:00")))
        self.assertTrue(collect.is_open("US", at("2026-12-22T21:59")))
        self.assertFalse(collect.any_exchange_open(at("2026-12-20T12:00")))

    def test_slug_unique(self):
        import json
        syms = json.loads((Path(collect.HERE) / "symbols.json").read_text(encoding="utf-8"))
        import csv
        with open(Path(collect.HERE) / "universe.csv", encoding="utf-8", newline="") as f:
            syms += list(csv.DictReader(f))
        self.assertGreater(len(syms), 4000)
        self.assertEqual(len({slug(s["symbol"]) for s in syms}), len(syms))

    def test_branch_one_commit_per_day(self):
        sh = lambda *a, cwd=None: subprocess.run(a, cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()
        origin, work = self.dir / "o.git", self.dir / "w"
        sh("git", "init", "-q", "--bare", "-b", "main", str(origin))
        sh("git", "clone", "-q", "file://" + str(origin), str(work))
        (work / "code.txt").write_text("x")
        sh("git", "add", "-A", cwd=work); sh("git", "commit", "-qm", "code", cwd=work)
        sh("git", "push", "-q", "origin", "HEAD:main", cwd=work)
        real = datetime
        log = lambda: sh("git", "log", "--format=%s", "data", cwd=origin).split("\n")

        def run(day, text, repo=work):
            with mock.patch.object(branch, "datetime") as d:
                d.now.return_value = real.fromisoformat(day)
                b = branch.DataBranch(repo, repo / "_data"); b.open()
                (b.path / f"{day}.csv").write_text(text)
                first = b.save()
                return first, b.save()
        self.assertEqual(run("2026-12-21", "a"), (True, False))
        run("2026-12-21", "b"); run("2026-12-22", "c"); run("2026-12-23", "d")
        fresh = self.dir / "fresh"  # what a new GitHub runner sees: a shallow clone
        sh("git", "clone", "-q", "--depth=1", "file://" + str(origin), str(fresh))
        run("2026-12-23", "e", fresh)
        self.assertEqual(log(), ["prices 2026-12-23", "prices 2026-12-22", "prices 2026-12-21"])
        self.assertEqual(sh("git", "show", "data:2026-12-23.csv", cwd=origin), "e")
        self.assertEqual(sh("git", "ls-tree", "--name-only", "data", cwd=origin).split(),
                         ["2026-12-21.csv", "2026-12-22.csv", "2026-12-23.csv"])

        # The Europe branch keeps one commit and lets go of deleted files.
        for n in ("1", "2"):
            b = branch.DataBranch(fresh, fresh / "_eu", "data-europe", history=False); b.open()
            for f in b.path.glob("*.csv"): f.unlink()
            (b.path / f"{n}.csv").write_text(n)
            self.assertEqual((b.save(), b.save()), (True, False))
        self.assertEqual(sh("git", "rev-list", "--count", "data-europe", cwd=origin), "1")
        self.assertEqual(sh("git", "ls-tree", "--name-only", "data-europe", cwd=origin), "2.csv")


if __name__ == "__main__":
    unittest.main()
