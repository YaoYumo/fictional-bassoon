// A strip of skies from the viewer's own air model (src/vesper/viewer/atmosphere.js),
// one band per sun height, the sun in the middle, 360° across, from 5° below
// the horizon to 60° up; tone mapped as the viewer does (ACES). Writes a PPM.
//   node tools/vesper/sky-preview.mjs [out.ppm] [sun heights in degrees, comma separated]
import fs from 'node:fs';
import { skyRadiance } from '../../src/vesper/viewer/atmosphere.js';
const R = 1062000, out = process.argv[2] || 'sky.ppm';
const suns = (process.argv[3] || '30,8,2,0,-2,-5,-9').split(',').map(Number);
const aces = (x) => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
const srgb = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
const W = 360, H = 70, img = Buffer.alloc(W * H * suns.length * 3);
suns.forEach((se, si) => {
  const mu = Math.sin(se * Math.PI / 180), s = [Math.sqrt(1 - mu * mu), mu, 0];
  for (let j = 0; j < H; j++) {
    const e = (60 - j * (65 / H)) * Math.PI / 180;
    for (let i = 0; i < W; i++) {
      const phi = (i - 180) * Math.PI / 180, v = [Math.cos(e) * Math.cos(phi), Math.sin(e), Math.cos(e) * Math.sin(phi)];
      const L = skyRadiance([0, R + 30, 0], v, s, R), o = ((si * H + j) * W + i) * 3;
      for (let k = 0; k < 3; k++) img[o + k] = Math.round(255 * srgb(aces(L[k])));
    }
  }
});
fs.writeFileSync(out, Buffer.concat([Buffer.from(`P6 ${W} ${H * suns.length} 255\n`), img]));
console.log(`${out}: ${suns.length} skies, sun at ${suns.join(', ')}°`);
