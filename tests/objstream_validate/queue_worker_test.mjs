// Validator-written: (c) shared mesh queue behaviour and (d) the worker protocol, using the REAL lib/obj-worker.js
// inside node worker_threads (real threads, real transferables) driven by the page's own parseObj() code.
// usage: node queue_worker_test.mjs <index.html>
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { Worker as NodeWorker } from "node:worker_threads";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const htmlPath = resolve(process.argv[2]);
const html = readFileSync(htmlPath, "utf8");
const root = resolve(htmlPath, "..");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL " + m); } };
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

// ---------------- (c) queue
const qs = html.indexOf("function createLimiter("), qe = html.indexOf("const meshQueue", qs);
const createLimiter = new Function(html.slice(qs, qe) + "\nreturn createLimiter;")();
const MESH_SLOTS = +/const MESH_SLOTS = (\d+)/.exec(html)[1];
ok(MESH_SLOTS === 8, "MESH_SLOTS is 8");
ok(/const meshQueue = createLimiter\(MESH_SLOTS\)/.test(html), "page queue built with MESH_SLOTS");
{ // 2000 tasks, random durations, some failing once, some twice
  const q = createLimiter(MESH_SLOTS);
  let running = 0, peak = 0; const calls = new Map(); const done = [];
  const total = 2000; let sched = 0;
  const jobs = Array.from({ length: total }, (_, i) => q.run(async attempt => {
    running++; peak = Math.max(peak, running); sched++;
    calls.set(i, (calls.get(i) || 0) + 1);
    if (i % 3 === 0) await tick(i % 5); else await Promise.resolve();
    running--;
    if (i % 10 === 0 && attempt === 0) throw new Error("once " + i);           // recovers on retry
    if (i % 17 === 0 && i % 10 !== 0) throw new Error("always " + i);          // fails twice
    done.push(i); return i;
  }).then(v => ({ v }), e => ({ e: e.message })));
  const res = await Promise.all(jobs);
  ok(peak <= 8, `concurrency never exceeds 8 (peak ${peak})`);
  ok(peak === 8, "8 slots are actually used");
  let bad = 0;
  for (let i = 0; i < total; i++) {
    const r = res[i], c = calls.get(i);
    if (i % 10 === 0) { if (!(r.v === i && c === 2)) bad++; }
    else if (i % 17 === 0) { if (!(r.e === "always " + i && c === 2)) bad++; }
    else if (!(r.v === i && c === 1)) bad++;
  }
  ok(bad === 0, `every task: right result, retried exactly once only on failure (${bad} wrong)`);
  ok(q.active === 0 && q.pending === 0, "queue empty and idle afterwards");
  const again = await q.run(async () => "alive");
  ok(again === "alive", "queue still usable after errors (no stuck slots)");
}
{ // all tasks fail twice: nothing stuck
  const q = createLimiter(8); let n = 0;
  const rs = await Promise.all(Array.from({ length: 100 }, (_, i) => q.run(async () => { n++; throw new Error("e" + i); }).catch(e => e.message)));
  ok(n === 200 && rs.every((m, i) => m === "e" + i) && q.active === 0, `100 always-failing tasks -> 200 calls, all reject (${n})`);
}
{ // retry runs once even when the thrown value is a non-Error / rejection of undefined
  const q = createLimiter(1); let n = 0;
  const r = await q.run(async () => { n++; throw undefined; }).then(() => "res", e => "rej:" + e);
  ok(n === 2 && r === "rej:undefined", "throwing undefined: 2 attempts then reject");
}
{ // retry does not start while limit is saturated
  const q = createLimiter(2); let running = 0, peak = 0;
  const t = async a => { running++; peak = Math.max(peak, running); await tick(2); running--; if (a === 0) throw new Error("x"); };
  await Promise.all(Array.from({ length: 30 }, () => q.run(t)));
  ok(peak <= 2, `retries respect the limit (peak ${peak})`);
}
{ // a task that never settles occupies exactly one slot (documented limitation), others flow
  const q = createLimiter(3); q.run(() => new Promise(() => {}));
  const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => q.run(async () => i)));
  ok(rs.length === 50 && q.active === 1, "a hung task costs one slot only");
}

