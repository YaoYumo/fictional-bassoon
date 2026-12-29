// Renders each Vesper plant (its default and a row of seeds) with the design
// viewer's rasterizer, and writes a GLB of every default plant.
//
//   node tools/vesper/preview-flora.js [--out design/vesper/preview] [--species windHarp] [--size 720]
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { FLORA } from '../../src/vesper/flora/index.js';
import { render } from '../../src/vesper/flora/raster.js';
import { toGLB } from '../../src/vesper/flora/glb.js';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = arg('out', 'design/vesper/preview'), only = arg('species', null), SIZE = Number(arg('size', 720));
fs.mkdirSync(OUT, { recursive: true });
const tex = ['cuticle', 'bark', 'membrane'].map((n) => PNG.sync.read(fs.readFileSync(`design/vesper/source/${n}.png`)).data);

function save(file, W, H, rgba, bg) {
  const png = new PNG({ width: W, height: H });
  for (let i = 0; i < W * H; i++) {
    const a = rgba[4 * i + 3] / 255;
    for (let k = 0; k < 3; k++) png.data[4 * i + k] = Math.round(rgba[4 * i + k] * a + bg[k] * (1 - a));
    png.data[4 * i + 3] = 255;
  }
  fs.writeFileSync(file, PNG.sync.write(png));
}
const BG = [236, 228, 216];
for (const sp of Object.values(FLORA)) {
  if (only && sp.id !== only) continue;
  const t = performance.now();
  const plant = sp.make({ ...sp.defaults });
  const view = { yaw: sp.view?.yaw ?? 0.05, pitch: sp.view?.pitch ?? 0.22, zoom: 1, fast: false, panX: 0, panY: 0 };
  save(path.join(OUT, `flora-${sp.id}.png`), SIZE, SIZE, render(plant, SIZE, SIZE, view, tex), BG);
  // a strip of seeds at the light LOD the game would instance
  const seeds = sp.seeds.slice(0, 4), cell = Math.round(SIZE / 2.4), strip = new Uint8ClampedArray(cell * seeds.length * cell * 4);
  seeds.forEach((seed, k) => {
    const px = render(sp.make({ ...sp.defaults, seed }), cell, cell, { ...view, fast: false }, tex);
    for (let y = 0; y < cell; y++) strip.set(px.subarray(y * cell * 4, (y + 1) * cell * 4), (y * cell * seeds.length + k * cell) * 4);
  });
  save(path.join(OUT, `flora-${sp.id}-seeds.png`), cell * seeds.length, cell, strip, BG);
  const low = sp.make({ ...sp.defaults, lod: 1 });
  fs.writeFileSync(path.join(OUT, `${sp.id}.glb`), toGLB(plant, sp));
  console.log(`${sp.zh} ${sp.en}: ${plant.tri.toLocaleString()} tris (light ${low.tri.toLocaleString()}), ${(plant.bounds[4] - plant.bounds[1]).toFixed(2)} m tall, ${((performance.now() - t) / 1000).toFixed(1)} s`);
}
