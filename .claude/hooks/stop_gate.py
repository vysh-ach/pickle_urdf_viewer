#!/usr/bin/env python3
"""Stop hook: run roles.json gates.stop_hook when tracked code changed.

Adapted from the digitaltwin stop_nogpu_suite.py. Exit 2 blocks the stop and hands the failure
back to the session. Fails open everywhere else: a broken hook must never wedge the session.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

CODE_SUFFIXES = (".py", ".html", ".js", ".urdf", ".json")


def main() -> int:
    try:
        data = json.load(sys.stdin)
    except Exception:
        return 0
    if data.get("stop_hook_active"):
        return 0
    root = Path(__file__).resolve().parents[2]
    try:
        checks = json.loads((root / ".agents" / "roles.json").read_text())["gates"]["stop_hook"]
        changed = subprocess.run(
            ["git", "status", "--porcelain", "-uall", "--", "index.html", "tools", "tests", "model"],
            cwd=root, capture_output=True, text=True, timeout=30,
        ).stdout
    except Exception:
        return 0
    if not checks or not any(ln.rstrip().endswith(CODE_SUFFIXES) for ln in changed.splitlines()):
        return 0
    if not (root / "tests").is_dir():
        return 0
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    for check in checks:
        name, cmd = check.get("name", "gate"), check.get("cmd") or []
        if not cmd or not Path(cmd[0]).exists():
            continue
        try:
            run = subprocess.run(cmd, cwd=root, capture_output=True, text=True, timeout=300, env=env)
        except subprocess.TimeoutExpired:
            print(f"The {name} TIMED OUT (>300s); investigate before finishing.", file=sys.stderr)
            return 2
        except Exception:
            return 0
        if run.returncode not in (0, 5):  # 5 = pytest collected nothing
            tail = "\n".join((run.stdout + run.stderr).splitlines()[-30:])
            print(f"The {name} is RED after this session's edits; fix before finishing.\n{tail}",
                  file=sys.stderr)
            return 2
    return 0


sys.exit(main())
