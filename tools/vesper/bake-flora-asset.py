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
def skeleton_curve(Q, I, K=72):
    """Centre line of a blade seen edge-on, coils included: the longest path through the skeleton of
    its silhouette. (A principal curve cuts across a coil.)"""
    from PIL import ImageDraw
    from skimage.morphology import skeletonize
    lo = Q.min(0); ext = (Q.max(0) - lo).max(); px = ext / 900
    W, H = (np.ceil((Q.max(0) - lo) / px) + 8).astype(int)
    im = Image.new('1', (int(W), int(H)), 0); dr = ImageDraw.Draw(im)
    G = (Q - lo) / px + 4
    for t in I: dr.polygon([tuple(G[t[0]]), tuple(G[t[1]]), tuple(G[t[2]])], fill=1)
    mask = ndimage.binary_closing(np.asarray(im, bool), iterations=2)
    sk = skeletonize(mask)
    ys, xs = np.nonzero(sk); n = len(xs); idx = -np.ones(sk.shape, int); idx[ys, xs] = np.arange(n)
    rows, cols, w = [], [], []
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dx == dy == 0: continue
            yy, xx = ys + dy, xs + dx; ok = (yy >= 0) & (xx >= 0) & (yy < sk.shape[0]) & (xx < sk.shape[1])
            j = np.full(n, -1); j[ok] = idx[yy[ok], xx[ok]]; ok &= j >= 0
            rows += list(np.nonzero(ok)[0]); cols += list(j[ok]); w += [np.hypot(dx, dy)] * int(ok.sum())
    Gs = sparse.csr_matrix((w, (rows, cols)), shape=(n, n))
    d0 = dijkstra(Gs, indices=0); d0[~np.isfinite(d0)] = -1; a = int(d0.argmax())
    da, pred = dijkstra(Gs, indices=a, return_predecessors=True); da[~np.isfinite(da)] = -1; b = int(da.argmax())
    path = [b]
    while path[-1] != a: path.append(pred[path[-1]])
    pts = np.stack([xs[path], ys[path]], 1).astype(float)
    pts = (pts + 0.5 - 4) * px + lo
    pts = smooth1(pts, 6)
    cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    return np.array([np.interp(np.linspace(0, cum[-1], K), cum, pts[:, j]) for j in range(2)]).T


