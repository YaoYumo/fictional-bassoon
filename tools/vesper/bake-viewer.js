// Bakes the maps the Vesper viewer (vesper.html) draws the planet from,
// straight from the game's Planet. This is the same height / colorAt /
// habitat code that preview-planet.js samples, written out as plain data
// rather than as a lit picture:
//
//   albedo.png    the ground's colour, sRGB, with no light baked in
//   height.png    metres over sea level, 16 bits in R (high byte) and G (low byte):
//                 h = (R * 256 + G) / 65535 * (HMAX - HMIN) + HMIN
//   habitat-a.png the densities of 铜卷叶, 风梳木 and 潮扇 in R, G, B
//   habitat-b.png the densities of 霜绒毯 and 盐窗囊 in R, G, and of 叠甲兽 in B
//   maps.json     sizes, the height range and the landmarks
//
// The habitats answer to the sea's currents as well (src/vesper/climate.js):
// currents.png (tools/vesper/bake-flow.js) is read when it is there.
//
//   node tools/vesper/bake-viewer.js [--w 2048] [--hw 1024] [--threads 2] [--out design/vesper/viewer] [--only habitat]
//   (--only habitat: the habitat maps and maps.json, the colours and heights left as they are)
//
// The colours cost about 0.7 ms a sample on one core, so the work is split
// across worker threads. Each worker builds its own Planet, about 5 s and 200 MB.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { PNG } from 'pngjs';
import { Color, Vector3 } from 'three';
import { vesperPlanet } from './fixture.js';

const HMIN = -12000, HMAX = 12000, NH = 6;      // the habitats: five plants and a creature
const dirAt = (u, v, out) => {
  const lon = (u - 0.5) * 2 * Math.PI, lat = (0.5 - v) * Math.PI, c = Math.cos(lat);
  return out.set(c * Math.sin(lon), Math.sin(lat), c * Math.cos(lon));
};

