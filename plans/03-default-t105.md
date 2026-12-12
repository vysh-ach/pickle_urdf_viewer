# Phase 3: pfc_t105_cad_arm becomes the hosted default; pfc_exp3b removed (ruling 7)

Source (read-only): /home/vyshnav/Documents/EP2_pfc/pfc_t105_cad_arm/pfc_t105_cad_arm/
(pfc_t105_cad_arm.urdf, meshes/ OBJ+MTL, cad_pose.json, sensors.json, urdf_report.json,
mate_connector_frames.json). Same kinematics shape as exp3b: root `base`, 8 continuous, 7 revolute,
77 fixed joints, arm_a1..a6 in cad_pose.json.

## p3-t105 (coder)
Allowed: `model/**`, `index.html`, `README.md`, `CLAUDE.md`, `tests/**` (except tests/sensors/**,
tests/objstream/**, tests/objstream_validate/**, tests/fixtures/**), `tools/convert_urdf.py` (only if a
no-decimation flag is needed; prefer budgets large enough to keep every triangle).
1. Delete every pfc_exp3b file under `model/` (URDF, meshes, json). Generate the t105 model into `model/`
   with tools/convert_urdf.py at FULL detail: no visual decimation (every visual keeps its triangle count;
   base keeps 2,171,491). Collision merge per link as today. Every file < 100 MB; record per-file sizes and
   the model total (expected ~75 MB).
2. index.html: default model = model/pfc_t105_cad_arm.urdf; every pfc_exp3b string/label/meta text
   updated (title, description, srcnote, robot label, "Load default" text). Behaviour otherwise unchanged
   (pinned sections: change only strings if the validator's pinned-section test requires — if a pinned
   section must change, update that test's expectation in tests/test_objstream_validate.py only for those
   literal strings and say so).
3. Tests: tests/test_model.py / modelcheck.py retargeted to t105 (counts from the source URDF; replace the
   base.glb < 400k-triangle check with "base.glb triangle count == source base.obj face count
   (2,171,491)", model/ total < 100 MB, every file < 100 MB). page_gputest.py: model name/strings.
4. README.md, CLAUDE.md: describe t105 as the hosted model, full detail, sizes.
Acceptance:
1. No "exp3b" anywhere in tracked files except plans/ and the ledger; no exp3b file in model/.
2. Converted t105 model: all mesh paths resolve; visual triangle totals equal the source OBJ face counts.
3. Suite + ruff green.
4. Browser tier (orchestrator): page_gputest on the new default (load, collision toggle, CAD pose,
   sensors on/off/on) PASS, load time recorded, screenshot.
