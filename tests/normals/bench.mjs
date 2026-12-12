// Node bench of lib/creased-normals.js on every primitive of a GLB (default model/meshes/base.glb), crease 30 degrees.
// usage: node bench.mjs [file.glb] [runs]
// Prints one line per run with the total ms over all primitives, then "BENCH best_ms=<n> median_ms=<n>".
import { fileURLToPath } from "node:url";
import { creasedNormals } from "../../lib/creased-normals.js";
import { readGlb } from "./glb.mjs";

const path = process.argv[2] || fileURLToPath(new URL("../../model/meshes/base.glb", import.meta.url));
const runs = +(process.argv[3] || 5);
const prims = readGlb(path);
const tris = prims.reduce((s, p) => s + (p.index ? p.index.length : p.position.length / 3) / 3, 0);
console.log(`${path}: ${prims.length} primitives, ${tris} triangles`);
const times = [];
for (let r = 0; r < runs; r++) {
  const t = performance.now();
  let verts = 0;
  for (const p of prims) verts += creasedNormals(p.position, p.index, Math.PI / 6).source.length;
  times.push(performance.now() - t);
  console.log(`run ${r + 1}: ${times[r].toFixed(0)} ms, ${verts} output vertices`);
}
const sorted = [...times].sort((a, b) => a - b);
console.log(`BENCH best_ms=${sorted[0].toFixed(0)} median_ms=${sorted[sorted.length >> 1].toFixed(0)}`);
