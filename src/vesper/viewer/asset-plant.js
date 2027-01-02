// Plants built from the hand-made GLB assets (design/vesper/flora/<id>/): the trunk as modelled
// and baked leaf cards hung procedurally by the species' `asset.place` (see
// src/vesper/flora/wind-harp-asset.js and tools/vesper/bake-flora-asset.py).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
const cache = new Map();

async function loadSet(dir) {
  if (!cache.has(dir)) {
    cache.set(dir, (async () => {
      const [trunk, leaf, attach] = await Promise.all([
        loader.loadAsync(dir + 'trunk.glb'), loader.loadAsync(dir + 'leaf.glb'),
        fetch(dir + 'attach.json').then((r) => { if (!r.ok) throw new Error(`${dir}attach.json: ${r.status}`); return r.json(); }),
      ]);
      const pick = (gltf, name) => { let m = null; gltf.scene.traverse((o) => { if (o.isMesh && o.name === name) m = o; }); return m; };
      const set = {
        attach,
        trunk: [pick(trunk, 'trunk_LOD0'), pick(trunk, 'trunk_LOD1')],
        leaf: [pick(leaf, 'leaf_LOD0'), pick(leaf, 'leaf_LOD1')],
        leafLength: leaf.scene.userData?.length ?? leaf.parser.json.scenes[0].extras?.length ?? 1.286,
        leafAxes: leaf.parser.json.scenes[0].extras?.axes,
        leafProxy: leaf.parser.json.scenes[0].extras?.proxy,
      };
      if (!set.trunk[0] || !set.leaf[0]) throw new Error(`${dir}: trunk_LOD0 / leaf_LOD0 missing`);
      // the generated trunk: its measurements and the unwrapped bark (optional)
      try { Object.assign(set, await loadBark(dir)); } catch (e) { console.warn(`${dir}: no generated trunk`, e.message); }
      for (const m of [...set.trunk, ...set.leaf]) if (m) {
        const mat = m.material;
        for (const t of [mat.map, mat.normalMap, mat.roughnessMap]) if (t) t.anisotropy = 8;
      }
      const lm = set.leaf[0].material;
      lm.alphaTest = 0.5; lm.transparent = false; lm.side = THREE.DoubleSide;
      translucent(lm, 0.55);
      set.leafMat = lm;
      return set;
    })());
    cache.get(dir).catch(() => cache.delete(dir));
  }
  return cache.get(dir);
}

// Thin blades let the light through: sun behind the blade lights its near face, tinted by the
// membrane. Cheap (no transmission pass): added to the direct diffuse after the lights loop.
function translucent(mat, k, tint = [0.85, 1.1, 0.95]) {
  mat.userData.trans = { value: k }; mat.userData.transTint = { value: new THREE.Vector3(...tint) };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTrans = mat.userData.trans; sh.uniforms.uTransTint = mat.userData.transTint;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTrans;\nuniform vec3 uTransTint;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
      for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
        float back = max(dot(-normal, directionalLights[i].direction), 0.0);
        reflectedLight.directDiffuse += back * directionalLights[i].color * diffuseColor.rgb * uTransTint * uTrans;
      }
#endif`);
  };
  mat.customProgramCacheKey = () => 'vesper-translucent-leaf';
  mat.needsUpdate = true;
}

// ---- parts: hand-made pieces that a generator places itself (species.parts = { dir, files: { name: file } }).
// The generator gets each part's extras (measurements); meshes it tags `part` are drawn in the part's
// material, and its `inst` list places copies of the part's own mesh.
const partCache = new Map();
const LEAF_TINT = { copperCoil: [1.0, 0.6, 0.3], tidalVane: [0.9, 0.62, 0.22] };

