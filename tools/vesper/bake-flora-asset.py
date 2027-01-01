#!/usr/bin/env python3
"""Bake the hand-made Vesper plant assets into runtime GLBs.

    python3 tools/vesper/bake-flora-asset.py windHarp

Sources (the original GLBs, as uploaded):  design/vesper/flora-src/<id>/trunk.glb, leaf.glb
Output (what the viewer loads):            design/vesper/flora/<id>/trunk.glb, leaf.glb, attach.json

* leaf  -> a low-poly card (LOD0 and LOD1) that follows the blade's S-curve, twist and camber.
           The high-poly blade is baked onto it: base colour + alpha (the serrated, knobbed
           outline becomes a cut-out), a tangent-space normal map (the high-poly relief plus
           its own normal map) and the roughness / metalness map.
* trunk -> textures down to 2K, metalness off (it is bark), the mesh kept as authored, plus a
           light LOD1 made by clustering vertices. attach.json lists the branch tips found by
           walking the surface from the foot, each with the path back toward the trunk, so the
           viewer can hang leaves procedurally.
Needs numpy, scipy, Pillow.
"""
import argparse, io, json, pathlib, sys
import numpy as np
from PIL import Image
from scipy import ndimage, sparse
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from glbio import load_mesh, image_bytes, GLBWriter  # noqa: E402

Image.MAX_IMAGE_PIXELS = None
ROOT = pathlib.Path(__file__).resolve().parents[2]


def norm(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def tex_image(m, slot):
    mat = m['material']
    ref = mat.get('normalTexture') if slot == 'normal' else mat['pbrMetallicRoughness'].get(slot)
    if ref is None: return None
    return Image.open(io.BytesIO(image_bytes(m['js'], m['bin'], ref['index'])))


def sample(img, uv):
    """Bilinear sample of an HxWxC float array at glTF uv (origin top-left, wrap)."""
    H, W = img.shape[:2]
    x = (uv[..., 0] % 1.0) * W - 0.5; y = (uv[..., 1] % 1.0) * H - 0.5
    x0 = np.floor(x).astype(int); y0 = np.floor(y).astype(int); fx = (x - x0)[..., None]; fy = (y - y0)[..., None]
    g = lambda yy, xx: img[yy % H, xx % W]
    return (g(y0, x0) * (1 - fx) + g(y0, x0 + 1) * fx) * (1 - fy) + (g(y0 + 1, x0) * (1 - fx) + g(y0 + 1, x0 + 1) * fx) * fy


def tri_frames(P, UV, I):
    """Per-triangle dP/du, -dP/dv (glTF: green of a normal map points to -v)."""
    p0, p1, p2 = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    t0, t1, t2 = UV[I[:, 0]], UV[I[:, 1]], UV[I[:, 2]]
    e1, e2, d1, d2 = p1 - p0, p2 - p0, t1 - t0, t2 - t0
    det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]
    det = np.where(np.abs(det) < 1e-14, 1e-14, det)[:, None]
    dPdu = (e1 * d2[:, 1:2] - e2 * d1[:, 1:2]) / det
    dPdv = (e2 * d1[:, 0:1] - e1 * d2[:, 0:1]) / det
    return dPdu, -dPdv


def to_tangent(n, N, T, B):
    N = norm(N); T = norm(T - N * (T * N).sum(-1, keepdims=True))
    B = B - N * (B * N).sum(-1, keepdims=True); B = norm(B - T * (B * T).sum(-1, keepdims=True))
    return np.stack([(n * T).sum(-1), (n * B).sum(-1), (n * N).sum(-1)], -1)


def from_tangent(t, N, T, B):
    N = norm(N); T = norm(T - N * (T * N).sum(-1, keepdims=True))
    B = B - N * (B * N).sum(-1, keepdims=True); B = norm(B - T * (B * T).sum(-1, keepdims=True))
    return norm(T * t[..., 0:1] + B * t[..., 1:2] + N * t[..., 2:3])


