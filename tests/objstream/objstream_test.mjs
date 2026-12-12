// Headless checks of lib/objstream.js and lib/obj-worker.js (no browser, no GPU).
// usage: node objstream_test.mjs
// Every fixture is parsed by ObjStreamParser at chunk sizes 1, 7, 4096 and whole-file and compared with refParse below,
// an independent line/regex parser written for this test with the same output contract.
import { ObjStreamParser, parseObj, parseObjStream } from "../../lib/objstream.js";

let fails = 0, passes = 0;
const ok = (c, m) => { if (c) passes++; else { fails++; console.log("FAIL " + m); } };
const enc = new TextEncoder();

// ---------------------------------------------------------------- reference parser (strings, regex, Map)
const CORNER = /^(-?\d+)(?:\/(-?\d*)(?:\/(-?\d+))?)?$/;
function refParse(text) {
  const P = [], N = [], T = [], C = [], verts = new Map(), outP = [], outN = [], outT = [], outC = [], groups = new Map(), mtllib = [];
  let cur = "", skipped = 0, withVn = 0, withoutVn = 0, withVt = 0, withoutVt = 0, faces = 0, lines = 0, anyColor = false, colMax = 0;
  const all = text.split("\n");
  if (all.at(-1) === "") all.pop();   // a final LF ends the last line, it does not start another
  for (let line of all) {
    lines++;
    if (line.endsWith("\r")) line = line.slice(0, -1);
    line = line.replace(/^[ \t]+/, "");
    const t = line.split(/[ \t]+/).filter(Boolean);
    if (!t.length) continue;
    const xyz = () => [1, 2, 3].map(i => (t[i] === undefined ? 0 : parseFloat(t[i])));
    if (t[0] === "v") {
      P.push(xyz());
      const c = line.split("#")[0].split(/[ \t]+/).filter(Boolean).slice(4).map(parseFloat);
      if (c.length >= 3) { anyColor = true; C.push(c.slice(0, 3)); colMax = Math.max(colMax, ...c.slice(0, 3)); } else C.push(null);
    }
    else if (t[0] === "vn") N.push(xyz());
    else if (t[0] === "vt") T.push([1, 2].map(i => (t[i] === undefined ? 0 : parseFloat(t[i]))));
    else if (t[0] === "usemtl") cur = line.slice(6).trim();
    else if (t[0] === "mtllib") { const n = line.slice(6).trim(); if (n) mtllib.push(n); }
    else if (t[0] === "f") {
      const toks = line.split("#")[0].split(/[ \t]+/).filter(Boolean).slice(1);
      const corners = [];
      let bad = toks.length < 3;
      for (const tok of toks) {
        const m = CORNER.exec(tok);
        if (!m) { bad = true; break; }
        const v = +m[1], vi = v < 0 ? P.length + v : v - 1;
        if (v === 0 || vi < 0 || vi >= P.length) { bad = true; break; }
        let ni = -1, ti = -1;
        if (m[2] !== undefined && m[2] !== "") {
          const tt = +m[2]; ti = tt < 0 ? T.length + tt : tt - 1;
          if (!(tt !== 0 && ti >= 0 && ti < T.length)) ti = -1;   // bad vt: the face is kept without this UV
        }
        if (m[3] !== undefined) {
          const n = +m[3]; ni = n < 0 ? N.length + n : n - 1;
          if (n === 0 || ni < 0 || ni >= N.length) { bad = true; break; }
        }
        corners.push([vi, ti, ni]);
      }
      if (bad) { skipped++; continue; }
      faces++;
      const ids = corners.map(([vi, ti, ni]) => {
        if (ni < 0) withoutVn++; else withVn++;
        if (ti < 0) withoutVt++; else withVt++;
        const key = vi + "|" + ti + "|" + ni;
        if (!verts.has(key)) {
          verts.set(key, verts.size); outP.push(P[vi]); outN.push(ni < 0 ? null : N[ni]);
          outT.push(ti < 0 ? [0, 0] : T[ti]); outC.push(C[vi]);
        }
        return verts.get(key);
      });
      if (!groups.has(cur)) groups.set(cur, []);
      const g = groups.get(cur);
      for (let j = 1; j + 1 < ids.length; j++) g.push(ids[0], ids[j], ids[j + 1]);
    }
  }
  const index = [], gl = [];
  for (const [name, idx] of groups) { gl.push({ name, start: index.length, count: idx.length }); index.push(...idx); }
  const hasN = withVn > 0 && withoutVn === 0, sc = colMax > 1 ? 255 : 1;
  return { position: Float32Array.from(outP.flat()), normal: hasN ? Float32Array.from(outN.flat()) : null,
    uv: withVt > 0 ? Float32Array.from(outT.flat()) : null,
    color: anyColor ? Float32Array.from(outC.flatMap(c => (c ? c.map(x => x / sc) : [1, 1, 1]))) : null,
    index: Uint32Array.from(index), groups: gl, mtllib, skipped, faces, lines, vertices: P.length, normals: N.length, texcoords: T.length };
}

