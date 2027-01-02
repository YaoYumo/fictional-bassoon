// 潮痕's ground at any resolution, without the Planet: the game's own
// TerrainHeightField rebuilt from the snapshot tools/vesper/bake-terrain.js
// writes (the same thing the game hands its terrain workers), plus what
// Planet.colorAt adds on top of it for this world (the authored palette, the
// sea, the salt and ice of the chart). Heights match Planet.height exactly
// and colours match Planet.colorAt (tools/vesper/vespertest.js checks both).
// No three.js, so it runs in a worker and under node.
import { TerrainHeightField } from '../../terrain-height-field.js';
import { landColourAt } from '../../landform/palette.js';
import { chartGroundFor, chartSeaFor } from '../attach.js';
import { clamp } from '../../noise.js';

// ---- the snapshot file: JSON with its typed arrays moved into one binary blob
const KINDS = { Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array };
export function packSnapshot(value) {
  const parts = []; let offset = 0;
  const json = JSON.stringify(value, (key, v) => {
    if (!ArrayBuffer.isView(v)) return v;
    const align = v.BYTES_PER_ELEMENT; offset = Math.ceil(offset / align) * align;
    const ref = { $typed: v.constructor.name, offset, length: v.length };
    parts.push({ offset, bytes: new Uint8Array(v.buffer, v.byteOffset, v.byteLength) });
    offset += v.byteLength;
    return ref;
  });
  const bin = new Uint8Array(offset);
  for (const p of parts) bin.set(p.bytes, p.offset);
  return { json, bin };
}
export function unpackSnapshot(json, bin) {
  const buffer = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
  return JSON.parse(json, (key, v) => v && typeof v === 'object' && v.$typed ? new KINDS[v.$typed](buffer, v.offset, v.length).slice() : v);
}

// ---- the field
export function terrainField(data) {
  const field = TerrainHeightField.fromSnapshot(data.snapshot);
  const extra = data.extra;
  field.pal = { ...(field.pal || {}), ...extra.pal };
  for (const key of ['R', 'seaLevel', 'hAmp', 'fullMaxFreq']) field[key] = extra[key];
  field.chartGround = chartGroundFor(field); field.chartSea = chartSeaFor();
  // landColourAt asks for the ground at full detail. A tile far coarser than
  // the smallest brooks can ask at its own: the same colours wherever there is
  // anything to see at that spacing, at a fraction of the cost (`groundFreq`).
  const groundAt = field.groundAt.bind(field);
  field.groundFreq = 0;
  field.groundAt = (dir, maxFreq = field.fullMaxFreq) => groundAt(dir, field.groundFreq || maxFreq);
  const out = { r: 0, g: 0, b: 0, setRGB(r, g, b) { this.r = r; this.g = g; this.b = b; return this; } };
  const sea = extra.pal.sea;
  // Planet.colorAt for a landform world (src/planet.js), into `rgb` (linear)
  field.colourAt = (dir, h, slope, maxFreq, rgb) => {
    if (h >= field.seaLevel) {
      landColourAt(field, dir, h, slope, out);
      rgb[0] = out.r; rgb[1] = out.g; rgb[2] = out.b;
      return rgb;
    }
    {
      const t = 1 - clamp((field.seaLevel - h) / (field.hAmp * 0.04), 0, 1);
      let k = sea.length - 1;
      if (t <= sea[0].t) k = 0;
      else for (let i = 1; i < sea.length; i++) if (t <= sea[i].t) { const a = sea[i - 1], b = sea[i], f = (t - a.t) / Math.max(1e-6, b.t - a.t); out.setRGB(a.c[0] + (b.c[0] - a.c[0]) * f, a.c[1] + (b.c[1] - a.c[1]) * f, a.c[2] + (b.c[2] - a.c[2]) * f); k = -1; break; }
      if (k >= 0) out.setRGB(...sea[k].c);
      field.chartSea(dir, h, out);
    }
    let m = 1;
    if (maxFreq >= 230) m = 1 + field.nB.noise(dir.x * 230, dir.y * 230, dir.z * 230) * 0.06;
    rgb[0] = out.r * m; rgb[1] = out.g * m; rgb[2] = out.b * m;
    return rgb;
  };
  return field;
}

// ---- tiles on the cube sphere
// The relief as coarse as the globe's maps (2048 across: tools/vesper/bake-viewer.js
// caps them at 2048 / 2.2). The viewer exaggerates this much of it and leaves
// the finer relief true, so close up a river bank stays a bank, not a cliff.
export const COARSE = 2048 / 2.2;

// Face k looks down axis A[k]; (a, b) in [-1, 1] across it map through tan so
// the cells come out nearly equal in area.
export const FACES = [
  { a: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] }, { a: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { a: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] }, { a: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { a: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] }, { a: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
];
export function faceDir(face, a, b, out) {
  const F = FACES[face], x = Math.tan(a * Math.PI / 4), y = Math.tan(b * Math.PI / 4);
  const dx = F.a[0] + x * F.u[0] + y * F.v[0], dy = F.a[1] + x * F.u[1] + y * F.v[1], dz = F.a[2] + x * F.u[2] + y * F.v[2];
  const l = Math.hypot(dx, dy, dz); out.x = dx / l; out.y = dy / l; out.z = dz / l;
  return out;
}

/**
 * One tile: (N+1)² vertices over the square (ix, iy) of face `face` at `level`,
 * then a skirt (the edge vertices again, hung down) to hide cracks between
 * levels. Returns transferable arrays: rel (3, the unit-sphere point less the
 * tile's centre, kept apart so that single precision stays fine to the
 * centimetre), dir (3), h (metres), grad (3, the tangent gradient of the
 * height in m/m: the normal is up − grad), hc and gradc (the same for the
 * relief only as fine as COARSE, which the viewer exaggerates; under the
 * sea the field's own heights at 4 × COARSE, for the shore's waves),
 * rgb (sRGB bytes, 4), skirt (metres to hang down, 0 on the tile itself),
 * hp (the parent tile's surface there: its heights at its own detail at
 * every other vertex, and along its triangles between them).
 */
