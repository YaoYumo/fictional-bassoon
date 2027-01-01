// Shared geometry kit for Vesper's procedural plants. The conventions are the
// copper-coil generator's (Vesper_Viewer_03, "Vesper • Copper coil"): geometry
// is authored in centimetres, Y up, then scaled to metres; every mesh is
// {name, mat, p, n, uv, rgb, idx}; materials come in four classes so one
// rasterizer, one GLB writer and one instanced renderer can take any species:
//   0 lamina (thin, translucent, glossy) · 1 heart / bark · 2 fibrous roots · 3 condensation
export const { cos: C, sin: S, sqrt, PI, abs, max, min, exp, pow, atan2, floor } = Math;
export const TAU = 2 * PI, Y = [0, 1, 0];
export const clip = (t, a = 0, b = 1) => min(b, max(t, a));
export const mix = (a, b, t) => a + (b - a) * t;
export function smooth(a, b, x) { const t = clip((x - a) / (b - a)); return t * t * (3 - 2 * t); }
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const at = (a, b, t) => add(a, mul(b, t));
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const unit = (a) => mul(a, 1 / (sqrt(dot(a, a)) || 1));
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const lerp3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
export const rad = (t) => [C(t), 0, S(t)], side = (t) => [S(t), 0, -C(t)];

// The copper coil's generator: a seeded stream of numbers in [a, b).
export function rng(s) {
  return (a = 0, b = 1) => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return mix(a, b, ((t ^ t >>> 14) >>> 0) / 4294967296);
  };
}
// a stream of its own for each part, so changing one part never reshuffles another
export const fork = (seed, k) => rng(seed ^ Math.imul(k + 1, 16777619));

export function mesh(name, mat) { return { name, mat, p: [], n: [], uv: [], rgb: [], idx: [] }; }
export function vert(m, p, n, u, v, c) { m.p.push(p[0], p[1], p[2]); m.n.push(n[0], n[1], n[2]); m.uv.push(u, v); m.rgb.push(c[0], c[1], c[2]); }
export function quad(m, a, b, c, d) { m.idx.push(a, b, d, d, b, c); }

// A noisy ellipsoid; `base` is an optional basis [X, Y, Z].
export function sphere(m, o, axes, w, h, col, noise = 0, phase = 0, base = null) {
  const start = m.p.length / 3, B = base || [[1, 0, 0], Y, [0, 0, 1]];
  const trans = (v) => add(mul(B[0], v[0]), add(mul(B[1], v[1]), mul(B[2], v[2])));
  for (let j = 0; j <= h; j++) {
    const b = (j / h - 0.5) * PI, y = S(b);
    for (let i = 0; i <= w; i++) {
      const a = TAU * i / w, x = C(b) * C(a), z = C(b) * S(a);
      const q = 1 + noise * (0.54 * S(5 * a + phase + 2 * y) * C(b) ** 2 + 0.28 * C(7 * y + phase + 2 * x) + 0.17 * S(11 * x + 7 * z + phase));
      const n = unit(trans([x / axes[0], y / axes[1], z / axes[2]])), p = add(o, mul(trans([x * axes[0], y * axes[1], z * axes[2]]), q));
      const k = start + j * (w + 1) + i;
      vert(m, p, n, i / w, j / h, mul(col, noise ? clip((0.77 + 0.17 * y) * (1 + 2.25 * (q - 1)), 0.35, 1.3) : 1));
      if (j < h && i < w) { if (j > 0) m.idx.push(k, k + w + 1, k + 1); if (j < h - 1) m.idx.push(k + 1, k + w + 1, k + w + 2); }
    }
  }
}

// A tapering tube along `points` (the coil's rootlets). `radius(t)` may replace the taper.
export function twig(m, points, r0, n, col, radius = null, shade = null) {
  const start = m.p.length / 3, h = points.length - 1;
  let e = [0, 1, 0];
  for (let i = 0; i <= h; i++) {
    const t = i / h, L = unit(sub(points[min(i + 1, h)], points[max(0, i - 1)]));
    if (abs(dot(e, L)) > 0.995) e = [1, 0, 0];
    const V = unit(cross(L, e)); e = cross(V, L);
    const r = radius ? radius(t, i) : r0 * (0.034 + pow(1 - t, 1.12)) * (1 + 0.06 * S(i * 1.6));
    for (let j = 0; j <= n; j++) {
      const ang = j * TAU / n, N = at(mul(e, C(ang)), V, S(ang));
      vert(m, at(points[i], N, r), N, j / n, t, shade ? shade(t, j / n) : mul(col, 0.58 + 0.42 * t));
      const k = start + i * (n + 1) + j; if (i < h && j < n) quad(m, k, k + 1, k + n + 2, k + n + 1);
    }
  }
}

// A sheet over a (cols+1) x (rows+1) grid of points, two-sided with a hair of
// thickness so it reads from either face. at(i, j) -> {p, c}; i across, j along.
export function sheet(m, cols, rows, sample, thick = 0.02) {
  const P = [], Cc = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) { const s = sample(i / cols, j / rows); P.push(s.p); Cc.push(s.c); }
  const id = (i, j) => j * (cols + 1) + i;
  const N = P.map((_, k) => {
    const i = k % (cols + 1), j = floor(k / (cols + 1));
    const du = sub(P[id(min(cols, i + 1), j)], P[id(max(0, i - 1), j)]), dv = sub(P[id(i, min(rows, j + 1))], P[id(i, max(0, j - 1))]);
    return unit(cross(du, dv));
  });
  for (const face of [1, -1]) {
    const start = m.p.length / 3;
    for (let k = 0; k < P.length; k++) {
      const i = k % (cols + 1), j = floor(k / (cols + 1)), n = mul(N[k], face);
      vert(m, at(P[k], n, thick * 0.5), n, i / cols, j / rows, face > 0 ? Cc[k] : mul(Cc[k], 0.82));
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const a = start + id(i, j), b = start + id(i + 1, j), c = start + id(i + 1, j + 1), d = start + id(i, j + 1);
      if (face > 0) quad(m, a, b, c, d); else quad(m, a, d, c, b);
    }
  }
}

