// Headless check (no browser, no GPU) of the normals wiring: the "normals" job of the REAL lib/obj-worker.js in node
// worker_threads (real transfers), driven by the page's own workerJob / creasedGeometry / addNormals code cut out of
// index.html and run with three r160 (tests/sensors/vendor).
// usage: node worker_test.mjs <index.html>
import { readFileSync } from "node:fs";
import { Worker as NodeWorker } from "node:worker_threads";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import * as THREE from "../sensors/vendor/three.module.js";
import { creasedNormals } from "../../lib/creased-normals.js";

const htmlPath = resolve(process.argv[2]);
const html = readFileSync(htmlPath, "utf8"), root = resolve(htmlPath, "..");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS " + m); } else { fail++; console.log("FAIL " + m); } };
const between = (a, b) => { const s = html.indexOf(a), e = html.indexOf(b, s); if (s < 0 || e < 0) throw new Error("cannot locate " + a); return html.slice(s, e); };

const wrapper = `
import { parentPort, workerData } from "node:worker_threads";
globalThis.self = globalThis;
globalThis.postMessage = (m, t) => parentPort.postMessage(m, t || []);
parentPort.on("message", d => globalThis.onmessage({ data: d }));
await import(workerData.script);`;
let spawned = 0, jobs = 0;
class FakeWorker {   // browser-Worker surface used by index.html
  constructor(url, opts) {
    spawned++;
    if (opts?.type !== "module") throw new Error("must be a module worker");
    this.w = new NodeWorker(wrapper, { eval: true, workerData: { script: url } });
    this.w.on("message", data => this.onmessage?.({ data }));
    this.w.on("error", e => this.onerror?.({ message: e.message, preventDefault() {} }));
  }
  postMessage(m, t) { if (m.type === "normals") jobs++; this.w.postMessage(m, t || []); }
  terminate() { this.w.terminate(); }
}
const libUrl = p => pathToFileURL(join(root, p)).href;
const src = [
  "const MESH_SLOTS = 8;", between("function createLimiter(", "const meshQueue"), "const meshQueue = createLimiter(MESH_SLOTS);",
  between("const objIdle", "function meshStatus("), between("function workerJob(", "function parseMtl("),
  between("// ---------------------------------------------------------------- creased normals", "// ---------------------------------------------------------------- MTL textures"),
].join("\n");
const mk = (scriptUrl, W = FakeWorker) => new Function("THREE", "Worker", "absUrl", src +
  "\nreturn { addNormals, meshQueue, idle: objIdle, get ok() { return objWorkerOk; } };")(
  THREE, W, p => p === "lib/obj-worker.js" ? scriptUrl : libUrl(p));
const goodScript = libUrl("lib/obj-worker.js");

