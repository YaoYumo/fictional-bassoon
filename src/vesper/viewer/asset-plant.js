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
      };
      if (!set.trunk[0] || !set.leaf[0]) throw new Error(`${dir}: trunk_LOD0 / leaf_LOD0 missing`);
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
function translucent(mat, k) {
  mat.userData.trans = { value: k };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTrans = mat.userData.trans;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTrans;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
      for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
        float back = max(dot(-normal, directionalLights[i].direction), 0.0);
        reflectedLight.directDiffuse += back * directionalLights[i].color * diffuseColor.rgb * vec3(0.85, 1.1, 0.95) * uTrans;
      }
#endif`);
  };
  mat.customProgramCacheKey = () => 'vesper-translucent-leaf';
  mat.needsUpdate = true;
}

/** Build one plant. Returns { group, tri, meshes, config, ms } or throws when the assets are missing. */
export async function buildAssetPlant(species, opts) {
  const t0 = performance.now();
  const set = await loadSet(species.asset.dir);
  const lod = opts.lod ? 1 : 0;
  const { scale, leaves, config } = species.asset.place(set.attach, opts, set.leafLength);
  const group = new THREE.Group();

  const trunkSrc = set.trunk[lod] || set.trunk[0];
  const trunk = new THREE.Mesh(trunkSrc.geometry, trunkSrc.material);
  trunk.scale.setScalar(scale); trunk.castShadow = trunk.receiveShadow = true; trunk.name = 'Trunk';
  trunk.userData.keep = true;
  group.add(trunk);

  const leafSrc = set.leaf[lod] || set.leaf[0];
  const wet = Math.min(1, Math.max(0, (config.humidity ?? 70) / 100));
  set.leafMat.roughness = 1.05 - 0.35 * wet;           // a fog-wet blade is glossier
  const inst = new THREE.InstancedMesh(leafSrc.geometry, set.leafMat, Math.max(1, leaves.length));
  inst.count = leaves.length; inst.name = 'Leaves'; inst.userData.keep = true;
  inst.castShadow = inst.receiveShadow = true;
  const M = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
  leaves.forEach((l, i) => { M.compose(P.fromArray(l.p), Q.fromArray(l.q), l.sv ? S.fromArray(l.sv) : S.setScalar(l.s)); inst.setMatrixAt(i, M); });
  inst.instanceMatrix.needsUpdate = true; inst.computeBoundingSphere(); inst.computeBoundingBox?.();
  group.add(inst);

  const triOf = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
  const tri = triOf(trunkSrc.geometry) + triOf(leafSrc.geometry) * leaves.length;
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group, true);
  return {
    group, tri, config, leaves: leaves.length,
    bounds: [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z],
    meshes: [trunk, inst], ms: performance.now() - t0,
  };
}
