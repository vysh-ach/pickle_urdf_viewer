// Independent headless check of the sensors section of index.html (validator-p1-sensors).
// usage: node sensors_test.mjs <index.html> <sensors.json>
import * as THREE from "./vendor/three.module.js";
import { readFileSync } from "node:fs";

const [htmlPath, jsonPath] = process.argv.slice(2);
const html = readFileSync(htmlPath, "utf8");
const SENSORS = JSON.parse(readFileSync(jsonPath, "utf8"));
let fails = 0;
const ok = (c, m) => { if (c) console.log("PASS " + m); else { fails++; console.log("FAIL " + m); } };

// ---- extract the section
const a = html.indexOf("// ---------------------------------------------------------------- sensors");
const b = html.indexOf("function robotSize()");
if (a < 0 || b < a) { console.log("FAIL cannot locate sensors section"); process.exit(1); }
const section = html.slice(a, b);

// ---- criterion 1 (static)
const moduleSrc = html.slice(html.indexOf('<script type="module">'));
ok(!/clearSensorsFull/.test(html), "AC1 no clearSensorsFull anywhere");
ok(!/\.(parent|remove)\s*=[^=]/.test(moduleSrc), "AC1 no assignment to .parent/.remove in module script");
ok((section.match(/function clearSensors\b/g) || []).length === 1, "AC1 exactly one clearSensors definition");
ok(!/\.parent\s*(=[^=]|\?\.remove)|\.remove\s*=[^=]/.test(section.replace(/\/\/.*$/gm, "")), "AC1 section has no .parent/.remove patching or parent.remove calls");

// ---- stubs
function makeEnv() {
  const env = { statusLog: [], fetchCalls: 0, pending: [], fetchMode: "manual", fetchOk: true };
  const names = [...new Set(SENSORS.map(s => s.parent))];
  const mkRobot = () => {
    const r = new THREE.Object3D(); r.links = {};
    names.forEach((n, i) => {
      const L = new THREE.Object3D(); L.name = n;
      L.position.set(0.5 * i + 0.1, -0.2 * i, 0.3); L.rotation.set(0.4 * i + 0.2, -0.5, 0.9 - i); L.updateMatrix();
      r.add(L); r.links[n] = L;
    });
    r.updateMatrixWorld(true);
    return r;
  };
  env.mkRobot = mkRobot;
  env.tags = { innerHTML: "" };
  env.btn = { p: "false", setAttribute(k, v) { if (k === "aria-pressed") this.p = v; } };
  env.robot = mkRobot();
  env.fetchImpl = url => {
    env.fetchCalls++;
    return new Promise((res, rej) => {
      const go = () => env.fetchOk
        ? res({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(env.list || SENSORS)) })
        : res({ ok: false, status: 404, json: async () => { throw new Error("x"); } });
      if (env.fetchMode === "auto") go(); else env.pending.push(go);
    });
  };
  env.release = async () => { const p = env.pending.splice(0); p.forEach(f => f()); for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); };
  return env;
}

// count disposals by patching dispose on geometry/material prototypes
const disposed = new Set(), created = new Set();
for (const C of [THREE.BufferGeometry, THREE.Material]) {
  const orig = C.prototype.dispose;
  C.prototype.dispose = function () { disposed.add(this); return orig.call(this); };
}
const camera = new THREE.PerspectiveCamera(45, 4 / 3, 0.01, 100); camera.position.set(4, -4, 3); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();

function load(env) {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const fn = new AsyncFunction("THREE", "env", "camera", `
    const $ = id => id === "sensortags" ? env.tags : env.btn;
    const on = id => env.btn.p === "true";
    const MODEL_DIR = "model/";
    const status = m => env.statusLog.push(m);
    const fetch = env.fetchImpl;
    const robotSize = () => 2;
    const renderer = { domElement: { getBoundingClientRect: () => ({ width: 800, height: 600 }) } };
    const els = {}; const document = { getElementById: id => env.tags.innerHTML.includes('id="' + id + '"') ? (els[id] ||= { style: {} }) : null };
    Object.defineProperty(env, "robotNow", {});  // no-op guard
    const robot_get = () => env.robot;
    ${section.replace(/\brobot\b/g, "env.robot")}
    return { clearSensors, showSensors, updateSensorTags, holders: sensorHolders, resetList: () => { sensorList = null; }, els };
  `);
  return fn(THREE, env, camera);
}
const attached = (robot) => { let n = 0; robot.traverse(o => { if (o.userData && o.userData.sensor) n++; }); return n; };
const geoMatCount = robot => { const s = new Set(); robot.traverse(o => { if (o.isMesh) { s.add(o.geometry); s.add(o.material); } }); return s; };
const expectedN = SENSORS.filter(s => true).length;
const setOn = (env, v) => { env.btn.p = v ? "true" : "false"; };