// The finest relief a tile asks for, per radian of its vertex spacing: the
// octaves up to half this come in whole (src/noise.js frequencyBlend).
export const TILE_DETAIL = 2.86;
export function buildTile(field, { face, level, ix, iy, N = 32 }) {
  const n1 = N + 1, ring = N + 3, size = 2 / (1 << level), a0 = -1 + ix * size, b0 = -1 + iy * size;
  // angular spacing at the face centre is the widest: cap the detail to it
  const spacing = (Math.PI / 2) / (1 << level) / N, freq = Math.min(field.fullMaxFreq, TILE_DETAIL / spacing);
  const D = new Float64Array(ring * ring * 3), H = new Float64Array(ring * ring), HC = new Float64Array(ring * ring), d = { x: 0, y: 0, z: 0 };
  const G = field._ground && freq < field.fullMaxFreq ? new Array(ring * ring) : null, own = field._ground;
  // the parent's surface at each vertex (for the morph toward it, terrain-tiles.js):
  // its heights, at its own detail, at every other vertex, and between them
  // along its triangles (the diagonal from (i, j) to (i + 1, j + 1))
  // (the parent's triangles turn as its own do, quadFlips: so its heights on
  // its ring, one parent vertex beyond the edge as well)
  const n1p = N + 1, HPv = new Float64Array(n1p * n1p), freqP = Math.min(field.fullMaxFreq, TILE_DETAIL / (2 * spacing));
  const NP = N / 2, ringP = NP + 3, HPr = new Float64Array(ringP * ringP);
  // (the estuary drowned in the parent's surface as well: else, as a tile
  // morphs toward it, the levees it keeps rise through the water as dotted
  // lines of shore)
  const Cm = faceDir(face, a0 + size / 2, b0 + size / 2, {});
  const nearE = field.rivers ? riversNear(field.rivers, Cm, (Math.PI / 2) / (1 << level) * 0.75 + 30e3 / field.R) : null;
  const drownP = nearE && nearE.mouths.length;
  for (let J = 0; J < ringP; J++) for (let I = 0; I < ringP; I++) {
    faceDir(face, a0 + 2 * (I - 1) / N * size, b0 + 2 * (J - 1) / N * size, d);
    HPr[J * ringP + I] = field.height(d, freqP);
    if (drownP) { const g = field._ground, river = g && g.x === d.x && g.y === d.y && g.z === d.z ? g.river ?? 1e5 : 1e5; HPr[J * ringP + I] = drownAt(nearE, d.x, d.y, d.z, field.R, HPr[J * ringP + I], river); }
    if (I >= 1 && J >= 1 && I <= NP + 1 && J <= NP + 1) HPv[2 * (J - 1) * n1p + 2 * (I - 1)] = HPr[J * ringP + I];
  }
  const flipP = quadFlips(HPr, NP);
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
    if (!(i & 1) && !(j & 1)) continue;
    const i0 = Math.min(N - 2, i & ~1), j0 = Math.min(N - 2, j & ~1), i1 = i0 + 2, j1 = j0 + 2, fx = (i - i0) / 2, fy = (j - j0) / 2;
    const A = HPv[j0 * n1p + i0], B = HPv[j0 * n1p + i1], Cc = HPv[j1 * n1p + i0], Dd = HPv[j1 * n1p + i1];
    HPv[j * n1p + i] = flipP[(j0 / 2) * NP + i0 / 2]
      ? (fx + fy <= 1 ? A + fx * (B - A) + fy * (Cc - A) : Dd + (1 - fx) * (Cc - Dd) + (1 - fy) * (B - Dd))
      : (fx >= fy ? A + fx * (B - A) + fy * (Dd - B) : A + fy * (Cc - A) + fx * (Dd - Cc));
  }
  const RV = new Float32Array(ring * ring).fill(1e5), FX = new Float32Array(ring * ring), FY = new Float32Array(ring * ring), FZ = new Float32Array(ring * ring), HW = new Float32Array(ring * ring);
  for (let j = 0; j < ring; j++) for (let i = 0; i < ring; i++) {
    faceDir(face, a0 + (i - 1) / N * size, b0 + (j - 1) / N * size, d);
    const k = j * ring + i; D[3 * k] = d.x; D[3 * k + 1] = d.y; D[3 * k + 2] = d.z;
    H[k] = field.height(d, freq);
    // the river under it, if the ground was sampled here (the great rivers' own water, below)
    if (field.rivers) { const g = field._ground; RV[k] = g.x === d.x && g.y === d.y && g.z === d.z ? g.river ?? 1e5 : 1e5; if (RV[k] < 0) { FX[k] = g.fx || 0; FY[k] = g.fy || 0; FZ[k] = g.fz || 0; HW[k] = g.half || 0; } }
    // keep what the ground was like there: the colour asks again
    if (G && i && j && i < ring - 1 && j < ring - 1) G[k] = { ...field._ground };
  }
  // the coarse relief: smooth at this scale, so a sparse grid of it is enough
  // (Catmull-Rom between its points, over the ring's span and one point beyond)
  if (freq > COARSE) {
    const M = level <= 5 ? 64 : level <= 7 ? 32 : 16, span = (N + 2) / M, nodes = M + 3, Q = new Float64Array(nodes * nodes), q = {};
    for (let j = 0; j < nodes; j++) for (let i = 0; i < nodes; i++) {
      faceDir(face, a0 + ((i - 1) * span - 1) / N * size, b0 + ((j - 1) * span - 1) / N * size, q);
      Q[j * nodes + i] = field.height(q, COARSE);
    }
    const cr = (p0, p1, p2, p3, t) => p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
    const row = new Float64Array(4);
    for (let j = 0; j < ring; j++) {
      const y = j / span, jy = Math.min(M - 1, Math.floor(y)), ty = y - jy;
      for (let i = 0; i < ring; i++) {
        const x = i / span, ix_ = Math.min(M - 1, Math.floor(x)), tx = x - ix_;
        for (let r = 0; r < 4; r++) { const o = (jy + r) * nodes + ix_; row[r] = cr(Q[o], Q[o + 1], Q[o + 2], Q[o + 3], tx); }
        HC[j * ring + i] = cr(row[0], row[1], row[2], row[3], ty);
      }
    }
  } else HC.set(H);
  const R = field.R, nv = n1 * n1 + 4 * N, C = faceDir(face, a0 + size / 2, b0 + size / 2, {});
  // the estuary (freshAt): the low ground along the last kilometres of a
  // river's course drowned, as the sea drowns a river's mouth, so that the
  // river runs out into the sea in one body of water and not past islands and
  // levees a few decimetres high (each drawn with a shore of its own)
  if (drownP) for (let k = 0; k < ring * ring; k++) H[k] = drownAt(nearE, D[3 * k], D[3 * k + 1], D[3 * k + 2], R, H[k], RV[k]);
  const rel = new Float32Array(nv * 3), dir = new Float32Array(nv * 3), h = new Float32Array(nv), grad = new Float32Array(nv * 3), rgb = new Uint8Array(nv * 4), skirt = new Float32Array(nv);
  const hc = new Float32Array(nv), gradc = new Float32Array(nv * 3), c = [0, 0, 0], hp = new Float32Array(nv);
  const riv = new Float32Array(nv * 4), flow = new Float32Array(nv * 3), fresh = new Float32Array(nv);
  // the bed as the water's edge would have it: under the shallows (to 12 m)
  // the colour the ground would be there just above the sea (the beach's own
  // sand carried on under the water), elsewhere the vertex's own, so the
  // bed seen through the water meets the beach at the waterline in one colour
  const bed = new Uint8Array(nv * 4), c2 = [0, 0, 0];
  // under the sea, the depth smoothed over ~2 km (the relief four times as
  // fine as COARSE: it finds the shoreline to within centimetres of depth
  // but none of the fine bumps), farther out (past ~1-2.5 m) going over to
  // the relief twice as fine as COARSE, whose contours close on themselves
  // less (else the crests ring every hollow), asked of the field itself at each vertex:
  // the same wherever a tile asks, so that the shore's waves (water.js),
  // whose crests follow its contours, run on from tile to tile
  let SH = null;
  for (let k = 0; k < ring * ring; k++) if (H[k] < 0) { SH = new Float64Array(ring * ring); break; }
  if (SH) { const q = {}; for (let k = 0; k < ring * ring; k++) { q.x = D[3 * k]; q.y = D[3 * k + 1]; q.z = D[3 * k + 2]; const h4 = field.height(q, COARSE * 4), w = smooth(0.8, 2.5, -h4); SH[k] = w > 0 ? h4 + (field.height(q, COARSE * 2) - h4) * w : h4; } }
  const near = field.rivers ? riversNear(field.rivers, C, (Math.PI / 2) / (1 << level) * 0.75 + 30e3 / R) : null;
  const bend = near ? channelField(D, RV, FX, FY, FZ, HW, ring, R, spacing * R) : null;
  // the tangent gradient of heights A (m/m) at ring index k, from the neighbours' positions
  const slopeOf = (A, k, out, o3) => {
    const P = (q, t) => D[3 * q + t] * (R + A[q]), e = k + 1, w = k - 1, nn = k + ring, s = k - ring;
    const ax = P(e, 0) - P(w, 0), ay = P(e, 1) - P(w, 1), az = P(e, 2) - P(w, 2), bx = P(nn, 0) - P(s, 0), by = P(nn, 1) - P(s, 1), bz = P(nn, 2) - P(s, 2);
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const ux = D[3 * k], uy = D[3 * k + 1], uz = D[3 * k + 2];
    if (nx * ux + ny * uy + nz * uz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
    const cu = Math.max(0.05, nx * ux + ny * uy + nz * uz);
    out[o3] = ux - nx / cu; out[o3 + 1] = uy - ny / cu; out[o3 + 2] = uz - nz / cu;
    return cu;
  };
  const srgb = (v) => { v = Math.max(0, v); return Math.min(255, Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255)); };
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) {
    const k = (j + 1) * ring + i + 1, o = j * n1 + i, ux = D[3 * k], uy = D[3 * k + 1], uz = D[3 * k + 2];
    const cu = slopeOf(H, k, grad, 3 * o);
    if (HC === H || freq <= COARSE) gradc.set(grad.subarray(3 * o, 3 * o + 3), 3 * o); else slopeOf(HC, k, gradc, 3 * o);
    if (H[k] < 0) { slopeOf(SH, k, gradc, 3 * o); }
    dir[3 * o] = ux; dir[3 * o + 1] = uy; dir[3 * o + 2] = uz; h[o] = H[k]; hp[o] = HPv[o]; hc[o] = H[k] < 0 ? SH[k] : HC[k];
    rel[3 * o] = ux - C.x; rel[3 * o + 1] = uy - C.y; rel[3 * o + 2] = uz - C.z;
    d.x = ux; d.y = uy; d.z = uz;
    if (G) { field.groundFreq = freq; field._ground = G[k]; }
    field.colourAt(d, H[k], 1 - cu, freq, c);
    // about a river's mouth (freshAt): its fresh water, and the shore about
    // it not a beach of red sand but the river's mud, dark and wet
    const fr = near && near.mouths.length ? freshAt(near, ux, uy, uz, R, spacing * R, FRESH) : null;
    const mudK = fr && H[k] >= 0 ? fr[1] * (1 - smooth(1.5, 4.5, H[k])) : 0;
    if (mudK > 0) { field.colourAt(d, 6.5, 1 - cu, freq, c2); for (let t = 0; t < 3; t++) c[t] += (c2[t] * MUD[t] - c[t]) * mudK; }
    // (under its water the same mud: where a bank's foot is half water, half
    // ground, it shows as the bank, not as the open sea's blue)
    else if (fr && H[k] < 0 && fr[1] > 0) { field.colourAt(d, 6.5, 1 - cu, freq, c2); for (let t = 0; t < 3; t++) c[t] += (c2[t] * MUD[t] * 0.8 - c[t]) * fr[1]; }
    if (G) { field.groundFreq = 0; field._ground = own; }
    rgb[4 * o] = srgb(c[0]); rgb[4 * o + 1] = srgb(c[1]); rgb[4 * o + 2] = srgb(c[2]); rgb[4 * o + 3] = 255;
    if (H[k] < field.seaLevel && H[k] > field.seaLevel - 12) {
      if (G) { field.groundFreq = freq; field._ground = G[k]; }
      field.colourAt(d, field.seaLevel + 0.3, 1 - cu, freq, c2);
      if (fr && fr[1] > 0) { const cb = [c2[0], c2[1], c2[2]]; field.colourAt(d, 6.5, 1 - cu, freq, c2); for (let t = 0; t < 3; t++) c2[t] = cb[t] + (c2[t] * MUD[t] - cb[t]) * fr[1]; }
      if (G) { field.groundFreq = 0; field._ground = own; }
      bed[4 * o] = srgb(c2[0]); bed[4 * o + 1] = srgb(c2[1]); bed[4 * o + 2] = srgb(c2[2]); bed[4 * o + 3] = 255;
    } else for (let t = 0; t < 4; t++) bed[4 * o + t] = rgb[4 * o + t];
    riverAt(near, ux, uy, uz, R, RV[k], FX[k], FY[k], FZ[k], spacing * R, riv, flow, o, H[k], bend, k);
    // under the sea, into riv's first slot (no river there): how much of the
    // shore's waves to keep, none where the smoothed depth's contours bend
    // tightly (about a hollow or a shoal some tens of metres across, which
    // on a shelf this flat the crests would ring as no sea does)
    if (H[k] < 0) {
      const s = spacing * R, e = SH[k + 1], w = SH[k - 1], nn = SH[k + ring], ss = SH[k - ring], c0 = SH[k];
      const hx = (e - w) / (2 * s), hy = (nn - ss) / (2 * s), hxx = (e - 2 * c0 + w) / (s * s), hyy = (nn - 2 * c0 + ss) / (s * s);
      const hxy = (SH[k + ring + 1] - SH[k + ring - 1] - SH[k - ring + 1] + SH[k - ring - 1]) / (4 * s * s), g2 = hx * hx + hy * hy;
      const kap = g2 > 1e-14 ? Math.abs(hxx * hy * hy - 2 * hxy * hx * hy + hyy * hx * hx) / Math.pow(g2, 1.5) : 1;
      riv[4 * o] = 1 - smooth(0.0025, 0.008, kap);
      // and little where the river's water comes out: an estuary is calm
      if (fr) riv[4 * o] *= 1 - 0.9 * smooth(0.25, 0.9, fr[0]);
    }
    fresh[o] = fr ? fr[0] : 0;
    lo = Math.min(lo, H[k]); hi = Math.max(hi, H[k]);
  }
  // a tile coarser than the ground's finest colour (gravel, pits, the beds of
  // brooks) samples it into lone specks of another colour: give them their
  // neighbours' median (as tools/vesper/polish-albedo.py does the globe's).
  // Lines keep two like neighbours and stay; the edges stay as they are, so
  // that two tiles still meet
  if (spacing * R > 12) for (let pass = 0; pass < 2; pass++) despeckle(rgb, h, n1);
  // skirt: bottom, right, top, left edges, N vertices each
  const edge = [];
  for (let i = 0; i < N; i++) edge.push(i);                       // bottom (j = 0)
  for (let j = 0; j < N; j++) edge.push(j * n1 + N);              // right (i = N)
  for (let i = N; i > 0; i--) edge.push(N * n1 + i);              // top (j = N)
  for (let j = N; j > 0; j--) edge.push(j * n1);                  // left (i = 0)
  const hang = spacing * R * 1.5 + 0.05 * (hi - lo) + 2;
  edge.forEach((src, q) => {
    const o = n1 * n1 + q;
    for (let t = 0; t < 3; t++) { rel[3 * o + t] = rel[3 * src + t]; dir[3 * o + t] = dir[3 * src + t]; grad[3 * o + t] = grad[3 * src + t]; gradc[3 * o + t] = gradc[3 * src + t]; }
    h[o] = h[src]; hc[o] = hc[src]; hp[o] = hp[src]; for (let t = 0; t < 4; t++) { rgb[4 * o + t] = rgb[4 * src + t]; bed[4 * o + t] = bed[4 * src + t]; riv[4 * o + t] = riv[4 * src + t]; } skirt[o] = hang;
    for (let t = 0; t < 3; t++) flow[3 * o + t] = flow[3 * src + t];
    fresh[o] = fresh[src];
  });
  const index = tileIndex(N, quadFlips(H, N));
  return { rel, dir, h, hp, grad, hc, gradc, rgb, bed, skirt, riv, flow, fresh, index, lo, hi, freq, centre: [C.x, C.y, C.z] };
}

