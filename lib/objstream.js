// Streaming OBJ parser: bytes in, indexed typed arrays out. No per-line strings and no regex, so a 200 MB
// OBJ costs about its geometry in memory, not several copies of its text. Plain ES module without Node or DOM
// APIs: lib/obj-worker.js runs it in a Worker, index.html can run it on the main thread, tests/objstream/ under Node.
//
// Supported: v, vn, f (v, v/vt, v//vn, v/vt/vn, negative indices, polygons fan-triangulated), usemtl groups,
// mtllib names, comments, blank lines, CRLF and lines split across chunks. vt, o, g, s, l and p are ignored.
// Output vertices are deduplicated by (v, vn) pair in first-use order. Normals are output only when every face
// corner names a vn; otherwise `normal` is null and the caller computes them. A face with a bad index is skipped
// and reported in `warnings` (first MAX_WARNINGS) and `stats.skippedFaces`.
// end() returns { position: Float32Array, normal: Float32Array | null, index: Uint32Array,
//   groups: [{ name, start, count }] (one per usemtl name, ordered by first face; "" = before any usemtl; counts in
//   index entries), mtllib: [names], stats, warnings }. Working arrays grow by doubling; outputs are exact length.

const SP = 32, TAB = 9, LF = 10, CR = 13, HASH = 35, SLASH = 47, MINUS = 45, PLUS = 43, DOT = 46;
const MAX_WARNINGS = 20;
const P10 = []; for (let i = 0; i <= 22; i++) P10.push(Number("1e" + i));   // exact doubles

// ArrayBuffer.prototype.transfer (Chrome 114, Firefox 122, Safari 17.4, Node 22) shrinks or frees a buffer
// at once instead of leaving it to the next GC; older engines copy (trim) or wait for GC (release).
const trim = (buf, bytes) => (buf.transfer ? buf.transfer(bytes) : buf.slice(0, bytes));
const release = a => { if (a.buffer.transfer) a.buffer.transfer(0); };
const grow = (a, T) => { const b = new T(a.length * 2); b.set(a); return b; };   // release(a) here costs more time than it saves

class GrowF32 {   // growable xyz triples
  constructor(n) { this.a = new Float32Array(n); this.n = 0; }
  push3(x, y, z) {
    if (this.n + 3 > this.a.length) this.a = grow(this.a, Float32Array);
    const a = this.a; a[this.n] = x; a[this.n + 1] = y; a[this.n + 2] = z; this.n += 3;
  }
}
class GrowI32 {   // also used for indices (all values are >= -1 and < 2^31)
  constructor(n) { this.a = new Int32Array(n); this.n = 0; }
  push3(x, y, z) {
    if (this.n + 3 > this.a.length) this.a = grow(this.a, Int32Array);
    const a = this.a; a[this.n] = x; a[this.n + 1] = y; a[this.n + 2] = z; this.n += 3;
  }
}

function gather(out, src, V, field, n) {   // out[i] = src[V[3 i + field]] for xyz triples
  for (let i = 0, o = 0; i < n; i++, o += 3) {
    const k = V[o + field] * 3; out[o] = src[k]; out[o + 1] = src[k + 1]; out[o + 2] = src[k + 2];
  }
}

export class ObjStreamParser {
  constructor() {
    this.pos = new GrowF32(1 << 15); this.nrm = new GrowF32(1 << 15);
    this.verts = new GrowI32(1 << 15);    // per output vertex: [v, vn or -1, next vertex with the same v or -1]
    this.head = new Int32Array(1 << 13).fill(-1);   // per v: first output vertex using it
    this.idx = new GrowI32(1 << 15);    // triangle corners (output vertex numbers), all materials in file order
    this.runs = [{ name: "", start: 0 }];    // material runs in idx, one per usemtl
    this.cv = new Int32Array(64); this.cn = new Int32Array(64); this.ci = new Int32Array(64);   // face scratch
    this.carry = null; this.lines = 0; this.faces = 0; this.skipped = 0; this.withVn = 0; this.withoutVn = 0;
    this.mtllib = []; this.warnings = []; this.decoder = new TextDecoder();
    this.b = null; this.p = 0; this.e = 0;
  }
  usemtl(name) {
    const last = this.runs[this.runs.length - 1];
    if (last.start === this.idx.n) last.name = name; else this.runs.push({ name, start: this.idx.n });
  }
  warn(msg) { if (this.warnings.length < MAX_WARNINGS) this.warnings.push(`line ${this.lines}: ${msg}`); }

  push(chunk) {   // chunk: Uint8Array; only a partial last line is copied
    let s = 0, i = 0;
    const n = chunk.length;
    if (this.carry) {
      i = chunk.indexOf(LF); if (i < 0) i = n;
      const c = this.carry, buf = new Uint8Array(c.length + i);
      buf.set(c); buf.set(chunk.subarray(0, i), c.length);
      if (i === n) { this.carry = buf; return; }
      this.carry = null; this.line(buf, 0, buf.length); s = i + 1;
    }
    while ((i = chunk.indexOf(LF, s)) >= 0) { this.line(chunk, s, i); s = i + 1; }
    if (s < n) this.carry = chunk.slice(s);
  }

