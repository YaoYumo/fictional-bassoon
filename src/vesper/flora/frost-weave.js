// 霜绒毯 · Frost Weave (Flora 04 — 环山雪缘 · 融水沟, 2–3 cm).
// "紫黑色小叶紧贴地面。深色叶面吸收日照，银色细毛留住水滴。匍匐茎沿着积雪
// 下缘的融水沟分枝。" Creeping wine-red stolons branching along a melt runnel
// (+x is downhill), a rosette of spoon-shaped purple-black leaves at every node
// and tip, each leaf edged with silver hairs. `melt` (0 dry .. 1 wet) is the
// reading the atlas teaches: dry old leaves grey and curled, wet ones wine-red.
// Geometry authored in cm, Y up; see kit.js for the conventions.
import { C, S, PI, TAU, Y, abs, add, at, bead, clip, cross, finish, fork, lerp3, max, mesh, min, mix, mul, pow, rng, sheet, smooth, sub, twig, unit } from './kit.js';

// the leaves take the matte class: under their felt they do not shine as the
// coil's cuticle does; only the silver hairs (class 0) catch the light
export const mats = [['Silver hairs', 0.04, 0.42], ['Leaf & stolon', 0, 0.62], ['Rootlets', 0, 0.7], ['Condensation', 0.22, 0.125]];

const LEAF = [0.028, 0.005, 0.020], WINE = [0.26, 0.012, 0.075], DRY = [0.36, 0.33, 0.34], SILVER = [0.86, 0.86, 0.90], STEM = [0.30, 0.050, 0.095];