export function loadParts(species) {
  const { dir, files } = species.parts;
  if (!partCache.has(dir)) {
    partCache.set(dir, (async () => {
      const out = { info: {}, lods: {}, mats: {}, instMats: {} };
      await Promise.all(Object.entries(files).map(async ([name, file]) => {
        const gltf = await loader.loadAsync(dir + file);
        const lods = [0, 1].map((k) => { let m = null; gltf.scene.traverse((o) => { if (o.isMesh && o.name === `${name}_LOD${k}`) m = o; }); return m; });
        if (!lods[0]) throw new Error(`${dir}${file}: ${name}_LOD0 missing`);
        const info = out.info[name] = gltf.parser.json.scenes?.[0]?.extras ?? {};
        out.lods[name] = lods.map((m) => m || lods[0]);
        const src = lods[0].material;
        for (const t of [src.map, src.normalMap, src.roughnessMap]) if (t) t.anisotropy = 8;
        if (info.kind === 'vesper-leaf' || info.kind === 'vesper-fan') {
          // (a) a card the generator bends itself (铜卷叶, 潮扇's fan): its own normals and colours, no tangents
          // (derivative tangents flip green)
          const mat = src.clone();
          mat.alphaTest = 0.5; mat.transparent = false; mat.side = THREE.DoubleSide; mat.vertexColors = true;
          mat.normalScale = new THREE.Vector2(1, -1);
          if (LEAF_TINT[species.id]) translucent(mat, 0.4, LEAF_TINT[species.id]);
          out.mats[name] = mat;
          // (b) the card itself, instanced (霜绒毯): baked tangents; dry leaves grey and curl (per instance)
          const im = src.clone();
          im.alphaTest = 0.5; im.transparent = false; im.side = THREE.DoubleSide;
          drying(im);
          out.instMats[name] = im;
        } else if (info.kind === 'vesper-whole') {
          // a model with its shut form per vertex (潮扇): aOpen per instance blends shut -> as modelled,
          // in the shadow pass too
          const mat = src.clone(); mat.side = THREE.DoubleSide; fold(mat);
          out.mats[name] = out.instMats[name] = mat;
          const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); fold(depth);
          out.depthMats = { ...(out.depthMats || {}), [name]: depth };
        } else if (info.kind === 'vesper-stem') {
          // a tiling texture for the generator's tubes
          const mat = src.clone();
          for (const t of [mat.map, mat.normalMap, mat.roughnessMap]) if (t) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; }
          mat.vertexColors = true; mat.normalScale = new THREE.Vector2(1, -1);
          out.mats[name] = mat;
        } else {
          // 盐窗囊's outer leaves are pale (the atlas): lift the photographed albedo a little
          if (info.kind === 'vesper-pod') { src.color.setScalar(1.25); amberWindow(src); }
          out.mats[name] = out.instMats[name] = src;
        }
      }));
      return out;
    })());
    partCache.get(dir).catch(() => partCache.delete(dir));
  }
  return partCache.get(dir);
}

// 潮扇 shutting with the tide: each vertex between its shut place (_CLOSED, _CLOSEDN from the bake) and
// the model's own, by aOpen (per instance; 1 = open as modelled).
function fold(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 _closed;\nattribute vec3 _closedn;\nattribute float aOpen;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  objectNormal = normalize(mix(_closedn, objectNormal, aOpen));')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  transformed = mix(_closed, transformed, aOpen);');
  };
  mat.customProgramCacheKey = () => 'vesper-fold-' + mat.type;
  mat.needsUpdate = true;
}

// 霜绒毯: "干坡上的旧叶灰白卷曲". aOld (0..1 per instance) curls the card toward its tip and greys it.
function drying(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aOld;\nvarying float vOld;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      vOld = aOld;
      transformed += objectNormal * aOld * 0.45 * uv.y * uv.y;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vOld;')
      .replace('#include <map_fragment>', `#include <map_fragment>
      float lumO = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.28, 0.29) * (0.55 + 3.0 * lumO), vOld * 0.85);`);
  };
  mat.customProgramCacheKey = () => 'vesper-drying-leaf';
  mat.needsUpdate = true;
}

// 盐窗囊's window: "只有顶端的琥珀色薄窗让光线穿进去". The amber texels (found by colour: red with
// little green or blue, where the pale skin is nearly grey) turn glossy and let light through:
// the sun from behind, and a glow of the light scattered inside.
function amberWindow(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
      float rW = max(diffuseColor.r, 1e-3);
      float win = smoothstep(0.55, 0.32, diffuseColor.g / rW) * smoothstep(0.55, 0.3, diffuseColor.b / rW) * smoothstep(0.1, 0.22, diffuseColor.r);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.12, 1.0, 0.92), win);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.22, win);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
      for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
        float through = 0.2 + 0.8 * max(dot(-normal, directionalLights[i].direction), 0.0);
        reflectedLight.directDiffuse += win * through * directionalLights[i].color * diffuseColor.rgb * vec3(1.0, 0.6, 0.35) * 0.5;
      }
