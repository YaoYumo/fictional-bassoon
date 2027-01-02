// What the plants and creatures of 潮痕 answer to besides the ground itself:
// how much sun a patch of it gets over the year, what the sea off its coast
// brings (warm water or cold, and the fog a cold current raises), and how wet
// the air is. habitat.js reads these; the viewer bakes them into its maps.
//
//   sunAt(dir, gx, gy, gz)   the year's mean daily sunlight on the ground there,
//                            1 = flat ground on the equator. A slope gets what
//                            flat ground gets where its face points (its
//                            "equivalent latitude"): a face turned to the
//                            equator more, one turned to the pole less.
//   currents(png)            the sea's surface currents (the viewer's
//                            currents.png: tools/vesper/bake-flow.js, a
//                            wind-driven gyre model) as a field over the land
//                            too: how warm the water off the coast runs (water
//                            carried poleward is warm, water carried toward the
//                            equator cold, as the Gulf Stream and the Humboldt),
//                            how much sea lies within ~150 km and which way it
//                            lies. Without the map (the game itself) there is
//                            no current: no warmth, no fog off the sea.
//   airAt(...)               from those and the wind: the onshore wind, the
//                            sea fog a cold current lays on a windward coast
//                            (the fog deserts of Namibia and Atacama) and the
//                            humidity, the ground's own moisture with the sea's.
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;

// the axial tilt (src/vesper/world.js: VESPER.axialTilt)
export const TILT = 0.33;
// mean daily insolation over a year on flat ground at latitude `lat` (radians),
// as a share of the top of the atmosphere's mean; tabled by the degree
const Q = (() => {
  const out = new Float64Array(181), N = 96;
  for (let k = 0; k <= 180; k++) {
    const phi = (k - 90) * Math.PI / 180;
    let s = 0;
    for (let i = 0; i < N; i++) {
      const dec = Math.asin(Math.sin(TILT) * Math.sin((i + 0.5) / N * 2 * Math.PI));
      const c = clamp(-Math.tan(phi) * Math.tan(dec), -1, 1), h0 = Math.acos(c);
      s += (h0 * Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.sin(h0)) / Math.PI;
    }
    out[k] = s / N;
  }
  const eq = out[90];
  for (let k = 0; k <= 180; k++) out[k] /= eq;
  return out;
})();
export function insolation(lat) {
  const x = clamp(lat * 180 / Math.PI + 90, 0, 180), k = Math.min(179, Math.floor(x));
  return Q[k] + (Q[k + 1] - Q[k]) * (x - k);
}

/** Sunlight on the ground at unit `dir` whose tangent gradient (uphill, rise over run) is g. */
export function sunAt(dir, gx = 0, gy = 0, gz = 0) {
  let nx = dir.x - gx, ny = dir.y - gy, nz = dir.z - gz;
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  // the face's own latitude; a face steeper than ~60° loses the sun's height as well
  const tilt = Math.acos(clamp(nx * dir.x + ny * dir.y + nz * dir.z, -1, 1));
  return insolation(Math.asin(clamp(ny, -1, 1))) * (1 - 0.35 * clamp((tilt - 1.0) / 0.5));
}

/**
 * The currents as a field over sea and land. `png`: { width, height, data }
 * (RGBA, row 0 north; R, G = 128 + 127 * v / scale east and north, B = sea share).
 */
