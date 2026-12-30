// Writes the terrain snapshot the viewer's workers rebuild the ground from
// (src/vesper/viewer/terrain-field.js): the game's own grid snapshot of the
// Vesper height field plus the palette Planet.colorAt paints it with.
//
//   node tools/vesper/bake-terrain.js [--out design/vesper/viewer]
//
// About 2.4 MB of tables (the landform's solved beds, drainage, noise
// permutations). A few seconds: no sampling, only the Planet's own build.
import fs from 'node:fs';
import path from 'node:path';
import { vesperPlanet } from './fixture.js';
import { packSnapshot } from '../../src/vesper/viewer/terrain-field.js';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = arg('out', 'design/vesper/viewer');
const planet = await vesperPlanet();
const p = planet.pal;
const extra = {
  R: planet.R, seaLevel: planet.seaLevel, hAmp: planet.hAmp, fullMaxFreq: planet.fullMaxFreq,
  pal: { cover: p.cover, snowLine: p.snowLine, capLat: p.capLat, sea: p.sea.map((s) => ({ t: s.t, c: [s.c.r, s.c.g, s.c.b] })) },
};
const { json, bin } = packSnapshot({ snapshot: planet.createGridSnapshot(), extra });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'terrain.json'), json + '\n');
fs.writeFileSync(path.join(OUT, 'terrain.bin'), bin);
console.log('wrote terrain.json', json.length, 'B and terrain.bin', bin.length, 'B');
process.exit(0);