// Which way each quad of a tile's grid is cut in two. Always the same way, a
// crest or a gully running across the cut came out a sawtooth, a notch every
// quad; cut along the diagonal whose middle lies nearer the surface's own
// middle there (Catmull-Rom over the 4 x 4 heights about the quad), it
// follows them. `Hr`: the heights on the tile's ring (N + 3 across, one
// beyond each edge); 1 = cut from (i + 1, j) to (i, j + 1).
const CRW = [-1 / 16, 9 / 16, 9 / 16, -1 / 16];
export function quadFlips(Hr, N) {
  const ring = N + 3, flip = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let c = 0;
    for (let b = 0; b < 4; b++) { const r = (j + b) * ring + i; c += CRW[b] * (CRW[0] * Hr[r] + CRW[1] * Hr[r + 1] + CRW[2] * Hr[r + 2] + CRW[3] * Hr[r + 3]); }
    const k = (j + 1) * ring + i + 1, h00 = Hr[k], h10 = Hr[k + 1], h01 = Hr[k + ring], h11 = Hr[k + ring + 1];
    flip[j * N + i] = Math.abs((h10 + h01) / 2 - c) < Math.abs((h00 + h11) / 2 - c) ? 1 : 0;
  }
  return flip;
}

// ---- the great rivers (tools/vesper/bake-flow.js: rivers.json)
// Their courses as straight pieces between the drainage map's nodes, the
// way the terrain lays its reaches: [A (3), B (3), half width at A and B (m),
// speed at A and B (m/s), the course's way at A and B (3 + 3: the mean of the
// pieces either side, so that it turns smoothly through a node), 1 if B is
// the mouth] each. With the field, also where each meets the sea (`.mouths`:
// the point on its course where the ground first lies below the sea, walking
// up from its last node, which may lie out at sea; its way there, half width
// and speed).
export function prepareRivers(json, field = null) {
  const seg = [], dirOf = (lon, lat) => { const a = lon * Math.PI / 180, b = lat * Math.PI / 180; return [Math.cos(b) * Math.sin(a), Math.sin(b), Math.cos(b) * Math.cos(a)]; };
  const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }, mouths = [];
  for (const r of json.rivers) {
    const P = r.points.map((p) => dirOf(p[0], p[1])), n = P.length;
    const piece = (k) => unit([P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1], P[k + 1][2] - P[k][2]]);
    const way = P.map((_, k) => { const a = piece(Math.max(0, k - 1)), b = piece(Math.min(n - 2, k)); return unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]]); });
    for (let k = 0; k + 1 < n; k++) {
      const p = r.points[k], q = r.points[k + 1];
      seg.push(...P[k], ...P[k + 1], p[2], q[2], p[3], q[3], ...way[k], ...way[k + 1], k + 2 === n ? 1 : 0);
    }
    if (field) {
      // up the course from its end in steps of ~100 m until on land
      const R = field.R, q = {}, last = r.points[n - 1];
      let at = null;
      for (let k = n - 1; k > 0 && !at; k--) {
        const A = P[k], B = P[k - 1], len = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]) * R, steps = Math.max(1, Math.ceil(len / 100));
        for (let s2 = 0; s2 <= steps; s2++) {
          const t = s2 / steps; q.x = A[0] + (B[0] - A[0]) * t; q.y = A[1] + (B[1] - A[1]) * t; q.z = A[2] + (B[2] - A[2]) * t;
          const l = Math.hypot(q.x, q.y, q.z); q.x /= l; q.y /= l; q.z /= l;
          if (field.height(q, 2000) >= 0) { at = { p: [q.x, q.y, q.z], way: piece(k - 1).map((v) => v) }; break; }
        }
      }
      if (at) mouths.push({ ...at, half: last[2], speed: last[3] });
    }
  }
  const out = Float64Array.from(seg); out.mouths = mouths;
  return out;
}
const SEG = 17;
const NB = [-1, 1, 0, 0, -1, 1, -1, 1], NBj = [0, 0, -1, 1, -1, -1, 1, 1], VAL = new Float32Array(8);
function despeckle(rgb, h, n1) {
  const src = rgb.slice(0, n1 * n1 * 4), med = [0, 0, 0];
  for (let j = 1; j < n1 - 1; j++) for (let i = 1; i < n1 - 1; i++) {
    const o = j * n1 + i; if (h[o] < 0) continue;
    for (let t = 0; t < 3; t++) {
      for (let q = 0; q < 8; q++) VAL[q] = src[4 * ((j + NBj[q]) * n1 + i + NB[q]) + t];
      VAL.sort(); med[t] = (VAL[3] + VAL[4]) / 2;
    }
    const off = Math.abs(src[4 * o] - med[0]) + Math.abs(src[4 * o + 1] - med[1]) + Math.abs(src[4 * o + 2] - med[2]);
    if (off <= 26) continue;
    let same = 0;
    for (let q = 0; q < 8 && same < 2; q++) {
      const p = 4 * ((j + NBj[q]) * n1 + i + NB[q]);
      if (Math.abs(src[p] - src[4 * o]) + Math.abs(src[p + 1] - src[4 * o + 1]) + Math.abs(src[p + 2] - src[4 * o + 2]) < 15) same++;
    }
    if (same < 2) { rgb[4 * o] = med[0]; rgb[4 * o + 1] = med[1]; rgb[4 * o + 2] = med[2]; }
  }
}
function riversNear(S, C, angle) {
  const out = [], c = Math.cos(Math.min(angle, Math.PI));
  for (let s = 0; s < S.length; s += SEG) {
    if (S[s] * C.x + S[s + 1] * C.y + S[s + 2] * C.z > c || S[s + 3] * C.x + S[s + 4] * C.y + S[s + 5] * C.z > c) out.push(s);
  }
  const m = (S.mouths || []).filter((q) => q.p[0] * C.x + q.p[1] * C.y + q.p[2] * C.z > c);
  return out.length || m.length ? { S, list: out, mouths: m } : null;
}
// The river's own water as a field of currents, on the ring (where the tile
// is fine enough to have vertices in it): which way and how fast it runs at
// each vertex, as a real river does —
//   - the way the landform's channel runs there, smoothed over a few vertices
//     (its reaches are straight pieces), so that it turns through the bends;
//   - fastest in mid-channel, slower toward the banks (a turbulent profile:
//     the speed as the depth's 0.3rd power);
//   - in a bend the fastest water (the thalweg) thrown to the outer bank, the
//     inner bank slack, and behind the point of a tight bend an eddy that
//     runs back upstream.
// Out: per ring vertex [way (3, unit), speed's share (of the reach's mean)].
function channelField(D, RV, FX, FY, FZ, HW, ring, R, spacingM) {
  const n = ring * ring; let widest = 0;
  for (let k = 0; k < n; k++) if (RV[k] < 0) widest = Math.max(widest, HW[k]);
  if (widest < 2 * spacingM) return null;
  let T = new Float32Array(n * 3), T2 = new Float32Array(n * 3);
  const wet = (k) => RV[k] < 0 && (FX[k] || FY[k] || FZ[k]);
  for (let k = 0; k < n; k++) if (wet(k)) {
    let x = FX[k], y = FY[k], z = FZ[k]; const u = D[3 * k] * x + D[3 * k + 1] * y + D[3 * k + 2] * z;
    x -= u * D[3 * k]; y -= u * D[3 * k + 1]; z -= u * D[3 * k + 2]; const l = Math.hypot(x, y, z) || 1;
    T[3 * k] = x / l; T[3 * k + 1] = y / l; T[3 * k + 2] = z / l;
  }
  // smooth the way over the wet vertices about (as far as about the river is wide)
  const passes = Math.max(1, Math.min(6, Math.round(0.7 * widest / spacingM)));
  for (let p = 0; p < passes; p++) {
    T2.set(T);
    for (let j = 1; j < ring - 1; j++) for (let i = 1; i < ring - 1; i++) {
      const k = j * ring + i; if (!wet(k)) continue;
      let x = 2 * T[3 * k], y = 2 * T[3 * k + 1], z = 2 * T[3 * k + 2];
      for (let q = 0; q < 8; q++) { const m = k + NB[q] + NBj[q] * ring; if (!wet(m)) continue; x += T[3 * m]; y += T[3 * m + 1]; z += T[3 * m + 2]; }
      const l = Math.hypot(x, y, z) || 1; T2[3 * k] = x / l; T2[3 * k + 1] = y / l; T2[3 * k + 2] = z / l;
    }
    [T, T2] = [T2, T];
  }
  const out = new Float32Array(n * 4), K = new Float32Array(n), Lt = new Float32Array(n);
  // the curvature (1/m, + turning left) and which side of mid-channel (+1 the left bank)
  const solve = (ex, nx, k, out2) => {
    // the components a, b of the tangent vector v = a Ei + b Ej
    const ee = ex[0] * ex[0] + ex[1] * ex[1] + ex[2] * ex[2], en = ex[0] * nx[0] + ex[1] * nx[1] + ex[2] * nx[2], nn = nx[0] * nx[0] + nx[1] * nx[1] + nx[2] * nx[2], det = ee * nn - en * en || 1e-12;
    return (vx, vy, vz) => { const pe = vx * ex[0] + vy * ex[1] + vz * ex[2], pn = vx * nx[0] + vy * nx[1] + vz * nx[2]; out2[0] = (pe * nn - pn * en) / det; out2[1] = (pn * ee - pe * en) / det; return out2; };
  };
  const ab = [0, 0];
  for (let j = 1; j < ring - 1; j++) for (let i = 1; i < ring - 1; i++) {
    const k = j * ring + i; if (!wet(k)) continue;
    const Ei = [0, 1, 2].map((t) => (D[3 * (k + 1) + t] - D[3 * (k - 1) + t]) * R / 2), Ej = [0, 1, 2].map((t) => (D[3 * (k + ring) + t] - D[3 * (k - ring) + t]) * R / 2);
    const tx = T[3 * k], ty = T[3 * k + 1], tz = T[3 * k + 2], ux = D[3 * k], uy = D[3 * k + 1], uz = D[3 * k + 2];
    const lx = uy * tz - uz * ty, ly = uz * tx - ux * tz, lz = ux * ty - uy * tx;     // the left (up x along)
    const comp = solve(Ei, Ej, k, ab);
    const dT = (a, b, t) => (wet(a) && wet(b) ? (T[3 * a + t] - T[3 * b + t]) / 2 : 0);
    const [a1, b1] = comp(tx, ty, tz);
    let kap = 0; for (let t = 0; t < 3; t++) kap += (a1 * dT(k + 1, k - 1, t) + b1 * dT(k + ring, k - ring, t)) * [lx, ly, lz][t];
    const [a2, b2] = comp(lx, ly, lz);
    const dR = (a, b) => (RV[a] < 1e4 && RV[b] < 1e4 ? (RV[a] - RV[b]) / 2 : 0);
    K[k] = kap; Lt[k] = Math.sign(a2 * dR(k + 1, k - 1) + b2 * dR(k + ring, k - ring));
  }
  for (let k = 0; k < n; k++) {
    if (!wet(k)) continue;
    // the curvature as a share of the river's width, smoothed with its wet neighbours'
    let kap = 2 * K[k], c = 2; const i = k % ring, j = (k - i) / ring;
    if (i && j && i < ring - 1 && j < ring - 1) for (let q = 0; q < 8; q++) { const m = k + NB[q] + NBj[q] * ring; if (wet(m)) { kap += K[m]; c++; } }
    const half = Math.max(HW[k], 1), deep = Math.min(1, Math.max(0, -RV[k] / half)), across = Lt[k] * (1 - deep);
    const shift = Math.max(-0.8, Math.min(0.8, kap / c * half * 2.5));
    // + on the outer bank, - on the inner
    const outer = -shift * across;
    const eddy = smooth(0.2, 0.6, -outer) * smooth(0.25, 0.6, Math.abs(shift));
    const share = (0.12 + 1.1 * Math.pow(deep, 0.3)) * (1 + 0.7 * outer) * (1 - 1.7 * eddy);
    out[4 * k] = T[3 * k]; out[4 * k + 1] = T[3 * k + 1]; out[4 * k + 2] = T[3 * k + 2]; out[4 * k + 3] = share;
  }
  return out;
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// into riv[4o..]: the signed distance to the nearest course (m, which side by
// the sign, so that it can be interpolated across it), the distance to the
// edge of that river's own water (m, below zero in it: the landform's own),
// its half width and the tile's spacing;
// into flow[3o..] the way it runs (unit) times its speed
function riverAt(near, x, y, z, R, river, fx, fy, fz, spacingM, riv, flow, o, h, bend, k) {
  riv[4 * o] = 5e4; riv[4 * o + 1] = 5000; riv[4 * o + 3] = spacingM;
  flow[3 * o] = flow[3 * o + 1] = flow[3 * o + 2] = 0;
  if (!near) return;
  if (h < 0) { outflow(near.mouths, x, y, z, R, flow, o); return; }
  const S = near.S; let best = Infinity, bs = -1, bt = 0; if (!near.list.length) return;
  for (const s of near.list) {
    const ax = S[s], ay = S[s + 1], az = S[s + 2], bx = S[s + 3] - ax, by = S[s + 4] - ay, bz = S[s + 5] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by + (z - az) * bz) / (bx * bx + by * by + bz * bz)));
    const dx = x - ax - bx * t, dy = y - ay - by * t, dz = z - az - bz * t, d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < best) { best = d2; bs = s; bt = t; }
  }
  const dist = Math.sqrt(best) * R; if (dist > 5e4) return;
  const ax = S[bs], ay = S[bs + 1], az = S[bs + 2], bx = S[bs + 3], by = S[bs + 4], bz = S[bs + 5];
  // which side: the plane through the centre and the piece
  const side = (ay * bz - az * by) * x + (az * bx - ax * bz) * y + (ax * by - ay * bx) * z < 0 ? -1 : 1;
  const half = S[bs + 6] + (S[bs + 7] - S[bs + 6]) * bt, speed = S[bs + 8] + (S[bs + 9] - S[bs + 8]) * bt;
  // the ground's own signed distance to the water's edge (< 0 in it), for
  // this river only: the valleys that join it are cut off a little way out
  const own = dist < half + 2500, wet = own && river < 0;
  riv[4 * o] = side * dist; riv[4 * o + 1] = own ? Math.max(-2000, Math.min(river, 5000)) : 5000; riv[4 * o + 2] = half;
  if (h < 0) return;
  // the river's own field where the tile holds its channel; else the way
  // the landform's water runs, else down the course (turning through the nodes)
  const tA = bs + 10, tB = bs + 13;
  let ex = S[tA] + (S[tB] - S[tA]) * bt, ey = S[tA + 1] + (S[tB + 1] - S[tA + 1]) * bt, ez = S[tA + 2] + (S[tB + 2] - S[tA + 2]) * bt, f = Math.hypot(fx, fy, fz), share = 1;
  if (wet && bend && bend[4 * k + 3]) { ex = bend[4 * k]; ey = bend[4 * k + 1]; ez = bend[4 * k + 2]; share = bend[4 * k + 3]; }
  else if (wet && f > 1e-3) { ex = fx; ey = fy; ez = fz; }
  const dot = ex * x + ey * y + ez * z; ex -= dot * x; ey -= dot * y; ez -= dot * z;
  const m = speed * share / (Math.hypot(ex, ey, ez) || 1);
  flow[3 * o] = ex * m; flow[3 * o + 1] = ey * m; flow[3 * o + 2] = ez * m;
}

