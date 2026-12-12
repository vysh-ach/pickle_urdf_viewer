// Headless regression check: OBJ meshes built by index.html survive urdf-loader's loadMeshCb handling (no browser, no GPU).
// usage: node mesh_cb_test.mjs <index.html>
// urdf-loader 0.12.3 (URDFLoader.js, visual/collision mesh callback) does `if (obj instanceof THREE.Mesh) obj.material =
// material;`, so a bare Mesh loses its vertex colours, map_Kd texture and Kd colour. grey/shade/parseMtl/srgbToLinear/
// objMesh/cloneMesh are cut out of the page's module script and run with three r160 (tests/sensors/vendor) on the
// tests/fixtures/textured OBJs parsed by lib/objstream.js.
import { readFileSync } from "node:fs";
import * as THREE from "../sensors/vendor/three.module.js";
import { parseObj } from "../../lib/objstream.js";

const html = readFileSync(process.argv[2], "utf8");
let fails = 0, passes = 0;
const ok = (c, m) => { if (c) passes++; else { fails++; console.log("FAIL " + m); } };
const cut = (start, end = "\n}\n") => {
  const s = html.indexOf(start), e = html.indexOf(end, s);
  if (s < 0 || e < 0) { console.log("FAIL cannot locate " + start); process.exit(1); }
  return html.slice(s, e + end.length);
};
const src = [cut("const grey = "), cut("function shade("), cut("function parseMtl("), cut("function srgbToLinear("),
  cut("function objMesh("), cut("function cloneMesh(")].join("\n");
const page = new Function("THREE", "toCreasedNormals", src + "\nreturn { objMesh, cloneMesh, parseMtl };")(THREE, g => g);

const fx = n => readFileSync(new URL("../fixtures/textured/meshes/" + n, import.meta.url));
const urdfMaterial = new THREE.MeshPhongMaterial({ color: 0x777777 });
const urdfDone = obj => { if (obj instanceof THREE.Mesh) obj.material = urdfMaterial; return obj; };   // urdf-loader's rule
const meshesOf = o => { const out = []; o.traverse(x => { if (x.isMesh) out.push(x); }); return out; };

// vertex colours (vcolour_box.obj), through the file path (objMesh) and the cached/hosted path (cloneMesh)
for (const [tag, wrap] of [["objMesh", o => o], ["cloneMesh(objMesh)", o => page.cloneMesh(o)]]) {
  const obj = urdfDone(wrap(page.objMesh(parseObj(fx("vcolour_box.obj")), null, null)));
  const ms = meshesOf(obj), m = ms[0]?.material;
  ok(!(obj instanceof THREE.Mesh) && ms.length === 1, `${tag}: done() gets a non-Mesh holding one mesh`);
  ok(m && m !== urdfMaterial && m.vertexColors === true && m.color.getHex() === 0xffffff, `${tag}: vertexColors on a white material survive`);
  const c = ms[0]?.geometry.attributes.color;
  ok(c && c.itemSize === 3 && Math.abs(c.array[1] - Math.pow((0.5852 + 0.055) / 1.055, 2.4)) < 1e-6, `${tag}: color attribute holds the file's colours (linear)`);
}
// map_Kd texture and Kd (checker_box.obj + checker_box.mtl)
{
  const mtl = page.parseMtl(fx("checker_box.mtl").toString()), tex = new THREE.Texture();
  const r = parseObj(fx("checker_box.obj"));
  for (const [tag, wrap] of [["objMesh", o => o], ["cloneMesh(objMesh)", o => page.cloneMesh(o)]]) {
    const obj = urdfDone(wrap(page.objMesh(r, mtl, new Map([[mtl.get("checker").map, tex]]))));
    const ms = meshesOf(obj), m = ms[0]?.material;
    ok(m && m !== urdfMaterial && m.map === tex && !!ms[0].geometry.attributes.uv, `${tag}: map_Kd texture and UVs survive`);
  }
  const red = page.parseMtl("newmtl checker\nKd 1 0 0\n");
  const m = meshesOf(urdfDone(page.cloneMesh(page.objMesh(parseObj(fx("checker_box.obj")), red, null))))[0]?.material;
  ok(m && m !== urdfMaterial && m.color.r > 0.99 && m.color.g === 0 && m.map === null, "MTL Kd colour survives (no texture loaded -> Kd kept)");
}
// the rule itself: a bare Mesh would lose its material (guards the premise of this test)
{
  const bare = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true }));
  ok(urdfDone(bare).material === urdfMaterial, "urdf-loader rule replaces a bare Mesh's material");
}
console.log(`mesh_cb: ${passes} passed, ${fails} failed`);
console.log(fails ? "RESULT FAIL" : "RESULT PASS");
process.exit(fails ? 1 : 0);