def leaf_frame(P, width_axis, I=None, curve='principal'):
    """Centre curve of a ribbon: a principal curve (or, for coiled blades, the skeleton of the
    silhouette) in the plane across `width_axis`, then a twist and centre per station from the
    cross-sections. Returns a function frame(s) and the arc length."""
    if curve == 'plane':
        # a broad, cupped leaf (霜绒毯's spoon): straight along its long axis in its best-fit plane;
        # the cup is left to the camber fitted across each station
        c3 = P.mean(0); A = np.linalg.svd(P - c3, full_matrices=False)[2]
        T3, W3 = A[0], A[1]; D3 = np.cross(T3, W3)
        sp = (P - c3) @ T3; s0 = sp.min(); Lp = float(np.ptp(sp))
        def frame_p(sq):
            sq = np.atleast_1d(np.asarray(sq, np.float64)); n = len(sq)
            return c3 + np.outer(sq + s0, T3), np.tile(T3, (n, 1)), np.tile(W3, (n, 1)), np.tile(D3, (n, 1))
        return frame_p, Lp, sp - s0
    wa = np.zeros(3); wa['xyz'.index(width_axis)] = 1
    e1 = np.cross(wa, [0, 1, 0] if width_axis != 'y' else [1, 0, 0]); e1 = norm(e1); e2 = np.cross(wa, e1)
    Q = np.stack([P @ e1, P @ e2], 1)                      # the blade seen down its width
    c = Q.mean(0); a = np.linalg.svd(Q - c, full_matrices=False)[2][0]
    t = (Q - c) @ a; K = 24
    C = c + np.linspace(t.min(), t.max(), K)[:, None] * a
    coiled = curve == 'skeleton'
    if coiled: C = skeleton_curve(Q, I); K = len(C)

    def project(X, C):
        A, AB = C[:-1], np.diff(C, axis=0); L2 = (AB ** 2).sum(1)
        tt = np.clip(((X[:, None] - A[None]) * AB[None]).sum(2) / L2[None], 0, 1)
        d2 = ((X[:, None] - (A[None] + tt[..., None] * AB[None])) ** 2).sum(2); k = d2.argmin(1)
        seg = np.sqrt(L2); cum = np.concatenate([[0], np.cumsum(seg)])
        return cum[k] + tt[np.arange(len(X)), k] * seg[k], cum[-1]

    for _ in range(0 if coiled else 10):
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
        near = np.linalg.norm(Q - C[end], axis=1) < (0.05 if coiled else 1e9) * np.ptp(Q, 0).max()
        far = ((Q[near] - C[end]) @ d).max()
        if far > 0: C[end] = C[end] + d * far
    # dense curve
    cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))])
    M = 192 if coiled else 96; sd = np.linspace(0, cum[-1], M)
    Cd = np.array([np.interp(sd, cum, C[:, j]) for j in range(2)]).T
    Cd = smooth1(Cd, 1 if coiled else 3)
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
        m0 = np.array([(aa * wgt).sum(), (bb * wgt).sum()]) / wgt.sum()
        if coiled:   # the middle of the section's extent: a vertex mean follows the mesh density instead
            near = wgt > 0.3 * wgt.max(); m0[1] = (np.percentile(bb[near], 2) + np.percentile(bb[near], 98)) / 2
        cen[k] = m0
        X = np.stack([aa - m0[0], bb - m0[1]], 1) * np.sqrt(wgt)[:, None]
        v = np.linalg.eigh(X.T @ X)[1][:, 1]
        th[k] = np.arctan2(v[0], v[1])                    # 0 = straight along the width axis
    th = np.mod(th + np.pi / 2, np.pi) - np.pi / 2        # a line has no sign
    for k in range(1, M):                                 # keep it continuous
        while th[k] - th[k - 1] > np.pi / 2: th[k] -= np.pi
        while th[k] - th[k - 1] < -np.pi / 2: th[k] += np.pi
    ks = 6 * (M // 96) ** 2                                # the same smoothing length for denser stations
    th = smooth1(th, ks); cen = smooth1(cen, ks)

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


def bake_leaf(src, out, width_axis='z', TW=256, TH=2048, SS=2, rows=(20, 8), cols=(4, 2), curve='principal', base_end='top', face='front'):
    m = load_mesh(src); P, Nv, UV, I = m['P'], m['N'], m['UV'], m['I']
    frame, L, s = leaf_frame(P, width_axis, I, curve)
    C0, _, _, _ = frame([0.0]); C1, _, _, _ = frame([L])
    # v = 0 at the base: the upper end, where it hangs from ('top'), or the end with the least x ('-x')
    flip = C0[0, 1] < C1[0, 1] if base_end == 'top' else C0[0, 0] > C1[0, 0]
    if flip:
        f0 = frame; frame = lambda sq: (lambda r: (r[0], -r[1], -r[2], r[3]))(f0(L - np.asarray(sq))); s = L - s
    Cw, Tw, Ww, Dw = frame(s)
    q = P - Cw; w = (q * Ww).sum(1); d = (q * Dw).sum(1)
    # width and camber per station
    M = 64; sd = np.linspace(0, L, M); wlo = np.zeros(M); whi = np.zeros(M); cam = np.zeros((M, 3))
    kw = 2 if curve != 'skeleton' else 4
    for k in range(M):
        sel = np.abs(s - sd[k]) < L / M * 1.5
        if sel.sum() < 6: sel = np.argsort(np.abs(s - sd[k]))[:12]
        wlo[k], whi[k] = w[sel].min(), w[sel].max()
        A = np.stack([np.ones(np.sum(sel) if sel.dtype == bool else len(sel)), w[sel], w[sel] ** 2], 1)
        cam[k] = np.linalg.lstsq(A, d[sel], rcond=None)[0]
    # an envelope: never narrower than the neighbours (the knobs), a hair of margin
    wlo = ndimage.minimum_filter1d(wlo, 3); whi = ndimage.maximum_filter1d(whi, 3)
    pad = 0.03 * (whi - wlo).max(); wlo = smooth1(wlo, kw) - pad; whi = smooth1(whi, kw) + pad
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
    # one texture for both faces: the preferred face where it has it, else the other
    # (铜卷叶's model carries its grooves over more of the blade on the back)
    pick = f['cov'][..., None] if face == 'front' else ~b['cov'][..., None]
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
    # the outline's width along the blade (fractions of its length), for generators that bend the card themselves
    prof = np.linspace(0, L, 33)
    width = (np.interp(prof, sd, whi) - np.interp(prof, sd, wlo)) / L
    # and its axes, for generators that place it as it is: base -> tip, across, and the normal of the
    # face that looks up in the model (cross(across, along) = normal)
    along = norm(surf(np.array([0.5]), np.array([1.0]))[0] - base)
    across = surf(np.array([1.0]), np.array([0.5]))[0] - surf(np.array([0.0]), np.array([0.5]))[0]
    across = norm(across - along * (across @ along)); nrm_up = np.cross(across, along)
    if nrm_up[1] < 0: across, nrm_up = -across, -nrm_up
    # a coarse copy of the surface (3 across x 7 along, from the base), for placing dew on it and for
    # keeping leaves from passing through each other
    PU, PV = np.meshgrid([0.1, 0.5, 0.9], np.linspace(0, 1, 7))
    proxy = (surf(PU, PV) - base).reshape(-1, 3)
    # the outline (where the alpha ends: the silver edge hairs), up one side to the tip and down the
    # other, for generators that put things on the rim (霜绒毯's tiny drops on the hairs)
    rim_l, rim_r = [], []
    cov_rows = np.where((alpha > 0.5).any(1))[0]
    for vv in np.linspace(0.04, 0.985, 24):
        row = int(np.clip(vv * TH, cov_rows.min(), cov_rows.max()))
        cols_on = np.where(alpha[row] > 0.5)[0]
        if len(cols_on) < 2: continue
        inset = 1.5 / TW                                   # on the hairs, just inside the cut-out
        rim_l.append(surf(np.array([cols_on[0] / TW + inset]), np.array([row / TH]))[0] - base)
        rim_r.append(surf(np.array([(cols_on[-1] + 1) / TW - inset]), np.array([row / TH]))[0] - base)
    rim = np.array(rim_l + rim_r[::-1])
    g.write(out, extras={'kind': 'vesper-leaf', 'length': float(L), 'source_tris': int(len(I)), 'lod0_tris': int(tris),
                         'width': [round(float(x), 5) for x in width],
                         'axes': {'along': along.round(5).tolist(), 'across': across.round(5).tolist(), 'normal': nrm_up.round(5).tolist()},
                         'proxy': {'cols': 3, 'rows': 7, 'p': proxy.round(4).ravel().tolist()},
                         'rim': {'n': len(rim), 'p': rim.round(4).ravel().tolist()},
                         'base': 'origin (the stalk end of the blade)', 'v': 'base -> tip'})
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


# ----------------------------------------------------------------------------- trunk shape (for the generator)
def bez(Pc, t):
    t = np.asarray(t, np.float64)[:, None]; k = 1 - t
    return Pc[0] * k ** 3 + 3 * Pc[1] * k * k * t + 3 * Pc[2] * k * t * t + Pc[3] * t ** 3


def voxel_solid(P, I, vs):
    """Solid voxels of a (not necessarily closed) mesh: the surface, filled slice by slice along each
    axis, kept where two of the three agree."""
    lo = P.min(0) - 3 * vs; dims = np.ceil((P.max(0) + 3 * vs - lo) / vs).astype(int)
    occ = np.zeros(dims, bool)
    a, b, c = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    L = np.maximum(np.linalg.norm(b - a, axis=1), np.maximum(np.linalg.norm(c - a, axis=1), np.linalg.norm(c - b, axis=1)))
    k = np.ceil(L / (vs * 0.5)).astype(int) + 1
    for kk in np.unique(k):
        sel = np.where(k == kk)[0]
        u, v = np.meshgrid(np.arange(kk + 1), np.arange(kk + 1)); msk = (u + v) <= kk; u = u[msk] / kk; v = v[msk] / kk
        pts = a[sel, None] * (1 - u - v)[None, :, None] + b[sel, None] * u[None, :, None] + c[sel, None] * v[None, :, None]
        ijk = np.floor((pts.reshape(-1, 3) - lo) / vs).astype(int); occ[ijk[:, 0], ijk[:, 1], ijk[:, 2]] = True
    sh = ndimage.binary_closing(occ, iterations=1)
    cnt = np.zeros(sh.shape, np.uint8)
    for ax in range(3):
        f = np.zeros_like(sh)
        for i in range(sh.shape[ax]):
            sl = [slice(None)] * 3; sl[ax] = i; sl = tuple(sl)
            f[sl] = ndimage.binary_fill_holes(sh[sl])
        cnt += f
    return (cnt >= 2) | sh, lo


def measure_trunk(P, I, tips, foot_pt):
    """The trunk as the generator needs it: a Bezier spine, girth along it, the crown branches as
    routes off the spine (one per branch tip), the claw roots, and the rope's twist."""
    from skimage.morphology import skeletonize
    H = P[:, 1].max(); vs = 0.0025 * H / 0.98
    solid, lo = voxel_solid(P, I, vs)
    dt = ndimage.distance_transform_edt(solid) * vs
    sk = skeletonize(solid); ijk = np.argwhere(sk); S = lo + (ijk + 0.5) * vs; R = dt[sk]
    # the spine: the thick chain of the skeleton up through the arch ...
    thick = (R > 0.009 * H) & (S[:, 1] > 0.3 * H)
    g = np.zeros(sk.shape, bool); g[tuple(ijk[thick].T)] = True
    lab, _ = ndimage.label(ndimage.binary_dilation(g, iterations=2), structure=np.ones((3, 3, 3)))
    L = lab[tuple(ijk[thick].T)]; C = S[thick][L == np.bincount(L)[1:].argmax() + 1]
    pairs = cKDTree(C).query_pairs(4 * vs, output_type='ndarray')
    w = np.linalg.norm(C[pairs[:, 0]] - C[pairs[:, 1]], axis=1)
    G = sparse.coo_matrix((np.r_[w, w], (np.r_[pairs[:, 0], pairs[:, 1]], np.r_[pairs[:, 1], pairs[:, 0]])), shape=(len(C),) * 2).tocsr()
    d = dijkstra(G, indices=np.argmin(C[:, 1])); ok = np.isfinite(d); C, d = C[ok], d[ok]
    line = np.array([C[(d >= a) & (d < a + 0.02 * H)].mean(0) for a in np.arange(0, d.max() + 1e-9, 0.02 * H) if ((d >= a) & (d < a + 0.02 * H)).any()])
    # ... and the foot from slices of the mesh, where the skeleton is lost in the flare
    low = []
    for y in np.arange(0.02 * H, 0.3 * H, 0.02 * H):
        q = P[np.abs(P[:, 1] - y) < 0.006 * H]; q = q[np.linalg.norm(q[:, [0, 2]] - line[0, [0, 2]], axis=1) < 0.09 * H]
        if len(q): low.append([q[:, 0].mean(), y, q[:, 2].mean()])
    low = np.array(low); pts = np.vstack([low, line[line[:, 1] > low[-1, 1] + 0.01 * H]])
    P0 = np.array([pts[0, 0], 0.0, pts[0, 2]]); P3 = pts[-1]
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1); t = np.concatenate([[0], np.cumsum(seg)]) / seg.sum()
    for _ in range(30):
        k = 1 - t; A = np.stack([3 * k * k * t, 3 * k * t * t], 1)
        sol = np.linalg.lstsq(A, pts - np.outer(k ** 3, P0) - np.outer(t ** 3, P3), rcond=None)[0]
        Pc = np.array([P0, sol[0], sol[1], P3])
        tt = np.linspace(0, 1, 400); t = tt[cKDTree(bez(Pc, tt)).query(pts)[1]]
    spine_err = float(np.linalg.norm(bez(Pc, t) - pts, axis=1).max())
    # girth: the vertices in a thin slab across the spine
    tt = np.linspace(0, 1, 401); SP = bez(Pc, tt); ST = norm(np.gradient(SP, axis=0))
    girth = []
    for ti in np.linspace(0, 1, 33):
        j = int(round(ti * 400)); q = P - SP[j]; along = q @ ST[j]; perp = q - np.outer(along, ST[j]); r = np.linalg.norm(perp, axis=1)
        sel = (np.abs(along) < 0.008 * H) & (r < 0.1 * H)
        rr = r[sel] if sel.sum() > 8 else np.array([0.02 * H])
        girth.append([round(float(ti), 4), round(float(np.percentile(rr, 50)), 4), round(float(np.percentile(rr, 85)), 4)])
    girth = np.array(girth); girth_raw = girth.copy()
    # the slabs catch roots at the foot and limbs at the arch: a robust, smooth profile instead
    med = ndimage.median_filter(girth[:, 1], size=5, mode='nearest')
    top = np.searchsorted(girth[:, 0], 0.78); med[top:] = med[top] * (1 - 0.45 * (girth[top:, 0] - girth[top, 0]) / (1 - girth[top, 0]))
    girth[:, 1] = smooth1(med, 2); girth[:, 2] = girth[:, 1] * 1.25
    # the crown: one route per branch tip, from where it leaves the spine out to the tip
    spine_tree = cKDTree(SP); sk_tree = cKDTree(S)
    branches = []
    for tp in tips:
        path = np.array(tp['path'])                                   # tip -> inward
        dd, jj = spine_tree.query(path)
        rg = np.interp(tt[jj], girth[:, 0], girth[:, 2])
        inside = np.where(dd < rg * 1.4 + 0.004 * H)[0]
        cut = inside[0] if len(inside) else len(path) - 1
        if cut < 3: continue
        route = path[:cut + 1][::-1]                                   # spine -> tip
        ta = float(tt[jj[cut]])
        # smooth and resample to 12 points
        seg = np.linalg.norm(np.diff(route, axis=0), axis=1); cum = np.concatenate([[0], np.cumsum(seg)])
        if cum[-1] < 0.05 * H: continue
        route = np.array([np.interp(np.linspace(0, cum[-1], 24), cum, route[:, j]) for j in range(3)]).T
        route = smooth1(route, 3)[::2]
        route = np.vstack([route, path[:1]])                          # end exactly at the tip
        rad = [float(R[sk_tree.query(q)[1]]) for q in route]
        origin = bez(Pc, [ta])[0]
        branches.append({'t': round(ta, 4), 'route': (route - origin).round(4).tolist(),
                         'r0': round(float(np.clip(np.median(rad[:3]), 0.003 * H, 0.02 * H)), 4),
                         'r1': round(float(np.clip(np.median(rad[-4:]), 0.002 * H, 0.008 * H)), 4)})
    # claw roots: where the solid meets the ground, outside the flare
    j0 = int((0.012 * H - lo[1]) / vs); sl = solid[:, j0, :]
    fx, fz = (P0[0] - lo[0]) / vs, (P0[2] - lo[2]) / vs
    gi, gk = np.meshgrid(np.arange(sl.shape[0]), np.arange(sl.shape[1]), indexing='ij')
    rflare = float(girth[0, 2]) * 1.15 / vs
    out = sl & (np.hypot(gi - fx, gk - fz) > rflare)
    lab, n = ndimage.label(out)
    roots = []
    for c in range(1, n + 1):
        msk = lab == c
        if msk.sum() < 6: continue
        dx, dz = (gi[msk] - fx) * vs, (gk[msk] - fz) * vs; dist = np.hypot(dx, dz)
        far = dist.argmax()
        roots.append({'az': round(float(np.arctan2(dz[far], dx[far])), 4), 'reach': round(float(dist.max()), 4),
                      'r0': round(float(np.sqrt(msk.sum() / np.pi) * vs), 4)})
    roots.sort(key=lambda r: r['az'])
    return {'height': float(H), 'spine': Pc.round(4).tolist(), 'spine_err': round(spine_err, 4), 'girth': girth.round(4).tolist(), 'girth_raw': girth_raw.round(4).tolist(),
            'branches': branches, 'roots': roots}