export function currents(png, scale = 1.5) {
  const W = png.width, H = png.height, N = W * H, d = png.data;
  const sea = new Float32Array(N), warmS = new Float32Array(N), spdS = new Float32Array(N);
  for (let j = 0; j < H; j++) {
    const lat = (0.5 - (j + 0.5) / H) * Math.PI, pole = Math.sign(lat) || 1;
    // the water's poleward run against the mean of its latitude (a gyre's
    // whole interior drifts slowly equatorward, and is not the colder for it)
    let mean = 0, ns = 0;
    for (let i = 0; i < W; i++) { const k = j * W + i, s = d[4 * k + 2] / 255; mean += s * (d[4 * k + 1] - 128) / 127 * scale * pole; ns += s; }
    mean /= Math.max(ns, 1e-6);
    for (let i = 0; i < W; i++) {
      const k = j * W + i, e = (d[4 * k] - 128) / 127 * scale, n = (d[4 * k + 1] - 128) / 127 * scale, s = d[4 * k + 2] / 255;
      sea[k] = s;
      // warm where it runs poleward, cold where toward the equator (some 0.15 m/s is a strong boundary current)
      warmS[k] = s * clamp((n * pole - mean) / 0.15, -1, 1);
      spdS[k] = s * Math.hypot(e, n);
    }
  }
  // spread over ~150 km (the map's cells are ~13 km): box blurs, wrapping east-west
  const blur = (a, r) => {
    const t = new Float32Array(N), o = new Float32Array(N);
    for (let j = 0; j < H; j++) {
      let s = 0; for (let q = -r; q <= r; q++) s += a[j * W + ((q % W) + W) % W];
      for (let i = 0; i < W; i++) { t[j * W + i] = s / (2 * r + 1); s += a[j * W + (i + r + 1) % W] - a[j * W + (i - r + W) % W]; }
    }
    for (let i = 0; i < W; i++) for (let j = 0; j < H; j++) {
      let s = 0, n = 0; for (let q = Math.max(0, j - r); q <= Math.min(H - 1, j + r); q++) { s += t[q * W + i]; n++; }
      o[j * W + i] = s / n;
    }
    return o;
  };
  const twice = (a, r) => blur(blur(a, r), r);
  const marine = twice(sea, 6), warmB = twice(warmS, 6), spdB = twice(spdS, 6);
  const warm = new Float32Array(N), speed = new Float32Array(N), gE = new Float32Array(N), gN = new Float32Array(N);
  for (let k = 0; k < N; k++) { const m = Math.max(marine[k], 1e-3); warm[k] = clamp(warmB[k] / m, -1, 1); speed[k] = spdB[k] / m; }
  // which way the sea lies: up the gradient of the sea's share (east, north; per cell)
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, cl = Math.max(0.1, Math.cos((0.5 - (j + 0.5) / H) * Math.PI));
    gE[k] = (marine[j * W + (i + 1) % W] - marine[j * W + (i + W - 1) % W]) / (2 * cl);
    gN[k] = (marine[Math.max(0, j - 1) * W + i] - marine[Math.min(H - 1, j + 1) * W + i]) / 2;
  }
  const at = (a, u, v) => {
    const x = u * W - 0.5, y = clamp(v * H - 0.5, 0, H - 1), i0 = Math.floor(x), j0 = Math.floor(y), fx = x - i0, fy = y - j0;
    const i1 = ((i0 + 1) % W + W) % W, ia = ((i0 % W) + W) % W, j1 = Math.min(H - 1, j0 + 1);
    return (a[j0 * W + ia] * (1 - fx) + a[j0 * W + i1] * fx) * (1 - fy) + (a[j1 * W + ia] * (1 - fx) + a[j1 * W + i1] * fx) * fy;
  };
  return (dir, out = {}) => {
    const lon = Math.atan2(dir.x, dir.z), lat = Math.asin(clamp(dir.y, -1, 1)), u = lon / (2 * Math.PI) + 0.5, v = 0.5 - lat / Math.PI;
    out.marine = at(marine, u, v); out.warm = at(warm, u, v); out.speed = at(speed, u, v);
    out.seaE = at(gE, u, v); out.seaN = at(gN, u, v);
    // and cold water welling up along the eastern shore of an ocean (the sea
    // to the west) in the trades and the horse latitudes, where the wind runs
    // toward the equator along the coast and drives the surface water off it
    // (the Canary, Benguela, Humboldt and California currents)
    const a = Math.abs(lat) * 180 / Math.PI, gl = Math.hypot(out.seaE, out.seaN);
    const west = gl > 1e-5 ? clamp(-out.seaE / gl) : 0, coast = clamp(out.marine / 0.3) * (1 - clamp((out.marine - 0.85) / 0.15));
    out.upwell = west * coast * sm(6, 12, a) * (1 - sm(36, 46, a));
    out.warm = clamp(out.warm - 0.9 * out.upwell, -1, 1);
    return out;
  };
}

// The wind the currents were driven by (tools/vesper/bake-flow.js: the
// cloud deck's zonal belts, src/vesper/viewer/clouds.js zonal(), with the
// meridional part of src/vesper/viewer/water.js): a tangent vector (east +,
// north +) of about unit strength in the belts.
const sm = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export function beltWind(dir, out = {}) {
  const lat = Math.asin(clamp(dir.y, -1, 1)), a = Math.abs(lat) * 180 / Math.PI, s = Math.sign(lat);
  const east = -(1 - sm(4, 11, a)) + sm(8, 16, a) * (1 - sm(55, 68, a)) - 0.6 * sm(66, 76, a) * (1 - sm(84, 90, a));
  const north = s * (-0.5 * sm(3, 9, a) * (1 - sm(22, 30, a)) + 0.35 * sm(32, 40, a) * (1 - sm(55, 64, a)) - 0.3 * sm(66, 74, a) * (1 - sm(84, 90, a)));
  const r = 1 / Math.max(1e-6, Math.hypot(dir.x, dir.z)), ex = dir.z * r, ez = -dir.x * r, nx = -dir.y * dir.x * r, ny = 1 / r, nz = -dir.y * dir.z * r;
  out.x = east * ex + north * nx; out.y = north * ny; out.z = east * ez + north * nz;
  return out;
}

/**
 * The air over the ground: `moist` the landform's moisture (0..1), `sea` a
 * currents() sample (or null), `wind` the wind there (beltWind). Out: onshore (0..1), fog (0..1), humid (0..1).
 */
export function airAt(dir, moist, sea, wind, out = {}) {
  let onshore = 0, fog = 0, wet = 0;
  if (sea && sea.marine > 0.01) {
    // the wind's share blowing in off the sea: against the way the sea lies
    const r = 1 / Math.max(1e-6, Math.hypot(dir.x, dir.z)), ex = dir.z * r, ez = -dir.x * r, nx = -dir.y * dir.x * r, ny = 1 / r, nz = -dir.y * dir.z * r;
    const sx = sea.seaE * ex + sea.seaN * nx, sy = sea.seaN * ny, sz = sea.seaE * ez + sea.seaN * nz, sl = Math.hypot(sx, sy, sz);
    const coast = clamp(sea.marine / 0.35);
    onshore = sl > 1e-5 ? clamp(-(wind.x * sx + wind.y * sy + wind.z * sz) / sl) * coast : 0.5 * coast;
    // a cold current under an onshore wind: sea fog rolling in (strongest where it upwells along the coast)
    fog = onshore * clamp(-sea.warm * 1.4 + 0.15) * clamp(0.5 + sea.speed / 0.3);
    // a warm current: moist air and rain on the windward coast
    wet = onshore * clamp(sea.warm) * 0.45 + 0.15 * coast;
  }
  out.onshore = onshore; out.fog = clamp(fog); out.humid = clamp(0.8 * moist + wet + 0.35 * fog);
  return out;
}
