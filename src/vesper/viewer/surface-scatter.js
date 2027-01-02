// The plants, stones and creatures of 潮痕 on the planet itself, close by the
// camera: wherever the habitat maps (tools/vesper/bake-viewer.js: the habitat
// rules of src/vesper/habitat.js — the ground, the tide, the year's sun on the
// ground's face, the sea's currents and the humidity, src/vesper/climate.js)
// let a species live, and the ground there suits it (its height against the
// tide, its slope), copies of the specimens the 生物与地表资产 panel builds
// stand on the drawn ground.
//
//   - The maps are a few kilometres a cell; the ground decides the rest, on a
//     grid of cells about the camera (each species its own cell and reach):
//     one chance a cell, drawn from the cell's own hash, so the same plants
//     stand in the same places however the camera comes and goes.
//   - The small plants grow in colonies (a cell's chance is a patch of them),
//     the wind harps alone, the stones in heaps (the 石块 asset's own
//     scattering), the shellbacks alone, breathing (their idle clip).
//   - The ground at each cell is asked of a worker of its own (terrain-
//     worker.js 'ground': height, the height as drawn, the drawn slope).
//   - Everything sits in one group on the planet's frame, centred on a fixed
//     point near the camera (a lattice of 0.05°: the grid is the same while the
//     camera stays in it), in metres (scaled by 1 / R), so that single
//     precision holds a millimetre; lit by the sun through the air.
import * as THREE from 'three';
import { EXTRAS } from './ground-assets.js';
import { sunTransmittance } from './atmosphere.js';

