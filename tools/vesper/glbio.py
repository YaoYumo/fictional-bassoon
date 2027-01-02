"""Minimal binary glTF (GLB) reader / writer for the Vesper asset bakes (numpy + Pillow only)."""
import json, struct, io
import numpy as np

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def read_glb(path):
    b = open(path, 'rb').read()
    magic, ver, total = struct.unpack_from('<III', b, 0)
    assert magic == 0x46546C67, 'not a GLB'
    off, js, binc = 12, None, b''
    while off < total:
        ln, typ = struct.unpack_from('<II', b, off)
        chunk = b[off + 8: off + 8 + ln]
        if typ == 0x4E4F534A: js = json.loads(chunk.decode('utf-8'))
        elif typ == 0x004E4942: binc = chunk
        off += 8 + ln
    return js, binc


def accessor(js, binc, i):
    a = js['accessors'][i]
    bv = js['bufferViews'][a['bufferView']]
    dt, n = CT[a['componentType']], NC[a['type']]
    start = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = bv.get('byteStride', 0)
    isz = np.dtype(dt).itemsize * n
    if stride and stride != isz:
        raw = np.frombuffer(binc, np.uint8, count=stride * (a['count'] - 1) + isz, offset=start)
        rows = np.lib.stride_tricks.as_strided(raw, (a['count'], isz), (stride, 1))
        arr = np.frombuffer(rows.copy().tobytes(), dt).reshape(a['count'], n)
    else:
        arr = np.frombuffer(binc, dt, count=a['count'] * n, offset=start).reshape(a['count'], n)
    if a.get('normalized') and dt != np.float32:
        arr = arr.astype(np.float32) / np.iinfo(dt).max
    return arr.copy()


def _mat(node):
    if 'matrix' in node: return np.array(node['matrix'], np.float64).reshape(4, 4).T
    t = np.array(node.get('translation', [0, 0, 0]), np.float64)
    x, y, z, w = node.get('rotation', [0, 0, 0, 1])
    s = np.array(node.get('scale', [1, 1, 1]), np.float64)
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    M = np.eye(4); M[:3, :3] = R * s; M[:3, 3] = t
    return M


def image_bytes(js, binc, tex_index):
    img = js['images'][js['textures'][tex_index]['source']]
    bv = js['bufferViews'][img['bufferView']]
    o = bv.get('byteOffset', 0)
    return binc[o: o + bv['byteLength']]


def load_mesh(path):
    """All triangle primitives of the default scene, in world space, merged.
    Returns dict(P, N, UV, I, material, js, bin) -- the material of the first primitive."""
    js, binc = read_glb(path)
    P, N, UV, I, mat, base = [], [], [], [], None, 0
    def walk(ni, M):
        nonlocal base, mat
        node = js['nodes'][ni]; M = M @ _mat(node)
        if 'mesh' in node:
            for prim in js['meshes'][node['mesh']]['primitives']:
                if prim.get('mode', 4) != 4: continue
                at = prim['attributes']
                p = accessor(js, binc, at['POSITION']).astype(np.float64)
                n = accessor(js, binc, at['NORMAL']).astype(np.float64) if 'NORMAL' in at else np.zeros_like(p)
                uv = accessor(js, binc, at['TEXCOORD_0']).astype(np.float64) if 'TEXCOORD_0' in at else np.zeros((len(p), 2))
                idx = accessor(js, binc, prim['indices']).reshape(-1) if 'indices' in prim else np.arange(len(p))
                p = p @ M[:3, :3].T + M[:3, 3]
                Nm = np.linalg.inv(M[:3, :3]).T; n = n @ Nm.T
                n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
                P.append(p); N.append(n); UV.append(uv); I.append(idx.reshape(-1, 3).astype(np.int64) + base); base += len(p)
                if mat is None and 'material' in prim: mat = js['materials'][prim['material']]
        for c in node.get('children', []): walk(c, M)
    scene = js['scenes'][js.get('scene', 0)]
    for ni in scene['nodes']: walk(ni, np.eye(4))
    return dict(P=np.vstack(P), N=np.vstack(N), UV=np.vstack(UV), I=np.vstack(I), material=mat, js=js, bin=binc)


