// The ground near the camera, at any resolution: a quadtree of tiles over the
// six faces of a cube sphere, each one built by a worker straight from the
// game's height field and colours (terrain-field.js). Far off, the baked maps
// are as fine as the screen; the tiles take over wherever they are not, and
// the globe is drawn only where no tile is (a stencil bit).
import * as THREE from 'three';
import { faceDir, tileIndex, unpackSnapshot, terrainField, prepareRivers, TILE_DETAIL, COARSE } from './terrain-field.js';
import { hazeTau } from './atmosphere.js';

const N = 64, MIN_LEVEL = 3, MAX_LEVEL = 16, KEEP = 1200, FAR = 4000;
const tmp = new THREE.Vector3(), sphere = new THREE.Sphere(), frustum = new THREE.Frustum(), m4 = new THREE.Matrix4();

export class TerrainTiles {
  constructor(view, material) {
    this.view = view; this.material = material;
    this.group = new THREE.Group(); this.group.name = 'terrain tiles';
    view.spin.add(this.group);
    this.tiles = new Map();      // key -> { mesh, lo, hi, used }
    this.nodes = new Map();      // key -> geometry of the node
    this.busy = new Set();       // keys being built
    this.queue = [];
    this.index = new THREE.BufferAttribute(tileIndex(N), 1);
    this.pixels = 3;             // the most a vertex spacing may cover on screen
    // full detail this far off (m; from high up at least three times the
    // height): beyond it the tiles coarsen quickly (the haze takes the detail
    // there anyway), down to those as coarse as the globe's maps
    this.range = 40e3;
    // the low haze (atmosphere.js hazeFor), if any: where it hides the ground
    // the tiles need not hold its detail
    this.fog = null;
    this.enabled = true; this.stats = { drawn: 0, built: 0, ms: 0 };
  }

  async load(url = 'design/vesper/viewer/') {
    const [json, bin] = await Promise.all([fetch(url + 'terrain.json').then((r) => { if (!r.ok) throw new Error(`terrain.json: HTTP ${r.status}`); return r.text(); }),
      fetch(url + 'terrain.bin').then((r) => { if (!r.ok) throw new Error(`terrain.bin: HTTP ${r.status}`); return r.arrayBuffer(); })]);
    const rivers = await fetch(url + 'rivers.json').then((r) => r.ok ? r.json() : null).catch(() => null);
    this.field = terrainField(unpackSnapshot(json, new Uint8Array(bin)));
    if (rivers) this.field.rivers = prepareRivers(rivers, this.field);
    this.source = { json, bin, rivers };      // for other workers on the same ground (surface-scatter.js)
    const count = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
    this.workers = [];
    await Promise.all(Array.from({ length: count }, () => new Promise((resolve, reject) => {
      const w = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' });
      w.idle = false;
      w.onerror = (e) => reject(e.error || new Error(e.message || 'terrain worker failed'));
      w.onmessage = ({ data }) => {
        if (data.type === 'ready') { w.idle = true; this.workers.push(w); resolve(); return; }
        w.idle = true; this.busy.delete(data.key); this.add(data); this.pump();
      };
      w.postMessage({ type: 'init', json, bin: bin.slice(0), rivers });
    })));
  }

  // the ground's height (metres) under a direction in the planet's frame, `spacing` metres fine
  heightAt(dir, spacing = 2) {
    if (!this.field) return 0;
    return this.field.height(dir, Math.min(this.field.fullMaxFreq, TILE_DETAIL * this.field.R / Math.max(spacing, 0.5)));
  }
  // the ground as the tiles draw it (m): the fine relief true, the coarse
  // exaggerated (planet-view.js TILE_VS), the sea flat at 0
  drawnHeight(dir, spacing = 2, exag = 1) {
    if (!this.field) return 0;
    const h = this.heightAt(dir, spacing);
    return h < 0 ? 0 : h + Math.max(this.field.height(dir, COARSE), 0) * (exag - 1);
  }