// ---------------------------------------------------------------- comparison
const sameArr = (a, b) => {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
};
function chunked(bytes, size) {
  const p = new ObjStreamParser();
  for (let i = 0; i < bytes.length; i += size) p.push(bytes.subarray(i, i + size));
  return p.end();
}
function check(name, text, extra) {
  const bytes = enc.encode(text), ref = refParse(text);
  for (const size of [1, 7, 4096, bytes.length || 1]) {
    const o = chunked(bytes, size), tag = `${name} chunk=${size}`;
    ok(o.position instanceof Float32Array && sameArr(o.position, ref.position), tag + " position");
    ok(sameArr(o.normal, ref.normal), tag + " normal");
    ok(sameArr(o.uv, ref.uv), tag + " uv");
    ok(sameArr(o.color, ref.color), tag + " color");
    ok(o.index instanceof Uint32Array && sameArr(o.index, ref.index), tag + " index");
    ok(JSON.stringify(o.groups) === JSON.stringify(ref.groups), tag + " groups " + JSON.stringify(o.groups) + " vs " + JSON.stringify(ref.groups));
    ok(JSON.stringify(o.mtllib) === JSON.stringify(ref.mtllib), tag + " mtllib");
    ok(o.stats.skippedFaces === ref.skipped && o.stats.faces === ref.faces, tag + ` skipped/faces ${o.stats.skippedFaces}/${o.stats.faces} vs ${ref.skipped}/${ref.faces}`);
    ok(o.stats.vertices === ref.vertices && o.stats.normals === ref.normals && o.stats.texcoords === ref.texcoords && o.stats.lines === ref.lines, tag + " stats counts");
    ok(o.stats.triangles === ref.index.length / 3 && o.stats.outVertices === ref.position.length / 3, tag + " stats tris/outVertices");
    ok(o.warnings.length >= Math.min(ref.skipped, 20), tag + " skipped faces are reported");
    for (let i = 0; i < o.index.length; i++) if (o.index[i] >= o.position.length / 3) { ok(false, tag + " index in range"); break; }
  }
  const whole = parseObj(bytes);
  if (extra) extra(whole, ref);
  return whole;
}