#endif
      totalEmissiveRadiance += win * diffuseColor.rgb * vec3(1.0, 0.55, 0.3) * 0.12;`);
  };
  mat.customProgramCacheKey = () => 'vesper-amber-window';
  mat.needsUpdate = true;
}

// tapering tubes along the midrib polylines (m)
function midribs(list, sides) {
  const pos = [], nrm = [], idx = [];
  const v = new THREE.Vector3(), T = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  for (const { pts, r0, r1 } of list) {
    const base = pos.length / 3, n = pts.length;
    for (let i = 0; i < n; i++) {
      T.fromArray(pts[Math.min(n - 1, i + 1)]).sub(v.fromArray(pts[Math.max(0, i - 1)])).normalize();
      A.crossVectors(T, Math.abs(T.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : up).normalize(); B.crossVectors(A, T);
      const r = r0 + (r1 - r0) * (i / (n - 1));
      for (let j = 0; j <= sides; j++) {
        const a = j / sides * Math.PI * 2, cx = Math.cos(a), sx = Math.sin(a);
        const nx = A.x * cx + B.x * sx, ny = A.y * cx + B.y * sx, nz = A.z * cx + B.z * sx;
        pos.push(pts[i][0] + nx * r, pts[i][1] + ny * r, pts[i][2] + nz * r); nrm.push(nx, ny, nz);
        if (i < n - 1 && j < sides) { const k = base + i * (sides + 1) + j; idx.push(k, k + 1, k + sides + 2, k, k + sides + 2, k + sides + 1); }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

function loadImage(url) {
  return new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error(url)); im.src = url; });
}

async function loadBark(dir) {
  const [shape, hImg] = await Promise.all([
    fetch(dir + 'shape.json').then((r) => { if (!r.ok) throw new Error(`shape.json: ${r.status}`); return r.json(); }),
    loadImage(dir + 'bark_height.png'),
  ]);
  const c = document.createElement('canvas'); c.width = hImg.width; c.height = hImg.height;
  const cx = c.getContext('2d', { willReadFrequently: true }); cx.drawImage(hImg, 0, 0);
  const px = cx.getImageData(0, 0, c.width, c.height).data, W = c.width, Hh = c.height;
  const at = (x, y) => px[4 * (((y % Hh) + Hh) % Hh * W + ((x % W) + W) % W)] / 255;
  // bilinear, wrapping; v = 0 is the top row (glTF convention, as baked)
  const height = (u, v) => {
    const x = u * W - 0.5, y = v * Hh - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  };
  const tl = new THREE.TextureLoader();
  const tex = (name, srgb) => {
    const t = tl.load(dir + name); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const barkMat = new THREE.MeshStandardMaterial({
    map: tex('bark_basecolor.jpg', true), normalMap: tex('bark_normal.png'), roughnessMap: tex('bark_orm.jpg'),
    normalScale: new THREE.Vector2(1, -1),          // baked with the glTF convention: green points to -v
    vertexColors: true, metalness: 0, roughness: 1,
  });
  return { shape, bark: { height }, barkMat };
}

// the modelled trunk below height y: every triangle that reaches under it (shares the buffers)
function footOf(set, lod, geo, y) {
  set.foot ??= {};
  if (set.foot[lod]) return set.foot[lod];
  const pos = geo.attributes.position, idx = geo.index ? geo.index.array : [...Array(pos.count).keys()], keep = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    if (Math.min(pos.getY(a), pos.getY(b), pos.getY(c)) < y) keep.push(a, b, c);
  }
  const g = new THREE.BufferGeometry();
  for (const [k, v] of Object.entries(geo.attributes)) g.setAttribute(k, v);
  g.setIndex(keep);
  return (set.foot[lod] = g);
}

function meshFrom(m, mat) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.n, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(m.rgb, 3));
  g.setIndex(new THREE.BufferAttribute(m.idx, 1));
  const mesh = new THREE.Mesh(g, mat); mesh.name = m.name; mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Build one plant. Returns { group, tri, meshes, config, ms } or throws when the assets are missing. */
export async function buildAssetPlant(species, opts) {
  const t0 = performance.now();
  const set = await loadSet(species.asset.dir);
  const lod = opts.lod ? 1 : 0;
  const group = new THREE.Group(), meshes = [];
  const triOf = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
  let attach = set.attach, tri = 0, generated = false;
  if (set.shape && species.asset.trunk && !opts.model) {
    // the trunk generated from the model's measurements, in its bark
    const foot = species.asset.foot ?? 0, fs = Math.min(5.5, Math.max(2.5, opts.height ?? 4)) / set.attach.height;
    const tr = species.asset.trunk(set.shape, { ...opts, foot }, set.bark);
    for (const m of tr.meshes) { const mesh = meshFrom(m, set.barkMat); group.add(mesh); meshes.push(mesh); }
    if (foot) {   // the claw roots and the flare as modelled
      const src = set.trunk[lod] || set.trunk[0], g = footOf(set, lod, src.geometry, foot * set.attach.height);
      const mesh = new THREE.Mesh(g, src.material); mesh.name = 'Roots'; mesh.scale.setScalar(fs);
      mesh.castShadow = mesh.receiveShadow = true; mesh.userData.keep = true;
      group.add(mesh); meshes.push(mesh); tri += triOf(g);
    }
    attach = tr.attach; tri += tr.tri; generated = true;
  } else {
    const trunkSrc = set.trunk[lod] || set.trunk[0];
    const trunk = new THREE.Mesh(trunkSrc.geometry, trunkSrc.material);
    trunk.scale.setScalar(Math.min(5.5, Math.max(2.5, opts.height ?? 4)) / set.attach.height);
    trunk.castShadow = trunk.receiveShadow = true; trunk.name = 'Trunk'; trunk.userData.keep = true;
    group.add(trunk); meshes.push(trunk); tri += triOf(trunkSrc.geometry);
  }
  const { leaves, leaflets = [], rachis = [], config } = species.asset.place(attach, opts, set.leafLength, set.leafAxes, set.leafProxy);

  const leafSrc = set.leaf[lod] || set.leaf[0];
  const wet = Math.min(1, Math.max(0, (config.humidity ?? 70) / 100));
  set.leafMat.roughness = 1.05 - 0.35 * wet;           // a fog-wet blade is glossier
  const inst = new THREE.InstancedMesh(leafSrc.geometry, set.leafMat, Math.max(1, leaves.length));
  inst.count = leaves.length; inst.name = 'Leaves'; inst.userData.keep = true;
  inst.castShadow = inst.receiveShadow = true;
  const M = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
  leaves.forEach((l, i) => { M.compose(P.fromArray(l.p), Q.fromArray(l.q), l.sv ? S.fromArray(l.sv) : S.setScalar(l.s)); inst.setMatrixAt(i, M); });
  inst.instanceMatrix.needsUpdate = true; inst.computeBoundingSphere(); inst.computeBoundingBox?.();
  group.add(inst); meshes.push(inst);
  tri += triOf(leafSrc.geometry) * leaves.length;
  // the pinnate fronds: the midribs as one generated mesh, the leaflets small copies of the strap (its light LOD)
  if (leaflets.length) {
    const lg = (set.leaf[1] || set.leaf[0]).geometry;
    const li = new THREE.InstancedMesh(lg, set.leafMat, leaflets.length);
    li.name = 'Leaflets'; li.userData.keep = true; li.castShadow = li.receiveShadow = true;
    leaflets.forEach((l, i) => { if (l.m) M.fromArray(l.m); else M.compose(P.fromArray(l.p), Q.fromArray(l.q), S.setScalar(l.s)); li.setMatrixAt(i, M); });
    li.instanceMatrix.needsUpdate = true; li.computeBoundingSphere(); li.computeBoundingBox?.();
    group.add(li); meshes.push(li); tri += triOf(lg) * leaflets.length;
  }
  if (rachis.length) {
    const g = midribs(rachis, lod ? 3 : 5);
    set.ribMat ||= new THREE.MeshStandardMaterial({ color: 0x9c7a48, roughness: 0.5, metalness: 0 });
    const mesh = new THREE.Mesh(g, set.ribMat); mesh.name = 'Midribs'; mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh); meshes.push(mesh); tri += triOf(g);
  }
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group, true);
  return {
    group, tri, config, leaves: leaves.length, generated,
    bounds: [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z],
    meshes, ms: performance.now() - t0,
  };
}
