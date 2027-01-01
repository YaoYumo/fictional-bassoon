// 风梳木 from the hand-made assets (design/vesper/flora/windHarp/): the trunk as modelled, and
// leaves hung procedurally from its branch tips. Pure maths, no three.js: the viewer turns the
// placements into an InstancedMesh, the tests can run it in Node.
//
// attach.json (tools/vesper/bake-flora-asset.py) lists the crown's branch tips in the trunk's own
// units (Y up, the model ~0.98 tall), each with a path from the tip back toward the trunk. The
// leaf card (leaf.glb) hangs from its origin: the blade runs down, and its tip swings out
// toward -x, so a yaw of PI sends it downwind (+x, the way the crown leans).
import { rng, fork, clip, mix, pow, Crowd, gridTris } from './kit.js';

export const ASSET_DIR = 'design/vesper/flora/windHarp/';

// wind: the prevailing wind the trunk grew in; gust: where today's wind blows, in degrees from it.
// "弯曲主干记录常年风向，悬垂叶尖显示当下风向" -- when the two disagree, the wind has turned.
// bend, branches: the generated trunk (wind-harp-trunk.js); model: the modelled trunk instead, to compare.
// form: one leaf form for the whole tree (风梳木叶片.png): 1 single straps, 2 pinnate (a midrib with
// strap leaflets), 3 weeping (the midrib hooked over, the leaflets hanging); 0 = by the seed.
export const defaults = { seed: 4410, height: 4, bend: 1, branches: 0, wind: 0.7, gust: 0, humidity: 70, fronds: 0, form: 0, model: false, lod: 0 };
export const FORMS = ['strap', 'pinnate', 'weep'];
export function formOf(config) {
  const f = Math.round(config.form || 0);
  if (f >= 1 && f <= 3) return FORMS[f - 1];
  const x = fork(config.seed >>> 0, 7080)();        // the six preset seeds: two of each, 4410 (the model) straps
  return x < 0.45 ? 'strap' : x < 0.8 ? 'pinnate' : 'weep';
}

// the strap card's own axes (leaf.glb extras.axes): base -> tip, across, and the face that looks up
export const LEAF_AXES = { along: [-0.80263, -0.59462, 0.04715], across: [-0.34093, 0.39245, -0.85426], normal: [-0.48945, 0.70172, 0.51771] };

// point and direction `d` model units back along a tip's path
function along(path, d) {
  let left = d;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (left <= seg || i === path.length - 1) {
      const t = seg > 0 ? clip(left / seg) : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
    left -= seg;
  }
  return path[0].slice();
}

// quaternion helpers, [x, y, z, w]
const qAxis = (ax, a) => { const s = Math.sin(a / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(a / 2)]; };
const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// the rotation taking the card's axes (T0, W0, N0) onto (T, W, N), as a quaternion
function qBasis(A, T, W, N) {
  const T0 = A.along, W0 = A.across, N0 = A.normal;
  const m = (i, j) => T[i] * T0[j] + W[i] * W0[j] + N[i] * N0[j];
  const m00 = m(0, 0), m11 = m(1, 1), m22 = m(2, 2), tr = m00 + m11 + m22;
  let q;
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); q = [(m(2, 1) - m(1, 2)) * s, (m(0, 2) - m(2, 0)) * s, (m(1, 0) - m(0, 1)) * s, 0.25 / s]; }
  else if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); q = [0.25 * s, (m(0, 1) + m(1, 0)) / s, (m(0, 2) + m(2, 0)) / s, (m(2, 1) - m(1, 2)) / s]; }
  else if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); q = [(m(0, 1) + m(1, 0)) / s, 0.25 * s, (m(1, 2) + m(2, 1)) / s, (m(0, 2) - m(2, 0)) / s]; }
  else { const s = 2 * Math.sqrt(1 + m22 - m00 - m11); q = [(m(0, 2) + m(2, 0)) / s, (m(1, 2) + m(2, 1)) / s, 0.25 * s, (m(1, 0) - m(0, 1)) / s]; }
  return unit(q);
}

// [T W N] diag(sa, sw, sn) [T0 W0 N0]^T, then the translation: a 4x4, column-major (three's order)
function basisMatrix(A, T, W, N, sa, sw, sn, p) {
  const T0 = A.along, W0 = A.across, N0 = A.normal, out = new Array(16).fill(0);
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) out[c * 4 + r] = T[r] * sa * T0[c] + W[r] * sw * W0[c] + N[r] * sn * N0[c];
  out[12] = p[0]; out[13] = p[1]; out[14] = p[2]; out[15] = 1;
  return out;
}

