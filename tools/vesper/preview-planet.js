// Renders Vesper straight from the game's Planet (height + colorAt) to PNGs,
// without any GPU: a check that the authored chart, landform solve and palette
// give the world of the concept maps.
//
//   node tools/vesper/preview-planet.js [--w 1024] [--out design/vesper/preview] [--only habitat,globe]
//
// Writes surface.png (equirectangular colour), relief.png (shaded heights),
// habitat.png (where the five plants grow) and globe.png (the concept view).
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { Color, Vector3 } from 'three';
import { vesperPlanet } from './fixture.js';
import { SPECIES } from '../../src/vesper/habitat.js';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const W = Number(arg('w', 1024)), H = W / 2;
const OUT = arg('out', 'design/vesper/preview');
fs.mkdirSync(OUT, { recursive: true });

const t0 = performance.now();
const planet = await vesperPlanet();
console.log('planet built in', ((performance.now() - t0) / 1000).toFixed(1), 's');

const dirAt = (u, v, out = new Vector3()) => {
  const lon = (u - 0.5) * 2 * Math.PI, lat = (0.5 - v) * Math.PI, c = Math.cos(lat);
  return out.set(c * Math.sin(lon), Math.sin(lat), c * Math.cos(lon));
};
// one sample a pixel: a frequency cap at the pixel's own size, as the LOD would
const freq = Math.min(planet.fullMaxFreq, W / 2.2);
const height = new Float32Array(W * H), colour = new Float32Array(W * H * 3);
const d = new Vector3(), c = new Color();
const t1 = performance.now();
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) height[j * W + i] = planet.height(dirAt((i + 0.5) / W, (j + 0.5) / H, d), freq);
console.log('heights', ((performance.now() - t1) / 1000).toFixed(1), 's');
const px = 2 * Math.PI * planet.R / W;
const slopeAt = (i, j) => {
  const k = j * W + i, e = height[j * W + (i + 1) % W], w = height[j * W + (i + W - 1) % W];
  const n = height[Math.max(0, j - 1) * W + i], s = height[Math.min(H - 1, j + 1) * W + i];
  const cl = Math.max(0.05, Math.cos((0.5 - (j + 0.5) / H) * Math.PI));
  return [(e - w) / (2 * px * cl), (n - s) / (2 * px)];
};
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const k = j * W + i, [sx, sy] = slopeAt(i, j), tilt = Math.hypot(sx, sy), slope = 1 - 1 / Math.sqrt(1 + tilt * tilt);
  planet.colorAt(dirAt((i + 0.5) / W, (j + 0.5) / H, d), height[k], slope, freq, c);
  colour[3 * k] = c.r; colour[3 * k + 1] = c.g; colour[3 * k + 2] = c.b;
}
console.log('colours', ((performance.now() - t1) / 1000).toFixed(1), 's');

const srgb = (v) => { v = Math.max(0, v); const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; return Math.max(0, Math.min(255, Math.round(s * 255))); };
const ONLY = arg('only', '') ? arg('only').split(',') : null;
function save(name, w, h, fill) {
  if (ONLY && !ONLY.includes(name.replace(/\.png$/, ''))) return;
  const png = new PNG({ width: w, height: h });
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const o = (j * w + i) * 4, [r, g, b, a = 255] = fill(i, j); png.data[o] = r; png.data[o + 1] = g; png.data[o + 2] = b; png.data[o + 3] = a; }
  fs.writeFileSync(path.join(OUT, name), PNG.sync.write(png));
  console.log('wrote', path.join(OUT, name));
}
const sun = new Vector3(-0.62, 0.36, 0.695).normalize();
const lightAt = (i, j, k) => { const [sx, sy] = slopeAt(i, j); const nx = -sx * k, ny = -sy * k; const l = (-0.55 * nx + 0.55 * ny + 0.62) / Math.sqrt(nx * nx + ny * ny + 1); return Math.max(0.12, l * 1.25); };

save('surface.png', W, H, (i, j) => { const k = j * W + i, l = lightAt(i, j, 6); return [srgb(colour[3 * k] * l * 1.6), srgb(colour[3 * k + 1] * l * 1.6), srgb(colour[3 * k + 2] * l * 1.6)]; });
save('relief.png', W, H, (i, j) => {
  const k = j * W + i, h = height[k], l = lightAt(i, j, 10);
  if (h < 0) { const t = Math.min(1, -h / 4000); return [Math.round(30 * (1 - t) * l + 5), Math.round(90 * (1 - t) * l + 20), Math.round(120 * (1 - t) * l + 45)]; }
  const t = Math.min(1, h / 6000); return [Math.round((90 + 150 * t) * l), Math.round((110 + 110 * t) * l), Math.round((70 + 150 * t) * l)];
});

