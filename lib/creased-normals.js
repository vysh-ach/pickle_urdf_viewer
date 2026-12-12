// Creased normals for a triangle mesh: the same per-corner normals as three r160's
// BufferGeometryUtils.toCreasedNormals(geometry, creaseAngle), without expanding the mesh to one vertex per corner,
// without string keys and without a Vector3 per face, so a 2M-triangle mesh takes about a second instead of ~40.
// Plain ES module without Node or DOM APIs: lib/obj-worker.js runs it in a Worker, index.html can run it on the main
// thread, tests/normals/ under Node.
//
// three's rule, kept exactly: corners whose positions truncate to the same integers after * (1 + 1e-10) * 100 share a
// cell; a corner's normal is the normalised sum of the unit face normals (cross(c - b, a - b)) of every corner in its
// cell whose face normal has a dot product > cos(creaseAngle) with its own face normal (its own face included).
// Degenerate faces have a zero face normal and, at angles under 90 degrees, a zero corner normal, as in three.
//
// creasedNormals(position: Float32Array xyz, index: Uint32Array | null (triangles), creaseAngle in radians)
//   -> { position: Float32Array, normal: Float32Array, index: Uint32Array, source: Uint32Array }
// The output is indexed: each input vertex is split once per distinct normal its corners get. index keeps the input's
// triangle order (so geometry groups stay valid); source[i] is the input vertex of output vertex i, for carrying other
// attributes (uv, colour, ...) over. A trailing partial triangle is ignored, as three does.
//
// Cost: three compares every corner of a cell with every other one, which is quadratic in the corners per cell (a 1 cm
// cell of dense CAD can hold 20 000). Here a cell's corners are first reduced to their distinct face normals (with
// counts); small cells are then summed pair by pair, large ones through direction buckets: a bucket that lies wholly
// inside (or outside) a query's crease cone is added (or skipped) as a whole, only boundary buckets are tested member
// by member, with the same dot product and comparison as three.

const HASH_MUL = (1 + 1e-10) * 1e2;   // three's hashMultiplier
const BRUTE = 48;                     // cells with at most this many distinct face normals are summed pair by pair
const SLACK = 1e-6;                   // radians added to bucket radii so rounding never decides a whole-bucket test

const pow2 = n => { let c = 16; while (c < n) c *= 2; return c; };
const mix = (x, y, z) => { let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(z, 0xc2b2ae3d); h ^= h >>> 15; return Math.imul(h, 0x2c1b3c6d) ^ (h >>> 12); };