def bake_bark(m, shape, out_dir, TW=256, TH=1024, SS=2, y_from=0.3, y_to=0.8):
    """Unwrap the trunk round its spine between two heights: colour, normal, roughness and the
    surface's radius (a height map the generator displaces its tube by). The strip is sheared so
    the rope's strands run straight down it, and cross-faded top to bottom so it tiles."""
    P, Nv, UV, I = m['P'], m['N'], m['UV'], m['I']
    Pc = np.array(shape['spine']); H = shape['height']; girth = np.array(shape['girth'])
    tt = np.linspace(0, 1, 801); SP = bez(Pc, tt)
    t0 = tt[np.argmin(np.abs(SP[:, 1] - y_from * H))]; t1 = tt[np.argmin(np.abs(SP[:, 1] - y_to * H))]
    tt = np.linspace(t0, t1, 400); SP = bez(Pc, tt); ST = norm(np.gradient(SP, axis=0))
    cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(SP, axis=0), axis=1))]); Ls = float(cum[-1])
    # parallel-transport frame
    Nf = np.zeros_like(ST); Bf = np.zeros_like(ST); e = np.array([1.0, 0, 0])
    for i, T in enumerate(ST):
        v = np.cross(T, e); v /= np.linalg.norm(v); e = np.cross(v, T); Nf[i] = e; Bf[i] = v
    # vertex coords: s, theta, r
    j = cKDTree(SP).query(P)[1]; q = P - SP[j]
    along = (q * ST[j]).sum(1); sv = cum[j] + along
    x, y = (q * Nf[j]).sum(1), (q * Bf[j]).sum(1); th = np.arctan2(y, x); r = np.hypot(x, y)
    rg = np.interp(tt[j], girth[:, 0], girth[:, 2])
    keep = (r < rg * 1.8) & (sv > -0.02) & (sv < Ls + 0.02)
    tri = I[keep[I].all(1)]
    BW, BH = TW * SS, TH * SS
    u = (th / (2 * np.pi) + 0.5) * BW; v = sv / Ls * BH
    xy = np.stack([u, v], 1)[tri]
    # triangles across the seam: move them to one side and draw them twice
    span = xy[:, :, 0].max(1) - xy[:, :, 0].min(1); wrap = span > BW / 2
    xw = xy[wrap].copy(); xw[:, :, 0] = np.where(xw[:, :, 0] < BW / 2, xw[:, :, 0] + BW, xw[:, :, 0])
    xw2 = xw.copy(); xw2[:, :, 0] -= BW
    XY = np.concatenate([xy[~wrap], xw, xw2]); TR = np.concatenate([tri[~wrap], tri[wrap], tri[wrap]])
    dPdu, dPdb = tri_frames(P, UV, I)
    # triangle ids must index the full mesh for the frames
    tid_map = np.concatenate([np.where(keep[I].all(1))[0][~wrap], np.where(keep[I].all(1))[0][wrap], np.where(keep[I].all(1))[0][wrap]])
    attrs = np.concatenate([UV, Nv, r[:, None]], 1)[TR]
    buf, tid, cov = raster(XY, attrs, r[TR], BW, BH, True)
    t = tid_map[np.clip(tid, 0, None)]
    tex = {k: np.asarray(tex_image(m, k).convert('RGB'), np.float32) / 255 for k in ('baseColorTexture', 'normal', 'metallicRoughnessTexture')}
    uvs = buf[..., :2]; nrm = norm(buf[..., 2:5]); rad = buf[..., 5]
    nw = from_tangent(sample(tex['normal'], uvs) * 2 - 1, nrm, dPdu[t], dPdb[t])
    # the tube's frame per texel
    rows = np.clip(((np.arange(BH) + 0.5) / BH * 399).astype(int), 0, 399)
    thc = ((np.arange(BW) + 0.5) / BW - 0.5) * 2 * np.pi
    Nr = Nf[rows][:, None] * np.cos(thc)[None, :, None] + Bf[rows][:, None] * np.sin(thc)[None, :, None]
    Tc = -Nf[rows][:, None] * np.sin(thc)[None, :, None] + Bf[rows][:, None] * np.cos(thc)[None, :, None]
    Bt = -np.broadcast_to(ST[rows][:, None], Nr.shape)
    tn = to_tangent(nw, Nr, Tc, Bt); tn[..., 2] = np.abs(tn[..., 2]); tn = norm(tn)
    bc = sample(tex['baseColorTexture'], uvs); rm = sample(tex['metallicRoughnessTexture'], uvs)
    rad = fill_empty(rad, cov); bc = fill_empty(bc, cov); rm = fill_empty(rm, cov); tn = fill_empty(tn, cov)
    rel = rad / np.maximum(rad.mean(1, keepdims=True), 1e-6)       # radius relative to the row's mean
    # the twist: the shear that makes the strands run straight down the strip
    best, shear = 1e9, 0.0
    for sh_ in np.linspace(-1.5, 1.5, 121):                           # u per full strip height
        dv = 16; du = sh_ * dv / BH * BW
        a = rel[:-dv]; b = np.roll(rel[dv:], -int(round(du)), axis=1)
        err = np.abs(a - b).mean()
        if err < best: best, shear = err, sh_
    def unshear(img):
        out = np.empty_like(img)
        for i in range(BH): out[i] = np.roll(img[i], -int(round(shear * i / BH * BW)), axis=0)
        return out
    bc, rm, tn, rel = unshear(bc), unshear(rm), unshear(tn), unshear(rel)
    # tile top to bottom: cross-fade the last 20 % into the first
    f = int(BH * 0.2)
    def tile(img):
        img = img.copy(); w = (np.arange(f) / f)[:, None] if img.ndim == 2 else (np.arange(f) / f)[:, None, None]
        img[:f] = img[:f] * w + img[-f:] * (1 - w)
        return img[:BH - f]
    bc, rm, tn, rel = tile(bc), tile(rm), tile(tn), tile(rel)
    h = bc.shape[0]; oh = TH * h // BH
    down = lambda a: np.asarray(Image.fromarray(a.astype(np.float32)).resize((TW, oh), Image.BOX)) if a.ndim == 2 else \
        np.stack([np.asarray(Image.fromarray(a[..., c].astype(np.float32)).resize((TW, oh), Image.BOX)) for c in range(a.shape[2])], 2)
    bc, rm, tn, rel = down(bc), down(rm), norm(down(tn)), down(rel)
    to8 = lambda a: (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(to8(bc)).save(out_dir / 'bark_basecolor.jpg', quality=92)
    Image.fromarray(to8(tn * 0.5 + 0.5)).save(out_dir / 'bark_normal.png', optimize=True)
    orm = np.stack([np.ones_like(rm[..., 0]), rm[..., 1], np.zeros_like(rm[..., 0])], 2)
    Image.fromarray(to8(orm)).save(out_dir / 'bark_orm.jpg', quality=92)
    hmin, hmax = float(rel.min()), float(rel.max())
    # the height is for displacing a coarse tube: keep the strands, drop what the normal map carries
    Image.fromarray(to8(ndimage.gaussian_filter((rel - hmin) / (hmax - hmin), (3, 4), mode='wrap'))).save(out_dir / 'bark_height.png', optimize=True)
    tile_len = Ls * (h / BH)                                           # model units of trunk per texture repeat
    gref = float(np.interp((t0 + t1) / 2, girth[:, 0], girth[:, 2]))
    turns = shear / (Ls)                                               # strand turns per model unit
    return {'tile': round(tile_len, 4), 'gref': round(gref, 4), 'twist': round(float(turns), 4),
            'height_range': [round(hmin, 4), round(hmax, 4)], 'size': [TW, oh]}


def bake_shape(src, out):
    m = load_mesh(src); P, I = m['P'], m['I']
    att = json.load(open(out / 'attach.json'))
    shape = measure_trunk(P, I, att['tips'], np.array(att['foot']))
    shape['bark'] = bake_bark(m, shape, out)
    json.dump(shape, open(out / 'shape.json', 'w'), separators=(',', ':'))
    b = shape['bark']
    print(f"shape: spine fit ±{shape['spine_err']:.3f}, {len(shape['branches'])} crown branches, {len(shape['roots'])} roots, "
          f"twist {b['twist']:.2f} turns/unit, bark {b['size'][0]}x{b['size'][1]} per {b['tile']:.3f} of trunk")


# ----------------------------------------------------------------------------- pod
def bake_pod(src, out, TW=1024, TH=512, SS=2, grid=((48, 32), (18, 12))):
    """A closed, roughly egg-shaped part (盐窗囊's pod) -> a displaced sphere grid with the high-poly
    baked onto it. The map is spherical about the part's centre with the poles on its sides (+-z), so
    the window at the top and the base lie on the equator; the outermost surface along each ray wins."""
    m = load_mesh(src); P, Nv, UV, I = m['P'], m['N'], m['UV'], m['I']
    lo, hi = P.min(0), P.max(0); c = (lo + hi) / 2
    base = np.array([c[0], lo[1], c[2]])
    d = P - c; r = np.linalg.norm(d, axis=1)
    lon = np.arctan2(d[:, 1], d[:, 0]); lat = np.arcsin(np.clip(d[:, 2] / np.maximum(r, 1e-9), -1, 1))
    u = (lon + np.pi) / (2 * np.pi); v = (np.pi / 2 - lat) / np.pi
    BW, BH = TW * SS, TH * SS
    tu = u[I].copy(); cross = tu.max(1) - tu.min(1) > 0.5
    tu[cross] = np.where(tu[cross] < 0.5, tu[cross] + 1, tu[cross])          # seam: unwrap to the right
    xy = np.stack([tu * BW, v[I] * BH], 2)
    xy = np.concatenate([xy, xy[cross] - [BW, 0]])                          # and the copy that wraps to the left
    attrs = np.concatenate([UV, Nv, r[:, None]], 1)[I]; attrs = np.concatenate([attrs, attrs[cross]])
    depth = r[I]; depth = np.concatenate([depth, depth[cross]])
    buf, tid, cov = raster(xy, attrs, depth, BW, BH, True)
    # the pole caps are pinched: fill what the raster missed from the neighbours
    uvs = fill_empty(buf[..., :2], cov); nrm = norm(fill_empty(buf[..., 2:5], cov)); R = fill_empty(buf[..., 5], cov)
    src_tri = np.concatenate([np.arange(len(I)), np.nonzero(cross)[0]])
    t = src_tri[np.clip(fill_empty(tid[..., None], cov)[..., 0], 0, None)]
    dPdu, dPdb = tri_frames(P, UV, I)
    tex = {k: np.asarray(tex_image(m, k).convert('RGB'), np.float32) / 255 for k in ('baseColorTexture', 'normal', 'metallicRoughnessTexture')}
    nw = from_tangent(sample(tex['normal'], uvs) * 2 - 1, nrm, dPdu[t], dPdb[t])

    # the low surface: the radius map smoothed to what the grid can carry
    def smoothR(sig):
        return ndimage.gaussian_filter(R, (sig * BH / BW, sig), mode=('nearest', 'wrap'))
    Rl = smoothR(BW / grid[0][0] / 2.5)
    def surf_at(gu, gv, Rm):
        lo_ = gu * 2 * np.pi - np.pi; la = np.pi / 2 - gv * np.pi
        dirs = np.stack([np.cos(la) * np.cos(lo_), np.cos(la) * np.sin(lo_), np.sin(la)], -1)
        x = np.clip(gu * BW - 0.5, 0, BW - 1); y = np.clip(gv * BH - 0.5, 0, BH - 1)
        rr = ndimage.map_coordinates(Rm, [y.ravel(), x.ravel()], order=1, mode='nearest').reshape(gu.shape)
        return c + dirs * rr[..., None], dirs
    gu, gv = np.meshgrid((np.arange(BW) + 0.5) / BW, (np.arange(BH) + 0.5) / BH)
    S0, dirs = surf_at(gu, gv, Rl)
    Su = np.roll(S0, -1, 1) - np.roll(S0, 1, 1)
    Sv = np.concatenate([S0[1:2] - S0[:1], S0[2:] - S0[:-2], S0[-1:] - S0[-2:-1]], 0)
    Nc = norm(np.cross(Su, Sv)); Nc *= np.sign((Nc * dirs).sum(-1, keepdims=True) + 1e-9)
    tn = to_tangent(nw, Nc, Su, -Sv); tn[..., 2] = np.abs(tn[..., 2]); tn = norm(tn)
    def down(a): return a.reshape(TH, SS, TW, SS, -1).mean((1, 3))
    bc = down(sample(tex['baseColorTexture'], uvs)); rm = down(sample(tex['metallicRoughnessTexture'], uvs)); tn = norm(down(tn))
    to8 = lambda a: (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)
    orm = np.stack([np.ones_like(rm[..., 0]), rm[..., 1], np.zeros_like(rm[..., 0])], 2)

    # where the window is: the amber texels, seen from the axis
    vb = sample(tex['baseColorTexture'], UV)
    amber = (vb[:, 0] - vb[:, 2] > 0.35) & (vb[:, 1] < 0.65 * vb[:, 0])
    wdir = (P[amber] - base) * [1, 0, 1]; wdir = norm(wdir.mean(0)) if amber.any() else np.array([0, 0, 1.0])
    wy = float(np.median(P[amber, 1]) - lo[1]) / float(hi[1] - lo[1]) if amber.any() else 0.8
    rad = np.linalg.norm((P - base) * [1, 0, 1], axis=1)

    g = GLBWriter()
    tb = g.image(enc_jpg(to8(bc), 92), 'image/jpeg', 'pod_basecolor')
    tnn = g.image(enc_png(to8(tn * 0.5 + 0.5)), 'image/png', 'pod_normal')
    tr = g.image(enc_jpg(to8(orm), 92), 'image/jpeg', 'pod_orm')
    mat = g.material({'name': 'pod', 'pbrMetallicRoughness': {'baseColorTexture': {'index': tb}, 'metallicRoughnessTexture': {'index': tr},
                                                              'metallicFactor': 0.0, 'roughnessFactor': 1.0},
                      'normalTexture': {'index': tnn}})
    tris = []
    for lod, (Cn, Rn) in enumerate(grid):
        Rg = smoothR(BW / Cn / 2.5)
        uu = np.linspace(0, 1, Cn + 1); vv = np.linspace(0, 1, Rn + 1)
        GU, GV = np.meshgrid(uu, vv)
        Pg, dg = surf_at(GU, GV, Rg)
        e = 1e-3
        Su_ = surf_at(GU + e, GV, Rg)[0] - surf_at(GU - e, GV, Rg)[0]
        Sv_ = surf_at(GU, np.clip(GV + e, 0, 1), Rg)[0] - surf_at(GU, np.clip(GV - e, 0, 1), Rg)[0]
        Ng = norm(np.cross(Su_, Sv_)); Ng *= np.sign((Ng * dg).sum(-1, keepdims=True) + 1e-9)
        Ng[0] = [0, 0, 1]; Ng[-1] = [0, 0, -1]                              # the poles
        Tg = np.concatenate([norm(Su_ + 1e-12), np.ones(Su_.shape[:2] + (1,))], 2)
        Tg[0, :, :3] = [1, 0, 0]; Tg[-1, :, :3] = [1, 0, 0]
        bt = np.cross(Ng, Tg[..., :3]); Tg[..., 3] = np.where((bt * -Sv_).sum(-1) >= 0, 1.0, -1.0)
        idx = []
        for j in range(Rn):
            for i in range(Cn):
                a_ = j * (Cn + 1) + i; b_ = a_ + 1; c_ = a_ + Cn + 1; d_ = c_ + 1
                if j > 0: idx += [a_, c_, b_]
                if j < Rn - 1: idx += [b_, c_, d_]
        I2 = np.array(idx).reshape(-1, 3)
        Pf = Pg.reshape(-1, 3); p0 = Pf[I2[:, 0]]; fn = np.cross(Pf[I2[:, 1]] - p0, Pf[I2[:, 2]] - p0)
        if (fn * Ng.reshape(-1, 3)[I2[:, 0]]).sum() < 0: I2 = I2[:, [0, 2, 1]]
        g.mesh(f'pod_LOD{lod}', Pf - base, Ng.reshape(-1, 3), np.stack([GU, GV], 2).reshape(-1, 2), I2, mat, T=Tg.reshape(-1, 4))
        tris.append(len(I2))
    g.write(out, extras={'kind': 'vesper-pod', 'length': float(hi[1] - lo[1]), 'radius': float(np.percentile(rad, 98)),
                         'window': [round(float(x), 4) for x in wdir], 'window_height': round(wy, 3),
                         'axis': [0, 1, 0], 'origin': 'the base of the pod', 'source_tris': int(len(I)), 'lod_tris': tris})
    print(f'pod: {len(I)} tris -> LOD0 {tris[0]}, LOD1 {tris[1]}; window {np.round(wdir, 2)} at {wy:.2f}; texture {TW}x{TH}; {out.stat().st_size / 1e6:.2f} MB')


# ----------------------------------------------------------------------------- stem
def bake_stem(src, out, TW=256, TH=512, SS=2, fade=0.15):
    """A straight stem segment (霜绒毯's stolon, with its node ring) -> a texture for the generator's tubes:
    u once round, v along, tiling along v. Unwrapped about the segment's long axis; the outermost
    surface wins; the cut ends are left out and the ends cross-faded so the repeats join."""
    m = load_mesh(src); P, Nv, UV, I = m['P'], m['N'], m['UV'], m['I']
    c = P.mean(0); ax = np.linalg.svd(P - c, full_matrices=False)[2][0]
    if ax[np.argmax(np.abs(ax))] < 0: ax = -ax
    e = norm(np.cross(ax, [0, 0, 1]) if abs(ax[2]) < 0.9 else np.cross(ax, [0, 1, 0])); V = np.cross(ax, e)
    q = P - c; a = q @ ax; qp = q - np.outer(a, ax); r = np.linalg.norm(qp, axis=1)
    ang = np.arctan2(qp @ V, qp @ e)
    a0, a1 = a.min() + 0.06 * np.ptp(a), a.max() - 0.06 * np.ptp(a)     # leave out the cut faces
    u = (ang + np.pi) / (2 * np.pi); v = (a - a0) / (a1 - a0)
    BW, BH = TW * SS, TH * SS
    tu = u[I].copy(); cross_ = tu.max(1) - tu.min(1) > 0.5
    tu[cross_] = np.where(tu[cross_] < 0.5, tu[cross_] + 1, tu[cross_])
    xy = np.stack([tu * BW, v[I] * BH], 2); xy = np.concatenate([xy, xy[cross_] - [BW, 0]])
    attrs = np.concatenate([UV, Nv, r[:, None]], 1)[I]; attrs = np.concatenate([attrs, attrs[cross_]])
    depth = r[I]; depth = np.concatenate([depth, depth[cross_]])
    buf, tid, cov = raster(xy, attrs, depth, BW, BH, True)
    uvs = fill_empty(buf[..., :2], cov); nrm = norm(fill_empty(buf[..., 2:5], cov)); R = fill_empty(buf[..., 5], cov)
    src_tri = np.concatenate([np.arange(len(I)), np.nonzero(cross_)[0]])
    t = src_tri[np.clip(fill_empty(tid[..., None], cov)[..., 0], 0, None)]
    dPdu, dPdb = tri_frames(P, UV, I)
    tex = {k: np.asarray(tex_image(m, k).convert('RGB'), np.float32) / 255 for k in ('baseColorTexture', 'normal', 'metallicRoughnessTexture')}
    nw = from_tangent(sample(tex['normal'], uvs) * 2 - 1, nrm, dPdu[t], dPdb[t])
    # the low surface: a plain cylinder; the ring and the bumps go to the normal map
    gu = (np.arange(BW) + 0.5) / BW; th = gu * 2 * np.pi - np.pi
    radial = np.cos(th)[:, None] * e + np.sin(th)[:, None] * V; tang = -np.sin(th)[:, None] * e + np.cos(th)[:, None] * V
    Nc = np.broadcast_to(radial, (BH, BW, 3)); Su = np.broadcast_to(tang, (BH, BW, 3)); Sv = np.broadcast_to(ax, (BH, BW, 3))
    tn = to_tangent(nw, Nc, Su, -Sv); tn[..., 2] = np.abs(tn[..., 2]); tn = norm(tn)
    bc = sample(tex['baseColorTexture'], uvs); rm = sample(tex['metallicRoughnessTexture'], uvs)
    # tile along v: the last `fade` of the length blends into the first, then is dropped
    def tile(img):
        k = int(BH * fade); w = np.linspace(0, 1, k)[:, None, None] if img.ndim == 3 else np.linspace(0, 1, k)[:, None]
        head = img[:k] * w + img[-k:] * (1 - w)
        return np.concatenate([head, img[k:-k]], 0)
    bc, rm, tn, Rt = tile(bc), tile(rm), norm(tile(tn)), tile(R)
    H2 = bc.shape[0] // SS * SS
    def down(a): a = a[:H2]; return a.reshape(H2 // SS, SS, TW, SS, -1).mean((1, 3))
    bc, rm, tn = down(bc), down(rm), norm(down(tn)); Rt = down(Rt[..., None])[..., 0]
    prof = Rt.mean(1); R0 = float(np.median(prof)); ring = float((np.argmax(prof) + 0.5) / len(prof))
    seg_len = float((a1 - a0) * (1 - fade))                              # the length one repeat covers
    to8 = lambda x: (np.clip(x, 0, 1) * 255 + 0.5).astype(np.uint8)
    orm = np.stack([np.ones_like(rm[..., 0]), rm[..., 1], np.zeros_like(rm[..., 0])], 2)
    g = GLBWriter()
    tb = g.image(enc_jpg(to8(bc), 92), 'image/jpeg', 'stem_basecolor')
    tnn = g.image(enc_png(to8(tn * 0.5 + 0.5)), 'image/png', 'stem_normal')
    tr = g.image(enc_jpg(to8(orm), 92), 'image/jpeg', 'stem_orm')
    mat = g.material({'name': 'stem', 'pbrMetallicRoughness': {'baseColorTexture': {'index': tb}, 'metallicRoughnessTexture': {'index': tr},
                                                               'metallicFactor': 0.0, 'roughnessFactor': 1.0}, 'normalTexture': {'index': tnn}})
    # a preview mesh: the segment as a plain cylinder carrying the texture once
    n, k = 12, 8; Pp, Np, Tp, Ip = [], [], [], []
    for j in range(k + 1):
        for i in range(n + 1):
            th_ = i / n * 2 * np.pi - np.pi; rd = np.cos(th_) * e + np.sin(th_) * V
            Pp.append(ax * (j / k - 0.5) * seg_len + rd * R0); Np.append(rd); Tp.append([i / n, j / k])
            if i < n and j < k: a_ = j * (n + 1) + i; Ip += [[a_, a_ + n + 1, a_ + 1], [a_ + 1, a_ + n + 1, a_ + n + 2]]
    Pp, Np, Tp, Ip = map(np.array, (Pp, Np, Tp, Ip))
    p0 = Pp[Ip[:, 0]]; fn = np.cross(Pp[Ip[:, 1]] - p0, Pp[Ip[:, 2]] - p0)
    if (fn * Np[Ip[:, 0]]).sum() < 0: Ip = Ip[:, [0, 2, 1]]
    g.mesh('stem_LOD0', Pp, Np, Tp, Ip, mat)
    g.write(out, extras={'kind': 'vesper-stem', 'radius': R0, 'length': seg_len, 'ring': round(ring, 4),
                         'u': 'once round (right-handed about the axis)', 'v': 'along, tiling; one repeat = length'})
    print(f'stem: {len(I)} tris -> {TW}x{bc.shape[0]} tiling texture; radius {R0:.4f}, repeat {seg_len:.3f}, ring at v {ring:.2f}; {out.stat().st_size / 1e6:.2f} MB')


# ----------------------------------------------------------------------------- fan
def fan_frame(P):
    """潮扇's frame: the origin at the top of the narrowest stretch of the stipe (above the holdfast),
    the fan's plane by PCA (n toward +z, e2 up in it, e1 = e2 x n), and which vertices are the fan."""
    H = float(P[:, 1].max())
    ys = np.linspace(0.04 * H, 0.25 * H, 43); wid = []
    for y in ys:
        sel = np.abs(P[:, 1] - y) < 0.006 * H
        wid.append(np.ptp(P[sel, 0]) + np.ptp(P[sel, 2]) if sel.sum() > 3 else 9.0)
    wid = np.array(wid); k = int(np.nonzero(wid < 1.25 * wid.min())[0].max())
    sel = np.abs(P[:, 1] - ys[k]) < 0.006 * H; O = P[sel].mean(0)
    fan = P[:, 1] > O[1] - 0.004 * H
    q = P - O
    c_ = q[fan].mean(0); nrm = np.linalg.svd(q[fan] - c_, full_matrices=False)[2][2]
    if nrm[2] < 0: nrm = -nrm                                              # facing +z (the model's front)
    e2 = norm(np.array([0, 1.0, 0]) - nrm * nrm[1]); e1 = np.cross(e2, nrm)    # e1 x e2 = n
    return O, e1, e2, nrm, fan


def clip_below(P, N, UV, I, c):
    """Triangles below y = c, those across it clipped at it (new corners interpolated)."""
    y = P[I][:, :, 1]; below = y < c
    keep = I[below.all(1)]; cross = I[below.any(1) & ~below.all(1)]
    P, N, UV = list(P), list(N), list(UV); out = [keep]
    def mid(a, b):
        f = (c - P[a][1]) / (P[b][1] - P[a][1])
        P.append(P[a] + (P[b] - P[a]) * f); N.append(N[a] + (N[b] - N[a]) * f); UV.append(UV[a] + (UV[b] - UV[a]) * f)
        return len(P) - 1
    tris = []
    for t in cross:
        poly = []
        for k in range(3):
            a, b = t[k], t[(k + 1) % 3]
            if P[a][1] < c: poly.append(a)
            if (P[a][1] < c) != (P[b][1] < c): poly.append(mid(a, b))
        for k in range(1, len(poly) - 1): tris.append([poly[0], poly[k], poly[k + 1]])
    if tris: out.append(np.array(tris, np.int64))
    return np.array(P), norm(np.array(N)), np.array(UV), np.vstack(out)


def bake_foot(src, out, overlap=0.004, lods=(0.45, 0.14), TS=1024):
    """潮扇's holdfast and the stipe up to the fan's origin, as modelled: the red-brown pad gripping the
    rock, and the stipe rising out of it. Kept as a mesh (simplified by meshoptimizer), in the fan's
    frame (x along e1, y along e2, z along n, the origin at the fan's origin), so the generator puts it
    under each fan with the fan's own transform. The source atlas is kept at TS with everything outside
    the foot's charts filled from their edges (smaller, and no dark seams)."""
    import subprocess
    from PIL import ImageDraw
    m = load_mesh(src); P, Nv, UV, I = m['P'], m['N'], m['UV'], m['I']
    H = float(P[:, 1].max())
    O, e1, e2, nrm, _ = fan_frame(P)
    # the neck: the stipe's radius at the origin (the fan's closed sleeve starts from a ring this size)
    R = np.stack([e1, e2, nrm])                                            # rows: model -> fan frame
    q = (P - O) @ R.T
    slab = np.abs(q[:, 1]) < 0.01 * H
    neck = float(np.median(np.hypot(q[slab, 0], q[slab, 2])))
    # everything below the origin (just past it, inside the fan's sleeve): the holdfast and the whole
    # stipe. The fan's blade only starts above (cut higher, it shows as shards).
    # cut clean at y = overlap·H: triangles across it are clipped (the part below kept, its corners
    # interpolated), so the stipe ends in a level edge inside the fan's sleeve
    Nf0 = norm(Nv @ R.T); cut = overlap * H
    q, Nf0, UV, If = clip_below(q, Nf0, UV, I, cut)
    Nv = Nf0 @ R                                                           # (back to model axes for the common path below)
    # the stipe's cross-section at the origin: a fat, kidney-shaped column, not round and not centred
    # on the fan's origin (where the ribs meet, on its side). The fan's sleeve starts as this ellipse.
    # its outline over the band the fan's sleeve covers (from a little below the origin to the cut):
    # the centre, and the farthest reach in 32 directions round it (the sleeve follows this outline)
    A_, B_, C_ = q[If[:, 0]], q[If[:, 1]], q[If[:, 2]]; seg = []
    for yc in np.linspace(-0.02 * H, 0.9 * cut, 7):
        for p1, p2 in ((A_, B_), (B_, C_), (C_, A_)):
            cr = (p1[:, 1] < yc) != (p2[:, 1] < yc)
            f = (yc - p1[cr, 1]) / (p2[cr, 1] - p1[cr, 1]); seg.append(p1[cr] + (p2[cr] - p1[cr]) * f[:, None])
    seg = np.vstack(seg); seg = seg[np.hypot(seg[:, 0], seg[:, 2]) < 0.15 * H]
    lo_s, hi_s = seg.min(0), seg.max(0)
    neck_c = [float((lo_s[0] + hi_s[0]) / 2), float((lo_s[2] + hi_s[2]) / 2)]
    neck_ab = [float((hi_s[0] - lo_s[0]) / 2), float((hi_s[2] - lo_s[2]) / 2)]
    ang = np.arctan2(seg[:, 0] - neck_c[0], seg[:, 2] - neck_c[1]); rr_ = np.hypot(seg[:, 0] - neck_c[0], seg[:, 2] - neck_c[1])
    nb_ = 32; bins = ((ang + np.pi) / (2 * np.pi) * nb_).astype(int) % nb_
    outline = np.zeros(nb_); np.maximum.at(outline, bins, rr_)
    outline = np.maximum(outline, np.roll(outline, 1)); outline = np.maximum(outline, np.roll(outline, -1))   # a little round
    print(f'  stipe at the origin: centre {np.round(neck_c, 4)} from it, half-widths {np.round(neck_ab, 4)}, reach {outline.min():.4f}..{outline.max():.4f}')
    Nf = norm(Nv @ R.T)
    used = np.unique(If); remap = -np.ones(len(q), np.int64); remap[used] = np.arange(len(used))
    Pq, Nq, UVq, Iq = q[used], Nf[used], UV[used], remap[If]
    g = GLBWriter()
    # textures: the foot's charts, grown, and the rest bled from them
    mask = Image.new('L', (TS, TS), 0); d = ImageDraw.Draw(mask)
    for t in UVq[Iq] * TS: d.polygon([tuple(x_) for x_ in t], fill=255)
    cov = ndimage.binary_dilation(np.asarray(mask) > 0, iterations=3)
    imgs = {}
    for slot in ('baseColorTexture', 'normal', 'metallicRoughnessTexture'):
        arr = np.asarray(tex_image(m, slot).convert('RGB').resize((TS, TS), Image.LANCZOS), np.float32) / 255
        imgs[slot] = (np.clip(fill_empty(arr, cov), 0, 1) * 255 + 0.5).astype(np.uint8)
    tb = g.image(enc_jpg(imgs['baseColorTexture'], 92), 'image/jpeg', 'foot_basecolor')
    tn = g.image(enc_jpg(imgs['normal'], 94), 'image/jpeg', 'foot_normal')
    tr = g.image(enc_jpg(imgs['metallicRoughnessTexture'], 92), 'image/jpeg', 'foot_mr')
    pbr = (m['material'] or {}).get('pbrMetallicRoughness', {})
    mat = g.material({'name': 'foot', 'doubleSided': False,
                      'pbrMetallicRoughness': {'baseColorTexture': {'index': tb}, 'metallicRoughnessTexture': {'index': tr},
                                               'metallicFactor': pbr.get('metallicFactor', 1.0), 'roughnessFactor': pbr.get('roughnessFactor', 1.0)},
                      'normalTexture': {'index': tn}})
    tris = []
    for lod, ratio in enumerate(lods):
        req = json.dumps({'P': Pq.astype(np.float32).ravel().tolist(), 'I': Iq.ravel().tolist(), 'ratio': ratio, 'error': 0.05})
        res = json.loads(subprocess.run(['node', str(pathlib.Path(__file__).parent / 'meshopt-simplify.mjs')], input=req,
                                        capture_output=True, text=True, check=True, cwd=ROOT).stdout)
        I2 = np.array(res['I'], np.int64).reshape(-1, 3)
        u2 = np.unique(I2); rm_ = -np.ones(len(Pq), np.int64); rm_[u2] = np.arange(len(u2))
        g.mesh(f'foot_LOD{lod}', Pq[u2], Nq[u2], UVq[u2], rm_[I2], mat)
        tris.append(len(I2))
    lo, hi = Pq.min(0), Pq.max(0)
    g.write(out, extras={
        'kind': 'vesper-foot', 'source_tris': int(len(If)), 'lod_tris': tris, 'neck': round(neck, 5),
        'neck_c': [round(x_, 5) for x_ in neck_c], 'neck_ab': [round(x_, 5) for x_ in neck_ab],   # the stipe's section at the origin (x, z)
        'neck_r': [round(float(x_), 5) for x_ in outline],   # its reach round neck_c, 32 directions: angle atan2(x, z) from -pi
        'min': lo.round(5).tolist(), 'max': hi.round(5).tolist(),
        'frame': 'the fan\'s (fan.glb extras): x along e1, y along e2, z along n, origin at the fan\'s origin; model units',
        'mesh': 'foot_LOD*: the holdfast and the stipe up to the fan\'s origin'})
    print(f'foot: {len(If)} tris -> LOD0 {tris[0]}, LOD1 {tris[1]}; neck {neck:.4f}; y {lo[1]:.3f}..{hi[1]:.3f}; '
          f'footprint {hi[0] - lo[0]:.3f} x {hi[2] - lo[2]:.3f}; {out.stat().st_size / 1e6:.2f} MB')


def bake_fan(src, out, TW=1024, TH=512, SS=2, grid=((36, 14), (14, 6)), HC=(33, 17)):
    """A pleated fan on a stipe (潮扇) -> a card in polar coordinates about the stipe top, where the ribs
    meet: u across the fan (the angle), v out along a rib (the radius over that rib's length). The
    high-poly blade is baked onto it as for the leaves (cut-out colour, normal and roughness maps), and
    the extras describe the open shape so a generator can fold it: the fan's plane (e1 across, e2 up,
    n = e1 x e2), the angle range, each rib's length, the surface's height off the plane (a grid), and
    where the modelled ribs lie (u), which is where the folds go. The holdfast and the stipe below the
    fan are left to the generator."""
    m = load_mesh(src); P, Nv, UV, I = m['P'], m['N'], m['UV'], m['I']
    H = float(P[:, 1].max())
    O, e1, e2, nrm, fan = fan_frame(P)
    q = P - O
    x, y, h = q @ e1, q @ e2, q @ nrm
    a = np.arctan2(x, y); r = np.hypot(x, y)
    far = fan & (r > 0.25 * r[fan].max())
    amin, amax = np.percentile(a[far], 0.1), np.percentile(a[far], 99.9)
    pad = 0.015 * (amax - amin); amin -= pad; amax += pad
    # each rib's length: the outermost vertex per angle, an envelope over the knobs of the margin
    nb = 96; edges = np.linspace(amin, amax, nb + 1); rm = np.zeros(nb)
    for i in range(nb):
        s_ = fan & (a >= edges[i]) & (a < edges[i + 1]); rm[i] = r[s_].max() if s_.any() else 0
    rm = np.where(rm > 0, rm, np.interp(np.arange(nb), np.nonzero(rm > 0)[0], rm[rm > 0]))
    rm = smooth1(ndimage.maximum_filter1d(rm, 5), 2) * 1.02
    ac = (edges[:-1] + edges[1:]) / 2
    rib_len = lambda aa: np.interp(aa, ac, rm)
    u = (a - amin) / (amax - amin); v = r / rib_len(a)
    It = I[fan[I].all(1)]
    It = It[np.ptp(u[It], 1) < 0.25]                                       # not the slivers round the origin
    # the height off the plane, smoothed to what a card can carry: the middle of the two faces
    LW, LH = 256, 128
    xy = np.stack([u * LW, v * LH], 1)[It]
    fb = [raster(xy, h[It][..., None], h[It], LW, LH, keep) for keep in (True, False)]
    cov = fb[0][2] & fb[1][2]
    mid = fill_empty(((fb[0][0] + fb[1][0]) / 2), cov)[..., 0]
    mid = ndimage.gaussian_filter(mid, (LH / HC[1] * 0.7, LW / HC[0] * 0.7), mode='nearest')
    def hmid(uu, vv):
        return ndimage.map_coordinates(mid, [np.clip(vv * LH - 0.5, 0, LH - 1).ravel(), np.clip(uu * LW - 0.5, 0, LW - 1).ravel()],
                                       order=1, mode='nearest').reshape(np.shape(uu))
    def surf(uu, vv):
        uu = np.asarray(uu, float); vv = np.asarray(vv, float)
        aa = amin + np.clip(uu, 0, 1) * (amax - amin); rr = np.clip(vv, 0, 1) * rib_len(aa)
        return O + (np.sin(aa) * rr)[..., None] * e1 + (np.cos(aa) * rr)[..., None] * e2 + hmid(uu, vv)[..., None] * nrm
    rel = h - hmid(u, v)
    BW, BH = TW * SS, TH * SS
    xy = np.stack([u * BW, v * BH], 1)[It]
    dPdu, dPdb = tri_frames(P, UV, I); dPdu, dPdb = dPdu[fan[I].all(1)], dPdb[fan[I].all(1)]
    dPdu = dPdu[np.ptp(u[I[fan[I].all(1)]], 1) < 0.25]; dPdb = dPdb[np.ptp(u[I[fan[I].all(1)]], 1) < 0.25]
    attrs = np.concatenate([UV, Nv], 1)[It]
    tex = {k_: np.asarray(tex_image(m, k_).convert('RGB'), np.float32) / 255 for k_ in ('baseColorTexture', 'normal', 'metallicRoughnessTexture')}
    gu, gv = np.meshgrid((np.arange(BW) + 0.5) / BW, (np.arange(BH) + 0.5) / BH)
    e = 0.5
    Su = surf(gu + e / BW, gv) - surf(gu - e / BW, gv); Sv = surf(gu, gv + e / BH) - surf(gu, gv - e / BH)
    Nc = norm(np.cross(Su, Sv))
    res = {}
    for side, keep in (('front', True), ('back', False)):
        buf, tid, cv = raster(xy, attrs, rel[It], BW, BH, keep)
        uvs = buf[..., :2]; nn = norm(buf[..., 2:5]); t = np.clip(tid, 0, None)
        nw = from_tangent(sample(tex['normal'], uvs) * 2 - 1, nn, dPdu[t], dPdb[t])
        if side == 'back': nw = -nw
        tn = to_tangent(nw, Nc, Su, -Sv); tn[..., 2] = np.abs(tn[..., 2]); tn = norm(tn)
        res[side] = dict(cov=cv, bc=sample(tex['baseColorTexture'], uvs), rm=sample(tex['metallicRoughnessTexture'], uvs), n=tn)
    f, b = res['front'], res['back']
    pick = f['cov'][..., None]
    bc = np.where(pick, f['bc'], b['bc']); rmap = np.where(pick, f['rm'], b['rm']); nmap = np.where(pick, f['n'], b['n'])
    cov = ndimage.binary_closing(f['cov'] | b['cov'], iterations=2)
    cov[:int(0.1 * BH)] = True                                              # the neck at the origin: solid, it meets the stipe
    bc, rmap, nmap = fill_empty(bc, cov), fill_empty(rmap, cov), fill_empty(nmap, cov)
    # round the origin the rays pinch and the stipe's dark cut shows: carry the first sound row down,
    # and the relief fades out (the normals there are the pinch, not the blade)
    j1 = int(0.1 * BH)
    for arr in (bc, rmap): arr[:j1] = arr[j1]
    fade = np.clip((np.arange(BH) / BH - 0.06) / 0.1, 0, 1)[:, None, None]
    nmap = norm(nmap * fade + np.array([0, 0, 1.0]) * (1 - fade))
    def down(arr): return arr.reshape(TH, SS, TW, SS, -1).mean((1, 3))
    alpha = down(cov.astype(np.float32)[..., None])[..., 0]
    bc, rmap, nmap = down(bc), down(rmap), norm(down(nmap))
    # the modelled ribs: pale lines that sweep across u as they run out. Found in a band across the
    # middle of the blade, then each followed row by row in and out.
    lum = bc.mean(2)
    hp = lum - ndimage.gaussian_filter1d(lum, TW / 40, axis=1)
    hp = ndimage.gaussian_filter(hp, (TH / 100, 1.0))
    j0 = int(0.55 * TH); row = hp[j0]; ok_ = alpha[j0] > 0.5
    pk = [i for i in range(3, TW - 3) if ok_[i] and row[i] == row[i - 3:i + 4].max() and row[i] > 0.3 * row[ok_].std()]
    starts = []
    for i in pk:
        if not starts or i - starts[-1] > TW / 70: starts.append(i)
        elif row[i] > row[starts[-1]]: starts[-1] = i
    rv = np.linspace(0.05, 0.98, 32); rows_ = np.clip((rv * TH).astype(int), 0, TH - 1)
    tracks = []
    for i0 in starts:
        pos = {j0: float(i0)}
        for step in (1, -1):
            x_ = float(i0)
            for j in range(j0 + step, (TH if step > 0 else -1), step):
                lo_, hi_ = int(max(0, x_ - 3)), int(min(TW, x_ + 4))
                w_ = np.maximum(hp[j, lo_:hi_] - hp[j, lo_:hi_].min(), 0) + 1e-6
                x_ = float((np.arange(lo_, hi_) * w_).sum() / w_.sum()) if alpha[j, int(x_)] > 0.5 else x_
                pos[j] = x_
        tracks.append([round((pos[int(j)] + 0.5) / TW, 4) for j in rows_])
    tracks = np.sort(ndimage.gaussian_filter1d(np.array(tracks), 1.5, axis=1, mode='nearest'), axis=0).round(4)
    # keep them ordered and apart (two tracks that merged: drop one)
    keep = [0]
    for k_ in range(1, len(tracks)):
        if np.min(tracks[k_] - tracks[keep[-1]]) > 0.6 / TW * 8: keep.append(k_)
    ribs = {'v': [round(float(x_), 4) for x_ in rv], 'u': tracks[keep].tolist()}
    to8 = lambda arr: (np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8)
    rgba = np.concatenate([np.clip(bc, 0, 1), alpha[..., None]], 2)
    orm = np.stack([np.ones_like(rmap[..., 0]), rmap[..., 1], np.zeros_like(rmap[..., 0])], 2)
    g = GLBWriter()
    tb = g.image(enc_png(to8(rgba)), 'image/png', 'fan_basecolor_alpha')
    tnn = g.image(enc_png(to8(nmap * 0.5 + 0.5)), 'image/png', 'fan_normal')
    tr = g.image(enc_jpg(to8(orm), 94), 'image/jpeg', 'fan_orm')
    mat = g.material({'name': 'fan', 'alphaMode': 'MASK', 'alphaCutoff': 0.5, 'doubleSided': True,
                      'pbrMetallicRoughness': {'baseColorTexture': {'index': tb}, 'metallicRoughnessTexture': {'index': tr},
                                               'metallicFactor': 1.0, 'roughnessFactor': 1.0}, 'normalTexture': {'index': tnn}})
    tris = []
    for lod, (Cn, Rn) in enumerate(grid):
        GU, GV = np.meshgrid(np.linspace(0, 1, Cn + 1), np.linspace(0, 1, Rn + 1))
        Pg = surf(GU, GV) - O
        Su_ = surf(GU + 1e-3, GV) - surf(GU - 1e-3, GV); Sv_ = surf(GU, np.clip(GV + 1e-3, 0, 1)) - surf(GU, np.clip(GV - 1e-3, 0, 1))
        Sv_[0] = surf(GU[0], np.full(Cn + 1, 2e-3)) - surf(GU[0], np.zeros(Cn + 1))
        Ng = norm(np.cross(Su_, Sv_)); Ng[0] = nrm
        Tg = np.concatenate([norm(Su_ + 1e-12), np.ones(Su_.shape[:2] + (1,))], 2)
        bt = np.cross(Ng, Tg[..., :3]); Tg[..., 3] = np.where((bt * -Sv_).sum(-1) >= 0, 1.0, -1.0)
        idx = []
        for j in range(Rn):
            for i in range(Cn):
                a_ = j * (Cn + 1) + i; b_ = a_ + 1; c2 = a_ + Cn + 1; d_ = c2 + 1
                idx += [a_, c2, b_, b_, c2, d_]
        I2 = np.array(idx).reshape(-1, 3)
        Pf = Pg.reshape(-1, 3); p0 = Pf[I2[:, 0]]; fn = np.cross(Pf[I2[:, 1]] - p0, Pf[I2[:, 2]] - p0)
        if (fn * Ng.reshape(-1, 3)[I2[:, 0]]).sum() < 0: I2 = I2[:, [0, 2, 1]]
        g.mesh(f'fan_LOD{lod}', Pf, Ng.reshape(-1, 3), np.stack([GU, GV], 2).reshape(-1, 2), I2, mat, T=Tg.reshape(-1, 4))
        tris.append(len(I2))
    us = np.linspace(0, 1, 65)
    HU, HV = np.meshgrid(np.linspace(0, 1, HC[0]), np.linspace(0, 1, HC[1]))
    g.write(out, extras={
        'kind': 'vesper-fan', 'source_tris': int(len(I)), 'lod_tris': tris, 'height': H,
        'origin': [round(float(x_), 5) for x_ in O], 'e1': e1.round(5).tolist(), 'e2': e2.round(5).tolist(), 'n': nrm.round(5).tolist(),
        'amin': round(float(amin), 5), 'amax': round(float(amax), 5),
        'rib_len': [round(float(x_), 5) for x_ in rib_len(amin + us * (amax - amin))],
        'h': {'cols': HC[0], 'rows': HC[1], 'v': [round(float(x_), 5) for x_ in hmid(HU, HV).ravel()]},
        'ribs': ribs,              # each rib's u at the listed v, in order across
        'uv': 'u across the fan (angle amin -> amax, about e2 toward e1), v out along a rib (0 at the origin, 1 at its tip)',
        'mesh': 'fan_LOD*: the open fan as modelled, origin at the stipe top'})
    print(f'fan: {len(I)} tris -> LOD0 {tris[0]}, LOD1 {tris[1]}; origin {np.round(O, 3)}; angles {amin:.2f}..{amax:.2f}; '
          f'{len(ribs["u"])} ribs; texture {TW}x{TH}; {out.stat().st_size / 1e6:.2f} MB')


# what each plant is made of, and how its parts are baked
PLANTS = {
    # 风梳木: the trunk (measured for the generated one) and a hanging strip
    'windHarp': {'trunk': True, 'leaf': {'width_axis': 'z'}},
    # 铜卷叶: only the frond; the generator bends it along its own coiling curve (the rhizome and roots stay generated)
    'copperCoil': {'leaf': {'width_axis': 'z', 'curve': 'skeleton', 'base_end': '-x', 'face': 'back', 'TW': 256, 'TH': 2048, 'rows': (24, 10), 'cols': (4, 2)}},
    # 盐窗囊: one pod, instanced by the generator (the taproot, crust and shed leaves stay generated)
    'saltWindow': {'pod': {}},
    # 霜绒毯: one spoon leaf (instanced in the rosettes) and a stolon segment (the texture of the generated runners)
    # 潮扇: the fan, which the generator folds, and the modelled holdfast and stipe under it
    'tidalVane': {'fan': {}, 'foot': {}},
    'frostWeave': {'leaf': {'curve': 'plane', 'base_end': '-x', 'TW': 512, 'TH': 1024, 'rows': (10, 4), 'cols': (6, 3)}, 'stem': {}},
}


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('id')
    ap.add_argument('--out', default=None)
    ap.add_argument('--only', choices=['leaf', 'trunk', 'shape', 'pod', 'stem', 'fan', 'foot'], default=None)
    a = ap.parse_args()
    src = ROOT / 'design/vesper/flora-src' / a.id
    out = pathlib.Path(a.out) if a.out else ROOT / 'design/vesper/flora' / a.id
    out.mkdir(parents=True, exist_ok=True)
    plan = PLANTS[a.id]
    if 'leaf' in plan and a.only in (None, 'leaf'): bake_leaf(src / 'leaf.glb', out / 'leaf.glb', **plan['leaf'])
    if 'trunk' in plan and a.only in (None, 'trunk'): bake_trunk(src / 'trunk.glb', out / 'trunk.glb', out / 'attach.json')
    if 'trunk' in plan and a.only in (None, 'shape'): bake_shape(src / 'trunk.glb', out)
    if 'pod' in plan and a.only in (None, 'pod'): bake_pod(src / 'pod.glb', out / 'pod.glb', **plan['pod'])
    if 'stem' in plan and a.only in (None, 'stem'): bake_stem(src / 'stem.glb', out / 'stem.glb', **plan['stem'])
    if 'fan' in plan and a.only in (None, 'fan'): bake_fan(src / 'fan.glb', out / 'fan.glb', **plan['fan'])
    if 'foot' in plan and a.only in (None, 'foot'): bake_foot(src / 'fan.glb', out / 'foot.glb', **plan['foot'])