// How fresh the water is about a river's mouth, 0 (the sea's own) to 1 (the
// river's), and how near the mouth's own shore (for its mud), as an estuary
// is (upstream: src/webgpu/world/materials/ocean-wgsl.js, `fresh`): one field
// over river and sea alike, so that the river's muddy water does not stop at
// the waterline and the sea's start there. Up the lower course the water is
// the river's, and so are the lagoons and creeks it runs through; off the
// mouth its plume, thinning as it spreads and slows; and all the water about
// the mouth brackish and turbid, the tide stirring the mud.
const MUD = [0.62, 0.58, 0.55], FRESH = [0, 0, 0, 0], FRESH2 = [0, 0, 0, 0];

// The estuary drowned (buildTile; the scatter's ground, terrain-worker.js):
// the low ground along the last kilometres of a river's course, and all the
// river's own water there (`river`: the landform's signed distance to its
// edge, below zero in it), lowered to 1.2 m under the sea, so that the river
// runs out into the sea as one body of water, not past islands and levees a
// few decimetres high, nor as a river's surface standing among the sea's
function drownAt(near, x, y, z, R, H, river = 1e5) {
  if (H < -1.2 || H >= 6 || (H >= 4 && !(river < 15))) return H;
  const fr = freshAt(near, x, y, z, R, 0, FRESH2);
  if (!fr || fr[1] <= 0) return H;
  // (and a fringe of its banks, or a sliver of them shows between the two waters)
  const wet = river < 15 ? smooth(0.15, 0.55, fr[1]) * (1 - smooth(3, 6, H)) * (1 - smooth(4, 15, river)) : 0;
  const w = Math.max(wet, (1 - smooth(0.9 * fr[3], 1.4 * fr[3] + 150, fr[2])) * smooth(0, 0.6, fr[1]) * (1 - smooth(2, 4, H)));
  if (!(w > 0)) return H;
  // (no ground left a few centimetres over the water: such slivers, the
  // tops of levees half drowned, drew as dotted lines of shore across it)
  const H2 = H + (Math.min(H, -1.2) - H) * w;
  return w > 0.02 && H2 < 0.4 ? Math.min(H2, -0.2 - w) : H2;
}

