// Tiny GLB reader for the normals tests: every triangle primitive's POSITION (float32 VEC3, any byteStride) and
// indices (u8/u16/u32, or null), as fresh typed arrays. Enough for the converter's output; not a glTF loader.
import { readFileSync } from "node:fs";

export function readGlb(path) {
  const buf = readFileSync(path), dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error(path + ": not a GLB");
  let off = 12, json = null, bin = null;
  while (off < buf.length) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true), body = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(body.toString("utf8"));
    else if (type === 0x004e4942) bin = body;
    off += 8 + len;
  }
  const view = i => {
    const a = json.accessors[i], bv = json.bufferViews[a.bufferView];
    return { a, start: (bv.byteOffset || 0) + (a.byteOffset || 0), stride: bv.byteStride || 0 };
  };
  const bdv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = [];
  for (const [mi, mesh] of json.meshes.entries()) {
    for (const [pi, prim] of mesh.primitives.entries()) {
      if ((prim.mode ?? 4) !== 4) continue;
      const p = view(prim.attributes.POSITION);
      if (p.a.componentType !== 5126 || p.a.type !== "VEC3") throw new Error("POSITION must be float32 VEC3");
      const stride = p.stride || 12, position = new Float32Array(p.a.count * 3);
      for (let v = 0; v < p.a.count; v++) for (let c = 0; c < 3; c++) position[3 * v + c] = bdv.getFloat32(p.start + v * stride + 4 * c, true);
      let index = null;
      if (prim.indices !== undefined) {
        const q = view(prim.indices), size = { 5121: 1, 5123: 2, 5125: 4 }[q.a.componentType];
        index = new Uint32Array(q.a.count);
        for (let i = 0; i < q.a.count; i++) {
          const at = q.start + i * (q.stride || size);
          index[i] = size === 4 ? bdv.getUint32(at, true) : size === 2 ? bdv.getUint16(at, true) : bdv.getUint8(at);
        }
      }
      out.push({ name: `${mesh.name ?? "mesh" + mi}/${pi}`, position, index });
    }
  }
  return out;
}