def fill_empty(img, mask):
    """Push the nearest covered texel into every empty one (no dark halos in the mips)."""
    if mask.all(): return img
    _, (iy, ix) = ndimage.distance_transform_edt(~mask, return_indices=True)
    return img[iy, ix]


def enc_png(arr):
    b = io.BytesIO(); Image.fromarray(arr).save(b, 'PNG', optimize=True); return b.getvalue()


def enc_jpg(arr, q=92):
    b = io.BytesIO(); Image.fromarray(arr).save(b, 'JPEG', quality=q, subsampling=0 if q >= 94 else 2); return b.getvalue()


def smooth1(a, k=2):
    for _ in range(k): a = np.concatenate([a[:1], (a[:-2] + 2 * a[1:-1] + a[2:]) / 4, a[-1:]], 0)
    return a


# ----------------------------------------------------------------------------- leaf
def leaf_frame(P, width_axis):
    """Centre curve of a ribbon: a principal curve in the plane across `width_axis`, then a twist and
    centre per station from the cross-sections. Returns a function frame(s) and the arc length."""
    wa = np.zeros(3); wa['xyz'.index(width_axis)] = 1
    e1 = np.cross(wa, [0, 1, 0] if width_axis != 'y' else [1, 0, 0]); e1 = norm(e1); e2 = np.cross(wa, e1)
    Q = np.stack([P @ e1, P @ e2], 1)                      # the blade seen down its width
    c = Q.mean(0); a = np.linalg.svd(Q - c, full_matrices=False)[2][0]
    t = (Q - c) @ a; K = 24
    C = c + np.linspace(t.min(), t.max(), K)[:, None] * a

    def project(X, C):
        A, AB = C[:-1], np.diff(C, axis=0); L2 = (AB ** 2).sum(1)
        tt = np.clip(((X[:, None] - A[None]) * AB[None]).sum(2) / L2[None], 0, 1)
        d2 = ((X[:, None] - (A[None] + tt[..., None] * AB[None])) ** 2).sum(2); k = d2.argmin(1)
        seg = np.sqrt(L2); cum = np.concatenate([[0], np.cumsum(seg)])
        return cum[k] + tt[np.arange(len(X)), k] * seg[k], cum[-1]

    for _ in range(10):
        s, L = project(Q, C); u = s / L
        C = np.array([(Q * (w := np.exp(-((u - k / (K - 1)) * (K - 1) / 1.5) ** 2))[:, None]).sum(0) / w.sum() for k in range(K)])
        C = smooth1(C, 1)
        cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))])
        # the ends: stretch the curve out to the extreme points so the tips are covered
        C = np.array([np.interp(np.linspace(0, cum[-1], K), cum, C[:, j]) for j in range(2)]).T
    s, L = project(Q, C)
    # extend both ends to the farthest vertices along the end tangents
    for end in (0, -1):
        d = norm(C[end] - C[end + (1 if end == 0 else -1)])
        far = ((Q - C[end]) @ d).max()
        if far > 0: C[end] = C[end] + d * far
    # dense curve
    cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))])
    M = 96; sd = np.linspace(0, cum[-1], M)
    Cd = np.array([np.interp(sd, cum, C[:, j]) for j in range(2)]).T
    Cd = smooth1(Cd, 3)
    cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(Cd, axis=0), axis=1))]); L = cum[-1]
    sd = np.linspace(0, L, M); Cd = np.array([np.interp(sd, cum, Cd[:, j]) for j in range(2)]).T
    s, _ = project(Q, Cd)
    T2 = norm(np.gradient(Cd, axis=0)); N2 = np.stack([-T2[:, 1], T2[:, 0]], 1)
    Cw = np.array([np.interp(s, sd, Cd[:, j]) for j in range(2)]).T
    Nw = norm(np.array([np.interp(s, sd, N2[:, j]) for j in range(2)]).T)
    aa = ((Q - Cw) * Nw).sum(1); bb = P @ wa           # cross-section coords: across the curve / along the width axis
    # per station: centre, twist (the long axis of the section)
    cen = np.zeros((M, 2)); th = np.zeros(M)
    for k in range(M):
        wgt = np.exp(-((s - sd[k]) / (L / M * 2.5)) ** 2)
        if wgt.sum() < 1e-6: wgt = np.exp(-((s - sd[k]) / (L / M * 8)) ** 2)
        m0 = np.array([(aa * wgt).sum(), (bb * wgt).sum()]) / wgt.sum(); cen[k] = m0
        X = np.stack([aa - m0[0], bb - m0[1]], 1) * np.sqrt(wgt)[:, None]
        v = np.linalg.eigh(X.T @ X)[1][:, 1]
        th[k] = np.arctan2(v[0], v[1])                    # 0 = straight along the width axis
    th = np.mod(th + np.pi / 2, np.pi) - np.pi / 2        # a line has no sign
    for k in range(1, M):                                 # keep it continuous
        while th[k] - th[k - 1] > np.pi / 2: th[k] -= np.pi
        while th[k] - th[k - 1] < -np.pi / 2: th[k] += np.pi
    th = smooth1(th, 6); cen = smooth1(cen, 6)

    def frame(sq):
        """3D centre, tangent, width dir, thickness dir at arc lengths sq."""
        sq = np.asarray(sq, np.float64)
        c2 = np.array([np.interp(sq, sd, Cd[:, j]) for j in range(2)]).T
        t2 = norm(np.array([np.interp(sq, sd, T2[:, j]) for j in range(2)]).T); n2 = np.stack([-t2[:, 1], t2[:, 0]], 1)
        ca = np.interp(sq, sd, cen[:, 0]); cb = np.interp(sq, sd, cen[:, 1]); tq = np.interp(sq, sd, th)
        C3 = c2[:, :1] * e1 + c2[:, 1:] * e2 + (n2[:, :1] * e1 + n2[:, 1:] * e2) * ca[:, None] + wa * cb[:, None]
        T3 = t2[:, :1] * e1 + t2[:, 1:] * e2; N3 = n2[:, :1] * e1 + n2[:, 1:] * e2
        W = N3 * np.sin(tq)[:, None] + wa * np.cos(tq)[:, None]
        D = norm(np.cross(T3, W))
        return C3, T3, W, D
    return frame, L, s


