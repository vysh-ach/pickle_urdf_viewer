// Headless check (no browser, no GPU): lib/creased-normals.js gives the same per-corner positions and normals as three
// r160's toCreasedNormals (tests/normals/reference.mjs) on synthetic meshes and on every primitive of a real GLB.
// usage: node equivalence_test.mjs [model/meshes/base.glb ...]
// For every triangle corner k: position bit-identical, normal within MAX_RAD of three's (both zero for degenerate faces).
import { THREE, toCreasedNormals } from "./reference.mjs";
import { creasedNormals } from "../../lib/creased-normals.js";
import { readGlb } from "./glb.mjs";

const MAX_RAD = 1e-3;
let fails = 0, passes = 0;
const ok = (c, m) => { if (c) { passes++; console.log("PASS " + m); } else { fails++; console.log("FAIL " + m); } };

function compare(name, position, index, angle) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(position, 3));
  if (index) g.setIndex(new THREE.BufferAttribute(index, 1));
  const warn = console.warn; console.warn = () => {};   // toNonIndexed() warns for non-indexed input, by design
  let t = performance.now();
  const ref = toCreasedNormals(g, angle);
  const tRef = performance.now() - t;
  console.warn = warn;
  t = performance.now();
  const r = creasedNormals(position, index, angle);
  const tOurs = performance.now() - t;
  const rp = ref.attributes.position.array, rn = ref.attributes.normal.array, nc = ref.attributes.position.count;
  let badPos = 0, badNrm = 0, worst = 0, zeros = 0;
  const shape = r.index.length === nc && r.position.length === r.normal.length && r.source.length * 3 === r.position.length;
  for (let k = 0; shape && k < nc; k++) {
    const o = r.index[k];
    if (r.position[3 * o] !== rp[3 * k] || r.position[3 * o + 1] !== rp[3 * k + 1] || r.position[3 * o + 2] !== rp[3 * k + 2]) badPos++;
    const ax = rn[3 * k], ay = rn[3 * k + 1], az = rn[3 * k + 2], bx = r.normal[3 * o], by = r.normal[3 * o + 1], bz = r.normal[3 * o + 2];
    const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz);
    if (la === 0 || lb === 0) { if (la !== lb) badNrm++; else zeros++; continue; }
    const cross = Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx), dot = ax * bx + ay * by + az * bz;
    const rad = Math.atan2(cross, dot) + Math.abs(la - 1) + Math.abs(lb - 1);   // angle, plus any departure from unit length
    if (rad > worst) worst = rad;
    if (rad >= MAX_RAD) badNrm++;
  }
  const srcOk = shape && r.source.every((v, o) => position[3 * v] === r.position[3 * o] && position[3 * v + 1] === r.position[3 * o + 1] && position[3 * v + 2] === r.position[3 * o + 2]);
  console.log(`INFO ${name}: triangles=${nc / 3} corners=${nc} outVertices=${r.source.length} zeroCorners=${zeros} worstRad=${worst.toExponential(2)} ` +
    `three=${tRef.toFixed(0)}ms ours=${tOurs.toFixed(0)}ms`);
  ok(shape, `${name}: output shapes (index per corner, normal per vertex, source per vertex)`);
  ok(badPos === 0 && srcOk, `${name}: corner positions identical to three's and to the source vertex (${badPos} differ)`);
  ok(badNrm === 0, `${name}: corner normals within ${MAX_RAD} rad of three's (${badNrm} differ, worst ${worst.toExponential(2)})`);
  return r;
}
const geo = g => { const p = new Float32Array(g.attributes.position.array); return [p, g.index ? new Uint32Array(g.index.array) : null]; };
const welded = g => geo(mergeWeld(g));
function mergeWeld(g) {   // weld equal positions so hard edges share vertices (BoxGeometry/CylinderGeometry duplicate them)
  const p = g.attributes.position.array, map = new Map(), pos = [], idx = [];
  const ix = g.index ? g.index.array : null, n = ix ? ix.length : p.length / 3;
  for (let i = 0; i < n; i++) {
    const v = ix ? ix[i] : i, key = `${p[3 * v]},${p[3 * v + 1]},${p[3 * v + 2]}`;
    if (!map.has(key)) { map.set(key, pos.length / 3); pos.push(p[3 * v], p[3 * v + 1], p[3 * v + 2]); }
    idx.push(map.get(key));
  }
  const h = new THREE.BufferGeometry();
  h.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3)); h.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  return h;
}
let seed = 12345;
const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 2 ** 32; };
const A = Math.PI / 6;

