#!/usr/bin/env python3
"""handoff_tool.py - create, snapshot, and verify immutable coding handoffs.

Commands
  hash <file>                                  print sha256 and byte size of a file
  snapshot <worklog.md> <attempt_dir>          freeze worklog as <attempt_dir>/working-doc.md, print hash
  baseline <worktree> <out.json>               record hashes of files already dirty in a worktree
                                               (the uncommitted integration state it was seeded with)
  new <payload.json> <attempt_dir> [--schema coding-handoff-v1|plan-pack-v1]
                                               write <attempt_dir>/handoff.json with payload_sha256
                                               and append a line to handoffs/INDEX.jsonl
  verify <attempt_dir> [--worktree P] [--allowed P ...] [--baseline B] [--run-tests]
                                               recompute digest, check artifacts/changes/snapshot,
                                               reject undeclared worktree changes,
                                               optionally re-run declared tests

Handoffs live under the repo's handoffs/ directory:
  handoffs/plan-pack/<attempt_id>/handoff.json
  handoffs/<task_id>/<attempt_id>/handoff.json

Derived from Appendix A of "Planner-Coordinator-Worker Subagent Architecture",
with three fixes: allowed-path checks use path containment (not string
prefixes), worktree changes are read from `git status --porcelain -z` (renames
and quoted paths parse correctly), and test cwd resolves against --worktree.

Only the standard library plus the `rfc8785` package are used. If rfc8785 is
missing this tool refuses to produce or accept a digest: never invent one.
Run it as: uv run --no-project --with rfc8785 python tools/handoff/handoff_tool.py ...
"""

import argparse
import datetime
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

SCHEMAS = {"coding-handoff-v1", "plan-pack-v1"}
REQUIRED_CODING = [
    "task_id", "agent", "attempt_id", "status", "parent_handoff_sha256",
    "objective", "context_summary", "plan_refs", "source_revisions",
    "base_revision", "result_revision", "changes", "process", "tests",
    "warnings", "artifacts", "working_doc", "limitations",
    "unresolved_obligations", "recommended_next_actions", "usage", "reconciliation",
]
REQUIRED_PLAN = [
    "agent", "attempt_id", "status", "parent_plan_pack_sha256", "requirements_refs",
    "repository_baseline", "plans", "worker_roster", "execution_order", "frozen_contracts",
    "open_questions", "assumptions", "limitations", "artifacts",
]
STATUSES = {"completed", "needs_correction", "blocked"}
TEST_STATUSES = {"pass", "fail", "not_run", "blocked"}


def canonical_bytes(obj):
    try:
        import rfc8785  # pip install rfc8785
    except ImportError:
        sys.exit("BLOCKED: rfc8785 not installed. Refusing to compute a digest. "
                 "Run via `uv run --no-project --with rfc8785 python tools/handoff/handoff_tool.py`.")
    return rfc8785.dumps(obj)


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def is_within(path: Path, root: Path) -> bool:
    """True when `path` is `root` or lies under it, compared by path components."""
    try:
        path.relative_to(root)
        return True
    except ValueError:
        return False


def git_dirty_paths(worktree: Path) -> set:
    """Paths changed or untracked in `worktree`, relative to its root (renames give both sides)."""
    out = subprocess.run(
        ["git", "-C", str(worktree), "status", "--porcelain", "-z", "--untracked-files=all"],
        capture_output=True, check=True,
    ).stdout.decode("utf-8", "surrogateescape")
    entries = out.split("\0")
    paths, i = set(), 0
    while i < len(entries):
        entry = entries[i]
        i += 1
        if not entry:
            continue
        status, path = entry[:2], entry[3:]
        paths.add(path)
        if "R" in status or "C" in status:
            # -z puts the rename/copy source in the next entry
            if i < len(entries) and entries[i]:
                paths.add(entries[i])
            i += 1
    return paths


def caller_env() -> dict:
    """Environment for test re-runs: the caller's, without uv's ephemeral interpreter on PATH."""
    env = dict(os.environ)
    if "HT_CALLER_PATH" in env:
        env["PATH"] = env["HT_CALLER_PATH"]
        if env.get("HT_CALLER_VIRTUAL_ENV"):
            env["VIRTUAL_ENV"] = env["HT_CALLER_VIRTUAL_ENV"]
        else:
            env.pop("VIRTUAL_ENV", None)
    for k in ("HT_CALLER_PATH", "HT_CALLER_VIRTUAL_ENV", "UV_RUN_RECURSION_DEPTH"):
        env.pop(k, None)
    return env


def find_index(attempt: Path) -> Path:
    """handoffs/INDEX.jsonl in the nearest ancestor named `handoffs`, else next to the task dir."""
    for parent in attempt.resolve().parents:
        if parent.name == "handoffs":
            return parent / "INDEX.jsonl"
    return attempt.resolve().parent.parent / "INDEX.jsonl"