def raster(tris_xy, attrs, depth, W, H, keep_max):
    """Rasterize triangles (n,3,2 pixel coords) with per-vertex attrs (n,3,k) and depth (n,3)."""
    K = attrs.shape[2]
    buf = np.zeros((H, W, K)); zb = np.full((H, W), -np.inf if keep_max else np.inf); tid = np.full((H, W), -1)
    sgn = 1 if keep_max else -1
    for i in range(len(tris_xy)):
        X, Y = tris_xy[i, :, 0], tris_xy[i, :, 1]
        x0, x1 = max(int(np.floor(X.min())), 0), min(int(np.ceil(X.max())), W - 1)
        y0, y1 = max(int(np.floor(Y.min())), 0), min(int(np.ceil(Y.max())), H - 1)
        if x1 < x0 or y1 < y0: continue
        den = (Y[1] - Y[2]) * (X[0] - X[2]) + (X[2] - X[1]) * (Y[0] - Y[2])
        if abs(den) < 1e-12: continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        w0 = ((Y[1] - Y[2]) * (gx - X[2]) + (X[2] - X[1]) * (gy - Y[2])) / den
        w1 = ((Y[2] - Y[0]) * (gx - X[2]) + (X[0] - X[2]) * (gy - Y[2])) / den
        w2 = 1 - w0 - w1
        m = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
        if not m.any(): continue
        z = w0 * depth[i, 0] + w1 * depth[i, 1] + w2 * depth[i, 2]
        sub = zb[y0:y1 + 1, x0:x1 + 1]; m &= (z - sub) * sgn > 0
        if not m.any(): continue
        sub[m] = z[m]; tid[y0:y1 + 1, x0:x1 + 1][m] = i
        val = w0[..., None] * attrs[i, 0] + w1[..., None] * attrs[i, 1] + w2[..., None] * attrs[i, 2]
        buf[y0:y1 + 1, x0:x1 + 1][m] = val[m]
    return buf, tid, np.isfinite(zb)


