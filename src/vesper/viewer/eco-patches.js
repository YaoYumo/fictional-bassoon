// The dense ecologies of 潮痕: a few small patches of ground (100–160 m
// across) where a species grows thick — a 风梳木 fog grove, a 潮扇 reef flat,
// a shellback beach, a 霜绒毯 meadow at the snow line, 盐窗囊 along the salt
// crust's cracks. Unlike the scatter about the camera (surface-scatter.js),
// which grows as the camera comes, these are placed once and for all
// (tools/vesper/bake-eco-patches.js: every copy on the drawn ground, where
// the kind's own ground rules let it stand, design/vesper/viewer/
// eco-patches.json), so they stand where they are, seen from kilometres off.
//
//   - Each patch has a frame of its own (its centre, east, up, south, in
//     metres), so single precision holds a millimetre.
//   - Each copy drawn by its distance: the full model close by, the light
//     LOD further (the stones' lighter third past ~2.5 times that), then an
//     impostor (the model rendered once from the side into a texture, on four
//     crossed quads: 8 triangles), and not at all once smaller than a pixel.
//     Past the triangle budget the copies that look smallest for what they
//     cost become impostors first.
//   - The shellbacks nearest the camera breathe (their skinned model); the
//     rest are impostors.
//   - The impostors fade into the ground haze as the ground does (atmosphere.js).
//   - The scatter leaves the patches' ground to them (no copies on copies).
import * as THREE from 'three';
import { KINDS } from './surface-scatter.js';
import { EXTRAS } from './ground-assets.js';
import { sunTransmittance } from './atmosphere.js';

const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const M4 = new THREE.Matrix4(), M4b = new THREE.Matrix4(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), V = new THREE.Vector3(), S3 = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), C = new THREE.Color();
const triOf = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
const IMP = 'imp';

export class EcoPatches {
  constructor(view, scatter, renderer) {
    this.view = view; this.scatter = scatter; this.renderer = renderer; this.R = view.meta.radius;
    this.enabled = true; this.far = 4000; this.visibility = 1e5; this.budget = 1.2e6;
    this.patches = []; this.imps = new Map(); this.creatureCap = 12;
    this.hazeCol = new THREE.Color(); this.stats = {};
  }

  async load(url = 'design/vesper/viewer/eco-patches.json') {
    const r = await fetch(url); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    const json = await r.json(), R = this.R;
    for (const P of json.patches) {
      const la = THREE.MathUtils.degToRad(P.lat), lo = THREE.MathUtils.degToRad(P.lon), c = Math.cos(la);
      const A = new THREE.Vector3(c * Math.sin(lo), Math.sin(la), c * Math.cos(lo));
      const E = new THREE.Vector3(A.z, 0, -A.x).normalize(), N = new THREE.Vector3().crossVectors(A, E), S = N.clone().negate();
      const root = new THREE.Group(); root.name = `eco ${P.id}`; root.matrixAutoUpdate = false; root.visible = false;
      root.matrix.makeBasis(E, A, S).scale(S3.setScalar(1 / R)).setPosition(A);
      this.view.spin.add(root);
      const p = { ...P, A, E, S, root, kinds: [], meshes: new Map(), creatures: new Map(), built: null, dirty: true };
      for (const [id, flat] of Object.entries(P.inst)) {
        const kd = KINDS.find((k) => k.id === id); if (!kd) continue;
        const n = flat.length / 8, pos = new Float32Array(3 * n), mat = new Float32Array(16 * n), up = new Float32Array(16 * n), v = new Uint8Array(n), tint = new Float32Array(n);
        for (let q = 0; q < n; q++) {
          const [vr, x, z, y, gE, gN, sc, yaw] = flat.slice(8 * q, 8 * q + 8);
          // the point on the drawn ground, in the patch's frame (as surface-scatter.js placement)
          const d = V.copy(A).addScaledVector(E, x / R).addScaledVector(S, z / R).normalize();
          const px = (d.x - A.x) * R + d.x * y, py = (d.y - A.y) * R + d.y * y, pz = (d.z - A.z) * R + d.z * y;
          const lx = px * E.x + py * E.y + pz * E.z, ly = px * A.x + py * A.y + pz * A.z, lz = px * S.x + py * S.y + pz * S.z;
          pos.set([lx, ly, lz], 3 * q); v[q] = vr;
          const nrm = S3.set(-gE, 1, gN).normalize();
          Q.setFromUnitVectors(UP, nrm); Q.slerp(Q2.identity(), kd.upright ?? 1); Q2.setFromAxisAngle(UP, yaw); Q.multiply(Q2);
          M4.compose(V.set(lx, ly - 0.03 * sc, lz), Q, S3.setScalar(sc)).toArray(mat, 16 * q);
          // the impostors stand straight up (the quads lean ill)
          M4.compose(V.set(lx, ly - 0.03 * sc, lz), Q.setFromAxisAngle(UP, yaw), S3.setScalar(sc)).toArray(up, 16 * q);
          tint[q] = (kd.light ?? 1) * (0.88 + 0.2 * (((q * 2654435761) >>> 0) % 1000) / 1000);
        }
        p.kinds.push({ kd, s: KINDS.indexOf(kd), n, pos, mat, up, v, tint });
      }
      this.patches.push(p);
    }
    // the scatter leaves these grounds alone
    this.scatter.exclusions = this.patches.map((p) => ({ dir: p.A, r: p.radius + 3 }));
    this.scatter.region = null;   // (its region again, with them)
    return this.patches;
  }

