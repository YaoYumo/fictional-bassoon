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
