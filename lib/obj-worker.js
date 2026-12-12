// Module Worker: streams one OBJ (a File/Blob or a URL) through lib/objstream.js per job, or computes creased normals
// for one mesh through lib/creased-normals.js.
// in:  { id, source }   source is a Blob/File or an absolute URL string
//      { id, type: "normals", position, index, angle }   Float32Array, Uint32Array | null, radians (arrays transferred)
// out: { type: "ready" }                       (once, when the module has loaded)
//      { id, type: "progress", done, total }   (bytes; total is 0 when a URL has no Content-Length)
//      { id, type: "result", result }           (typed arrays transferred, see parseObj output in lib/objstream.js,
//                                                 or creasedNormals output in lib/creased-normals.js for a normals job)
//      { id, type: "error", message }
import { parseObjStream } from "./objstream.js";
import { creasedNormals } from "./creased-normals.js";

async function run(id, source) {
  let stream, total;
  if (typeof source === "string") {
    const r = await fetch(source);
    if (!r.ok) throw new Error(`${r.status} for ${source}`);
    total = +(r.headers.get("content-length") || 0); stream = r.body;
  } else { total = source.size; stream = source.stream(); }
  const result = await parseObjStream(stream, total, (done, t) => postMessage({ id, type: "progress", done, total: t }));
  const transfer = [result.position.buffer, result.index.buffer];
  for (const k of ["normal", "uv", "color"]) if (result[k]) transfer.push(result[k].buffer);
  postMessage({ id, type: "result", result }, transfer);
}

function normals(id, { position, index, angle }) {
  const result = creasedNormals(position, index, angle);
  postMessage({ id, type: "result", result }, [result.position.buffer, result.normal.buffer, result.index.buffer, result.source.buffer]);
}

self.onmessage = ev => {
  const { id, source } = ev.data;
  const fail = e => postMessage({ id, type: "error", message: (e && e.message) || String(e) });
  if (ev.data.type === "normals") { try { normals(id, ev.data); } catch (e) { fail(e); } return; }
  run(id, source).catch(fail);
};
postMessage({ type: "ready" });
