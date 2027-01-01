// 霜绒毯 · Frost Weave (Flora 04 — 环山雪缘 · 融水沟, 2–3 cm).
// "紫黑色小叶紧贴地面。深色叶面吸收日照，银色细毛留住水滴。匍匐茎沿着积雪
// 下缘的融水沟分枝。" Creeping wine-red stolons branching along a melt runnel
// (+x is downhill), a rosette of spoon-shaped purple-black leaves at every node
// and tip, each leaf edged with silver hairs. `melt` (0 dry .. 1 wet) is the
// reading the atlas teaches: dry old leaves grey and curled, wet ones wine-red.
// Geometry authored in cm, Y up; see kit.js for the conventions.
import { C, S, PI, TAU, Y, abs, add, at, bead, clip, cross, finish, fork, lerp3, max, mesh, min, mix, mul, pow, rng, sheet, smooth, sub, twig, unit, Crowd, gridTris } from './kit.js';

// the leaves take the matte class: under their felt they do not shine as the
// coil's cuticle does; only the silver hairs (class 0) catch the light
export const mats = [['Silver hairs', 0.04, 0.42], ['Leaf & stolon', 0, 0.62], ['Rootlets', 0, 0.7], ['Condensation', 0.22, 0.125]];

const LEAF = [0.028, 0.005, 0.020], WINE = [0.26, 0.012, 0.075], DRY = [0.36, 0.33, 0.34], SILVER = [0.86, 0.86, 0.90], STEM = [0.30, 0.050, 0.095];

