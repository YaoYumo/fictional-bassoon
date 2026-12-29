// Vesper / 潮痕 contract test: the chart, the body as the game assembles it,
// the planet's landmarks against the atlas, the habitat rules and the five
// plant generators. Renderer-independent; run with `npm run test:vesper`.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { basinFrame, chartSalt, directionOf, lonLatOf, vesperChart } from '../../src/vesper/chart.js';
import { VESPER, VESPER_ID } from '../../src/vesper/world.js';
import { SPECIES, windAt } from '../../src/vesper/habitat.js';
import { FLORA, makePlant } from '../../src/vesper/flora/index.js';
import { toGLB } from '../../src/vesper/flora/glb.js';
import { vesperBody, vesperPlanet } from './fixture.js';

let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log('  ok', name); };
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} not within ${tol} of ${b}`);

console.log('Vesper chart');
const chart = vesperChart();
ok('shares follow the atlas (~52% water)', () => {
  const { land, underIce, salt } = chart.meta.shares;
  near(1 - land + underIce, 0.52, 0.03, 'water share');
  assert.ok(salt > 0.005 && salt < 0.03, 'salt crust share');
});
ok('directions round-trip (lon 0 = +z, east = +x, north = +y)', () => {
  for (const [lon, lat] of [[0, 0], [90, 0], [-120, 45], [170, -60]]) {
    const d = directionOf(lon, lat), back = lonLatOf(d.x, d.y, d.z);
    near(back.lon, lon, 1e-6, 'lon'); near(back.lat, lat, 1e-6, 'lat');
  }
  const e = directionOf(90, 0); near(e.x, 1, 1e-9, 'east');
});
ok('the crater basin frame: r = 0 at its centre, 1 on its rim', () => {
  const f = {}, c = VESPER.basin, rad = chart.basin.radius;
  const d = directionOf(c.lonDeg, c.latDeg); basinFrame(d.x, d.y, d.z, f); near(f.r, 0, 0.02, 'centre r');
  const rim = directionOf(c.lonDeg, c.latDeg + rad * 180 / Math.PI); basinFrame(rim.x, rim.y, rim.z, f); near(f.r, 1, 0.05, 'rim r');
});
ok('salt lies in the east lee basin', () => {
  const d = directionOf(70.9, 16.8); assert.ok(chartSalt(d.x, d.y, d.z) > 0.3, 'salt at the basin centroid');
  const w = directionOf(-60, 0); assert.equal(chartSalt(w.x, w.y, w.z), 0, 'no salt in the west sea');
});
ok('winds are unit tangents; at the crater\'s latitude they come in from the west breach', () => {
  const w = {}, d = directionOf(0, 16); windAt(d.x, d.y, d.z, w);
  near(Math.hypot(w.x, w.y, w.z), 1, 1e-6, '|wind|');
  near(w.x * d.x + w.y * d.y + w.z * d.z, 0, 1e-6, 'tangent');
  // the same belts landform/climate.js solves rain with: at 16°N the air moves
  // toward +x (chart east), so fog enters by the breach and the salt basin is the lee
  assert.ok(w.x > 0.5, 'blows toward the east at 16°N, lon 0');
});

console.log('Vesper body');
const body = vesperBody();
ok('the fixed host is tuned to the chart', () => {
  assert.equal(body.tuning.chart, VESPER_ID);
  assert.equal(body.spec.type, 'lush');
  near(body.spec.radius, VESPER.radiusMeters, 1, 'radius');
  near(body.spec.rotationPeriodHours, 31, 0.01, 'day');
});

const planet = await vesperPlanet();
const H = (lon, lat) => { const d = directionOf(lon, lat); return planet.height(new Vector3(d.x, d.y, d.z), planet.fullMaxFreq); };
ok('low gravity (~0.17 g)', () => near(planet.gravity / 9.81, 0.17, 0.02, 'g'));
ok('the landmarks stand where the atlas puts them', () => {
  const c = VESPER.basin, deg = chart.basin.radius * 180 / Math.PI;
  assert.ok(H(c.lonDeg, c.latDeg) < planet.seaLevel, 'the ring sea is drowned');
  // walk out from the centre along a bearing; the highest ground passed is the rim
  const walk = (dLon, dLat) => { let top = -Infinity; for (let k = 0.8 * deg; k <= 1.25 * deg; k += 0.25) top = Math.max(top, H(c.lonDeg + dLon * k / Math.cos(c.latDeg * Math.PI / 180), c.latDeg + dLat * k)); return top; };
  for (const [side, dLon, dLat] of [['north', 0, 1], ['east', 1, 0], ['south', 0, -1]]) assert.ok(walk(dLon, dLat) > 2000, `the ${side} rim stands high`);
  assert.ok(walk(-1, 0) < planet.seaLevel + 50, 'the west breach lies open at sea level');
  assert.ok(H(70.9, 16.8) > planet.seaLevel, 'the salt basin is dry land');
});
ok('the planet carries the chart hooks', () => {
  assert.equal(typeof planet.chartGround, 'function');
  assert.equal(typeof planet.vesper?.habitat, 'function');
});
ok('habitats: each species somewhere, never at sea, the right country', () => {
  const found = Object.fromEntries(SPECIES.map((s) => [s.id, 0])), out = {}, d = new Vector3();
  const W = 240, Hh = 120, cell = 2 * Math.PI * planet.R / W, side = { weather: 0, lee: 0 };
  for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
    const lon = (i + 0.5) / W * 360 - 180, lat = 90 - (j + 0.5) / Hh * 180, q = directionOf(lon, lat);
    planet.vesper.habitat(d.set(q.x, q.y, q.z), out, cell);
    for (const s of SPECIES) {
      const v = out[s.id]; assert.ok(v >= 0 && v <= 1, `${s.id} density in 0..1`);
      if (v > 0.02) found[s.id]++;
    }
    if (out.h + 2 * out.spread < planet.seaLevel - 5) for (const id of ['windHarp', 'frostWeave', 'saltWindow', 'copperCoil', 'tidalVane']) assert.ok(out[id] < 1e-6, `${id} out at sea`);
    if (out.h > 0) side[out.facing > 0.1 ? 'weather' : out.facing < -0.1 ? 'lee' : 'flat'] = (side[out.facing > 0.1 ? 'weather' : out.facing < -0.1 ? 'lee' : 'flat'] ?? 0) + out.windHarp;
    if (out.saltWindow > 0.05) assert.ok(out.salt > 0.2, 'salt windows only on the crust');
  }
  console.log('    cells (of 28,800):', JSON.stringify(found));
  for (const s of SPECIES) assert.ok(found[s.id] > 0, `${s.id} grows somewhere (map scale)`);
  assert.ok(side.weather > 5 * side.lee, `wind harps stand on weather slopes, not in the lee (${side.weather.toFixed(1)} vs ${side.lee.toFixed(1)})`);
});

console.log('Vesper flora');
ok('the registry matches the habitat ids', () => assert.deepEqual(Object.keys(FLORA).sort(), SPECIES.map((s) => s.id).sort()));
ok('铜卷叶 is the viewer\'s plant: seed 2718 -> 13 leaves, 123,720 tris, 27 cm', () => {
  const p = makePlant('copperCoil'); assert.equal(p.N, 13); assert.equal(p.tri, 123720); near(p.bounds[4], 0.27, 0.005, 'height');
});
for (const sp of Object.values(FLORA)) ok(`${sp.zh} ${sp.en}: sound meshes, deterministic, its size`, () => {
  for (const seed of sp.seeds.slice(0, 3)) for (const lod of [0, 1]) {
    const p = makePlant(sp.id, { seed, lod });
    assert.ok(p.M.length > 0 && p.tri > 0);
    for (const m of p.M) {
      const n = m.p.length / 3;
      assert.equal(m.n.length, m.p.length); assert.equal(m.rgb.length, m.p.length); assert.equal(m.uv.length, n * 2);
      assert.ok(m.mat >= 0 && m.mat <= 3, 'material class');
      for (let k = 0; k < m.idx.length; k++) assert.ok(m.idx[k] < n, `${m.name} index in range`);
      for (let k = 0; k < m.p.length; k++) assert.ok(Number.isFinite(m.p[k]) && Number.isFinite(m.n[k]), `${m.name} finite`);
    }
    const tall = p.bounds[4], [lo, hi] = SPECIES.find((s) => s.id === sp.id).size;
    assert.ok(tall >= lo * 0.95 && tall <= hi * 1.05, `${sp.id} seed ${seed} is ${tall.toFixed(3)} m, want ${lo}-${hi}`);
    if (lod) assert.ok(p.tri < makePlant(sp.id, { seed }).tri, 'lod is lighter');
  }
  const a = makePlant(sp.id), b = makePlant(sp.id);
  assert.equal(a.tri, b.tri); assert.deepEqual(a.bounds, b.bounds);
  assert.notDeepEqual(makePlant(sp.id, { seed: sp.seeds[1] }).bounds, a.bounds, 'seeds differ');
});
ok('GLB export: a valid glTF 2.0 container', () => {
  const glb = toGLB(makePlant('tidalVane', { lod: 1 }), FLORA.tidalVane);
  const v = new DataView(glb.buffer ?? glb, glb.byteOffset ?? 0);
  assert.equal(v.getUint32(0, true), 0x46546c67); assert.equal(v.getUint32(4, true), 2); assert.equal(v.getUint32(8, true), glb.byteLength);
});

console.log(`vespertest: ${passed} passed`);
