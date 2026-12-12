# Phase 2b: OBJ colours and textures (regression fix + texture support)

Regression (user, 2026-12-11: "this loses the textures"): lib/objstream.js ignores per-vertex
colours (`v x y z r g b`). 8 of 1231 OBJs in pfc_t105_cad_arm use them (eef3_ep1/zone_1..5 suction
cups 0.3391 0.5852 0.4809, eef_body, eef_shelf, no_six_dof/ft_root); since d32e00b they render grey.
The old OBJLoader path showed them. Also: arbitrary uploads may use image textures (`vt` + MTL
`map_Kd`), which neither the old nor the new path resolved from dropped files.

## p2b-colours (coder)
Allowed: `lib/**`, `index.html`, `tests/objstream/**`, `tests/test_objstream_node.py`,
`tests/fixtures/textured/**`, `tests/drop_gputest.py`.
1. Parser: `v x y z r g b` (and `v x y z r g b a`: ignore a) → per-vertex colour output (Float32,
   0..1, or 0..255 values detected and scaled when any component > 1). `vt u v [w]` → UVs.
   Dedupe key becomes (v, vt, vn) for whatever attributes the file has. Keep the byte-level, no
   per-line-string design and the performance bound (184 MB base.obj: < 700 ms, peak RSS < 450 MB).
2. Page: vertex colours shown (material.vertexColors, base colour white) when present — whether or
   not the group also has an MTL Kd (if both: vertex colours win, like OBJLoader). MTL `map_Kd`
   (also `map_Ka`/`map_d` ignored unless trivial): resolve the image path relative to the MTL from
   the dropped files (findFile) or relative to the MTL URL for hosted OBJ; load via
   createImageBitmap/TextureLoader with sRGB colour space, flipY per OBJ convention; texture applied
   only when the group has UVs. Missing image → warning, keep Kd colour. Free object URLs/bitmaps
   on model switch.
3. Tests: node parser tests for colours (0..1 and 0..255), vt, (v,vt,vn) dedupe, chunk invariance
   with colours/UVs; `tests/fixtures/textured/`: a tiny URDF (one link) + OBJ with vt + MTL map_Kd
   + a small PNG (generate it with a script, < 10 KB, a checker pattern) + a second link whose OBJ
   has vertex colours. Extend `tests/drop_gputest.py` with assertions (not run by the coder): when
   the opened folder is the fixture, the textured mesh's material has a loaded `map` and the
   vertex-coloured mesh has `vertexColors` true and a `color` attribute; when it is a folder
   given on the command line, report the number of meshes with vertex colours and textures.
Acceptance:
1. Parser output equals a reference parse including colours and UVs, all chunk sizes.
2. Real base.obj within the performance bound; the 8 vertex-coloured t105 files produce colour
   attributes with the file's values.
3. Browser tier (orchestrator): drop_gputest on the fixture and on raw pfc_t105_cad_arm pass, and a
   screenshot shows the green suction cups.
4. Suite + ruff green; hosted GLB path, sensors, queue unchanged.
