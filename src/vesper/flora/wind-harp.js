// 风梳木 · Wind Harp (Flora 02 — 迎风坡 · 雾林, 3–5 m).
// "扭束状树干向下分成抓根，叶膜沿脉分裂成窄条，减小迎风面积。" A trunk of
// strands twisted into a rope, unbraiding at the foot into claw roots that
// reach furthest upwind; a one-sided crown that the prevailing wind combs
// downwind (+x); copper veins carrying translucent teal membranes torn into
// strips along the veins. 0.17 g lets the long limbs carry themselves.
// Geometry authored in cm, Y up, downwind +x; see kit.js for the conventions.
import {
  C, S, PI, TAU, Y, abs, add, at, bead, bezier, clip, cross, dot, finish, fork, lerp3, max, min, mix, mul, pow,
  rad, rng, sheet, smooth, sub, twig, unit, mesh, exp,
} from './kit.js';
import { ASSET_DIR, placeLeaves, defaults as assetDefaults } from './wind-harp-asset.js';
import { makeTrunk, FOOT } from './wind-harp-trunk.js';

export const mats = [['Membrane • lamina', 0.05, 0.38], ['Rope bark', 0, 0.62], ['Claw roots', 0, 0.74], ['Condensation', 0.22, 0.125]];

const BARK = [0.205, 0.125, 0.072], COPPER = [0.62, 0.38, 0.15], MEMBRANE = [0.105, 0.30, 0.235], TIPS = [0.25, 0.42, 0.27];

