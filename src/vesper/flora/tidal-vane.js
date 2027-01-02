// 潮扇 · Tidal Vane (Flora 03 — 双鳍闸 · 潮间带, 12–22 cm).
// "红褐色固着盘贴住玄武岩。水漫过基部后，扇叶沿褶展开。退潮露出水面时，叶片
// 合拢" — a red-brown holdfast on basalt; a pleated fan, blue-black with golden
// margins, open under water; closed into a ribbed spindle when the tide leaves.
// `open` (0 exposed .. 1 submerged) blends the two forms, so a sluice wall of
// them reads the tide: "展开的扇叶从下往上逐层增多，说明潮水正在上涨".
// Geometry authored in cm, Y up; see kit.js for the conventions.
import { C, S, PI, TAU, Y, abs, add, at, bead, clip, cross, finish, fork, lerp3, max, min, mix, mul, pow, rng, sheet, smooth, sphere, sub, twig, unit, vert, quad, mesh, Crowd, gridTris } from './kit.js';

export const mats = [['Fan • lamina', 0.06, 0.30], ['Holdfast', 0, 0.55], ['Fibrous roots', 0, 0.68], ['Water film', 0.22, 0.125]];

const DEEP = [0.050, 0.120, 0.135], TEAL = [0.085, 0.205, 0.215], GOLD = [0.80, 0.55, 0.13], CREST = [0.48, 0.40, 0.17], HOLD = [0.36, 0.095, 0.035];