// ---------------- (d) worker protocol: page's parseObj() + real obj-worker.js in worker_threads
const tmp = mkdtempSync(join(tmpdir(), "objw-"));
const wrapper = join(tmp, "wrap.mjs");
writeFileSync(wrapper, `
import { parentPort, workerData } from "node:worker_threads";
globalThis.self = globalThis;
globalThis.postMessage = (m, t) => parentPort.postMessage(m, t || []);
parentPort.on("message", d => globalThis.onmessage({ data: d }));
await import(workerData.script);
`);
let spawned = 0, transferredOk = true;
class FakeWorker {   // browser-Worker surface used by index.html: postMessage, terminate, onmessage, onerror
  constructor(url, opts) {
    spawned++;
    if (opts?.type !== "module") throw new Error("must be a module worker");
    this.w = new NodeWorker(wrapper, { workerData: { script: new URL(url).protocol === "file:" ? url : url } });
    this.w.on("message", data => this.onmessage?.({ data }));
    this.w.on("error", e => this.onerror?.({ message: e.message, preventDefault() {} }));
    this.w.on("exit", () => {});
  }
  postMessage(m) { this.w.postMessage(m); }
  terminate() { this.w.terminate(); }
}
const s0 = html.indexOf("const objIdle"), s1 = html.indexOf("function parseMtl(");
const body = html.slice(s0, s1).replace(/^const OBJ_BIG[^\n]*\n/m, "");
const mk = (scriptUrl, W = FakeWorker) => new Function("Worker", "absUrl", "status", "$", `
  const OBJ_BIG = 20e6, OBJ_WARN = 500e6; ${body}\nreturn { parseObj, get ok() { return objWorkerOk; }, idle: objIdle };`)(W, p => p === "lib/obj-worker.js" ? scriptUrl : p === "lib/objstream.js" ? pathToFileURL(join(root, "lib/objstream.js")).href : p, () => {}, () => ({ style: {} }));
const goodScript = pathToFileURL(join(root, "lib/obj-worker.js")).href;
const { parseObj: refParse } = await import(pathToFileURL(join(root, "lib/objstream.js")).href);