// cube: 8 shared corners, every edge 90 degrees -> fully split, normals = face normals
{
  const [p, i] = welded(new THREE.BoxGeometry(1, 1, 1));
  const r = compare("cube (welded)", p, i, A);
  ok(r.source.length === 24, `cube splits into 24 vertices (${r.source.length})`);
}
compare("cube (BoxGeometry, unwelded)", ...geo(new THREE.BoxGeometry(2, 3, 4, 2, 2, 2)), A);
// cylinders: 12 segments (30 deg apart: exactly at the crease -> hard), 64 segments (soft sides), caps always hard
for (const seg of [6, 12, 13, 64]) compare(`cylinder ${seg} segments (welded)`, ...welded(new THREE.CylinderGeometry(0.5, 0.5, 1, seg, 3)), A);
compare("cylinder 64 segments, crease 60 deg", ...welded(new THREE.CylinderGeometry(0.5, 0.3, 1, 64, 2)), Math.PI / 3);
// irregular: jittered sphere with duplicate and degenerate triangles, indexed and non-indexed
{
  const [p, i] = welded(new THREE.SphereGeometry(0.3, 40, 30));
  for (let k = 0; k < p.length; k++) p[k] += (rnd() - 0.5) * 0.02;
  const extra = [0, 0, 1, 5, 5, 5, i[3], i[4], i[5], i[0], i[1], i[2]];   // two degenerate, one duplicate, one repeat
  const idx = new Uint32Array(i.length + extra.length); idx.set(i); idx.set(extra, i.length);
  compare("irregular jittered sphere + degenerate/duplicate faces", p, idx, A);
  const flat = new Float32Array(idx.length * 3); idx.forEach((v, k) => flat.set(p.subarray(3 * v, 3 * v + 3), 3 * k));
  compare("irregular, non-indexed", flat, null, A);
  compare("irregular, crease 100 deg (zero-normal corners take part)", p, idx, 100 * Math.PI / 180);
  compare("irregular, crease 0", p, idx, 0);
}
// dense cells: many distinct normals inside one 1 cm cell drive the bucketed path (U > 48, > 400 and > 2000)
for (const [r, d] of [[0.004, 2], [0.004, 4], [0.004, 12], [0.0045, 30]]) {
  const [p, i] = geo(new THREE.IcosahedronGeometry(r, d));
  const g = mergeWeld(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(p, 3)));
  const [pp, ii] = geo(g);
  for (let k = 0; k < pp.length; k++) pp[k] += 0.023 + (rnd() - 0.5) * 1e-4;   // off the cell boundaries, jittered
  compare(`dense tiny sphere r=${r} detail=${d}`, pp, ii, A);
}
// random triangle soup inside a few cells: arbitrary normals, many near the crease boundary
{
  const n = 6000, p = new Float32Array(n * 9);
  for (let k = 0; k < p.length; k++) p[k] = 0.001 + rnd() * 0.018;
  compare("random soup in 8 cells (non-indexed)", p, null, A);
}
// a zero-triangle and a one-triangle mesh
{
  const r0 = creasedNormals(new Float32Array(0), new Uint32Array(0), A);
  ok(r0.index.length === 0 && r0.normal.length === 0 && r0.source.length === 0, "empty mesh gives empty arrays");
  compare("single triangle", new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]), A);
}

for (const path of process.argv.slice(2)) {
  for (const prim of readGlb(path)) compare(`${path.split("/").slice(-2).join("/")} ${prim.name}`, prim.position, prim.index, A);
}
console.log(`normals equivalence: ${passes} passed, ${fails} failed`);
console.log(fails ? "RESULT FAIL" : "RESULT PASS");
process.exit(fails ? 1 : 0);