  end() {
    if (this.carry) { const c = this.carry; this.carry = null; this.line(c, 0, c.length); }
    const nOut = this.verts.n / 3, V = this.verts.a, P = this.pos.a, N = this.nrm.a;
    const hasNormals = this.withVn > 0 && this.withoutVn === 0;
    if (this.withVn > 0 && this.withoutVn > 0) {
      this.warnings.push(`${this.withoutVn} of ${this.withVn + this.withoutVn} face corners have no vn; normals ignored`);
    }
    const stats = { lines: this.lines, vertices: this.pos.n / 3, normals: this.nrm.n / 3, outVertices: nOut,
      faces: this.faces, triangles: this.idx.n / 3, skippedFaces: this.skipped };
    // Working arrays are released as soon as they are consumed, so peak memory stays near one copy of the mesh.
    let normal = null;
    if (hasNormals) { normal = new Float32Array(nOut * 3); gather(normal, N, V, 1, nOut); }
    release(N);
    const position = new Float32Array(nOut * 3); gather(position, P, V, 0, nOut);
    release(P); release(V); release(this.head);
    this.pos = this.nrm = this.verts = this.head = null;   // the parser is single-use
    const { index, groups } = this.groupRuns();
    this.idx = this.runs = null;
    return { position, normal, index, groups, mtllib: this.mtllib, stats, warnings: this.warnings };
  }
  groupRuns() {   // one { name, start, count } group per material, ordered by first face; copies runs only if needed
    const n = this.idx.n, runs = this.runs.map((r, i) => ({ ...r, count: (i + 1 < this.runs.length ? this.runs[i + 1].start : n) - r.start }))
      .filter(r => r.count > 0);
    const byName = new Map();
    for (const r of runs) { const l = byName.get(r.name); if (l) l.push(r); else byName.set(r.name, [r]); }
    const src = this.idx.a, groups = [];
    if (byName.size === runs.length) {
      for (const r of runs) groups.push({ name: r.name, start: r.start, count: r.count });
      return { index: new Uint32Array(trim(src.buffer, n * 4)), groups };
    }
    const index = new Uint32Array(n); let start = 0;
    for (const [name, list] of byName) {
      const s0 = start;
      for (const r of list) { index.set(src.subarray(r.start, r.start + r.count), start); start += r.count; }
      groups.push({ name, start: s0, count: start - s0 });
    }
    release(src);
    return { index, groups };
  }

  line(b, s, e) {   // one line b[s..e) without the LF
    this.lines++;
    while (s < e && (b[s] === SP || b[s] === TAB)) s++;
    if (e > s && b[e - 1] === CR) e--;
    if (e - s < 2) { if (e > s && b[s] === 102) this.badFace("face with 0 vertices"); return; }   // lone "f"
    const c0 = b[s], c1 = b[s + 1];
    this.b = b; this.e = e;
    if (c0 === 118) {   // v
      if (c1 === SP || c1 === TAB) { this.p = s + 2; this.pos.push3(this.num(), this.num(), this.num()); }
      else if (c1 === 110 && e - s > 2 && (b[s + 2] === SP || b[s + 2] === TAB)) {   // vn
        this.p = s + 3; this.nrm.push3(this.num(), this.num(), this.num());
      }
    } else if (c0 === 102 && (c1 === SP || c1 === TAB)) { this.p = s + 2; this.face(); }   // f
    else if (c0 === 117 && this.word(s, e, "usemtl")) this.usemtl(this.rest(s + 6, e));
    else if (c0 === 109 && this.word(s, e, "mtllib")) { const n = this.rest(s + 6, e); if (n) this.mtllib.push(n); }
  }
  word(s, e, w) {   // b[s..] starts with keyword w followed by whitespace or end of line
    const b = this.b, n = w.length;
    if (e - s < n) return false;
    for (let i = 0; i < n; i++) if (b[s + i] !== w.charCodeAt(i)) return false;
    return e - s === n || b[s + n] === SP || b[s + n] === TAB;
  }
  rest(s, e) { return this.decoder.decode(this.b.subarray(s, e)).trim(); }   // short keyword arguments only

