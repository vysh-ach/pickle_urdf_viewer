// Module Worker: streams one OBJ (a File/Blob or a URL) through lib/objstream.js per job.
// in:  { id, source }   source is a Blob/File or an absolute URL string
// out: { type: "ready" }                       (once, when the module has loaded)
//      { id, type: "progress", done, total }   (bytes; total is 0 when a URL has no Content-Length)
//      { id, type: "result", result }           (typed arrays transferred, see parseObj output in lib/objstream.js)
//      { id, type: "error", message }
import { parseObjStream } from "./objstream.js";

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

self.onmessage = ev => {
  const { id, source } = ev.data;
  run(id, source).catch(e => postMessage({ id, type: "error", message: (e && e.message) || String(e) }));
};
postMessage({ type: "ready" });
