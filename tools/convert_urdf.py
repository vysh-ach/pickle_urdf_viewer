#!/usr/bin/env python3
"""Convert a heavy URDF (OBJ meshes) into a browser-friendly one (GLB meshes).

  * every <visual> OBJ is converted to a GLB, one primitive per material colour;
    meshes above --max-tris are decimated (quadric edge collapse, per material group)
  * the --base-link visual gets its own, larger budget (--base-tris)
  * all <collision> meshes of a link are merged (origins baked in) into ONE small GLB per link,
    and the URDF is rewritten to point at it
  * the rewritten URDF + meshes land in --out, ready to be served as static files

usage:
  python3 convert_urdf.py path/to/robot.urdf --out ../model [--base-link base] [--base-tris 300000] [--max-tris 60000]

needs: numpy scipy trimesh fast_simplification   (pip install numpy scipy trimesh fast_simplification)
"""
import argparse, os, re, sys, copy, collections
import xml.etree.ElementTree as ET
import numpy as np
import trimesh
import fast_simplification
from scipy.spatial import cKDTree


# ------------------------------------------------------------------ OBJ parsing
def read_mtl(path):
    cols, cur = {}, None
    if not os.path.exists(path):
        return cols
    for ln in open(path, errors="ignore"):
        p = ln.split()
        if not p:
            continue
        if p[0] == "newmtl":
            cur = p[1]; cols[cur] = [0.72, 0.74, 0.78]
        elif p[0] == "Kd" and cur:
            cols[cur] = [float(x) for x in p[1:4]]
    return cols


def parse_faces(lines):
    """lines: list[bytes] of 'f ...' -> (M,3) int64 triangles, 0-based vertex indices (fan-triangulated)."""
    if not lines:
        return np.zeros((0, 3), np.int64)
    txt = b" ".join(l[2:] for l in lines).replace(b"//", b" ").replace(b"/", b" ")
    first = lines[0][2:].split()
    nfields = len(first[0].replace(b"//", b"/").split(b"/")) if first else 1
    per_face = len(first)
    try:
        if per_face == 3:
            a = np.fromstring(txt, dtype=np.int64, sep=" ")
            # v//vn has 2 numbers per vertex, v/vt/vn 3, plain 1
            nums = 1 if b"/" not in lines[0] else len(re.split(rb"/+", first[0]))
            if b"//" in lines[0]:
                nums = 2
            a = a.reshape(len(lines), 3 * nums)[:, ::nums]
            return a - 1
    except Exception:
        pass
    out = []                                           # slow path: polygons
    for l in lines:
        idx = [int(t.split(b"/")[0]) for t in l[2:].split()]
        idx = [i - 1 if i > 0 else i for i in idx]
        for k in range(1, len(idx) - 1):
            out.append((idx[0], idx[k], idx[k + 1]))
    return np.array(out, np.int64)


def load_obj(path):
    """-> verts (N,3), vcolors (N,3)|None, groups [(mtlname|None, faces (M,3))], mtl colours"""
    mtl_cols = {}
    data = open(path, "rb").read().split(b"\n")
    vlines = [l for l in data if l.startswith(b"v ")]
    nv = np.fromstring(b" ".join(l[2:] for l in vlines), dtype=np.float64, sep=" ")
    ncol = len(vlines[0].split()) - 1
    nv = nv.reshape(len(vlines), ncol)
    verts = nv[:, :3]
    vcols = nv[:, 3:6] if ncol >= 6 else None
    del vlines, nv
    groups, cur, buf = [], None, []
    for l in data:
        if l.startswith(b"f "):
            buf.append(l)
        elif l.startswith(b"usemtl"):
            if buf:
                groups.append((cur, parse_faces(buf))); buf = []
            cur = l.split(None, 1)[1].decode().strip()
        elif l.startswith(b"mtllib"):
            mtl_cols.update(read_mtl(os.path.join(os.path.dirname(path), l.split(None, 1)[1].decode().strip())))
    if buf:
        groups.append((cur, parse_faces(buf)))
    # merge groups that share a material
    merged = collections.OrderedDict()
    for m, f in groups:
        merged.setdefault(m, []).append(f)
    groups = [(m, np.concatenate(fs)) for m, fs in merged.items()]
    return verts, vcols, groups, mtl_cols


# ------------------------------------------------------------------ mesh helpers
def compact(verts, faces, vcols=None):
    used, inv = np.unique(faces.ravel(), return_inverse=True)
    return verts[used], inv.reshape(-1, 3), (vcols[used] if vcols is not None else None)


def decimate(v, f, target_tris, vc=None):
    if len(f) <= target_tris:
        return v, f, vc
    red = 1.0 - target_tris / len(f)
    nv, nf = fast_simplification.simplify(v.astype(np.float32), f.astype(np.int32), target_reduction=red, agg=5)
    nv, nf = np.asarray(nv, np.float64), np.asarray(nf, np.int64)
    if vc is not None:
        _, nn = cKDTree(v).query(nv)
        vc = vc[nn]
    return nv, nf, vc


