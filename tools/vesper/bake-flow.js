// Writes the two flow fields of the Vesper viewer:
//
//   design/vesper/viewer/currents.png  the sea's surface currents, 512 x 256
//       equirectangular (row 0 north): R, G the east and north speed
//       (128 + 127 * v / CURRENT_SCALE m/s), B how much of the cell is sea.
//   design/vesper/viewer/rivers.json   the few great rivers that carry water
//       in the viewer: their courses, node by node from the source to the sea,
//       as [lon°, lat°, half width of the water m, speed m/s].
//
//   node tools/vesper/bake-flow.js [--out design/vesper/viewer] [--rivers 7]
//
// Currents: a wind-driven gyre model (Stommel 1948) on the sphere. The winds
// are the zonal belts the viewer's clouds move with (clouds.js); the curl of their
// stress drives a stream function, the planet's rotation (beta) piles the
// return flow against the western shores, and the coasts hold it (psi = 0 on
// land). A little direct wind drift is added on top. Each closed sea (the
// ring sea inside the crater) turns its own gyre.
//
// Rivers: the landform's own drainage (the map the terrain is carved from).
// Every node drains to one neighbour; the river mouths with the most ground
// above them are found, and from each the trunk is followed upstream through
// the tributary that drains the most, until it gets small. Only these few
// rivers are drawn with water; the other valleys stay dry beds.
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { unpackSnapshot, terrainField } from '../../src/vesper/viewer/terrain-field.js';
import { waterWidth } from '../../src/landform/landform.js';
import { zonal } from '../../src/vesper/viewer/clouds.js';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = arg('out', 'design/vesper/viewer'), RIVERS = Number(arg('rivers', 7));
export const CURRENT_SCALE = 1.5;
const DEG = 180 / Math.PI;

// ------------------------------------------------------------------ sea mask
const meta = JSON.parse(fs.readFileSync(path.join(OUT, 'maps.json'), 'utf8'));
const hp = PNG.sync.read(fs.readFileSync(path.join(OUT, 'height.png')));
const [lo, hi] = meta.heightRange, HW = hp.width, HH = hp.height;
const W = 512, H = 256, fx = HW / W, fy = HH / H, N = W * H;
const sea = new Float32Array(N);
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  let s = 0, n = 0;
  for (let y = j * fy; y < (j + 1) * fy; y++) for (let x = i * fx; x < (i + 1) * fx; x++) {
    const o = 4 * (y * HW + x), m = ((hp.data[o] << 8) | hp.data[o + 1]) / 65535 * (hi - lo) + lo; s += m < 0 ? 1 : 0; n++;
  }
  sea[j * W + i] = s / n;
}
const latOf = (j) => (0.5 - (j + 0.5) / H) * Math.PI;

