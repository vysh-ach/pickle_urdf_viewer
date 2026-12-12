"""Headless checks of the bundled model/ (pfc_t105_cad_arm, full detail), plus negative cases on broken tmp copies."""

import json
import os
import shutil

import modelcheck as mc
import pytest


@pytest.fixture(scope="module")
def robot():
    return mc.parse(mc.URDF)


def test_urdf_parses(robot):
    assert robot.tag == "robot"
    assert robot.findall("link")


def test_single_root_link_is_base(robot):
    assert mc.root_links(robot) == ["base"]


def test_movable_joint_counts(robot):
    counts = mc.joint_type_counts(robot)
    movable = {t: n for t, n in counts.items() if t != "fixed"}
    assert movable == {"continuous": 8, "revolute": 7}


def test_every_mesh_path_resolves():
    assert mc.mesh_path_problems(mc.URDF) == []


def test_one_collision_glb_per_link():
    assert mc.collision_problems(mc.URDF) == []


def test_repo_files_under_100mb():
    assert mc.file_size_problems(mc.REPO) == []


def test_model_dir_under_100mb():
    total = mc.tree_bytes(mc.MODEL)
    assert total < mc.MAX_MODEL_BYTES, f"model/ is {total / 1e6:.1f} MB"


GLBS = sorted(mc.MODEL.rglob("*.glb"))


def test_model_has_glbs():
    assert len(GLBS) > 10


@pytest.mark.parametrize("glb", GLBS, ids=[str(p.relative_to(mc.MODEL)) for p in GLBS])
def test_glb_loads_with_triangles(glb):
    assert mc.glb_triangles(glb) > 0


def test_base_glb_keeps_every_source_triangle():
    tris = mc.glb_triangles(mc.MODEL / "meshes" / "base.glb")
    assert tris == 2_171_491, f"base.glb has {tris:,} triangles, source base.obj has 2,171,491"


@pytest.mark.skipif(not mc.SOURCE_URDF.exists(), reason="CAD export not on this machine")
def test_every_visual_keeps_source_triangles():
    assert mc.visual_triangle_problems(mc.URDF, mc.SOURCE_URDF) == []


def test_cad_pose_joints_within_limits():
    assert mc.cad_pose_problems(mc.URDF, mc.MODEL / "cad_pose.json") == []


def test_cad_pose_covers_arm():
    q = json.loads((mc.MODEL / "cad_pose.json").read_text())["q_cad_deg"]
    assert {f"arm_a{i}_joint" for i in range(1, 7)} <= set(q)


def test_sensors_well_formed():
    sensors = json.loads((mc.MODEL / "sensors.json").read_text())
    assert sensors, "sensors.json is empty"
    assert mc.sensor_problems(mc.URDF, mc.MODEL / "sensors.json") == []


# ---------------------------------------------------------------- the checks catch real defects
@pytest.fixture
def broken_model(tmp_path):
    """A writable copy of the URDF + JSON files whose meshes/ is a symlink to the real one."""
    d = tmp_path / "model"
    d.mkdir()
    for f in (mc.URDF.name, "cad_pose.json", "sensors.json"):
        shutil.copy(mc.MODEL / f, d / f)
    os.symlink(mc.MODEL / "meshes", d / "meshes")
    return d


def _edit(path, old, new):
    text = path.read_text()
    assert old in text
    path.write_text(text.replace(old, new, 1))


def test_unbroken_copy_is_clean(broken_model):
    urdf = broken_model / mc.URDF.name
    assert mc.mesh_path_problems(urdf) == []
    assert mc.collision_problems(urdf) == []


def test_detects_missing_mesh(broken_model):
    urdf = broken_model / mc.URDF.name
    _edit(urdf, 'filename="meshes/wheel1_mount.glb"', 'filename="meshes/nope.glb"')
    problems = mc.mesh_path_problems(urdf)
    assert len(problems) == 1 and "nope.glb" in problems[0]


@pytest.mark.parametrize("bad", ["package://robot/meshes/base.glb", "/abs/base.glb", "../meshes/base.glb"])
def test_detects_non_relative_mesh_path(broken_model, bad):
    urdf = broken_model / mc.URDF.name
    _edit(urdf, 'filename="meshes/base.glb"', f'filename="{bad}"')
    assert len(mc.mesh_path_problems(urdf)) == 1


