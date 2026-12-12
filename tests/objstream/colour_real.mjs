// Real-file check of OBJ vertex colours (read-only input): node colour_real.mjs [meshes dir]
// Parses the 8 vertex-coloured meshes of the raw pfc_t105_cad_arm folder with lib/objstream.js and checks that every
// output vertex carries the r g b written on its own v line (matched by position, read independently with split()).
// Exits 3 with "SKIP" when the folder is absent.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseObj } from "../../lib/objstream.js";

const dir = process.argv[2] || process.env.T105_MESHES || "/home/vyshnav/Documents/EP2_pfc/pfc_t105_cad_arm/pfc_t105_cad_arm/meshes";
if (!existsSync(join(dir, "eef3_ep1"))) { console.log("SKIP no t105 meshes at " + dir); process.exit(3); }
const files = [...readdirSync(join(dir, "eef3_ep1")).filter(f => /^zone_.*\.obj$/.test(f)).map(f => "eef3_ep1/" + f),
  "eef3_ep1/eef_body.obj", "eef3_ep1/eef_shelf.obj", "no_six_dof/ft_root.obj"];
let fails = 0, passes = 0;
const ok = (c, m) => { if (c) passes++; else { fails++; console.log("FAIL " + m); } };
const f32 = Math.fround, key = (a, i) => `${a[i]},${a[i + 1]},${a[i + 2]}`;
ok(files.length === 8, `8 vertex-coloured files (${files.length})`);
for (const rel of files) {
  const bytes = readFileSync(join(dir, rel)), want = new Map(), distinct = new Set();
  for (const line of bytes.toString("utf8").split("\n")) {
    const t = line.trim().split(/\s+/);
    if (t[0] !== "v" || t.length < 7) continue;
    const p = t.slice(1, 4).map(x => f32(parseFloat(x))), c = t.slice(4, 7).map(x => f32(parseFloat(x)));
    want.set(key(p, 0), key(c, 0)); distinct.add(t.slice(4, 7).join(" "));
  }
  const o = parseObj(bytes), n = o.position.length / 3;
  let bad = 0;
  if (o.color) for (let i = 0; i < n; i++) if (want.get(key(o.position, 3 * i)) !== key(o.color, 3 * i)) bad++;
  ok(o.color instanceof Float32Array && o.color.length === o.position.length, `${rel}: color attribute present`);
  ok(want.size > 0 && bad === 0 && n > 0, `${rel}: ${n - bad}/${n} vertex colours equal the file's values`);
  console.log(JSON.stringify({ file: rel, out_vertices: n, triangles: o.index.length / 3, colours: [...distinct].slice(0, 4) }));
}
console.log(`colour_real: ${passes} passed, ${fails} failed`);
console.log(fails ? "RESULT FAIL" : "RESULT PASS");
process.exit(fails ? 1 : 0);
