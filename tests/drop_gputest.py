"""Browser test: open a raw CAD URDF folder (URDF + OBJ meshes) through the page's "Open folder" input.
Not collected by pytest. Opens a WebGL context, so run it only under the GPU lock, from the repo root:

    tools/handoff/gpu_lock.sh timeout 600 /home/vyshnav/.venvs/urdf-viewer/bin/python tests/drop_gputest.py [DIR]

DIR defaults to $DROP_DIR, else the fixture tests/fixtures/textured. The folder is read by the browser only;
nothing is uploaded anywhere.
Checks: the dropped model replaces the bundled one, every mesh loads (status shows "links · joints",
not "could not be loaded"), no page errors, and reports load time, triangle count, JS heap and the number of
visual meshes with vertex colours and with a loaded image texture.
On the fixture it also asserts: link "base" (checker_box.obj, vt + MTL map_Kd) has UVs and a material whose `map`
image has loaded; link "top" (vcolour_box.obj) has `vertexColors` true and a `color` attribute.
Optional: MIN_VERTEX_COLOURED=N fails when fewer than N visual meshes have vertex colours (raw pfc_t105_cad_arm: 8);
SCREENSHOT=path.png saves the viewport after loading.
Exits non-zero on failure. The http.server it starts is always stopped.
"""

import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
FIXTURE = REPO / "tests" / "fixtures" / "textured"
TIMEOUT_MS = int(float(os.environ.get("LOAD_TIMEOUT_S", "300")) * 1000)

DEFAULT_LOADED_JS = """() => document.getElementById('load-default').getAttribute('aria-pressed') === 'true'
                && !!(window.__viewer && window.__viewer.robot)"""
DROP_DONE_JS = """name => { const s = document.getElementById('status').textContent;
  return document.getElementById('robotname').textContent === name && !/^Loading|Unpacking/.test(s); }"""
STATS_JS = """() => { let tris = 0, meshes = 0;
  window.__viewer.robot.traverse(o => { if (!o.isMesh) return; meshes++;
    const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; });
  return { status: document.getElementById('status').textContent, meshes, triangles: Math.round(tris),
           links: Object.keys(window.__viewer.robot.links).length,
           heap_mb: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null }; }"""
# Visual meshes only (collision copies are restyled orange without colours or maps), summarised per URDF link.
COLOURS_JS = """() => { const out = { vertex_coloured: 0, textured: 0, links: {} };
  window.__viewer.robot.traverse(o => {
    if (!o.isMesh) return;
    let p = o; while (p && !p.isURDFCollider) p = p.parent; if (p) return;
    const mats = [].concat(o.material).filter(Boolean), attrs = o.geometry.attributes;
    const vc = mats.some(m => m.vertexColors) && !!attrs.color;
    const tx = mats.some(m => m.map && m.map.image && (m.map.image.width || 0) > 0);
    if (vc) out.vertex_coloured++; if (tx) out.textured++;
    let L = o.parent; while (L && !L.isURDFLink) L = L.parent; if (!L) return;
    const e = out.links[L.urdfName || L.name] ||= { meshes: 0, vertex_colors: false, color_attr: false, uv: false, map_loaded: false };
    e.meshes++; e.vertex_colors ||= mats.some(m => m.vertexColors); e.color_attr ||= !!attrs.color;
    e.uv ||= !!attrs.uv; e.map_loaded ||= tx;
  });
  return out; }"""


def fixture_failures(colours):
    links, bad = colours["links"], []
    base, top = links.get("base") or {}, links.get("top") or {}
    if not (base.get("uv") and base.get("map_loaded")):
        bad.append(f"fixture: base (checker_box.obj) has no loaded map_Kd texture: {base}")
    if base.get("vertex_colors"):
        bad.append("fixture: base has vertexColors but its OBJ has no vertex colours")
    if not (top.get("vertex_colors") and top.get("color_attr")):
        bad.append(f"fixture: top (vcolour_box.obj) lacks vertexColors or a color attribute: {top}")
    return bad


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main() -> int:
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else os.environ.get("DROP_DIR") or FIXTURE)
    urdfs = sorted(folder.glob("*.urdf")) if folder.is_dir() else []
    if not urdfs:
        print(f"FAIL: no .urdf in {folder!s}")
        return 2
    port = free_port()
    srv = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"], cwd=REPO,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    errors, failures = [], []
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=1)
                break
            except OSError:
                time.sleep(0.1)
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome", headless=not os.environ.get("HEADED"))
            page = browser.new_page()
            page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
            page.on("console", lambda m: m.type == "error"
                    and not (m.location or {}).get("url", "").endswith("/favicon.ico")
                    and errors.append(f"console: {m.text} ({(m.location or {}).get('url')})"))
            page.on("response", lambda r: r.status >= 400 and not r.url.endswith("/favicon.ico")
                    and errors.append(f"http {r.status}: {r.url}"))
            page.goto(f"http://127.0.0.1:{port}/index.html")
            page.wait_for_function(DEFAULT_LOADED_JS, timeout=TIMEOUT_MS)
            t0 = time.time()
            page.set_input_files("#dirinput", str(folder))
            page.wait_for_function(DROP_DONE_JS, arg=urdfs[0].name, timeout=TIMEOUT_MS)
            page.wait_for_timeout(500)
            stats = page.evaluate(STATS_JS)
            stats["load_s"] = round(time.time() - t0, 2)
            stats["folder"] = str(folder)
            colours = page.evaluate(COLOURS_JS)
            stats["vertex_coloured_meshes"] = colours["vertex_coloured"]
            stats["textured_meshes"] = colours["textured"]
            print(json.dumps(stats, indent=1))
            if "could not be loaded" in stats["status"] or "links" not in stats["status"]:
                failures.append(f"status: {stats['status']}")
            if folder.resolve() == FIXTURE.resolve():
                print(json.dumps(colours["links"], indent=1))
                failures += fixture_failures(colours)
            need = int(os.environ.get("MIN_VERTEX_COLOURED", "0"))
            if colours["vertex_coloured"] < need:
                failures.append(f"{colours['vertex_coloured']} vertex-coloured meshes, expected at least {need}")
            if os.environ.get("SCREENSHOT"):
                page.locator("#view canvas").screenshot(path=os.environ["SCREENSHOT"])
                print("screenshot:", os.environ["SCREENSHOT"])
            browser.close()
    finally:
        srv.terminate()
        srv.wait(timeout=10)
    for e in errors:
        print(e)
    failures += errors
    print("PASS" if not failures else "FAIL: " + "; ".join(failures[:5]))
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