// the card's proxy (leaf.glb extras.proxy) through a 4x4
function proxyTris(PX, m) {
  const pts = [];
  for (let i = 0; i < PX.cols * PX.rows; i++) {
    const x = PX.p[i * 3], y = PX.p[i * 3 + 1], z = PX.p[i * 3 + 2];
    pts.push([0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]));
  }
  return gridTris(pts, PX.cols, PX.rows);
}
// position, quaternion and per-axis scale -> a 4x4, column-major
function compose(p, q, sv) {
  const [x, y, z, w] = q, m = [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    p[0], p[1], p[2], 1];
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) m[c * 4 + r] *= sv[c];
  return m;
}

// A pinnate frond from its base P0 (m), out along h (horizontal), `len` m long: the midrib arches up and
// over (weeping: hooked right over), strap leaflets in pairs along it, angled forward, drooping.
function pinnate(P0, h, len, weep, wind, g, axes, leafLength, crowd, proxy) {
  const e0 = weep ? g(0.55, 0.95) : g(0.05, 0.45), k = (weep ? g(2.1, 2.9) : g(0.7, 1.25)) + 0.35 * wind;
  const steps = 14, ds = len / steps, pts = [P0.slice()], tans = [];
  let P = P0.slice();
  for (let i = 0; i <= steps; i++) {
    const e = e0 - k * (i / steps), T = [h[0] * Math.cos(e), Math.sin(e), h[2] * Math.cos(e)];
    tans.push(T);
    if (i < steps) { P = P.map((x, j) => x + T[j] * ds); pts.push(P.slice()); }
  }
  const at = (s) => { const x = clip(s) * steps, i = Math.min(steps - 1, Math.floor(x)), f = x - i; return [pts[i].map((v, j) => v + (pts[i + 1][j] - v) * f), unit(tans[i].map((v, j) => v + (tans[i + 1][j] - v) * f))]; };
  const leaflets = [], pairs = Math.round(g(7, 11)), Yd = [0, -1, 0];
  for (let i = 0; i < pairs; i++) {
    const s = mix(0.1, 0.97, i / (pairs - 1)) + g(-0.015, 0.015), [Pr, Tr] = at(s);
    const B = unit(crs(Tr, [0, 1, 0])), U = crs(B, Tr);
    // longest low on the midrib, short at its tip
    const lf = len * (weep ? 0.5 : 0.42) * (0.3 + 0.7 * Math.sin(Math.PI * (0.18 + 0.82 * s) * 0.92)) ;
    for (const side of [1, -1]) {
      const al0 = g(0.5, 0.9), drop0 = weep ? g(1.0, 1.8) : g(0.15, 0.5), tw0 = g(-0.45, 0.45) + side * 0.2, sa0 = lf * g(0.85, 1.12) / leafLength, nw = g(0.32, 0.45);
      // not through another leaflet: swung further forward or back, drooping more, a little shorter; else left out
      for (let t = 0; t < 6; t++) {
        const al = al0 + (t % 2 ? -1 : 1) * 0.12 * Math.ceil(t / 2), drop = drop0 + 0.15 * t;
        const T = unit([0, 1, 2].map((j) => Tr[j] * Math.cos(al) + B[j] * side * Math.sin(al) + Yd[j] * drop + h[j] * 0.15 * wind));
        // the leaflet's face up, twisted a little along the midrib
        let N = unit(U.map((v, j) => v - T[j] * dot(U, T)));
        const W0 = crs(T, N);
        N = unit(N.map((v, j) => v * Math.cos(tw0) + W0[j] * Math.sin(tw0)));
        // scaled along the card's own axes: a narrow strap, as in the atlas
        const Wv = crs(T, N), sa = sa0 * Math.pow(0.94, t), sw = sa * nw, sn = sa * 0.6;
        const m = basisMatrix(axes, T, Wv, N, sa, sw, sn, Pr);
        const tris = crowd && proxy ? proxyTris(proxy, m) : null;
        if (tris && !crowd.fits(tris)) continue;
        if (tris) crowd.add(tris);
        leaflets.push({ p: Pr, q: qBasis(axes, T, Wv, N), s: sa, m });
        break;
      }
    }
  }
  return { rachis: { pts, r0: 0.011 * len, r1: 0.0025 * len }, leaflets };
}

/**
 * Leaf placements for one tree.
 * @param attach  parsed attach.json
 * @param opts    { seed, height (m), wind 0..1, humidity 0..100, fronds (0 = by seed) }
 * @param leafLength  arc length of the leaf card in its own units (leaf.glb extras.length)
 * @param axes  the card's axes (leaf.glb extras.axes), for the leaflets of the pinnate fronds
 * @param proxy  the card's coarse surface (leaf.glb extras.proxy): with it, no leaf passes through another
 * @returns { scale, leaves: [{ p:[x,y,z] (m), q:[x,y,z,w], s, sv:[x,y,z] (per-axis scale) }] (the single straps),
 *   leaflets: [{ p, q, s, m }] (on the pinnate fronds; m the full matrix, narrowed across the card), rachis: [{ pts: [[x,y,z] m], r0, r1 }],
 *   forms: the form of each frond placed (the same for the whole tree), config }
 */