export function creasedNormals(position, index, creaseAngle = Math.PI / 3) {
  const nv = (position.length / 3) | 0;
  let idx = index;
  if (!idx) { idx = new Uint32Array(nv - nv % 3); for (let i = 0; i < idx.length; i++) idx[i] = i; }
  const nc = idx.length - idx.length % 3, nf = nc / 3, cosA = Math.cos(creaseAngle);

  // ---- cell of every vertex (three's hash, as integers in an open-addressing table)
  const vcell = new Int32Array(nv);
  let ncell = 0;
  {
    const cap = pow2(nv * 2), mask = cap - 1, keys = new Int32Array(cap * 3), ids = new Int32Array(cap).fill(-1);
    for (let v = 0; v < nv; v++) {
      const x = ~~(position[3 * v] * HASH_MUL), y = ~~(position[3 * v + 1] * HASH_MUL), z = ~~(position[3 * v + 2] * HASH_MUL);
      let h = mix(x, y, z) & mask;
      for (;;) {
        const c = ids[h];
        if (c < 0) { ids[h] = ncell; keys[3 * h] = x; keys[3 * h + 1] = y; keys[3 * h + 2] = z; vcell[v] = ncell++; break; }
        if (keys[3 * h] === x && keys[3 * h + 1] === y && keys[3 * h + 2] === z) { vcell[v] = c; break; }
        h = (h + 1) & mask;
      }
    }
  }

  // ---- unit face normals, computed exactly as three does (doubles, cross(c - b, a - b), divide by length || 1)
  const fn = new Float64Array(nf * 3);
  for (let f = 0; f < nf; f++) {
    const a = 3 * idx[3 * f], b = 3 * idx[3 * f + 1], c = 3 * idx[3 * f + 2];
    const bx = position[b], by = position[b + 1], bz = position[b + 2];
    const ux = position[c] - bx, uy = position[c + 1] - by, uz = position[c + 2] - bz;
    const wx = position[a] - bx, wy = position[a + 1] - by, wz = position[a + 2] - bz;
    const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
    const s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    fn[3 * f] = x * s; fn[3 * f + 1] = y * s; fn[3 * f + 2] = z * s;
  }

  // ---- corners grouped by cell
  const cstart = new Int32Array(ncell + 1);
  for (let k = 0; k < nc; k++) cstart[vcell[idx[k]] + 1]++;
  let maxn = 0;
  for (let c = 0; c < ncell; c++) { if (cstart[c + 1] > maxn) maxn = cstart[c + 1]; cstart[c + 1] += cstart[c]; }
  const corners = new Int32Array(nc);
  { const at = cstart.slice(0, ncell); for (let k = 0; k < nc; k++) corners[at[vcell[idx[k]]]++] = k; }

  // ---- per cell: distinct face normals -> crease sums -> distinct results (result id per corner)
  const cornerR = new Int32Array(nc);
  let rn = new Float32Array(Math.max(48, nv * 3)), nr = 0;   // result normals, grown by doubling
  const lu = new Int32Array(maxn);                            // corner (in cell order) -> local distinct normal
  const ux = new Float64Array(maxn), uy = new Float64Array(maxn), uz = new Float64Array(maxn), um = new Float64Array(maxn);
  const sum = new Float64Array(maxn * 3), lr = new Int32Array(maxn);
  const tcap = pow2(maxn * 2), tmask = tcap - 1, tstamp = new Int32Array(tcap), tval = new Int32Array(tcap);
  let stamp = 0;
  const big = new Bucketed(maxn);
  for (let c = 0; c < ncell; c++) {
    const s0 = cstart[c], n = cstart[c + 1] - s0;
    // distinct face normals (exact equality) with their corner counts
    let U = 0;
    stamp++;
    for (let i = 0; i < n; i++) {
      const f3 = 3 * ((corners[s0 + i] / 3) | 0), x = fn[f3], y = fn[f3 + 1], z = fn[f3 + 2];
      let u = -1;
      if (n <= 16) { for (let j = 0; j < U; j++) if (ux[j] === x && uy[j] === y && uz[j] === z) { u = j; break; } }
      else {
        let h = mix((x * 1e6) | 0, (y * 1e6) | 0, (z * 1e6) | 0) & tmask;
        while (tstamp[h] === stamp) { const j = tval[h]; if (ux[j] === x && uy[j] === y && uz[j] === z) { u = j; break; } h = (h + 1) & tmask; }
        if (u < 0) { tstamp[h] = stamp; tval[h] = U; }
      }
      if (u < 0) { u = U++; ux[u] = x; uy[u] = y; uz[u] = z; um[u] = 0; }
      um[u]++; lu[i] = u;
    }
    // crease sums
    if (U <= BRUTE) {
      for (let i = 0; i < U; i++) {
        const qx = ux[i], qy = uy[i], qz = uz[i];
        let sx = 0, sy = 0, sz = 0;
        for (let j = 0; j < U; j++) {
          if (qx * ux[j] + qy * uy[j] + qz * uz[j] > cosA) { const m = um[j]; sx += m * ux[j]; sy += m * uy[j]; sz += m * uz[j]; }
        }
        sum[3 * i] = sx; sum[3 * i + 1] = sy; sum[3 * i + 2] = sz;
      }
    } else big.sums(U, ux, uy, uz, um, creaseAngle, cosA, sum);
    // normalise (three: divide by length || 1, stored as float32) and give equal results one id
    stamp++;
    for (let i = 0; i < U; i++) {
      const sx = sum[3 * i], sy = sum[3 * i + 1], sz = sum[3 * i + 2], s = 1 / (Math.sqrt(sx * sx + sy * sy + sz * sz) || 1);
      const x = Math.fround(sx * s), y = Math.fround(sy * s), z = Math.fround(sz * s);
      let r = -1, h = mix((x * 1e6) | 0, (y * 1e6) | 0, (z * 1e6) | 0) & tmask;
      while (tstamp[h] === stamp) { const j = tval[h]; if (rn[3 * j] === x && rn[3 * j + 1] === y && rn[3 * j + 2] === z) { r = j; break; } h = (h + 1) & tmask; }
      if (r < 0) {
        r = nr++; tstamp[h] = stamp; tval[h] = r;
        if (3 * nr > rn.length) { const g = new Float32Array(rn.length * 2); g.set(rn); rn = g; }
        rn[3 * r] = x; rn[3 * r + 1] = y; rn[3 * r + 2] = z;
      }
      lr[i] = r;
    }
    for (let i = 0; i < n; i++) cornerR[corners[s0 + i]] = lr[lu[i]];
  }

  // ---- output vertices: one per (input vertex, result id), in input vertex order
  const vstart = new Int32Array(nv + 1);
  for (let k = 0; k < nc; k++) vstart[idx[k] + 1]++;
  for (let v = 0; v < nv; v++) vstart[v + 1] += vstart[v];
  { const at = vstart.slice(0, nv); for (let k = 0; k < nc; k++) corners[at[idx[k]]++] = k; }   // reuse: corners by vertex
  const outIndex = new Uint32Array(nc), src = new Uint32Array(nc), orid = new Int32Array(nc);
  const seen = new Int32Array(nr).fill(-1), oid = new Int32Array(nr);
  let no = 0;
  for (let v = 0; v < nv; v++) {
    for (let i = vstart[v]; i < vstart[v + 1]; i++) {
      const k = corners[i], r = cornerR[k];
      if (seen[r] !== v) { seen[r] = v; oid[r] = no; src[no] = v; orid[no] = r; no++; }
      outIndex[k] = oid[r];
    }
  }
  const outPos = new Float32Array(no * 3), outNrm = new Float32Array(no * 3);
  for (let o = 0; o < no; o++) {
    const p = 3 * src[o], r = 3 * orid[o];
    outPos[3 * o] = position[p]; outPos[3 * o + 1] = position[p + 1]; outPos[3 * o + 2] = position[p + 2];
    outNrm[3 * o] = rn[r]; outNrm[3 * o + 1] = rn[r + 1]; outNrm[3 * o + 2] = rn[r + 2];
  }
  return { position: outPos, normal: outNrm, index: outIndex, source: src.slice(0, no) };
}