export function make(opts = {}) {
  const config = Object.assign({ seed: 4410, height: 4, wind: 0.7, humidity: 70, roots: true, dew: true, lod: 0 }, opts);
  if (config.fronds > 36) config.fronds = Math.round(config.fronds / 3);   // the asset version counts single leaves
  const { height, wind, humidity, roots, dew, lod } = config;
  const seed = config.seed >>> 0, r = rng(seed), wet = clip(humidity / 100);
  const H = clip(height, 2.5, 5.5) * 100;
  const lean = 0.55 + 0.55 * clip(wind);
  // the spine: up, a little against the wind, then over into it
  const lateral = r(-0.06, 0.06) * H;
  const P0 = [0, 0, 0], P1 = [-0.10 * H * lean * r(0.6, 1.3), 0.40 * H, lateral * 0.5];
  const P2 = [-0.08 * H * r(0.4, 1.2), 0.86 * H, lateral], P3 = [0.20 * H * lean, 0.98 * H, lateral * 1.4];
  const spine = (t) => bezier(P0, P1, P2, P3, t);
  const tangent = (t) => unit(sub(spine(min(1, t + 0.002)), spine(max(0, t - 0.002))));
  const rb = H * r(0.042, 0.052);
  const girth = (t) => rb * (0.40 + 0.60 * pow(1 - t, 1.5)) + rb * 2.1 * exp(-t * 11);

  const bark = mesh('Trunk', 1), veins = mesh('Veins', 1), claws = mesh('Roots', 2), drops = mesh('Dew', 3);
  const leaves = [];

  // ---- the rope: strands twisted about the spine, a core to close the gaps
  const K = lod ? 5 : Math.floor(r(5, 8)), turns = r(1.4, 2.4), steps = lod ? 16 : 44, sides = lod ? 4 : 7;
  // a frame carried along the spine
  const frames = [];
  let e = [0, 0, 1];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, T = tangent(t);
    let v = cross(T, e); if (dot(v, v) < 1e-6) v = cross(T, [1, 0, 0]);
    v = unit(v); e = cross(v, T);
    frames.push({ t, P: spine(t), T, E: e, V: v });
  }
  const strandPath = (k, phase, reach = 0.6) => frames.map(({ t, P, E, V }) => {
    const th = phase + turns * TAU * t, rr = girth(t) * reach * (1 + 0.08 * S(9 * t + k));
    return add(P, add(mul(E, C(th) * rr), mul(V, S(th) * rr)));
  });
  twig(bark, frames.map((f) => f.P), 0, sides, BARK, (t) => girth(t) * 0.72, (t, u) => mul(BARK, 0.55 + 0.25 * t + 0.1 * S(u * TAU * 3)));
  const strandPhase = [];
  for (let k = 0; k < K; k++) {
    const phase = (k / K) * TAU + r(-0.2, 0.2); strandPhase.push(phase);
    const tint = r(0.75, 1.15);
    twig(bark, strandPath(k, phase), 0, sides, BARK, (t) => girth(t) * r(0.40, 0.46) * (1 - 0.15 * t),
      (t, u) => { const hi = pow(clip(S(u * TAU) * 0.5 + 0.5), 6); return lerp3(mul(BARK, tint * (0.7 + 0.3 * t)), COPPER, 0.45 * hi); });
  }

  // ---- claw roots: the strands unbraid at the foot; the upwind ones reach furthest
  if (roots) {
    const g = fork(seed, 101), count = K + (lod ? 3 : Math.floor(g(4, 8)));
    for (let k = 0; k < count; k++) {
      const phi = k < K ? strandPhase[k] + 0.6 : g(0, TAU), dir = rad(phi);
      const upwind = max(0, -dir[0]), L = H * g(0.14, 0.26) * (1 + 0.6 * upwind);
      const r0 = girth(0.02) * g(0.32, 0.45), lift = H * g(0.05, 0.09), n = lod ? 7 : 16, pts = [];
      for (let j = 0; j <= n; j++) {
        const s = j / n, wob = 0.06 * L * S(s * 7 + k) * s;
        pts.push(add(add(mul(dir, r0 * 1.2 + L * pow(s, 0.85)), mul([dir[2], 0, -dir[0]], wob)),
          [0, lift * pow(1 - s, 1.6) - H * 0.025 * s * s + (j && j < n ? g(-1, 1) * H * 0.004 : 0), 0]));
      }
      twig(claws, pts, r0, lod ? 4 : 6, BARK, (t) => r0 * (0.10 + 0.9 * pow(1 - t, 1.3)), (t) => mul(BARK, 0.6 + 0.3 * t));
      if (!lod) for (let b = 0; b < 2; b++) {
        const from = pts[Math.floor(g(5, n - 2))], d2 = unit(add(dir, [g(-0.9, 0.9), -0.15, g(-0.9, 0.9)])), q = [from];
        for (let j = 1; j <= 6; j++) q.push(add(at(q[j - 1], d2, L * 0.06), [g(-1, 1) * 2, -g(0, 1.2), g(-1, 1) * 2]));
        twig(claws, q, r0 * 0.28, 4, BARK);
      }
    }
  }

  // ---- the crown: fronds from the arched head, combed downwind
  const F = config.fronds || (lod ? 14 : Math.floor(r(26, 38)));
  const reachBase = H * r(0.62, 0.80) * (0.75 + 0.35 * clip(wind));
  for (let i = 0; i < F; i++) {
    const g = fork(seed, 1000 + i), dd = fork(seed, 3000 + i);
    const ta = mix(0.80, 1.0, pow(g(), 0.6)), base = spine(ta), Ta = tangent(ta);
    // fan the fronds sideways and a few to the back of the head
    const spread = (i / max(1, F - 1) - 0.5) * 2 + g(-0.15, 0.15), back = g() < 0.18 ? 1 : 0;
    const side = [0, 0, 1], down = [1, 0, 0];
    const reach = reachBase * g(0.65, 1.15) * (1 - 0.25 * abs(spread));
    const p0 = at(base, Ta, g(-0.5, 0.5) * rb);
    const p1 = add(p0, add(mul(Y, H * g(0.10, 0.18)), add(mul(down, H * (back ? -0.08 : 0.06)), mul(side, spread * H * 0.06))));
    const p2 = add(p0, add(mul(Y, H * g(0.08, 0.15)), add(mul(down, reach * 0.5), mul(side, spread * reach * 0.42))));
    const p3 = add(p0, add(mul(Y, -H * g(0.30, 0.55) * (1 - 0.35 * abs(spread))), add(mul(down, reach), mul(side, spread * reach * 0.5))));
    const rib = (s) => bezier(p0, p1, p2, p3, s);
    const ribT = (s) => unit(sub(rib(min(1, s + 0.003)), rib(max(0, s - 0.003))));
    const ribSteps = lod ? 8 : 22, ribPts = [];
    for (let j = 0; j <= ribSteps; j++) ribPts.push(rib(j / ribSteps));
    twig(veins, ribPts, 0, lod ? 3 : 5, COPPER, (t) => H * 0.0028 * (1.15 - 0.85 * t), (t) => mul(COPPER, 0.75 + 0.3 * t));
    // the membrane, split along its veins into strips that hang and part toward the tip
    const L = mesh('Frond_' + String(i + 1).padStart(2, '0'), 0); L.tex = 2;
    const strips = lod ? 3 : Math.floor(g(4, 8)), width = H * g(0.026, 0.038), gap = width * g(0.03, 0.10);
    const tint = g(0.85, 1.12), twist = g(-0.6, 0.6);
    for (let k = 0; k < strips; k++) {
      const off = (k - (strips - 1) / 2) * (width + gap), end = k === 0 || k === strips - 1 ? g(0.72, 0.96) : g(0.85, 1.0), w = width * g(0.75, 1.1);
      const sag = H * g(0.02, 0.06) * (1 + abs(off) / width * 0.5);
      sheet(L, lod ? 1 : 2, lod ? 6 : 16, (u, v) => {
        const s = mix(0.12, end, v), P = rib(s), T = ribT(s);
        let W = cross(T, Y); if (dot(W, W) < 1e-4) W = [0, 0, 1]; W = unit(W);
        const th = twist * v + 0.25 * S(v * 5 + i), N = cross(W, T), Wr = add(mul(W, C(th)), mul(N, S(th)));
        // strips taper and fray toward a torn end
        const taper = (1 - 0.65 * smooth(0.55, 1, v)) * (0.6 + 0.4 * smooth(0, 0.15, v));
        const across = off * (0.35 + 0.65 * smooth(0.0, 0.35, v)) * (1 + 0.5 * v) + (u - 0.5) * w * taper + S(v * 13 + k) * w * 0.05 * v;
        const p = add(at(P, Wr, across), [0, -sag * v * v - abs(across) * 0.1 * v, 0]);
        const rim = pow(abs(u - 0.5) * 2, 5), tip = smooth(0.5, 1, v);
        const c = lerp3(lerp3(mul(MEMBRANE, tint), TIPS, tip * 0.7), COPPER, 0.55 * rim);
        return { p, c: c.map((x) => clip(x)) };
      }, H * 0.0012);
      if (dew && wet > 0.1 && !lod) {
        const n = Math.floor(5 * wet * dd(0.5, 1.5));
        for (let j = 0; j < n; j++) {
          const s = mix(0.3, end, dd(0.4, 1)), P = add(rib(s), [0, -sag * 0.8, 0]), T = ribT(s);
          const Wd = unit(cross(T, Y));
          const rr = H * dd(0.0014, 0.0032);
          bead(drops, at(add(P, mul(Wd, off)), [0, -1, 0], rr * 1.6), rr, [Wd, [0, 1, 0], T], lod);
        }
      }
    }
    leaves.push(L);
  }
  const out = finish([...leaves, bark, veins, claws, drops], H, { N: F, config });
  return out;
}