export function make(opts = {}) {
  const config = Object.assign({ seed: 6120, open: 1, height: 17, fans: 0, dew: true, lod: 0 }, opts);
  const { lod, dew } = config, seed = config.seed >>> 0, r = rng(seed), open = clip(config.open);
  const target = clip(config.height, 12, 22);
  const hold = mesh('Holdfast', 1), drops = mesh('WaterFilm', 3), fans = [];
  // the hand-made fan (design/vesper/flora/tidalVane/fan.glb, baked in polar coordinates about the stipe
  // top): the generator folds it
  const F = config.parts && config.parts.fan && config.parts.fan.kind === 'vesper-fan' ? config.parts.fan : null;
  // the modelled holdfast and stipe (foot.glb: in the fan's frame, origin at the fan's origin), one under each fan
  const FT = F && config.parts.foot && config.parts.foot.kind === 'vesper-foot' ? config.parts.foot : null;
  const feet = [];

  // ---- the holdfast: a flattened, lobed pad gripping the rock
  if (!FT) sphere(hold, [0, 0.35, 0], [3.4, 0.75, 3.0], lod ? 12 : 26, lod ? 5 : 10, HOLD, 0.34, r(0, TAU));
  const lobes = lod ? 5 : 11;
  for (let i = 0; i < (FT ? 0 : lobes); i++) {
    const a = i / lobes * TAU + r(-0.25, 0.25), d = r(2.4, 3.6), s = r(0.7, 1.25);
    sphere(hold, add(mul([C(a), 0, S(a)], d), [0, 0.18, 0]), [1.2 * s, 0.35 * s, 0.95 * s], lod ? 7 : 12, lod ? 3 : 6, mul(HOLD, r(0.8, 1.2)), 0.3, a);
  }

  let openTop = 0, nowTop = 0;
  const crowd = new Crowd(4), crowdOpen = new Crowd(4);
  const count = config.fans || (r() < 0.62 ? 1 : r() < 0.7 ? 2 : 3);
  for (let f = 0; f < count; f++) {
    const g = fork(seed, 50 + f), dd = fork(seed, 90 + f);
    const main = f === 0, scale = main ? 1 : g(0.45, 0.7);
    if (F) {
      // the modelled fan on a generated stipe. A fan after the first must not cut through one already
      // there: turned and moved round the holdfast, a few times; else left out.
      const R0 = 14.5 * scale * g(0.9, 1.1), mirror = f > 0 && g() < 0.5;
      // with the modelled foot: the fan's origin as high over the ground as the model's (its pad a
      // little sunk), and the fan's sleeve starting from the modelled neck
      const kf = R0 / Math.max(...F.rib_len), lift = FT ? -FT.min[1] * kf * 0.96 : 0;
      const stipe = FT ? lift : R0 * 0.12, rb = FT ? FT.neck * kf : 0.3 * scale;
      const yaw0 = main ? g(-0.3, 0.3) : g(0, TAU), off0 = g(-1.5, 1.5), dz0 = g(-1, 1);
      let done = null;
      for (let t = 0; t < (main ? 1 : 10) && !done; t++) {
        const yaw = yaw0 + t * 0.63, X = [C(yaw), 0, S(yaw)], Z = [-S(yaw), 0, C(yaw)];
        const base = FT ? (main ? [0, 0, 0] : add(mul(X, off0 * (1 + 0.15 * t)), [0, 0, dz0 * (1 + 0.15 * t)]))
          : main ? [0, 0.6, 0] : add(mul(X, off0 * (1 + 0.15 * t)), [0, 0.5, dz0 * (1 + 0.15 * t)]);
        // tested open and as it is now, so the count does not change with the tide
        const O = add(base, [0, stipe, 0]), fanP = modelFan(F, O, X, Z, R0, open, mirror, rb, FT), fanO = modelFan(F, O, X, Z, R0, 1, mirror, rb, FT);
        const proxy = (fp) => { const pts = []; for (let j = 0; j <= 6; j++) for (let i = 0; i <= 10; i++) pts.push(fp(i / 10, 0.1 + 0.9 * j / 6)); return gridTris(pts, 11, 7); };
        const tris = proxy(fanP), trisO = proxy(fanO);
        if (crowd.fits(tris) && crowdOpen.fits(trisO)) { crowd.add(tris); crowdOpen.add(trisO); done = { X, Z, base, O, fanP }; }
      }
      if (!done) continue;
      const { X, Z, base, O, fanP } = done, openP = modelFan(F, O, X, Z, R0, 1, mirror, rb, FT);
      // the plant's height is the open fan's: closed, it stands lower
      for (let i = 0; i <= 16; i++) for (let j = 1; j <= 4; j++) { const y = openP(i / 16, j / 4)[1], y2 = fanP(i / 16, j / 4)[1]; openTop = max(openTop, y); nowTop = max(nowTop, y2); }
      // the stipe: in the fan's own material (the texture where its ribs meet), red-brown from the
      // holdfast, running without a break into the fan's foot
      if (FT) feet.push({ X, Z, O, kf });     // the modelled stipe and holdfast (placed after finish, in metres)
      const st = mesh('Stipe_' + (f + 1), 0); st.part = 'fan'; st.tex = 2;
      const s0 = st.p.length / 3, sides = lod ? 5 : 9;
      if (!FT) twig(st, [base, add(base, [0, stipe * 0.5, 0.1 * scale]), O], 0, sides, HOLD, (t) => (0.62 - 0.32 * t) * scale, (t) => lerp3([1.7, 0.75, 0.5], [1, 1, 1], smooth(0.2, 1, t)));
      for (let k = s0; k < st.p.length / 3; k++) st.uv[2 * k + 1] = 0.01 + 0.05 * (Math.floor((k - s0) / (sides + 1)) / 2);
      fans.push(st);
      // one textured sheet, u across and v out along the ribs (the double-sided card material); the
      // columns fine enough for every fold
      const L = mesh('Fan_' + (f + 1), 0); L.tex = 2; L.part = 'fan';
      const cols = lod ? 30 : 96, rows = lod ? 6 : 18, e = 1e-3, r0 = L.p.length / 3;
      for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
        const u = i / cols, v = pow(j / rows, 0.85), p = fanP(u, v);
        const du = sub(fanP(min(1, u + e), v), fanP(max(0, u - e), v)), dv = sub(fanP(u, min(1, v + e)), fanP(u, max(0, v - e)));
        let nrm = cross(du, dv); if (Math.hypot(...nrm) < 1e-12) nrm = Z;
        const sh = 0.86 + 0.14 * g();
        vert(L, p, unit(nrm), u, v, [sh, sh, sh]);
        if (i < cols && j < rows) { const k = r0 + j * (cols + 1) + i; quad(L, k, k + 1, k + cols + 2, k + cols + 1); }
      }
      fans.push(L);
      if (dew && !lod) {
        const n = Math.floor(mix(26, 8, open) * dd(0.6, 1.4));
        for (let j = 0; j < n; j++) {
          const u = dd(0.1, 0.9), v = dd(0.35, 0.92), p = fanP(u, v), T = unit(sub(fanP(u + 0.01, v), p)), A2 = unit(sub(fanP(u, v + 0.01), p)), N = unit(cross(T, A2));
          const rr = dd(0.08, 0.2) * scale;
          bead(drops, at(p, N, rr * 0.9), rr, [T, N, A2], lod);
        }
      }
      continue;
    }
    const yaw = main ? g(-0.3, 0.3) : g(0, TAU), X = [C(yaw), 0, S(yaw)], Z = [-S(yaw), 0, C(yaw)];
    const base = main ? [0, 0.6, 0] : add(mul(X, g(-1.5, 1.5)), [0, 0.5, g(-1, 1)]);
    // the stipe
    const R0 = 14.5 * scale * g(0.9, 1.1), stipe = R0 * 0.12, O = add(base, [0, stipe, 0]);
    twig(hold, [base, add(base, [0, stipe * 0.5, 0.15]), O], 0.55 * scale, lod ? 4 : 7, HOLD, (t) => (0.75 - 0.3 * t) * scale, (t) => lerp3(HOLD, CREST, 0.5 * t));
    // the fan
    const ribs = Math.round(g(16, 24)), A = mix(0.22, g(2.0, 2.5), open), skew = g(0.08, 0.28), asym = g(0.2, 0.45);
    const curl = g(0.10, 0.22) * open, ruffle = g(0.025, 0.05), pleat = mix(0.11, g(0.05, 0.075), open);
    const L = mesh('Fan_' + (f + 1), 0); L.tex = 2;
    const cols = lod ? Math.max(12, ribs) : ribs * 4, rows = lod ? 6 : 18;
    const fan = (u, v) => {
      // open: a pleated half-disc, its upper edge higher on one side and curling over
      const a = mix(-A / 2, A / 2, u) + skew * open, Rf = R0 * (1 + asym * (u - 0.5) * open) * (1 + ruffle * S(u * ribs * TAU * 0.5 + seed));
      const rv = Rf * pow(v, 0.92);
      const zig = pleat * R0 * pow(v, 0.8) * S(ribs * u * PI) * (0.45 + 0.55 * open);
      const lip = curl * R0 * smooth(0.62, 1, v) * (0.4 + 0.6 * smooth(0.45, 1, u));
      const edge = ruffle * R0 * S(u * ribs * TAU + 1.7) * smooth(0.82, 1, v);
      let p = add(O, add(mul(X, S(a) * rv), mul(Y, C(a) * rv)));
      p = add(p, mul(Z, zig + lip * 0.8 + edge));
      p = add(p, [0, -lip * 0.7 * smooth(0.55, 1, u), 0]);
      // closed: a pointed spindle of the same pleats, standing on the stipe
      const phi = u * TAU, bulge = R0 * 0.16 * pow(S(PI * pow(v, 0.85)), 0.9) * (1 + 0.14 * C(ribs * phi * 0.5));
      const bud = add(O, add(mul(Y, R0 * 1.12 * v), add(mul(X, C(phi) * bulge), mul(Z, S(phi) * bulge))));
      return open >= 1 ? p : open <= 0 ? bud : lerp3(bud, p, smooth(0, 1, open));
    };
    sheet(L, cols, rows, (u, v) => {
      const crest = pow(0.5 + 0.5 * C(ribs * u * TAU), 8), margin = smooth(0.74, 0.98, v) * (0.55 + 0.45 * open);
      let c = lerp3(DEEP, TEAL, smooth(0.15, 0.7, v));
      c = lerp3(c, CREST, 0.55 * crest * smooth(0.1, 0.5, v));
      c = lerp3(c, GOLD, margin + (1 - open) * 0.25 * crest);
      return { p: fan(u, v), c: c.map((x) => clip(x)) };
    }, 0.06 * scale);
    fans.push(L);
    if (dew && !lod) {
      // a film left in the folds: beads along the pleats near the margin
      const n = Math.floor(mix(26, 8, open) * dd(0.6, 1.4));
      for (let j = 0; j < n; j++) {
        const u = dd(0.04, 0.96), v = dd(0.35, 0.97), p = fan(u, v), q = fan(min(1, u + 0.01), v), w = fan(u, min(1, v + 0.01));
        const T = unit(add(q, mul(p, -1))), A2 = unit(add(w, mul(p, -1))), N = unit([T[1] * A2[2] - T[2] * A2[1], T[2] * A2[0] - T[0] * A2[2], T[0] * A2[1] - T[1] * A2[0]]);
        const rr = dd(0.08, 0.22) * scale;
        bead(drops, at(p, N, rr * 0.9), rr, [T, N, A2], lod);
      }
    }
  }
  // with the modelled fan the size is set by the open form (closing it lowers the plant, as in the atlas)
  const fit = F && openTop > 0 ? target * min(1, nowTop / openTop) : target;
  const res = finish([...fans, hold, drops], fit, { N: count, config });
  if (FT && feet.length) {
    // foot.glb's x, y, z (the fan's e1, e2, n) -> the fan's X, up, Z, at the fan's origin; cm -> m
    const k = res.scale, b = res.bounds;
    res.inst = feet.map(({ X, Z, O, kf }) => {
      const s = kf * k;
      for (const cx of [FT.min[0], FT.max[0]]) for (const cy of [FT.min[1], FT.max[1]]) for (const cz of [FT.min[2], FT.max[2]]) {
        const w = [0, 1, 2].map((r) => (O[r] + X[r] * cx * kf + Y[r] * cy * kf + Z[r] * cz * kf) * k);
        for (let r = 0; r < 3; r++) { b[r] = min(b[r], w[r]); b[r + 3] = max(b[r + 3], w[r]); }
      }
      return { part: 'foot', m: [X[0] * s, X[1] * s, X[2] * s, 0, Y[0] * s, Y[1] * s, Y[2] * s, 0, Z[0] * s, Z[1] * s, Z[2] * s, 0, O[0] * k, O[1] * k, O[2] * k, 1], c: 1 };
    });
    b[1] = max(b[1], 0);
  }
  return res;
}

