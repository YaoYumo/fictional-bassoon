// The five plants of 潮痕, built live by their generators (in a worker) and
// lit like a specimen on its own ground: the red rock of the tide-pool rims,
// the basalt of the sluices, the gravel under the snow, the salt crust.
import * as THREE from 'three';
import { FLORA } from '../flora/index.js';
import { toGLB } from '../flora/glb.js';
import { buildAssetPlant, loadParts } from './asset-plant.js';
import { EXTRAS } from './ground-assets.js';

const SOURCE = 'design/vesper/source/';
// what each grows on, sRGB
const GROUND = { copperCoil: '#5a2c1c', windHarp: '#4a3a2c', tidalVane: '#202326', frostWeave: '#4b4448', saltWindow: '#6e6254' };

export class FloraView {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#151b1f');
    this.scene.fog = new THREE.Fog('#151b1f', 10, 40);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.001, 200);
    this.root = new THREE.Group(); this.scene.add(this.root);

    const hemi = new THREE.HemisphereLight('#a9cbd6', '#3a2618', 0.9);
    const key = this.key = new THREE.DirectionalLight('#fff2e0', 3.2);
    key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
    const rim = new THREE.DirectionalLight('#9fd8ff', 1.4);
    this.rim = rim;
    this.scene.add(hemi, key, key.target, rim);

    this.groundMat = new THREE.MeshStandardMaterial({ color: '#444', roughness: 0.95 });
    this.ground = new THREE.Mesh(new THREE.CircleGeometry(1, 96), this.groundMat);
    this.ground.rotation.x = -Math.PI / 2; this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    this.job = 0; this.wjob = 0; this.pending = new Map();
    try {
      this.worker = new Worker(new URL('./flora-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }) => { const r = this.pending.get(data.job); if (r) { this.pending.delete(data.job); r(data); } };
      // a browser without module workers: build on the main thread instead
      this.worker.onerror = (e) => { console.warn('flora worker failed, building on the main thread', e.message); this.worker = null; for (const [job, r] of this.pending) { this.pending.delete(job); r({ job, retry: true }); } };
    } catch (e) { this.worker = null; }
    this.mats = new Map();
    this.textures = ['cuticle', 'bark', 'membrane'].map((n) => {
      const t = new THREE.TextureLoader().load(SOURCE + n + '.png');
      t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
      return t;
    });
    this.plant = null;
  }

  async build(id, opts) {
    const job = ++this.wjob;
    if (this.worker) {
      const data = await new Promise((resolve) => { this.pending.set(job, resolve); this.worker.postMessage({ job, id, opts }); });
      if (!data.retry) return data;
    }
    const t = performance.now(), p = FLORA[id].make(opts);
    return { job, id, meshes: p.M, bounds: p.bounds, tri: p.tri, N: p.N, target: p.target, config: p.config, inst: p.inst, glints: p.glints, ms: performance.now() - t };
  }

  material(species, m) {
    const tex = m.tex ?? Math.min(1, m.mat), key = `${species.id}:${m.mat}:${tex}`;
    if (this.mats.has(key)) return this.mats.get(key);
    const [, metalness, roughness] = species.mats[m.mat];
    let mat;
    if (m.mat === 3) mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, metalness: 0, roughness: 0.05, transmission: 0.85, ior: 1.333, thickness: 0.002, envMapIntensity: 1 });
    else if (m.mat === 0) mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, map: this.textures[tex], metalness, roughness, side: THREE.DoubleSide, clearcoat: 0.25, clearcoatRoughness: 0.4, sheen: 0.25, sheenRoughness: 0.6 });
    else mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: this.textures[tex], metalness, roughness });
    this.mats.set(key, mat);
    return mat;
  }

  clear() {
    for (const c of [...this.root.children]) {
      c.traverse((o) => { if (o.geometry && !o.userData.keep) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); });
      this.root.remove(c);
    }
  }

  // a creature or ground asset (ground-assets.js): a group it builds, perhaps animated
  async showExtra(sp, opts) {
    const job = ++this.job, t = performance.now();
    const data = await sp.build({ ...sp.defaults, ...opts });
    if (job !== this.job) return null;
    this.clear();
    this.root.add(data.group); this.update = data.update || null; this.follow = data.follow || null; this.followLast = null;
    data.group.updateMatrixWorld(true);
    let b = data.bounds;
    if (!b) { const box = new THREE.Box3().setFromObject(data.group, true); b = [box.min.x, Math.max(0, box.min.y), box.min.z, box.max.x, box.max.y, box.max.z]; }
    this.plant = { ...data, M: [], bounds: b, species: sp, extra: true, config: { ...sp.defaults, ...opts }, ms: performance.now() - t };
    this.frame(sp, b);
    return this.plant;
  }

  async show(id, opts) {
    if (EXTRAS[id]) return this.showExtra(EXTRAS[id], opts);
    this.update = null; this.follow = null;
    const job = ++this.job, species = FLORA[id];
    const a = await this.assemble(id, opts);
    if (job !== this.job) return null;       // a newer request has superseded this one
    this.clear();
    this.root.add(a.group);
    if (a.parts) {   // a fog-wet frond is glossier, as the generator's own material
      const wet = Math.min(1, Math.max(0, (a.data.config?.humidity ?? 60) / 100));
      for (const mat of Object.values(a.parts.mats)) if (mat.alphaTest) mat.roughness = 1.05 - 0.4 * wet;
    }
    this.plant = a.plant;
    this.frame(species, a.plant.bounds);
    return this.plant;
  }

  /**
   * One plant built into a group of its own, not shown: the hand-made version
   * where there is one (GLB trunk + hung leaves), else the generator with the
   * hand-made parts it places (铜卷叶's frond, 盐窗囊's pod), else the plain
   * generator. The viewer's planet scatters copies of these (surface-scatter.js).
   */
  async assemble(id, opts) {
    const species = FLORA[id], group = new THREE.Group();
    group.name = species.id;
    if (species.asset && !species.assetFailed) {
      try {
        const data = await buildAssetPlant(species, { ...species.defaults, ...opts });
        group.add(data.group);
        return { group, data, plant: { ...data, M: data.meshes, species, asset: true } };
      } catch (e) {
        if (!this.assetWarned) console.warn(`${species.id}: hand-made assets not available, using the generator`, e.message);
        this.assetWarned = true; species.assetFailed = true;
      }
    }
    let parts = null;
    if (species.parts && !species.partsFailed && !opts?.procedural) {
      try { parts = await loadParts(species); }
      catch (e) { console.warn(`${species.id}: hand-made parts not available, using the generator`, e.message); species.partsFailed = true; }
    }
    const data = await this.build(id, { ...species.defaults, ...opts, ...(parts ? { parts: parts.info } : {}) });
    if (data.error) throw new Error(data.error);
    const lod = data.config?.lod ? 1 : 0;
    if (parts && data.inst?.length) {
      const byPart = new Map();
      for (const it of data.inst) { if (!byPart.has(it.part)) byPart.set(it.part, []); byPart.get(it.part).push(it); }
      for (const [name, list] of byPart) {
        const src = parts.lods[name][lod];
        let geo = src.geometry;
        if (list.some((it) => it.o !== undefined || it.open !== undefined)) {
          // per-instance values (霜绒毯's dry leaves' age, 潮扇's tide): instanced attributes on a shallow
          // copy of the geometry
          geo = src.geometry.clone();
          if (list.some((it) => it.o !== undefined)) geo.setAttribute('aOld', new THREE.InstancedBufferAttribute(Float32Array.from(list, (it) => it.o ?? 0), 1));
          if (list.some((it) => it.open !== undefined)) geo.setAttribute('aOpen', new THREE.InstancedBufferAttribute(Float32Array.from(list, (it) => it.open ?? 1), 1));
        }
        const inst = new THREE.InstancedMesh(geo, parts.instMats[name] || parts.mats[name], list.length);
        if (geo !== src.geometry) inst.userData.ownGeometry = true;
        if (parts.depthMats?.[name]) inst.customDepthMaterial = parts.depthMats[name];
        const M = new THREE.Matrix4(), c = new THREE.Color();
        list.forEach((it, i) => { inst.setMatrixAt(i, M.fromArray(it.m)); inst.setColorAt(i, c.setScalar(it.c ?? 1)); });
        inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.computeBoundingSphere(); inst.castShadow = inst.receiveShadow = true; inst.name = name; inst.userData.keep = !inst.userData.ownGeometry;
        group.add(inst);
        data.tri += list.length * (src.geometry.index ? src.geometry.index.count : src.geometry.attributes.position.count) / 3;
      }
    }
    if (data.glints?.length) group.add(this.glintPoints(data.glints));
    for (const m of data.meshes) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.p, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(m.n, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
      g.setAttribute('color', new THREE.BufferAttribute(m.rgb, 3));
      g.setIndex(new THREE.BufferAttribute(m.idx, 1));
      const mesh = new THREE.Mesh(g, m.part && parts?.mats[m.part] ? parts.mats[m.part] : this.material(species, m));
      mesh.castShadow = m.mat !== 3; mesh.receiveShadow = true; mesh.name = m.name;
      group.add(mesh);
    }
    return { group, data, parts, plant: { ...data, M: data.meshes, species, parts: !!parts } };
  }

  // 霜绒毯's dew: drops a fraction of a millimetre across on the rim hairs. Too small to model; each is
  // a point that catches the sun: a tiny sphere always has a highlight, but the wind trembles the
  // hairs, so its glint toward the eye flares and fades (a random normal wobbling per drop).
  glintPoints(arr) {
    const n = arr.length / 4, pos = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos.set(arr.subarray(i * 4, i * 4 + 3), i * 3); seed[i] = arr[i * 4 + 3]; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.glintMat ||= new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color('#fff2e0') }, uPx: { value: 600 }, uR: { value: 0.0004 } },
      vertexShader: `
        uniform float uTime, uPx, uR; uniform vec3 uSun;
        attribute float aSeed; varying float vGlint;
        vec3 hash3(float s) { return fract(sin(vec3(s * 91.7, s * 47.3 + 3.1, s * 13.9 + 7.7)) * 43758.5453); }
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0), mv = viewMatrix * wp;
          vec3 h = hash3(aSeed * 17.0 + 1.0);
          // the drop's facet toward the light: random, trembling in the wind
          float w = uTime * (1.5 + 2.5 * h.x) + 6.2832 * h.y;
          vec3 nd = normalize(h * 2.0 - 1.0 + vec3(0.35 * sin(w), 0.6, 0.35 * cos(w * 1.3)));
          vec3 V = normalize(cameraPosition - wp.xyz), R = reflect(-uSun, nd);
          vGlint = 0.06 + 5.0 * pow(max(dot(R, V), 0.0), 60.0) * step(0.0, uSun.y);
          gl_Position = projectionMatrix * mv;
          // its disc, never under a pixel and a flare a little larger when it glints
          gl_PointSize = clamp(uR * uPx / -mv.z, 1.2, 6.0) * (1.0 + 1.5 * min(vGlint, 1.0));
        }`,
      fragmentShader: `
        uniform vec3 uSunCol; varying float vGlint;
        void main() {
          vec2 c = gl_PointCoord * 2.0 - 1.0; float r = dot(c, c);
          if (r > 1.0) discard;
          float core = exp(-r * 6.0), star = max(0.0, 1.0 - 14.0 * abs(c.x * c.y)) * (1.0 - r);
          gl_FragColor = vec4(uSunCol * vGlint * (core + 0.5 * star * min(vGlint, 1.0)), 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, this.glintMat);
    pts.name = 'Dew glints'; pts.frustumCulled = false;
    return pts;
  }

  frame(species, b) {
    const sx = b[3] - b[0], sy = b[4] - b[1], sz = b[5] - b[2], size = Math.max(sx, sy, sz, 0.01);
    const centre = new THREE.Vector3((b[0] + b[3]) / 2, Math.max(0, (b[1] + b[4]) / 2), (b[2] + b[5]) / 2);
    this.size = size; this.centre = centre;
    this.ground.scale.setScalar(size * 6); this.ground.position.set(centre.x, species.ground ?? Math.min(0, b[1] * 0.15), centre.z);
    this.groundMat.color.set(GROUND[species.id] || species.groundColor || '#444');
    this.scene.fog.near = size * 2.6; this.scene.fog.far = size * 6.5;
    this.camera.near = size * 0.005; this.camera.far = size * 60; this.camera.updateProjectionMatrix();
    const k = this.key, s = size * 1.6;
    k.position.set(centre.x - size * 1.2, centre.y + size * 1.8, centre.z + size * 1.4); k.target.position.copy(centre);
    Object.assign(k.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: size * 0.05, far: size * 8 });
    k.shadow.camera.updateProjectionMatrix();
    this.rim.position.set(centre.x + size, centre.y + size * 0.6, centre.z - size * 1.5);
    return { centre, size };
  }

  glb() {
    if (!this.plant) return null;
    if (this.plant.asset || this.plant.parts || this.plant.extra) return null;   // the hand-made version: its GLBs are in design/vesper/flora/<id>/
    return toGLB(this.plant, this.plant.species);
  }

  render() {
    const now = performance.now() / 1000, dt = Math.min(0.1, now - (this.last ?? now)); this.last = now;
    if (this.update) this.update(dt);
    if (this.glintMat) {
      const u = this.glintMat.uniforms;
      u.uTime.value = performance.now() / 1000;
      u.uSun.value.subVectors(this.key.position, this.key.target.position).normalize();
      u.uPx.value = this.renderer.getDrawingBufferSize(this._px ||= new THREE.Vector2()).y / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    }
    this.renderer.render(this.scene, this.camera);
  }
}
