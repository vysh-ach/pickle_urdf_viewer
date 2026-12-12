# Phase 1: host-ready

Facts (from plan-for-host.md): z-up; URDF rpy R = Rz(yaw) Ry(pitch) Rx(roll); sensors.json
entries have `name`, `parent`, `joint_xyz`, `joint_rpy` (Euler order ZYX); `cad_pose.json`
`q_cad_deg` sets `arm_a1..a6_joint` in degrees; 15 movable joints (8 continuous, 7 revolute).

## p1-sensors (coder)
Allowed: `index.html`.
Rewrite the sensor-marker code (`clearSensors`, `showSensors`, `clearSensorsFull`,
`updateSensorTags`) cleanly: markers are created under per-sensor holders attached to their
parent links; every holder is remembered in one list; ONE `clearSensors()` removes all holders
from their links, disposes their geometry/materials and clears the tag DOM. Remove
`clearSensorsFull` and the `sensorGroup.parent`/`remove` monkey-patching.
Acceptance:
1. No function named `clearSensorsFull`; no assignment to `.parent` or `.remove` of a three.js object.
2. `clearSensors()` detaches every holder it created (no leak when switching models or toggling Sensors off/on).
3. Sensor pose = parent link frame * T(joint_xyz) * R(joint_rpy as Rz*Ry*Rx), same as a URDF fixed joint.
4. Sensors toggle off/on twice gives the same marker count as once; loading another model then toggling gives zero stale markers.
5. No other behaviour of the page changes (diff limited to the sensor section plus call sites).

## p1-harness (coder)
Allowed: `tests/**`, `pyproject.toml`.
Headless pytest suite (venv `/home/vyshnav/.venvs/urdf-viewer`):
- `model/pfc_exp3b.urdf` parses; single root `base`; joint counts (8 continuous, 7 revolute);
  every mesh path resolves to a file under `model/`; every collision is one GLB per link;
- every file in the repo (excluding `.git`) is < 100 MB; `model/` total < 60 MB;
- every GLB loads with trimesh and has > 0 triangles; `model/meshes/base.glb` < 400k triangles;
- `cad_pose.json` joints exist in the URDF and are within their limits; every `sensors.json`
  parent is a URDF link;
- `tools/convert_urdf.py` converts a tiny synthetic URDF (two links, OBJ+MTL visual,
  two collision OBJs) into GLB + rewritten URDF with one merged collision per link.
Plus `tests/page_gputest.py` (not collected by default): Playwright with system Chrome
(`channel="chrome"`) serves the repo, loads `index.html`, waits for the model, asserts no console
errors, Collision toggle shows meshes, CAD pose sets arm_a1..a6, Sensors toggle twice leaves the
marker count unchanged. `pyproject.toml` holds pytest (`testpaths = ["tests"]`) and ruff config.
Acceptance: suite and `ruff check tools tests` green; test count reported.

## p1-docs (coder)
Allowed: `README.md`, `.gitignore`, `.nojekyll`.
README: what it is, live-URL placeholder, run locally (`python3 -m http.server 8000`),
`?collision=0`, regenerate `model/` with `tools/convert_urdf.py` (deps, flags `--base-tris`,
`--max-tris`), keep raw OBJ out of the repo, 100 MB rule, Pages setup (deploy from `main` /
root), the agent workflow (`/urdf_viewer_profile`). `.gitignore`: raw `*.obj`/`*.mtl` meshes,
`__pycache__/`, `.pytest_cache/`, `.ruff_cache/`, `handoffs/`. `.nojekyll` (empty).
Acceptance: every command in the README is accurate against the repo; no raw OBJ is tracked.

## Phase gate
Suite + lint green on the integrated tree; validator VERIFIED on p1-sensors; browser smoke
(`tests/page_gputest.py`) green under the GPU lock, or reported as not run with the reason.