// ---------------------------------------------------------------- fixtures
const SQUARE = "v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\n";
check("triangle v", "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", o => {
  ok(sameArr(o.index, [0, 1, 2]) && o.normal === null && o.groups.length === 1 && o.groups[0].name === "", "triangle v exact");
});
check("v/vt", SQUARE + "vt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nf 1/1 2/2 3/3 4/4\n", o => {
  ok(sameArr(o.index, [0, 1, 2, 0, 2, 3]) && o.normal === null, "quad v/vt fan-triangulated");
  ok(sameArr(o.uv, [0, 0, 1, 0, 1, 1, 0, 1]) && o.color === null && o.stats.texcoords === 4, "quad v/vt gives its UVs");
});
check("vt dedupe (v, vt, vn)", SQUARE + "vt 0 0\nvt 1 0 0.5\nvt 0.25 0.75\nvn 0 0 1\n" +
  "f 1/1/1 2/2/1 3/3/1\nf 1/1/1 3/3/1 4/1/1\nf 1/2/1 2/2/1 3/1/1\nf -4/-3/-1 -3/-2/-1 -2/-1/-1\n", o => {
  // (v, vt) pairs: 1/1 2/2 3/3 4/1 1/2 3/1, the negative face reuses 1/1 2/2 3/3
  ok(o.position.length === 6 * 3 && o.uv.length === 12 && o.normal.length === 18, "same v with another vt is a new vertex");
  ok(sameArr(o.index, [0, 1, 2, 0, 2, 3, 4, 1, 5, 0, 1, 2]), "dedupe by (v, vt, vn) in first-use order");
  ok(o.uv[2] === 1 && o.uv[3] === 0 && o.uv[8] === 1 && o.uv[10] === 0 && o.uv[5] === 0.75, "vt w ignored, uv follows its vt");
});
check("vt on some faces only", SQUARE + "vt 0.5 0.5\nf 1 2 3\nf 1/1 3/1 4/1\n", o => {
  ok(o.position.length === 6 * 3 && sameArr(o.uv, [0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]) && sameArr(o.index, [0, 1, 2, 3, 4, 5]), "corners without vt get 0 0, v reused with vt is a new vertex");
  ok(o.warnings.some(w => /3 of 6 face corners have no vt/.test(w)), "missing vt is warned");
});
check("bad vt", SQUARE + "vt 0.5 0.25\nf 1/1 2/2 3/1\nf 1/0 2/1 3/1\nf 1/-2 2/1 3/1\nf 1/1 2/1 3/1\nf 1/1 2/ 3/\nf 1/1 2/1 9/1\n", o => {
  ok(o.stats.skippedFaces === 1 && o.stats.faces === 5 && o.warnings.filter(w => /texture index.*UV ignored/.test(w)).length === 3, "a bad vt index keeps the face and drops that UV");
  ok(o.uv[0] === 0.5 && o.uv[1] === 0.25 && o.uv[2] === 0 && o.uv[3] === 0, "corner with a bad vt is a (v, no vt) vertex with UV 0 0");
});
check("vertex colours 0..1", "v 0 0 0 0.3391 0.5852 0.4809\nv 1 0 0 1 0 0\nv 0 1 0 0 0 1 0.5\nv 1 1 1 0.1 0.2 0.3 # c\nf 1 2 3\nf 2 4 3\n", o => {
  ok(o.color && sameArr(o.color, Float32Array.from([0.3391, 0.5852, 0.4809, 1, 0, 0, 0, 0, 1, 0.1, 0.2, 0.3])), "v x y z r g b [a] gives per-vertex colours, alpha ignored");
});
check("vertex colours 0..255", "v 0 0 0 255 128 0\nv 1 0 0 0 0 0\nv 0 1 0 10 20 30\nf 1 2 3\n", o => {
  ok(sameArr(o.color, Float32Array.from([1, 128 / 255, 0, 0, 0, 0, 10 / 255, 20 / 255, 30 / 255])), "colours over 1 are scaled by 1/255");
});
check("partial colours", "v 0 0 0\nv 1 0 0 2\nv 0 1 0 0.5 0.5 0.5\nv 1 1 0 0.5 0.5\nf 1 2 3\nf 2 4 3\n", o => {
  ok(sameArr(o.color, Float32Array.from([1, 1, 1, 1, 1, 1, 0.5, 0.5, 0.5, 1, 1, 1])), "v x y z w and lines without colour are white, not scaled");
});
check("colours with vt/vn dedupe", "v 0 0 0 0 1 0\nv 1 0 0 0 1 0\nv 0 1 0 1 0 0\nvt 0 0\nvt 1 1\nvn 0 0 1\nf 1/1/1 2/1/1 3/2/1\nf 1/2/1 3/2/1 2/1/1\n", o => {
  ok(o.position.length === 4 * 3 && o.color.length === 12 && o.color[9] === 0 && o.color[10] === 1, "duplicated v keeps its colour");
});
check("v//vn", SQUARE + "vn 0 0 1\nvn 0 0 -1\nf 1//1 2//1 3//1\nf 1//2 3//2 4//2\n", o => {
  ok(o.position.length === 6 * 3 && o.normal && o.normal.length === 18, "v//vn: (v,vn) pairs deduplicated to 6 vertices");
  ok(sameArr(o.index, [0, 1, 2, 3, 4, 5]) && o.normal[2] === 1 && o.normal[17] === -1, "v//vn: normals follow their pair");
});
check("v/vt/vn", SQUARE + "vt 0 0\nvn 0 0 1\nf 1/1/1 2/1/1 3/1/1 4/1/1\n", o => {
  ok(o.position.length === 12 && sameArr(o.index, [0, 1, 2, 0, 2, 3]) && o.normal.every((x, i) => x === (i % 3 === 2 ? 1 : 0)), "v/vt/vn shared normal");
});
check("negative indices", SQUARE + "vn 0 0 1\nf -4//-1 -3//-1 -2//-1\nv 5 5 5\nf -5 -4 -1\n", o => {
  ok(o.stats.skippedFaces === 0 && o.stats.faces === 2, "negative indices resolve against the counts so far");
});
check("ngon", "v 0 0 0\nv 2 0 0\nv 3 1 0\nv 2 2 0\nv 0 2 0\nv -1 1 0\nf 1 2 3 4 5 6\n", o => {
  ok(sameArr(o.index, [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5]), "hexagon fan");
});
const BIG = Array.from({ length: 100 }, (_, i) => `v ${Math.cos(i / 16).toFixed(5)} ${Math.sin(i / 16).toFixed(5)} 0`).join("\n");
check("100-gon (scratch growth)", BIG + "\nf " + Array.from({ length: 100 }, (_, i) => i + 1).join(" ") + "\n", o => {
  ok(o.index.length === 98 * 3, "100-gon gives 98 triangles");
});
check("usemtl groups", "mtllib  my materials.mtl \n" + SQUARE + "f 1 2 3\nusemtl red\nf 1 3 4\nusemtl\tblue\nf 2 3 4\nusemtl red\nf 1 2 4\nusemtl unused\nusemtl blue\nf 1 2 3\n", o => {
  ok(JSON.stringify(o.groups.map(g => [g.name, g.count])) === JSON.stringify([["", 3], ["red", 6], ["blue", 6]]), "usemtl groups merged by name, first-face order, empty group dropped");
  ok(o.mtllib[0] === "my materials.mtl", "mtllib name reported");
});
check("CRLF", (SQUARE + "vn 0 0 1\nusemtl a\nf 1//1 2//1 3//1 4//1\n").replace(/\n/g, "\r\n"), o => {
  ok(o.groups[0]?.name === "a" && o.normal && o.normal[2] === 1 && o.stats.skippedFaces === 0, "CRLF stripped from numbers and names");
});
check("comments/blank/whitespace", "# header\n\n   \n\t# indented comment\n  v 0 0 0 # trailing\n\tv 1 0 0\nv\t0\t1\t0\n\no obj\ng grp\ns 1\nf 1 2 3 # comment\nf 1 2 3#c\nl 1 2\np 1\n# end", o => {
  ok(o.stats.faces === 2 && o.position[7] === 1, "comments, blank lines, tabs and unknown keywords");
});
check("no trailing newline", SQUARE + "f 1 2 3", o => ok(o.index.length === 3, "last line without LF is parsed"));
check("numbers", "v 1e2 -2.5E-3 +3\nv .5 -.25 5.\nv 0.000001 123456789.123 -0\nv 1.23456789012345678 1e-30 7E+3\nv 3.4028235e38 1e40 -1e-50\nf 1 2 3\nf 3 4 5\n", o => {
  ok(o.position[0] === 100 && o.position[1] === Math.fround(-0.0025) && o.position[2] === 3, "exponents and signs");
  ok(o.position[3] === 0.5 && o.position[4] === -0.25 && o.position[5] === 5, "leading/trailing dot");
});
check("utf-8 material name", SQUARE + "usemtl Métal_ß\nf 1 2 3\n", o => ok(o.groups[0]?.name === "Métal_ß", "UTF-8 names decoded even when split byte by byte"));
check("malformed faces", SQUARE + "vn 0 0 1\n" + [
  "f 0 1 2", "f 1 2 9", "f -9 1 2", "f 1 2", "f a b c", "f 1 2 3x", "f 1//5 2//1 3//1", "f 1// 2// 3//", "f 1//0 2//1 3//1",
  "f +1 2 3", "f", "f 1 2 3",
].join("\n") + "\n", o => {
  ok(o.stats.skippedFaces === 11 && o.stats.faces === 1 && o.index.length === 3, `bad faces skipped (${o.stats.skippedFaces})`);
  ok(o.warnings.length === 11 && o.warnings.every(w => /^line \d+: face skipped/.test(w)), "each skipped face has a line-numbered warning");
  ok(/line 6: face skipped, bad vertex index/.test(o.warnings[0]) && /out of range/.test(o.warnings[1]), "warning text names the problem");
});
check("mixed vn", SQUARE + "vn 0 0 1\nf 1//1 2//1 3//1\nf 1 3 4\n", o => {
  ok(o.normal === null && o.warnings.some(w => /no vn; normals ignored/.test(w)), "mixed vn: no normals, warned");
});
check("empty", "", o => ok(o.index.length === 0 && o.position.length === 0 && o.groups.length === 0, "empty file"));
check("only vertices", SQUARE, o => ok(o.index.length === 0 && o.position.length === 0, "vertices without faces give no output vertices"));

