# plan-for-host.md: pickle-urdf-viewer handoff

Paste this into a Claude Code session opened in `~/home/vyshnav/pickle-urdf-viewer`.
The file `pickle-urdf-viewer-wip.zip` (sent alongside this) holds everything described below. Unzip it into the repo root first.

## Goal
Host the pfc_exp3b URDF viewer as a static page (GitHub Pages) so anyone can open it by link, with collision meshes working.

## Why the original upload would not load (diagnosis)
- `pfc_exp3b.urdf` itself is valid: 93 links, 92 joints, single root `base`, all 1,376 mesh paths resolve, no NaN.
- The problem is mesh size. `meshes/base.obj` is **205 MB** (3.5M vertices, 2.29M triangles, 120 materials). The whole `meshes/` folder is ~280 MB.
- A browser has to read that OBJ as text and parse it into JS arrays, which needs several times the file size in RAM, so the tab hangs or runs out of memory.
- The URDF also has 1,280 collision meshes (1,000 on `base` alone), but they total only ~4 MB, so they are not the memory problem.
- Raising browser memory is not possible from a page. Firefox is not meaningfully better.
- GitHub rejects single files over 100 MB, and GitHub Pages does not serve Git LFS content, so the raw 205 MB OBJ cannot be hosted there. Compact formats fix both problems.

## What is done (in the zip)
1. `tools/convert_urdf.py`: converts a URDF + OBJ meshes into GLB.
   - Every `<visual>` OBJ becomes a GLB with one primitive per material colour.
   - Meshes are decimated per material group with `fast_simplification`. `base` gets a 300k-triangle budget (`--base-tris`), everything else 60k (`--max-tris`).
   - All `<collision>` meshes of a link are merged, origins baked in, into ONE `meshes/collision/<link>.glb`. The URDF is rewritten to one collision per link with an identity origin.
   - Copies `cad_pose.json`, `sensors.json`, `urdf_report.json`, `mate_connector_frames.json` next to the new URDF.
   - Usage: `python3 tools/convert_urdf.py /path/to/pfc_exp3b.urdf --out model` (needs `pip install numpy scipy trimesh fast_simplification`).
2. `model/`: the converted output, **~40 MB total**. `base.glb` is 6.4 MB (338k triangles, down from 2.29M). 58 GLB files: 35 visual, 23 collision. The largest collision mesh set is `eef_shelf` at 214k triangles. All files are far below GitHub's 100 MB limit.
3. `index.html`: static three.js viewer (three 0.160 + urdf-loader 0.12.3 from jsDelivr, no build step).
   - Loads `model/pfc_exp3b.urdf` on start, with `parseCollision` on. `?collision=0` in the page address skips collision meshes.
   - Joint sliders, demo motion, CAD pose button (reads `q_cad_deg` in degrees from `model/cad_pose.json`), link visibility list.
   - Toggles: Visual, Collision (orange, translucent), Joint axes, TF frames, Geom frames, Sensors, Wireframe, Grid, Fit.
   - Drag-and-drop or file-picker for other URDF folders or zips (GLB/OBJ/STL/DAE).

## What is NOT done / not verified
- **`index.html` has never been opened in a browser.** Test it first (see below).
- **Sensor markers code is messy and probably buggy** (`showSensors` / `clearSensors` / `clearSensorsFull`). `loadURDF` calls `clearSensors`, which does not remove the marker holders from their links, so markers can leak when switching models. Rewrite it cleanly: create markers under a group, remember the holders, and remove them all in one `clearSensors()`.
- Sensors expect `sensors.json` entries with `name`, `parent`, `joint_xyz`, `joint_rpy` (rpy applied as Euler order ZYX).
- No README, no `.gitignore`, no GitHub Pages workflow yet.
- Collision GLBs are uncompressed (18.5 MB for 23 files). Optional: Draco/meshopt compression, or lower collision detail.
- Triangle budgets are guesses. Check the look of `base` at 338k triangles and adjust `--base-tris` if needed.

## Suggested next steps for Claude Code
1. `cd` into the repo, unzip the WIP zip, and run `python3 -m http.server 8000`. Open `http://localhost:8000` in Chrome and Firefox. Check the console for errors, the load time, and that the Collision button shows orange hulls.
2. Fix the sensors code as noted above. Verify the CAD pose button sets `arm_a1..a6_joint` and the model looks assembled.
3. Add a README (how to regenerate `model/` with the script, how to run locally), plus `.gitignore` for raw OBJ meshes.
4. Commit and push, then enable Pages (Settings, Pages, deploy from `main` / root). Each file must stay under 100 MB (largest is ~6.4 MB).
5. Keep the raw OBJ meshes out of the repo. Keep the original `pfc_exp3b.urdf` + OBJ meshes elsewhere (CAD export is the source of truth) and re-run the converter when the CAD changes.

## Facts worth keeping
- Coordinate convention: z-up (camera.up = +Z), URDF rpy is R = Rz(yaw) Ry(pitch) Rx(roll).
- Movable joints: 8 continuous (wheel steer/drive), 7 revolute (arm a1..a6 plus `eef_shelf`). 77 fixed joints.
- Masses come from Onshape metadata where available. Wheel drive units use density-1000 estimates (see `urdf_report.json`).
- The earlier Claude artifact viewer (EP2 URDF Viewer, and ver2 with collision loading off) uses a different format (quantized JSON meshes) and is unrelated to this repo's loader path.