// The viewer shows the hand-made version (trunk + procedurally hung leaves, wind-harp-asset.js)
// when design/vesper/flora/windHarp/ is there; make() above is the fallback and the game's LOD source.
export const species = {
  id: 'windHarp', zh: '风梳木', en: 'Wind Harp',
  defaults: { ...assetDefaults },
  seeds: [4410, 77, 902, 3141, 515, 2024],
  params: [
    { key: 'height', zh: '株高 (m)', min: 3, max: 5, step: 0.1 },
    { key: 'bend', zh: '主干弯曲', min: 0, max: 2, step: 0.05, note: '1 = 原模型的弯曲；0 = 笔直' },
    { key: 'branches', zh: '冠状分支数量', min: 0, max: 80, step: 1, note: '0 = 原模型的分支（种子 4410 完全按原模型）' },
    { key: 'wind', zh: '常年风力', min: 0, max: 1, step: 0.05, note: '叶片顺风飘出的程度和方向集中度' },
    { key: 'gust', zh: '当下风向 (°)', min: -180, max: 180, step: 5, note: '相对常年风向；悬垂叶尖指向当下风向，与主干弯向相反时说明风已转向' },
    { key: 'humidity', zh: '雾量', min: 0, max: 100, note: '雾多叶片更密、更长、更润' },
    { key: 'fronds', zh: '叶片数量', min: 0, max: 200, step: 5, note: '0 = 随种子' },
    { key: 'forms', zh: '羽状叶比例', min: 0, max: 1, step: 0.05, note: '单条带状叶与羽状叶（中脉 + 两侧小叶，三分之一卷曲下垂）的混合；0 = 全部带状' },
  ],
  asset: { dir: ASSET_DIR, place: placeLeaves, trunk: makeTrunk, foot: FOOT },
  make, mats,
};