// Crease sums for one large cell. The distinct unit normals are put in a G x G x G grid of direction buckets; each
// bucket has its sum, a centre direction and an angular radius (largest angle of a member from the centre, + SLACK).
// Bucket against bucket: if their centres are within angle - both radii (beyond angle + both radii) every member of
// one is inside (outside) the crease cone of every member of the other. The remaining buckets are tested per query
// the same way with the query's own direction, and only buckets the cone boundary crosses are tested member by member.
class Bucketed {
  constructor(max) {
    this.G = 0; this.cell = null;
    this.key = new Int32Array(max); this.order = new Int32Array(max);
    this.bx = null;   // bucket arrays, sized on first use per grid size
    this.mixed = new Int32Array(0);
  }
  grid(G) {
    if (this.G === G) return;
    const n = G * G * G;
    this.G = G; this.cell = new Int32Array(n).fill(-1);
    this.start = new Int32Array(n + 1); this.sx = new Float64Array(n); this.sy = new Float64Array(n); this.sz = new Float64Array(n);
    this.cx = new Float64Array(n); this.cy = new Float64Array(n); this.cz = new Float64Array(n);
    this.cin = new Float64Array(n); this.cout = new Float64Array(n); this.used = new Int32Array(n);
    if (this.mixed.length < n) this.mixed = new Int32Array(n);
  }
  sums(U, ux, uy, uz, um, angle, cosA, out) {
    const G = U > 2000 ? 16 : U > 400 ? 12 : 8;
    this.grid(G);
    const { key, order, cell, start, sx, sy, sz, cx, cy, cz, cin, cout, used, mixed } = this;
    // bucket of each member; zero normals (degenerate faces) take part in no sum
    let K = 0, zero = 0;
    for (let i = 0; i < U; i++) {
      const x = ux[i], y = uy[i], z = uz[i];
      if (x === 0 && y === 0 && z === 0) { key[i] = -1; zero++; continue; }
      const g = (Math.min(G - 1, ((x + 1) * G / 2) | 0) * G + Math.min(G - 1, ((y + 1) * G / 2) | 0)) * G + Math.min(G - 1, ((z + 1) * G / 2) | 0);
      if (cell[g] < 0) { cell[g] = K; used[K] = g; start[K + 1] = 0; K++; }
      key[i] = cell[g]; start[cell[g] + 1]++;
    }
    start[0] = 0;
    for (let b = 0; b < K; b++) start[b + 1] += start[b];
    for (let b = 0; b < K; b++) { sx[b] = sy[b] = sz[b] = cx[b] = cy[b] = cz[b] = 0; }
    { const at = mixed; for (let b = 0; b < K; b++) at[b] = start[b];
      for (let i = 0; i < U; i++) { const b = key[i]; if (b >= 0) order[at[b]++] = i; } }
    // per bucket: sum, centre, radius
    let rmax = 0;
    let tx = 0, ty = 0, tz = 0;
    for (let b = 0; b < K; b++) {
      let ax = 0, ay = 0, az = 0;
      for (let p = start[b]; p < start[b + 1]; p++) {
        const i = order[p], m = um[i];
        sx[b] += m * ux[i]; sy[b] += m * uy[i]; sz[b] += m * uz[i]; ax += ux[i]; ay += uy[i]; az += uz[i];
      }
      const l = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
      ax /= l; ay /= l; az /= l; cx[b] = ax; cy[b] = ay; cz[b] = az;
      let dmin = 1;
      for (let p = start[b]; p < start[b + 1]; p++) { const i = order[p], d = ux[i] * ax + uy[i] * ay + uz[i] * az; if (d < dmin) dmin = d; }
      const rho = Math.acos(Math.max(-1, Math.min(1, dmin))) + SLACK;
      if (rho > rmax) rmax = rho;
      cin[b] = angle - rho > 0 ? Math.cos(angle - rho) : 2;          // query . centre above this: whole bucket inside
      cout[b] = angle + rho < Math.PI ? Math.cos(angle + rho) : -2;   // below this: whole bucket outside
      tx += sx[b]; ty += sy[b]; tz += sz[b];
    }
    const pin = angle - 2 * rmax > 0 ? Math.cos(angle - 2 * rmax) : 2, pout = angle + 2 * rmax < Math.PI ? Math.cos(angle + 2 * rmax) : -2;
    for (let a = 0; a < K; a++) {
      const ax = cx[a], ay = cy[a], az = cz[a];
      let baseX = 0, baseY = 0, baseZ = 0, nm = 0;
      for (let b = 0; b < K; b++) {
        const d = ax * cx[b] + ay * cy[b] + az * cz[b];
        if (d > pin) { baseX += sx[b]; baseY += sy[b]; baseZ += sz[b]; }
        else if (d >= pout) mixed[nm++] = b;
      }
      for (let p = start[a]; p < start[a + 1]; p++) {
        const i = order[p], qx = ux[i], qy = uy[i], qz = uz[i];
        let rx = baseX, ry = baseY, rz = baseZ;
        for (let t = 0; t < nm; t++) {
          const b = mixed[t], d = qx * cx[b] + qy * cy[b] + qz * cz[b];
          if (d > cin[b]) { rx += sx[b]; ry += sy[b]; rz += sz[b]; }
          else if (d >= cout[b]) {
            for (let e = start[b]; e < start[b + 1]; e++) {
              const j = order[e];
              if (qx * ux[j] + qy * uy[j] + qz * uz[j] > cosA) { const m = um[j]; rx += m * ux[j]; ry += m * uy[j]; rz += m * uz[j]; }
            }
          }
        }
        out[3 * i] = rx; out[3 * i + 1] = ry; out[3 * i + 2] = rz;
      }
    }
    for (let i = 0; i < U; i++) if (key[i] < 0) {   // a zero query: three adds every normal only when 0 > cos(angle)
      const all = 0 > cosA;
      out[3 * i] = all ? tx : 0; out[3 * i + 1] = all ? ty : 0; out[3 * i + 2] = all ? tz : 0;
    }
    for (let b = 0; b < K; b++) cell[used[b]] = -1;
    return zero;
  }
}