// many warnings are capped
{
  const o = parseObj(enc.encode(SQUARE + "f 9 9 9\n".repeat(50)));
  ok(o.stats.skippedFaces === 50 && o.warnings.length === 20, "warnings capped at 20, count kept");
}

// ---------------------------------------------------------------- seeded random fixture (all syntaxes mixed)
function rng(seed) { return () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; }; }
function randomObj(seed, withNormals) {
  const r = rng(seed), out = ["# random " + seed, "mtllib rand.mtl"];
  let nv = 0, nn = 0, nt = 0;
  if (withNormals) { out.push("vn 0 0 1"); nn++; }   // so every face can name a vn
  const colours = seed % 2 === 1, c255 = seed === 3;
  const num = () => { const x = (r() - 0.5) * 10 ** Math.floor(r() * 6 - 2); const f = r(); return f < 0.1 ? x.toExponential(4) : f < 0.2 ? x.toFixed(0) : x.toFixed(1 + Math.floor(r() * 6)); };
  for (let i = 0; i < 3000; i++) {
    const k = r();
    if (k < 0.3 || nv < 4) {
      const col = !colours ? "" : c255 ? ` ${Math.floor(r() * 256)} ${Math.floor(r() * 256)} ${Math.floor(r() * 256)}` : r() < 0.9 ? ` ${r().toFixed(4)} ${r().toFixed(4)} ${r().toFixed(4)}` + (r() < 0.2 ? " 1" : "") : "";
      out.push(`v ${num()} ${num()} ${num()}${col}`); nv++;
    }
    else if (k < 0.45) { out.push(`vn ${num()} ${num()} ${num()}`); nn++; }
    else if (k < 0.5 || nt < 1) { out.push(`vt ${r().toFixed(3)} ${r().toFixed(3)}` + (r() < 0.2 ? " 0" : "")); nt++; }
    else if (k < 0.53) out.push("usemtl m" + Math.floor(r() * 4));
    else if (k < 0.55) out.push(r() < 0.5 ? "" : "# c " + i);
    else {
      const n = 3 + Math.floor(r() * 4), cs = [];
      for (let j = 0; j < n; j++) {
        const neg = r() < 0.3, vi = 1 + Math.floor(r() * nv), v = neg ? vi - nv - 1 : vi;
        const useN = withNormals && nn > 0, ni = 1 + Math.floor(r() * Math.max(nn, 1)), vn = r() < 0.3 ? ni - nn - 1 : ni;
        const form = Math.floor(r() * 2);
        const ti = 1 + Math.floor(r() * nt), vt = r() < 0.3 ? ti - nt - 1 : ti;
        cs.push(!useN ? (form ? `${v}/${vt}` : `${v}`) : form ? `${v}/${vt}/${vn}` : `${v}//${vn}`);
      }
      if (r() < 0.02) cs[0] = "0";   // occasional malformed face
      out.push((r() < 0.5 ? "f " : "f\t") + cs.join(r() < 0.8 ? " " : "  "));
    }
  }
  return out.join(r() < 0.5 ? "\n" : "\r\n");
}
for (const [seed, n] of [[1, true], [2, false], [3, true], [4, false]]) {
  check(`random seed=${seed} normals=${n}`, randomObj(seed, n), (o, ref) => ok(ref.faces > 100, `random seed=${seed} has faces (${ref.faces})`));
}
// the vn-bearing random fixtures only keep normals if no face lacks vn; make sure the dedupe path is exercised
{
  const o = parseObj(enc.encode(randomObj(1, true)));
  ok(o.normal !== null && o.position.length / 3 > o.stats.vertices, "random fixture with vn exercises (v, vn) dedupe");
  ok(o.uv !== null && o.color !== null, "random fixture has UVs and colours");
  const o3 = parseObj(enc.encode(randomObj(3, true)));
  ok(o3.color !== null && o3.color.every(x => x >= 0 && x <= 1) && o3.color.some(x => x > 0 && x < 1), "0..255 random colours scaled into 0..1");
}

