"""Checks over a converted model directory (URDF + GLB meshes + side JSON files).

Each check takes paths and returns a list of human-readable problems (empty = OK), so the
tests can run them on the real model/ and on deliberately broken copies in tmp_path.
"""

import json
import math
import os
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

import trimesh

REPO = Path(__file__).resolve().parents[1]
MODEL = REPO / "model"
URDF = MODEL / "pfc_t105_cad_arm.urdf"
# CAD export the model is converted from (outside the repo; tests that need it skip without it)
SOURCE_URDF = Path("/home/vyshnav/Documents/EP2_pfc/pfc_t105_cad_arm/pfc_t105_cad_arm/pfc_t105_cad_arm.urdf")

MAX_FILE_BYTES = 100 * 1024 * 1024  # GitHub hard limit per file
MAX_MODEL_BYTES = 100 * 1024 * 1024
SKIP_DIRS = {".git", "handoffs", "__pycache__", ".pytest_cache", ".ruff_cache", ".venv", "node_modules"}


def parse(urdf_path):
    return ET.parse(urdf_path).getroot()


def root_links(robot):
    links = {link.get("name") for link in robot.findall("link")}
    children = {j.find("child").get("link") for j in robot.findall("joint")}
    return sorted(links - children)


def joint_type_counts(robot):
    return Counter(j.get("type") for j in robot.findall("joint"))


def mesh_path_problems(urdf_path):
    """Resolve every <mesh filename> as urdf-loader does for a plain relative path (relative to the
    URDF's directory; index.html fetches MODEL_DIR + filename) and require an existing file there."""
    urdf_path = Path(urdf_path)
    base = urdf_path.parent.absolute()
    problems = []
    for mesh in parse(urdf_path).iter("mesh"):
        fn = mesh.get("filename") or ""
        if not fn or "://" in fn or os.path.isabs(fn):
            problems.append(f"{fn!r}: not a plain path relative to the URDF")
            continue
        target = Path(os.path.normpath(base / fn))  # URL-style, without following symlinks
        if not target.is_relative_to(base):
            problems.append(f"{fn!r}: resolves outside {base}")
        elif not target.is_file():
            problems.append(f"{fn!r}: missing file {target}")
    return problems


def collision_problems(urdf_path):
    """Each link has at most one <collision>, pointing at meshes/collision/<link>.glb."""
    problems = []
    for link in parse(urdf_path).findall("link"):
        name = link.get("name")
        cols = link.findall("collision")
        if len(cols) > 1:
            problems.append(f"{name}: {len(cols)} <collision> elements")
        for c in cols:
            m = c.find("geometry/mesh")
            fn = m.get("filename") if m is not None else None
            if fn != f"meshes/collision/{name}.glb":
                problems.append(f"{name}: collision mesh {fn!r} != 'meshes/collision/{name}.glb'")
    return problems


def file_size_problems(root, max_bytes=MAX_FILE_BYTES):
    problems = []
    for d, dirs, files in os.walk(root):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
        for f in files:
            p = Path(d) / f
            if p.is_symlink():
                continue
            size = p.stat().st_size
            if size >= max_bytes:
                problems.append(f"{p.relative_to(root)}: {size / 1e6:.1f} MB")
    return problems


def tree_bytes(root):
    return sum((Path(d) / f).stat().st_size for d, _, fs in os.walk(root) for f in fs)


def glb_triangles(path):
    scene = trimesh.load(path, force="scene")
    return sum(len(g.faces) for g in scene.geometry.values() if hasattr(g, "faces"))


def obj_triangles(path):
    """Triangles in an OBJ after fan triangulation (n-gon -> n-2), as tools/convert_urdf.py counts them."""
    n = 0
    with open(path, "rb") as f:
        for line in f:
            if line.startswith(b"f "):
                n += len(line.split()) - 3
    return n


def visual_triangle_problems(urdf_path, source_urdf):
    """Every converted visual GLB keeps all triangles of its source OBJ (no decimation). Visuals are
    matched by link name and order, since the converter rewrites only the mesh filename."""
    def visuals(path):
        return [(link.get("name"), m.get("filename")) for link in parse(path).findall("link")
                for m in link.findall("visual/geometry/mesh")]
    out, src = visuals(urdf_path), visuals(source_urdf)
    if [n for n, _ in out] != [n for n, _ in src]:
        return ["visual links differ between the converted and the source URDF"]
    problems, seen = [], set()
    for (link, glb), (_, obj) in zip(out, src, strict=True):
        if glb in seen:
            continue
        seen.add(glb)
        want = obj_triangles(Path(source_urdf).parent / obj)
        got = glb_triangles(Path(urdf_path).parent / glb)
        if got != want:
            problems.append(f"{link}: {glb} has {got:,} triangles, {obj} has {want:,}")
    return problems


def cad_pose_problems(urdf_path, pose_path):
    joints = {j.get("name"): j for j in parse(urdf_path).findall("joint")}
    q = json.loads(Path(pose_path).read_text())["q_cad_deg"]
    problems = []
    for name, deg in q.items():
        j = joints.get(name)
        if j is None:
            problems.append(f"{name}: not a joint in the URDF")
            continue
        if j.get("type") == "fixed":
            problems.append(f"{name}: fixed joint")
            continue
        lim = j.find("limit")
        if j.get("type") == "continuous" or lim is None or lim.get("lower") is None:
            continue
        rad, lo, hi = math.radians(deg), float(lim.get("lower")), float(lim.get("upper"))
        if not lo - 1e-9 <= rad <= hi + 1e-9:
            problems.append(f"{name}: {deg} deg = {rad:.4f} rad outside [{lo}, {hi}]")
    return problems


def sensor_problems(urdf_path, sensors_path):
    links = {link.get("name") for link in parse(urdf_path).findall("link")}
    problems = []
    for i, s in enumerate(json.loads(Path(sensors_path).read_text())):
        tag = s.get("name", f"#{i}")
        for k in ("name", "parent", "joint_xyz", "joint_rpy"):
            if k not in s:
                problems.append(f"{tag}: missing {k}")
        for k in ("joint_xyz", "joint_rpy"):
            v = s.get(k)
            if k in s and not (isinstance(v, list) and len(v) == 3 and all(isinstance(x, int | float) for x in v)):
                problems.append(f"{tag}: {k} is not 3 numbers: {v!r}")
        if "parent" in s and s["parent"] not in links:
            problems.append(f"{tag}: parent {s['parent']!r} is not a URDF link")
    return problems