// ------------------------------------------------------------------ currents
// r lap(psi) + dpsi/dlambda = F, in units where R = 1 and 2 Omega = 1, so that
// beta d/dx = d/dlambda; r sets the width of the western boundary currents.
const r = 0.045, dl = 2 * Math.PI / W, dp = Math.PI / H;
// The winds: the zonal belts the viewer's clouds are carried by (clouds.js
// zonal(): easterlies within ~8° of the equator, the westerlies that carry
// the fog in through the crater's west gap from ~12° to ~60°, polar
// easterlies), as east and north speeds of a nominal 1 at full strength.
const belt = (lat) => ({ east: zonal(lat), north: 0 });
const tau = (lat) => { const b = belt(lat), m = Math.hypot(b.east, b.north); return b.east * m; };
const F = new Float64Array(H);
for (let j = 0; j < H; j++) {
  const p = latOf(j), c = Math.cos(p), a = tau(p + dp / 2) * Math.cos(p + dp / 2), b = tau(p - dp / 2) * Math.cos(p - dp / 2);
  F[j] = -(a - b) / dp / Math.max(c, 0.05);
}
const wet = new Uint8Array(N);
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) wet[j * W + i] = sea[j * W + i] > 0.5 && Math.abs(latOf(j)) < 80 / DEG ? 1 : 0;
const psi = new Float64Array(N), aE = new Float64Array(H), aW = new Float64Array(H), aN = new Float64Array(H), aS = new Float64Array(H);
for (let j = 0; j < H; j++) {
  const p = latOf(j), c = Math.max(Math.cos(p), 0.05), ew = r / (c * c * dl * dl);
  aE[j] = ew + 1 / (2 * dl); aW[j] = ew - 1 / (2 * dl);
  aN[j] = r * Math.cos(p + dp / 2) / (c * dp * dp); aS[j] = r * Math.cos(p - dp / 2) / (c * dp * dp);
}
const omega = 1.85, t0 = Date.now();
let iters = 0, change = 0;
for (; iters < 6000; iters++) {
  change = 0;
  for (let j = 1; j < H - 1; j++) {
    const aP = aE[j] + aW[j] + aN[j] + aS[j];
    for (let i = 0; i < W; i++) {
      const k = j * W + i; if (!wet[k]) continue;
      const e = j * W + (i + 1) % W, w = j * W + (i + W - 1) % W;
      const v = (aE[j] * psi[e] + aW[j] * psi[w] + aN[j] * psi[k - W] + aS[j] * psi[k + W] - F[j]) / aP;
      const d = v - psi[k]; psi[k] += omega * d; change = Math.max(change, Math.abs(d));
    }
  }
  if (change < 1e-9) break;
}
// velocities: u = -dpsi/dphi, v = dpsi/dlambda / cos(phi)
const U = new Float64Array(N), V = new Float64Array(N);
let most = 0;
for (let j = 1; j < H - 1; j++) for (let i = 0; i < W; i++) {
  const k = j * W + i; if (!wet[k]) continue;
  const c = Math.max(Math.cos(latOf(j)), 0.05);
  U[k] = -(psi[k - W] - psi[k + W]) / (2 * dp);          // row j-1 is further north
  V[k] = (psi[j * W + (i + 1) % W] - psi[j * W + (i + W - 1) % W]) / (2 * dl * c);
  most = Math.max(most, Math.hypot(U[k], V[k]));
}
// scale: the strongest boundary current 1.3 m/s; then the wind's own drift,
// 2 % of a nominal 12 m/s wind, turned 40° to the right in the north (left in the south)
const spd = [];
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const k = j * W + i; if (!wet[k]) continue;
  const p = latOf(j);
  const b = belt(p), east = b.east, north = b.north;
  const turn = (p >= 0 ? -1 : 1) * 40 / DEG, de = east * Math.cos(turn) - north * Math.sin(turn), dn = east * Math.sin(turn) + north * Math.cos(turn);
  U[k] = U[k] / most * 1.3 + 0.24 * de * Math.min(1, Math.abs(p) * 6);
  V[k] = V[k] / most * 1.3 + 0.24 * dn * Math.min(1, Math.abs(p) * 6);
  spd.push(Math.hypot(U[k], V[k]));
}
spd.sort((a, b) => a - b);
// sanity: the trades push the sea west at 10-20°, the westerlies east at 40-50°
const band = (a, b) => { let s = 0, n = 0; for (let j = 0; j < H; j++) { const p = latOf(j) * DEG; if (p < a || p > b) continue; for (let i = 0; i < W; i++) { const k = j * W + i; if (wet[k]) { s += U[k]; n++; } } } return s / n; };
console.log(`currents: ${iters} sweeps (${Date.now() - t0} ms, last change ${change.toExponential(1)}); speed median ${spd[spd.length >> 1].toFixed(2)}, 95% ${spd[Math.floor(spd.length * 0.95)].toFixed(2)}, max ${spd[spd.length - 1].toFixed(2)} m/s; mean east speed 10–20°N ${band(10, 20).toFixed(2)}, 40–50°N ${band(40, 50).toFixed(2)}, 10–20°S ${band(-20, -10).toFixed(2)}, 40–50°S ${band(-50, -40).toFixed(2)}`);
const png = new PNG({ width: W, height: H });
for (let k = 0; k < N; k++) {
  const q = (v) => Math.max(1, Math.min(255, Math.round(128 + 127 * v / CURRENT_SCALE)));
  png.data[4 * k] = wet[k] ? q(U[k]) : 128; png.data[4 * k + 1] = wet[k] ? q(V[k]) : 128;
  png.data[4 * k + 2] = Math.round(sea[k] * 255); png.data[4 * k + 3] = 255;
}
fs.writeFileSync(path.join(OUT, 'currents.png'), PNG.sync.write(png));