// The modelled fan, folded. Open (1) it is as modelled: the ribs fanned out in its plane at their own
// lengths, leaning as it leans, curled off the plane as it curls. Closed (0) it is the atlas's spindle:
// the blade gathered round the stipe's axis like a shut umbrella, the ribs evened out so it comes to a
// point, pleated along the modelled ribs deeply enough to take up the blade's width. In between the two
// blend, the pleats deepening as the blade gathers. cm, like the rest of the generator.
function modelFan(F, O, X, Z, R0, open, mirror, rb = 0, FT = null) {
  const k = R0 / Math.max(...F.rib_len), span = F.amax - F.amin, lean = (F.amin + F.amax) / 2;
  const meanRib = F.rib_len.reduce((a, b) => a + b, 0) / F.rib_len.length, Rc = 0.78 * meanRib * k;
  const o0 = smooth(0, 1, open), Xs = mirror ? mul(X, -1) : X;
  const o = o0, ribLen = (u) => { const x = clip(u) * (F.rib_len.length - 1), i = Math.min(F.rib_len.length - 2, Math.floor(x)); return mix(F.rib_len[i], F.rib_len[i + 1], x - i) * k; };
  const hAt = (u, v) => {
    const { cols, rows, v: hv } = F.h, x = clip(u) * (cols - 1), y = clip(v) * (rows - 1), i = Math.min(cols - 2, Math.floor(x)), j = Math.min(rows - 2, Math.floor(y)), fx = x - i, fy = y - j;
    const at2 = (a, b) => hv[b * cols + a];
    return mix(mix(at2(i, j), at2(i + 1, j), fx), mix(at2(i, j + 1), at2(i + 1, j + 1), fx), fy) * k;
  };
  const RV = F.ribs.v, RU = F.ribs.u;
  // where u sits between the ribs at v: 0 on a rib, 1 halfway to the next; and that gap (in u)
  const pleat = (u, v) => {
    const y = clip((v - RV[0]) / (RV[RV.length - 1] - RV[0])) * (RV.length - 1), j = Math.min(RV.length - 2, Math.floor(y)), fy = y - j;
    const rs = RU.map((t) => mix(t[j], t[j + 1], fy));
    const gap = (rs[rs.length - 1] - rs[0]) / Math.max(1, rs.length - 1);
    let lo, hi;
    if (u < rs[0]) { lo = rs[0] - gap * Math.ceil((rs[0] - u) / gap); hi = lo + gap; }
    else if (u >= rs[rs.length - 1]) { lo = rs[rs.length - 1] + gap * Math.floor((u - rs[rs.length - 1]) / gap); hi = lo + gap; }
    else { let i = 0; while (rs[i + 1] <= u) i++; lo = rs[i]; hi = rs[i + 1]; }
    const t = (u - lo) / Math.max(1e-6, hi - lo);
    return { tri: 4 * abs(t - 0.5) - 1, gap: hi - lo };          // +1 on the ribs (the crests), -1 between
  };
  return (u, v) => {
    // from a ring the stipe's size (not a point), so the fan's foot closes round the stipe's top;
    // right at the foot it is always that closed sleeve, opening out just above (else an open fan leaves a hole)
    const o = o0 * smooth(0, 0.14, v);
    const a = F.amin + clip(u) * span, rr = rb + v * (mix(Rc, ribLen(u), o) - rb);
    // open: in the fan's plane
    const ao = a, po = add(add(mul(Xs, S(ao) * rr), mul(Y, C(ao) * rr)), mul(Z, hAt(u, v)));
    // closed: round the axis; the spindle's girth swells and comes to a point
    const psi = (u - 0.5) * TAU * 0.94, girth = rb * pow(1 - clip(v), 3) + Rc * 0.15 * pow(S(PI * pow(clip(v), 0.8)), 0.9);
    const radial = add(mul(Xs, S(psi)), mul(Z, C(psi)));
    const pc = add(mul(Y, Rc * 1.05 * v), mul(radial, girth));
    // the pleats: each gap between ribs folds in two; how far it folds is what the blade's width must lose
    const { tri, gap } = pleat(u, v), seg = rr * gap * span / 2 * smooth(0, 0.2, v);
    const want = mix(TAU * 0.94 * girth / max(1e-6, rr * span), 1, o);      // the width left, as a share of the blade's
    const fold = clip(want, 0, 0.985), depth = tri * seg * Math.sqrt(1 - fold * fold) * 0.5;
    const nrm = unit(add(mul(radial, 1 - o), mul(Z, o + 1e-3)));
    const p = add(add(O, add(mul(pc, 1 - o), mul(po, o))), mul(nrm, depth));
    if (!FT) return p;
    // on the modelled stipe: the foot is a closed ring round the stipe's own section (an ellipse, off
    // to the side of where the ribs meet), just outside it, blending into the fan above
    const w = 1 - smooth(0, 0.13, v);
    if (w <= 0) return p;
    // round the stipe's outline (its reach in 32 directions, in the foot's own unmirrored frame), a little outside
    const pe = (u - 0.5) * TAU, dx = mirror ? -S(pe) : S(pe), dz = C(pe), nr = FT.neck_r, nb = nr.length;
    const t = ((Math.atan2(dx, dz) + PI) / TAU) * nb - 0.5, i0 = ((Math.floor(t) % nb) + nb) % nb, ft = t - Math.floor(t);
    const reach = mix(nr[i0], nr[(i0 + 1) % nb], ft) * k * 1.08 + 0.02 * Rc;
    const e = add(add(O, add(mul(X, FT.neck_c[0] * k + dx * reach), mul(Z, FT.neck_c[1] * k + dz * reach))),
      mul(Y, Rc * 1.05 * v - FT.neck_ab[1] * k * 0.6 * w));   // dipping a little over the stipe's top
    return lerp3(p, e, w);
  };
}

export const species = {
  id: 'tidalVane', zh: '潮扇', en: 'Tidal Vane',
  defaults: { seed: 6120, open: 1, height: 17, fans: 0, dew: true, lod: 0 },
  seeds: [6120, 48, 731, 2900, 11, 4096],
  view: { yaw: -0.25, pitch: 0.18 },
  // the hand-made fan (folded by the generator) and the modelled holdfast and stipe under it
  // (tools/vesper/bake-flora-asset.py tidalVane); the folding, dew and extra fans' places are generated
  parts: { dir: 'design/vesper/flora/tidalVane/', files: { fan: 'fan.glb', foot: 'foot.glb' } },
  params: [
    { key: 'open', zh: '浸没 / 展开', min: 0, max: 1, step: 0.05, note: '退潮 · 合拢 / 涨潮 · 展开' },
    { key: 'height', zh: '株高 (cm)', min: 12, max: 22, step: 0.5 },
    { key: 'fans', zh: '扇叶数', min: 0, max: 3, note: '0 = 随种子' },
  ],
  make, mats,
};
