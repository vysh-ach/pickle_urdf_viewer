// Validator driver (read-only on the real meshes): parse each vertex-coloured file with lib/objstream.js, compare colours
// with an independent text scan; with --base also check base.obj counts. Usage: node real_colour_check.mjs <meshes dir> [--base]
import { readFileSync, readdirSync } from "node:fs";
import { ObjStreamParser } from "../../lib/objstream.js";
const dir = process.argv[2];
const zones = readdirSync(`${dir}/eef3_ep1`).filter(n => /^zone_\d.*\.obj$/.test(n)).sort().map(n => "eef3_ep1/" + n);
const files = [...zones, "eef3_ep1/eef_body.obj", "eef3_ep1/eef_shelf.obj", "no_six_dof/ft_root.obj"];
let fail = 0;
for (const f of files) {
  const buf = readFileSync(`${dir}/${f}`), text = buf.toString("utf8");
  const C = [], P = []; let mx = 0;
  for (const l of text.split("\n")) if (l.startsWith("v ")) { const t = l.trim().split(/\s+/); P.push(t.slice(1, 4).map(Number)); if (t.length >= 7) { const c = t.slice(4, 7).map(Number); C.push(c); mx = Math.max(mx, ...c); } else C.push(null); }
  const p = new ObjStreamParser(); for (let i = 0; i < buf.length; i += 65536) p.push(new Uint8Array(buf.buffer, buf.byteOffset + i, Math.min(65536, buf.length - i)));
  const r = p.end(), sc = mx > 1 ? 1 / 255 : 1;
  let bad = 0, coloured = C.filter(c => c).length, seenMin = 9, seenMax = -9;
  if (!r.color) { console.log(f, "NO COLOR ATTRIBUTE"); fail++; continue; }
  // each output vertex maps to a v; match by position (position is unique enough) via first-corner lookup
  const byPos = new Map(); P.forEach((q, i) => { const k = q.map(Math.fround).join(","); if (!byPos.has(k)) byPos.set(k, []); byPos.get(k).push(i); });
  for (let o = 0; o < r.position.length / 3; o++) {
    const cand = byPos.get([r.position[o * 3], r.position[o * 3 + 1], r.position[o * 3 + 2]].join(",")) || [];
    const okc = cand.some(i => { const c = C[i] || [1, 1, 1]; return [0, 1, 2].every(a => Math.abs(r.color[o * 3 + a] - c[a] * (C[i] ? sc : 1)) < 1e-6); });
    if (!okc) bad++;
    for (let a = 0; a < 3; a++) { seenMin = Math.min(seenMin, r.color[o * 3 + a]); seenMax = Math.max(seenMax, r.color[o * 3 + a]); }
  }
  console.log(`${f}: v=${P.length} coloured=${coloured} outVerts=${r.stats.outVertices} range ${seenMin.toFixed(4)}..${seenMax.toFixed(4)} colour0=${[...r.color.slice(0, 3)].map(x => x.toFixed(4))} mismatches=${bad} skipped=${r.stats.skippedFaces} uv=${!!r.uv}`);
  if (bad) fail++;
}
if (process.argv[3] === "--base") {
  const buf = readFileSync(`${dir}/base.obj`); const t0 = performance.now();
  const p = new ObjStreamParser(); for (let i = 0; i < buf.length; i += 1 << 20) p.push(new Uint8Array(buf.buffer, buf.byteOffset + i, Math.min(1 << 20, buf.length - i)));
  const r = p.end(); const ms = performance.now() - t0;
  console.log(`base.obj: vertices=${r.stats.vertices} triangles=${r.stats.triangles} outVerts=${r.stats.outVertices} color=${!!r.color} uv=${!!r.uv} ${ms.toFixed(0)} ms rssMB=${(process.memoryUsage().rss / 1048576).toFixed(0)}`);
  if (r.stats.vertices !== 1176269 || r.stats.triangles !== 2171491) fail++;
}
console.log(fail ? "RESULT FAIL" : "RESULT PASS");
process.exit(fail ? 1 : 0);
