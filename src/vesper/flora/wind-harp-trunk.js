// 风梳木's trunk, generated from the measurements of the hand-made one (shape.json, written by
// tools/vesper/bake-flora-asset.py): its Bezier spine, girth, crown branches (a route off the spine
// for each branch tip) and claw roots. The bark is the modelled trunk unwrapped round its spine
// (bark_*.png/jpg): the tube is displaced by its height map so the rope's strands stand out, and
// twisted as many turns per metre as the model's.
//
// MODEL_SEED rebuilds the model as measured; other seeds vary it. `bend` scales how far the spine
// strays from the vertical (1 = as modelled), `branches` is the number of crown branches
// (0 = as modelled). Pure maths, no three.js; lengths come out in metres.
import { rng, fork, clip, mix, pow } from './kit.js';

export const MODEL_SEED = 4410;
// below this fraction of the height the viewer keeps the modelled trunk: the claw roots and the flare
export const FOOT = 0.33;   // where the flare has closed into one rope and the spine runs through it

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => mul(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));
const bez = (P, t) => { const k = 1 - t; return add(add(mul(P[0], k * k * k), mul(P[1], 3 * k * k * t)), add(mul(P[2], 3 * k * t * t), mul(P[3], t * t * t))); };
const interp = (tab, t, col) => {
  if (t <= tab[0][0]) return tab[0][col];
  for (let i = 1; i < tab.length; i++) if (t <= tab[i][0]) { const a = tab[i - 1], b = tab[i], f = (t - a[0]) / (b[0] - a[0]); return a[col] + (b[col] - a[col]) * f; }
  return tab[tab.length - 1][col];
};
const smooth01 = (x) => { const t = clip(x, 0, 1); return t * t * (3 - 2 * t); };
const rotY = (v, a) => [v[0] * Math.cos(a) + v[2] * Math.sin(a), v[1], -v[0] * Math.sin(a) + v[2] * Math.cos(a)];

// Catmull-Rom through points, n samples per span
function smoothPath(pts, n) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let j = 0; j < n; j++) {
      const t = j / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1, 2].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
    }
  }
  out.push(pts[pts.length - 1].slice());
  return out;
}

/**
 * A tube along `path` (model units). radius(i, s) gives the radius at ring i (s = arc length);
 * disp(u, v) the relative radius from the bark height map (1 when there is none).
 * UVs: u once round (+ twist), v along in bark repeats.
 */
