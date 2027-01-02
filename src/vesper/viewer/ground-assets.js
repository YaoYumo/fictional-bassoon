// Creatures and ground assets of 潮痕 from the uploaded Atlas models (tools/vesper/bake-ground-asset.py):
//   石块 (rocks): 21 stones, scattered by seed: a few boulders, many small stones nestled round them,
//     each turned, tilted a little and sunk into the ground; none through another.
//   叠甲兽 (shellback): the skinned walker with its two clips (crawl, idle breathing), walking a circle
//     at the speed its feet set (measured from the foot bones, so they do not slide).
// Each entry has the shape of a plant species (id, zh, en, defaults, seeds, params) so the same panel
// drives it; FloraView.show hands these to `build`.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { fork } from '../flora/kit.js';

const loader = new GLTFLoader();
const cache = new Map();
const load = (url) => { if (!cache.has(url)) { cache.set(url, loader.loadAsync(url)); cache.get(url).catch(() => cache.delete(url)); } return cache.get(url); };
const triOf = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;

// ---------------------------------------------------------------- 石块
const rocks = {
  id: 'rocks', zh: '石块', en: 'Rocks', kind: 'ground', tint: '#8a7d70',
  size: [0.03, 1.4], groundColor: '#54392c',
  about: ['潮间带、河滩与坡脚的碎石', '21 块原模型石头按种子散布：少数大石，小石挤在它们周围，各自转向、微倾、半埋进地面，互不穿插。'],
  defaults: { seed: 21, count: 28, spread: 1.1, size: 2.5, sink: 0.15, clump: 0.6, layout: false, lod: 0 },
  seeds: [21, 7, 390, 1204, 66, 5150],
  params: [
    { key: 'count', zh: '石块数量', min: 4, max: 80, step: 1 },
    { key: 'spread', zh: '散布半径 (m)', min: 0.4, max: 5, step: 0.1 },
    { key: 'size', zh: '尺度（× 原模型）', min: 1, max: 6, step: 0.1, note: '原模型 3–35 cm；× 2.5 时最大的约 0.9 m' },
    { key: 'sink', zh: '埋深', min: 0, max: 0.5, step: 0.01, note: '埋进地面的比例' },
    { key: 'clump', zh: '成堆', min: 0, max: 1, step: 0.05, note: '0 均匀散开 / 1 小石挤在大石周围' },
  ],
  async build(opts) {
    const gltf = await load('design/vesper/ground/rocks/rocks.glb');
    const info = gltf.parser.json.scenes[0].extras, stones = info.stones;
    const lod = opts.lod ? 1 : 0, mesh = (i) => gltf.scene.getObjectByName(`${stones[i].name}_LOD${lod}`) || gltf.scene.getObjectByName(`${stones[i].name}_LOD0`);
    const g = fork(opts.seed >>> 0, 31), k = opts.size;
    const placed = [];
    if (opts.layout) {
      // the atlas sheet: every stone once, in rows by size, on the ground
      const order = stones.map((s, i) => i).sort((a, b) => stones[b].size[0] - stones[a].size[0]);
      let x = 0, z = 0, row = 0;
      for (const i of order) {
        const w = stones[i].size[0] * k;
        if (x > 0.45 * k) { x = 0; z += row * 1.25; row = 0; }
        placed.push({ i, p: [x + w / 2, 0, z], yaw: 0, tilt: [0, 0], s: k });
        x += w * 1.25; row = Math.max(row, stones[i].size[2] * k);
      }
      const cx = Math.max(...placed.map((q) => q.p[0])) / 2, cz = z / 2;
      for (const q of placed) { q.p[0] -= cx; q.p[2] -= cz; }
    } else {
      // which stone: big ones rare (weight ~ 1 / size²), each drawn at its size × k × a little
      const w = stones.map((s) => 1 / Math.max(s.size[0], s.size[2]) ** 2), W = w.reduce((a, b) => a + b, 0);
      const pick = () => { let r = g() * W; for (let i = 0; i < w.length; i++) if ((r -= w[i]) <= 0) return i; return w.length - 1; };
      const want = [];
      for (let n = 0; n < opts.count; n++) { const i = n === 0 ? [0, 1, 12][Math.floor(g() * 3)] : n === 1 ? [14, 15, 16, 19][Math.floor(g() * 4)] : pick(); want.push({ i, s: k * g(0.75, 1.25) }); }
      want.sort((a, b) => Math.max(...stones[b.i].size) * b.s - Math.max(...stones[a.i].size) * a.s);
      const R = opts.spread;
      for (const it of want) {
        const st = stones[it.i], rad = 0.5 * Math.hypot(st.size[0], st.size[2]) * it.s * 0.8;
        for (let t = 0; t < 40; t++) {
          let p;
          if (placed.length && g() < opts.clump) {
            // nestled against one already down
            const o = placed[Math.floor(g() * Math.min(placed.length, 4))], a = g(0, Math.PI * 2), d = o.rad + rad * g(0.8, 1.4);
            p = [o.p[0] + Math.cos(a) * d, 0, o.p[2] + Math.sin(a) * d];
          } else { const a = g(0, Math.PI * 2), d = R * Math.sqrt(g()); p = [Math.cos(a) * d, 0, Math.sin(a) * d]; }
          if (Math.hypot(p[0], p[2]) > R + rad) continue;
          // not through another: footprints may touch, not overlap (a small stone may tuck in by 10%)
          if (placed.some((q) => Math.hypot(q.p[0] - p[0], q.p[2] - p[2]) < 0.9 * (q.rad + rad))) continue;
          const sink = opts.sink * st.size[1] * it.s * g(0.5, 1.3);
          placed.push({ i: it.i, p: [p[0], -sink, p[2]], yaw: g(0, Math.PI * 2), tilt: [g(-0.15, 0.15), g(-0.15, 0.15)], s: it.s, rad });
          break;
        }
      }
    }
    const group = new THREE.Group(); let tri = 0;
    const byStone = new Map();
    for (const q of placed) { if (!byStone.has(q.i)) byStone.set(q.i, []); byStone.get(q.i).push(q); }
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), S = new THREE.Vector3(), c = new THREE.Color();
    for (const [i, list] of byStone) {
      const src = mesh(i), inst = new THREE.InstancedMesh(src.geometry, scanSkin(src.material), list.length);
      list.forEach((q, n) => {
        E.set(q.tilt[0], q.yaw, q.tilt[1], 'YXZ'); Q.setFromEuler(E);
        inst.setMatrixAt(n, M.compose(P.fromArray(q.p), Q, S.setScalar(q.s)));
        // the scan is a neutral grey; on Vesper the stones are the ground's own iron-stained rock, and one
        // in four a grey-blue rim rock or dark basalt (as the terrain's drawn stones: ground-detail.js)
        const t = g(0.8, 1.05);
        if (g() < 0.25) { const d = g(0.8, 1.0); c.setRGB(t * d * 0.84, t * d * 0.88, t * d * 0.98); }
        else { const r = g(0, 1); c.setRGB(t, t * (0.87 - 0.06 * r), t * (0.74 - 0.1 * r)); }
        inst.setColorAt(n, c);
      });
      inst.instanceMatrix.needsUpdate = true; inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere(); inst.computeBoundingBox();
      inst.castShadow = inst.receiveShadow = true; inst.name = stones[i].name; inst.userData.keep = true;
      group.add(inst); tri += triOf(src.geometry) * list.length;
    }
    const kinds = byStone.size;
    return { group, tri, count: placed.length, view: 1.15, note: `${placed.length} 块（${kinds} 种原模型）`, lightCap: null };
  },
};