export function make(opts = {}) {
  const config = Object.assign({ seed: 808, melt: 0.7, spread: 34, height: 2.5, hairs: true, dew: true, lod: 0 }, opts);
  const { lod, dew, hairs } = config, seed = config.seed >>> 0, r = rng(seed), melt = clip(config.melt);
  const spread = clip(config.spread, 12, 60);
  const stems = mesh('Stolons', 1), roots = mesh('Rootlets', 2), drops = mesh('Dew', 3), leaves = mesh('Rosettes', 1), fuzz = mesh('Hairs', 0);
  fuzz.tex = 2;    // the leaves keep the bark layer: felted, dark

  // ---- the stolon network: a few runners, mostly downhill, branching at nodes
  const nodes = [];
  const runners = lod ? 3 : Math.floor(r(3, 6));
  function run(from, heading, length, depth, g) {
    let p = from, a = heading;
    const pts = [p], step = g(1.6, 2.3), n = Math.max(2, Math.round(length / step));
    for (let i = 1; i <= n; i++) {
      a += g(-0.32, 0.32) + 0.06 * Math.sign(-a) * (depth === 0 ? 1 : 0);
      p = add(p, [C(a) * step, 0, S(a) * step]);
      pts.push(add(p, [0, 0.25 + 0.1 * S(i * 1.7), 0]));
      nodes.push({ p, a, tip: i === n, depth });
      if (depth < 2 && i < n && g() < (depth ? 0.25 : 0.42)) run(p, a + (g() < 0.5 ? -1 : 1) * g(0.6, 1.2), length * g(0.35, 0.6), depth + 1, g);
    }
    twig(stems, pts, 0, lod ? 3 : 5, STEM, (t) => (depth ? 0.13 : 0.18) * (1 - 0.35 * t), (t) => lerp3(STEM, WINE, 0.4 * melt * t));
  }
  nodes.push({ p: [0, 0, 0], a: 0, tip: false, depth: 0 });
  for (let k = 0; k < runners; k++) {
    const g = fork(seed, 10 + k), heading = (k === 0 ? 0 : g(-1.6, 1.6)) + (g() < 0.2 ? PI : 0);
    run([0, 0.25, 0], heading, spread * 0.5 * g(0.6, 1.0), 0, g);
  }

  // ---- a rosette at every node: spoon leaves, cupped, rimmed with silver hair
  nodes.forEach((node, ni) => {
    const g = fork(seed, 500 + ni), k = node.tip ? Math.floor(g(8, 12)) : Math.floor(g(6, 9)), size = (node.tip ? 1.25 : 1.05) * g(0.85, 1.15);
    const old = clip((1 - melt) * g(0.5, 1.3) + (node.depth === 0 && !node.tip ? 0.2 : 0));
    for (let j = 0; j < k; j++) {
      const a = node.a + j / k * TAU + g(-0.3, 0.3), dir = [C(a), 0, S(a)], sideDir = [-S(a), 0, C(a)];
      const len = g(1.2, 2.0) * size, wid = g(0.65, 1.0) * size, rise = g(0.35, 0.8) - 0.3 * old, cup = g(0.25, 0.45) + 0.5 * old;
      const tilt = Math.atan(rise), up = unit(add(mul(dir, C(tilt)), mul(Y, S(tilt))));
      const base = add(node.p, [0, 0.3, 0]);
      const leaf = (u, v) => {
        const w = wid * 0.5 * pow(S(PI * pow(v, 0.72)), 0.85), across = (u * 2 - 1) * w;
        const curlTip = old * 0.5 * len * smooth(0.6, 1, v);
        return add(add(add(base, mul(up, len * v - curlTip * 0.4)), mul(sideDir, across)), [0, cup * (u * 2 - 1) ** 2 * w + curlTip * 0.6, 0]);
      };
      sheet(leaves, lod ? 2 : 4, lod ? 3 : 6, (u, v) => {
        const rim = pow(abs(u * 2 - 1), 6), vein = pow(1 - abs(u * 2 - 1), 10) * smooth(0, 0.7, 1 - v);
        let c = lerp3(LEAF, WINE, melt * (0.35 + 0.65 * vein) * (1 - old));
        c = lerp3(c, DRY, old * 0.85);
        c = lerp3(c, SILVER, rim * 0.22 + old * 0.1);
        return { p: leaf(u, v), c };
      }, 0.04);
      if (hairs && !lod) for (let h = 0; h < 6; h++) {
        // a hair stands out from the rim, a thin silver blade
        const v = 0.25 + 0.7 * h / 5, u = h % 2, p = leaf(u, v), q = leaf(u === 0 ? 0.25 : 0.75, v);
        const out = unit(sub(p, q)), hl = g(0.06, 0.11) * size, n = unit(cross(out, Y)), tip = add(at(p, out, hl), [0, hl * 0.4, 0]);
        const s0 = fuzz.p.length / 3, nn = unit(cross(n, out));
        for (const face of [1, -1]) {
          const fn = mul(nn, face);
          fuzz.p.push(...at(p, n, 0.012), ...at(p, n, -0.012), ...tip); fuzz.n.push(...fn, ...fn, ...fn); fuzz.uv.push(0, 0, 1, 0, 0.5, 1); fuzz.rgb.push(...SILVER, ...SILVER, ...mul(SILVER, 1.05));
        }
        fuzz.idx.push(s0, s0 + 1, s0 + 2, s0 + 3, s0 + 5, s0 + 4);
      }
      if (dew && !lod && melt > 0.2 && g() < 0.55 * melt) bead(drops, add(leaf(0.5, g(0.4, 0.8)), [0, 0.12, 0]), g(0.07, 0.15) * size, [sideDir, Y, dir], lod);
    }
    // rootlets into the gravel under each node
    if (!lod && g() < 0.8) for (let q = 0; q < 3; q++) {
      const pts = [add(node.p, [0, 0.2, 0])];
      for (let s = 1; s <= 3; s++) pts.push(add(pts[s - 1], [g(-0.2, 0.2), -g(0.08, 0.16), g(-0.2, 0.2)]));
      twig(roots, pts, 0.035, 3, mul(STEM, 0.8));
    }
  });
  return finish([leaves, fuzz, stems, roots, drops], clip(config.height, 1.5, 3.5), { N: nodes.length, config });
}

export const species = {
  id: 'frostWeave', zh: '霜绒毯', en: 'Frost Weave',
  defaults: { seed: 808, melt: 0.7, spread: 34, height: 2.5, hairs: true, dew: true, lod: 0 },
  seeds: [808, 12, 5550, 640, 99, 3003],
  view: { yaw: 0.35, pitch: 0.85 },
  params: [
    { key: 'melt', zh: '融水', min: 0, max: 1, step: 0.05, note: '干坡 · 灰白卷曲 / 融水 · 酒红' },
    { key: 'spread', zh: '匍匐范围 (cm)', min: 12, max: 60 },
  ],
  make, mats,
};
