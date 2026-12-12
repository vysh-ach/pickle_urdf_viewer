"""Headless node checks of lib/creased-normals.js and its wiring (no browser/GPU): equivalence with three r160's
toCreasedNormals on synthetic meshes and the real model/meshes/base.glb, the node bench, and the worker job."""
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which("node") or ("/home/vyshnav/.nodenv/shims/node" if Path("/home/vyshnav/.nodenv/shims/node").exists() else None)
D = ROOT / "tests" / "normals"
BASE = ROOT / "model" / "meshes" / "base.glb"
BENCH_LIMIT_MS = 1500


def run_node(*args, timeout=600):
    if NODE is None:
        pytest.skip("node not available")
    return subprocess.run([NODE, *map(str, args)], check=False, capture_output=True, text=True, timeout=timeout, cwd=ROOT)


def test_equivalence_with_three_synthetic_and_base_glb():
    r = run_node(D / "equivalence_test.mjs", BASE)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RESULT PASS" in r.stdout and "FAIL" not in r.stdout
    assert r.stdout.count("base.glb g") >= 8 * 3   # three checks per primitive, eight primitives


def test_bench_base_glb_under_limit():
    r = run_node(D / "bench.mjs", BASE, 5)
    assert r.returncode == 0, r.stdout + r.stderr
    best = int(re.search(r"BENCH best_ms=(\d+)", r.stdout).group(1))
    print(r.stdout)
    assert best < BENCH_LIMIT_MS, r.stdout


def test_worker_job_and_page_wiring():
    r = run_node(D / "worker_test.mjs", ROOT / "index.html")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RESULT PASS" in r.stdout


@pytest.mark.parametrize("rel", ["lib/creased-normals.js", "lib/obj-worker.js"])
def test_lib_modules_parse(rel):
    r = run_node("--check", ROOT / rel)
    assert r.returncode == 0, r.stderr


def test_creased_normals_has_no_node_or_dom_apis():
    src = (ROOT / "lib" / "creased-normals.js").read_text(encoding="utf-8")
    for banned in (r"(?<!Array)\bBuffer\b", r"\brequire\(", r"node:", r"\bdocument\b", r"\bwindow\b", r"\bimport\b"):
        assert not re.search(banned, src), banned


def test_page_no_longer_uses_three_creased_normals():
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    mod = html[html.index('<script type="module">'):]
    assert "toCreasedNormals(" not in mod and "BufferGeometryUtils.js" not in mod
    assert "normalJobs.push(addNormals(obj))" in mod and "await Promise.all(normalJobs);" in mod