if (isMainThread) {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
  const W = Number(arg('w', 2048)), H = W / 2, HW = Number(arg('hw', 1024)), HH = HW / 2;
  const THREADS = Math.max(1, Number(arg('threads', Math.min(4, os.cpus().length))));
  const OUT = arg('out', 'design/vesper/viewer'), ONLY = arg('only', '');
  fs.mkdirSync(OUT, { recursive: true });
  const t0 = performance.now(), clock = () => ((performance.now() - t0) / 1000).toFixed(0) + ' s';

  const planet = await vesperPlanet();
  // one sample a pixel: a frequency cap at the pixel's own size, as the LOD would
  const freq = Math.min(planet.fullMaxFreq, W / 2.2);
  const heightBuf = new SharedArrayBuffer(W * H * 4), height = new Float32Array(heightBuf), d = new Vector3();
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) height[j * W + i] = planet.height(dirAt((i + 0.5) / W, (j + 0.5) / H, d), freq);
  console.log('heights', clock());

  const colourBuf = new SharedArrayBuffer(W * H * 12), habBuf = new SharedArrayBuffer(HW * HH * NH * 4);
  const done = new SharedArrayBuffer(8), progress = new Int32Array(done);
  const workers = Array.from({ length: THREADS }, (_, k) => new Promise((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { k, n: THREADS, W, H, HW, HH, freq, heightBuf, colourBuf, habBuf, done, OUT, ONLY } });
    w.on('message', resolve); w.on('error', reject);
    w.on('exit', (code) => code && reject(new Error('worker exit ' + code)));
  }));
  const tick = setInterval(() => console.log(`  colour rows ${progress[0]}/${H}, habitat rows ${progress[1]}/${HH}, ${clock()}`), 30000);
  await Promise.all(workers);
  clearInterval(tick);
  console.log('colours and habitats', clock());

  const colour = new Float32Array(colourBuf), hab = new Float32Array(habBuf);
  const srgb = (v) => { v = Math.max(0, v); const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; return Math.max(0, Math.min(255, Math.round(s * 255))); };
  function save(name, w, h, fill) {
    const png = new PNG({ width: w, height: h });
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const o = (j * w + i) * 4, px = fill(j * w + i); png.data[o] = px[0]; png.data[o + 1] = px[1]; png.data[o + 2] = px[2]; png.data[o + 3] = 255; }
    fs.writeFileSync(path.join(OUT, name), PNG.sync.write(png, { colorType: 2 }));
    console.log('wrote', path.join(OUT, name));
  }
  if (ONLY !== 'habitat') save('albedo.png', W, H, (k) => [srgb(colour[3 * k]), srgb(colour[3 * k + 1]), srgb(colour[3 * k + 2])]);
  if (ONLY !== 'habitat') save('height.png', W, H, (k) => { const q = Math.round(Math.max(0, Math.min(1, (height[k] - HMIN) / (HMAX - HMIN))) * 65535); return [q >> 8, q & 255, 0]; });
  const b = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  save('habitat-a.png', HW, HH, (k) => [b(hab[NH * k]), b(hab[NH * k + 1]), b(hab[NH * k + 2])]);
  save('habitat-b.png', HW, HH, (k) => [b(hab[NH * k + 3]), b(hab[NH * k + 4]), b(hab[NH * k + 5])]);

  const { VESPER } = await import('../../src/vesper/world.js');
  const { vesperChart } = await import('../../src/vesper/chart.js');
  const { SPECIES, FAUNA, TIDE } = await import('../../src/vesper/habitat.js');
  const chart = vesperChart();
  let lo = Infinity, hi = -Infinity; for (const h of height) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
  const meta = {
    generator: 'tools/vesper/bake-viewer.js', width: W, height: H, habitatWidth: HW, habitatHeight: HH,
    heightRange: [HMIN, HMAX], heightSeen: [Math.round(lo), Math.round(hi)], seaLevel: planet.seaLevel,
    radius: planet.R, gravity: planet.gravity / 9.81, name: VESPER.name, nameEn: VESPER.nameEn,
    rotationPeriodHours: VESPER.rotationPeriodHours, axialTilt: VESPER.axialTilt,
    basin: { ...VESPER.basin, radiusRad: chart.basin.radius }, saltBasin: VESPER.saltBasin,
    shares: chart.meta.shares, tide: TIDE,
    species: SPECIES.map((s, i) => ({ ...s, map: i < 3 ? ['a', i] : ['b', i - 3] })),
    fauna: FAUNA.map((s, i) => ({ ...s, map: ['b', 2 + i] })),
  };
  fs.writeFileSync(path.join(OUT, 'maps.json'), JSON.stringify(meta, null, 1) + '\n');
  console.log('done', clock());
  process.exit(0);
} else {
  const { k, n, W, H, HW, HH, freq, heightBuf, colourBuf, habBuf, done, OUT, ONLY } = workerData;
  const height = new Float32Array(heightBuf), colour = new Float32Array(colourBuf), hab = new Float32Array(habBuf), progress = new Int32Array(done);
  const planet = await vesperPlanet();
  const d = new Vector3(), c = new Color(), px = 2 * Math.PI * planet.R / W;
  // colours: rows k, k+n, ... (interleaved, so every worker sees all latitudes)
  for (let j = k; j < H && ONLY !== 'habitat'; j += n) {
    const cl = Math.max(0.05, Math.cos((0.5 - (j + 0.5) / H) * Math.PI));
    for (let i = 0; i < W; i++) {
      const at = j * W + i, e = height[j * W + (i + 1) % W], w = height[j * W + (i + W - 1) % W];
      const no = height[Math.max(0, j - 1) * W + i], so = height[Math.min(H - 1, j + 1) * W + i];
      const sx = (e - w) / (2 * px * cl), sy = (no - so) / (2 * px), tilt = Math.hypot(sx, sy), slope = 1 - 1 / Math.sqrt(1 + tilt * tilt);
      planet.colorAt(dirAt((i + 0.5) / W, (j + 0.5) / H, d), height[at], slope, freq, c);
      colour[3 * at] = c.r; colour[3 * at + 1] = c.g; colour[3 * at + 2] = c.b;
    }
    Atomics.add(progress, 0, 1);
  }
  // habitats at map scale: the footprint is the cell
  const { SPECIES, FAUNA } = await import('../../src/vesper/habitat.js');
  const cur = path.join(OUT, 'currents.png');
  if (fs.existsSync(cur)) { const { currents } = await import('../../src/vesper/climate.js'); planet.vesper.currents = currents(PNG.sync.read(fs.readFileSync(cur))); }
  const ALL = [...SPECIES, ...FAUNA], cell = 2 * Math.PI * planet.R / HW, out = {};
  for (let j = k; j < HH; j += n) {
    for (let i = 0; i < HW; i++) {
      planet.vesper.habitat(dirAt((i + 0.5) / HW, (j + 0.5) / HH, d), out, cell);
      ALL.forEach((s, q) => { hab[NH * (j * HW + i) + q] = out[s.id]; });
    }
    Atomics.add(progress, 1, 1);
  }
  parentPort.postMessage('ok');
}