def bake_leaf(src, out, width_axis='z', TW=256, TH=2048, SS=2, rows=(20, 8), cols=(4, 2)):
    m = load_mesh(src); P, Nv, UV, I = m['P'], m['N'], m['UV'], m['I']
    frame, L, s = leaf_frame(P, width_axis)
    C0, _, _, _ = frame([0.0]); C1, _, _, _ = frame([L])
    flip = C0[0, 1] < C1[0, 1]                             # v = 0 at the base: the upper end, where it hangs from
    if flip:
        f0 = frame; frame = lambda sq: (lambda r: (r[0], -r[1], -r[2], r[3]))(f0(L - np.asarray(sq))); s = L - s
    Cw, Tw, Ww, Dw = frame(s)
    q = P - Cw; w = (q * Ww).sum(1); d = (q * Dw).sum(1)
    # width and camber per station
    M = 64; sd = np.linspace(0, L, M); wlo = np.zeros(M); whi = np.zeros(M); cam = np.zeros((M, 3))
    for k in range(M):
        sel = np.abs(s - sd[k]) < L / M * 1.5
        if sel.sum() < 6: sel = np.argsort(np.abs(s - sd[k]))[:12]
        wlo[k], whi[k] = w[sel].min(), w[sel].max()
        A = np.stack([np.ones(np.sum(sel) if sel.dtype == bool else len(sel)), w[sel], w[sel] ** 2], 1)
        cam[k] = np.linalg.lstsq(A, d[sel], rcond=None)[0]
    # an envelope: never narrower than the neighbours (the knobs), a hair of margin
    wlo = ndimage.minimum_filter1d(wlo, 3); whi = ndimage.maximum_filter1d(whi, 3)
    pad = 0.03 * (whi - wlo).max(); wlo = smooth1(wlo, 2) - pad; whi = smooth1(whi, 2) + pad
    cam = smooth1(cam, 4)

    def surf(u, v):
        """Card surface at texture coords (u across, v along)."""
        sq = np.clip(v, 0, 1) * L
        C, T, Wd, D = frame(sq.reshape(-1)); C, T, Wd, D = [x.reshape(sq.shape + (3,)) for x in (C, T, Wd, D)]
        lo = np.interp(sq, sd, wlo); hi = np.interp(sq, sd, whi); ww = lo + (hi - lo) * u
        c = [np.interp(sq, sd, cam[:, j]) for j in range(3)]; dd = c[0] + c[1] * ww + c[2] * ww * ww
        return C + Wd * ww[..., None] + D * dd[..., None]

    # vertex coords in texture space
    lo = np.interp(s, sd, wlo); hi = np.interp(s, sd, whi)
    u = (w - lo) / (hi - lo); v = s / L
    c = [np.interp(s, sd, cam[:, j]) for j in range(3)]; rel = d - (c[0] + c[1] * w + c[2] * w * w)
    BW, BH = TW * SS, TH * SS
    xy = np.stack([u * BW, v * BH], 1)[I]
    dPdu, dPdb = tri_frames(P, UV, I)
    attrs = np.concatenate([UV, Nv], 1)[I]                 # (n,3,5)
    tex = {k: np.asarray(tex_image(m, k).convert('RGB' if k != 'metallicRoughnessTexture' else 'RGB'), np.float32) / 255
           for k in ('baseColorTexture', 'normal', 'metallicRoughnessTexture')}
    result = {}
    for side, keep in (('front', True), ('back', False)):
        buf, tid, cov = raster(xy, attrs, rel[I], BW, BH, keep)
        uvs = buf[..., :2]; nrm = norm(buf[..., 2:5])
        t = np.clip(tid, 0, None)
        ts = sample(tex['normal'], uvs) * 2 - 1
        nw = from_tangent(ts, nrm, dPdu[t], dPdb[t])       # the high-poly normal, with its own normal map, in world space
        # the card's frame at each texel
        gu, gv = np.meshgrid((np.arange(BW) + 0.5) / BW, (np.arange(BH) + 0.5) / BH)
        S0 = surf(gu, gv); Su = (surf(gu + 0.5 / BW, gv) - surf(gu - 0.5 / BW, gv)); Sv = (surf(gu, gv + 0.5 / BH) - surf(gu, gv - 0.5 / BH))
        Nc = norm(np.cross(Su, Sv))
        if side == 'back': nw = -nw                          # three mirrors the frame on back faces
        tn = to_tangent(nw, Nc, Su, -Sv)
        tn[..., 2] = np.abs(tn[..., 2]); tn = norm(tn)
        result[side] = dict(cov=cov, bc=sample(tex['baseColorTexture'], uvs), rm=sample(tex['metallicRoughnessTexture'], uvs), n=tn)
    f, b = result['front'], result['back']
    cov = f['cov'] | b['cov']
    # one texture for both faces: the front where the front has it, else the back
    pick = f['cov'][..., None]
    bc = np.where(pick, f['bc'], b['bc']); rm = np.where(pick, f['rm'], b['rm']); n = np.where(pick, f['n'], b['n'])
    cov = ndimage.binary_closing(cov, iterations=2)
    bc, rm, n = fill_empty(bc, cov), fill_empty(rm, cov), fill_empty(n, cov)
    # down to the output size: box filter (alpha by coverage)
    def down(a): return a.reshape(TH, SS, TW, SS, -1).mean((1, 3))
    alpha = down(cov.astype(np.float32)[..., None])[..., 0]
    bc, rm, n = down(bc), down(rm), norm(down(n))
    # a back-face preview, to see how far the faces differ
    Image.fromarray((np.clip(np.concatenate([down(f['bc']), down(b['bc'])], 1), 0, 1) * 255).astype(np.uint8)).save(out.parent / '_leaf_faces.png') if out.parent.name.startswith('_') else None
    rgba = np.concatenate([np.clip(bc, 0, 1), alpha[..., None]], 2)
    orm = np.stack([np.ones_like(rm[..., 0]), rm[..., 1], rm[..., 2]], 2)
    nmap = n * 0.5 + 0.5
    to8 = lambda a: (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)

    g = GLBWriter()
    tb = g.image(enc_png(to8(rgba)), 'image/png', 'leaf_basecolor_alpha')
    tn_ = g.image(enc_png(to8(nmap)), 'image/png', 'leaf_normal')
    tr = g.image(enc_jpg(to8(orm), 94), 'image/jpeg', 'leaf_orm')
    mat = g.material({'name': 'leaf', 'alphaMode': 'MASK', 'alphaCutoff': 0.5, 'doubleSided': True,
                      'pbrMetallicRoughness': {'baseColorTexture': {'index': tb}, 'metallicRoughnessTexture': {'index': tr},
                                               'metallicFactor': 1.0, 'roughnessFactor': 1.0},
                      'normalTexture': {'index': tn_}})
    base = surf(np.array([0.5]), np.array([0.0]))[0]
    tris = 0
    for lod, (R, Cc) in enumerate(zip(rows, cols)):
        # rows a little denser where the blade bends
        vv = np.linspace(0, 1, R + 1); uu = np.linspace(0, 1, Cc + 1)
        gu, gv = np.meshgrid(uu, vv)
        Pg = surf(gu, gv) - base
        Su = surf(gu + 1e-3, gv) - surf(gu - 1e-3, gv); Sv = surf(gu, np.clip(gv + 1e-3, 0, 1)) - surf(gu, np.clip(gv - 1e-3, 0, 1))
        Ng = norm(np.cross(Su, Sv))
        Tg = np.concatenate([norm(Su), np.ones(Su.shape[:2] + (1,))], 2)
        # handedness: bitangent cross(N, T) * w must point along -v
        bt = np.cross(Ng, Tg[..., :3]); Tg[..., 3] = np.where((bt * -Sv).sum(-1) >= 0, 1.0, -1.0)
        idx = []
        for j in range(R):
            for i in range(Cc):
                a = j * (Cc + 1) + i; b = a + 1; c_ = a + Cc + 1; d_ = c_ + 1
                idx += [a, c_, b, b, c_, d_]
        I2 = np.array(idx).reshape(-1, 3)
        # wind the triangles so the front faces the card normal
        p0 = Pg.reshape(-1, 3)[I2[:, 0]]; fn = np.cross(Pg.reshape(-1, 3)[I2[:, 1]] - p0, Pg.reshape(-1, 3)[I2[:, 2]] - p0)
        if (fn * Ng.reshape(-1, 3)[I2[:, 0]]).sum() < 0: I2 = I2[:, [0, 2, 1]]
        g.mesh(f'leaf_LOD{lod}', Pg.reshape(-1, 3), Ng.reshape(-1, 3), np.stack([gu, gv], 2).reshape(-1, 2), I2, mat, T=Tg.reshape(-1, 4))
        tris = tris or len(I2)
    g.write(out, extras={'kind': 'vesper-leaf', 'length': float(L), 'source_tris': int(len(I)), 'lod0_tris': int(tris),
                         'base': 'origin (the upper end, where the blade hangs from)', 'v': 'base -> tip'})
    print(f'leaf: {len(I)} tris -> LOD0 {rows[0] * cols[0] * 2}, LOD1 {rows[1] * cols[1] * 2}; length {L:.3f}; texture {TW}x{TH}; {out.stat().st_size / 1e6:.2f} MB')