// ---------------------------------------------------------------- 叠甲兽
// The crawl's ground speed: how far a foot bone travels back (in the body's frame) over one cycle,
// divided by the cycle. Measured once per model on a clone, with the mixer stepping through the clip.
function strideSpeed(scene, clip) {
  const s = cloneSkinned(scene), mixer = new THREE.AnimationMixer(s), act = mixer.clipAction(clip); act.play();
  const feet = []; s.traverse((o) => { if (o.isBone && /_Foot$/.test(o.name)) feet.push(o); });
  if (!feet.length) return 0;
  const lo = feet.map(() => Infinity), hi = feet.map(() => -Infinity), v = new THREE.Vector3(), N = 60;
  for (let k = 0; k <= N; k++) {
    mixer.setTime(clip.duration * k / N); s.updateMatrixWorld(true);
    feet.forEach((f, i) => { f.getWorldPosition(v); lo[i] = Math.min(lo[i], v.z); hi[i] = Math.max(hi[i], v.z); });
  }
  const strides = feet.map((f, i) => hi[i] - lo[i]).sort((a, b) => a - b);
  return strides[strides.length >> 1] / clip.duration;
}

const shellback = {
  id: 'shellback', zh: '叠甲兽', en: 'Shellback', kind: 'fauna', tint: '#b08a5a',
  size: [0.3, 2], groundColor: '#3e3a36', noLod: true,
  about: ['潮间带与碎石坡', '八条腿、层叠背甲的爬行兽。原模型带骨骼与两段动画：八足爬行、呼吸待机；行走时按脚步的步幅前进，脚不打滑。'],
  defaults: { seed: 3, clip: 0, speed: 1, length: 0.8, count: 1, walk: true },
  seeds: [3, 41, 808, 2718],
  params: [
    { key: 'clip', zh: '动作', min: 0, max: 1, step: 1, note: '0 八足爬行 / 1 呼吸待机' },
    { key: 'speed', zh: '动画速度', min: 0.25, max: 2, step: 0.05 },
    { key: 'length', zh: '体长 (m)', min: 0.3, max: 2, step: 0.05 },
    { key: 'count', zh: '数量', min: 1, max: 6, step: 1 },
  ],
  async build(opts) {
    const gltf = await load('design/vesper/fauna/shellback/shellback.glb');
    const info = gltf.parser.json.scenes[0].extras ?? {};
    const clips = gltf.animations;
    const clip = clips[Math.min(clips.length - 1, opts.clip | 0)];
    gltf.userData.speed ??= clips.map((c) => (/idle|breath/i.test(c.name) ? 0 : strideSpeed(gltf.scene, c)));
    const k = opts.length / (info.length || 0.98), g = fork(opts.seed >>> 0, 41);
    const n = Math.max(1, opts.count | 0), walking = opts.walk && gltf.userData.speed[clips.indexOf(clip)] > 0;
    const R = walking ? opts.length * (0.7 + 0.3 * n) : 0;
    const group = new THREE.Group(), mixers = [], movers = [];
    let tri = 0;
    for (let i = 0; i < n; i++) {
      const s = cloneSkinned(gltf.scene);
      s.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.frustumCulled = false; tri += triOf(o.geometry); } });
      s.scale.setScalar(k);
      const holder = new THREE.Group(); holder.add(s); group.add(holder);
      const mixer = new THREE.AnimationMixer(s), act = mixer.clipAction(clip);
      act.play(); act.time = g() * clip.duration; mixer.timeScale = opts.speed * g(0.92, 1.08);
      mixers.push(mixer);
      if (walking) {
        // on a circle, head along it, the circle's speed what the feet set (scaled with the body)
        const v = gltf.userData.speed[clips.indexOf(clip)] * k * mixer.timeScale, r = R * g(0.85, 1.15);
        movers.push({ holder, r, w: v / r, a: i / n * Math.PI * 2 + g(-0.3, 0.3) });
      } else {
        const a = i / n * Math.PI * 2, d = n > 1 ? opts.length * 0.9 : 0;
        holder.position.set(Math.cos(a) * d, 0, Math.sin(a) * d); holder.rotation.y = g(0, Math.PI * 2);
      }
    }
    const place = () => { for (const m of movers) { m.holder.position.set(Math.cos(m.a) * m.r, 0, Math.sin(m.a) * m.r); m.holder.rotation.y = -m.a; } };
    place();
    const update = (dt) => {
      for (const mx of mixers) mx.update(dt);
      for (const m of movers) m.a += m.w * dt;
      place();
    };
    // one walker: framed on its body, the camera following it round; a herd: the whole walk circle
    const follow = walking && n === 1, h = (info.height || 0.3) * k;
    const half = follow ? opts.length * 0.75 : walking ? R * 1.15 + opts.length * 0.55 : opts.length * (n > 1 ? 1.4 : 0.6);
    const at = new THREE.Vector3();
    return {
      group, tri, update, count: n,
      follow: follow ? () => at.set(movers[0].holder.position.x, h / 2, movers[0].holder.position.z) : null,
      bounds: [-half, 0, -half, half, h, half],
      note: `${n} 只 · ${clip.name.replace(/^Atlas \| /, '')}${walking ? ` · ${(gltf.userData.speed[clips.indexOf(clip)] * k * opts.speed * 100).toFixed(1)} cm/s` : ''}`,
    };
  },
};