// ------------------------------------------------------------------ rivers
const field = terrainField(unpackSnapshot(fs.readFileSync(path.join(OUT, 'terrain.json'), 'utf8'), new Uint8Array(fs.readFileSync(path.join(OUT, 'terrain.bin')))));
const L = field.landform, n = L.n, C = 6 * n * n, flow = L.flow, R = field.R;
const isSea = (i) => flow[i] & 16;
const rec = new Int32Array(C); for (let i = 0; i < C; i++) rec[i] = L.receiver(i);
const indeg = new Int32Array(C); for (let i = 0; i < C; i++) if (rec[i] !== i && !isSea(i)) indeg[rec[i]]++;
const acc = new Float64Array(C).fill(1), stack = [];
for (let i = 0; i < C; i++) if (!isSea(i) && !indeg[i]) stack.push(i);
while (stack.length) { const i = stack.pop(), q = rec[i]; if (q === i || isSea(i)) continue; acc[q] += acc[i]; if (!isSea(q) && --indeg[q] === 0) stack.push(q); }
const donors = new Map(); for (let i = 0; i < C; i++) if (!isSea(i) && rec[i] !== i) { const q = rec[i]; if (!donors.has(q)) donors.set(q, []); donors.get(q).push(i); }
const spot = (i) => L.spot(i, n, L.salt, {});
const lonLat = (p) => [Math.atan2(p.x, p.z) * DEG, Math.asin(Math.max(-1, Math.min(1, p.y))) * DEG];
// mouths with the most land above, off the ice, and not crowding each other
const mouths = []; for (let i = 0; i < C; i++) if (!isSea(i) && isSea(rec[i])) mouths.push(i);
mouths.sort((a, b) => acc[b] - acc[a]);
const picked = [];
for (const m of mouths) {
  if (picked.length >= RIVERS) break;
  const p = spot(m); if (Math.abs(lonLat(p)[1]) > 62) continue;
  if (picked.some((o) => { const q = spot(o); return p.x * q.x + p.y * q.y + p.z * q.z > Math.cos(600e3 / R); })) continue;
  picked.push(m);
}
const MIN_ACC = 40;          // cells (~1,700 km² of ground above): where a trunk is said to rise
const rivers = [];
for (const m of picked) {
  const path_ = [m]; let c = m;
  for (;;) {
    const d = donors.get(c); if (!d) break;
    let b = d[0]; for (const x of d) if (acc[x] > acc[b]) b = x;
    if (acc[b] < MIN_ACC) break;
    path_.push(b); c = b;
  }
  path_.reverse();                                   // source first
  const pts = path_.map((i, k) => {
    const p = spot(i), q = spot(rec[i]), run = Math.max(1, Math.acos(Math.min(1, p.x * q.x + p.y * q.y + p.z * q.z)) * R);
    const drop = Math.max(0, (L.bed[i] - L.bed[rec[i]]) * 0.5), slope = drop / run;
    // Manning-ish: faster on steeper and larger rivers, 0.3-2.5 m/s
    const half = waterWidth(L.widths[L.width[i]]), speed = Math.min(2.5, 0.3 + 9 * Math.sqrt(slope) * Math.pow(acc[i] / 1000, 0.15));
    const [lo_, la] = lonLat(p);
    return [+lo_.toFixed(4), +la.toFixed(4), Math.round(half), +speed.toFixed(2)];
  });
  // on into the sea, one node, so the water meets the coast
  const s = spot(rec[m]), [slo, sla] = lonLat(s), last = pts[pts.length - 1];
  pts.push([+slo.toFixed(4), +sla.toFixed(4), last[2], last[3]]);
  rivers.push({ cells: acc[m], points: pts });
  console.log(`river: ${pts.length} nodes, ${Math.round(pts.length * Math.PI / 2 * R / n / 1000)} km, mouth ${last[0].toFixed(1)}°, ${last[1].toFixed(1)}°, ${acc[m]} cells, half width ${pts[0][2]}–${last[2]} m`);
}
fs.writeFileSync(path.join(OUT, 'rivers.json'), JSON.stringify({ generator: 'tools/vesper/bake-flow.js', currentScale: CURRENT_SCALE, currents: { width: W, height: H }, rivers }) + '\n');
console.log('wrote currents.png and rivers.json');