  // the camera in a patch's frame (m)
  local(p, camPos, out) {
    const R = this.R, x = (camPos.x - p.A.x) * R, y = (camPos.y - p.A.y) * R, z = (camPos.z - p.A.z) * R;
    return out.set(x * p.E.x + y * p.E.y + z * p.E.z, x * p.A.x + y * p.A.y + z * p.A.z, x * p.S.x + y * p.S.y + z * p.S.z);
  }

  update(dt, camPos, exag) {
    const on = this.enabled && this.patches.length && Math.abs(exag - 1) < 1e-3;
    const reach = Math.min(this.far, Math.max(300, 1.6 * this.visibility));
    const cam = new THREE.Vector3(), live = [];
    for (const p of this.patches) {
      this.local(p, camPos, cam);
      const d = Math.max(0, cam.length() - p.radius), show = !!on && d < reach;
      p.root.visible = show; p.dist = d;
      if (!show) { if (p.built) this.clear(p); continue; }
      live.push(p);
      // again once the camera has moved by a tenth of its distance (5 m at least), or the templates came
      if (!p.built || p.dirty || cam.distanceTo(p.built.cam) > Math.max(5, 0.1 * (d + 20)) || Math.abs(p.built.reach / reach - 1) > 0.1) this.rebuild(p, cam.clone(), reach, live);
      for (const cr of p.creatures.values()) cr.update?.(dt);
    }
    if (live.length) this.light(live[0]);
    this.stats.live = live.map((p) => p.id);
  }

  clear(p) {
    for (const im of p.meshes.values()) { im.count = 0; im.visible = false; }
    for (const cr of p.creatures.values()) p.root.remove(cr.group);
    p.creatures.clear(); p.built = null;
  }

