// Tiling 3D noise for the volumetric clouds, made once at load (no three.js,
// so it can be timed under node).
//   R: Perlin-Worley, the billowy body of a cloud (Schneider, "The real-time
//      volumetric cloudscapes of Horizon: Zero Dawn", 2015)
//   G: Worley fbm three octaves finer, which erodes the edges into wisps and curls
// Every octave has a whole number of cells across the tile, so the volume
// wraps seamlessly in all three axes.

function hash(x, y, z, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const mod = (a, n) => ((a % n) + n) % n;
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

// gradient noise with period P cells, x y z in cells; about −1..1
function perlin(x, y, z, P, s) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const u = fade(xf), v = fade(yf), w = fade(zf);
  const g = (i, j, k, dx, dy, dz) => {
    const h = Math.floor(hash(mod(xi + i, P), mod(yi + j, P), mod(zi + k, P), s) * 12);
    // the 12 edge directions of a cube
    const a = h < 4 ? dx : h < 8 ? dx : dy, b = h < 4 ? dy : h < 8 ? dz : dz;
    return ((h & 1) ? -a : a) + ((h & 2) ? -b : b);
  };
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(g(0, 0, 0, xf, yf, zf), g(1, 0, 0, xf - 1, yf, zf), u), l(g(0, 1, 0, xf, yf - 1, zf), g(1, 1, 0, xf - 1, yf - 1, zf), u), v),
    l(l(g(0, 0, 1, xf, yf, zf - 1), g(1, 0, 1, xf - 1, yf, zf - 1), u), l(g(0, 1, 1, xf, yf - 1, zf - 1), g(1, 1, 1, xf - 1, yf - 1, zf - 1), u), v), w);
}

// distance to the nearest feature point (one per cell), period P cells; 0..~1
function worley(x, y, z, P, s) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let best = 9;
  for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = xi + i, cy = yi + j, cz = zi + k, wx = mod(cx, P), wy = mod(cy, P), wz = mod(cz, P);
    const dx = cx + hash(wx, wy, wz, s) - x, dy = cy + hash(wx, wy, wz, s + 1) - y, dz = cz + hash(wx, wy, wz, s + 2) - z;
    const d = dx * dx + dy * dy + dz * dz; if (d < best) best = d;
  }
  return Math.min(1, Math.sqrt(best));
}

export function cloudNoise(N = 64) {
  const out = new Uint8Array(N * N * N * 2);
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i / N, y = j / N, z = k / N;
    let p = 0, a = 1, norm = 0;
    for (let o = 0, P = 4; o < 4; o++, P *= 2) { p += a * perlin(x * P, y * P, z * P, P, 11 + o); norm += a; a *= 0.5; }
    p = clamp01(p / norm * 0.9 + 0.5);
    const w = (P, s) => 1 - worley(x * P, y * P, z * P, P, s);
    const wf = w(4, 3) * 0.625 + w(8, 5) * 0.25 + w(16, 7) * 0.125;
    // Perlin remapped into the Worley cells: round billows with Perlin's connectivity
    const pw = clamp01((p - (wf - 1)) / (2 - wf) * 1.25 - 0.18);
    const g = w(12, 21) * 0.625 + w(24, 23) * 0.25 + w(48, 25) * 0.125;
    const o = 2 * ((k * N + j) * N + i);
    out[o] = Math.round(pw * 255); out[o + 1] = Math.round(clamp01(g) * 255);
  }
  // stretch each channel over the full range (2nd to 98th percentile)
  for (let c = 0; c < 2; c++) {
    const hist = new Uint32Array(256), n = N * N * N;
    for (let k = c; k < out.length; k += 2) hist[out[k]]++;
    let lo = 0, hi = 255, acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc < n * 0.02) lo = v; if (acc <= n * 0.98) hi = v; }
    for (let k = c; k < out.length; k += 2) out[k] = Math.round(clamp01((out[k] - lo) / Math.max(1, hi - lo)) * 255);
  }
  return { N, data: out };
}