export function placeLeaves(attach, opts = {}, leafLength = 1.286, axes = LEAF_AXES, proxy = null) {
  const config = { ...defaults, ...opts };
  const seed = config.seed >>> 0, r = rng(seed), wind = clip(config.wind), wet = clip(config.humidity / 100);
  const H = clip(config.height, 2.5, 5.5), scale = H / attach.height;    // model units -> metres
  const tips = attach.tips;
  if (!tips?.length) return { scale, leaves: [], leaflets: [], rachis: [], forms: [], config };
  // how many: the seed, fuller where the fog is heavier
  const N = config.fronds ? Math.round(config.fronds) : Math.round(r(50, 72) * (0.75 + 0.45 * wet));
  // a tree keeps some tips bare, and some carry a tassel
  const weight = tips.map((_, i) => { const g = fork(seed, 500 + i); return g() < 0.15 ? 0 : pow(g(0.2, 1), 1.5); });
  const total = weight.reduce((a, b) => a + b, 0) || 1;
  const spread = mix(1.5, 0.45, wind);
  const gust = (config.gust || 0) * Math.PI / 180, across = [Math.sin(gust), 0, Math.cos(gust)];   // tilt about this: -y swings downwind                                 // how far round from downwind they may turn
  const leaves = [], leaflets = [], rachis = [], forms = [], crowd = proxy ? new Crowd(0.25 * H / 4) : null, form = formOf(config);
  for (let k = 0; k < N; k++) {
    const g = fork(seed, 2000 + k);
    let x = g() * total, i = 0;
    while (i < tips.length - 1 && (x -= weight[i]) > 0) i++;
    const path = tips[i].path;
    // a curtain off the arch: at the tips and back along the upper limbs
    const back = pow(g(), 1.3) * 0.38 * attach.height;
    const p = along(path, back);
    const yaw = Math.PI + gust + (g() - 0.5) * 2 * spread;
    const tilt = wind * g(0.1, 0.45) + g(-0.1, 0.1);                   // streamed out downwind
    const pitch = g(-0.18, 0.18);
    const q = qMul(qAxis(across, tilt), qMul(qAxis([1, 0, 0], pitch), qAxis([0, 1, 0], yaw)));
    // long strips as in the atlas: about half the tree, never down to the ground
    const y = p[1] * scale, drop = 0.62;                                 // metres of fall per metre of blade
    const len = Math.min(g(0.34, 0.58) * H * (0.9 + 0.2 * wet), Math.max(0.15 * H, (y - 0.1 * H) / drop));
    const sc = len / leafLength, f = form;
    if (f !== 'strap') {
      // its own stream, so the straps' draws stay as they were
      const fg = fork(seed, 7000 + k), h = [-Math.cos(yaw), 0, Math.sin(yaw)];   // where a strap's tip would swing
      const fr = pinnate(p.map((v) => v * scale), h, Math.min(len * (f === 'weep' ? 0.85 : 0.95), 0.2 * H + len * 0.5), f === 'weep', wind, fg, axes, leafLength, crowd, proxy);
      forms.push(f); rachis.push(fr.rachis); leaflets.push(...fr.leaflets);
      continue;
    }
    // stretched to hang: longer down than across, the strip narrower than the blade as modelled.
    // Not through another strap: swung round a little and streamed out further, a little shorter; else left out.
    const narrow = g(0.45, 0.6), P = p.map((v) => v * scale);
    for (let t = 0; t < 6; t++) {
      const k2 = Math.pow(0.95, t), q2 = t ? qMul(qAxis(across, tilt + 0.08 * t), qMul(qAxis([1, 0, 0], pitch), qAxis([0, 1, 0], yaw + (t % 2 ? -1 : 1) * 0.18 * Math.ceil(t / 2)))) : q;
      const sv = [sc * 0.85 * k2, sc * 1.2 * k2, sc * narrow * k2];
      const tris = crowd ? proxyTris(proxy, compose(P, q2, sv)) : null;
      if (tris && !crowd.fits(tris)) continue;
      if (tris) crowd.add(tris);
      forms.push(f); leaves.push({ p: P, q: q2, s: sc * k2, sv });
      break;
    }
  }
  return { scale, leaves, leaflets, rachis, forms, config };
}