// Euler(...,"ZYX") convention check helper: URDF R = Rz(y) Ry(p) Rx(r)
const Rx = t => new THREE.Matrix4().makeRotationX(t), Ry = t => new THREE.Matrix4().makeRotationY(t), Rz = t => new THREE.Matrix4().makeRotationZ(t);

async function main() {
  // AC3 pose, incl synthetic rpy
  {
    const env = makeEnv(); env.fetchMode = "auto";
    const list = SENSORS.map(s => ({ ...s })); list.push({ name: "syn", kind: "x", parent: "base", joint_xyz: [0.1, -0.2, 0.3], joint_rpy: [0.3, -0.7, 1.2] });
    env.list = list;
    const S = await load(env); setOn(env, true); await S.showSensors(); await env.release();
    ok(S.holders.length === list.length, `AC3 built ${S.holders.length} == ${list.length}`);
    env.robot.updateMatrixWorld(true);
    let maxErr = 0;
    S.holders.forEach(h => {
      const s = h.userData.sensor; const L = env.robot.links[s.parent];
      const M = L.matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(...s.joint_xyz))
        .multiply(Rz(s.joint_rpy[2])).multiply(Ry(s.joint_rpy[1])).multiply(Rx(s.joint_rpy[0]));
      h.updateMatrixWorld(true);
      h.matrixWorld.elements.forEach((v, i) => { maxErr = Math.max(maxErr, Math.abs(v - M.elements[i])); });
      if (h.parent !== L) maxErr = 1e9;
    });
    ok(maxErr < 1e-9, `AC3 world pose == link*T*Rz*Ry*Rx (max err ${maxErr.toExponential(2)}), parent is the named link`);
  }
  // AC2/AC4: toggles, no growth
  {
    const env = makeEnv(); env.fetchMode = "auto"; const S = await load(env);
    const counts = [];
    for (let i = 0; i < 40; i++) {
      setOn(env, true); await S.showSensors(); await env.release();
      counts.push(attached(env.robot));
      setOn(env, false); await S.showSensors();
      if (attached(env.robot) !== 0 || S.holders.length !== 0 || env.tags.innerHTML !== "") { ok(false, "off leaves residue at iter " + i); break; }
    }
    ok(counts.every(c => c === counts[0]) && counts[0] === SENSORS.length, `AC4 40 on/off cycles: marker count constant = ${counts[0]} (json has ${SENSORS.length})`);
    ok(env.fetchCalls === 1, `sensors.json cached across toggles (${env.fetchCalls} fetch)`);
    setOn(env, true); await S.showSensors(); await S.showSensors(); await S.showSensors();
    ok(attached(env.robot) === SENSORS.length && S.holders.length === SENSORS.length, "repeated showSensors while on is idempotent");
    ok(geoMatCount(env.robot).size >= 2 && S.holders.length === SENSORS.length, "tracked holders == attached holders");
    ok((env.tags.innerHTML.match(/class="sensortag"/g) || []).length === SENSORS.length, "tag DOM has one tag per sensor");
    S.clearSensors();
    ok(attached(env.robot) === 0 && S.holders.length === 0 && env.tags.innerHTML === "", "clearSensors: detached, list emptied, tags cleared");
    S.clearSensors(); ok(true, "clearSensors idempotent (no throw)");
  }
  // disposal: all geometries/materials created in a show are disposed after clear
  {
    const env = makeEnv(); env.fetchMode = "auto"; const S = await load(env);
    setOn(env, true); await S.showSensors(); await env.release();
    const res = geoMatCount(env.robot); const axes = [];
    env.robot.traverse(o => { if (o instanceof THREE.AxesHelper) { axes.push(o.geometry, o.material); } });
    const all = new Set([...res, ...axes]);
    S.clearSensors();
    const undisposed = [...all].filter(x => !disposed.has(x));
    ok(all.size > 2 && undisposed.length === 0, `all ${all.size} geometries/materials disposed (${undisposed.length} left)`);
    // repeated cycles: no growth in undisposed
    const before = disposed.size;
    for (let i = 0; i < 10; i++) { setOn(env, true); await S.showSensors(); setOn(env, false); await S.showSensors(); }
    ok(disposed.size > before, "repeat cycles keep disposing");
  }
  // 404
  {
    const env = makeEnv(); env.fetchMode = "auto"; env.fetchOk = false; const S = await load(env);
    setOn(env, true); await S.showSensors(); await env.release();
    ok(attached(env.robot) === 0 && S.holders.length === 0, "404: no markers");
    ok(env.btn.p === "false", "404: button un-pressed");
    ok(env.statusLog.some(m => /sensors\.json/.test(m)), "404: status message shown");
    env.fetchOk = true; setOn(env, true); await S.showSensors(); await env.release();
    ok(attached(env.robot) === SENSORS.length, "404 then recovery: refetch works and builds markers");
  }
  // unknown parent
  {
    const env = makeEnv(); env.fetchMode = "auto";
    env.list = [...SENSORS.map(s => ({ ...s })), { name: "ghost", kind: "x", parent: "no_such_link", joint_xyz: [0, 0, 0], joint_rpy: [0, 0, 0] }];
    const S = await load(env); setOn(env, true); await S.showSensors(); await env.release();
    ok(attached(env.robot) === SENSORS.length && S.holders.length === SENSORS.length, "unknown parent: skipped, no throw, others built");
    const ids = [...env.tags.innerHTML.matchAll(/id="st-(\d+)"/g)].length;
    ok(ids === S.holders.length, "unknown parent: tags match holders");
    S.updateSensorTags(); ok(Object.keys(S.els).length === S.holders.length, "updateSensorTags places every tag, none for ghost");
    S.clearSensors(); ok(attached(env.robot) === 0, "unknown parent: clear leaves nothing");
  }
  // toggle during fetch
  {
    const env = makeEnv(); const S = await load(env);
    setOn(env, true); const p = S.showSensors(); setOn(env, false); await S.showSensors();
    await env.release(); await p;
    ok(attached(env.robot) === 0 && S.holders.length === 0 && env.tags.innerHTML === "", "toggle off during fetch: nothing built");
    // off, then on again during same fetch
    const env2 = makeEnv(); const S2 = await load(env2);
    setOn(env2, true); const p1 = S2.showSensors(); setOn(env2, false); await S2.showSensors(); setOn(env2, true); const p2 = S2.showSensors();
    await env2.release(); await p1; await p2;
    ok(attached(env2.robot) === SENSORS.length && S2.holders.length === SENSORS.length, `off/on during fetch: exactly ${SENSORS.length} markers, no duplicates`);
    // two concurrent calls
    const env3 = makeEnv(); const S3 = await load(env3);
    setOn(env3, true); const q1 = S3.showSensors(), q2 = S3.showSensors(); await env3.release(); await q1; await q2;
    ok(attached(env3.robot) === SENSORS.length, "two concurrent showSensors: no duplicates");
    // fetch resolves after a model switch
    const env4 = makeEnv(); const S4 = await load(env4);
    setOn(env4, true); const r1 = S4.showSensors(); const old = env4.robot;
    S4.clearSensors(); env4.robot = env4.mkRobot(); S4.resetList();
    await env4.release(); await r1;
    ok(attached(old) === 0 && attached(env4.robot) === 0, "model switch during fetch: stale fetch builds nothing on old or new");
    const n1 = S4.showSensors(); await env4.release(); await n1;
    ok(attached(env4.robot) === SENSORS.length && attached(old) === 0, "next showSensors builds on the new model only");
  }
  // AC4 model switches
  {
    const env = makeEnv(); env.fetchMode = "auto"; const S = await load(env);
    const olds = [];
    for (let i = 0; i < 15; i++) {
      setOn(env, true); await S.showSensors(); await env.release();
      const old = env.robot; olds.push(old);
      S.clearSensors(); env.robot = env.mkRobot(); S.resetList();   // loadURDF: clearSensors, new robot, openFiles/loadDefault reset
      setOn(env, true); await S.showSensors(); await env.release();
      if (olds.some(o => attached(o) !== 0)) { ok(false, "stale markers on an old robot at switch " + i); break; }
      if (attached(env.robot) !== SENSORS.length) { ok(false, "wrong count on new robot at switch " + i); break; }
    }
    ok(olds.every(o => attached(o) === 0), "15 model switches: zero stale markers on old robots");
    ok(attached(env.robot) === SENSORS.length && S.holders.length === SENSORS.length, "after switches: new robot has exactly N, list == N");
    // switch while sensors stay on but clearSensors not preceded by toggle: toggling off/on after
    setOn(env, false); await S.showSensors(); setOn(env, true); await S.showSensors(); await env.release();
    ok(attached(env.robot) === SENSORS.length, "toggle off/on after switches == once");
    // no robot -> clears
    const old = env.robot; env.robot = null; await S.showSensors();
    ok(S.holders.length === 0 && attached(old) === 0, "robot null: showSensors clears");
  }
  console.log(fails ? `RESULT FAIL (${fails})` : "RESULT PASS");
  process.exit(fails ? 1 : 0);
}
main().catch(e => { console.log("FAIL exception " + (e.stack || e)); process.exit(1); });
