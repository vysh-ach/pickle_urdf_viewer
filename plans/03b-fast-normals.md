# Phase 3b: fast creased normals (default t105 load 41 s → target < 10 s)

Finding (orchestrator, 2026-12-12): converted GLBs carry POSITION only; index.html shade() calls three's
toCreasedNormals(geometry, π/6) on the main thread for every mesh without normals. On the t105 default
(base: 2,171,491 tris, 1,178,364 verts) page load is 39.8 s (36.9 s with ?collision=0) on localhost,
vs 7 s for the same model dropped as raw OBJ (which has vn). Baking normals would grow base.glb from 40 MB
to 68 MB (int8) / 89 MB (float); rejected in favour of a fast client-side implementation.

## p3-normals (coder)
Allowed: `lib/**`, `index.html`, `tests/normals/**`, `tests/test_normals_node.py`.
1. `lib/creased-normals.js`: ES module, no DOM/Node APIs. Input: positions (Float32Array), index
   (Uint32Array|null), crease angle (rad). Output: new positions/index/normal arrays where each vertex is
   split only where incident face normals differ by more than the angle (same semantics as three r160
   toCreasedNormals: area-weighted? — match three's weighting; verify). Typed arrays only, O(F) with
   per-vertex face lists (CSR), no string keys, no toNonIndexed expansion of the whole mesh.
2. Run it off the main thread: add a `normals` job type to lib/obj-worker.js (or a sibling worker) with
   transferables; shade() becomes async-capable or the GLB/STL load path awaits normals before done();
   main-thread fallback if workers are unavailable. Respect the shared mesh queue (≤ 8 concurrent jobs).
3. Tests (node): compare against three r160 toCreasedNormals (vendored, sha-pinned copy at
   handoffs/p3-browser/vendor/BufferGeometryUtils.js; copy into tests/normals/vendor/) on several meshes
   (cube, cylinder with hard + soft edges, random-ish mesh, the real model/meshes/base.glb positions
   extracted with a small loader in the test): rendered-equivalent normals — for every triangle corner,
   normal angle diff < 1e-3 rad vs three's result, and same per-corner positions. Bench on base.glb
   positions: report ms (target < 1500 ms in node).
Acceptance:
1. Equivalence test passes on all meshes.
2. node bench on base.glb < 1500 ms.
3. Browser tier (orchestrator): page_gputest default load < 10 s on localhost, all checks PASS;
   drop_gputest fixture + raw t105 still PASS.
4. Suite + ruff green; pinned sections only changed where shade() is wired (update the pinned test's
   expectation only for that, and say so).
