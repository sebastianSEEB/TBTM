"""Keeps the prices on their own git branch.

Within one UTC day the same commit is amended every minute, and a new commit starts the
next day. That gives one commit per day instead of 1,440, so the repo stays small."""
import subprocess
from datetime import datetime, timezone
from pathlib import Path


class DataBranch:
    def __init__(self, repo, path, name="data", history=True):
        self.repo, self.path, self.name = Path(repo).resolve(), Path(path).resolve(), name
        self.history = history  # False keeps only the newest commit, so old files leave the repo

    def git(self, *args, cwd=None, check=True):
        r = subprocess.run(["git", *args], cwd=cwd or self.path, text=True, capture_output=True)
        if check and r.returncode:
            raise RuntimeError(f"git {args[0]}: {r.stderr.strip()[-400:]}")
        return r

    def open(self):
        if self.path.exists():
            self.git("worktree", "remove", "--force", str(self.path), cwd=self.repo, check=False)
        self.git("worktree", "prune", cwd=self.repo)
        # Depth 2, because amending needs to see the parent of the newest commit.
        ref = f"refs/remotes/origin/{self.name}"
        exists = self.git("ls-remote", "--exit-code", "--heads", "origin", self.name,
                          cwd=self.repo, check=False)
        if exists.returncode == 0:
            self.git("fetch", "--depth=2", "origin", f"+refs/heads/{self.name}:{ref}", cwd=self.repo)
            self.git("worktree", "add", "--force", "-B", self.name, str(self.path), ref, cwd=self.repo)
        elif exists.returncode == 2:  # reached the server, and the branch is not there
            self.git("worktree", "add", "--detach", str(self.path), cwd=self.repo)
            self.git("checkout", "--orphan", self.name)
            self.git("rm", "-rfq", "--cached", ".", check=False)
            self.git("clean", "-fdxq")
        else:
            raise RuntimeError("cannot reach origin: " + exists.stderr.strip()[-300:])

    def save(self):
        """Commit and push. Returns False when nothing changed."""
        self.git("add", "-A")
        head = self.git("rev-parse", "-q", "--verify", "HEAD", check=False).returncode == 0
        dirty = not head or self.git("diff", "--cached", "--quiet", check=False).returncode
        ref = f"refs/remotes/origin/{self.name}"
        remote = self.git("rev-parse", "-q", "--verify", ref, check=False).stdout.strip()
        if dirty and not self.history:
            tree = self.git("write-tree").stdout.strip()
            commit = self.git("commit-tree", tree, "-m", "prices").stdout.strip()
            self.git("update-ref", "HEAD", commit)
        elif dirty:
            msg = "prices " + datetime.now(timezone.utc).strftime("%Y-%m-%d")
            last = self.git("log", "-1", "--format=%s").stdout.strip() if head else ""
            self.git("commit", "-q", "-m", msg, *(["--amend"] if last == msg else []))
        elif remote == self.git("rev-parse", "HEAD").stdout.strip():
            return False
        # The lease refuses the push if anything else wrote to the branch meanwhile.
        self.git("push", "-q", f"--force-with-lease=refs/heads/{self.name}:{remote}",
                 "origin", f"HEAD:refs/heads/{self.name}")
        self.git("update-ref", ref, "HEAD")
        return True