function tube(m, path, sides, radius, { disp = null, twist = 0, vScale = 1, color = [1, 1, 1], colorTip = null, cap = false } = {}) {
  const start = m.p.length / 3, n = path.length;
  let e = [1, 0, 0], s = 0, v = 0;
  const rings = [];
  for (let i = 0; i < n; i++) {
    const T = unit(sub(path[Math.min(i + 1, n - 1)], path[Math.max(0, i - 1)]));
    if (Math.abs(dot(e, T)) > 0.98) e = Math.abs(T[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const V = unit(cross(T, e)); e = cross(V, T);
    if (i) { const d = Math.hypot(...sub(path[i], path[i - 1])); s += d; v += d * vScale / Math.max(1e-4, radius(i, s)); }
    rings.push({ P: path[i], E: e, V, s, v, r: radius(i, s) });
  }
  for (let i = 0; i < n; i++) {
    const { P, E, V, s: si, v: vi, r } = rings[i], f = i / (n - 1);
    const c = colorTip ? color.map((x, k) => mix(x, colorTip[k], f)) : color;
    for (let j = 0; j <= sides; j++) {
      const th = (j / sides) * 2 * Math.PI, u = j / sides - twist * si;
      const h = disp ? disp(u, vi) : 1;
      const N = add(mul(E, Math.cos(th)), mul(V, Math.sin(th)));
      const p = add(P, mul(N, r * h));
      m.p.push(p[0], p[1], p[2]); m.n.push(N[0], N[1], N[2]); m.uv.push(u, vi); m.rgb.push(c[0], c[1], c[2]);
      if (i < n - 1 && j < sides) { const k = start + i * (sides + 1) + j; m.idx.push(k, k + 1, k + sides + 1, k + 1, k + sides + 2, k + sides + 1); }   // counter-clockwise seen from outside
    }
  }
  if (cap) {   // close the far end with a point
    const last = rings[n - 1], k0 = start + (n - 1) * (sides + 1), c = m.p.length / 3, T = unit(sub(path[n - 1], path[n - 2]));
    const tip = add(last.P, mul(T, last.r * 0.6));
    m.p.push(tip[0], tip[1], tip[2]); m.n.push(T[0], T[1], T[2]); m.uv.push(0.5, last.v + 0.1); m.rgb.push(...(colorTip || color));
    for (let j = 0; j < sides; j++) m.idx.push(k0 + j, k0 + j + 1, c);
  }
}

// smooth vertex normals from the displaced grid (the tube's own normals ignore the strands)
function renormal(m) {
  const n = new Float32Array(m.p.length), p = m.p, I = m.idx;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const f = cross(e1, e2);
    for (const k of [a, b, c]) { n[k] += f[0]; n[k + 1] += f[1]; n[k + 2] += f[2]; }
  }
  for (let k = 0; k < n.length; k += 3) {
    const l = Math.hypot(n[k], n[k + 1], n[k + 2]) || 1;
    // keep the outward sense of the tube's own normal
    const s = n[k] * m.n[k] + n[k + 1] * m.n[k + 1] + n[k + 2] * m.n[k + 2] < 0 ? -1 : 1;
    m.n[k] = s * n[k] / l; m.n[k + 1] = s * n[k + 1] / l; m.n[k + 2] = s * n[k + 2] / l;
  }
}

/**
 * @param shape  parsed shape.json
 * @param opts   { seed, height (m), bend, branches, lod, foot (fraction of the height kept from the
 *               model: the trunk starts just inside it and its own roots are left out) }
 * @param bark   optional { height(u, v) -> 0..1 } sampler of bark_height.png (wraps)
 * @returns { meshes, tips (model units, for placeLeaves), scale, tri, config }
 */
export function makeTrunk(shape, opts = {}, bark = null) {
  const config = { seed: MODEL_SEED, height: 4, bend: 1, branches: 0, lod: 0, ...opts };
  const seed = config.seed >>> 0, exact = seed === MODEL_SEED, r = rng(seed), lod = config.lod ? 1 : 0;
  const H0 = shape.height, scale = clip(config.height, 2.5, 5.5) / H0;
  const B = shape.bark, [h0, h1] = B.height_range;
  // the bark's relief, a little softened so the coarse tube does not spike
  const disp = bark ? (u, v) => { const h = h0 + (h1 - h0) * bark.height(u, v); return Math.max(0.55, 1 + (h - 1) * 0.75); } : null;
  const vScale = B.gref / B.tile;                  // bark repeats per unit length, at the reference girth

  // ---- the spine: as measured, bent more or less above the join with the modelled foot
  // (`cut`, model units: below it the viewer draws the modelled roots and flare as they are)
  const M0 = shape.spine, cut = (config.foot ?? 0) * H0, bend = clip(config.bend, 0, 2);
  const P0 = (t) => bez(M0, t);
  const tAt = (y) => { let lo = 0, hi = 1; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (P0(m)[1] < y) lo = m; else hi = m; } return (lo + hi) / 2; };
  const tCut = cut ? tAt(cut) : 0, ref = P0(tCut), ramp = 0.22 * H0;
  const J = exact ? null : [[0, 0, 0], [r(-1, 1) * 0.04, 0, r(-1, 1) * 0.03], [r(-1, 1) * 0.04, 0, r(-1, 1) * 0.03], [r(-1, 1) * 0.04, 0, r(-1, 1) * 0.03]].map((q) => mul(q, H0));
  // how far the generated spine is from the modelled one at t (zero at and below the join)
  const offset = (t) => {
    const p = P0(t), w = cut ? smooth01((p[1] - cut) / ramp) : 1;
    const j = J ? bez(J, t) : [0, 0, 0];
    return [((p[0] - ref[0]) * (bend - 1) + j[0]) * w, 0, ((p[2] - ref[2]) * (bend - 1) + j[2]) * w];
  };
  const spineAt = (t) => add(P0(t), offset(t));
  const girth = (t) => interp(shape.girth, t, 1);

  const trunk = { name: 'Trunk', mat: 1, p: [], n: [], uv: [], rgb: [], idx: [] };
  const limbs = { name: 'Branches', mat: 1, p: [], n: [], uv: [], rgb: [], idx: [] };
  const roots = { name: 'Roots', mat: 2, p: [], n: [], uv: [], rgb: [], idx: [] };

  // trunk: rings along the spine from a little inside the modelled foot (or the ground) to the arch
  const t0 = cut ? tAt(Math.max(0, cut - 0.1 * H0)) : 0;
  const steps = lod ? 32 : 100, spine = [], ts = [];
  for (let i = 0; i <= steps; i++) { const t = t0 + (1 - t0) * i / steps; ts.push(t); spine.push(spineAt(t)); }
  // at the join the trunk is as thick as the modelled foot there, easing into the smooth girth above
  const raw = shape.girth_raw || shape.girth;
  // (the outer strands: r85), easing into the smooth girth above; below the join it narrows to stay inside
  const rJoin = cut ? interp(raw, tCut, 2) : 0;
  const rad = (i) => {
    const gth = girth(ts[i]) * (i === steps ? 0.7 : 1);
    if (!cut) return gth;
    const y = P0(ts[i])[1];
    if (y < cut) return rJoin * mix(0.7, 1, smooth01(1 - (cut - y) / (0.1 * H0)));
    return mix(Math.max(rJoin, gth), gth, smooth01((y - cut) / (0.15 * H0)));
  };
  tube(trunk, spine, lod ? 10 : 30, rad, { disp, twist: B.twist, vScale, cap: true });

  // ---- crown branches: the measured routes, grown from inside the (bent) trunk
  const routes = shape.branches;
  const count = config.branches ? Math.round(clip(config.branches, 4, 80)) : routes.length;
  // where each route meets the trunk: the spine point nearest its first point
  const near = (q) => { let bt = 1, bd = 1e9; for (let i = 0; i <= 200; i++) { const t = 0.4 + 0.6 * i / 200, d = Math.hypot(...sub(P0(t), q)); if (d < bd) { bd = d; bt = t; } } return bt; };
  const tips = [];
  for (let k = 0; k < count; k++) {
    const g = fork(seed, 7000 + k);
    let b, yaw = 0, sc = 1, dt = 0;
    if (exact && k < routes.length) b = routes[k];
    else {
      b = routes[Math.floor(g() * routes.length) % routes.length];
      yaw = g(-0.45, 0.45); sc = g(0.85, 1.15); dt = g(-0.05, 0.02);
    }
    const base = P0(b.t), q = b.route.map((d) => add(base, d));        // the route as modelled
    const ta = b.attach ?? (b.attach = near(q[0]));
    const tb = clip(ta + dt, tCut + 0.05, 1), root = spineAt(tb), from = P0(ta);
    // the modelled route relative to its root on the spine, turned and stretched, on the new root
    const pts = [root, ...q.map((p, i) => add(root, mul(rotY(sub(p, from), yaw * (i / (q.length - 1)) ** 0.7), sc)))];
    const path = smoothPath(pts, lod ? 1 : 2);
    const r0 = Math.max(b.r0, 0.0045 * H0), r1 = Math.max(Math.min(b.r1, r0 * 0.8), 0.0022 * H0), L = path.length - 1;
    const inside = Math.max(1, Math.round(L / (pts.length - 1)));      // the first span runs inside the trunk
    tube(limbs, path, lod ? 4 : 6, (i) => i < inside ? r0 * 1.6 : mix(r0 * 1.15, r1, pow((i - inside) / (L - inside), 0.8)),
      { disp, twist: B.twist * 0.5, vScale: vScale * 0.6, color: [1.35, 1.2, 1.05], colorTip: [2.0, 1.75, 1.45], cap: true });
    tips.push({ path: [...path.slice(inside)].reverse(), base: root });   // base: where it grows out of the spine
  }

  // ---- claw roots: out from the flare and down into the ground; upwind ones reach furthest
  const rootsM = cut ? [] : shape.roots;   // with a cut the modelled roots are drawn instead
  const foot = M0[0];
  for (let k = 0; k < rootsM.length; k++) {
    const g = fork(seed, 9000 + k), R = rootsM[k];
    const az = R.az + (exact ? 0 : g(-0.25, 0.25)), reach = R.reach * (exact ? 1 : g(0.85, 1.15));
    const dir = [Math.cos(az), 0, Math.sin(az)], side = [-dir[2], 0, dir[0]];
    const gf = girth(0.02), n = lod ? 6 : 14, pts = [];
    const lift = mix(0.07, 0.16, clip(reach / 0.5)) * H0, wob = fork(seed ^ 0x5bd1, k);
    for (let j = 0; j <= n; j++) {
      const f = j / n, out = gf * 0.55 + (reach - gf * 0.55) * pow(f, 0.9);
      const y = lift * pow(1 - f, 1.7) - 0.01 * H0 * f * f;
      pts.push(add(add(foot, mul(dir, out)), add([0, y, 0], mul(side, 0.05 * reach * Math.sin(f * 6 + k) * f + (j && j < n ? wob(-1, 1) * 0.004 * H0 : 0)))));
    }
    const r0 = clip(R.r0, 0.006 * H0, 0.024 * H0) * 1.2;
    tube(roots, smoothPath(pts, lod ? 1 : 2), lod ? 5 : 8, (i, s) => r0 * (0.12 + 0.88 * pow(Math.max(0, 1 - s / (reach * 1.05)), 1.2)),
      { disp, twist: B.twist * 0.3, vScale: vScale * 0.8, color: [0.92, 0.9, 0.88], cap: true });
  }

  const meshes = [trunk, limbs, roots].filter((m) => m.idx.length);
  let tri = 0;
  for (const m of meshes) {
    if (disp) renormal(m);
    for (let j = 0; j < m.p.length; j++) m.p[j] *= scale;
    m.p = Float32Array.from(m.p); m.n = Float32Array.from(m.n); m.uv = Float32Array.from(m.uv); m.rgb = Float32Array.from(m.rgb);
    m.idx = (m.p.length / 3 > 65535 ? Uint32Array : Uint16Array).from(m.idx);
    tri += m.idx.length / 3;
  }
  return { meshes, tips, scale, tri, config, attach: { height: H0, tips } };
}
