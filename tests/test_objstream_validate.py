"""Validator-written headless checks for lib/objstream.js, lib/obj-worker.js and the index.html mesh queue (node only)."""
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which("node") or ("/home/vyshnav/.nodenv/shims/node" if Path("/home/vyshnav/.nodenv/shims/node").exists() else None)
D = ROOT / "tests" / "objstream_validate"


def run_node(*args):
    if NODE is None:
        pytest.skip("node not available")
    return subprocess.run([NODE, *map(str, args)], check=False, capture_output=True, text=True, timeout=300, cwd=ROOT)


def test_parser_differential_and_failure_paths():
    r = run_node(D / "diff_test.mjs")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RESULT PASS" in r.stdout


REAL_MESHES = Path("/home/vyshnav/Documents/EP2_pfc/pfc_t105_cad_arm/pfc_t105_cad_arm/meshes")


def test_real_vertex_coloured_files_and_base_obj_counts():
    if not (REAL_MESHES / "base.obj").exists():
        pytest.skip("real t105 meshes not available")
    r = run_node(D / "real_colour_check.mjs", REAL_MESHES, "--base")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RESULT PASS" in r.stdout
    assert "triangles=2171491" in r.stdout and "mismatches=0" in r.stdout


def test_mtl_map_kd_option_parsing_and_path_join():
    r = run_node(D / "mtl_inspect.mjs", ROOT / "index.html")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RESULT PASS" in r.stdout


def test_queue_and_worker_protocol():
    r = run_node(D / "queue_worker_test.mjs", ROOT / "index.html")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RESULT PASS" in r.stdout


def _model_strings_neutral(html):
    """Phase 3 (ruling 7) swapped the bundled model: its name (from MODEL_URDF) and the srcnote's
    detail word may differ between the trees; every other byte of the pinned sections may not."""
    name = re.search(r'MODEL_URDF = "([^"]+)\.urdf"', html).group(1)
    html = html.replace(name, "<MODEL>")
    return re.sub(r"(decimated|full-detail) GLB visuals", "<DETAIL> GLB visuals", html)


def test_hosted_glb_path_and_sensors_unchanged_vs_phase1():
    base = Path("/home/vyshnav/pickle_urdf_viewer/index.html")
    if not base.exists():
        pytest.skip("phase-1 index.html not available")
    old = base.read_text(encoding="utf-8")
    new = (ROOT / "index.html").read_text(encoding="utf-8")
    old, new = _model_strings_neutral(old), _model_strings_neutral(new)
    mark = "// ---------------------------------------------------------------- panels"
    assert old[old.index(mark):] == new[new.index(mark):]   # panels, TF, sensors, user files, bundled model, loop
    pre = "// ---------------------------------------------------------------- scene"
    assert old[old.index(pre):old.index("// ---------------------------------------------------------------- mesh loading")] == new[new.index(pre):new.index("// ---------------------------------------------------------------- mesh loading")]
    glb = 'gltf.load(absUrl(path), g => done(shade(g.scene)), undefined, e => done(null, new Error("could not fetch " + path)))'
    assert glb in old and glb in new