// habitat: a coarser grid, one colour a species over a dimmed surface
const HW = Math.min(W, 720), HH = HW / 2, hab = {}, tint = { copperCoil: [230, 120, 40], windHarp: [60, 220, 170], tidalVane: [255, 214, 60], frostWeave: [190, 60, 200], saltWindow: [255, 255, 255] };
// coastal species first, so the inland groves stay visible over them
const PAINT = ['copperCoil', 'tidalVane', 'saltWindow', 'frostWeave', 'windHarp'].map((id) => SPECIES.find((s) => s.id === id));
const cell = 2 * Math.PI * planet.R / HW, habitat = new Float32Array(HW * HH * 3), counts = Object.fromEntries(SPECIES.map((s) => [s.id, 0]));
const t2 = performance.now();
for (let j = 0; j < HH; j++) for (let i = 0; i < HW; i++) {
  planet.vesper.habitat(dirAt((i + 0.5) / HW, (j + 0.5) / HH, d), hab, cell);
  const k = j * HW + i, gi = Math.floor((i + 0.5) / HW * W), gj = Math.floor((j + 0.5) / HH * H), g = gj * W + gi;
  let r = colour[3 * g] * 0.7, gg = colour[3 * g + 1] * 0.7, b = colour[3 * g + 2] * 0.7;
  r = srgb(r); gg = srgb(gg); b = srgb(b);
  for (const s of PAINT) { const v = Math.min(1, Math.sqrt(hab[s.id]) * 1.25); if (v > 0.02) counts[s.id] += Math.cos((0.5 - (j + 0.5) / HH) * Math.PI); const [tr, tg, tb] = tint[s.id]; r += (tr - r) * v; gg += (tg - gg) * v; b += (tb - b) * v; }
  habitat[3 * k] = r; habitat[3 * k + 1] = gg; habitat[3 * k + 2] = b;
}
console.log('habitat', ((performance.now() - t2) / 1000).toFixed(1), 's', counts);
save('habitat.png', HW, HH, (i, j) => { const k = j * HW + i; return [habitat[3 * k] | 0, habitat[3 * k + 1] | 0, habitat[3 * k + 2] | 0]; });

// the concept view: the drowned crater a little right of centre
const G = Math.min(900, W), view = new Vector3(), lon0 = -0.12, lat0 = 0.22;
save('globe.png', G, G, (i, j) => {
  const x = (i - G / 2) / (G * 0.46), y = (G / 2 - j) / (G * 0.46), m = x * x + y * y;
  if (m > 1) { const a = Math.exp((1 - m) * 60) * 0.8; return [Math.round(60 * a), Math.round(140 * a), Math.round(200 * a)]; }
  const zz = Math.sqrt(1 - m);
  // rotate the view direction into the planet frame
  const cy = Math.cos(lat0), sy = Math.sin(lat0), b = y * cy + zz * sy, f = zz * cy - y * sy;
  const lon = Math.atan2(x, f) + lon0, lat = Math.asin(Math.max(-1, Math.min(1, b)));
  const u = (lon / (2 * Math.PI) + 0.5 + 1) % 1, v = 0.5 - lat / Math.PI;
  const gi = Math.min(W - 1, Math.floor(u * W)), gj = Math.min(H - 1, Math.floor(v * H)), k = gj * W + gi;
  view.set(x, y, zz);
  const lam = Math.max(0, sun.dot(view)), relief = lightAt(gi, gj, 5) / 0.95, l = (0.05 + 1.1 * Math.sqrt(lam)) * (0.6 + 0.4 * relief);
  // the limb's air glows where the sun reaches it, not round the night side
  const lit = Math.min(1, Math.max(0, (sun.dot(view) + 0.25) / 0.5)), rim = Math.pow(1 - zz, 3) * 0.6 * lit * lit * (3 - 2 * lit);
  return [srgb(colour[3 * k] * l * 1.5) + 60 * rim, srgb(colour[3 * k + 1] * l * 1.5) + 120 * rim, srgb(colour[3 * k + 2] * l * 1.5) + 170 * rim].map((v) => Math.min(255, Math.round(v)));
});
planet.dispose?.();
