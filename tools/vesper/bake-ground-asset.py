#!/usr/bin/env python3
"""Vesper creature and ground assets: the uploaded Atlas GLBs made ready for the viewer.

  python3 tools/vesper/bake-ground-asset.py rocks    [--src "Vesper-Atlas 石块.glb"]
  python3 tools/vesper/bake-ground-asset.py shellback [--src "Vesper-Atlas-叠甲兽walk.glb"]

The sources are the uploads at the root of main (git show origin/main:<file> > file).

rocks (石块): the atlas sheet of 21 stones, laid out in rows, becomes 21 separate stones, each with
  its foot at y = 0 and centred on x/z (metres as modelled: 3 to 35 cm). The tripo scan has holes,
  inward faces and inner sheets, so each stone is rebuilt as a closed skin (voxels -> marching cubes,
  pulled back onto the scan) with its own UV atlas, and the scan's colour and normal map are baked onto
  it. LOD1 is about 30% (meshoptimizer), LOD2 about 8% (the planet's far boulders). The extras list each stone's size. -> design/vesper/ground/rocks/rocks.glb

shellback (叠甲兽): the skinned, animated walker as it is (rig, skin, the two clips), with its
  textures brought down from 8K/4K to 2K (the spec's 1-2K). The extras give its length, the clips and
  the crawl's stride speed (how far the body moves per second when the feet do not slide).
  -> design/vesper/fauna/shellback/shellback.glb
"""
import argparse, io, json, struct, sys
from pathlib import Path
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from glbio import read_glb, accessor, GLBWriter, _mat

ROOT = Path(__file__).resolve().parents[2]


def norm(v): return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def write_glb(path, js, binc):
    binc = bytes(binc) + b'\0' * (-len(binc) % 4)
    js['buffers'] = [{'byteLength': len(binc)}]
    j = json.dumps(js, separators=(',', ':'), ensure_ascii=False).encode('utf-8'); j += b' ' * (-len(j) % 4)
    out = struct.pack('<III', 0x46546C67, 2, 28 + len(j) + len(binc)) + struct.pack('<II', len(j), 0x4E4F534A) + j + struct.pack('<II', len(binc), 0x004E4942) + binc
    Path(path).parent.mkdir(parents=True, exist_ok=True); open(path, 'wb').write(out)


def repack(js, binc, replace):
    """Rebuild the binary chunk, swapping some bufferViews' bytes (replace: {view index: bytes})."""
    out = bytearray()
    for i, bv in enumerate(js['bufferViews']):
        data = replace.get(i)
        if data is None: o = bv.get('byteOffset', 0); data = binc[o: o + bv['byteLength']]
        out += b'\0' * (-len(out) % 4)
        bv['byteOffset'] = len(out); bv['byteLength'] = len(data); bv['buffer'] = 0
        out += data
    return out


def shrink(data, size, fmt, q=90):
    im = Image.open(io.BytesIO(data)); im.load()
    if max(im.size) > size: im = im.resize((size, size * im.size[1] // im.size[0]), Image.LANCZOS)
    b = io.BytesIO()
    if fmt == 'jpeg': im.convert('RGB').save(b, 'JPEG', quality=q, optimize=True)
    else: im.save(b, 'PNG', optimize=True)
    return b.getvalue(), im.size


# ----------------------------------------------------------------------------- rocks
def weld(P, tol=1e-5):
    """Vertex id per position: points closer than tol are one (a KD-tree, not rounding to a grid, which
    splits pairs that straddle a grid line -- they kept their own normals and shaded as facets)."""
    from scipy.spatial import cKDTree
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    pairs = cKDTree(P).query_pairs(tol, output_type='ndarray')
    n = len(P)
    _, lab = connected_components(coo_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), shape=(n, n)), directed=False)
    return lab