// ---------------------------------------------------------------- tests/fixtures/textured (used by drop_gputest.py)
{
  const { readFileSync } = await import("node:fs");
  const fx = n => readFileSync(new URL("../fixtures/textured/meshes/" + n, import.meta.url));
  const t = check("fixture checker_box.obj", fx("checker_box.obj").toString());
  ok(t.uv && t.uv.length === t.position.length / 3 * 2 && t.color === null && t.mtllib[0] === "checker_box.mtl" && t.groups[0].name === "checker" && t.index.length === 36,
    "fixture checker_box: 12 triangles with UVs, mtllib and usemtl checker");
  const c = check("fixture vcolour_box.obj", fx("vcolour_box.obj").toString());
  ok(c.color && c.uv === null && c.color[1] === Math.fround(0.5852) && c.color.some((x, i) => i % 3 === 0 && x === Math.fround(0.9)), "fixture vcolour_box: green and red vertex colours");
}

// ---------------------------------------------------------------- parseObjStream (ReadableStream + progress)
{
  const bytes = enc.encode(randomObj(5, true));
  const stream = new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 1000) c.enqueue(bytes.slice(i, i + 1000)); c.close(); } });
  const seen = [];
  const o = await parseObjStream(stream, bytes.length, (d, t) => seen.push([d, t]), 0);
  const w = parseObj(bytes);
  ok(sameArr(o.index, w.index) && sameArr(o.position, w.position) && sameArr(o.normal, w.normal) && sameArr(o.uv, w.uv) && sameArr(o.color, w.color), "parseObjStream equals parseObj");
  ok(seen.length > 0 && seen.every(([d, t]) => d <= t && t === bytes.length) && seen.at(-1)[0] <= bytes.length, "progress reports bytes done of total");
}

