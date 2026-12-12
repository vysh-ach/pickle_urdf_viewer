#!/usr/bin/env python3
"""PreToolUse[Edit|Write] guard: block hand-edits to sealed handoffs.

Handoffs under handoffs/ are SHA-256-sealed (RFC 8785); a hand-edit breaks the
seal silently. They are created and verified only with tools/handoff/ht, and old
attempts are never edited (PROTOCOL §6, §8). Fails open on unexpected input.
"""
import json
import sys
from pathlib import Path

try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(0)

file_path = (data.get("tool_input") or {}).get("file_path") or ""
repo_root = Path(__file__).resolve().parents[2]
try:
    rel = Path(file_path).resolve().relative_to(repo_root)
except (ValueError, OSError):
    sys.exit(0)
if rel.parts[:1] == ("handoffs",):
    print(
        f"BLOCKED: {rel} is under handoffs/ — sealed handoffs are written only by "
        "tools/handoff/ht (new attempt dirs; old attempts are never edited). "
        "Live notes go in ~/changelog/pickle_urdf_viewer/worklogs/.",
        file=sys.stderr,
    )
    sys.exit(2)
sys.exit(0)