def clean_scan(P, I, res=224):
    """The scan's stray triangles: sheets inside the stone poking through its skin, and faces turned
    inward (both show as dark flecks, and let light through the shadow). The surface is voxelised
    (small holes sealed by one dilation) and filled; each triangle looks a little way out of both
    faces: solid in front and open behind -> turned inward, wound round; solid on both sides -> a sheet
    inside, dropped."""
    from scipy import ndimage
    lo, hi = P.min(0), P.max(0); vox = (hi - lo).max() / res; pad = 4
    dims = np.ceil((hi - lo) / vox).astype(int) + 2 * pad
    A, B, C = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    fn = np.cross(B - A, C - A); area = 0.5 * np.linalg.norm(fn, axis=1); fn = norm(fn)
    k = np.clip(np.ceil(area / (0.15 * vox * vox)), 3, 600).astype(int)
    t = np.repeat(np.arange(len(I)), k); rng = np.random.default_rng(1)
    r1, r2 = np.sqrt(rng.random(len(t))), rng.random(len(t))
    S = A[t] * (1 - r1)[:, None] + B[t] * (r1 * (1 - r2))[:, None] + C[t] * (r1 * r2)[:, None]
    S = np.vstack([S, P])
    ijk = np.floor((S - lo) / vox).astype(int) + pad
    shell = np.zeros(dims, bool); shell[ijk[:, 0], ijk[:, 1], ijk[:, 2]] = True
    shell = ndimage.binary_dilation(shell, iterations=1)
    solid = ndimage.binary_fill_holes(shell)
    look = lambda q: solid[tuple(np.clip(np.floor((q - lo) / vox).astype(int) + pad, 0, np.array(dims) - 1).T)]
    cen = (A + B + C) / 3; d = 3.0 * vox
    front, back = look(cen + fn * d), look(cen - fn * d)
    flip = front & ~back; drop = front & back
    I = I.copy(); I[flip] = I[flip][:, [0, 2, 1]]
    return I[~drop], int(flip.sum()), int(drop.sum())


def decimate(P, N, UV, I, ratio, error=0.05):
    """meshoptimizer's simplifier (tools/vesper/meshopt-simplify.mjs): only vertices are removed, the
    rest keep their own uv and normal, and UV seams collapse only along themselves, so the texture
    stays where it was (a quadric decimation with uvs carried over smeared triangles across charts)."""
    import subprocess
    req = json.dumps({'P': P.astype(np.float32).ravel().tolist(), 'I': I.ravel().tolist(), 'ratio': ratio, 'error': error})
    res = json.loads(subprocess.run(['node', str(Path(__file__).parent / 'meshopt-simplify.mjs')], input=req, capture_output=True, text=True, check=True, cwd=ROOT).stdout)
    I2 = np.array(res['I'], np.int64).reshape(-1, 3)
    used = np.unique(I2); remap = -np.ones(len(P), np.int64); remap[used] = np.arange(len(used))
    return P[used], N[used], UV[used], remap[I2]


def uv_mask(js, binc, W, H):
    """The texels some triangle covers (all meshes), a little grown."""
    from PIL import ImageDraw
    from scipy import ndimage
    m = Image.new('L', (W, H), 0); d = ImageDraw.Draw(m)
    for mesh in js['meshes']:
        for prim in mesh['primitives']:
            uv = accessor(js, binc, prim['attributes']['TEXCOORD_0']) * [W, H]
            for t in accessor(js, binc, prim['indices']).reshape(-1, 3): d.polygon([tuple(uv[k]) for k in t], fill=255)
    return ndimage.binary_dilation(np.asarray(m) > 0, iterations=2)


def bleed(data, mask, q=92):
    """Fill the gutters between the UV charts with each chart's edge colour (the upload's are black, and
    mipmaps pull that into the edges of the charts as dark flecks)."""
    from scipy import ndimage
    im = np.asarray(Image.open(io.BytesIO(data)).convert('RGB'))
    _, (iy, ix) = ndimage.distance_transform_edt(~mask, return_indices=True)
    out = im[iy, ix]
    b = io.BytesIO(); Image.fromarray(out).save(b, 'JPEG', quality=q, optimize=True)
    return b.getvalue()


def vnormals(P, I):
    fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); n = np.zeros_like(P)
    for k in range(3): np.add.at(n, I[:, k], fn)
    return norm(n)


def surface_samples(P, I, vox, dens=0.08, seed=2):
    """Points spread over the scan, about sqrt(dens) voxel apart: (points, their triangle, barycentrics)."""
    A, B, C = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    area = 0.5 * np.linalg.norm(np.cross(B - A, C - A), axis=1)
    k = np.clip(np.ceil(area / (dens * vox * vox)), 3, 1500).astype(int)
    t = np.repeat(np.arange(len(I)), k); rng = np.random.default_rng(seed)
    r1, r2 = np.sqrt(rng.random(len(t))), rng.random(len(t))
    bc = np.stack([1 - r1, r1 * (1 - r2), r1 * r2], 1)
    return (P[I[t]] * bc[:, :, None]).sum(1), t, bc


