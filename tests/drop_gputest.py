"""Browser test: open a raw CAD URDF folder (URDF + OBJ meshes) through the page's "Open folder" input.
Not collected by pytest. Opens a WebGL context, so run it only under the GPU lock, from the repo root:

    tools/handoff/gpu_lock.sh timeout 600 /home/vyshnav/.venvs/urdf-viewer/bin/python tests/drop_gputest.py [DIR]

DIR defaults to $DROP_DIR. The folder is read by the browser only; nothing is uploaded anywhere.
Checks: the dropped model replaces the bundled one, every mesh loads (status shows "links · joints",
not "could not be loaded"), no page errors, and reports load time, triangle count and JS heap.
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


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main() -> int:
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else os.environ.get("DROP_DIR", ""))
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
            print(json.dumps(stats, indent=1))
            if "could not be loaded" in stats["status"] or "links" not in stats["status"]:
                failures.append(f"status: {stats['status']}")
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