/**
 * The ground at a unit direction as the tiles draw it, for the scatter
 * (terrain-worker.js): its height at `freq` (the estuary drowned) and, near
 * one of the great rivers, the signed distance to the edge of its water (m,
 * below zero in it) and its half width, else 5000 and 0; and how fresh the
 * water about a river's mouth is there (freshAt), else 0.
 * `near`: riversNear about the place (nearGround).
 */
export function nearGround(field, C, angle) { return field.rivers ? riversNear(field.rivers, C, angle) : null; }
export function groundAt(field, near, q, freq, out) {
  let H = field.height(q, freq);
  const g = field._ground, river = g && g.x === q.x && g.y === q.y && g.z === q.z ? g.river ?? 1e5 : 1e5;
  out[1] = 5000; out[2] = 0; out[3] = 0;
  if (near) {
    if (near.mouths.length) { H = drownAt(near, q.x, q.y, q.z, field.R, H, river); const fr = freshAt(near, q.x, q.y, q.z, field.R, 0, FRESH2); if (fr) out[3] = fr[0]; }
    const S = near.S; let best = Infinity, bs = -1, bt = 0;
    for (const s of near.list) {
      const ax = S[s], ay = S[s + 1], az = S[s + 2], bx = S[s + 3] - ax, by = S[s + 4] - ay, bz = S[s + 5] - az;
      const t = Math.max(0, Math.min(1, ((q.x - ax) * bx + (q.y - ay) * by + (q.z - az) * bz) / (bx * bx + by * by + bz * bz)));
      const dx = q.x - ax - bx * t, dy = q.y - ay - by * t, dz = q.z - az - bz * t, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < best) { best = d2; bs = s; bt = t; }
    }
    if (bs >= 0) {
      const dist = Math.sqrt(best) * field.R, half = S[bs + 6] + (S[bs + 7] - S[bs + 6]) * bt;
      if (dist < half + 2500) { out[1] = Math.max(-2000, Math.min(river, 5000)); out[2] = half; }
    }
  }
  out[0] = H;
  return out;
}
function freshAt(near, x, y, z, R, spacingM, out) {
  let f = 0, est = 0, e5 = 0, dc = Infinity, half = 300;
  for (const m of near.mouths) {
    const [mx, my, mz] = m.p, [tx, ty, tz] = m.way, hw = m.half;
    const px = (x - mx) * R, py = (y - my) * R, pz = (z - mz) * R, r = Math.hypot(px, py, pz);
    if (r > 30e3) continue;
    if (1 - smooth(7e3, 16e3, r) > est) half = hw;
    est = Math.max(est, 1 - smooth(7e3, 16e3, r)); e5 = Math.max(e5, 1 - smooth(4e3, 12e3, r));
    const along = px * tx + py * ty + pz * tz, side = Math.sqrt(Math.max(0, r * r - along * along));
    if (along > -2 * hw) {
      const a = Math.max(along, 0), wide = 2.5 * hw + 0.18 * a;
      f = Math.max(f, Math.exp(-a / (28 * hw)) * Math.exp(-((side / wide) ** 2)) * smooth(-2 * hw, 0, along));
    }
  }
  if (est > 0) {
    // the nearest piece of a course about the mouth
    const S = near.S;
    for (const s of near.list) {
      const ax = S[s], ay = S[s + 1], az = S[s + 2], bx = S[s + 3] - ax, by = S[s + 4] - ay, bz = S[s + 5] - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by + (z - az) * bz) / (bx * bx + by * by + bz * bz)));
      const qx = x - ax - bx * t, qy = y - ay - by * t, qz = z - az - bz * t;
      dc = Math.min(dc, Math.sqrt(qx * qx + qy * qy + qz * qz) * R);
    }
    f = Math.max(f, Math.exp(-((dc / 2000) ** 2)) * e5, 0.35 * e5);
  }
  out[0] = Math.min(1, f); out[1] = est; out[2] = dc; out[3] = half;
  return est > 0 || f > 0 ? out : null;
}