def skin(P, I, res=200):
    """The stone's closed skin: the scan voxelised, closed by as few voxels as seal it (3 to 36: its
    openings differ from stone to stone), filled and opened back; marching cubes, wound outward; each
    vertex then pulled along its normal onto the nearest point of the scan (over the scan's holes,
    where there is none near, the skin stays as it is and bridges them). Closed and manifold."""
    from scipy import ndimage
    from scipy.spatial import cKDTree
    from skimage.measure import marching_cubes
    lo, hi = P.min(0), P.max(0); vox = (hi - lo).max() / res; pad = 40
    dims = np.ceil((hi - lo) / vox).astype(int) + 2 * pad
    S, t, bc = surface_samples(P, I, vox)
    ijk = np.floor((S - lo) / vox).astype(int) + pad
    shell = np.zeros(dims, bool); shell[ijk[:, 0], ijk[:, 1], ijk[:, 2]] = True
    for close in (3, 5, 8, 12, 18, 26, 36):
        solid = ndimage.binary_fill_holes(ndimage.binary_dilation(shell, iterations=close))
        solid = ndimage.binary_erosion(solid, iterations=close) | shell
        if solid.sum() > 4 * shell.sum(): break
    lab, nl = ndimage.label(solid)
    if nl > 1: solid = lab == 1 + int(np.argmax(ndimage.sum(solid, lab, range(1, nl + 1))))
    field = ndimage.gaussian_filter(solid.astype(np.float32), 1.0)
    V, F, _, _ = marching_cubes(field, 0.4937)
    V = lo + (V.astype(np.float64) - pad + 0.5) * vox; F = F.astype(np.int64)
    if np.einsum('ij,ij->i', V[F[:, 0]], np.cross(V[F[:, 1]], V[F[:, 2]])).sum() < 0: F = F[:, [0, 2, 1]]
    tree = cKDTree(S)
    nb_sum = lambda X: (np.add.at(acc := np.zeros_like(X), F[:, [0, 1, 2]].ravel(), X[F[:, [1, 2, 0]]].reshape(-1, 3)), acc)[1]
    cnt = np.bincount(F.ravel(), minlength=len(V))[:, None]
    for it in range(3):
        n = vnormals(V, F); d, j = tree.query(V); off = ((S[j] - V) * n).sum(1); m = d < 2.5 * vox
        V[m] += n[m] * off[m, None] * (0.9 if it < 2 else 1.0)
        if it < 2: V = 0.7 * V + 0.3 * nb_sum(V) / np.maximum(cnt, 1)
    return V, F, vox, close, (S, t, bc, tree)


def frames(P, UV, I, N):
    """three.js's tangent frame for a normal map without tangents (getTangentFrame): T and B the surface
    gradients of u and v, scaled together so the longer is 1, with the normal N."""
    e1, e2 = P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]
    d1, d2 = UV[I[:, 1]] - UV[I[:, 0]], UV[I[:, 2]] - UV[I[:, 0]]
    a, b, c = (e1 * e1).sum(1), (e1 * e2).sum(1), (e2 * e2).sum(1); den = np.maximum(a * c - b * b, 1e-30)
    g1, g2 = (c[:, None] * e1 - b[:, None] * e2) / den[:, None], (a[:, None] * e2 - b[:, None] * e1) / den[:, None]
    T = d1[:, :1] * g1 + d2[:, :1] * g2; B = d1[:, 1:] * g1 + d2[:, 1:] * g2
    sc = 1 / np.sqrt(np.maximum(np.maximum((T * T).sum(1), (B * B).sum(1)), 1e-30))
    return T * sc[:, None], B * sc[:, None]


def sample(img, uv):
    """Bilinear lookup (uv in glTF convention: v down the image), float 0..1."""
    H, W = img.shape[:2]; x = uv[:, 0] * W - 0.5; y = uv[:, 1] * H - 0.5
    x0 = np.floor(x).astype(int); y0 = np.floor(y).astype(int); fx = (x - x0)[:, None]; fy = (y - y0)[:, None]
    at = lambda yy, xx: img[np.clip(yy, 0, H - 1), np.clip(xx, 0, W - 1)]
    return (at(y0, x0) * (1 - fx) + at(y0, x0 + 1) * fx) * (1 - fy) + (at(y0 + 1, x0) * (1 - fx) + at(y0 + 1, x0 + 1) * fx) * fy