def test_detects_second_collision(broken_model):
    urdf = broken_model / mc.URDF.name
    extra = '<collision><geometry><mesh filename="meshes/collision/base.glb" /></geometry></collision>\n  </link>'
    _edit(urdf, "</link>", extra)
    assert any("2 <collision>" in p for p in mc.collision_problems(urdf))


def test_detects_collision_pointing_elsewhere(broken_model):
    urdf = broken_model / mc.URDF.name
    _edit(urdf, 'filename="meshes/collision/wheel1_mount.glb"', 'filename="meshes/collision/base.glb"')
    assert any(p.startswith("wheel1_mount:") for p in mc.collision_problems(urdf))


def test_detects_extra_root_and_joint_count(broken_model):
    urdf = broken_model / mc.URDF.name
    _edit(urdf, "</robot>", '<link name="orphan" />\n</robot>')
    _edit(urdf, 'type="continuous"', 'type="revolute"')
    robot = mc.parse(urdf)
    assert mc.root_links(robot) == ["base", "orphan"]
    assert mc.joint_type_counts(robot)["continuous"] == 7


def test_detects_cad_pose_out_of_limits(broken_model):
    pose = broken_model / "cad_pose.json"
    data = json.loads(pose.read_text())
    data["q_cad_deg"]["arm_a2_joint"] = 90.0  # upper limit is 1.047 rad = 60 deg
    data["q_cad_deg"]["no_such_joint"] = 0.0
    pose.write_text(json.dumps(data))
    problems = mc.cad_pose_problems(broken_model / mc.URDF.name, pose)
    assert len(problems) == 2


def test_detects_bad_sensor(broken_model):
    path = broken_model / "sensors.json"
    sensors = json.loads(path.read_text())
    sensors[0]["parent"] = "no_such_link"
    del sensors[1]["joint_rpy"]
    path.write_text(json.dumps(sensors))
    problems = mc.sensor_problems(broken_model / mc.URDF.name, path)
    assert len(problems) == 2


def test_detects_oversized_file(tmp_path):
    (tmp_path / "small.bin").write_bytes(b"x")
    with open(tmp_path / "big.glb", "wb") as f:  # sparse: no real disk use
        f.truncate(mc.MAX_FILE_BYTES)
    (tmp_path / ".git").mkdir()
    with open(tmp_path / ".git" / "pack", "wb") as f:
        f.truncate(mc.MAX_FILE_BYTES * 2)
    assert mc.file_size_problems(tmp_path) == ["big.glb: 104.9 MB"]


def test_detects_glb_without_triangles(tmp_path):
    import trimesh

    p = tmp_path / "points.glb"
    trimesh.Scene(trimesh.PointCloud([[0, 0, 0], [1, 0, 0], [0, 1, 0]])).export(p)
    assert mc.glb_triangles(p) == 0


def test_detects_decimated_visual(tmp_path):
    import trimesh

    src, out = tmp_path / "src", tmp_path / "out"
    (src / "meshes").mkdir(parents=True)
    (out / "meshes").mkdir(parents=True)
    # one quad + one triangle = 3 triangles after fan triangulation
    (src / "meshes" / "a.obj").write_text("v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\nf 1 2 3\n")
    urdf = '<robot name="r"><link name="a"><visual><geometry><mesh filename="meshes/a.{}" /></geometry></visual></link></robot>'
    (src / "r.urdf").write_text(urdf.format("obj"))
    (out / "r.urdf").write_text(urdf.format("glb"))
    v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]]
    assert mc.obj_triangles(src / "meshes" / "a.obj") == 3
    trimesh.Trimesh(v, [[0, 1, 2], [0, 2, 3], [0, 1, 2]], process=False).export(out / "meshes" / "a.glb")
    assert mc.visual_triangle_problems(out / "r.urdf", src / "r.urdf") == []
    trimesh.Trimesh(v, [[0, 1, 2]], process=False).export(out / "meshes" / "a.glb")
    problems = mc.visual_triangle_problems(out / "r.urdf", src / "r.urdf")
    assert len(problems) == 1 and "1 triangles" in problems[0]