// test meshes
const sphere = () => {   // welded sphere with uv, two groups
  const s = new THREE.SphereGeometry(0.4, 24, 16), p = s.attributes.position.array, uv = s.attributes.uv.array, map = new Map(), pos = [], uvs = [], idx = [];
  for (const v of s.index.array) {
    const k = `${p[3 * v]},${p[3 * v + 1]},${p[3 * v + 2]}`;
    if (!map.has(k)) { map.set(k, pos.length / 3); pos.push(p[3 * v], p[3 * v + 1], p[3 * v + 2]); uvs.push(uv[2 * v], uv[2 * v + 1]); }
    idx.push(map.get(k));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
  g.addGroup(0, 300, 0); g.addGroup(300, idx.length - 300, 1);
  return g;
};
const A = Math.PI / 6;
const sameAs = (g, ref, label) => {
  const n = g.attributes.normal, i = g.index.array;
  let bad = 0;
  for (let k = 0; k < ref.index.length; k++) {
    const o = i[k], r = ref.index[k];
    for (let c = 0; c < 3; c++) if (n.array[3 * o + c] !== ref.normal[3 * r + c] || g.attributes.position.array[3 * o + c] !== ref.position[3 * r + c]) bad++;
  }
  ok(bad === 0 && i.length === ref.index.length, `${label}: normals and positions equal creasedNormals() run directly (${bad} differ)`);
};

{ // worker path: normals, carried attributes, groups, shared geometry computed once, own buffers intact
  const P = mk(goodScript);
  const g = sphere(), pos0 = g.attributes.position.array.slice(), uv = g.attributes.uv.array;
  const a = new THREE.Mesh(g), b = new THREE.Mesh(g), withN = new THREE.Mesh(new THREE.BoxGeometry());
  const keep = withN.geometry, group = new THREE.Group(); group.add(a, b, withN);
  jobs = 0;
  await P.addNormals(group);
  const ng = a.geometry;
  ok(ng !== g && b.geometry === ng && jobs === 1, `a geometry shared by two meshes gets one job and one new geometry (jobs ${jobs})`);
  ok(withN.geometry === keep, "a mesh that already has normals keeps its geometry");
  ok(g.attributes.position.array.every((x, k) => x === pos0[k]) && g.attributes.position.array.buffer.byteLength > 0, "the input geometry's arrays are not detached or changed");
  sameAs(ng, creasedNormals(new Float32Array(pos0), new Uint32Array(g.index.array), A), "worker job");
  const src = creasedNormals(new Float32Array(pos0), new Uint32Array(g.index.array), A).source;
  ok(ng.attributes.uv && ng.attributes.uv.array.every((x, k) => x === uv[2 * src[k >> 1] + (k & 1)]), "uv carried over through source");
  ok(JSON.stringify(ng.groups) === JSON.stringify(g.groups), "groups kept");
  ok(ng.index.array instanceof Uint32Array && ng.attributes.normal.array instanceof Float32Array, "typed arrays arrived");
  ok(P.idle.length === spawned, "workers back in the idle pool");
  // many meshes: concurrency stays within the shared queue
  spawned = 0;
  const many = new THREE.Group();
  for (let k = 0; k < 24; k++) many.add(new THREE.Mesh(sphere()));
  await P.addNormals(many);
  let all = true; many.traverse(m => { if (m.isMesh && !m.geometry.attributes.normal) all = false; });
  ok(all && spawned <= 8, `24 geometries all get normals with at most 8 workers (spawned ${spawned} more)`);
  for (const w of P.idle) w.terminate();
}
{ // interleaved, non-indexed position with a colour attribute in the same buffer
  const P = mk(goodScript);
  const n = 30, data = new Float32Array(n * 6);
  for (let k = 0; k < data.length; k++) data[k] = Math.sin(k * 12.9898) * 0.5;
  const ib = new THREE.InterleavedBuffer(data, 6), g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.InterleavedBufferAttribute(ib, 3, 0));
  g.setAttribute("color", new THREE.InterleavedBufferAttribute(ib, 3, 3));
  const m = new THREE.Mesh(g);
  await P.addNormals(m);
  const pos = new Float32Array(n * 3); for (let k = 0; k < n; k++) pos.set(data.subarray(6 * k, 6 * k + 3), 3 * k);
  sameAs(m.geometry, creasedNormals(pos, null, A), "interleaved non-indexed");
  const c = m.geometry.attributes.color, src = creasedNormals(pos, null, A).source;
  ok(c && c.array.every((x, k) => x === data[6 * src[(k / 3) | 0] + 3 + k % 3]), "interleaved colour carried over");
  for (const w of P.idle) w.terminate();
}
{ // worker script missing: falls back to the main thread with the same result
  const P = mk(pathToFileURL(join(root, "lib", "no-such-worker.js")).href);
  const g = sphere(), m = new THREE.Mesh(g);
  await P.addNormals(m);
  ok(P.ok === false && m.geometry.attributes.normal, "missing worker script -> main-thread creased normals, objWorkerOk false");
  sameAs(m.geometry, creasedNormals(new Float32Array(g.attributes.position.array), new Uint32Array(g.index.array), A), "main-thread fallback");
}
{ // no module workers at all
  const P = mk(goodScript, class { constructor() { throw new Error("SecurityError"); } });
  const m = new THREE.Mesh(sphere());
  await P.addNormals(m);
  ok(P.ok === false && m.geometry.attributes.normal, "Worker constructor throws -> main thread");
}
{ // the job fails in the worker twice (queue retries once): smooth vertex normals, addNormals still resolves
  class Failing { constructor() { this.ready = false; setTimeout(() => this.onmessage?.({ data: { type: "ready" } })); }
    postMessage(m) { setTimeout(() => this.onmessage?.({ data: { id: m.id, type: "error", message: "out of memory" } }), 5); } terminate() {} }
  const P = mk(goodScript, Failing), g = sphere(), m = new THREE.Mesh(g);
  const warn = console.warn; let warned = 0; console.warn = () => { warned++; };
  const r = await Promise.race([P.addNormals(m).then(() => "ok", () => "rejected"), new Promise(res => setTimeout(() => res("HUNG"), 3000))]);
  console.warn = warn;
  ok(r === "ok" && m.geometry === g && !!g.attributes.normal && warned === 1, `worker errors -> computeVertexNormals fallback, resolves (${r}, warned ${warned})`);
}
// the page: three's toCreasedNormals is gone, loadURDF waits for the normal jobs before showing the robot
{
  const mod = html.slice(html.indexOf('<script type="module">'));
  ok(!/toCreasedNormals\(|BufferGeometryUtils\.js/.test(mod), "three's toCreasedNormals is no longer imported or called");
  const lu = between("async function loadURDF(", "// ---------------------------------------------------------------- panels");
  ok(lu.indexOf("normalJobs.push(addNormals(obj))") > 0 && lu.indexOf("await Promise.all(normalJobs)") > lu.indexOf("await allLoaded") &&
    lu.indexOf("await Promise.all(normalJobs)") < lu.indexOf("scene.add(robot)"), "loadURDF starts normals per mesh and awaits them before scene.add(robot)");
}
console.log(`normals worker: ${pass} passed, ${fail} failed`);
console.log(fail ? "RESULT FAIL" : "RESULT PASS");
process.exit(fail ? 1 : 0);