// ---------------------------------------------------------------- worker module under a fake Worker global
{
  const posted = [];
  globalThis.self = globalThis;
  globalThis.postMessage = (m, transfer) => posted.push({ m, transfer });
  await import("../../lib/obj-worker.js");
  ok(posted.length === 1 && posted[0].m.type === "ready", "worker posts ready on load");
  const text = SQUARE + "vn 0 0 1\nusemtl a\nf 1//1 2//1 3//1 4//1\n";
  self.onmessage({ data: { id: 7, source: new Blob([text]) } });
  for (let i = 0; i < 50 && posted.length < 2; i++) await new Promise(r => setTimeout(r, 10));
  const res = posted.find(p => p.m.type === "result");
  ok(res && res.m.id === 7 && res.m.result.index.length === 6 && res.m.result.groups[0].name === "a", "worker parses a Blob and posts the result");
  ok(res && res.transfer.length === 3 && res.transfer.includes(res.m.result.position.buffer) && res.transfer.includes(res.m.result.normal.buffer), "result typed arrays are transferred");
  self.onmessage({ data: { id: 9, source: new Blob(["v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nvt 0 0\nf 1/1 2/1 3/1\n"]) } });
  for (let i = 0; i < 50 && !posted.some(p => p.m.id === 9); i++) await new Promise(r => setTimeout(r, 10));
  const res9 = posted.find(p => p.m.id === 9);
  ok(res9 && res9.m.type === "result" && res9.transfer.length === 4 && res9.transfer.includes(res9.m.result.color.buffer) && res9.transfer.includes(res9.m.result.uv.buffer), "colour and uv arrays are transferred");
  const before = posted.length;
  self.onmessage({ data: { id: 8, source: "http://127.0.0.1:9/none.obj" } });
  for (let i = 0; i < 300 && posted.length === before; i++) await new Promise(r => setTimeout(r, 10));
  const err = posted.slice(before).find(p => p.m.id === 8);
  ok(err && err.m.type === "error" && typeof err.m.message === "string", "worker reports a failed URL fetch as an error message");
}

console.log(`objstream: ${passes} passed, ${fails} failed`);
console.log(fails ? "RESULT FAIL" : "RESULT PASS");
process.exit(fails ? 1 : 0);
