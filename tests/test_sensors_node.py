"""Runs the independent node check of the index.html sensors section (headless, no browser/GPU)."""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
NODE = shutil.which("node") or ("/home/vyshnav/.nodenv/shims/node" if Path("/home/vyshnav/.nodenv/shims/node").exists() else None)


def test_sensors_section_under_node():
    if NODE is None:
        pytest.skip("node not available")
    script = ROOT / "tests" / "sensors" / "sensors_test.mjs"
    r = subprocess.run([NODE, str(script), str(ROOT / "index.html"), str(ROOT / "model" / "sensors.json")],
                       check=False, capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RESULT PASS" in r.stdout
    assert "FAIL" not in r.stdout