  // which copies are drawn how, then the instanced meshes
  rebuild(p, cam, reach, live) {
    p.dirty = false; p.built = { cam, reach };
    const byKey = new Map(), wantCreatures = [];
    let want = 0;
    const budget = this.budget / Math.max(1, live.length);
    for (const K of p.kinds) {
      const { kd, n, pos, v } = K, size = kd.size ?? 2, near = kd.near ?? 30;
      // not drawn once smaller than about a pixel (~1 mrad); the impostors past the light LOD's reach
      const hide = Math.min(reach, size * 1100), impAt = kd.skinned ? 0 : Math.max((kd.extra ? 2.5 : 1.2) * near, 90 * size);
      for (let q = 0; q < n; q++) {
        const dx = pos[3 * q] - cam.x, dy = pos[3 * q + 1] - cam.y, dz = pos[3 * q + 2] - cam.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > hide) continue;
        if (kd.skinned && d < 70) { wantCreatures.push({ K, q, d }); continue; }
        let tier = d > impAt ? IMP : d > near ? (kd.extra && d > 2.5 * near ? 2 : 1) : 0;
        if (kd.extra && tier === IMP) tier = 2;   // (the stones' third LOD is light enough)
        const key = `${kd.id}:${v[q]}:${tier}`;
        if (!byKey.has(key)) byKey.set(key, { K, v: v[q], tier, list: [] });
        byKey.get(key).list.push({ q, d });
        want++;
      }
    }
    // the nearest shellbacks breathe; the rest, impostors
    wantCreatures.sort((a, b) => a.d - b.d);
    for (const c of wantCreatures.slice(this.creatureCap)) {
      const key = `${c.K.kd.id}:0:${IMP}`;
      if (!byKey.has(key)) byKey.set(key, { K: c.K, v: 0, tier: IMP, list: [] });
      byKey.get(key).list.push({ q: c.q, d: c.d });
    }
    // the templates: those not ready yet come later (the impostor meanwhile, if it is)
    const all = [];
    for (const [key, e] of [...byKey]) {
      e.tpl = this.ready(e.K.kd, e.v, e.tier, p);
      if (!e.tpl) {
        const alt = this.ready(e.K.kd, e.v, IMP, p);
        if (alt && e.tier !== IMP) {
          const k2 = `${e.K.kd.id}:${e.v}:${IMP}`;
          if (!byKey.has(k2)) byKey.set(k2, { K: e.K, v: e.v, tier: IMP, list: [], tpl: alt });
          byKey.get(k2).list.push(...e.list);
        }
        byKey.delete(key); continue;
      }
    }
    for (const e of byKey.values()) {
      e.tpl ||= this.ready(e.K.kd, e.v, e.tier, p); if (!e.tpl) continue;
      e.per = e.tpl.reduce((t, part) => t + part.subs.length * triOf(part.geometry), 0);
      for (const it of e.list) all.push([it, e]);
    }
    // the budget: the copies that look smallest for what they cost become impostors
    let sum = all.reduce((t, [, e]) => t + e.per, 0), demoted = 0;
    if (sum > budget) {
      const far = ([it, e]) => it.d / (e.K.kd.size ?? 2) * Math.sqrt(e.per / 5000 + 0.1);
      all.sort((x, y) => far(y) - far(x));
      for (const [it, e] of all) {
        if (sum <= budget) break;
        if (e.tier === IMP) continue;
        const imp = this.ready(e.K.kd, e.v, IMP, p); if (!imp) continue;
        const k2 = `${e.K.kd.id}:${e.v}:${IMP}`;
        if (!byKey.has(k2)) byKey.set(k2, { K: e.K, v: e.v, tier: IMP, list: [], tpl: imp, per: 8 });
        byKey.get(k2).list.push(it); it.gone = true; sum -= e.per - 8; demoted++;
      }
      for (const e of byKey.values()) e.list = e.list.filter((it) => !it.gone || e.tier === IMP);
    }
    // the instanced meshes
    const seen = new Set(); let instances = 0, tris = 0;
    for (const [key, e] of byKey) {
      if (!e.tpl || !e.list.length) continue;
      const { K } = e, src = e.tier === IMP ? K.up : K.mat;
      e.tpl.forEach((part, pi) => {
        const mk = `${key}:${pi}`; seen.add(mk);
        const count = e.list.length * part.subs.length;
        let im = p.meshes.get(mk);
        if (!im || im.instanceMatrix.count < count) {
          if (im) { p.root.remove(im); im.dispose(); if (im.userData.ownGeometry) im.geometry.dispose(); }
          const cap = Math.max(16, Math.ceil(count * 1.3));
          let geo = part.geometry;
          if (part.attrs) { geo = part.geometry.clone(); for (const [name, arr] of Object.entries(part.attrs)) geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(cap * arr.itemSize), arr.itemSize)); }
          im = new THREE.InstancedMesh(geo, part.material, cap);
          im.userData.ownGeometry = geo !== part.geometry; im.frustumCulled = false; im.name = `eco ${p.id} ${K.kd.id} ${part.name}`;
          if (part.depthMaterial) im.customDepthMaterial = part.depthMaterial;
          im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
          p.meshes.set(mk, im); p.root.add(im);
        }
        let o = 0;
        for (const it of e.list) {
          const base = M4.fromArray(src, 16 * it.q), t = K.tint[it.q];
          part.subs.forEach((sub, si) => {
            im.setMatrixAt(o, M4b.multiplyMatrices(base, sub.m));
            im.setColorAt(o, C.setRGB(sub.c[0] * t, sub.c[1] * t, sub.c[2] * t));
            if (part.attrs) for (const [name, arr] of Object.entries(part.attrs)) { const a = im.geometry.attributes[name]; for (let k = 0; k < arr.itemSize; k++) a.array[o * arr.itemSize + k] = arr.array[si * arr.itemSize + k]; a.needsUpdate = true; }
            o++;
          });
        }
        im.count = count; im.visible = count > 0; instances += count; tris += count * triOf(im.geometry);
        im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
      });
    }
    for (const [mk, im] of p.meshes) if (!seen.has(mk)) { im.count = 0; im.visible = false; }
    // the breathing shellbacks
    const near = wantCreatures.slice(0, this.creatureCap), keep = new Set(near.map((c) => `${c.K.kd.id}:${c.q}`));
    for (const [k, cr] of [...p.creatures]) if (!keep.has(k)) { p.root.remove(cr.group); p.creatures.delete(k); }
    for (const c of near) {
      const k = `${c.K.kd.id}:${c.q}`; if (p.creatures.has(k)) continue;
      const cr = { group: new THREE.Group(), update: null }; p.creatures.set(k, cr);
      cr.group.matrixAutoUpdate = false; cr.group.matrix.fromArray(c.K.mat, 16 * c.q);
      const sp = EXTRAS.shellback;
      sp.build({ ...sp.defaults, seed: c.q * 31 + 7, count: 1, clip: 1, walk: false, length: 0.8 + 0.35 * ((c.q * 7919) % 100) / 100 }).then((data) => {
        if (p.creatures.get(k) !== cr) return;
        cr.group.add(data.group); cr.update = data.update; p.root.add(cr.group);
      }).catch((e) => console.warn('eco: shellback', e.message));
    }
    p.stats = { instances, tris: Math.round(tris), demoted, creatures: p.creatures.size };
    this.stats[p.id] = p.stats;
  }

  // a template if loaded (else start loading it, and build again when it comes)
  ready(kd, v, tier, p) {
    const key = `${kd.id}:${v}:${tier}`, got = this.imps.get(key);
    if (got?.parts) return got.parts;
    if (got?.failed) return null;
    if (!got) {
      const e = { parts: null, waiting: new Set() }; this.imps.set(key, e);
      (tier === IMP ? this.impostor(kd, v) : this.scatter.template(kd, v, tier)).then((parts) => {
        if (!parts) { e.failed = true; return; }
        e.parts = parts; for (const q of e.waiting) q.dirty = true;
      }).catch((err) => { e.failed = true; console.warn(`eco: ${key}`, err.message); });
    }
    this.imps.get(key).waiting?.add(p);
    return null;
  }

  // The impostor: the model (its light LOD) rendered once from the side with
  // a flat white light (its colours as they are) into a 256² texture, on
  // four quads crossed at right angles, each facing out its own way (so lit
  // from its side), standing on the ground point.
  async impostor(kd, v) {
    let group;
    if (kd.skinned) { const sp = EXTRAS.shellback; group = (await sp.build({ ...sp.defaults, seed: 3, count: 1, clip: 1, walk: false, length: 0.95 })).group; }
    else {
      const parts = await this.scatter.template(kd, v, kd.extra ? 2 : 1); if (!parts) return null;
      group = new THREE.Group();
      for (const part of parts) {
        let geo = part.geometry;
        if (part.attrs) { geo = part.geometry.clone(); for (const [name, arr] of Object.entries(part.attrs)) geo.setAttribute(name, new THREE.InstancedBufferAttribute(arr.array, arr.itemSize)); }
        const im = new THREE.InstancedMesh(geo, part.material, part.subs.length);
        part.subs.forEach((sub, i) => { im.setMatrixAt(i, sub.m); im.setColorAt(i, C.setRGB(sub.c[0], sub.c[1], sub.c[2])); });
        im.frustumCulled = false; group.add(im);
      }
    }
    group.updateMatrixWorld(true);
    // the bounds (the copies' own boxes, placed)
    const box = new THREE.Box3(), b = new THREE.Box3();
    group.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.computeBoundingBox();
      if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, M4); box.union(b.copy(o.geometry.boundingBox).applyMatrix4(M4.premultiply(o.matrixWorld))); }
      else box.union(b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
    });
    if (box.isEmpty()) return null;
    const hw = Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z), 1e-3), y0 = Math.min(0, box.min.y), y1 = Math.max(box.max.y, y0 + 1e-3);
    const W = 256, H = Math.max(32, Math.min(512, Math.round(W * (y1 - y0) / (2 * hw) / 16) * 16));
    const rt = new THREE.WebGLRenderTarget(W, H, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    const scene = new THREE.Scene(); scene.add(group, new THREE.AmbientLight(0xffffff, Math.PI));
    const cam = new THREE.OrthographicCamera(-hw, hw, y1, y0, -hw * 4, hw * 4); cam.position.set(0, 0, hw * 2); cam.lookAt(0, 0, 0);
    const r = this.renderer, prev = r.getRenderTarget(), cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha(), sm = r.shadowMap.enabled;
    // (metal-rough materials with no environment map go dark under an even light: their colour
    // is taken as if not metal, for the capture only)
    const metal = new Map();
    group.traverse((o) => { if (o.isMesh) for (const m of [o.material].flat()) if (m.metalness > 0 && !metal.has(m)) { metal.set(m, m.metalness); m.metalness = 0; } });
    r.shadowMap.enabled = false; r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear(); r.render(scene, cam);
    r.setRenderTarget(prev); r.setClearColor(cc, ca); r.shadowMap.enabled = sm;
    for (const [m, k] of metal) m.metalness = k;
    // the quads
    const P = [], N = [], UV = [], I = [];
    const quad = (ax, az, nx, nz, flip) => {
      const o = P.length / 3, n = V.set(nx, 0.75, nz).normalize();
      for (const [u, y] of [[0, y0], [1, y0], [1, y1], [0, y1]]) { const s = (u * 2 - 1) * hw; P.push(ax * s, y, az * s); N.push(n.x, n.y, n.z); UV.push(flip ? 1 - u : u, (y - y0) / (y1 - y0)); }
      if (flip) I.push(o, o + 2, o + 1, o, o + 3, o + 2); else I.push(o, o + 1, o + 2, o, o + 2, o + 3);
    };
    quad(1, 0, 0, 1, false); quad(1, 0, 0, -1, true); quad(0, 1, -1, 0, false); quad(0, 1, 1, 0, true);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); geo.setIndex(I);
    // (a flat card takes the full sun on its face, where the crown it stands for shades most of
    // itself and lets light through its leaves: about 0.6 as bright, matched by eye at 100–400 m)
    // (leaves that let the sun through — 风梳木's blades, translucent() in asset-plant.js — glow warm
    // against it, which a card lit on its face does not: their impostor takes that warmth as its colour)
    let glow = false; group.traverse((o) => { if (o.isMesh && [o.material].flat().some((m) => m.userData?.trans)) glow = true; });
    const mat = new THREE.MeshLambertMaterial({ map: rt.texture, alphaTest: 0.45, side: THREE.FrontSide, color: glow ? new THREE.Color(0.95, 0.74, 0.42) : new THREE.Color(0.6, 0.6, 0.6) });
    this.hazeMat(mat);
    group.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
    return [{ name: 'impostor', geometry: geo, material: mat, subs: [{ m: new THREE.Matrix4(), c: [1, 1, 1] }] }];
  }

  // the ground haze over an impostor (the planet's own: hazeB per metre; its
  // colour the sunlight and skylight in it where the patch is, see light())
  hazeMat(mat) {
    const U = this.view.uniforms, u = { hazeB: U.hazeB, hazeCol: { value: this.hazeCol }, metreK: { value: this.R } };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.fragmentShader = 'uniform float hazeB, metreK; uniform vec3 hazeCol;\n' + sh.fragmentShader.replace('#include <opaque_fragment>',
        '#include <opaque_fragment>\n  gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeCol, 1.0 - exp(-hazeB * length(vViewPosition) * metreK));');
    };
    mat.customProgramCacheKey = () => 'eco-haze';
  }

  // the haze's light where the nearest patch is (as atmosphere.js atmHaze: the
  // sunlight through the air, scattered about evenly, and the sky's)
  light(p) {
    const v = this.view, R = this.R, sd = v.uniforms.sunDir.value, A = p.A, mu = sd.dot(A);
    const T = sunTransmittance([A.x * (R + 10), A.y * (R + 10), A.z * (R + 10)], [sd.x, sd.y, sd.z], R);
    const lit = smooth(-0.05, 0.12, mu), sky = smooth(-0.15, 0.25, mu), k = 0.47 * lit;
    this.hazeCol.setRGB(T[0] * k + 0.14 * sky, T[1] * k + 0.17 * sky, T[2] * k + 0.22 * sky);
  }

  // where a patch is looked at from (eco-patches.json view): { lat, lon, alt, look }
  viewOf(id) { return this.patches.find((p) => p.id === id)?.view; }
}