def bake_rocks(src, out, size=2048):
    """Each stone is rebuilt as a closed skin (see skin) and the scan's colour and normal map are baked
    onto it: no patching of the scan's holes, which always left slits. -> rocks.glb"""
    import xatlas
    from PIL import ImageDraw
    from scipy import ndimage
    js, binc = read_glb(src)
    mat = js['materials'][0]; img = {}
    for slot in ('normalTexture', 'baseColorTexture'):
        ref = mat[slot] if slot in mat else mat['pbrMetallicRoughness'][slot]
        im = js['images'][js['textures'][ref['index']]['source']]; bv = js['bufferViews'][im['bufferView']]
        data = binc[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']]
        if not img: W0, H0 = Image.open(io.BytesIO(data)).size; mask0 = uv_mask(js, binc, W0, H0)
        if slot == 'baseColorTexture': data = bleed(data, mask0)     # black gutters would bleed in at chart edges
        img[slot] = np.asarray(Image.open(io.BytesIO(data)).convert('RGB')).astype(np.float32) / 255
    parent = next(n for n in js['nodes'] if 'children' in n)
    stones, built = [], []
    for ni in parent['children']:
        node = js['nodes'][ni]; M = _mat(node)
        prim = js['meshes'][node['mesh']]['primitives'][0]; at = prim['attributes']
        P = accessor(js, binc, at['POSITION']).astype(np.float64) @ M[:3, :3].T + M[:3, 3]
        N = norm(accessor(js, binc, at['NORMAL']).astype(np.float64) @ np.linalg.inv(M[:3, :3]))
        UV = accessor(js, binc, at['TEXCOORD_0']).astype(np.float64)
        I = accessor(js, binc, prim['indices']).reshape(-1, 3).astype(np.int64)
        lo, hi = P.min(0), P.max(0)
        P = P - [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2]          # foot at y = 0, centred
        I, nflip, ndrop = clean_scan(P, I)
        # the scan's shading normal: its own, except where it points into the stone (then the smooth one)
        w = weld(P); fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); acc = np.zeros((w.max() + 1, 3))
        for k in range(3): np.add.at(acc, w[I[:, k]], fn)
        Sm = norm(acc[w]); N = np.where(((N * Sm).sum(1) < 0.5)[:, None], Sm, N)
        V, F, vox, close, (S, st, sbc, tree) = skin(P, I)
        target = int(np.clip(len(I), 2500, 24000))
        V, _, _, F = decimate(V, np.zeros_like(V), np.zeros((len(V), 2)), F, target / len(F), error=0.01)
        key = np.sort(F, 1); _, first, cnt = np.unique(key, axis=0, return_index=True, return_counts=True)
        F = F[np.isin(np.arange(len(F)), first[cnt == 1])]                 # a collapsed fin: both faces go
        built.append(dict(P=P, N=N, UV=UV, I=I, V=V, F=F, vox=vox, S=(tree, st, sbc), name=node.get('name'), size=(hi - lo), close=close, flip=nflip, drop=ndrop))
        print(f'  stone {len(built) - 1:2d} ({node.get("name")}): closed by {close} voxels, skin {len(F)} tris (scan {len(I)})', flush=True)
    # one atlas for all the stones
    atlas = xatlas.Atlas()
    for b in built: atlas.add_mesh(b['V'].astype(np.float32), b['F'].astype(np.uint32), vnormals(b['V'], b['F']).astype(np.float32))
    po = xatlas.PackOptions(); po.resolution = size; po.padding = 4; po.bilinear = True; po.bruteForce = False
    atlas.generate(xatlas.ChartOptions(), po)
    print(f'  atlas {atlas.width}x{atlas.height}, {atlas.chart_count} charts, {atlas.utilization * 100:.0f}% used', flush=True)
    W, H = atlas.width, atlas.height
    tid = Image.new('I', (W, H), 0); dr = ImageDraw.Draw(tid); base = 0
    for k, b in enumerate(built):
        vm, Ik, uvk = atlas[k]
        b['P0'] = b['V'][vm]; b['N0'] = vnormals(b['V'], b['F'])[vm]; b['UV0'] = uvk.astype(np.float64); b['I0'] = Ik.astype(np.int64); b['base'] = base
        px = b['UV0'] * [W, H]
        for f, tri in enumerate(b['I0']): dr.polygon([tuple(px[q]) for q in tri], fill=base + f + 1)
        base += len(b['I0'])
    tid = np.asarray(tid)
    col = np.zeros((H, W, 3), np.float32); nrm = np.zeros((H, W, 3), np.float32); nrm[..., 2] = 1
    owner = np.searchsorted([b['base'] for b in built], tid - 1, side='right') - 1
    for k, b in enumerate(built):
        ys, xs = np.nonzero((tid > 0) & (owner == k))
        f = tid[ys, xs] - 1 - b['base']; tri = b['I0'][f]
        uv = np.stack([(xs + 0.5) / W, (ys + 0.5) / H], 1)
        a_, b_, c_ = b['UV0'][tri[:, 0]], b['UV0'][tri[:, 1]], b['UV0'][tri[:, 2]]
        v0, v1, v2 = b_ - a_, c_ - a_, uv - a_
        den = v0[:, 0] * v1[:, 1] - v1[:, 0] * v0[:, 1]; den = np.where(np.abs(den) < 1e-20, 1e-20, den)
        l1 = (v2[:, 0] * v1[:, 1] - v1[:, 0] * v2[:, 1]) / den; l2 = (v0[:, 0] * v2[:, 1] - v2[:, 0] * v0[:, 1]) / den
        bc = np.clip(np.stack([1 - l1 - l2, l1, l2], 1), 0, 1); bc /= bc.sum(1, keepdims=True)
        X = (b['P0'][tri] * bc[:, :, None]).sum(1); n = norm((b['N0'][tri] * bc[:, :, None]).sum(1))
        tree, st, sbc = b['S']; d, j = tree.query(X)
        ot = b['I'][st[j]]; obc = sbc[j]
        suv = (b['UV'][ot] * obc[:, :, None]).sum(1); sn = norm((b['N'][ot] * obc[:, :, None]).sum(1))
        col[ys, xs] = sample(img['baseColorTexture'], suv)
        To, Bo = frames(b['P'], b['UV'], b['I'], None); To, Bo = To[st[j]], Bo[st[j]]
        m = sample(img['normalTexture'], suv) * 2 - 1
        no = norm(To * m[:, :1] - Bo * m[:, 1:2] + sn * m[:, 2:3])
        # over a hole the skin bridged there is no scan near: its own normal
        far = d > 3 * b['vox']; no[far] = n[far]
        Tn, Bn = frames(b['P0'], b['UV0'], b['I0'], None); Tn, Bn = Tn[f], Bn[f]
        Mx = np.stack([Tn, -Bn, n], 2); v = np.linalg.solve(Mx + np.eye(3) * 1e-9, no[:, :, None])[:, :, 0]
        v[:, 2] = np.maximum(v[:, 2], 0.05); v = norm(v)
        nrm[ys, xs] = v
        b['far'] = float(far.mean())
    cover = tid > 0
    _, (iy, ix) = ndimage.distance_transform_edt(~cover, return_indices=True)
    col, nrm = col[iy, ix], nrm[iy, ix]
    def enc(a, fmt, q):
        im = Image.fromarray(np.clip(a * 255 + 0.5, 0, 255).astype(np.uint8))
        if max(im.size) > size: im = im.resize((size, size), Image.LANCZOS)     # xatlas may pack a little over
        bio = io.BytesIO(); im.save(bio, fmt, quality=q, optimize=True); return bio.getvalue()
    g = GLBWriter()
    tn = g.image(enc(nrm * 0.5 + 0.5, 'JPEG', 95), 'image/jpeg', 'rock_normal')
    tc = g.image(enc(col, 'JPEG', 92), 'image/jpeg', 'rock_basecolor')
    m = g.material({'name': 'rock', 'normalTexture': {'index': tn},
                    'pbrMetallicRoughness': {'baseColorTexture': {'index': tc}, 'metallicFactor': 0.0, 'roughnessFactor': 0.9}})
    for i, b in enumerate(built):
        P0, N0, UV0, I0 = b['P0'], b['N0'], b['UV0'], b['I0']
        lo, hi = P0.min(0), P0.max(0); P0 = P0 - [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2]; b['size'] = hi - lo   # the skin's foot on y = 0, centred
        g.mesh(f'rock{i:02d}_LOD0', P0, N0, UV0, I0, m)
        P1, N1, UV1, I1 = decimate(P0, N0, UV0, I0, 0.3)
        g.mesh(f'rock{i:02d}_LOD1', P1, N1, UV1, I1, m)
        # LOD2 ~8%: the boulders the planet scatters (surface-scatter.js) past some 110 m
        P2, N2, UV2, I2 = decimate(P0, N0, UV0, I0, 0.08, 0.08)
        if len(I2) >= len(I1) * 0.6: P2, N2, UV2, I2 = decimate(P1, N1, UV1, I1, 0.3, 0.1)
        g.mesh(f'rock{i:02d}_LOD2', P2, N2, UV2, I2, m)
        stones.append({'name': f'rock{i:02d}', 'source': b['name'], 'size': b['size'].round(4).tolist(), 'tris': [int(len(I0)), int(len(I1)), int(len(I2))]})
        print(f'  rock{i:02d}: {b["size"].round(3)} m, {b["flip"]} inward / {b["drop"]} inner scan faces, closed by {b["close"]} voxels, {len(I0)} -> {len(I1)} tris, {b["far"] * 100:.1f}% of its texels bridge a hole')
    g.write(out, extras={'kind': 'vesper-rocks', 'stones': stones, 'units': 'm', 'foot': 'y = 0, centred on x/z', 'closed': True})
    print(f'rocks: {len(stones)} stones, {sum(s["tris"][0] for s in stones)} / {sum(s["tris"][1] for s in stones)} / {sum(s["tris"][2] for s in stones)} tris, {Path(out).stat().st_size / 1e6:.2f} MB')