def cmd_hash(a):
    p = Path(a.file)
    print(json.dumps({"path": str(p), "bytes": p.stat().st_size, "sha256": sha256_file(p)}))


def cmd_snapshot(a):
    src, dst_dir = Path(a.worklog), Path(a.attempt_dir)
    dst_dir.mkdir(parents=True, exist_ok=True)
    dst = dst_dir / "working-doc.md"
    if dst.exists():
        sys.exit(f"REFUSED: {dst} already exists; attempts are immutable. Use a new attempt directory.")
    shutil.copyfile(src, dst)
    print(json.dumps({"snapshot_path": "working-doc.md", "bytes": dst.stat().st_size,
                      "sha256": sha256_file(dst)}))


def cmd_baseline(a):
    wt, out = Path(a.worktree), Path(a.out)
    if out.exists():
        sys.exit(f"REFUSED: {out} exists; baselines are immutable.")
    manifest = {}
    for rel in sorted(git_dirty_paths(wt)):
        fp = wt / rel
        manifest[rel] = sha256_file(fp) if fp.is_file() else None
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"worktree": str(wt), "files": manifest}, indent=2) + "\n")
    print(json.dumps({"baseline": str(out), "files": len(manifest), "sha256": sha256_file(out)}))


def _check_payload(p, errors, schema="coding-handoff-v1"):
    if "payload_sha256" in p:
        errors.append("payload must not contain its own digest")
    if schema == "plan-pack-v1":
        for k in REQUIRED_PLAN:
            if k not in p:
                errors.append(f"missing plan-pack field: {k}")
        if p.get("status") not in {"completed", "blocked"}:
            errors.append("plan-pack status must be completed or blocked")
        ph = p.get("parent_plan_pack_sha256")
        if ph is not None and not (isinstance(ph, str) and len(ph) == 64):
            errors.append("parent_plan_pack_sha256 must be null or a 64-hex sha256")
        art = {x.get("path") for x in p.get("artifacts", [])}
        for pl in p.get("plans", []):
            if pl.get("path") not in art:
                errors.append(f"plan file not listed in artifacts: {pl.get('path')}")
        return
    for k in REQUIRED_CODING:
        if k not in p:
            errors.append(f"missing payload field: {k}")
    if p.get("status") not in STATUSES:
        errors.append(f"status must be one of {sorted(STATUSES)}")
    ph = p.get("parent_handoff_sha256")
    if ph is not None and not (isinstance(ph, str) and len(ph) == 64):
        errors.append("parent_handoff_sha256 must be null or a 64-hex sha256")
    for t in p.get("tests", []):
        if t.get("status") not in TEST_STATUSES:
            errors.append(f"test status invalid: {t}")
        for k in ("command", "cwd", "exit_code", "evidence_refs"):
            if k not in t:
                errors.append(f"test missing {k}: {t}")
    if p.get("status") == "completed" and any(t.get("status") != "pass" for t in p.get("tests", [])):
        errors.append("status completed requires every declared test to pass")
    snap = (p.get("working_doc") or {}).get("snapshot_path")
    if not snap:
        errors.append("working_doc.snapshot_path required")
    elif snap not in {x.get("path") for x in p.get("artifacts", [])}:
        errors.append("working_doc.snapshot_path must be listed in artifacts")


def _resolve_artifact(attempt: Path, rel: str) -> Path:
    ap = attempt / rel
    if not ap.exists() and Path(rel).exists():
        ap = Path(rel)  # plan-pack artifacts are repo-root-relative plan files
    return ap


