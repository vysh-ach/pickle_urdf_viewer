// Headless check of the shared mesh queue and the MTL reader in index.html (no browser, no GPU).
// usage: node queue_test.mjs <index.html>
// The "mesh queue" section and parseMtl() are cut out of the page's module script and evaluated on their own.
import { readFileSync } from "node:fs";

const html = readFileSync(process.argv[2], "utf8");
let fails = 0, passes = 0;
const ok = (c, m) => { if (c) passes++; else { fails++; console.log("FAIL " + m); } };
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

const a = html.indexOf("// ---------------------------------------------------------------- mesh queue");
const b = html.indexOf("// ----------------------------------------------------------------", a + 10);
if (a < 0 || b < a) { console.log("FAIL cannot locate the mesh queue section"); process.exit(1); }
const { createLimiter, MESH_SLOTS, meshQueue } = new Function(html.slice(a, b) + "\nreturn { createLimiter, MESH_SLOTS, meshQueue };")();
ok(MESH_SLOTS === 8 && meshQueue && typeof meshQueue.run === "function", "page queue is a createLimiter(8)");

// AC3: a folder of 1200 meshes queues instead of firing every read at once
{
  const q = createLimiter(8);
  let running = 0, peak = 0, started = 0;
  const task = i => async () => { started++; running++; peak = Math.max(peak, running); await tick(i % 3); running--; return i; };
  const all = Array.from({ length: 1200 }, (_, i) => q.run(task(i)));
  await tick();
  ok(started <= 8 && q.active <= 8 && q.pending >= 1192, `only 8 tasks start at once (started ${started}, pending ${q.pending})`);
  const res = await Promise.all(all);
  ok(res.every((v, i) => v === i), "every task resolves with its own value");
  ok(peak === 8, `peak concurrency is exactly 8 (${peak})`);
  ok(q.active === 0 && q.pending === 0, "queue drains");
}
// one retry per file, behind the others
{
  const q = createLimiter(2), order = [];
  let calls = 0;
  const flaky = q.run(async attempt => { calls++; order.push("flaky" + attempt); if (attempt === 0) throw new Error("first read failed"); return "ok"; });
  const others = [1, 2, 3].map(i => q.run(async () => { order.push("t" + i); await tick(1); return i; }));
  ok(await flaky === "ok" && calls === 2, "a failed task is retried once and can succeed");
  await Promise.all(others);
  ok(order.indexOf("flaky1") > order.indexOf("t1"), "the retry is queued behind waiting tasks: " + order.join(","));
  let n = 0;
  const err = await q.run(async () => { n++; throw new Error("bad mesh " + n); }).catch(e => e);
  ok(err instanceof Error && err.message === "bad mesh 2" && n === 2, "a task failing twice rejects with the last error after exactly 2 attempts");
  let m = 0;
  const err0 = await q.run(async () => { m++; throw new Error("x"); }, 0).catch(e => e);
  ok(err0 instanceof Error && m === 1, "retries = 0 runs once");
  const syncThrow = await q.run(() => { throw new Error("sync"); }).catch(e => e);
  ok(syncThrow instanceof Error && q.active === 0, "a synchronous throw is caught and frees the slot");
}
// failures do not leak slots
{
  const q = createLimiter(3);
  let running = 0, peak = 0;
  const jobs = Array.from({ length: 60 }, (_, i) => q.run(async () => { running++; peak = Math.max(peak, running); await tick(1); running--; if (i % 4 === 0) throw new Error("e" + i); return i; }).catch(() => "failed"));
  const r = await Promise.all(jobs);
  ok(peak <= 3 && r.filter(x => x === "failed").length === 15 && q.active === 0 && q.pending === 0, `limit kept with failures (peak ${peak})`);
}

// parseMtl: Kd colours and opacity per material
{
  const s = html.indexOf("function parseMtl("), e = html.indexOf("\n}\n", s);
  const parseMtl = new Function(html.slice(s, e + 2) + "\nreturn parseMtl;")();
  const m = parseMtl("# c\r\nnewmtl Red_plastic\r\nKd 0.7674 0.0861 0.0861\r\nd 1.000\r\n\r\nnewmtl Glass pane\nKd 0.05 0.05 0.06\nd 0.4\nnewmtl Tr\n  kd 1 1 1\nTr 0.25\nnewmtl Bare\n");
  ok(m.size === 4 && JSON.stringify(m.get("Red_plastic")) === JSON.stringify({ kd: [0.7674, 0.0861, 0.0861], d: 1 }), "parseMtl Kd and d with CRLF");
  ok(m.get("Glass pane").d === 0.4 && m.get("Tr").d === 0.75 && m.get("Tr").kd[0] === 1 && m.get("Bare").kd === null, "parseMtl names with spaces, Tr, lower-case kd, no Kd");
}

// static checks on the page: no 120 MB refusal, OBJ via the worker, hosted GLB path kept
{
  const mod = html.slice(html.indexOf('<script type="module">'));
  ok(!/120e6|too large for a browser tab/.test(mod), "no 120 MB OBJ refusal");
  ok(!/OBJLoader|MTLLoader/.test(mod), "three's OBJLoader/MTLLoader are no longer used");
  ok(/new Worker\(absUrl\("lib\/obj-worker\.js"\), \{ type: "module" \}\)/.test(mod), "OBJ parsing uses the module worker");
  ok(/meshCache\.set\(key, meshQueue\.run\(/.test(mod), "dropped-file meshes go through the shared queue");
  ok(/gltf\.load\(absUrl\(path\), g => done\(shade\(g\.scene\)\)/.test(mod), "hosted glb/gltf still load with GLTFLoader");
}

console.log(`queue: ${passes} passed, ${fails} failed`);
console.log(fails ? "RESULT FAIL" : "RESULT PASS");
process.exit(fails ? 1 : 0);
