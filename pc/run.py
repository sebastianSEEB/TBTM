"""Collects prices from your own PC. Leave it running: it works when markets are open,
fills gaps after the PC has been off, and otherwise sleeps."""
import os
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "collector"))
import collect  # noqa: E402
import europe  # noqa: E402

CATCH_UP = 6 * 3600  # also run this often while markets are closed
ENV = {**os.environ, "PYTHONUTF8": "1", "GIT_TERMINAL_PROMPT": "0",
       "GIT_AUTHOR_NAME": "price-collector", "GIT_AUTHOR_EMAIL": "collector@localhost",
       "GIT_COMMITTER_NAME": "price-collector", "GIT_COMMITTER_EMAIL": "collector@localhost",
       # Windows would otherwise rewrite line endings in the price files
       "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "core.autocrlf", "GIT_CONFIG_VALUE_0": "false"}


class Job:
    def __init__(self, name, script, is_open):
        self.name, self.script, self.is_open = name, script, is_open
        self.process, self.started, self.failures = None, 0.0, 0

    def check(self, now, t):
        """Start the collector when it is needed and not already running."""
        if self.process:
            code = self.process.poll()
            if code is None:
                return False
            self.process = None
            self.failures = self.failures + 1 if code else 0
            print(f"{now:%a %H:%M} {self.name} stopped, code {code}", flush=True)
        wait = min(1800, 60 * 2 ** self.failures) if self.failures else 60 if self.is_open(now) else CATCH_UP
        if t - self.started < wait:
            return False
        self.started = t
        args = [sys.executable, str(ROOT / "collector" / self.script), "--minutes", "1000"]
        self.process = subprocess.Popen(args, cwd=ROOT, env=ENV)
        print(f"{now:%a %H:%M} {self.name} started", flush=True)
        return True


def main():
    jobs = [Job("Main list", "collect.py", collect.any_exchange_open), Job("Europe", "europe.py", europe.market_open)]
    print("Minutt collector is running. Close this window to stop it.", flush=True)
    try:
        while True:
            for job in jobs:
                if job.check(datetime.now(collect.OSLO), time.time()):
                    time.sleep(20)  # the two share one git folder, so do not start them together
            time.sleep(15)
    except KeyboardInterrupt:
        pass
    finally:
        for job in jobs:
            if job.process and job.process.poll() is None:
                job.process.terminate()


if __name__ == "__main__":
    main()