def cmd_new(a):
    payload = json.load(open(a.payload))
    errors = []
    _check_payload(payload, errors, a.schema)
    if errors:
        sys.exit("INVALID payload:\n  " + "\n  ".join(errors))
    attempt = Path(a.attempt_dir)
    attempt.mkdir(parents=True, exist_ok=True)
    out = attempt / "handoff.json"
    if out.exists():
        sys.exit(f"REFUSED: {out} exists; attempts are immutable.")
    for art in payload["artifacts"]:
        ap = _resolve_artifact(attempt, art["path"])
        if not ap.exists():
            sys.exit(f"artifact missing: {ap}")
        if sha256_file(ap) != art["sha256"] or ap.stat().st_size != art["bytes"]:
            sys.exit(f"artifact hash/size mismatch: {ap}")
    digest = sha256_bytes(canonical_bytes(payload))
    env = {"schema": a.schema, "payload": payload, "payload_sha256": digest}
    out.write_text(json.dumps(env, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    parent = payload.get("parent_handoff_sha256", payload.get("parent_plan_pack_sha256"))
    line = {"digest": digest, "path": str(out), "schema": a.schema, "agent": payload.get("agent"),
            "task": payload.get("task_id", "plan-pack"), "attempt": payload.get("attempt_id"),
            "status": payload.get("status"), "parent": parent,
            "ts": datetime.datetime.now(datetime.timezone.utc).isoformat()}
    with open(find_index(attempt), "a", encoding="utf-8") as f:
        f.write(json.dumps(line) + "\n")
    print(json.dumps({"handoff": str(out), "payload_sha256": digest, "status": payload["status"]}))


def cmd_verify(a):
    attempt = Path(a.attempt_dir)
    env = json.load(open(attempt / "handoff.json"))
    errors, report = [], {"attempt": str(attempt)}
    schema = env.get("schema")
    if schema not in SCHEMAS:
        errors.append(f"schema mismatch: {schema}")
    payload = env.get("payload", {})
    _check_payload(payload, errors, schema or "coding-handoff-v1")
    recomputed = sha256_bytes(canonical_bytes(payload))
    report["payload_sha256_declared"] = env.get("payload_sha256")
    report["payload_sha256_recomputed"] = recomputed
    if recomputed != env.get("payload_sha256"):
        errors.append("payload_sha256 does not match canonical payload bytes")
    for art in payload.get("artifacts", []):
        ap = _resolve_artifact(attempt, art["path"])
        if not ap.exists():
            errors.append(f"artifact missing: {art['path']}")
        elif sha256_file(ap) != art["sha256"] or ap.stat().st_size != art["bytes"]:
            errors.append(f"artifact hash/size mismatch: {art['path']}")

    wt = Path(a.worktree).resolve() if a.worktree else None
    if wt is not None:
        allowed = [(wt / x).resolve() for x in (a.allowed or [])]
        for c in payload.get("changes", []):
            rel = Path(c["path"])
            if allowed and not any(is_within((wt / rel).resolve(), al) for al in allowed):
                errors.append(f"change outside allowed paths: {rel}")
            if c.get("operation") != "delete":
                fp = wt / rel
                if not fp.exists():
                    errors.append(f"changed file missing in worktree: {rel}")
                elif sha256_file(fp) != c.get("sha256"):
                    errors.append(f"changed file hash mismatch: {rel}")
        baseline = json.load(open(a.baseline))["files"] if a.baseline else {}
        declared = {c["path"] for c in payload.get("changes", [])}
        undeclared = []
        for rel in sorted(git_dirty_paths(wt) - declared):
            fp = wt / rel
            current = sha256_file(fp) if fp.is_file() else None
            if rel in baseline and baseline[rel] == current:
                continue  # seeded integration state, untouched by this attempt
            undeclared.append(rel)
        if undeclared:
            report["undeclared_worktree_changes"] = undeclared
            errors.append(f"undeclared worktree changes: {undeclared}")

    if a.run_tests:
        results = []
        for t in payload.get("tests", []):
            if t["status"] in ("not_run", "blocked"):
                # never execute what the worker declared it did not run (e.g. gated browser/GPU smokes)
                results.append({"command": t["command"], "declared": t["status"], "skipped": True})
                continue
            cwd = Path(t["cwd"])
            if not cwd.is_absolute() and wt is not None:
                cwd = wt / cwd
            r = subprocess.run(t["command"], shell=True, cwd=cwd, capture_output=True, text=True,
                               env=caller_env())
            results.append({"command": t["command"], "cwd": str(cwd), "declared": t["status"],
                            "declared_exit": t["exit_code"], "observed_exit": r.returncode,
                            "stdout_tail": r.stdout[-2000:], "stderr_tail": r.stderr[-2000:]})
            if t["status"] in ("pass", "fail") and (r.returncode == 0) != (t["status"] == "pass"):
                errors.append(f"test outcome differs from declaration: {t['command']}")
        report["coordinator_test_runs"] = results

    report["errors"] = errors
    report["verdict"] = "VERIFIED" if not errors else "REJECTED"
    print(json.dumps(report, indent=2))
    sys.exit(0 if not errors else 1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("hash"); s.add_argument("file"); s.set_defaults(fn=cmd_hash)
    s = sub.add_parser("snapshot"); s.add_argument("worklog"); s.add_argument("attempt_dir")
    s.set_defaults(fn=cmd_snapshot)
    s = sub.add_parser("baseline"); s.add_argument("worktree"); s.add_argument("out")
    s.set_defaults(fn=cmd_baseline)
    s = sub.add_parser("new"); s.add_argument("payload"); s.add_argument("attempt_dir")
    s.add_argument("--schema", default="coding-handoff-v1", choices=sorted(SCHEMAS))
    s.set_defaults(fn=cmd_new)
    s = sub.add_parser("verify"); s.add_argument("attempt_dir"); s.add_argument("--worktree")
    s.add_argument("--allowed", nargs="*"); s.add_argument("--baseline")
    s.add_argument("--run-tests", action="store_true")
    s.set_defaults(fn=cmd_verify)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
