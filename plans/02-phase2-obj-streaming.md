# Phase 2: load any URDF's OBJ meshes in the browser (streaming parser)

Why: arbitrary uploads reference OBJ (often > 100 MB). three's OBJLoader reads the whole file as
one string and splits it into line/token strings (prototype: 815 MB peak for a 184 MB OBJ, before
OBJLoader's own de-indexing). A byte-level streaming parser measured 415 ms and 188 MB peak RSS on
/home/vyshnav/Documents/EP2_pfc/pfc_t105_cad_arm/pfc_t105_cad_arm/meshes/base.obj
(1,176,269 v, 2,171,491 tris, 8 materials; counts equal grep/awk on the file). Prototype:
handoffs/phase2-spike/objstream.mjs (orchestrator spike, not product code).

## p2-objstream (coder)
Allowed: `lib/**`, `index.html`, `tests/objstream/**`, `tests/test_objstream_node.py`.
1. `lib/objstream.js`: ES module, no Node/DOM APIs, usable from a Worker and from Node tests.
   `ObjStreamParser` with `push(Uint8Array)` / `end()`; byte-level parsing (no per-line strings);
   `v`, `vn`, `vt` (ignored), `f` with v, v/vt, v//vn, v/vt/vn, negative indices, polygons
   fan-triangulated, `usemtl` groups, `mtllib` name reported, CRLF, comments, blank lines, lines
   split across chunks. Output: indexed geometry; when the file has `vn`, vertices are deduplicated
   by (v, vn) pair and normals are output; otherwise no normals (caller computes them).
   Typed arrays grow geometrically; output trimmed.
2. `lib/obj-worker.js`: module Worker. Input: a `File`/`Blob` or a URL. Streams it
   (`blob.stream()` / `fetch().body`) through the parser, posts progress (bytes done/total) and
   the result with typed arrays as transferables.
3. `index.html`: OBJ meshes (dropped files AND OBJ paths in a hosted URDF) go through the worker;
   MTL `Kd` colours map onto the per-material groups (geometry groups + material array); normals from
   the file or `computeVertexNormals`; existing `shade()` styling kept. Remove the 120 MB refusal
   (warn in status above 500 MB instead). At most 8 mesh files are read/parsed at once (queue),
   with one retry per file; the status shows per-file progress for files > 20 MB. GLB/STL/DAE paths
   unchanged. `meshFromUrl` dispatches by extension (glb/gltf as today, obj via worker).
4. Tests (headless, node): parser unit tests on small fixtures covering every syntax above,
   chunk-boundary invariance (same output for chunk sizes 1, 7, 4096 bytes and whole file),
   malformed input (bad index → error or skipped face, reported), plus a pytest wrapper.
   Optional bench `tests/objstream/bench_real.mjs` reading a path from `OBJ_BENCH` (not collected).

Acceptance:
1. Parser output equals an independent reference parse on the fixtures, for all chunk sizes.
2. On the real base.obj (bench, run by the orchestrator): same v/tri counts as above, < 600 ms
   parse, peak RSS < 400 MB.
3. index.html: no 120 MB refusal; concurrency ≤ 8 enforced by a shared queue; drop of a folder
   with > 1000 OBJ files queues instead of firing all reads at once (checked by inspection + a
   node test of the queue if it is a separable function).
4. Hosted model path (GLB) and sensors/CAD-pose behaviour unchanged; `pytest tests` and ruff green.
5. Browser verification (real page, dropped raw pfc_t105_cad_arm folder) is a separate evidence
   tier and needs the user's approval to run headless Chrome.
