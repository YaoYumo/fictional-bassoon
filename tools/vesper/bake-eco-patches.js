// The dense ecologies of 潮痕, placed once and for all: a few small patches of
// ground (100–160 m across) where a species grows thick, so that the viewer
// draws them where they are from kilometres off, instead of scattering them
// about the camera as it comes (surface-scatter.js).
//
// Reads design/vesper/viewer/eco-patches.def.json (the centres, radii and what
// grows there), asks the drawn ground (eco-ground.js: the terrain field as the
// tiles draw it, 地形夸张 off) at every place, keeps those whose ground suits the
// kind (its surface-scatter.js gate: height against the tide, slope, the
// distance to a river's water) and writes design/vesper/viewer/eco-patches.json:
// per patch, per kind, one row a copy: variant, x (m east of the centre), z (m
// south), y (the ground's height there, sunk in water as the scatter sinks it),
// the ground's slope east and north, scale and turn.
//
//   node tools/vesper/bake-eco-patches.js [--def …] [--out …]
import fs from 'node:fs';
import { loadGround, frameAt, dirOf } from './eco-ground.js';
const { KINDS } = await import('../../src/vesper/viewer/surface-scatter.js');

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const DEF = arg('def', 'design/vesper/viewer/eco-patches.def.json'), OUT = arg('out', 'design/vesper/viewer/eco-patches.json');
const def = JSON.parse(fs.readFileSync(DEF, 'utf8'));
const G = loadGround(), R = G.R;
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
function hash(i, j, s, k = 0) {
  let h = (Math.imul(i | 0, 374761393) + Math.imul(j | 0, 668265263) + Math.imul(s + 1, 2147483647) + Math.imul(k + 7, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
// the salt crust's cracks: the edges of a cellular pattern (Voronoi cells `w` m across), as a distance (m) to the nearest edge
function crack(x, z, w, s) {
  const i0 = Math.floor(x / w), j0 = Math.floor(z / w); let d1 = Infinity, d2 = Infinity;
  for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
    const px = (i + hash(i, j, s, 1)) * w, pz = (j + hash(i, j, s, 2)) * w, d = Math.hypot(x - px, z - pz);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return 0.5 * (d2 - d1);
}
const r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000;

const out = { generator: 'tools/vesper/bake-eco-patches.js', about: 'per patch, per kind, eight numbers a copy: [variant, x m east, z m south, y m ground height, slope east, slope north, scale, turn rad]', patches: [] };
for (const P of def.patches) {
  const t0 = Date.now(), F = frameAt(P.lat, P.lon); G.about(F.A);
  const ground = (x, z) => G.at(dirOf(F, x, z, R));
  const inst = {}; let total = 0; const water = [0, 0, 0];
  P.mix.forEach((mx, s) => {
    const kd = KINDS.find((k) => k.id === mx.kind); if (!kd) throw new Error(`${P.id}: no kind ${mx.kind}`);
    const m = { windHarp: 0, copperCoil: 0, tidalVane: 0, frostWeave: 0, saltWindow: 0, shellback: 0, [kd.id]: 1, ...(mx.habitat || {}) };
    const c = mx.spacing, n = Math.ceil(P.radius / c), rows = [];
    const [n0, n1, rad] = mx.colony || [1, 1, 0];
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const x = (i + 0.2 + 0.6 * hash(i, j, s, 1)) * c, z = (j + 0.2 + 0.6 * hash(i, j, s, 2)) * c, r = Math.hypot(x, z);
      if (r > P.radius) continue;
      // thick in the middle, thinning to the edge, in patches
      const edge = 1 - smooth(0.55 * P.radius, P.radius, r), patchy = 0.55 + 0.45 * hash(Math.floor(i / 3), Math.floor(j / 3), s, 9);
      if (mx.lines && crack(x, z, mx.lines, s) > 0.9) continue;
      let p = mx.p * edge * patchy;
      if (hash(i, j, s, 3) >= p) continue;
      const g = ground(x, z), slope = Math.hypot(g.gE, g.gN);
      p *= kd.gate(g.h, slope, m, g);
      if (hash(i, j, s, 4) >= p / Math.max(mx.p * edge * patchy, 1e-6)) continue;
      const v = Math.floor(hash(i, j, s, 5) * (kd.seeds?.length ?? 1));
      const k = n0 + Math.floor(hash(i, j, s, 6) * (n1 - n0 + 1)), lineA = hash(i, j, s, 7) * Math.PI * 2;
      for (let q = 0; q < k; q++) {
        let ox = 0, oz = 0;
        if (q) {
          const a = hash(i, j, s, 10 + q) * Math.PI * 2, rr = rad * Math.sqrt(hash(i, j, s, 40 + q));
          ox = Math.cos(a) * rr; oz = Math.sin(a) * rr;
          if (mx.lines) { const t = (hash(i, j, s, 10 + q) - 0.5) * 2 * rad; ox = Math.cos(lineA) * t; oz = Math.sin(lineA) * t; }
        }
        const gq = q ? ground(x + ox, z + oz) : g;
        if (q && kd.gate(gq.h, Math.hypot(gq.gE, gq.gN), m, gq) < 0.3) continue;
        // sunk as deep as the water over the ground (as surface-scatter.js take())
        const under = Math.max(0, -gq.h) + (gq.edge < 0 ? Math.min(4, -0.05 * gq.edge) : 0);
        const sc = 0.8 + 0.4 * hash(i, j, s, 70 + q), yaw = hash(i, j, s, 100 + q) * Math.PI * 2;
        rows.push([v, r2(x + ox), r2(z + oz), r2(gq.drawn - under), r3(gq.gE), r3(gq.gN), r2(sc), r2(yaw)]);
      }
    }
    if (rows.length) inst[kd.id] = (inst[kd.id] || []).concat(rows);
    total += rows.length;
  });
  // where the camera comes in: on the land side of a shore (looking out over
  // it), else below the patch looking up its slope; ~1.5 radii off, 15–30 m up
  for (let t = 0; t < 48; t++) {
    const r = P.radius * Math.sqrt((t + 0.5) / 48), a = t * 2.39996, x = r * Math.cos(a), z = r * Math.sin(a), g = ground(x, z);
    if (g.h < 0.3) { water[0] += x; water[1] += z; water[2]++; }
  }
  let vx, vz;
  if (water[2] > 2) { const l = Math.hypot(water[0], water[1]) || 1; vx = -water[0] / l; vz = -water[1] / l; }
  else { const g = ground(0, 0), l = Math.hypot(g.gE, g.gN) || 1; vx = -g.gE / l; vz = g.gN / l; }   // downhill (z is south, gN north)
  const D = 1.5 * P.radius, cx = vx * D, cz = vz * D, gc = ground(cx, cz), up = P.view?.[2] ?? 20;
  const cd = dirOf(F, cx, cz, R), lat = Math.asin(cd.y) * 180 / Math.PI, lon = Math.atan2(cd.x, cd.z) * 180 / Math.PI;
  // the heading from the camera to the centre (rad east of north): east −vx, north +vz
  const look = Math.atan2(-vx, vz);
  out.patches.push({
    id: P.id, zh: P.zh, note: P.note, lat: P.lat, lon: P.lon, radius: P.radius,
    view: { lat: r3(lat * 1000) / 1000, lon: r3(lon * 1000) / 1000, alt: r2(Math.max(0, gc.drawn) + up), look: r3(look) },
    count: Object.fromEntries(Object.entries(inst).map(([k, v]) => [k, v.length])), inst,
  });
  console.log(P.id, JSON.stringify(out.patches.at(-1).count), `${total} copies`, `${Date.now() - t0} ms`);
}
// (each kind's rows flattened, eight numbers a copy)
for (const p of out.patches) for (const k of Object.keys(p.inst)) p.inst[k] = p.inst[k].flat();
fs.writeFileSync(OUT, JSON.stringify(out));
console.log('wrote', OUT, (fs.statSync(OUT).size / 1024).toFixed(0), 'KB');