const objText = n => { let s = ""; for (let i = 0; i < 3 + n; i++) s += `v ${i} ${i * n % 7} ${n}\n`; for (let i = 3; i <= 3 + n; i++) s += `f 1 2 ${i}\n`; return s; };
const same = (a, b) => a.position.length === b.position.length && a.index.every((x, i) => x === b.index[i]) && a.position.every((x, i) => x === b.position[i]) && a.stats.triangles === b.stats.triangles;
{
  const P = mk(goodScript);
  // 40 concurrent jobs through the real queue, workers reused; ids must route to the right promise
  const q = createLimiter(4);
  const blobs = Array.from({ length: 40 }, (_, i) => new Blob([objText(i % 9 + 1)]));
  const progress = [];
  const rs = await Promise.all(blobs.map((b, i) => q.run(() => P.parseObj(b, (d, t) => progress.push([i, d, t])))));
  let wrong = 0; rs.forEach((r, i) => { if (!same(r, refParse(new TextEncoder().encode(objText(i % 9 + 1))))) wrong++; });
  ok(wrong === 0, `40 jobs on reused workers return each its own result (${wrong} wrong)`);
  ok(spawned <= 4, `workers are reused (spawned ${spawned} for 40 jobs at concurrency 4)`);
  ok(P.idle.length === spawned, "all workers returned to the idle pool");
  ok(rs.every(r => r.position.buffer.byteLength === r.position.byteLength && !r.position.buffer.detached), "result typed arrays arrived intact (transferred)");
  ok(rs.every(r => r.index instanceof Uint32Array && r.position instanceof Float32Array), "typed array types preserved");
  // Blob that is bigger than one chunk: progress fires and totals are right
  const big = new Blob(Array.from({ length: 4000 }, (_, i) => `v ${i} 0 0\n`).concat(["f 1 2 3\n"]));
  const rb = await P.parseObj(big, (d, t) => progress.push(["big", d, t]), 0);
  ok(rb.stats.vertices === 4000 && rb.stats.triangles === 1, "larger blob");
  ok(progress.filter(p => p[0] === "big").every(p => p[2] === big.size && p[1] <= big.size), "progress done/total coherent");
}
// error propagation + worker reuse after an error
const srv = createServer((req, res) => {
  if (req.url === "/ok.obj") { res.setHeader("content-length", objText(5).length); res.end(objText(5)); }
  else if (req.url === "/404.obj") { res.statusCode = 404; res.end("no"); }
  else if (req.url === "/cut.obj") { res.setHeader("content-length", 1e6); res.write("v 1 2 3\n"); setTimeout(() => res.destroy(), 30); }
  else { res.statusCode = 500; res.end(); }
});
await new Promise(r => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${srv.address().port}`;
{
  spawned = 0; const P = mk(goodScript);
  const r1 = await P.parseObj(base + "/ok.obj");
  ok(r1.stats.triangles === 6, "URL source parsed in worker");
  const e404 = await P.parseObj(base + "/404.obj").then(() => null, e => e);
  ok(e404 instanceof Error && /404/.test(e404.message), `404 propagates as Error: ${e404?.message}`);
  ok(P.idle.length === 1 && spawned === 1, "worker reused after an error (not leaked)");
  const r2 = await P.parseObj(base + "/ok.obj");
  ok(r2.stats.triangles === r1.stats.triangles, "reused worker still correct after error");
  const ecut = await Promise.race([P.parseObj(base + "/cut.obj").then(() => "resolved", e => e), tick(3000).then(() => "HUNG")]);
  ok(ecut instanceof Error, `connection cut mid-body rejects, does not hang (${ecut instanceof Error ? ecut.message : ecut})`);
  const eConn = await P.parseObj("http://127.0.0.1:1/x.obj").then(() => null, e => e);
  ok(eConn instanceof Error, "connection refused rejects: " + eConn?.message);
}
// worker script fails to load -> fallback to main-thread parse (both Blob and URL), flag flips
{
  const P = mk(pathToFileURL(join(tmp, "does-not-exist.js")).href);
  const r = await Promise.race([P.parseObj(new Blob([objText(4)])).then(x => x, e => e), tick(5000).then(() => "HUNG")]);
  ok(r !== "HUNG" && !(r instanceof Error) && r.stats.triangles === 5, `missing worker script falls back on main thread (${r instanceof Error ? r.message : r === "HUNG" ? r : "ok"})`);
  ok(P.ok === false, "objWorkerOk flipped to false");
  const sp = spawned;
  const r2 = await P.parseObj(base + "/ok.obj");
  ok(r2.stats.triangles > 0 && spawned === sp, "later jobs skip the worker, URL path works on main thread");
  const e = await P.parseObj(base + "/404.obj").then(() => null, e => e);
  ok(e instanceof Error && /404/.test(e.message), "fallback path propagates 404");
}
{ // several jobs in flight while the script is missing: every one must resolve
  const P = mk(pathToFileURL(join(tmp, "nope.js")).href);
  const q = createLimiter(8);
  const rs = await Promise.race([Promise.all(Array.from({ length: 16 }, (_, i) => q.run(() => P.parseObj(new Blob([objText(i % 4 + 1)]))))).then(x => x, e => e), tick(8000).then(() => "HUNG")]);
  ok(Array.isArray(rs) && rs.length === 16 && rs.every((r, i) => r.stats.triangles === i % 4 + 2), "16 concurrent jobs with a missing worker script all resolve via fallback" + (Array.isArray(rs) ? "" : ": " + (rs?.message || rs)));
}
{ // constructor throws (no module-worker support): fallback
  const P = mk(goodScript, class { constructor() { throw new Error("SecurityError"); } });
  const r = await P.parseObj(new Blob([objText(3)]));
  ok(r.stats.triangles === 4 && P.ok === false, "Worker constructor throw -> fallback");
}
{ // worker dies mid-job after being ready: rejects (and the queue retries once)
  class Dying extends FakeWorker { postMessage(m) { this.w.terminate(); this.onerror?.({ message: "boom", preventDefault() {} }); } }
  const P = mk(goodScript, Dying);
  // ready flag is false at this instant -> page treats it as a load failure and falls back (document the observed behaviour)
  const r = await P.parseObj(new Blob([objText(3)])).then(x => x, e => e);
  console.log("INFO worker error before 'ready' message => " + (r instanceof Error ? "reject: " + r.message : "fallback parse ok, objWorkerOk=" + P.ok));
}
{ // messageerror / silent worker => promise never settles (queue slot held forever)
  class Silent { constructor() { this.ready = false; } postMessage() {} terminate() {} }
  const P = mk(goodScript, Silent);
  const r = await Promise.race([P.parseObj(new Blob(["v 0 0 0"])).then(() => "resolved", () => "rejected"), tick(300).then(() => "NEVER")]);
  console.log("INFO a worker that never answers leaves parseObj pending: " + r + " (no timeout / messageerror handler in index.html)");
}
srv.close();
console.log(`queue-worker-validate: ${pass} passed, ${fail} failed`);
console.log(fail ? "RESULT FAIL" : "RESULT PASS");
process.exit(fail ? 1 : 0);
