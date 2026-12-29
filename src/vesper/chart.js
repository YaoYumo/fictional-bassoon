// The Vesper chart: the concept maps baked by tools/vesper/bake-chart.py,
// decoded once and sampled by direction. Directions use the game's planet
// frame (y up). Longitude 0 faces +z and east is +x, the same way the concept
// viewer draws its globe, so the design maps and the planet line up.
import * as data from './chart-data.js';

const TAU = Math.PI * 2;
let decoded = null;

function bytes(b64) {
  if (typeof atob === 'function') {
    const s = atob(b64), out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  // eslint-disable-next-line no-undef
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

export function vesperChart() {
  if (decoded) return decoded;
  const { meta } = data;
  const crust = new Int8Array(bytes(data.crust).buffer);
  decoded = {
    meta,
    crust, crustW: meta.crust.w, crustH: meta.crust.h, crustScale: meta.crust.scale,
    rock: bytes(data.rock), ice: bytes(data.ice), salt: bytes(data.salt), shelf: bytes(data.shelf), albedo: bytes(data.albedo),
    fieldW: meta.fields.w, fieldH: meta.fields.h,
    basin: meta.basin,
  };
  return decoded;
}

// Fractional pixel coordinates of a unit direction on a w x h equirectangular grid.
function pixel(x, y, z, w, h, out) {
  const lon = Math.atan2(x, z), lat = Math.asin(Math.max(-1, Math.min(1, y)));
  out.u = (lon / TAU + 0.5) * w - 0.5;
  out.v = (0.5 - lat / Math.PI) * h - 0.5;
  return out;
}

const at = { u: 0, v: 0 };
// Bilinear, wrapping east-west and clamping at the poles. `stride` / `offset`
// pick one channel from interleaved data (the albedo is RGB).
function bilinear(arr, w, h, x, y, z, stride = 1, offset = 0) {
  pixel(x, y, z, w, h, at);
  const u0 = Math.floor(at.u), v0 = Math.floor(at.v), fu = at.u - u0, fv = at.v - v0;
  const ua = ((u0 % w) + w) % w, ub = (ua + 1) % w;
  const va = Math.max(0, Math.min(h - 1, v0)), vb = Math.max(0, Math.min(h - 1, v0 + 1));
  const s = (u, v) => arr[(v * w + u) * stride + offset];
  return (s(ua, va) * (1 - fu) + s(ub, va) * fu) * (1 - fv) + (s(ua, vb) * (1 - fu) + s(ub, vb) * fu) * fv;
}

// Signed distance-shaped height of the coast: > 0 land, < 0 sea, 0 on the
// shore of the concept map. Units as createCrustMap's `crust`.
export function chartCrust(x, y, z) {
  const c = vesperChart();
  return bilinear(c.crust, c.crustW, c.crustH, x, y, z) * c.crustScale;
}

// 0..1 fields.
export function chartRock(x, y, z) { const c = vesperChart(); return bilinear(c.rock, c.fieldW, c.fieldH, x, y, z) / 255; }
export function chartIce(x, y, z) { const c = vesperChart(); return bilinear(c.ice, c.fieldW, c.fieldH, x, y, z) / 255; }
export function chartSalt(x, y, z) { const c = vesperChart(); return bilinear(c.salt, c.fieldW, c.fieldH, x, y, z) / 255; }
export function chartShelf(x, y, z) { const c = vesperChart(); return bilinear(c.shelf, c.fieldW, c.fieldH, x, y, z) / 255; }

// sRGB 0..1 of the concept surface.
export function chartAlbedo(x, y, z, out = [0, 0, 0]) {
  const c = vesperChart();
  for (let k = 0; k < 3; k++) out[k] = bilinear(c.albedo, c.fieldW, c.fieldH, x, y, z, 3, k) / 255;
  return out;
}

// Where a direction sits relative to the drowned crater: angular distance from
// its centre over its radius (1 on the rim crest), and the bearing from the
// centre (0 east, PI/2 north) measured against the seaward breach.
export function basinFrame(x, y, z, out = {}) {
  const { centre: c, east: e, north: n, radius, breach } = vesperChart().basin;
  const d = Math.max(-1, Math.min(1, x * c[0] + y * c[1] + z * c[2]));
  const a = Math.acos(d);
  const px = x - c[0] * d, py = y - c[1] * d, pz = z - c[2] * d;
  const bearing = Math.atan2(px * n[0] + py * n[1] + pz * n[2], px * e[0] + py * e[1] + pz * e[2]);
  let off = bearing - breach; off = Math.atan2(Math.sin(off), Math.cos(off));
  out.r = a / radius; out.bearing = bearing; out.fromBreach = off;
  return out;
}

export function lonLatOf(x, y, z) {
  return { lon: Math.atan2(x, z) * 180 / Math.PI, lat: Math.asin(Math.max(-1, Math.min(1, y))) * 180 / Math.PI };
}

export function directionOf(lonDeg, latDeg) {
  const lon = lonDeg * Math.PI / 180, lat = latDeg * Math.PI / 180, c = Math.cos(lat);
  return { x: c * Math.sin(lon), y: Math.sin(lat), z: c * Math.cos(lon) };
}
