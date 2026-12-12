"""Browser smoke test of index.html with the system Chrome (Playwright). Not collected by pytest.

Opens a WebGL context, so run it only under the GPU lock, from the repo root:

    tools/handoff/gpu_lock.sh timeout 600 /home/vyshnav/.venvs/urdf-viewer/bin/python tests/page_gputest.py

Checks, on the bundled pfc_t105_cad_arm model (full detail, base.glb is about 40 MB):
  * the model finishes loading (#load-default gets aria-pressed="true" and window.__viewer.robot is set)
    with every mesh request answered, and no console errors or page errors;
  * the Collision toggle makes collision meshes visible;
  * the CAD pose button sets arm_a1..a6_joint to model/cad_pose.json (degrees -> radians);
  * Sensors on -> off -> on leaves as many markers (DOM labels in #sensortags, and sphere meshes
    under the robot) as the first "on".
Robot and marker state is read through window.__viewer.robot (the page's only handle), and the
sensor sphere is recognised by its material colour 0xff2fb3 + renderOrder 996 as set in index.html.
Prints the load time and exits non-zero on any failure. The http.server it starts is always stopped.
Env: HEADED=1 shows the window; LOAD_TIMEOUT_S (default 180).
"""

import json
import math
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
ARM = [f"arm_a{i}_joint" for i in range(1, 7)]
LOAD_TIMEOUT_MS = int(float(os.environ.get("LOAD_TIMEOUT_S", "180")) * 1000)

LOADED_JS = """() => document.getElementById('load-default').getAttribute('aria-pressed') === 'true'
                && !!(window.__viewer && window.__viewer.robot)"""
COLLIDERS_JS = """() => { let vis = 0, meshes = 0;
  window.__viewer.robot.traverse(o => {
    if (!o.isURDFCollider) return;
    let shown = true; for (let p = o; p; p = p.parent) if (!p.visible) shown = false;
    if (shown) { vis++; o.traverse(m => { if (m.isMesh) meshes++; }); } });
  return { visible: vis, meshes }; }"""
JOINTS_JS = """names => Object.fromEntries(names.map(n => [n, window.__viewer.robot.joints[n]?.angle ?? null]))"""
MARKERS_JS = """() => { let n = 0;
  window.__viewer.robot.traverse(o => { if (o.isMesh && o.renderOrder === 996 && o.material?.color?.getHex?.() === 0xff2fb3) n++; });
  return { scene: n, tags: document.querySelectorAll('#sensortags .sensortag').length }; }"""


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_http(url, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with urllib.request.urlopen(url, timeout=2):
                return
        except OSError:
            time.sleep(0.2)
    raise RuntimeError(f"http.server did not answer at {url}")


def run(base_url, fails):
    q_deg = json.loads((REPO / "model" / "cad_pose.json").read_text())["q_cad_deg"]
    sensors = json.loads((REPO / "model" / "sensors.json").read_text())
    console_errors, page_errors, bad_responses = [], [], []

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=not os.environ.get("HEADED"))
        try:
            page = browser.new_page(viewport={"width": 1400, "height": 900})

            def on_console(msg):
                if msg.type == "error" and not (msg.location or {}).get("url", "").endswith("/favicon.ico"):
                    console_errors.append(f"{msg.text} @ {(msg.location or {}).get('url', '')}")

            page.on("console", on_console)
            page.on("pageerror", lambda e: page_errors.append(str(e)))
            page.on("response", lambda r: r.status >= 400 and not r.url.endswith("/favicon.ico")
                    and bad_responses.append(f"{r.status} {r.url}"))

            t0 = time.perf_counter()
            page.goto(base_url + "index.html")
            page.wait_for_function(LOADED_JS, timeout=LOAD_TIMEOUT_MS, polling=250)
            load_s = time.perf_counter() - t0
            status = page.inner_text("#status")
            print(f"load time: {load_s:.2f} s  (status: {status!r})")
            if "could not be loaded" in status or "did not load" in status or "error" in status.lower():
                fails.append(f"status after load: {status!r}")

            # Collision toggle
            before = page.evaluate(COLLIDERS_JS)
            if page.get_attribute("#t-collision", "aria-pressed") != "false" or before["visible"]:
                fails.append(f"collision should start hidden: {before}")
            page.click("#t-collision")
            after = page.evaluate(COLLIDERS_JS)
            print(f"collision: before {before}, after toggle {after}")
            if not after["visible"] or not after["meshes"]:
                fails.append(f"Collision toggle shows no collision meshes: {after}")
            page.click("#t-collision")

            # CAD pose button
            page.click("#zero")
            zero = page.evaluate(JOINTS_JS, ARM)
            if page.is_hidden("#cadpose"):
                fails.append("CAD pose button is hidden")
            else:
                page.click("#cadpose")
            got = page.evaluate(JOINTS_JS, ARM)
            print(f"cad pose: zeroed {zero} -> {got}")
            for j in ARM:
                want = math.radians(q_deg[j])
                if got[j] is None or abs(got[j] - want) > 1e-6:
                    fails.append(f"CAD pose {j}: got {got[j]}, want {want:.6f}")

            # Sensors on / off / on
            expected = len(sensors)
            counts = []
            for state in ("on", "off", "on"):
                page.click("#t-sensors")
                if state == "on":
                    page.wait_for_function("n => document.querySelectorAll('#sensortags .sensortag').length >= n",
                                           arg=1, timeout=15000)
                page.wait_for_timeout(500)  # let the async fetch / rebuild settle
                counts.append(page.evaluate(MARKERS_JS))
            print(f"sensors: sensors.json {expected}; on/off/on markers {counts}")
            first, off, second = counts
            if first["tags"] != expected or first["scene"] != expected:
                fails.append(f"first Sensors on: {first}, want {expected} tags and spheres")
            if off["tags"] or off["scene"]:
                fails.append(f"Sensors off leaves markers: {off}")
            if second != first:
                fails.append(f"Sensors on/off/on: {second} != first on {first}")
        finally:
            browser.close()

    for label, items in (("console error", console_errors), ("page error", page_errors),
                         ("HTTP error", bad_responses)):
        fails.extend(f"{label}: {x}" for x in items)


def main():
    port = free_port()
    server = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
                              cwd=REPO, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    fails = []
    try:
        base_url = f"http://127.0.0.1:{port}/"
        wait_http(base_url + "index.html")
        run(base_url, fails)
    except Exception as e:  # noqa: BLE001 - any crash is a smoke failure, reported below
        fails.append(f"{type(e).__name__}: {e}")
    finally:
        server.terminate()
        try:
            server.wait(timeout=10)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()
    if fails:
        print("FAIL")
        for f in fails:
            print("  - " + f)
        return 1
    print("PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
