"""Runs the headless node checks of lib/objstream.js, lib/obj-worker.js and the index.html mesh queue (no browser/GPU)."""
import json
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


def test_obj_meshes_survive_urdf_loader_material_rule():
    """objMesh/cloneMesh output keeps vertex colours, map_Kd and Kd when urdf-loader replaces a bare Mesh's material."""
    r = run_node(ROOT / "tests" / "objstream" / "mesh_cb_test.mjs", ROOT / "index.html")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RESULT PASS" in r.stdout


def test_t105_vertex_colours_match_file():
    """The 8 vertex-coloured meshes of the raw pfc_t105_cad_arm folder keep their colours (skips without the folder)."""
    r = run_node(ROOT / "tests" / "objstream" / "colour_real.mjs")
    if r.returncode == 3 and r.stdout.startswith("SKIP"):
        pytest.skip(r.stdout.strip())
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RESULT PASS" in r.stdout


def test_textured_fixture_png_is_the_generated_checker():
    import importlib.util

    fx = ROOT / "tests" / "fixtures" / "textured"
    spec = importlib.util.spec_from_file_location("make_checker", fx / "make_checker.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    png = (fx / "meshes" / "textures" / "checker.png").read_bytes()
    assert png == mod.checker_png()
    assert png.startswith(b"\x89PNG\r\n\x1a\n") and len(png) < 10_000
    assert "map_Kd" in (fx / "meshes" / "checker_box.mtl").read_text() and "textures/checker.png" in (fx / "meshes" / "checker_box.mtl").read_text()
    urdf = (fx / "textured.urdf").read_text()
    assert "meshes/checker_box.obj" in urdf and "meshes/vcolour_box.obj" in urdf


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


def test_drop_gputest_colour_probe_logic(tmp_path):
    """drop_gputest.py's colour/texture probe, run in node against a fake robot (the browser run is the GPU tier)."""
    import importlib.util

    spec = importlib.util.spec_from_file_location("drop_gputest", ROOT / "tests" / "drop_gputest.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    fake = tmp_path / "probe.mjs"
    fake.write_text(
        """const T = { isMesh: true, geometry: { attributes: { uv: 1 } }, material: [{ map: { image: { width: 64 } } }] };
const C = { isMesh: true, geometry: { attributes: { color: 1 } }, material: { vertexColors: true } };
const coll = { isURDFCollider: true }, CC = { isMesh: true, geometry: { attributes: { color: 1 } }, material: { vertexColors: true }, parent: coll };
const Lb = { isURDFLink: true, urdfName: "base" }, Lt = { isURDFLink: true, urdfName: "top" };
T.parent = Lb; C.parent = Lt; coll.parent = Lt;
globalThis.window = { __viewer: { robot: { traverse: f => [Lb, T, Lt, C, coll, CC].forEach(f) } } };
console.log(JSON.stringify((""" + mod.COLOURS_JS + """)()));""",
        encoding="utf-8",
    )
    r = run_node(fake)
    assert r.returncode == 0, r.stderr
    colours = json.loads(r.stdout)
    assert colours["vertex_coloured"] == 1 and colours["textured"] == 1   # the collider copy is not counted
    assert mod.fixture_failures(colours) == []
    colours["links"]["base"]["map_loaded"] = False
    colours["links"]["top"]["color_attr"] = False
    assert len(mod.fixture_failures(colours)) == 2
