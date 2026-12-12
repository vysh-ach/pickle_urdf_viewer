"""Runs the headless node checks of lib/objstream.js, lib/obj-worker.js and the index.html mesh queue (no browser/GPU)."""
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which("node") or ("/home/vyshnav/.nodenv/shims/node" if Path("/home/vyshnav/.nodenv/shims/node").exists() else None)


def run_node(*args, timeout=180):
    if NODE is None:
        pytest.skip("node not available")
    return subprocess.run([NODE, *map(str, args)], check=False, capture_output=True, text=True, timeout=timeout, cwd=ROOT)


def test_parser_matches_reference_for_all_chunk_sizes():
    r = run_node(ROOT / "tests" / "objstream" / "objstream_test.mjs")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RESULT PASS" in r.stdout
    assert "FAIL" not in r.stdout


def test_mesh_queue_and_mtl_in_index_html():
    r = run_node(ROOT / "tests" / "objstream" / "queue_test.mjs", ROOT / "index.html")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RESULT PASS" in r.stdout
    assert "FAIL" not in r.stdout


@pytest.mark.parametrize("rel", ["lib/objstream.js", "lib/obj-worker.js"])
def test_lib_modules_parse(rel):
    r = run_node("--check", ROOT / rel)
    assert r.returncode == 0, r.stderr


def test_index_module_script_parses(tmp_path):
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    start = html.index('<script type="module">') + len('<script type="module">')
    src = html[start:html.index("</script>", start)]
    out = tmp_path / "index_module.mjs"
    out.write_text(src, encoding="utf-8")
    r = run_node("--check", out)
    assert r.returncode == 0, r.stderr


def test_lib_has_no_node_or_dom_apis():
    src = (ROOT / "lib" / "objstream.js").read_text(encoding="utf-8")
    for banned in (r"(?<!Array)\bBuffer\b", r"\brequire\(", r"node:", r"\bdocument\b", r"\bwindow\b"):
        assert not re.search(banned, src), banned