const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const band = (a0, a1, b0, b1, x) => smooth(a0, a1, x) * (1 - smooth(b0, b1, x));
// a cell's own random numbers (a hash of its indices and the species)
function hash(i, j, s, k = 0) {
  let h = (Math.imul(i | 0, 374761393) + Math.imul(j | 0, 668265263) + Math.imul(s + 1, 2147483647) + Math.imul(k + 7, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
// patchiness: value noise over cells (smooth between lattice points `w` cells apart)
function patch(i, j, s, w) {
  const x = i / w, y = j / w, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0, s, 99), b = hash(x0 + 1, y0, s, 99), c = hash(x0, y0 + 1, s, 99), d = hash(x0 + 1, y0 + 1, s, 99);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

// Each kind: its map channel (habitat-a / habitat-b: R, G, B), its cell (m) and
// reach (m), the distance past which it is drawn at its light LOD (m, `near`),
// its size as seen (m, `size`, for the triangle budget; 2 if not given), how
// much lighter its copies are drawn (`light`: the stones' dark basalt map under
// the assets' sun, which is ~2.2 times dimmer than the ground's shading),
// how many specimens to build, the colony about a cell (count, radius m), its
// chance a cell at full habitat, and what ground it takes: gate(h, slope, m, w)
// with h the height (m over the sea, the estuaries drowned), slope (m/m), m the
// habitat there, w { edge, half, fresh }: by a great river the signed distance
// to its water's edge (m, < 0 in it; else 5000) and its half width, and how
// fresh the water about a river's mouth (no reef in an estuary). Only the bank stones go into a river's water.
//
// The stones: the 石块 asset's 21 hand-made stones (3–35 cm as modelled) drawn
// as boulders, ×6–14 (the largest some 2–5 m): alone or a few together on the
// land, heaped along the shore into a rocky beach running out under the first
// metre or two of the sea (the reefs), and along both banks of the great rivers.
const land = (w) => (w.edge > 2 ? 1 : 0);
export const KINDS = [
  { id: 'windHarp', map: ['a', 1], cell: 12, reach: 220, near: 45, size: 4, seeds: [4410, 77, 901], colony: [1, 1, 0], p: 0.7, upright: 1,
    gate: (h, s, m, w) => smooth(12, 25, h) * (1 - smooth(0.45, 0.65, s)) * land(w) },
  { id: 'copperCoil', map: ['a', 0], cell: 5, reach: 40, near: 12, size: 0.3, seeds: [2718, 31, 577], colony: [2, 5, 1.1], p: 0.6, upright: 0.4,
    gate: (h, s, m, w) => Math.max(band(1.2, 2.2, 14, 20, h) * smooth(0.02, 0.12, s), 0.5 * m.windHarp * smooth(15, 25, h)) * land(w) },
  { id: 'tidalVane', map: ['a', 2], cell: 4, reach: 35, near: 12, size: 0.3, seeds: [6120, 48, 333], colony: [3, 9, 1.0], p: 0.75, upright: 0.6,
    gate: (h, s, m, w) => band(0.05, 0.3, 1.5, 2.2, h) * smooth(0.01, 0.06, s) * land(w) },
  { id: 'frostWeave', map: ['b', 0], cell: 4, reach: 30, size: 0.3, seeds: [808, 12], colony: [4, 12, 0.8], p: 0.7, upright: 0.9,
    gate: (h, s, m, w) => (h > 0 ? 1 : 0) * (1 - smooth(0.5, 0.8, s)) * land(w) },
  { id: 'saltWindow', map: ['b', 1], cell: 4, reach: 32, size: 0.3, seeds: [1312, 90], colony: [3, 10, 1.4], p: 0.7, upright: 1, line: true,
    gate: (h, s, m, w) => (h > 0 ? 1 : 0) * (1 - smooth(0.08, 0.2, s)) * land(w) },
  { id: 'rocks', cell: 22, reach: 260, near: 20, size: 3, light: 2.2, seeds: [21, 7, 390, 1204], colony: [1, 1, 0], p: 0.32, upright: 0.8, extra: true, patchW: 4,
    opts: [{ count: 5, spread: 4, size: 10, sink: 0.25 }, { count: 9, spread: 6, size: 8, sink: 0.25 }, { count: 3, spread: 2.5, size: 14, sink: 0.3 }, { count: 7, spread: 5, size: 11, sink: 0.25 }],
    gate: (h, s, m, w) => smooth(0.5, 2, h) * (0.15 + 0.85 * smooth(0.08, 0.4, s)) * land(w) },
  { id: 'reef', cell: 9, reach: 220, near: 20, size: 3, light: 1.9, seeds: [66, 5150, 21, 390], colony: [1, 1, 0], p: 0.9, upright: 0.55, extra: 'rocks', patchW: 8, patchLo: 0.15,
    opts: [{ count: 10, spread: 4.5, size: 9, clump: 0.8, sink: 0.3 }, { count: 16, spread: 6, size: 7, sink: 0.3 }, { count: 6, spread: 3, size: 13, sink: 0.3 }, { count: 12, spread: 5, size: 10, clump: 0.8, sink: 0.3 }],
    gate: (h, s, m, w) => band(-1.8, -1.0, 2.5, 4.5, h) * (w.edge > 0 ? 1 : 0) * (1 - smooth(0.2, 0.5, w.fresh)) },
  { id: 'bankRocks', cell: 7, reach: 200, near: 20, size: 3, light: 2.1, seeds: [1204, 7, 66], colony: [1, 1, 0], p: 0.85, upright: 0.6, extra: 'rocks', patchW: 6, patchLo: 0.15, river: true,
    opts: [{ count: 8, spread: 3.5, size: 7, sink: 0.3 }, { count: 12, spread: 4.5, size: 6, sink: 0.3 }, { count: 5, spread: 2.5, size: 10, sink: 0.3 }],
    gate: (h, s, m, w) => (w.half > 0 && h > -0.5 ? 1 : 0) * band(-0.12 * w.half - 3, -0.04 * w.half, 0.06 * w.half + 6, 0.12 * w.half + 14, w.edge) },
  { id: 'shellback', map: ['b', 2], cell: 16, reach: 140, p: 0.6, skinned: true, upright: 0.7,
    gate: (h, s, m, w) => band(0.05, 0.4, 4, 7, h) * (1 - smooth(0.25, 0.5, s)) * land(w) },
];

const M4 = new THREE.Matrix4(), M4b = new THREE.Matrix4(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), V = new THREE.Vector3(), S3 = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), C = new THREE.Color();

export class SurfaceScatter {
  constructor(view, tiles, flora) {
    this.view = view; this.tiles = tiles; this.flora = flora; this.R = view.meta.radius;
    this.root = new THREE.Group(); this.root.name = 'surface assets'; this.root.matrixAutoUpdate = false;
    view.spin.add(this.root);
    // the sun and the sky, for these only (the planet's own shaders light themselves)
    this.sun = new THREE.DirectionalLight(0xffffff, 0); this.sky = new THREE.HemisphereLight(0x8fb0ff, 0x4a2a1a, 0);
    view.scene.add(this.sun, this.sun.target, this.sky);
    this.enabled = true; this.maxAlt = 1500; this.budget = 2.5e6;
    // (the 流畅度 preset: how far each kind reaches and where its light LOD begins, as a share;
    // the visibility caps the reach: past ~1.5 of it the haze hides all; eco-patches.js: grounds left alone)
    this.reachK = 1; this.visibility = 1e5; this.exclusions = [];
    this.region = null; this.cells = new Map(); this.job = 0; this.pending = null; this.dirty = false;
    this.templates = new Map(); this.meshes = new Map(); this.creatures = [];
    this.stats = { placed: {}, instances: 0 };
  }

  async start() {
    const src = this.tiles.source; if (!src) return;
    this.worker = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' });
    await new Promise((resolve, reject) => {
      this.worker.onerror = (e) => reject(e.error || new Error(e.message || 'scatter worker failed'));
      this.worker.onmessage = ({ data }) => { if (data.type === 'ready') resolve(); };
      this.worker.postMessage({ type: 'init', json: src.json, bin: src.bin.slice(0), rivers: src.rivers || null });
    });
    this.worker.onmessage = ({ data }) => { if (data.type === 'ground' && this.pending && data.job === this.pending.job) this.take(data.out); };
  }

  // The habitat maps at a unit direction (planet-view.js keeps their pixels),
  // as where a species lives about here: each map's largest value within
  // two of its cells (~13 km). The maps are the habitat rules sampled a few
  // kilometres a cell, so a tide band or a fog corridor metres to hundreds of
  // metres wide is a speckle in them, in one cell and not the next; the ground
  // close by (the gates) says where in the country it grows.
  pooled() {
    const hab = this.view.hab; if (!hab) return null;
    if (this.pool?.src === hab) return this.pool;
    const W = hab.w, H = hab.h, r = 2, tmp = new Float32Array(W * H), pool = { src: hab, w: W, h: H, a: new Uint8Array(W * H * 4), b: new Uint8Array(W * H * 4) };
    for (const key of ['a', 'b']) for (let c = 0; c < 3; c++) {
      const src = hab[key].data, dst = pool[key];
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { let m = 0; for (let q = -r; q <= r; q++) m = Math.max(m, src[4 * (j * W + ((i + q) % W + W) % W) + c]); tmp[j * W + i] = m; }
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { let m = 0; for (let q = Math.max(0, j - r); q <= Math.min(H - 1, j + r); q++) m = Math.max(m, tmp[q * W + i]); dst[4 * (j * W + i) + c] = m; }
    }
    return (this.pool = pool);
  }
  habitat(d, out = {}) {
    const hab = this.pooled(); if (!hab) return out;
    const lon = Math.atan2(d.x, d.z), lat = Math.asin(clamp(d.y, -1, 1)), W = hab.w, H = hab.h;
    const x = (lon / (2 * Math.PI) + 0.5) * W - 0.5, y = clamp((0.5 - lat / Math.PI) * H - 0.5, 0, H - 1);
    const i0 = Math.floor(x), j0 = Math.floor(y), fx = x - i0, fy = y - j0, j1 = Math.min(H - 1, j0 + 1), ia = ((i0 % W) + W) % W, ib = (ia + 1) % W;
    const get = (px, c) => (((px[4 * (j0 * W + ia) + c] * (1 - fx) + px[4 * (j0 * W + ib) + c] * fx) * (1 - fy)) + ((px[4 * (j1 * W + ia) + c] * (1 - fx) + px[4 * (j1 * W + ib) + c] * fx) * fy)) / 255;
    for (const k of KINDS) if (k.map) out[k.id] = clamp(1.4 * Math.sqrt(get(k.map[0] === 'a' ? hab.a : hab.b, k.map[1])));
    return out;
  }

  // the region's frame: centre A, east E, south S (the group's x, y, z: E, up, S)
  setRegion(dir) {
    const step = 0.05 * Math.PI / 180, lat = Math.round(Math.asin(clamp(dir.y, -1, 1)) / step) * step, lon = Math.round(Math.atan2(dir.x, dir.z) / step) * step;
    const key = `${lat.toFixed(6)},${lon.toFixed(6)}`;
    if (this.region?.key === key) return false;
    const A = new THREE.Vector3(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
    const E = new THREE.Vector3(A.z, 0, -A.x).normalize(), N = new THREE.Vector3().crossVectors(A, E), S = N.clone().negate();
    this.region = { key, A, E, S, N };
    // the dense ecologies' grounds near here (eco-patches.js), on the region's plane
    this.region.ex = [];
    for (const e of this.exclusions) { const c = e.dir.dot(A); if (c > Math.cos(10e3 / this.R)) this.region.ex.push({ x: e.dir.dot(E) / c * this.R, z: e.dir.dot(S) / c * this.R, r: e.r }); }
    this.root.matrix.makeBasis(E, A, S).scale(S3.setScalar(1 / this.R)).setPosition(A);
    this.root.matrixWorldNeedsUpdate = true;
    this.cells.clear(); this.dirty = true; this.pending = null;
    // the habitat about the region: species with none left out altogether
    const m = {}, near = {}; for (const k of KINDS) near[k.id] = 0;
    for (const [u, v] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { this.habitat(V.copy(A).addScaledVector(E, u * 4000 / this.R).addScaledVector(N, v * 4000 / this.R).normalize(), m); for (const k of KINDS) if (k.map) near[k.id] = Math.max(near[k.id], m[k.id]); }
    this.region.near = near;
    return true;
  }
  // a kind's reach (m) under the preset and the visibility
  reachOf(r) { return Math.min(r * this.reachK, Math.max(25, 1.5 * this.visibility)); }
  // a point of the region's plane (m) as a unit direction
  dirOf(x, z, out) { const { A, E, S } = this.region; return out.copy(A).addScaledVector(E, x / this.R).addScaledVector(S, z / this.R).normalize(); }

  update(dt, camPos, ground, exag) {
    const alt = (camPos.length() - ground) * this.R;
    const on = this.enabled && this.worker && alt < this.maxAlt && this.view.hab;
    this.root.visible = !!on;
    this.light();
    if (!on) return;
    const dir = V.copy(camPos).normalize();
    this.setRegion(dir);
    const { A, E, S } = this.region, k = 1 / dir.dot(A), cx = dir.dot(E) * k * this.R, cz = dir.dot(S) * k * this.R;
    this.exag = exag;
    const rk = this.reachOf(1);
    if (!this.pending && (!this.asked || Math.hypot(cx - this.asked[0], cz - this.asked[1]) > 12 || this.asked[2] !== exag || this.asked[3] !== rk)) this.ask(cx, cz, exag);
    // the ground first: nothing new while its tiles are building (new copies mean new
    // shaders to compile, which hold up the frames the tiles are chosen in)
    // (but not for ever: while the camera moves near the ground the tiles are seldom all idle)
    if (!this.dirty) this.dirtyFor = 0; else this.dirtyFor = (this.dirtyFor || 0) + dt;
    if (this.dirty && !this.building && ((!this.tiles.busy?.size && !this.tiles.queue?.length) || this.dirtyFor > 1.5)) this.rebuild();
    for (const c of this.creatures) c.update?.(dt);
  }

  // the cells in reach not yet known: their ground, from the worker
  ask(cx, cz, exag) {
    this.asked = [cx, cz, exag, this.reachOf(1)]; this.dirty = true;
    if (exag !== this.cellsExag) {
      // a new exaggeration moves the ground: what stands on the old one goes at once
      // (else it hangs in the air, hundreds of metres up, until the new is built)
      this.cells.clear(); this.cellsExag = exag; this.dirty = true;
      for (const im of this.meshes.values()) { im.count = 0; im.visible = false; }
      for (const cr of this.creatures) this.root.remove(cr.group);
      this.creatures.length = 0;
    }
    const want = [], dirs = [], d = new THREE.Vector3(), keep = new Set();
    KINDS.forEach((kd, s) => {
      if (kd.map && !(this.region.near[kd.id] > 0.004)) return;
      const c = kd.cell, r = this.reachOf(kd.reach), ex = this.region.ex, i0 = Math.floor((cx - r) / c), i1 = Math.ceil((cx + r) / c), j0 = Math.floor((cz - r) / c), j1 = Math.ceil((cz + r) / c);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = (i + 0.2 + 0.6 * hash(i, j, s, 1)) * c, z = (j + 0.2 + 0.6 * hash(i, j, s, 2)) * c;
        if (Math.hypot(x - cx, z - cz) > r) continue;
        if (ex.length && ex.some((e) => Math.hypot(x - e.x, z - e.z) < e.r)) continue;
        const key = `${s}:${i}:${j}`; keep.add(key);
        if (this.cells.has(key)) continue;
        // the chance first: a cell that cannot win is not asked about
        const roll = hash(i, j, s, 3);
        if (kd.map) { this.habitat(this.dirOf(x, z, d), this.hm ||= {}); if (roll > kd.p * this.hm[kd.id] * 1.6) { this.cells.set(key, null); continue; } }
        want.push({ key, s, i, j, x, z, roll }); this.dirOf(x, z, d); dirs.push(d.x, d.y, d.z);
      }
    });
    for (const key of [...this.cells.keys()]) if (!keep.has(key)) { if (this.cells.get(key)) this.dirty = true; this.cells.delete(key); }
    if (!want.length) return;
    this.pending = { job: ++this.job, want };
    this.worker.postMessage({ type: 'ground', job: this.job, dirs: Float64Array.from(dirs), step: 1.5, exag });
  }

  take(out) {
    const { want } = this.pending; this.pending = null;
    const m = {}, d = new THREE.Vector3();
    want.forEach((w, n) => {
      const o = 7 * n, kd = KINDS[w.s], h = out[o], drawn = out[o + 1], gE = out[o + 2], gN = out[o + 3], wr = { edge: out[o + 4], half: out[o + 5], fresh: out[o + 6] };
      // the true slope (the drawn one is steeper by the exaggerated coarse relief; near enough)
      const slope = Math.hypot(gE, gN) / Math.max(1, 0.5 + 0.5 * (this.exag || 1));
      if (kd.map) this.habitat(this.dirOf(w.x, w.z, d), m);
      const here = kd.map ? m[kd.id] : 1;
      let p = kd.p * here * kd.gate(h, slope, m, wr);
      // patchy, as anything growing is: a few cells' worth of thick and thin
      p *= smooth(kd.patchLo ?? 0.25, 0.65, patch(w.i, w.j, w.s, kd.patchW ?? 3));
      if (w.roll >= p) { this.cells.set(w.key, null); return; }
      // sunk as deep as the water over the ground: the sea's (the drawn ground
      // stops at its surface) and a river's, its bank shelving ~1 in 20
      const under = Math.max(0, -h) + (wr.edge < 0 ? Math.min(4, -0.05 * wr.edge) : 0);
      this.cells.set(w.key, { ...w, drawn: drawn - under, gE, gN, slope, p });
      this.dirty = true;
    });
  }

  // a specimen of each kind, a few ways each (flora-view.js assemble; ground-assets.js)
  template(kd, v, lod = 0) {
    const key = `${kd.id}:${v}:${lod}`;
    if (!this.templates.has(key)) this.templates.set(key, (async () => {
      let group;
      if (kd.extra) { const ex = EXTRAS[kd.extra === true ? kd.id : kd.extra]; group = (await ex.build({ ...ex.defaults, seed: kd.seeds[v], ...kd.opts[v % kd.opts.length], lod })).group; }
      else group = (await this.flora.assemble(kd.id, { seed: kd.seeds[v], dew: false, lod })).group;
      return flatten(group);
    })().catch((e) => { console.warn(`scatter: ${key}`, e.message); return null; }));
    return this.templates.get(key);
  }

  async rebuild() {
    this.building = true; this.dirty = false;
    const ex = this.cellsExag;
    const byVar = new Map(), creatures = [], [cx, cz] = this.asked || [0, 0];
    for (const c of this.cells.values()) {
      if (!c) continue;
      const kd = KINDS[c.s];
      if (kd.skinned) { creatures.push(c); continue; }
      const v = Math.floor(hash(c.i, c.j, c.s, 4) * kd.seeds.length);
      // the colony: this many about the cell's point, on the plane of its ground
      const [n0, n1, rad] = kd.colony, n = n0 + Math.floor(hash(c.i, c.j, c.s, 5) * (n1 - n0 + 1) * Math.min(1, 0.4 + c.p));
      const lineA = hash(c.i, c.j, c.s, 6) * Math.PI * 2;
      for (let q = 0; q < n; q++) {
        let ox = 0, oz = 0;
        if (q || n > 1) {
          if (kd.line) { const t = (hash(c.i, c.j, c.s, 10 + q) - 0.5) * 2 * rad, o = (hash(c.i, c.j, c.s, 40 + q) - 0.5) * 0.12; ox = Math.cos(lineA) * t - Math.sin(lineA) * o; oz = Math.sin(lineA) * t + Math.cos(lineA) * o; }
          else { const a = hash(c.i, c.j, c.s, 10 + q) * Math.PI * 2, r = rad * Math.sqrt(hash(c.i, c.j, c.s, 40 + q)); ox = Math.cos(a) * r; oz = Math.sin(a) * r; }
        }
        const sc = 0.8 + 0.4 * hash(c.i, c.j, c.s, 70 + q), yaw = hash(c.i, c.j, c.s, 100 + q) * Math.PI * 2;
        // the light LOD past a few tens of metres (a tree's worth further for the trees)
        // (the stones a third, lighter still, past ~2.5 times that)
        const dist = Math.hypot(c.x + ox - cx, c.z + oz - cz), nr = (kd.near ?? 30) * this.reachK, far = dist > nr ? (kd.extra && dist > 2.5 * nr ? 2 : 1) : 0, key = `${kd.id}:${v}:${far}`;
        if (!byVar.has(key)) byVar.set(key, { kd, v, lod: far, list: [] });
        byVar.get(key).list.push({ c, ox, oz, sc, yaw, dist, tint: (kd.light ?? 1) * (0.88 + 0.2 * hash(c.i, c.j, c.s, 130 + q)) });
      }
    }
    // the instanced copies: one InstancedMesh a part of a specimen, its
    // copies the specimen's own (a plant's leaves, a heap's stones) times the places
    const seen = new Set(); let total = 0, tris = 0; const geoOf = (m) => m.geometry; const placed = {}, trisBy = {};
    // a triangle budget: the wind harps (tens of thousands of triangles a tree
    // even at their light LOD) and the reef's heaps add up fast along a forested
    // coast, so past the budget the copies that look smallest for what they cost
    // go first (distance over their size, times the root of their triangles: a
    // small plant far off before a boulder, a heavy tree before a light heap)
    const triOf = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
    const all = [];
    for (const [key, e] of byVar) {
      e.tpl = await this.template(e.kd, e.v, e.lod); if (!e.tpl) continue;
      e.per = e.tpl.reduce((t, part) => t + part.subs.length * triOf(part.geometry), 0);
      for (const it of e.list) all.push([it, e]);
    }
    let sum = all.reduce((t, [, e]) => t + e.per, 0); const dropped = new Set();
    if (sum > this.budget) {
      const far = ([it, e]) => it.dist / (e.kd.size ?? 2) * Math.sqrt(e.per / 5000 + 0.1); all.sort((x, y) => far(y) - far(x));
      for (const [it, e] of all) { if (sum <= this.budget) break; dropped.add(it); sum -= e.per; }
      for (const e of byVar.values()) e.list = e.list.filter((it) => !dropped.has(it));
    }
    for (const [key, { kd, list, tpl, per }] of byVar) {
      if (!tpl || !list.length) continue;
      trisBy[kd.id] = (trisBy[kd.id] || 0) + Math.round(per * list.length);
      placed[kd.id] = (placed[kd.id] || 0) + list.length;
      const P = list.map((it) => this.placement(it.c, it.ox, it.oz, it.sc, it.yaw, kd.upright));
      tpl.forEach((part, pi) => {
        const mk = `${key}:${pi}`; seen.add(mk);
        const count = P.length * part.subs.length;
        let im = this.meshes.get(mk);
        if (!im || im.instanceMatrix.count < count) {
          if (im) { this.root.remove(im); im.dispose(); if (im.userData.ownGeometry) im.geometry.dispose(); }
          const cap = Math.max(16, Math.ceil(count * 1.5));
          let geo = part.geometry;
          if (part.attrs) { geo = part.geometry.clone(); for (const [name, arr] of Object.entries(part.attrs)) geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(cap * arr.itemSize), arr.itemSize)); }
          im = new THREE.InstancedMesh(geo, part.material, cap);
          im.userData.ownGeometry = geo !== part.geometry; im.frustumCulled = false; im.name = `${kd.id} ${part.name}`;
          if (part.depthMaterial) im.customDepthMaterial = part.depthMaterial;
          im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
          this.meshes.set(mk, im); this.root.add(im);
        }
        let o = 0;
        P.forEach((pm, n) => {
          const tint = list[n].tint;
          part.subs.forEach((sub, si) => {
            im.setMatrixAt(o, M4.multiplyMatrices(pm, sub.m));
            im.setColorAt(o, C.setRGB(sub.c[0] * tint, sub.c[1] * tint, sub.c[2] * tint));
            if (part.attrs) for (const [name, arr] of Object.entries(part.attrs)) { const a = im.geometry.attributes[name]; for (let t = 0; t < arr.itemSize; t++) a.array[o * arr.itemSize + t] = arr.array[si * arr.itemSize + t]; a.needsUpdate = true; }
            o++;
          });
        });
        im.count = count; im.visible = count > 0; total += count; tris += count * ((geoOf(im).index ? geoOf(im).index.count : geoOf(im).attributes.position.count) / 3);
        im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
      });
    }
    for (const [mk, im] of this.meshes) if (!seen.has(mk)) { im.count = 0; im.visible = false; }
    // the creatures: each its own skinned copy, breathing where it stands
    const want = new Map(creatures.map((c) => [c.key, c]));
    for (const cr of [...this.creatures]) if (!want.has(cr.key)) { this.root.remove(cr.group); this.creatures.splice(this.creatures.indexOf(cr), 1); }
    for (const c of creatures) {
      if (this.creatures.some((cr) => cr.key === c.key)) continue;
      const sp = EXTRAS.shellback, len = 0.8 + 0.35 * hash(c.i, c.j, c.s, 8);
      const data = await sp.build({ ...sp.defaults, seed: c.i * 31 + c.j, count: 1, clip: 1, walk: false, length: len });
      if (!this.cells.has(c.key)) continue;
      const g = new THREE.Group(); g.add(data.group); g.matrixAutoUpdate = false;
      g.matrix.copy(this.placement(c, 0, 0, 1, hash(c.i, c.j, c.s, 9) * Math.PI * 2, 0.7));
      this.root.add(g); this.creatures.push({ key: c.key, group: g, update: data.update });
    }
    placed.shellback = this.creatures.length;
    this.stats = { placed, instances: total, tris: Math.round(tris), trisBy, dropped: dropped.size, cells: this.cells.size };
    if (ex !== this.cellsExag) {   // the exaggeration changed while this was building: it stands on the old ground
      for (const im of this.meshes.values()) { im.count = 0; im.visible = false; }
      for (const cr of this.creatures) this.root.remove(cr.group);
      this.creatures.length = 0; this.dirty = true;
    }
    this.building = false;
  }

  // the matrix (in the region's metres) of a copy `ox, oz` m off cell c's point,
  // scaled, turned, and leaning `upright` (1: straight up, 0: square to the ground)
  placement(c, ox, oz, sc, yaw, upright) {
    const x = c.x + ox, z = c.z + oz, dr = c.drawn + c.gE * ox - c.gN * oz;
    const d = this.dirOf(x, z, V), { A, E, S } = this.region, R = this.R;
    // the point on the drawn ground, in the region's frame (doubles)
    const px = (d.x - A.x) * R + d.x * dr, py = (d.y - A.y) * R + d.y * dr, pz = (d.z - A.z) * R + d.z * dr;
    const lx = px * E.x + py * E.y + pz * E.z, ly = px * A.x + py * A.y + pz * A.z, lz = px * S.x + py * S.y + pz * S.z;
    // the ground's normal here: x east, z south
    const n = S3.set(-c.gE, 1, c.gN).normalize();
    Q.setFromUnitVectors(UP, n); Q.slerp(Q2.identity(), upright);
    Q2.setFromAxisAngle(UP, yaw); Q.multiply(Q2);
    // sunk a little, for the drawn ground between its vertices
    return M4b.compose(V.set(lx, ly - 0.03 * sc, lz), Q, S3.setScalar(sc)).clone();
  }

  // the sun's light through the air where the group stands, and the sky's
  light() {
    const v = this.view, R = this.R;
    if (!this.region) return;
    const sd = v.uniforms.sunDir.value, A = this.region.A, mu = sd.dot(A);
    const T = sunTransmittance([A.x * (R + 10), A.y * (R + 10), A.z * (R + 10)], [sd.x, sd.y, sd.z], R);
    const day = smooth(-0.12, 0.22, mu), lit = smooth(-0.05, 0.12, mu);
    // (planet-view.js: albedo × sunC × 2.1 × N·L; three's Lambert is albedo / π × E × N·L)
    this.sun.color.setRGB(T[0], T[1] * 0.96, T[2] * 0.9); this.sun.intensity = 3.0 * lit;
    this.sun.position.copy(v.sun).normalize(); this.sun.target.position.set(0, 0, 0);
    this.sky.color.setRGB(0.30, 0.56, 1.0).lerp(C.setRGB(0.30, 0.26, 0.62), 1 - smooth(0, 0.3, mu)); this.sky.groundColor.setRGB(0.45, 0.25, 0.16);
    // (the sky's light and the red ground's, strong enough that a stone or a trunk against the
    // sun is a dark shape with its form, not a black cut-out: the planet's own shading has its haze)
    this.sky.intensity = Math.PI * 0.35 * day + 0.01;
  }
}

// A specimen's meshes as parts to copy: each its geometry, material and its
// copies' matrices (in the specimen's frame) and colours; an InstancedMesh's
// own instances become copies too, with their per-copy attributes.
function flatten(group) {
  group.updateMatrixWorld(true);
  const parts = [], m = new THREE.Matrix4(), inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  group.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || !o.visible) return;
    const mat = o.material;
    if (Array.isArray(mat) || mat.transmission > 0) return;   // (the drops: their transmission would render the planet twice)
    const base = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld), subs = [];
    let attrs = null;
    if (o.isInstancedMesh) {
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        const c = o.instanceColor ? [o.instanceColor.array[3 * i], o.instanceColor.array[3 * i + 1], o.instanceColor.array[3 * i + 2]] : [1, 1, 1];
        subs.push({ m: new THREE.Matrix4().multiplyMatrices(base, m), c });
      }
      for (const [name, a] of Object.entries(o.geometry.attributes)) if (a.isInstancedBufferAttribute) (attrs ||= {})[name] = { array: a.array.slice(0, o.count * a.itemSize), itemSize: a.itemSize };
    } else subs.push({ m: base, c: [1, 1, 1] });
    if (!subs.length) return;
    let geometry = o.geometry;
    if (attrs) { geometry = o.geometry.clone(); for (const name of Object.keys(attrs)) geometry.deleteAttribute(name); }
    parts.push({ name: o.name, geometry, material: mat, depthMaterial: o.customDepthMaterial, subs, attrs });
  });
  return parts;
}