// The scan's skin has small folds and pinholes the bake cannot all close; through them a triangle's
// back shows. three.js would turn its normal inward (a dark fleck); the baked normals all point out
// (smoothed), so the rock material keeps them on both faces, and lifts the back faces (in the stone's
// own shadow) to a stone tone.
const skinned = new WeakMap();
function scanSkin(m) {
  if (skinned.has(m)) return skinned.get(m);
  const k = m.clone();
  k.side = THREE.DoubleSide;
  k.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>',
      THREE.ShaderChunk.normal_fragment_begin.replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;'))
      // through a pinhole the far wall's inside shows, in the stone's own shadow: lift it to a stone tone
      // the regolith's red dust settled on the upward faces (world up, after the normal map), thin and patchy
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { vec3 nW = inverseTransformDirection(normal, viewMatrix);
    float up = smoothstep(0.35, 0.95, nW.y) * (gl_FrontFacing ? 1.0 : 0.0);
    float lum = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.095, 0.05) * (0.7 + 2.0 * lum), up * 0.32); }
  if (!gl_FrontFacing) totalEmissiveRadiance += diffuseColor.rgb * 0.5;`);
  };
  k.customProgramCacheKey = () => 'vesper-scan-skin';
  skinned.set(m, k); return k;
}

export const EXTRAS = { shellback, rocks };