class GLBWriter:
    """Build a small glTF: meshes with POSITION/NORMAL/TEXCOORD_0[/TANGENT], PBR materials, embedded images."""
    def __init__(self):
        self.js = {'asset': {'version': '2.0', 'generator': 'vesper glbio.py'}, 'scene': 0, 'scenes': [{'nodes': []}],
                   'nodes': [], 'meshes': [], 'materials': [], 'textures': [], 'images': [], 'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 33071, 'wrapT': 33071}],
                   'accessors': [], 'bufferViews': [], 'buffers': [{'byteLength': 0}]}
        self.bin = bytearray()

    def _view(self, data, target=None):
        while len(self.bin) % 4: self.bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': len(data)}
        if target: v['target'] = target
        self.bin += data; self.js['bufferViews'].append(v)
        return len(self.js['bufferViews']) - 1

    def _acc(self, arr, typ, target, minmax=False):
        arr = np.ascontiguousarray(arr)
        ct = {np.dtype(np.float32): 5126, np.dtype(np.uint16): 5123, np.dtype(np.uint32): 5125}[arr.dtype]
        a = {'bufferView': self._view(arr.tobytes(), target), 'componentType': ct, 'count': len(arr), 'type': typ}
        if minmax: a['min'] = arr.min(0).tolist(); a['max'] = arr.max(0).tolist()
        self.js['accessors'].append(a)
        return len(self.js['accessors']) - 1

    def image(self, data, mime, name):
        self.js['images'].append({'bufferView': self._view(data), 'mimeType': mime, 'name': name})
        self.js['textures'].append({'source': len(self.js['images']) - 1, 'sampler': 0})
        return len(self.js['textures']) - 1

    def material(self, m):
        self.js['materials'].append(m)
        return len(self.js['materials']) - 1

    def mesh(self, name, P, N, UV, I, material, T=None, extras=None, extra=None):
        at = {'POSITION': self._acc(P.astype(np.float32), 'VEC3', 34962, True),
              'NORMAL': self._acc(N.astype(np.float32), 'VEC3', 34962),
              'TEXCOORD_0': self._acc(UV.astype(np.float32), 'VEC2', 34962)}
        if T is not None: at['TANGENT'] = self._acc(T.astype(np.float32), 'VEC4', 34962)
        for k, arr in (extra or {}).items():        # application attributes (names start with _)
            at[k] = self._acc(np.asarray(arr, np.float32), {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4'}[np.asarray(arr).shape[1]], 34962)
        idx = I.reshape(-1).astype(np.uint16 if len(P) < 65536 else np.uint32)
        prim = {'attributes': at, 'indices': self._acc(idx, 'SCALAR', 34963), 'material': material}
        self.js['meshes'].append({'name': name, 'primitives': [prim]})
        node = {'name': name, 'mesh': len(self.js['meshes']) - 1}
        if extras: node['extras'] = extras
        self.js['nodes'].append(node)
        self.js['scenes'][0]['nodes'].append(len(self.js['nodes']) - 1)

    def write(self, path, extras=None):
        if extras: self.js['scenes'][0]['extras'] = extras
        for k in ['textures', 'images', 'samplers']:
            if not self.js[k]: del self.js[k]
        while len(self.bin) % 4: self.bin.append(0)
        self.js['buffers'][0]['byteLength'] = len(self.bin)
        j = json.dumps(self.js, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
        while len(j) % 4: j += b' '
        out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(j) + 8 + len(self.bin))
        out += struct.pack('<II', len(j), 0x4E4F534A) + j + struct.pack('<II', len(self.bin), 0x004E4942) + bytes(self.bin)
        open(path, 'wb').write(out)
