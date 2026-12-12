"""tools/convert_urdf.py on a tiny synthetic OBJ URDF: GLB visuals, one merged collision per link."""

import subprocess
import sys
import xml.etree.ElementTree as ET

import modelcheck as mc
import numpy as np
import pytest
import trimesh

CONVERTER = mc.REPO / "tools" / "convert_urdf.py"

URDF = """<?xml version="1.0"?>
<robot name="tiny">
  <link name="base">
    <visual><geometry><mesh filename="meshes/base.obj" /></geometry></visual>
    <collision>
      <origin xyz="1 0 0" rpy="0 0 0" />
      <geometry><mesh filename="meshes/col_a.obj" /></geometry>
    </collision>
    <collision>
      <origin xyz="0 0 2" rpy="0 0 1.5707963267948966" />
      <geometry><mesh filename="meshes/col_b.obj" /></geometry>
    </collision>
  </link>
  <link name="arm">
    <visual><geometry><mesh filename="meshes/arm.obj" /></geometry></visual>
  </link>
  <joint name="j1" type="revolute">
    <parent link="base" /><child link="arm" />
    <axis xyz="0 0 1" /><limit lower="-1" upper="1" effort="1" velocity="1" />
  </joint>
</robot>
"""

# two quads (4 triangles) in two materials
BASE_OBJ = """mtllib base.mtl
v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
v 0 0 1
v 1 0 1
v 1 1 1
usemtl red
f 1 2 3
f 1 3 4
usemtl blue
f 5 6 7
f 1 5 6
"""
BASE_MTL = """newmtl red
Kd 1.0 0.0 0.0
newmtl blue
Kd 0.0 0.0 1.0
"""
TRI_OBJ = "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"


@pytest.fixture(scope="module")
def converted(tmp_path_factory):
    src = tmp_path_factory.mktemp("src")
    (src / "meshes").mkdir()
    (src / "tiny.urdf").write_text(URDF)
    (src / "meshes" / "base.obj").write_text(BASE_OBJ)
    (src / "meshes" / "base.mtl").write_text(BASE_MTL)
    for name in ("arm", "col_a", "col_b"):
        (src / "meshes" / f"{name}.obj").write_text(TRI_OBJ)
    out = tmp_path_factory.mktemp("out")
    r = subprocess.run([sys.executable, str(CONVERTER), str(src / "tiny.urdf"), "--out", str(out)],
                       capture_output=True, text=True, timeout=300, check=False)
    assert r.returncode == 0, r.stdout + r.stderr
    return out


def test_rewritten_urdf_points_at_glbs(converted):
    urdf = converted / "tiny.urdf"
    robot = ET.parse(urdf).getroot()
    visuals = {link.get("name"): link.find("visual/geometry/mesh").get("filename") for link in robot.findall("link")}
    assert visuals == {"base": "meshes/base.glb", "arm": "meshes/arm.glb"}
    assert mc.mesh_path_problems(urdf) == []
    assert not list(converted.rglob("*.obj"))


def test_one_merged_collision_at_identity(converted):
    urdf = converted / "tiny.urdf"
    robot = ET.parse(urdf).getroot()
    base = robot.find("link[@name='base']")
    cols = base.findall("collision")
    assert len(cols) == 1
    o = cols[0].find("origin")
    assert np.allclose([float(x) for x in o.get("xyz").split()], 0)
    assert np.allclose([float(x) for x in o.get("rpy").split()], 0)
    assert robot.find("link[@name='arm']").findall("collision") == []
    assert mc.collision_problems(urdf) == []


def test_merged_collision_bakes_origins(converted):
    mesh = trimesh.load(converted / "meshes" / "collision" / "base.glb", force="mesh")
    assert len(mesh.faces) == 2
    got = {tuple(np.round(v, 6)) for v in mesh.vertices}
    # col_a shifted by +x; col_b turned 90 deg about z, then lifted to z=2
    want = {(1, 0, 0), (2, 0, 0), (1, 1, 0), (0, 0, 2), (0, 1, 2), (-1, 0, 2)}
    assert got == want


def test_visual_keeps_two_materials(converted):
    scene = trimesh.load(converted / "meshes" / "base.glb", force="scene")
    geoms = list(scene.geometry.values())
    assert sum(len(g.faces) for g in geoms) == 4
    colours = {tuple(g.visual.material.baseColorFactor[:3]) for g in geoms}
    assert colours == {(255, 0, 0), (0, 0, 255)}
    assert mc.glb_triangles(converted / "meshes" / "arm.glb") == 1