# ----------------------------------------------------------------------------- shellback
def bake_shellback(src, out, size=2048):
    js, binc = read_glb(src)
    replace = {}
    for img in js['images']:
        bv = js['bufferViews'][img['bufferView']]; o = bv.get('byteOffset', 0)
        data = binc[o: o + bv['byteLength']]
        name = img.get('name', '')
        rough = 'Rough' in name or 'Metal' in name
        new, sz = shrink(data, size, 'jpeg', 92 if ('Normal' in name or rough) else 90)
        replace[img['bufferView']] = new; img['mimeType'] = 'image/jpeg'
        print(f'  {name}: {len(data) / 1e6:.1f} MB -> {sz} {len(new) / 1e6:.2f} MB')
    # measurements: the bind pose, and the crawl's stride (how far a planted foot's IK target travels back)
    mesh = js['meshes'][0]['primitives'][0]
    P = accessor(js, binc, mesh['attributes']['POSITION']).astype(np.float64)
    lo, hi = P.min(0), P.max(0)
    clips = []
    for a in js['animations']:
        dur = max(js['accessors'][s['input']]['max'][0] for s in a['samplers'])
        ik_z = []
        for ch in a['channels']:
            node = js['nodes'][ch['target']['node']]
            if ch['target']['path'] == 'translation' and node.get('name', '').endswith('_IK'):
                v = accessor(js, binc, a['samplers'][ch['sampler']]['output'])
                ik_z.append(float(v[:, 2].max() - v[:, 2].min()))
        stride = float(np.median(ik_z)) if ik_z else 0.0
        clips.append({'name': a.get('name', ''), 'duration': round(dur, 4), 'stride': round(stride, 4), 'speed': round(stride / dur, 4) if dur else 0})
    binc2 = repack(js, binc, replace)
    js.setdefault('scenes', [{}])[js.get('scene', 0)].setdefault('extras', {}).update({
        'kind': 'vesper-creature', 'length': round(float(hi[2] - lo[2]), 4), 'width': round(float(hi[0] - lo[0]), 4), 'height': round(float(hi[1] - lo[1]), 4),
        'foot': round(float(lo[1]), 4), 'forward': '+z', 'clips': clips})
    write_glb(out, js, binc2)
    print(f'shellback: {len(binc) / 1e6:.1f} MB -> {Path(out).stat().st_size / 1e6:.2f} MB; length {hi[2] - lo[2]:.3f} m; clips {clips}')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('what', choices=['rocks', 'shellback'])
    ap.add_argument('--src'); ap.add_argument('--out')
    a = ap.parse_args()
    if a.what == 'rocks':
        bake_rocks(a.src or ROOT / 'Vesper-Atlas 石块.glb', a.out or ROOT / 'design/vesper/ground/rocks/rocks.glb')
    else:
        bake_shellback(a.src or ROOT / 'Vesper-Atlas-叠甲兽walk.glb', a.out or ROOT / 'design/vesper/fauna/shellback/shellback.glb')