// off a river's mouth, in the sea: its outflow, a jet spreading as it slows
// (a turbulent plane jet: its width growing by an eighth of the way out, its
// middle slowing as one over the root of it), turning out to either side, and
// gone some tens of kilometres out
function outflow(mouths, x, y, z, R, flow, o) {
  let bestU = 0;
  for (const m of mouths) {
    const [mx, my, mz] = m.p, [tx, ty, tz] = m.way, hw = m.half;
    const px = (x - mx) * R, py = (y - my) * R, pz = (z - mz) * R, out = px * tx + py * ty + pz * tz;
    if (out < -hw || out > 100 * hw) continue;
    const lx = y * tz - z * ty, ly = z * tx - x * tz, lz = x * ty - y * tx, side = px * lx + py * ly + pz * lz;
    const wide = hw + 0.12 * Math.max(out, 0), uc = m.speed * Math.min(1, Math.sqrt(8 * hw / Math.max(out, 1))) * (1 - smooth(40 * hw, 90 * hw, out)) * smooth(-hw, 0, out);
    const u = uc * Math.exp(-((side / wide) ** 2)); if (u < 0.003 || u <= bestU) continue;
    bestU = u;
    let ex = tx + lx * 0.3 * side / wide, ey = ty + ly * 0.3 * side / wide, ez = tz + lz * 0.3 * side / wide;
    const dt = ex * x + ey * y + ez * z; ex -= dt * x; ey -= dt * y; ez -= dt * z; const k = u / (Math.hypot(ex, ey, ez) || 1);
    flow[3 * o] = ex * k; flow[3 * o + 1] = ey * k; flow[3 * o + 2] = ez * k;
  }
}

/** The index buffer every tile shares (the grid, then the skirt walls). */
export function tileIndex(N = 32, flip = null) {
  const n1 = N + 1, idx = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * n1 + i, b = a + 1, c = a + n1, d = c + 1;
    if (flip && flip[j * N + i]) idx.push(a, b, c, b, d, c);
    else idx.push(a, b, d, a, d, c);
  }
  const edge = [];
  for (let i = 0; i < N; i++) edge.push(i);
  for (let j = 0; j < N; j++) edge.push(j * n1 + N);
  for (let i = N; i > 0; i--) edge.push(N * n1 + i);
  for (let j = N; j > 0; j--) edge.push(j * n1);
  const E = edge.length;
  for (let q = 0; q < E; q++) {
    const a = edge[q], b = edge[(q + 1) % E], sa = n1 * n1 + q, sb = n1 * n1 + (q + 1) % E;
    idx.push(a, sa, b, b, sa, sb);
  }
  return new Uint16Array(idx);
}
