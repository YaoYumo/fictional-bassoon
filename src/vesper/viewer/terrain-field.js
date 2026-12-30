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
 * relief only as fine as COARSE, which the viewer exaggerates),
 * rgb (sRGB bytes, 4), skirt (metres to hang down, 0 on the tile itself).
 */
export function buildTile(field, { face, level, ix, iy, N = 32 }) {
  const n1 = N + 1, ring = N + 3, size = 2 / (1 << level), a0 = -1 + ix * size, b0 = -1 + iy * size;
  // angular spacing at the face centre is the widest: cap the detail to it
  const spacing = (Math.PI / 2) / (1 << level) / N, freq = Math.min(field.fullMaxFreq, 2.86 / spacing);
  const D = new Float64Array(ring * ring * 3), H = new Float64Array(ring * ring), HC = new Float64Array(ring * ring), d = { x: 0, y: 0, z: 0 };
  const G = field._ground && freq < field.fullMaxFreq ? new Array(ring * ring) : null, own = field._ground;
  for (let j = 0; j < ring; j++) for (let i = 0; i < ring; i++) {
    faceDir(face, a0 + (i - 1) / N * size, b0 + (j - 1) / N * size, d);
    const k = j * ring + i; D[3 * k] = d.x; D[3 * k + 1] = d.y; D[3 * k + 2] = d.z;
    H[k] = field.height(d, freq);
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
  const rel = new Float32Array(nv * 3), dir = new Float32Array(nv * 3), h = new Float32Array(nv), grad = new Float32Array(nv * 3), rgb = new Uint8Array(nv * 4), skirt = new Float32Array(nv);
  const hc = new Float32Array(nv), gradc = new Float32Array(nv * 3), c = [0, 0, 0];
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
    dir[3 * o] = ux; dir[3 * o + 1] = uy; dir[3 * o + 2] = uz; h[o] = H[k]; hc[o] = HC[k];
    rel[3 * o] = ux - C.x; rel[3 * o + 1] = uy - C.y; rel[3 * o + 2] = uz - C.z;
    d.x = ux; d.y = uy; d.z = uz;
    if (G) { field.groundFreq = freq; field._ground = G[k]; }
    field.colourAt(d, H[k], 1 - cu, freq, c);
    if (G) { field.groundFreq = 0; field._ground = own; }
    rgb[4 * o] = srgb(c[0]); rgb[4 * o + 1] = srgb(c[1]); rgb[4 * o + 2] = srgb(c[2]); rgb[4 * o + 3] = 255;
    lo = Math.min(lo, H[k]); hi = Math.max(hi, H[k]);
  }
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
    h[o] = h[src]; hc[o] = hc[src]; for (let t = 0; t < 4; t++) rgb[4 * o + t] = rgb[4 * src + t]; skirt[o] = hang;
  });
  return { rel, dir, h, grad, hc, gradc, rgb, skirt, lo, hi, freq, centre: [C.x, C.y, C.z] };
}

/** The index buffer every tile shares (the grid, then the skirt walls). */
export function tileIndex(N = 32) {
  const n1 = N + 1, idx = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * n1 + i, b = a + 1, c = a + n1, d = c + 1;
    idx.push(a, b, d, a, d, c);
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
