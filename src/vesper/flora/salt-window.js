// 盐窗囊 · Salt Window (Flora 05 — 白脊盐原 · 盐壳裂隙, 5–12 cm).
// "内叶的蜂窝状组织储水，厚实的浅色外叶积盐后逐层脱落。只有顶端的琥珀色薄窗
// 让光线穿进去。" A cluster of pale, salt-crusted pods along a crack (the
// crack runs along x), each pod with an amber window near its tip; a taproot
// down the crack to the wet layer; shed outer leaves lying about. (The salt plates either side of
// the crack are gone: the ground is the terrain's.) `plump`
// (0 shrivelled .. 1 full) is the seep reading: "饱满的叶囊集中在渗水段".
// Geometry authored in cm, Y up; see kit.js for the conventions.
import { C, S, PI, TAU, Y, abs, add, at, clip, cross, dot, finish, fork, lerp3, max, mesh, min, mix, mul, pow, rng, sheet, smooth, sphere, sub, twig, unit, Crowd, gridTris } from './kit.js';

export const mats = [['Pod • lamina', 0.02, 0.36], ['Salt crust', 0, 0.8], ['Taproot', 0, 0.7], ['Condensation', 0.22, 0.125]];

const SKIN = [0.80, 0.71, 0.57], SKIN_LOW = [0.55, 0.45, 0.33], AMBER = [0.58, 0.27, 0.06], VEIN = [0.42, 0.07, 0.03], SALT = [0.93, 0.92, 0.89], ROOT = [0.42, 0.30, 0.18], SHED = [0.70, 0.64, 0.55];

// A pod: a lathe along `axis` with a side marked by `face` for its window.
function pod(m, o, axis, face, L, Rm, plump, g, lod) {
  const side = unit(cross(axis, face)), fwd = unit(cross(side, axis));
  const rings = lod ? 7 : 22, segs = lod ? 7 : 20, start = m.p.length / 3, wr = g(0, TAU);
  for (let j = 0; j <= rings; j++) {
    const v = j / rings, prof = pow(S(PI * pow(v, 0.62)), 0.6) * (1 - 0.12 * smooth(0.7, 1, v));
    for (let i = 0; i <= segs; i++) {
      const phi = i / segs * TAU, cp = C(phi), sp = S(phi);
      const wrinkle = 1 + (0.035 + 0.12 * (1 - plump)) * S(phi * 7 + v * 5 + wr) * smooth(0.05, 0.3, v) + 0.03 * S(phi * 13 + v * 17 + wr);
      const rr = Rm * prof * wrinkle * (0.72 + 0.28 * plump);
      const dirR = add(mul(fwd, cp), mul(side, sp)), p = add(add(o, mul(axis, L * v)), mul(dirR, rr));
      // normal of a surface of revolution
      const dv = 0.01, prof2 = pow(S(PI * pow(min(1, v + dv), 0.62)), 0.6) * (1 - 0.12 * smooth(0.7, 1, min(1, v + dv)));
      const slope = (Rm * (prof2 - prof) * (0.72 + 0.28 * plump)) / (L * dv);
      const n = unit(add(dirR, mul(axis, -slope)));
      const win = smooth(0.62, 0.80, v + 0.12 * cp);
      const veins = pow(abs(S(phi * 9 + v * 14 + 2 * S(v * 23 + phi * 3))), 14);
      let c = lerp3(SKIN_LOW, SKIN, smooth(0.0, 0.45, v));
      c = lerp3(c, lerp3(AMBER, VEIN, veins * 0.8), win);
      vert3(m, p, n, i / segs, v, c);
      const k = start + j * (segs + 1) + i;
      if (j < rings && i < segs) m.idx.push(k, k + 1, k + segs + 2, k, k + segs + 2, k + segs + 1);
    }
  }
}
function vert3(m, p, n, u, v, c) { m.p.push(...p); m.n.push(...n); m.uv.push(u, v); m.rgb.push(...c); }