  node(face, level, ix, iy) {
    const key = `${face}/${level}/${ix}/${iy}`;
    let n = this.nodes.get(key);
    if (!n) {
      const size = 2 / (1 << level), a0 = -1 + ix * size, b0 = -1 + iy * size;
      const c = faceDir(face, a0 + size / 2, b0 + size / 2, new THREE.Vector3()), corner = new THREE.Vector3();
      let cos = 1;
      for (const [a, b] of [[a0, b0], [a0 + size, b0], [a0, b0 + size], [a0 + size, b0 + size]]) cos = Math.min(cos, faceDir(face, a, b, corner).dot(c));
      n = { key, face, level, ix, iy, centre: c, angle: Math.acos(Math.min(1, cos)) };
      this.nodes.set(key, n);
      if (this.nodes.size > 20000) this.nodes.clear();
    }
    return n;
  }

  add(t) {
    if (this.tiles.has(t.key)) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(t.rel, 3));
    g.setAttribute('tdir', new THREE.BufferAttribute(t.dir, 3));
    g.setAttribute('th', new THREE.BufferAttribute(t.h, 1));
    g.setAttribute('thp', new THREE.BufferAttribute(t.hp, 1));
    g.setAttribute('tgrad', new THREE.BufferAttribute(t.grad, 3));
    g.setAttribute('thc', new THREE.BufferAttribute(t.hc, 1));
    g.setAttribute('tgradc', new THREE.BufferAttribute(t.gradc, 3));
    g.setAttribute('trgb', new THREE.BufferAttribute(t.rgb, 4, true));
    g.setAttribute('tbed', new THREE.BufferAttribute(t.bed, 4, true));
    g.setAttribute('tskirt', new THREE.BufferAttribute(t.skirt, 1));
    g.setAttribute('triv', new THREE.BufferAttribute(t.riv, 4));
    g.setAttribute('tflow', new THREE.BufferAttribute(t.flow, 3));
    if (t.fresh) g.setAttribute('tfresh', new THREE.BufferAttribute(t.fresh, 1));
    g.setIndex(t.index ? new THREE.BufferAttribute(t.index, 1) : this.index);
    const mesh = new THREE.Mesh(g, this.material);
    mesh.position.fromArray(t.centre); mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = -1;
    this.group.add(mesh);
    this.tiles.set(t.key, { mesh, lo: t.lo, hi: t.hi, used: performance.now() });
    this.stats.built++; this.stats.ms += t.ms;
  }

  pump() {
    for (const w of this.workers || []) {
      if (!w.idle) continue;
      const job = this.queue.shift(); if (!job) return;
      w.idle = false; this.busy.add(job.key);
      w.postMessage({ type: 'tile', tile: { key: job.key, face: job.face, level: job.level, ix: job.ix, iy: job.iy, N } });
    }
  }

  /** Choose this frame's tiles. `camera` is the view's camera; exag the terrain exaggeration. */
  update(camera, exag, viewHeight) {
    for (const t of this.tiles.values()) t.mesh.visible = false;
    this.stats.drawn = 0;
    if (!this.enabled || !this.field) return;
    const view = this.view, R = this.field.R;
    m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(view.spin.matrixWorld);
    frustum.setFromProjectionMatrix(m4);
    const cam = view.uniforms.camPos.value, dc = cam.length(), camDir = tmp.copy(cam).normalize().clone();
    const top = 1 + 12000 * exag / R, horizon = Math.acos(Math.min(1, 1 / dc)) + Math.acos(1 / top);
    const focal = viewHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)), now = performance.now();
    const want = [], far = Math.max(FAR / R, 2 * (dc - 1)), fullTo = Math.max(this.range / R, 3 * (dc - 1));
    const spacing = (level) => Math.PI / 2 / (1 << level) / N;
    // for the morph in the tiles' vertex shader (planet-view.js): the same rule per vertex
    const camAlt = (dc - 1) * R, fog = this.fog, gCam = ((view.ground ?? 1) - 1) * R;
    if (this.material?.uniforms?.lodK) {
      this.material.uniforms.lodK.value.set(focal, this.pixels, far, fullTo === Infinity ? 1e9 : fullTo);
      this.material.uniforms.lodF?.value.set(fog ? fog.b : 0, fog ? fog.s : 0, fog ? fog.r : 1, camAlt);
      this.material.uniforms.lodG?.value.set(fog ? fog.H : 300, gCam);
    }
    const child = (n, k) => this.node(n.face, n.level + 1, 2 * n.ix + (k & 1), 2 * n.iy + (k >> 1));
    // whether a node can be seen (over the horizon, in the frustum) and how far off it is
    const look = (n, range) => {
      const theta = Math.acos(THREE.MathUtils.clamp(n.centre.dot(camDir), -1, 1));
      if (theta - n.angle > horizon) return -1;
      const lo = range ? range.lo : -4000, hi = range ? range.hi : 10000;
      const rLo = 1 + Math.max(lo, 0) * exag / R, rHi = 1 + Math.max(hi, 0) * exag / R;
      sphere.center.copy(n.centre).multiplyScalar((rLo + rHi) / 2);
      sphere.radius = 2 * Math.sin(n.angle / 2) * rHi + (rHi - rLo) / 2 + 1e-6;
      if (!frustum.intersectsSphere(sphere)) return -1;
      return Math.max(sphere.center.distanceTo(cam) - sphere.radius, dc - rHi, 2e-6);
    };
    const visit = (n, range) => {
      const have = this.tiles.get(n.key);
      // every tile the walk reaches is in use, drawn or not: a parent is the
      // way down to its children, and dropping it would drop them too; nor
      // may a child its own bounds put out of sight go, or the parent, whose
      // looser bounds keep it in, would only build it again
      if (have) have.used = now;
      const dist = look(n, have || range);
      if (dist < 0) return;
      // a few pixels a vertex close by, more further off, where the haze takes
      // the detail anyway: by the horizon from the ground the tiles would
      // otherwise number thousands (from up high nothing is that much
      // further off than the ground below, and all keeps the full detail)
      let px = this.pixels * Math.max(1, Math.sqrt(dist / far));
      if (dist > fullTo) px *= Math.pow(dist / fullTo, 1.5);
      // a little finer within the first kilometre or so, where the eye is
      const dm = dist * R, ss = THREE.MathUtils.smoothstep(dm, 400, 1500);
      px *= 0.8 + 0.2 * ss;
      // and the coarser the deeper in the haze: the contrast left there, e^-tau,
      // asks for 1 / sqrt of it the pixels a vertex (nothing past some 6)
      if (fog) px *= Math.exp(0.5 * Math.min(8, hazeTau(fog, dm, camAlt, Math.max((have || range)?.hi ?? 0, 0) * exag, gCam)));
      const need = (l) => spacing(l) / dist * focal > px;
      const prio = n.level + Math.min(0.999, dist / (spacing(n.level) * N) / 40);
      if (n.level < MIN_LEVEL) { if (need(MIN_LEVEL)) for (let k = 0; k < 4; k++) visit(child(n, k)); return; }
      // as coarse as the maps: leave it to the globe
      if (n.level === MIN_LEVEL && !need(n.level)) return;
      if (!have) { want.push({ ...n, prio }); return; }
      if (n.level < MAX_LEVEL && need(n.level)) {
        // go down only once every child that can be seen is ready: no two levels overlap
        const kids = [0, 1, 2, 3].map((k) => child(n, k)), missing = kids.filter((c) => !this.tiles.has(c.key) && look(c, have) >= 0);
        if (!missing.length) { for (const c of kids) visit(c, have); return; }
        // the children built so far wait for their siblings: keep them
        for (const c of kids) { const t = this.tiles.get(c.key); if (t) t.used = now; }
        for (const c of missing) want.push({ ...c, prio: prio + 1 });
      }
      this.show(have, now);
    };
    for (let f = 0; f < 6; f++) visit(this.node(f, 0, 0, 0));
    // build the coarse first, the nearest first within a level
    want.sort((a, b) => a.prio - b.prio);
    this.queue = want.filter((w, i) => !this.busy.has(w.key) && (i === 0 || w.key !== want[i - 1].key)).slice(0, 64);
    this.pump();
    this.evict(now);
  }

  show(t, now) { t.mesh.visible = true; t.used = now; this.stats.drawn++; }

  /** Drop the longest unused tiles over KEEP; never one in use this frame. */
  evict(now) {
    if (this.tiles.size <= KEEP) return;
    const old = [...this.tiles.entries()].filter(([, t]) => t.used < now).sort((a, b) => a[1].used - b[1].used);
    for (const [key, t] of old.slice(0, this.tiles.size - KEEP)) {
      t.mesh.geometry.dispose(); this.group.remove(t.mesh); this.tiles.delete(key);
    }
  }
}
