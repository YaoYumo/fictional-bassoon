// Binary glTF of a Vesper plant. Generalised from the design viewer's
// exportCopper: one node a mesh, vertex colours as COLOR_0, PBR factors from
// the species' material list, dew as KHR_materials_transmission. Textures are
// optional (pass JPEG bytes for the cuticle and bark layers, as the viewer did).
export function toGLB(plant, species, textures = null) {
  const { M, config, N, target } = plant;
  const name = species.en.replace(/\s+/g, '');
  const gl = {
    asset: { version: '2.0', generator: `Vesper ${species.en} (fictional-bassoon)` },
    scene: 0, scenes: [{ name: species.en, nodes: [0] }],
    nodes: [{ name: `${name}_${config.seed}`, children: [], extras: { ...config, species: species.id, zh: species.zh, count: N, heightCm: target } }],
    meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [],
  };
  const bins = []; let length = 0;
  function view(ar, target) {
    const bytes = new Uint8Array(ar.buffer, ar.byteOffset, ar.byteLength);
    const i = gl.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, ...(target ? { target } : {}) }) - 1;
    bins.push([length, bytes]); length = (length + bytes.length + 3) & ~3; return i;
  }
  function acc(ar, n, pos = false) {
    const a = { bufferView: view(ar, n === 1 ? 34963 : 34962), componentType: n === 1 ? (ar.BYTES_PER_ELEMENT === 4 ? 5125 : 5123) : 5126, count: ar.length / n, type: ['', 'SCALAR', 'VEC2', 'VEC3'][n] };
    if (pos) { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let j = 0; j < ar.length; j++) { const k = j % 3; lo[k] = Math.min(lo[k], ar[j]); hi[k] = Math.max(hi[k], ar[j]); } Object.assign(a, { min: lo, max: hi }); }
    return gl.accessors.push(a) - 1;
  }
  if (textures) {
    gl.images = []; gl.textures = [];
    textures.forEach((bytes, i) => { gl.images.push({ name: i ? 'Bark' : 'Cuticle', mimeType: 'image/jpeg', bufferView: view(bytes) }); gl.textures.push({ source: i }); });
  }
  for (const [i, [matName, metallicFactor, roughnessFactor]] of species.mats.entries()) {
    const mat = { name: matName, doubleSided: i === 0, pbrMetallicRoughness: { metallicFactor, roughnessFactor } };
    if (textures && i !== 3) mat.pbrMetallicRoughness.baseColorTexture = { index: i === 0 ? 0 : 1 };
    if (i === 3) { gl.extensionsUsed = ['KHR_materials_transmission', 'KHR_materials_ior']; mat.extensions = { KHR_materials_transmission: { transmissionFactor: 0.81 }, KHR_materials_ior: { ior: 1.333 } }; mat.pbrMetallicRoughness.metallicFactor = 0; }
    gl.materials.push(mat);
  }
  for (const m of M) {
    const prim = { attributes: { POSITION: acc(m.p, 3, true), NORMAL: acc(m.n, 3), TEXCOORD_0: acc(m.uv, 2), COLOR_0: acc(m.rgb, 3) }, indices: acc(m.idx, 1), material: m.mat };
    const mesh = gl.meshes.push({ name: m.name, primitives: [prim] }) - 1;
    gl.nodes[0].children.push(gl.nodes.push({ mesh, name: m.name }) - 1);
  }
  gl.buffers.push({ byteLength: length });
  const str = new TextEncoder().encode(JSON.stringify(gl)), len = (str.length + 3) & ~3;
  const buf = new Uint8Array(28 + len + length), dv = new DataView(buf.buffer), word = (off, v) => dv.setUint32(off, v, true);
  word(0, 0x46546c67); word(4, 2); word(8, buf.length); word(12, len); word(16, 0x4e4f534a); buf.fill(32, 20, 20 + len); buf.set(str, 20);
  word(20 + len, length); word(24 + len, 0x004e4942);
  for (const [off, b] of bins) buf.set(b, 28 + len + off);
  return buf;
}