def pbr(rgb):
    return trimesh.visual.material.PBRMaterial(
        baseColorFactor=[int(round(255 * c)) for c in rgb] + [255], metallicFactor=0.1, roughnessFactor=0.7, doubleSided=True)


def visual_to_glb(obj_path, glb_path, budget):
    v, vc, groups, mtl = load_obj(obj_path)
    total = sum(len(f) for _, f in groups)
    scene = trimesh.Scene()
    out_tris = 0
    for i, (m, f) in enumerate(groups):
        gv, gf, gc = compact(v, f, vc)
        tgt = max(200, int(budget * len(f) / total)) if total > budget else len(f)
        gv, gf, gc = decimate(gv, gf, tgt, gc)
        if gc is not None and m is None:
            mesh = trimesh.Trimesh(gv, gf, vertex_colors=(np.clip(gc, 0, 1) * 255).astype(np.uint8), process=False)
        else:
            mesh = trimesh.Trimesh(gv, gf, process=False)
            mesh.visual = trimesh.visual.TextureVisuals(material=pbr(mtl.get(m, [0.72, 0.74, 0.78])))
        out_tris += len(gf)
        scene.add_geometry(mesh, geom_name=f"g{i}")
    os.makedirs(os.path.dirname(glb_path), exist_ok=True)
    scene.export(glb_path)
    return total, out_tris


def rpy_matrix(xyz, rpy):
    r, p, y = rpy
    cr, sr, cp, sp, cy, sy = np.cos(r), np.sin(r), np.cos(p), np.sin(p), np.cos(y), np.sin(y)
    R = np.array([[cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr],
                  [sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr],
                  [-sp, cp * sr, cp * cr]])
    T = np.eye(4); T[:3, :3] = R; T[:3, 3] = xyz
    return T


def floats(s, n=3):
    return [float(x) for x in (s or " ".join(["0"] * n)).split()]


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("urdf"); ap.add_argument("--out", required=True)
    ap.add_argument("--base-link", default="base"); ap.add_argument("--base-tris", type=int, default=300000)
    ap.add_argument("--max-tris", type=int, default=60000)
    a = ap.parse_args()
    root_dir = os.path.dirname(os.path.abspath(a.urdf))
    tree = ET.parse(a.urdf); robot = tree.getroot()
    outmesh = os.path.join(a.out, "meshes"); os.makedirs(outmesh, exist_ok=True)
    done, stats = {}, []
    for link in robot.findall("link"):
        lname = link.get("name")
        for vis in link.findall("visual"):
            mesh = vis.find("geometry/mesh")
            if mesh is None: continue
            fn = mesh.get("filename")
            new = re.sub(r"\.obj$", ".glb", fn, flags=re.I)
            if fn not in done:
                budget = a.base_tris if lname == a.base_link else a.max_tris
                t0, t1 = visual_to_glb(os.path.join(root_dir, fn), os.path.join(a.out, new), budget)
                done[fn] = new; stats.append((fn, t0, t1))
                print(f"visual {fn}: {t0:,} -> {t1:,} tris", flush=True)
            mesh.set("filename", done[fn])
        cols = link.findall("collision")
        if cols:
            parts = []
            for c in cols:
                m = c.find("geometry/mesh")
                if m is None: continue
                o = c.find("origin")
                T = rpy_matrix(floats(o.get("xyz") if o is not None else None), floats(o.get("rpy") if o is not None else None))
                v, _, groups, _ = load_obj(os.path.join(root_dir, m.get("filename")))
                if not groups: continue
                f = np.concatenate([g[1] for g in groups])
                gv, gf, _ = compact(v, f)
                parts.append(trimesh.Trimesh((np.c_[gv, np.ones(len(gv))] @ T.T)[:, :3], gf, process=False))
            for c in cols: link.remove(c)
            if parts:
                merged = trimesh.util.concatenate(parts)
                merged.visual = trimesh.visual.TextureVisuals(material=pbr([0.88, 0.47, 0.16]))
                rel = f"meshes/collision/{lname}.glb"
                os.makedirs(os.path.join(a.out, "meshes/collision"), exist_ok=True)
                merged.export(os.path.join(a.out, rel))
                col = ET.SubElement(link, "collision")
                ET.SubElement(col, "origin", xyz="0 0 0", rpy="0 0 0")
                ET.SubElement(ET.SubElement(col, "geometry"), "mesh", filename=rel)
                print(f"collision {lname}: {len(cols)} parts -> {len(merged.faces):,} tris", flush=True)
    ET.indent(tree)
    name = os.path.basename(a.urdf)
    tree.write(os.path.join(a.out, name), encoding="utf-8", xml_declaration=True)
    for extra in ("urdf_report.json", "cad_pose.json", "sensors.json", "mate_connector_frames.json"):
        p = os.path.join(root_dir, extra)
        if os.path.exists(p):
            open(os.path.join(a.out, extra), "wb").write(open(p, "rb").read())
    tot = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(a.out) for f in fs)
    print(f"\nwrote {a.out}  ({tot/1e6:.1f} MB total)")


if __name__ == "__main__":
    main()