export function make(opts = {}) {
  const config = Object.assign({ seed: 1312, plump: 0.8, salt: 0.6, pods: 0, height: 9, roots: true, lod: 0 }, opts);
  const { lod, roots } = config, seed = config.seed >>> 0, r = rng(seed), plump = clip(config.plump), crust = clip(config.salt);
  const pods = mesh('Pods', 0), salt = mesh('Salt', 1), tap = mesh('Taproot', 2), shed = mesh('Shed', 0);
  pods.tex = 2; salt.tex = 2; shed.tex = 2;
  const count = config.pods || Math.floor(r(6, 12));
  const placed = [], crowd = new Crowd(3), model0 = config.parts && config.parts.pod;
  for (let i = 0; i < count; i++) {
    const g = fork(seed, 20 + i);
    // along the crack, the central pods taller and upright, the outer leaning out
    const f = count > 1 ? i / (count - 1) : 0.5, along = (f - 0.5) * 2;
    const x0 = along * g(2.6, 3.6) + g(-0.5, 0.5), z0 = g(-1.0, 1.0), centre = 1 - abs(along);
    const jx = g(-0.2, 0.2), jz = g(-0.2, 0.2), lean0 = mix(0.75, 0.12, centre) * g(0.8, 1.2);
    const L = mix(4.5, 8.5, centre) * g(0.85, 1.12) * (0.8 + 0.2 * plump), Rm = L * g(0.36, 0.44), pl = plump * g(0.85, 1.1), tint = g(0.9, 1.06);
    // no pod through another: spread along the crack, off it, leaning out further; else left out
    for (let t = 0; t < 14; t++) {
      const x = x0 * (1 + 0.08 * t) + Math.sign(x0 || 1) * 0.25 * t, z = z0 + Math.sign(z0 || 1) * 0.35 * t, lean = lean0 + 0.07 * t;
      const out = unit([x * 0.6 + jx, 0, z + jz]);
      const axis = unit(add(mul(Y, C(lean)), mul(out, S(lean))));
      const o = [x, -0.6 + 0.3 * (1 - centre), z];
      // the window faces the light: outward and up
      const face = unit(add(out, [0, 0.6, 0]));
      // its proxy: the lathe's outline (the modelled pod is a little slimmer), coarse
      const side = unit(cross(axis, face)), fwd = unit(cross(side, axis)), girth = Rm * (0.72 + 0.28 * pl) * (model0 ? 0.82 : 1) * 0.95;
      const pts = [];
      for (let j = 0; j <= 6; j++) {
        const v = 0.04 + 0.92 * j / 6, prof = pow(S(PI * pow(v, 0.62)), 0.6) * (1 - 0.12 * smooth(0.7, 1, v));
        for (let q = 0; q <= 8; q++) { const ph = q / 8 * TAU; pts.push(add(add(o, mul(axis, L * v * (model0 ? 1.05 : 1))), add(mul(fwd, C(ph) * girth * prof), mul(side, S(ph) * girth * prof)))); }
      }
      const tris = gridTris(pts, 9, 7);
      if (!crowd.fits(tris)) continue;
      crowd.add(tris);
      pod(pods, o, axis, face, L, Rm, pl, g, lod);
      placed.push({ o, axis, L, Rm, out, face, pl, tint });
      break;
    }
  }
  // ---- salt: grains caking the lower half of each pod and the crack lips
  const model = config.parts && config.parts.pod, grains = lod ? 0 : Math.floor(mix(60, 260, crust) * (model ? 0.35 : 1));
  for (let k = 0; k < grains; k++) {
    const g = fork(seed, 4000 + k), P = placed[Math.floor(g(0, placed.length))];
    if (model) {
      // the hand-made pod carries its own crust: a few loose grains round its foot, dusty rather than
      // white, so they do not read as a salt floor under the plant
      const phi = g(0, TAU), rr = P.Rm * g(0.55, 1.05), h = g(0, 0.5), s = g(0.1, 0.28) * (1 - 0.4 * h);
      const p = [P.o[0] + C(phi) * rr, P.o[1] + 0.15 + h * g(0.2, 1.0), P.o[2] + S(phi) * rr];
      sphere(salt, p, [s, s * g(0.6, 1.1), s * g(0.7, 1.2)], 5, 3, mul(SALT, g(0.55, 0.68)), 0.45, g(0, TAU));
      continue;
    }
    const v = pow(g(), 1.8) * 0.5, phi = g(0, TAU), side = unit(cross(P.axis, [0.3, 0.1, 1])), fwd = unit(cross(side, P.axis));
    const p = add(add(P.o, mul(P.axis, P.L * v)), mul(add(mul(fwd, C(phi)), mul(side, S(phi))), P.Rm * (0.55 + 0.6 * v) * S(PI * pow(max(v, 0.08), 0.78))));
    const s = g(0.14, 0.38);
    sphere(salt, p, [s, s * g(0.6, 1.1), s * g(0.7, 1.2)], 5, 3, mul(SALT, g(0.9, 1.04)), 0.45, g(0, TAU));
  }
  // ---- shed outer leaves: papery half-shells lying about the base (not with the hand-made pods: a flat
  // pale sheet beside them reads as a slab of salt)
  if (!lod && !model) for (let k = 0, n = Math.floor(r(1, 4)); k < n; k++) {
    const g = fork(seed, 7000 + k), a = g(0, TAU), d = g(3.5, 6), L = g(3, 5), w = L * 0.45, yaw = g(0, TAU);
    const o = [C(a) * d, 0.05, S(a) * d], X = [C(yaw), 0, S(yaw)], Z = [-S(yaw), 0, C(yaw)];
    sheet(shed, 4, 6, (u, v) => {
      const across = (u * 2 - 1) * w * S(PI * pow(v, 0.8)), lift = 0.35 * w * (u * 2 - 1) ** 2 + 0.15 * S(v * 9 + u * 4);
      return { p: add(add(o, mul(X, L * v)), add(mul(Z, across), [0, lift, 0])), c: mul(SHED, 0.85 + 0.2 * S(v * 7 + u * 3)) };
    }, 0.03);
  }
  // ---- each pod's own roots: fibres from its foot, out over the ground and down into it
  if (roots) placed.forEach((P, i) => {
    const g = fork(seed, 8000 + i), n = lod ? 2 : Math.floor(g(3, 6));
    for (let k = 0; k < n; k++) {
      const a = Math.atan2(P.out[2], P.out[0]) + (k / n - 0.5) * 2.4 + g(-0.3, 0.3), d = [C(a), 0, S(a)];
      // out over the ground, half buried and wandering, then down into it (hugging the ground, not stilts)
      const start = add(P.o, add(mul(d, P.Rm * 0.3), [0, 0.3, 0])), pts = [start], seg = P.L * g(0.08, 0.12);
      let hd = a;
      for (let j = 1; j <= (lod ? 3 : 7); j++) {
        hd += g(-0.4, 0.4);
        const q = pts[j - 1], y = j < 5 ? Math.max(-0.02 * P.L, q[1] - 0.3 * seg) : q[1] - g(0.6, 0.9) * seg;
        pts.push([q[0] + C(hd) * seg, y, q[2] + S(hd) * seg]);
      }
      twig(tap, pts, P.Rm * g(0.05, 0.075), lod ? 3 : 5, mul(ROOT, g(0.8, 1.1)));
    }
  });
  // ---- the taproot, down the crack to the wet layer
  if (roots) {
    const g = fork(seed, 9000), pts = [[0, -0.3, 0]];
    for (let j = 1; j <= (lod ? 4 : 7); j++) pts.push(add(pts[j - 1], [g(-0.3, 0.3), -g(0.5, 0.8), g(-0.2, 0.2)]));
    twig(tap, pts, 0.55, lod ? 4 : 6, ROOT);
    if (!lod) for (let b = 0; b < 9; b++) {
      const from = pts[Math.floor(g(2, pts.length - 1))], d2 = unit([g(-1, 1), -g(0.2, 0.8), g(-1, 1)]), q = [from];
      for (let j = 1; j <= 4; j++) q.push(add(at(q[j - 1], d2, g(0.3, 0.55)), [g(-0.2, 0.2), -g(0, 0.3), g(-0.2, 0.2)]));
      twig(tap, q, 0.09, 3, ROOT);
    }
  }
  const res = finish([pods, salt, shed, tap], clip(config.height, 5, 12), { N: placed.length, config });
  if (model) {
    // the hand-made pod in place of each lathe (which still set the plant's size): its base on the
    // pod's foot, its axis along the pod's, its window turned to the pod's window side, its girth by plumpness
    res.M = res.M.filter((m) => m !== pods); res.tri -= pods.idx.length / 3;
    const k = res.scale, Ym = [0, 1, 0], Fm = unit(model.window), Sm = cross(Ym, Fm);
    res.inst = placed.map((P) => {
      const side = unit(cross(P.axis, P.face)), fwd = unit(cross(side, P.axis));
      // a little slimmer than the lathe's girth: the modelled pod is a full egg, the lathe tapers to a point
      const sa = 1.05 * P.L / model.length, sr = 0.82 * P.Rm * (0.72 + 0.28 * P.pl) / model.radius;
      // M = [side fwd axis] diag(sr, sr, sa) [Sm Fm Ym]^T, then cm -> m
      const col = (j) => [0, 1, 2].map((r) => (side[r] * sr * Sm[j] + fwd[r] * sr * Fm[j] + P.axis[r] * sa * Ym[j]) * k);
      const c0 = col(0), c1 = col(1), c2 = col(2);
      return { part: 'pod', m: [...c0, 0, ...c1, 0, ...c2, 0, P.o[0] * k, P.o[1] * k, P.o[2] * k, 1], c: P.tint };
    });
  }
  return res;
}

export const species = {
  id: 'saltWindow', zh: '盐窗囊', en: 'Salt Window',
  defaults: { seed: 1312, plump: 0.8, salt: 0.6, pods: 0, height: 9, roots: true, lod: 0 },
  seeds: [1312, 7, 260, 4321, 88, 1999],
  view: { yaw: 0.25, pitch: 0.38 },
  ground: -0.001,   // the viewer's ground (m), at the pods' feet: the deep taproot must not sink it
  // the hand-made pod (tools/vesper/bake-flora-asset.py saltWindow), instanced; the rest is generated
  parts: { dir: 'design/vesper/flora/saltWindow/', files: { pod: 'pod.glb' } },
  params: [
    { key: 'plump', zh: '渗水 / 饱满', min: 0, max: 1, step: 0.05, note: '旧水路 · 干瘪 / 渗水段 · 饱满' },
    { key: 'salt', zh: '盐壳', min: 0, max: 1, step: 0.05 },
    { key: 'pods', zh: '叶囊数', min: 0, max: 14, note: '0 = 随种子' },
  ],
  make, mats,
};