// Scale to `target` cm tall, then to metres; typed arrays, bounds and a triangle count.
export function finish(M, target, extra = {}) {
  M = M.filter((m) => m.idx.length);
  let high = -Infinity, low = Infinity;
  for (const m of M) for (let k = 1; k < m.p.length; k += 3) { high = max(high, m.p[k]); low = min(low, m.p[k]); }
  const fac = target / max(1e-6, high), bounds = [1, 1, 1, -1, -1, -1];
  let tri = 0;
  for (const m of M) {
    tri += m.idx.length / 3;
    for (let j = 0; j < m.p.length; j++) { const x = m.p[j] *= fac * 0.01, k = j % 3; bounds[k] = min(bounds[k], x); bounds[k + 3] = max(bounds[k + 3], x); }
    for (const key of ['p', 'n', 'rgb', 'uv']) m[key] = Float32Array.from(m[key]);
    m.idx = (m.p.length / 3 > 65535 ? Uint32Array : Uint16Array).from(m.idx);
  }
  return { M, bounds, tri, target, scale: fac * 0.01, ...extra };   // scale: authored cm -> output m
}

// Dew: small flattened beads in a local frame [W across, U normal, A along].
export function bead(m, p, r, basis, lod) {
  sphere(m, p, [r, r * 0.76, r * 1.14], lod ? 5 : 8, lod ? 3 : 5, [0.88, 0.79, 0.54], 0, 0, basis);
}

// Cubic Bezier through four points.
export function bezier(a, b, c, d, t) {
  const k = 1 - t;
  return add(add(mul(a, k * k * k), mul(b, 3 * k * k * t)), add(mul(c, 3 * k * t * t), mul(d, t * t * t)));
}

// ---- keeping parts from passing through each other
// A part is a handful of triangles (a coarse proxy of a leaf, a fan, a pod). `fits` says whether a
// new one would cut through any part already added (an edge of one crossing a face of the other);
// parts that only touch or lie side by side pass. A spatial hash keeps it local.
function segTri(p, q, a, b, c) {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
  const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
  if (abs(det) < 1e-12) return false;
  const f = 1 / det, s = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const u = f * (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]); if (u < 0 || u > 1) return false;
  const qq = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
  const v = f * (d[0] * qq[0] + d[1] * qq[1] + d[2] * qq[2]); if (v < 0 || u + v > 1) return false;
  const t = f * (e2[0] * qq[0] + e2[1] * qq[1] + e2[2] * qq[2]);
  return t > 1e-4 && t < 1 - 1e-4;
}
function triBox(t) { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const p of t) for (let k = 0; k < 3; k++) { b[k] = min(b[k], p[k]); b[k + 3] = max(b[k + 3], p[k]); } return b; }
const boxHit = (a, b) => a[0] <= b[3] && b[0] <= a[3] && a[1] <= b[4] && b[1] <= a[4] && a[2] <= b[5] && b[2] <= a[5];
function triTri(A, B) {
  for (let i = 0; i < 3; i++) { if (segTri(A[i], A[(i + 1) % 3], B[0], B[1], B[2])) return true; if (segTri(B[i], B[(i + 1) % 3], A[0], A[1], A[2])) return true; }
  return false;
}
export class Crowd {
  constructor(cell) { this.cell = cell; this.map = new Map(); this.parts = []; }
  keys(box) {
    const c = this.cell, out = [];
    for (let x = floor(box[0] / c); x <= floor(box[3] / c); x++) for (let y = floor(box[1] / c); y <= floor(box[4] / c); y++) for (let z = floor(box[2] / c); z <= floor(box[5] / c); z++) out.push(x + ',' + y + ',' + z);
    return out;
  }
  prep(tris) { const tb = tris.map(triBox), box = tb.reduce((a, b) => [min(a[0], b[0]), min(a[1], b[1]), min(a[2], b[2]), max(a[3], b[3]), max(a[4], b[4]), max(a[5], b[5])]); return { tris, tb, box }; }
  fits(tris, ignore = -1) {
    const P = this.prep(tris), seen = new Set();
    for (const k of this.keys(P.box)) for (const id of this.map.get(k) || []) {
      if (seen.has(id) || id === ignore) continue; seen.add(id);
      const Q = this.parts[id]; if (!boxHit(P.box, Q.box)) continue;
      for (let i = 0; i < P.tris.length; i++) for (let j = 0; j < Q.tris.length; j++) if (boxHit(P.tb[i], Q.tb[j]) && triTri(P.tris[i], Q.tris[j])) return false;
    }
    return true;
  }
  add(tris) {
    const P = this.prep(tris), id = this.parts.length; this.parts.push(P);
    for (const k of this.keys(P.box)) { if (!this.map.has(k)) this.map.set(k, []); this.map.get(k).push(id); }
    return id;
  }
}
// the triangles of a (cols x rows) grid of points, row by row
export function gridTris(P, cols, rows) {
  const out = [];
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
    const a = P[j * cols + i], b = P[j * cols + i + 1], c = P[(j + 1) * cols + i], d = P[(j + 1) * cols + i + 1];
    out.push([a, b, d], [a, d, c]);
  }
  return out;
}
