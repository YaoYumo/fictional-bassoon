// 盐闪 in the air (world.js atmosphere.discharge): at night over the 白脊盐原,
// where the dry wind lifts and charges the salt, now and then (rarely: one
// every ten seconds or so about the camera) the crust lets go between a few
// points some metres to some tens of metres apart, and an arc leaps from one
// to the next through the air: a jagged, branching channel arching a fraction
// of its length high, re-struck a few times over under a second, each stroke
// on a slightly different path. The ground about it is lit only within a few
// metres (planet-view.js, arcA / arcB).
//
// Drawn as camera-facing ribbons (a thin hot core and a faint wide halo),
// never thinner than a pixel and the fainter for it; in metres about the
// event's centre, the mesh placed on the planet's frame (view.spin) like the
// tiles, so single precision holds millimetres.
import * as THREE from 'three';
import { COARSE, TILE_DETAIL } from './terrain-field.js';

const MAX_HOPS = 4;            // as many as the ground shader lights
const VS = /* glsl */`
  attribute vec3 tangent; attribute vec3 sideWI;      // side (-1, 1), width (m), intensity
  uniform float pxK, halo, metre, hazeB;              // view units per pixel at unit distance; halo pass; view units per metre
  varying float vS, vI;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 t = normalize(mat3(modelViewMatrix) * tangent), e = normalize(mv.xyz);
    vec3 side = normalize(cross(t, e) + 1e-9);
    float z = -mv.z, wTrue = sideWI.y * metre * mix(1.0, 5.0, halo), wMin = pxK * z * mix(1.0, 4.0, halo), w = max(wTrue, wMin);
    mv.xyz += side * sideWI.x * w;
    // thinner than a pixel: as bright in all, spread over the pixel
    vI = sideWI.z * (wTrue / w) * exp(-hazeB * z / metre * 0.6);
    vS = sideWI.x;
    gl_Position = projectionMatrix * mv;
  }
`;
const FS = /* glsl */`
  uniform float halo, glow; uniform vec3 tint;
  varying float vS, vI;
  void main() {
    float prof = halo > 0.5 ? exp(-vS * vS * 4.0) * 0.12 : exp(-vS * vS * 6.0);
    vec3 c = mix(tint, vec3(1.0), halo > 0.5 ? 0.0 : 0.65) * vI * prof * glow;
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// a small seeded generator
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

export class DischargeArcs {
  /**
   * @param view PlanetView; @param tiles TerrainTiles (its field for the ground's height and colour)
   * @param opts.centre the salt flat's centre (unit vector, planet frame); opts.radius its reach (rad)
   */
  constructor(view, tiles, { centre, radius = 0.2, rate = 1 / 10, demo = false, hold = false } = {}) {
    this.view = view; this.tiles = tiles; this.centre = centre.clone().normalize(); this.radius = radius;
    this.rate = rate; this.demo = demo || hold; this.hold = hold; this.enabled = true;
    this.event = null; this.wait = this.demo ? 0 : 4 + Math.random() * 8; this.seed = 1;
    const R = view.meta.radius;
    this.uniforms = { pxK: { value: 1e-3 }, halo: { value: 0 }, metre: { value: 1 / R }, glow: { value: 0 }, tint: { value: new THREE.Color(0.55, 0.68, 1.0) }, hazeB: view.uniforms.hazeB };
    const mat = (halo) => new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, halo: { value: halo } }, vertexShader: VS, fragmentShader: FS,
      transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.geometry = new THREE.BufferGeometry();
    this.group = new THREE.Group(); this.group.name = 'discharge arcs'; this.group.visible = false;
    for (const h of [1, 0]) {
      const m = new THREE.Mesh(this.geometry, mat(h)); m.frustumCulled = false; m.renderOrder = 5 - h; this.group.add(m);
    }
    view.spin.add(this.group);
    // the ground shader's lights: up to four hops, as segments in the fine coordinates (metres from view.detOrigin)
    const U = view.uniforms;
    U.arcA.value = Array.from({ length: MAX_HOPS }, () => new THREE.Vector4());
    U.arcB.value = Array.from({ length: MAX_HOPS }, () => new THREE.Vector4());
  }

  // the ground as drawn (m above the sea), under a unit direction in the planet's frame
  drawnHeight(dir) {
    const f = this.tiles.field; if (!f) return 0;
    const h = f.height(dir, Math.min(f.fullMaxFreq, TILE_DETAIL * f.R / 0.7));
    if (h < 0) return h;
    return h + Math.max(f.height(dir, COARSE), 0) * (this.view.uniforms.exag.value - 1);
  }
  // salt crust there (the same test as the ground's detail: bright and warm)
  salty(dir) {
    const f = this.tiles.field; if (!f) return false;
    const h = f.height(dir, f.fullMaxFreq); if (h < 0) return false;
    const c = [0, 0, 0]; f.colourAt(dir, h, 0, Math.min(f.fullMaxFreq, f.R / 2), c);
    return 0.3 * c[0] + 0.5 * c[1] + 0.2 * c[2] > 0.2 && c[0] - c[2] > 0.02;
  }

  update(dt) {
    const view = this.view, U = view.uniforms, R = view.meta.radius;
    const cam = U.camPos.value, up = cam.clone().normalize();
    const night = U.sunDir.value.dot(up) < -0.03;
    const near = up.angleTo(this.centre) < this.radius && (cam.length() - 1) * R < 3000;
    if (this.event) this.step(dt);
    else if (this.enabled && night && near && this.tiles.field) {
      this.wait -= dt;
      if (this.wait <= 0) {
        this.wait = this.demo ? 0.4 : 3 + (-Math.log(1 - Math.random()) / this.rate);
        this.fire();
      }
    }
    this.group.visible = !!this.event;
    // a pixel at unit distance, in view units
    const H = view.renderer.getDrawingBufferSize(new THREE.Vector2()).y, cm = view.camera;
    this.uniforms.pxK.value = 2 * Math.tan(THREE.MathUtils.degToRad(cm.fov) / 2) / H;
    this.uniforms.metre.value = 1 / R;
    this.lights();
  }

  // a new event: a few points on the crust ahead of the camera, linked by arcs
  fire() {
    const view = this.view, U = view.uniforms, R = view.meta.radius;
    const cam = U.camPos.value, up = cam.clone().normalize(), rand = rng(this.seed = (this.seed * 1664525 + 1013904223) >>> 0 || 7);
    rand(); rand();
    const alt = Math.max(20, (cam.length() - 1) * R - Math.max(0, this.drawnHeight(up)));
    // the way the camera looks, along the ground
    const look = new THREE.Vector3(); view.camera.getWorldDirection(look);
    look.transformDirection(new THREE.Matrix4().copy(view.spin.matrixWorld).invert());
    const fwd = look.clone().addScaledVector(up, -look.dot(up)); if (fwd.lengthSq() < 1e-8) fwd.set(up.z, 0, -up.x); fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
    // its centre: in front, some way off (farther from higher up)
    let centre = null;
    for (let tries = 0; tries < 8 && !centre; tries++) {
      const dist = (this.demo ? 0.35 : 0.6 + 1.6 * rand()) * Math.min(Math.max(alt * 1.6, 40), 900), side = (rand() - 0.5) * 1.1 * dist;
      const c = up.clone().addScaledVector(fwd, dist / R).addScaledVector(right, side / R).normalize();
      if (c.angleTo(this.centre) < this.radius && this.salty(c)) centre = c;
    }
    if (!centre) return;
    // a local frame there (metres): E, N across the ground, U up
    const Uax = centre.clone(), E = new THREE.Vector3(Uax.z, 0, -Uax.x); if (E.lengthSq() < 1e-10) E.set(1, 0, 0); E.normalize();
    const N = new THREE.Vector3().crossVectors(Uax, E);
    const h0 = this.drawnHeight(centre);
    const toLocal = (x, y) => { const d = centre.clone().addScaledVector(E, x / R).addScaledVector(N, y / R).normalize(); return new THREE.Vector3(x, y, this.drawnHeight(d) - h0); };
    // the points: a chain of hops 3-40 m long (more short than long), now and then forked from the first
    const hops = 1 + Math.floor(rand() * 3.2 + (this.demo ? 1 : 0)), pts = [toLocal(0, 0)], links = [];
    let ang = rand() * Math.PI * 2;
    for (let i = 0; i < Math.min(hops, MAX_HOPS); i++) {
      const from = i > 0 && rand() < 0.3 ? 0 : pts.length - 1;
      const L = 3 + 37 * Math.pow(rand(), 1.7);
      ang += (rand() - 0.5) * 2.2;
      const p = pts[from], q = toLocal(p.x + Math.cos(ang) * L, p.y + Math.sin(ang) * L);
      pts.push(q); links.push([from, pts.length - 1]);
    }
    const strokes = [], dur = 0.45 + 0.8 * rand();
    let t = 0;
    while (t < dur) { const on = 0.03 + 0.07 * rand(); strokes.push([t, t + on, 0.55 + 0.45 * rand()]); t += on + 0.02 + 0.13 * rand(); }
    strokes[strokes.length - 1][1] += 0.12;   // the last one lingers, fading
    this.event = {
      centre, h0, frame: new THREE.Matrix4().makeBasis(E, N, Uax), pts, links, strokes, t: 0, stroke: -1,
      // each hop's own arch and lean, kept stroke to stroke
      shape: links.map(() => ({ arch: 0.12 + 0.28 * rand(), lean: (rand() - 0.5) * 0.5, seed: Math.floor(rand() * 1e9), I: 0 })),
      seedBase: Math.floor(rand() * 1e9),
    };
    const m = this.group;
    m.position.copy(centre).multiplyScalar(1 + h0 / R);
    m.quaternion.setFromRotationMatrix(this.event.frame);
    m.scale.setScalar(1 / R);
    m.updateMatrix();
  }

  step(dt) {
    const ev = this.event;
    // (held: the first stroke, lit, for a still picture)
    if (this.hold) { this.uniforms.glow.value = 1; if (ev.stroke < 0) { ev.stroke = 0; this.build(ev, 0); } return; }
    ev.t += dt;
    const k = ev.strokes.findIndex(([a, b]) => ev.t >= a && ev.t < b);
    if (ev.t > ev.strokes[ev.strokes.length - 1][1]) { this.event = null; this.uniforms.glow.value = 0; return; }
    if (k < 0) { this.uniforms.glow.value = 0; return; }
    const [a, b, s] = ev.strokes[k], last = k === ev.strokes.length - 1;
    this.uniforms.glow.value = s * (last ? Math.max(0, 1 - (ev.t - a) / (b - a)) : 1) * (1 - 0.25 * Math.random());
    if (k !== ev.stroke) { ev.stroke = k; this.build(ev, k); }
  }

  // the channels of stroke k: each hop a jagged arch, its large bends the
  // event's own and its small ones new each stroke, with a few branches
  build(ev, k) {
    const P = [], T = [], S = [];
    const ribbon = (pts, w, I0, I1) => {
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], t = new THREE.Vector3().subVectors(b, a);
        const I = I0 + (I1 - I0) * (i / (n - 1));
        for (const side of [-1, 1]) { P.push(pts[i].x, pts[i].y, pts[i].z); T.push(t.x, t.y, t.z); S.push(side, w, I); }
      }
      return n;
    };
    const idx = []; let base = 0;
    const strip = (n) => { for (let i = 0; i < n - 1; i++) { const o = base + 2 * i; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); } base += 2 * n; };
    ev.links.forEach(([i0, i1], h) => {
      const sh = ev.shape[h], A = ev.pts[i0], B = ev.pts[i1];
      const L = A.distanceTo(B), big = rng(sh.seed), small = rng(sh.seed ^ (k * 2654435761 + ev.seedBase));
      const ax = new THREE.Vector3().subVectors(B, A).normalize(), upv = new THREE.Vector3(0, 0, 1);
      const sideAx = new THREE.Vector3().crossVectors(ax, upv).normalize(), upAx = new THREE.Vector3().crossVectors(sideAx, ax).normalize();
      // midpoint displacement along the arch, 64 pieces
      const n = 64, pts = new Array(n + 1);
      for (let i = 0; i <= n; i++) {
        const u = i / n, lift = 4 * u * (1 - u) * sh.arch * L;
        pts[i] = A.clone().lerp(B, u).addScaledVector(upAx, lift).addScaledVector(sideAx, lift * sh.lean);
      }
      const off = new Array(n + 1).fill(null).map(() => new THREE.Vector3());
      for (let step = n / 2, amp = 0.2 * L, lvl = 0; step >= 1; step /= 2, amp *= 0.58, lvl++) {
        const r = lvl < 2 ? big : small;
        for (let i = step; i < n; i += 2 * step) {
          const m = off[i - step].clone().add(off[i + step]).multiplyScalar(0.5);
          off[i].copy(m).addScaledVector(sideAx, (r() - 0.5) * amp * 2).addScaledVector(upAx, (r() - 0.5) * amp * 1.6).addScaledVector(ax, (r() - 0.5) * amp * 0.6);
        }
      }
      for (let i = 0; i <= n; i++) pts[i].add(off[i]);
      // the ends stay on the ground: nothing of the channel below it near them
      for (let i = 0; i <= n; i++) { const u = i / n, g = A.z + (B.z - A.z) * u; if (pts[i].z < g + 0.05) pts[i].z = g + 0.05 + (pts[i].z < g ? (g - pts[i].z) * 0.2 : 0); }
      pts[0].copy(A); pts[n].copy(B);
      const I = (2.5 + 3 * Math.min(1, L / 25)) * (0.8 + 0.4 * small());
      sh.I = I; sh.mid = pts[n >> 1];
      strip(ribbon(pts, 0.025 + 0.03 * Math.min(1, L / 30), I, I));
      // branches: off the channel, shorter and fading to their tips
      const nb = Math.floor(small() * (1 + L / 10));
      for (let j = 0; j < nb; j++) {
        const at = 4 + Math.floor(small() * (n - 8)), p0 = pts[at];
        const bl = L * (0.12 + 0.3 * small()), dir = new THREE.Vector3().subVectors(pts[at + 1], pts[at - 1]).normalize()
          .addScaledVector(sideAx, (small() - 0.5) * 2.4).addScaledVector(upAx, (small() - 0.3) * 1.2).normalize();
        const m = 16, bp = [p0.clone()];
        for (let i = 1; i <= m; i++) {
          const q = bp[i - 1].clone().addScaledVector(dir, bl / m);
          q.addScaledVector(sideAx, (small() - 0.5) * bl / m * 1.4).addScaledVector(upAx, (small() - 0.5) * bl / m * 1.2);
          bp.push(q);
        }
        strip(ribbon(bp, 0.015, I * 0.55, 0));
      }
    });
    const g = this.geometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('tangent', new THREE.Float32BufferAttribute(T, 3));
    g.setAttribute('sideWI', new THREE.Float32BufferAttribute(S, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
  }

  // the ground's light from the arcs (planet-view.js): each hop a segment
  // between its feet, raised to about its arch's middle
  lights() {
    const U = this.view.uniforms, ev = this.event, R = this.view.meta.radius, o = this.view.detOrigin;
    for (let i = 0; i < MAX_HOPS; i++) { U.arcA.value[i].set(0, 0, 0, 0); U.arcB.value[i].set(0, 0, 0, 0); }
    if (!ev || !o || this.uniforms.glow.value <= 0) return;
    const toFine = (p) => new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(ev.frame).add(ev.centre.clone().multiplyScalar(R + ev.h0)).sub(o);
    ev.links.forEach(([i0, i1], h) => {
      const sh = ev.shape[h], lift = (sh.mid ? sh.mid.z - (ev.pts[i0].z + ev.pts[i1].z) / 2 : 0) * 0.6;
      const a = ev.pts[i0].clone(), b = ev.pts[i1].clone(); a.z += lift; b.z += lift;
      const A = toFine(a), B = toFine(b), I = sh.I * this.uniforms.glow.value;
      U.arcA.value[h].set(A.x, A.y, A.z, I); U.arcB.value[h].set(B.x, B.y, B.z, I);
    });
  }
}
