// Optional bench on a real OBJ (not collected by pytest): OBJ_BENCH=/path/to/file.obj node tests/objstream/bench_real.mjs [chunkMB]
// Streams the file through ObjStreamParser and prints counts, parse time and peak memory as JSON.
import { createReadStream, statSync } from "node:fs";
import { ObjStreamParser } from "../../lib/objstream.js";

const file = process.env.OBJ_BENCH;
if (!file) { console.error("set OBJ_BENCH to an .obj path"); process.exit(2); }
const chunk = Math.round((+process.argv[2] || 4) * 1048576);
let peakRss = 0, peakAB = 0;
const sample = () => { const m = process.memoryUsage(); peakRss = Math.max(peakRss, m.rss); peakAB = Math.max(peakAB, m.arrayBuffers); };
const timer = setInterval(sample, 20);
const rssBefore = process.memoryUsage().rss;
const t0 = performance.now();
const p = new ObjStreamParser();
for await (const c of createReadStream(file, { highWaterMark: chunk })) { p.push(c); sample(); }
const out = p.end(); sample();
const ms = performance.now() - t0; clearInterval(timer);
const nOut = out.position.length / 3;
let bad = 0; for (let i = 0; i < out.index.length; i++) if (out.index[i] >= nOut) bad++;
let nan = 0; for (const x of out.position) if (!Number.isFinite(x)) nan++;
const mb = x => +(x / 1048576).toFixed(1);
console.log(JSON.stringify({ file, file_mb: mb(statSync(file).size), chunk_mb: mb(chunk), ...out.stats,
  materials: out.groups.map(g => g.name), has_normals: !!out.normal, has_uv: !!out.uv, has_color: !!out.color, mtllib: out.mtllib, warnings: out.warnings.length,
  bad_indices: bad, non_finite: nan, parse_ms: Math.round(ms), rss_before_mb: mb(rssBefore), peak_rss_mb: mb(peakRss),
  peak_arraybuffers_mb: mb(peakAB) }, null, 1));
