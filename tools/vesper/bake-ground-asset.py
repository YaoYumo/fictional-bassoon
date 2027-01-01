#!/usr/bin/env python3
"""Vesper creature and ground assets: the uploaded Atlas GLBs made ready for the viewer.

  python3 tools/vesper/bake-ground-asset.py rocks    [--src "Vesper-Atlas 石块.glb"]
  python3 tools/vesper/bake-ground-asset.py shellback [--src "Vesper-Atlas-叠甲兽walk.glb"]

The sources are the uploads at the root of main (git show origin/main:<file> > file).

rocks (石块): the atlas sheet of 21 stones, laid out in rows, becomes 21 separate stones, each with
  its foot at y = 0 and centred on x/z (metres as modelled: 3 to 35 cm), the texture gutters filled, inward faces turned round, inner sheets dropped, holes closed, the normals smoothed, LOD0 as modelled and a LOD1
  of about a quarter (meshoptimizer: vertices removed, never moved, UV seams kept whole). The extras list each stone's size. -> design/vesper/ground/rocks/rocks.glb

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


def fill_holes(P, UV, I, w, max_loop=200):
    """Close the scan's holes (through them the inside shows: the dark flecks, and the pinholes of
    light in the stones' shadows). Boundary edges of the welded surface are walked into loops, each
    filled with a fan of its own positions, wound like the faces round it. The patch's vertices are
    new, all with one uv (the middle of a face beside it), so it cannot smear the texture across charts."""
    Iw = w[I]; half = {}
    for f in range(len(I)):
        for a, b in ((0, 1), (1, 2), (2, 0)): half[(Iw[f, a], Iw[f, b])] = (I[f, a], I[f, b], f)
    nxt, rep, face = {}, {}, {}
    for (x, y), (ux, uy, f) in half.items():
        if x != y and (y, x) not in half:
            nxt.setdefault(y, []).append(x); rep.setdefault(y, uy); rep.setdefault(x, ux); face.setdefault(y, f)
    newP, newUV, newI, loops = [], [], [], 0
    found = []
    for start in list(nxt):                 # walk; a vertex met again closes a loop (figure-eights split)
        path, pos, v = [], {}, start
        while True:
            if v in pos:
                k = pos[v]; found.append(path[k:])
                for q in path[k:]: pos.pop(q)
                path = path[:k]
            if not nxt.get(v):
                break
            pos[v] = len(path); path.append(v); v = nxt[v].pop()
    for loop in found:
        if 3 <= len(loop) <= max_loop:
            loops += 1; uv0 = UV[I[face.get(loop[0], 0)]].mean(0)      # inside the chart (its edge texels are dark)
            for k in range(1, len(loop) - 1):
                base = len(P) + len(newP)
                for q in (loop[0], loop[k], loop[k + 1]): newP.append(P[rep[q]]); newUV.append(uv0)
                newI.append([base, base + 2, base + 1])
    if not newP: return P, UV, I, 0
    return np.vstack([P, newP]), np.vstack([UV, newUV]), np.vstack([I, newI]), loops


def patch_holes(P, N, UV, I, w, res=160, close=3):
    """The holes fill_holes cannot walk (their rims run through non-manifold tangles): the stone's
    closed surface is rebuilt from voxels (the skin sampled, closed by `close` voxels so holes up to
    about twice that seal, filled, opened back) with marching cubes, and of it only the triangles near
    an open edge of the scan and off its surface are kept: the lids over the holes. Their vertices take
    the texel of the nearest point of the scan, and the outward normal."""
    from scipy import ndimage
    from scipy.spatial import cKDTree
    from skimage.measure import marching_cubes
    lo, hi = P.min(0), P.max(0); vox = (hi - lo).max() / res; pad = close + 3
    dims = np.ceil((hi - lo) / vox).astype(int) + 2 * pad
    A, B, C = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    area = 0.5 * np.linalg.norm(np.cross(B - A, C - A), axis=1)
    k = np.clip(np.ceil(area / (0.1 * vox * vox)), 3, 800).astype(int)
    t = np.repeat(np.arange(len(I)), k); rng = np.random.default_rng(2)
    r1, r2 = np.sqrt(rng.random(len(t))), rng.random(len(t))
    b0, b1, b2 = 1 - r1, r1 * (1 - r2), r1 * r2
    S = A[t] * b0[:, None] + B[t] * b1[:, None] + C[t] * b2[:, None]
    SU = UV[I[t, 0]] * b0[:, None] + UV[I[t, 1]] * b1[:, None] + UV[I[t, 2]] * b2[:, None]
    ijk = np.floor((S - lo) / vox).astype(int) + pad
    shell = np.zeros(dims, bool); shell[ijk[:, 0], ijk[:, 1], ijk[:, 2]] = True
    solid = ndimage.binary_fill_holes(ndimage.binary_dilation(shell, iterations=close))
    solid = ndimage.binary_erosion(solid, iterations=close) | shell
    field = ndimage.gaussian_filter(solid.astype(np.float32), 0.8)
    V, F, Nm, _ = marching_cubes(field, 0.5)
    V = lo + (V - pad + 0.5) * vox
    # the scan's open edges (welded)
    Iw = w[I]; E = np.sort(np.concatenate([Iw[:, [0, 1]], Iw[:, [1, 2]], Iw[:, [2, 0]]]), 1)
    u_, c_ = np.unique(E, axis=0, return_counts=True); bd = u_[c_ == 1]
    if not len(bd): return P, N, UV, I, 0
    ep = np.concatenate([P[bd[:, 0]] * (1 - f) + P[bd[:, 1]] * f for f in (0, 0.25, 0.5, 0.75)])
    cen = V[F].mean(1)
    near_edge = cKDTree(ep).query(cen)[0] < 2.5 * vox
    d, j = cKDTree(S).query(cen)
    keep = near_edge & (d > 1.1 * vox)              # the rebuilt skin stands ~0.7 voxel proud of the scan everywhere
    # grow by one ring so the lids reach the rims
    Fk = F[keep]
    if not len(Fk): return P, N, UV, I, 0
    vk = np.zeros(len(V), bool); vk[Fk.ravel()] = True
    keep |= near_edge & vk[F].any(1); Fk = F[keep]
    # outward: away from the solid (the field falls outward)
    gi = np.clip(np.round((cen[keep] - lo) / vox + pad - 0.5).astype(int), 1, np.array(dims) - 2)
    gx = np.stack([field[gi[:, 0] + 1, gi[:, 1], gi[:, 2]] - field[gi[:, 0] - 1, gi[:, 1], gi[:, 2]],
                   field[gi[:, 0], gi[:, 1] + 1, gi[:, 2]] - field[gi[:, 0], gi[:, 1] - 1, gi[:, 2]],
                   field[gi[:, 0], gi[:, 1], gi[:, 2] + 1] - field[gi[:, 0], gi[:, 1], gi[:, 2] - 1]], 1)
    fn = np.cross(V[Fk[:, 1]] - V[Fk[:, 0]], V[Fk[:, 2]] - V[Fk[:, 0]])
    flip = (fn * -gx).sum(1) < 0
    Fk = Fk.copy(); Fk[flip] = Fk[flip][:, [0, 2, 1]]
    fn = norm(np.cross(V[Fk[:, 1]] - V[Fk[:, 0]], V[Fk[:, 2]] - V[Fk[:, 0]]))
    # per-vertex outward normals of the lids (smooth across them)
    vn = np.zeros((len(V), 3))
    for q in range(3): np.add.at(vn, Fk[:, q], fn)
    vn = norm(vn)
    # shared vertices (so LOD1 can simplify the lids), each with the texel nearest it; a triangle whose
    # corners fall in different charts gets its own three, all at the texel nearest its middle
    tree = cKDTree(S)
    used = np.unique(Fk); rv = -np.ones(len(V), np.int64); rv[used] = np.arange(len(used))
    vuv = SU[tree.query(V[used])[1]]; F2 = rv[Fk]
    split = np.ptp(vuv[F2], axis=1).max(1) > 0.02
    cuv = SU[tree.query(V[Fk[split]].mean(1))[1]]
    nP = [V[used]]; nN = [vn[used]]; nUV = [vuv]
    if split.any():
        base = len(used); ns = int(split.sum())
        nP.append(V[Fk[split]].reshape(-1, 3)); nN.append(vn[Fk[split]].reshape(-1, 3)); nUV.append(np.repeat(cuv, 3, 0))
        F2 = F2.copy(); F2[split] = base + np.arange(3 * ns).reshape(-1, 3)
    nP, nN, nUV = np.vstack(nP), np.vstack(nN), np.vstack(nUV)
    return np.vstack([P, nP]), np.vstack([N, nN]), np.vstack([UV, nUV]), np.vstack([I, len(P) + F2]), int(len(Fk))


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


def decimate(P, N, UV, I, ratio):
    """meshoptimizer's simplifier (tools/vesper/meshopt-simplify.mjs): only vertices are removed, the
    rest keep their own uv and normal, and UV seams collapse only along themselves, so the texture
    stays where it was (a quadric decimation with uvs carried over smeared triangles across charts)."""
    import subprocess
    req = json.dumps({'P': P.astype(np.float32).ravel().tolist(), 'I': I.ravel().tolist(), 'ratio': ratio, 'error': 0.05})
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


def bake_rocks(src, out):
    js, binc = read_glb(src)
    mat = js['materials'][0]
    g = GLBWriter()
    tex, mask = {}, None
    for slot, name in (('normalTexture', 'rock_normal'), ('baseColorTexture', 'rock_basecolor')):
        ref = mat[slot] if slot in mat else mat['pbrMetallicRoughness'][slot]
        img = js['images'][js['textures'][ref['index']]['source']]; bv = js['bufferViews'][img['bufferView']]
        data = binc[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']]
        if mask is None: W, H = Image.open(io.BytesIO(data)).size; mask = uv_mask(js, binc, W, H); print(f'  UV charts cover {mask.mean() * 100:.0f}% of the texture')
        tex[slot] = g.image(bleed(data, mask), 'image/jpeg', name)
    # one sampler that repeats (the default clamps) -- the stones' charts stay inside 0..1 anyway
    m = g.material({'name': 'rock', 'doubleSided': True,   # as uploaded: some of the scan's triangles face inward
                    'normalTexture': {'index': tex['normalTexture']},
                    'pbrMetallicRoughness': {'baseColorTexture': {'index': tex['baseColorTexture']}, 'metallicFactor': 0.0, 'roughnessFactor': 0.9}})
    stones = []
    parent = next(n for n in js['nodes'] if 'children' in n)
    for ni in parent['children']:
        node = js['nodes'][ni]; M = _mat(node)
        prim = js['meshes'][node['mesh']]['primitives'][0]; at = prim['attributes']
        P = accessor(js, binc, at['POSITION']).astype(np.float64) @ M[:3, :3].T + M[:3, 3]
        N = norm(accessor(js, binc, at['NORMAL']).astype(np.float64) @ np.linalg.inv(M[:3, :3]))
        UV = accessor(js, binc, at['TEXCOORD_0']).astype(np.float64)
        I = accessor(js, binc, prim['indices']).reshape(-1, 3).astype(np.int64)
        lo, hi = P.min(0), P.max(0)
        P = P - [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2]          # foot at y = 0, centred
        # the dark flecks: the scan has vertices whose normal points into the stone (shaded dark, and the
        # shadow's normal offset pushes them into the rock: acne), and a few triangles wound backwards.
        # Such normals become the smooth surface normal there (area-weighted over the welded position);
        # triangles are wound the way the surface faces.
        I, nflip, ndrop = clean_scan(P, I)
        w = weld(P)
        # only the small holes: a fan across a big one cuts the stone's curve (patch_holes lids those)
        P, UV, I, nhole = fill_holes(P, UV, I, w, max_loop=12); N = np.vstack([N, np.zeros((len(P) - len(N), 3))]); w = weld(P)
        fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
        acc = np.zeros((w.max() + 1, 3))
        for k in range(3): np.add.at(acc, w[I[:, k]], fn)
        # one smooth normal per welded position everywhere: the scan's own differ across its UV seams
        # and on slivers, which shade as off-tone facets (the normal map carries the detail)
        Sm = norm(acc[w]); bad = (Sm * N).sum(1) < 0.5
        N = Sm
        back = (fn * Sm[I].sum(1)).sum(1) < 0
        I = I.copy(); I[back] = I[back][:, [0, 2, 1]]; nh = int(bad.sum()) + int(back.sum())
        P, N, UV, I, nlid = patch_holes(P, N, UV, I, w)
        # where the skin folds back on itself the smooth normal at the shared vertices turns against some
        # of its faces (dark wedges): those corners get their own vertex with the face's normal
        fn = norm(np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]))
        bad = (N[I] * fn[:, None, :]).sum(2) < 0.45
        fi, ci = np.nonzero(bad); nfold = len(fi)
        if nfold:
            v = I[fi, ci]; I = I.copy(); I[fi, ci] = len(P) + np.arange(nfold)
            P = np.vstack([P, P[v]]); UV = np.vstack([UV, UV[v]]); N = np.vstack([N, fn[fi]])
        i = len(stones)
        g.mesh(f'rock{i:02d}_LOD0', P, N, UV, I, m)
        ratio = 0.25 if len(I) > 1500 else 0.5
        P1, N1, UV1, I1 = decimate(P, N, UV, I, ratio)
        g.mesh(f'rock{i:02d}_LOD1', P1, N1, UV1, I1, m)
        stones.append({'name': f'rock{i:02d}', 'source': node.get('name'), 'size': (hi - lo).round(4).tolist(), 'tris': [int(len(I)), int(len(I1))]})
        print(f'  rock{i:02d} ({node.get("name")}): {(hi - lo).round(3)} m, {nflip} inward faces turned, {ndrop} inner faces dropped, {nhole} holes closed, {nlid} lid triangles, {nfold} folded corners split, {nh} normals were turned in, all smoothed, {len(I)} -> {len(I1)} tris')
    # biggest first
    g.write(out, extras={'kind': 'vesper-rocks', 'stones': stones, 'units': 'm', 'foot': 'y = 0, centred on x/z'})
    print(f'rocks: {len(stones)} stones, {sum(s["tris"][0] for s in stones)} / {sum(s["tris"][1] for s in stones)} tris, {Path(out).stat().st_size / 1e6:.2f} MB')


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