# ----------------------------------------------------------------------------- trunk
def cluster_lod(P, N, UV, I, cell):
    """Vertex clustering on a grid (keeps UV seams apart by also keying on uv)."""
    key = np.concatenate([np.floor(P / cell), np.floor(UV / 0.02)], 1).astype(np.int64)
    _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.reshape(-1)
    n = inv.max() + 1; cnt = np.bincount(inv, minlength=n)[:, None]
    P2 = np.zeros((n, 3)); np.add.at(P2, inv, P); P2 /= cnt
    N2 = np.zeros((n, 3)); np.add.at(N2, inv, N); N2 = norm(N2)
    U2 = np.zeros((n, 2)); np.add.at(U2, inv, UV); U2 /= cnt
    I2 = inv[I]; keep = (I2[:, 0] != I2[:, 1]) & (I2[:, 1] != I2[:, 2]) & (I2[:, 0] != I2[:, 2])
    I2 = I2[keep]; I2 = np.unique(np.sort(I2, 1) * 0 + I2, axis=0)
    used = np.unique(I2); remap = -np.ones(n, np.int64); remap[used] = np.arange(len(used))
    return P2[used], N2[used], U2[used], remap[I2]


def branch_tips(P, I, foot_height=0.15, crown_from=0.45, min_sep=0.03):
    """Tips of the crown: local maxima of the surface distance from the foot of the trunk."""
    # weld the UV seams: the graph must follow the surface, not the texture charts
    _, weld = np.unique(np.round(P / 1e-5).astype(np.int64), axis=0, return_inverse=True); weld = weld.reshape(-1)
    Iw = weld[I]
    e = np.concatenate([Iw[:, [0, 1]], Iw[:, [1, 2]], Iw[:, [2, 0]]])
    Pw = np.zeros((weld.max() + 1, 3)); Pw[weld] = P; P = Pw
    wgt = np.linalg.norm(P[e[:, 0]] - P[e[:, 1]], axis=1) + 1e-9
    n = len(P); G = sparse.coo_matrix((np.r_[wgt, wgt], (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), shape=(n, n)).tocsr()
    H = P[:, 1].max()
    band = np.abs(P[:, 1] - foot_height * H) < 0.01 * H
    foot_c = P[band].mean(0); foot = np.argmin(np.linalg.norm(P - foot_c, axis=1) + 10 * ~band)
    dist, pred = dijkstra(G, indices=foot, return_predecessors=True)
    ok = np.isfinite(dist)
    tree = cKDTree(P); r = 0.025 * H
    tips = []
    for i in np.argsort(-np.where(ok, dist, -1)):
        if not ok[i] or P[i, 1] < crown_from * H: continue
        nb = tree.query_ball_point(P[i], r)
        if dist[i] + 1e-9 < np.nanmax(np.where(ok[nb], dist[nb], -np.inf)): continue
        if any(np.linalg.norm(P[i] - P[t]) < min_sep * H for t in tips): continue
        # an end, not a bump on the rope: everything near it lies to one side
        nb2 = tree.query_ball_point(P[i], 2 * r)
        if np.linalg.norm(P[nb2].mean(0) - P[i]) < 0.7 * r: continue
        tips.append(i)
    out = []
    for t in tips:
        path, k = [t], t
        while k != foot and len(path) < 4000:
            k = pred[k]
            if k < 0: break
            path.append(k)
        pts = P[path]; seg = np.linalg.norm(np.diff(pts, axis=0), axis=1); cum = np.concatenate([[0], np.cumsum(seg)])
        # keep the outer 40 % of the way, resampled every 1 % of the height
        keep = cum <= 0.4 * cum[-1]
        sq = np.arange(0, cum[keep][-1] + 1e-9, 0.01 * H)
        line = np.array([np.interp(sq, cum, pts[:, j]) for j in range(3)]).T
        out.append({'tip': P[t].round(4).tolist(), 'reach': round(float(dist[t]), 4), 'path': line.round(4).tolist()})
    return out, P[foot]


def bake_trunk(src, out_glb, out_json, size=2048):
    m = load_mesh(src); P, N, UV, I = m['P'], m['N'], m['UV'], m['I']
    g = GLBWriter()
    bc = tex_image(m, 'baseColorTexture').convert('RGB').resize((size, size), Image.LANCZOS)
    nm = tex_image(m, 'normal').convert('RGB').resize((size, size), Image.LANCZOS)
    rm = np.asarray(tex_image(m, 'metallicRoughnessTexture').convert('RGB').resize((size, size), Image.LANCZOS)).copy()
    rm[..., 0] = 255; rm[..., 2] = 0                          # bark: no metal
    tb = g.image(enc_jpg(np.asarray(bc), 90), 'image/jpeg', 'trunk_basecolor')
    tn = g.image(enc_jpg(np.asarray(nm), 95), 'image/jpeg', 'trunk_normal')
    tr = g.image(enc_jpg(rm, 92), 'image/jpeg', 'trunk_orm')
    mat = g.material({'name': 'trunk', 'pbrMetallicRoughness': {'baseColorTexture': {'index': tb}, 'metallicRoughnessTexture': {'index': tr},
                                                                'metallicFactor': 0.0, 'roughnessFactor': 1.0},
                      'normalTexture': {'index': tn}})
    g.mesh('trunk_LOD0', P, N, UV, I, mat)
    P1, N1, U1, I1 = cluster_lod(P, N, UV, I, (P.max(0) - P.min(0)).max() / 70)
    g.mesh('trunk_LOD1', P1, N1, U1, I1, mat)
    tips, foot = branch_tips(P, I)
    g.write(out_glb, extras={'kind': 'vesper-trunk', 'height': float(P[:, 1].max()), 'tips': len(tips)})
    json.dump({'height': float(P[:, 1].max()), 'foot': foot.round(4).tolist(), 'tips': tips}, open(out_json, 'w'), separators=(',', ':'))
    print(f'trunk: {len(I)} tris (LOD1 {len(I1)}), textures {size}, {len(tips)} branch tips; {out_glb.stat().st_size / 1e6:.2f} MB')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('id')
    ap.add_argument('--out', default=None)
    ap.add_argument('--only', choices=['leaf', 'trunk'], default=None)
    ap.add_argument('--width-axis', default='z')
    a = ap.parse_args()
    src = ROOT / 'design/vesper/flora-src' / a.id
    out = pathlib.Path(a.out) if a.out else ROOT / 'design/vesper/flora' / a.id
    out.mkdir(parents=True, exist_ok=True)
    if a.only in (None, 'leaf'): bake_leaf(src / 'leaf.glb', out / 'leaf.glb', a.width_axis)
    if a.only in (None, 'trunk'): bake_trunk(src / 'trunk.glb', out / 'trunk.glb', out / 'attach.json')