  face() {
    const b = this.b, e = this.e, nv = this.pos.n / 3, nn = this.nrm.n / 3;
    let k = 0, p = this.p;
    for (;;) {
      while (p < e && (b[p] === SP || b[p] === TAB)) p++;
      if (p >= e || b[p] === HASH) break;
      if (k === this.cv.length) {
        this.cv = grow(this.cv, Int32Array); this.cn = grow(this.cn, Int32Array); this.ci = grow(this.ci, Int32Array);
      }
      this.p = p; const v = this.int(); p = this.p;
      const vi = v < 0 ? nv + v : v - 1;
      if (v === 0 || vi < 0 || vi >= nv) return this.badFace(v === 0 ? "bad vertex index" : `vertex index ${v} out of range (${nv} vertices)`);
      let ni = -1;
      if (p < e && b[p] === SLASH) {
        p++;
        while (p < e && ((b[p] >= 48 && b[p] <= 57) || b[p] === MINUS)) p++;   // vt, ignored
        if (p < e && b[p] === SLASH) {
          this.p = p + 1; const n = this.int(); p = this.p;
          ni = n < 0 ? nn + n : n - 1;
          if (n === 0 || ni < 0 || ni >= nn) return this.badFace(n === 0 ? "bad normal index" : `normal index ${n} out of range (${nn} normals)`);
        }
      }
      if (p < e && b[p] !== SP && b[p] !== TAB && b[p] !== HASH) return this.badFace("unexpected character in face");
      this.cv[k] = vi; this.cn[k] = ni; k++;
    }
    if (k < 3) return this.badFace(`face with ${k} vertices`);
    const ci = this.ci;
    for (let j = 0; j < k; j++) {
      if (this.cn[j] < 0) this.withoutVn++; else this.withVn++;
      ci[j] = this.vertex(this.cv[j], this.cn[j]);
    }
    const g = this.idx;
    for (let j = 1; j + 1 < k; j++) g.push3(ci[0], ci[j], ci[j + 1]);
    this.faces++;
  }
  badFace(msg) { this.skipped++; this.warn("face skipped, " + msg); }
  vertex(v, n) {   // output vertex for the (v, vn) pair, created on first use
    if (v >= this.head.length) {
      let len = this.head.length * 2; while (len <= v) len *= 2;
      const h = new Int32Array(len).fill(-1); h.set(this.head); this.head = h;
    }
    const V = this.verts.a;
    let i = this.head[v];
    while (i >= 0) { if (V[i * 3 + 1] === n) return i; i = V[i * 3 + 2]; }
    i = this.verts.n / 3; this.verts.push3(v, n, this.head[v]); this.head[v] = i;
    return i;
  }

  int() {   // optional '-' then digits at this.p; 0 when there are no digits (0 is never a valid OBJ index)
    const b = this.b, e = this.e; let p = this.p, neg = false, v = 0;
    if (p < e && b[p] === MINUS) { neg = true; p++; }
    while (p < e) { const c = b[p] - 48; if (c >>> 0 > 9) break; v = v * 10 + c; p++; }
    this.p = p; return neg ? -v : v;
  }
  num() {   // decimal float, 0 when missing. Up to 15 digits m is exact, so m / 10^k rounds like parseFloat
    const b = this.b, e = this.e; let p = this.p;
    while (p < e && (b[p] === SP || b[p] === TAB)) p++;
    const t0 = p;
    let neg = false, m = 0, nd = 0, scale = 0;
    if (p < e && b[p] === MINUS) { neg = true; p++; } else if (p < e && b[p] === PLUS) p++;
    let q = p;
    while (p < e) { const c = b[p] - 48; if (c >>> 0 > 9) break; m = m * 10 + c; p++; }
    nd = p - q;
    if (p < e && b[p] === DOT) {
      q = ++p;
      while (p < e) { const c = b[p] - 48; if (c >>> 0 > 9) break; m = m * 10 + c; p++; }
      scale = q - p; nd -= scale;
    }
    if (p < e && (b[p] === 101 || b[p] === 69)) {   // e / E
      p++; let en = false, ex = 0;
      if (p < e && b[p] === MINUS) { en = true; p++; } else if (p < e && b[p] === PLUS) p++;
      while (p < e) { const c = b[p] - 48; if (c >>> 0 > 9) break; ex = ex * 10 + c; p++; }
      scale += en ? -ex : ex;
    }
    let v;
    if (nd > 15) v = Math.abs(parseFloat(this.decoder.decode(b.subarray(t0, p))));   // rare: m is no longer exact
    else if (scale === 0) v = m;
    else if (scale < 0) v = -scale <= 22 ? m / P10[-scale] : m / Math.pow(10, -scale);
    else v = scale <= 22 ? m * P10[scale] : m * Math.pow(10, scale);
    while (p < e && b[p] !== SP && b[p] !== TAB) p++;   // skip anything else in this token
    this.p = p;
    return neg ? -v : v;
  }
}

// Parse a whole Uint8Array in one call (tests and small files).
export function parseObj(bytes) { const p = new ObjStreamParser(); p.push(bytes); return p.end(); }

// Parse a ReadableStream of Uint8Array chunks (Blob.stream(), fetch().body). onProgress(done, total) is called at
// most every intervalMs while reading; total is passed through as given (0 when unknown).
export async function parseObjStream(stream, total, onProgress, intervalMs = 100) {
  const parser = new ObjStreamParser(), reader = stream.getReader();
  let done = 0, last = performance.now();
  for (;;) {
    const { value, done: eof } = await reader.read();
    if (eof) break;
    parser.push(value); done += value.length;
    if (onProgress) { const now = performance.now(); if (now - last >= intervalMs) { last = now; onProgress(done, total); } }
  }
  return parser.end();
}