export function make(opts = {}) {
  const config = Object.assign({ seed: 808, melt: 0.7, spread: 34, height: 2.5, hairs: true, dew: true, lod: 0 }, opts);
  const { lod, dew, hairs } = config, seed = config.seed >>> 0, r = rng(seed), melt = clip(config.melt);
  const spread = clip(config.spread, 12, 60);
  const stems = mesh('Stolons', 1), roots = mesh('Rootlets', 2), drops = mesh('Dew', 3), leaves = mesh('Rosettes', 1), fuzz = mesh('Hairs', 0);
  // the hand-made parts (design/vesper/flora/frostWeave/): a spoon leaf placed in the rosettes, and a
  // stolon segment whose texture wraps the runners, its node ring on every node
  const leafM = config.parts && config.parts.leaf && config.parts.leaf.axes ? config.parts.leaf : null;
  const stemM = config.parts && config.parts.stem && config.parts.stem.kind === 'vesper-stem' ? config.parts.stem : null;
  const inst = [], glints = [], crowd = new Crowd(2.5);
  if (stemM) stems.part = 'stem';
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
    const s0 = stems.p.length / 3, sides = lod ? 3 : 5;
    twig(stems, pts, 0, sides, STEM, (t) => (depth ? 0.13 : 0.18) * (1 - 0.35 * t),
      stemM ? (t) => lerp3([1, 1, 1], [1.1, 0.85, 0.92], 0.4 * melt * t) : (t) => lerp3(STEM, WINE, 0.4 * melt * t));
    // one texture repeat per node step, the modelled ring at the node
    if (stemM) for (let k = s0; k < stems.p.length / 3; k++) stems.uv[2 * k + 1] = Math.floor((k - s0) / (sides + 1)) + stemM.ring;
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
      if (leafM) {
        // the modelled leaf, placed as a real rosette lies: flat shingles round the node, the outer
        // (older) leaves longest and flattest, each inner (younger) one a little shorter, higher and
        // more upright, so it lies over the ones before; the golden angle spreads them evenly.
        // It must not pass through a leaf already placed (the crown, where they all join, aside):
        // else nudged a little (turned, raised, smaller) a few times, or left out.
        const A = leafM.axes.along, Wm = leafM.axes.across, Nm = leafM.axes.normal, Lm = leafM.length, Wd = Math.max(...leafM.width) * Lm;
        const PX = leafM.proxy, tint = g(0.85, 1.1), turn = g() < 0.5 ? 1 : -1, f = j / Math.max(1, k - 1);
        const aj = node.a + j * 2.39996 + g(-0.12, 0.12), lenJ = len * (1 - 0.3 * f), widJ = wid * (1 - 0.15 * f);
        const riseJ = max(0.03, 0.1 + 0.45 * pow(f, 1.3) + g(-0.04, 0.04) - 0.25 * old);
        let put = null;
        for (let t = 0; t < 8 && !put; t++) {
          const a2 = aj + turn * (t % 2 ? -1 : 1) * 0.15 * Math.ceil(t / 2), d2 = [C(a2), 0, S(a2)], s2 = [-S(a2), 0, C(a2)];
          const tl = Math.atan(riseJ + 0.05 * t), u2 = unit(add(mul(d2, C(tl)), mul(Y, S(tl)))), k2 = pow(0.94, t);
          const base = add(add(node.p, [0, 0.3 + (0.03 * j + 0.02 * t) * size, 0]), mul(d2, 0.1 * size * (1 - f)));
          const nUp = unit(cross(s2, u2)), sa = lenJ * k2 / Lm, sw = widJ * k2 / Wd, sn = 0.5 * (sa + sw) * (1 + 0.6 * old);
          const col = (jj) => [0, 1, 2].map((r) => s2[r] * sw * Wm[jj] + u2[r] * sa * A[jj] + nUp[r] * sn * Nm[jj]);
          const c0 = col(0), c1 = col(1), c2 = col(2);
          // model units -> plant; v (0 base .. 1 tip) curls a dry leaf as the shader does
          const world = (q, v) => { const cu = old * 0.45 * v * v, x = q[0] + Nm[0] * cu, y = q[1] + Nm[1] * cu, z = q[2] + Nm[2] * cu; return [0, 1, 2].map((r) => base[r] + c0[r] * x + c1[r] * y + c2[r] * z); };
          const pts = [];
          if (PX) for (let i = 0; i < PX.cols * PX.rows; i++) pts.push(world(PX.p.slice(i * 3, i * 3 + 3), Math.floor(i / PX.cols) / (PX.rows - 1)));
          const tris = PX ? gridTris(pts.slice(PX.cols), PX.cols, PX.rows - 1) : [];
          if (!PX || crowd.fits(tris)) { if (PX) crowd.add(tris); put = { m: [...c0, 0, ...c1, 0, ...c2, 0, ...base, 1], world }; }
        }
        if (put) {
          inst.push({ part: 'leaf', m: put.m, c: tint, o: old });
          // dew: tiny drops caught on the silver hairs of the rim, not beads in the cup
          const R = leafM.rim;
          if (dew && !lod && melt > 0.2 && R) {
            const n = Math.round(g(0, 12) * melt * (1 - old));
            for (let q = 0; q < n; q++) {
              const x = g(0, R.n - 1.001), i0 = Math.floor(x), fr = x - i0, at2 = (i, c) => R.p[i * 3 + c];
              const qm = [0, 1, 2].map((c) => at2(i0, c) * (1 - fr) + at2(i0 + 1, c) * fr);
              const v = clip((qm[0] * A[0] + qm[1] * A[1] + qm[2] * A[2]) / Lm);
              glints.push(...put.world(qm, v), g());
            }
          }
        }
      }
      sheet(leaves, lod ? 2 : 4, lod ? 3 : 6, (u, v) => {
        const rim = pow(abs(u * 2 - 1), 6), vein = pow(1 - abs(u * 2 - 1), 10) * smooth(0, 0.7, 1 - v);
        let c = lerp3(LEAF, WINE, melt * (0.35 + 0.65 * vein) * (1 - old));
        c = lerp3(c, DRY, old * 0.85);
        c = lerp3(c, SILVER, rim * 0.22 + old * 0.1);
        return { p: leaf(u, v), c };
      }, 0.04);
      if (hairs && !lod && !leafM) for (let h = 0; h < 6; h++) {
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
      if (!leafM && dew && !lod && melt > 0.2 && g() < 0.55 * melt) bead(drops, add(leaf(0.5, g(0.4, 0.8)), [0, 0.12, 0]), g(0.07, 0.15) * size, [sideDir, Y, dir], lod);
    }
    // rootlets into the gravel under each node
    if (!lod && g() < 0.8) for (let q = 0; q < 3; q++) {
      const pts = [add(node.p, [0, 0.2, 0])];
      for (let s = 1; s <= 3; s++) pts.push(add(pts[s - 1], [g(-0.2, 0.2), -g(0.08, 0.16), g(-0.2, 0.2)]));
      twig(roots, pts, 0.035, 3, mul(STEM, 0.8));
    }
  });
  const res = finish([leaves, fuzz, stems, roots, drops], clip(config.height, 1.5, 3.5), { N: nodes.length, config });
  if (leafM) {
    // the generated leaves set the plant's size; the modelled ones are drawn in their place
    res.M = res.M.filter((m) => m !== leaves); res.tri -= leaves.idx.length / 3;
    const k = res.scale;
    res.inst = inst.map((it) => ({ ...it, m: it.m.map((x, i) => (i % 4 === 3 ? x : x * k)) }));
    // the rim drops: x, y, z (m) and a random number each, for the viewer's glints
    res.glints = Float32Array.from(glints, (x, i) => (i % 4 === 3 ? x : x * k));
  }
  return res;
}

export const species = {
  id: 'frostWeave', zh: '霜绒毯', en: 'Frost Weave',
  defaults: { seed: 808, melt: 0.7, spread: 34, height: 2.5, hairs: true, dew: true, lod: 0 },
  seeds: [808, 12, 5550, 640, 99, 3003],
  view: { yaw: 0.35, pitch: 0.85 },
  // the hand-made leaf and stolon (tools/vesper/bake-flora-asset.py frostWeave); the network is generated
  parts: { dir: 'design/vesper/flora/frostWeave/', files: { leaf: 'leaf.glb', stem: 'stem.glb' } },
  params: [
    { key: 'melt', zh: '融水', min: 0, max: 1, step: 0.05, note: '干坡 · 灰白卷曲 / 融水 · 酒红' },
    { key: 'spread', zh: '匍匐范围 (cm)', min: 12, max: 60 },
  ],
  make, mats,
};
