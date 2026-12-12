// Independent differential test of lib/objstream.js (validator-written; shares no code with tests/objstream).
// Contract checked (from lib/objstream.js header): groups = one per usemtl name ordered by first face, triangles
// inside a group in file order (re-used material runs merged), vertices deduped by (v, vn), normals only when
// every face corner has a vn, bad face skipped + reported.
import { ObjStreamParser } from "../../lib/objstream.js";
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; if (fail < 40) console.log("FAIL " + m); } };
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = a => a[ri(0, a.length - 1)];

// ---------- independent reference (string based)
// Contract (plan 02b): v x y z [r g b [a ...]] -> colour (white for v lines without; >= 3 extra tokens; 4 tokens = w, no
// colour); whole file divided by 255 when any colour component > 1; vt u v [w]; vertices deduped by (v, vt, vn) with
// -1 for a missing vt/vn; uv present when any emitted corner has a valid vt (others 0 0); bad vt index drops only that
// corner's uv (warned); normals only when every emitted corner has a vn.
function reference(text) {
  const P = [], C = [], N = [], T = [], mats = new Map(); let cur = "", skipped = 0, withVn = 0, without = 0, badVt = 0, anyCol = false, colMax = 0;
  const f32 = x => Math.fround(parseFloat(x));
  for (let raw of text.split("\n")) {
    let l = raw.replace(/\r$/, "").trim(); l = l.replace(/#.*$/, "").trim();   // note: generator never puts # in names
    if (!l) continue;
    const t = l.split(/\s+/), k = t[0];
    if (k === "v") {
      P.push([f32(t[1]), f32(t[2]), f32(t[3])]);
      if (t.length >= 7) { const c = [parseFloat(t[4]), parseFloat(t[5]), parseFloat(t[6])]; C.push(c); anyCol = true; colMax = Math.max(colMax, ...c); }
      else C.push(null);
    }
    else if (k === "vn") N.push([f32(t[1]), f32(t[2]), f32(t[3])]);
    else if (k === "vt") T.push([f32(t[1]), f32(t[2])]);
    else if (k === "usemtl") cur = t.slice(1).join(" ");
    else if (k === "f") {
      const corners = [];
      let bad = false;
      for (const tok of t.slice(1)) {
        const [a, b, c] = tok.split("/");
        const iv = parseInt(a, 10), vi = iv < 0 ? P.length + iv : iv - 1;
        if (!(iv !== 0 && vi >= 0 && vi < P.length)) { bad = true; break; }
        let ti = -1;
        if (b !== undefined && b !== "") { const x = parseInt(b, 10); ti = x < 0 ? T.length + x : x - 1; if (x === 0 || ti < 0 || ti >= T.length) { ti = -1; badVt++; } }
        let ni = -1;
        if (c !== undefined && c !== "") { const n = parseInt(c, 10); ni = n < 0 ? N.length + n : n - 1; if (n === 0 || ni < 0 || ni >= N.length) { bad = true; break; } }
        corners.push([vi, ti, ni]);
      }
      if (bad || corners.length < 3) { skipped++; continue; }
      for (const c of corners) c[2] < 0 ? without++ : withVn++;
      if (!mats.has(cur)) mats.set(cur, []);
      for (let j = 1; j + 1 < corners.length; j++) mats.get(cur).push([corners[0], corners[j], corners[j + 1]]);
    }
  }
  let anyVt = false; for (const e of mats.values()) for (const tri of e) for (const c of tri) if (c[1] >= 0) anyVt = true;
  return { P, C, N, T, mats, skipped, badVt, anyCol, scale: colMax > 1 ? 1 / 255 : 1, anyVt, hasNormals: withVn > 0 && without === 0 };
}

// ---------- compare
const near = (a, b) => Math.abs(a - b) <= 2e-7 * Math.max(1, Math.abs(b));
function compare(text, bytes, chunk, label) {
  const ref = reference(text);
  const p = new ObjStreamParser();
  if (chunk === 0) p.push(bytes); else for (let i = 0; i < bytes.length; i += chunk) p.push(bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  const r = p.end();
  let good = true;
  const bad = m => { good = false; ok(false, `${label} chunk ${chunk}: ${m}`); };
  const names = [...ref.mats.keys()];
  if (JSON.stringify(r.groups.map(g => g.name)) !== JSON.stringify(names)) return bad(`group names ${JSON.stringify(r.groups.map(g => g.name))} vs ${JSON.stringify(names)}`);
  if (r.stats.skippedFaces !== ref.skipped) bad(`skipped ${r.stats.skippedFaces} vs ${ref.skipped}`);
  if ((r.normal !== null) !== ref.hasNormals) return bad(`normal presence ${r.normal !== null} vs ${ref.hasNormals}`);
  if ((r.uv !== null) !== ref.anyVt) return bad(`uv presence ${r.uv !== null} vs ${ref.anyVt}`);
  if ((r.color !== null) !== ref.anyCol) return bad(`color presence ${r.color !== null} vs ${ref.anyCol}`);
  if (ref.badVt > 0 && r.warnings.length < 20 && !r.warnings.some(w => /texture index/.test(w))) bad("bad vt index not warned");
  let start = 0; const seen = new Set(), keys = new Map();
  for (const g of r.groups) {
    const exp = ref.mats.get(g.name);
    if (g.start !== start || g.count !== exp.length * 3) return bad(`group ${g.name} start/count ${g.start}/${g.count} vs ${start}/${exp.length * 3}`);
    start += g.count;
    for (let t = 0; t < exp.length; t++) for (let c = 0; c < 3; c++) {
      const oi = r.index[g.start + t * 3 + c]; seen.add(oi);
      if (oi >= r.position.length / 3) return bad("index out of range");
      const [vi, ti, ni] = exp[t][c], P = ref.P[vi], key = vi + "/" + ti + "/" + ni;
      if (keys.has(key) && keys.get(key) !== oi) return bad(`same (v,vt,vn) ${key} got two output vertices`);
      keys.set(key, oi);
      for (let a = 0; a < 3; a++) if (!Object.is(r.position[oi * 3 + a], P[a])) return bad(`pos mismatch g${g.name} t${t} c${c}: ${r.position[oi * 3 + a]} vs ${P[a]}`);
      if (ref.hasNormals) { const Nn = ref.N[ni]; for (let a = 0; a < 3; a++) if (!Object.is(r.normal[oi * 3 + a], Nn[a])) return bad(`normal mismatch g${g.name} t${t}`); }
      if (ref.anyVt) {
        const U = ti >= 0 ? ref.T[ti] : [0, 0];
        for (let a = 0; a < 2; a++) if (!Object.is(r.uv[oi * 2 + a], U[a]) && !(U[a] === 0 && r.uv[oi * 2 + a] === 0)) return bad(`uv mismatch g${g.name} t${t} c${c}: ${r.uv[oi * 2 + a]} vs ${U[a]}`);
      }
      if (ref.anyCol) {
        const C = ref.C[vi];
        for (let a = 0; a < 3; a++) { const e = C ? C[a] * ref.scale : 1; if (!near(r.color[oi * 3 + a], e)) return bad(`color mismatch v${vi} comp${a}: ${r.color[oi * 3 + a]} vs ${e}`); }
      }
    }
  }
  if (r.index.length !== start) bad("index length");
  // dedupe: one output vertex per distinct (v, vt, vn) among emitted corners; every output vertex used
  if (r.position.length / 3 !== keys.size) bad(`output vertices ${r.position.length / 3} vs ${keys.size}`);
  if (seen.size !== r.position.length / 3) bad("unused output vertices");
  if (r.normal && r.normal.length !== r.position.length) bad("normal length");
  if (r.uv && r.uv.length / 2 !== r.position.length / 3) bad("uv length");
  if (r.color && r.color.length !== r.position.length) bad("color length");
  if (good) {
    ok(true, ""); cov.tris += r.stats.triangles; cov.skipped += r.stats.skippedFaces; if (r.normal) cov.withNormals++; if (r.groups.length > 1) cov.multi++;
    if (r.uv) cov.uv++; if (r.color) { cov.color++; if (ref.scale !== 1) cov.byte++; if (ref.C.some(c => c === null)) cov.mixedCol++; } if (ref.badVt) cov.badVt++;
    if (r.uv && r.stats.outVertices > ref.mats.size && new Set([...keys.keys()].map(k => k.split("/")[0])).size < keys.size) cov.splitByVt++;
  }
  return good;
}
const cov = { tris: 0, skipped: 0, withNormals: 0, multi: 0, uv: 0, color: 0, byte: 0, mixedCol: 0, badVt: 0, splitByVt: 0 };

// ---------- generator
const numTok = () => pick([() => (rnd() * 200 - 100).toFixed(ri(0, 6)), () => (rnd() - .5).toFixed(ri(1, 20)),
  () => "." + ri(1, 99999), () => ri(0, 50) + ".", () => (rnd() * 1000 - 500).toExponential(ri(0, 8)), () => ri(1, 9) + "E+" + ri(0, 12),
  () => "-" + ri(1, 9) + "e-" + ri(0, 40), () => "+" + (rnd() * 9).toFixed(3), () => "-0.0", () => "0", () => "1e" + pick([30, 38, 39, 100, 308, 400, -45, -50, -400]),
  () => "123456789012345678", () => "0.000000000000000000012345"])();
function gen() {
  const style = pick(["abs", "neg", "mixed"]), vnMode = pick(["none", "all", "all", "partial"]);
  const crlf = rnd() < .3, nl = crlf ? "\r\n" : "\n";
  const mats = ["steel", "Rubber", "mat with space", "m3", "a.b-c"], out = [];
  let nv = 0, nn = 0, anyF = false;
  const nLines = ri(5, 120);
  if (vnMode !== "none") { out.push("vn 0 0 1"); out.push("vn 0.5 -0.5 0"); nn = 2; }
  const colMode = pick(["none", "unit", "unit", "byte", "byte", "mixed"]), vtMode = pick(["none", "some", "all"]);
  let nt = 0;
  const colTok = byte => byte ? pick([() => "" + ri(0, 255), () => ri(0, 255) + "." + ri(0, 9), () => "0", () => "1", () => "255"])() : pick([() => rnd().toFixed(ri(1, 6)), () => "." + ri(1, 99), () => "0", () => "1", () => "0.5", () => (rnd() * 0.9).toExponential(2)])();
  const colCols = () => { const byte = colMode === "byte" || (colMode === "mixed" && rnd() < .5); const c = [colTok(byte), colTok(byte), colTok(byte)]; if (rnd() < .2) c.push(pick(["1", "0.5", "255"])); if (rnd() < .1) c.push("# c 1 2 3"); return c; };
  const sep = () => pick([" ", " ", "  ", "\t", " \t "]);
  if (vtMode !== "none") for (let i = 0; i < 4; i++) { out.push("vt " + numTok() + sep() + numTok() + pick(["", "", " 0"])); nt++; }
  for (let i = 0; i < nLines; i++) {
    const roll = rnd();
    if (roll < .25 || nv < 3) { out.push("v" + sep() + [numTok(), numTok(), numTok()].join(sep()) + pick(["", "", " ", "  ", sep() + "1.0", sep() + "1.0 2.0"]) + (colMode !== "none" && rnd() < (colMode === "mixed" ? .5 : .85) ? sep() + colCols().join(sep()) : "")); nv++; }
    else if (roll < .35 && vnMode !== "none") { out.push("vn" + sep() + [numTok(), numTok(), numTok()].join(sep())); nn++; }
    else if (roll < .40) { out.push("vt " + numTok() + " " + numTok() + pick(["", "", " 0.5"])); nt++; }
    else if (roll < .45) out.push(pick(["# comment f 1 2 3", "", "   ", "o obj" + i, "g grp", "s off", "mtllib a.mtl"]));
    else if (roll < .55) out.push("usemtl " + pick(mats) + pick(["", " ", "  "]));
    else if (roll < .60 && vnMode === "none") out.push(pick(["f 1 2 3 # trailing comment", "  f 1 2 3  "]).replace(/1 2 3/, nv >= 3 ? "1 2 3" : "1 1 1"));
    else {
      const k = ri(3, 6), toks = [];
      const idxFor = (n, m) => { const a = ri(1, n); const useNeg = style === "neg" || (style === "mixed" && rnd() < .5); return useNeg ? a - n - 1 : a; };
      const syn = pick(["v", "vt", "vn", "vtn"]);
      for (let j = 0; j < k; j++) {
        const v = idxFor(nv), n = nn > 0 ? idxFor(nn) : 0;
        let useSyn = vnMode === "none" || nn === 0 ? pick(["v", "vt"]) : vnMode === "all" ? pick(["vn", "vtn"]) : syn;
        if (vnMode === "all" && nn === 0) useSyn = "v";
        const tI = () => { const m = vtMode === "all" ? 0 : vtMode === "some" ? 1 : 2, r = rnd(); if (r < .1) return pick([nt + ri(1, 3), 0, -(nt + ri(1, 3))]); return rnd() < .5 ? ri(1, Math.max(1, nt)) : -ri(1, Math.max(1, nt)); };
        const hasT = vtMode === "none" ? rnd() < .2 : vtMode === "all" ? true : rnd() < .5;
        const ts = () => (nt === 0 && !hasT) ? "" : "" + tI();
        toks.push(useSyn === "v" ? (hasT ? v + "/" + tI() : "" + v) : useSyn === "vt" ? v + "/" + tI() : useSyn === "vn" ? (hasT ? v + "/" + tI() + "/" + n : v + "//" + n) : v + "/" + tI() + "/" + n);
      }
      out.push("f" + sep() + toks.join(sep()) + pick(["", " ", "  "])); anyF = true;
    }
  }
  if (vnMode === "all") { /* ensure all-corner vn: faces before any vn used "v" syntax -> reference decides */ }
  let text = out.join(nl) + pick([nl, "", " "]);
  return text;
}

const enc = new TextEncoder();
const chunks = [1, 2, 3, 7, 13, 64, 4096, 0];
let nFiles = 0;
for (let n = 0; n < 400; n++) {
  const text = gen(); const bytes = enc.encode(text); nFiles++;
  for (const c of chunks) compare(text, bytes, c, "gen#" + n);
}
// Larger files, to cross the growth thresholds (1<<15 floats / 1<<13 heads) many times
for (let n = 0; n < 3; n++) {
  const L = [];
  const NV = 20000 + n * 7000;
  for (let i = 0; i < NV; i++) L.push(`v ${(rnd() * 10).toFixed(4)} ${(rnd() * 10).toFixed(4)} ${(rnd() * 10).toFixed(4)}`);
  if (n > 0) for (let i = 0; i < 9000; i++) L.push(`vn ${(rnd() - .5).toFixed(3)} ${(rnd() - .5).toFixed(3)} ${(rnd() - .5).toFixed(3)}`);
  for (let i = 0; i < 30000; i++) {
    if (i % 5000 === 0) L.push("usemtl " + pick(["a", "b", "c"]));
    const k = ri(3, 70), t = [];
    for (let j = 0; j < k; j++) t.push(n > 0 ? `${ri(1, NV)}//${ri(1, 9000)}` : `${ri(1, NV)}`);
    L.push("f " + t.join(" "));
  }
  const text = L.join("\n"); compare(text, enc.encode(text), pick([4096, 65536, 0]), "big#" + n); nFiles++;
}
console.log(`differential: ${nFiles} files x chunk sizes ${chunks.join(",")}`);

// ---------- failure paths
function run(text, chunk = 0) {
  const p = new ObjStreamParser(), b = enc.encode(text);
  if (!chunk) p.push(b); else for (let i = 0; i < b.length; i += chunk) p.push(b.subarray(i, i + chunk));
  return p.end();
}
const V3 = "v 0 0 0\nv 1 0 0\nv 0 1 0\n";
for (const chunk of [0, 1, 5]) {
  let r = run(V3 + "f 1 2 4\nf 1 2 3\n", chunk);
  ok(r.stats.skippedFaces === 1 && r.index.length === 3 && r.warnings.length === 1 && /out of range/.test(r.warnings[0]), `index > count skipped+reported (${chunk}) ${JSON.stringify(r.warnings)}`);
  r = run(V3 + "f 1 2 -4\nf -1 -2 -3\n", chunk);
  ok(r.stats.skippedFaces === 1 && r.stats.triangles === 1, "negative out of range skipped");
  r = run(V3 + "f 0 1 2\nf 1 2 x\nf a b c\nf 1 2 3\n", chunk);
  ok(r.stats.skippedFaces === 3 && r.stats.triangles === 1, `zero/garbage index (${chunk}) skipped=${r.stats.skippedFaces}`);
  r = run(V3 + "f 1 2\nf 1\nf\nf 1 2 3\n", chunk);
  ok(r.stats.skippedFaces === 3 && r.stats.triangles === 1, `face <3 verts skipped=${r.stats.skippedFaces}`);
  r = run(V3 + "f 1//5 2//5 3//5\n", chunk);
  ok(r.stats.skippedFaces === 1 && r.index.length === 0, "normal index out of range with no vn");
  r = run("", chunk);
  ok(r.position.length === 0 && r.index.length === 0 && r.groups.length === 0 && r.normal === null && r.stats.skippedFaces === 0, "empty file");
  r = run("v 1 2 3\nv 4 5 6\nv 7 8 9\n", chunk);
  ok(r.position.length === 0 && r.index.length === 0 && r.groups.length === 0 && r.stats.vertices === 3, "only v lines: no output vertices (unreferenced), 3 counted");
  r = run("\n\n# c\n   \r\n", chunk);
  ok(r.index.length === 0, "only blanks");
}
{
  const r = run("v 1e400 -1e400 1e-400\nv 1e39 1e-50 5e38\nv 3.4e38 1e308 1e-320\nf 1 2 3\n");
  ok(r.position[0] === Infinity && r.position[1] === -Infinity && r.position[2] === 0, "huge exponent -> +-Infinity / 0 like parseFloat");
  ok(r.position[3] === Infinity && r.position[4] === 0 && r.position[5] === Infinity, "1e39, 1e-50, 5e38 as float32");
  ok(r.position[6] === Math.fround(3.4e38) && r.position[7] === Infinity && r.position[8] === 0, "3.4e38/1e308/1e-320");
  const r2 = run("v 1e99999999999999999999 1e-99999999999999999999 0\nv 0 0 0\nv 1 1 1\nf 1 2 3\n");
  ok(r2.position[0] === Infinity && r2.position[1] === 0 && r2.stats.triangles === 1, "absurd exponent digits do not hang or throw");
  const r3 = run("v nan inf -inf\nv 0 0 0\nv 1 1 1\nf 1 2 3\n");
  console.log("INFO non-numeric tokens (nan/inf) parse to", [...r3.position.slice(0, 3)], "(parseFloat would give NaN/Infinity)");
}
// groups: usemtl back to earlier material merges into the first group
{
  const r = run(V3 + "v 1 1 0\nusemtl A\nf 1 2 3\nusemtl B\nf 1 3 4\nusemtl A\nf 2 3 4\n", 3);
  ok(r.groups.length === 2 && r.groups[0].name === "A" && r.groups[0].count === 6 && r.groups[1].name === "B" && r.groups[1].start === 6, "usemtl back to A merges");
  const r2 = run(V3 + "usemtl X\nusemtl Y\nf 1 2 3\n");
  ok(r2.groups.length === 1 && r2.groups[0].name === "Y", "empty material run dropped");
  const r3 = run(V3 + "f 1 2 3\nusemtl M\nf 3 2 1\n");
  ok(r3.groups.length === 2 && r3.groups[0].name === "", "faces before any usemtl form the \"\" group");
}
// parser reuse after end must not be silently valid
{
  const p = new ObjStreamParser(); p.push(enc.encode(V3)); p.end();
  let threw = false; try { p.push(enc.encode("v 1 1 1\n")); p.end(); } catch (e) { threw = true; }
  console.log("INFO push/end after end() " + (threw ? "throws" : "does not throw"));
}
// vertex w/o final newline at end & CR only line endings
{
  const r = run("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3", 1);
  ok(r.stats.triangles === 1, "no final newline");
  const r2 = run("v 0 0 0\rv 1 0 0\rv 0 1 0\rf 1 2 3\r");
  console.log("INFO bare-CR line endings: triangles=" + r2.stats.triangles + " (OBJ files with classic-Mac endings are not supported)");
}
// mixed vn => normals dropped with a warning (documented)
{
  const r = run("v 0 0 0\nv 1 0 0\nv 0 1 0\nvn 0 0 1\nf 1//1 2//1 3//1\nf 1 2 3\n", 2);
  ok(r.normal === null && r.warnings.some(w => /no vn/.test(w)), "partial vn -> normal null + warning");
}
// vertex with k vertices > 64 scratch growth
{
  let t = "", f = "f";
  for (let i = 0; i < 300; i++) { t += `v ${i} ${i % 7} 0\n`; f += " " + (i + 1); }
  const r = run(t + f + "\n", 11);
  ok(r.stats.triangles === 298, "300-gon -> 298 tris");
}
// ---------- targeted colour / uv contract checks
for (const chunk of [0, 1, 4]) {
  let r = run("v 0 0 0 1 0 0\nv 1 0 0 0 1 0 0.5\nv 0 1 0 0 0 1\nf 1 2 3\n", chunk);
  ok(r.color && [...r.color].join() === "1,0,0,0,1,0,0,0,1", `0..1 colours (${chunk}) ${r.color}`);
  r = run("v 0 0 0 255 0 0\nv 1 0 0 0 51 0\nv 0 1 0 0 0 1\nf 1 2 3\n", chunk);
  ok(r.color && near(r.color[0], 1) && near(r.color[4], 0.2) && near(r.color[8], 1 / 255), `0..255 colours scaled by 1/255 (${chunk}) ${r.color}`);
  r = run("v 0 0 0 0.2 0.4 0.6 1\nv 1 0 0 0.1 0.1 0.1 0.3\nv 0 1 0 0 0 0 0\nf 1 2 3\n", chunk);
  ok(r.color && near(r.color[0], 0.2) && near(r.color[2], 0.6) && r.color.length === 9, `alpha column ignored (${chunk})`);
  r = run("v 0 0 0 1\nv 1 0 0 1\nv 0 1 0 1\nf 1 2 3\n", chunk);
  ok(r.color === null, `v x y z w is not a colour (${chunk})`);
  r = run("v 0 0 0\nv 1 0 0 0.5 0.25 0.125\nv 0 1 0\nf 1 2 3\n", chunk);
  ok(r.color && [...r.color].join() === "1,1,1,0.5,0.25,0.125,1,1,1", `mixed coloured / plain v lines -> white (${chunk}) ${r.color}`);
  r = run("v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nvt 0.5 0.5\nf 1/1 2/2 3/3\nf 1/4 3/3 2/2\n", chunk);
  ok(r.uv && r.stats.outVertices === 4 && r.position.length === 12, `same v, different vt -> split (${chunk}) out=${r.stats.outVertices}`);
  r = run("v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nvn 0 0 1\nvn 0 1 0\nf 1/1/1 2/2/1 3/3/1\nf 1/1/2 2/2/2 3/3/2\nf 1/1/1 2/2/1 3/3/1\n", chunk);
  ok(r.stats.outVertices === 6 && r.normal && r.uv, `(v,vt,vn) key: same v+vt, different vn -> split; repeat -> shared (${chunk}) out=${r.stats.outVertices}`);
  r = run("v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nf 1/9 2/1 3/-5\nf 1/0 2 3\n", chunk);
  ok(r.stats.skippedFaces === 0 && r.stats.triangles === 2 && r.uv && r.warnings.some(w => /texture index/.test(w)), `bad vt index keeps face, warns (${chunk}) ${JSON.stringify(r.warnings)}`);
  r = run("v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nf 1/9 2/9 3/9\n", chunk);
  ok(r.uv === null && r.stats.triangles === 1, `all vt bad -> no uv (${chunk})`);
  r = run("v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0.25 0.75 0.5\nf 1/1 2/1 3/1\n", chunk);
  ok(r.uv && r.stats.outVertices === 3 && r.uv[0] === 0.25 && r.uv[1] === 0.75 && r.uv.length === 6, `vt w ignored (${chunk})`);
  r = run("v 0 0 0 0.5 0.5 0.5\nv 1 0 0 0.5 0.5 0.5\nv 0 1 0 0.5 0.5 0.5\nvt 0 0\nf 1/1 2 3\n", chunk);
  ok(r.color && r.uv && r.uv.length === 6 && r.uv[2] === 0 && r.uv[3] === 0, `uv + colour together, vt-less corners 0 0 (${chunk})`);
}
console.log("coverage", JSON.stringify(cov));
ok(cov.tris > 5000 && cov.withNormals > 500 && cov.multi > 500, "generator coverage is non-trivial");
ok(cov.uv > 300 && cov.color > 400 && cov.byte > 100 && cov.mixedCol > 100 && cov.badVt > 50 && cov.splitByVt > 50, "uv/colour generator coverage is non-trivial " + JSON.stringify(cov));
console.log(`objstream-validate diff: ${pass} passed, ${fail} failed`);
console.log(fail ? "RESULT FAIL" : "RESULT PASS");
process.exit(fail ? 1 : 0);
