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
import { Crowd, gridTris } from '../../src/vesper/flora/kit.js';
import { vesperBody, vesperPlanet } from './fixture.js';
import fs from 'node:fs';
import { unpackSnapshot, terrainField, buildTile, tileIndex, prepareRivers, faceDir as faceDirOf } from '../../src/vesper/viewer/terrain-field.js';
import { seamlessCloudData } from '../../src/vesper/viewer/planet-view.js';
import { VESPER_RIVERS, nameRivers } from '../../src/vesper/rivers.js';
import { Group, PerspectiveCamera } from 'three';
import { sunTransmittance, skyRadiance } from '../../src/vesper/viewer/atmosphere.js';
import { seaState, WAVES } from '../../src/vesper/viewer/water.js';
import { zonal } from '../../src/vesper/viewer/clouds.js';
globalThis.addEventListener ??= () => {};
const { TerrainTiles } = await import('../../src/vesper/viewer/terrain-tiles.js');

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

{
  const { insolation, sunAt, currents, airAt, beltWind } = await import('../../src/vesper/climate.js');
  const { PNG } = await import('pngjs');
  ok('climate: the year\'s sun falls to the poles; a face to the equator gets more than one to the pole', () => {
    const q = [0, 20, 40, 60, 80].map((l) => insolation(l * Math.PI / 180));
    for (let i = 1; i < q.length; i++) assert.ok(q[i] < q[i - 1], 'less sun poleward');
    near(q[0], 1, 1e-9, 'the equator'); assert.ok(q[4] > 0.25 && q[4] < 0.5, `the polar sun ${q[4].toFixed(2)} (tilt 0.33)`);
    // at 45°N a 30° slope: facing south (uphill north) against facing north (uphill south)
    const d = directionOf(0, 45), north = { x: 0, y: Math.cos(Math.PI / 4), z: -Math.sin(Math.PI / 4) }, k = Math.tan(Math.PI / 6);
    const toSun = sunAt(d, north.x * k, north.y * k, north.z * k), away = sunAt(d, -north.x * k, -north.y * k, -north.z * k);
    assert.ok(toSun > 1.25 * sunAt(d) && away < 0.75 * sunAt(d), `south face ${toSun.toFixed(2)}, flat ${sunAt(d).toFixed(2)}, north face ${away.toFixed(2)}`);
  });
  ok('climate: the currents warm the western shores of the oceans and chill the eastern, where the fog comes in', () => {
    const at = currents(PNG.sync.read(fs.readFileSync('design/vesper/viewer/currents.png')));
    let warm = 0, cold = 0, fog = 0, n = 0; const s = {}, w = {}, a = {};
    for (let lat = -50; lat <= 50; lat += 2) for (let lon = -180; lon < 180; lon += 2) {
      const d = directionOf(lon, lat); at(d, s);
      if (s.marine < 0.2 || s.marine > 0.8) continue;      // the coasts
      n++; if (s.warm > 0.3) warm++; if (s.warm < -0.3) cold++;
      airAt(d, 0.3, s, beltWind(d, w), a); if (a.fog > 0.3) fog++;
      assert.ok(a.humid >= 0 && a.humid <= 1 && a.fog >= 0 && a.fog <= 1);
    }
    assert.ok(n > 200 && warm > 0.05 * n && cold > 0.05 * n, `coasts ${n}: warm ${warm}, cold ${cold}`);
    assert.ok(fog > 0 && fog < 0.5 * n, `sea fog on ${fog} coast cells`);
  });
  const { KINDS } = await import('../../src/vesper/viewer/surface-scatter.js');
  ok('the scatter: a kind for every plant, the boulders, reefs and river-bank stones, the shellback; none out at sea', () => {
    const ids = KINDS.map((k) => k.id).sort();
    assert.deepEqual(ids, [...SPECIES.map((s) => s.id), 'rocks', 'reef', 'bankRocks', 'shellback'].sort());
    const dry = { edge: 5000, half: 0, fresh: 0 }, m = { windHarp: 1 };
    for (const k of KINDS) { assert.equal(k.gate(-3, 0.1, m, dry), 0, `${k.id} not 3 m under the sea`); assert.ok(k.cell > 0 && k.reach > k.cell); }
    // the reef: from a metre under the sea to a few metres up the shore, not in an estuary
    const reef = KINDS.find((k) => k.id === 'reef');
    assert.ok(reef.gate(-0.5, 0.1, m, dry) > 0.9 && reef.gate(1.5, 0.1, m, dry) > 0.9 && reef.gate(8, 0.1, m, dry) === 0);
    assert.equal(reef.gate(0.5, 0.1, m, { ...dry, fresh: 0.8 }), 0);
    // the banks: both sides of a river 100 m across (its half 50 m), at the water's edge and a little into it, not mid-stream
    const bank = KINDS.find((k) => k.id === 'bankRocks'), river = (edge) => bank.gate(3, 0.1, m, { edge, half: 50, fresh: 0 });
    assert.ok(river(-3) > 0.9 && river(10) > 0.9 && river(-40) === 0 && river(60) === 0 && bank.gate(3, 0.1, m, dry) === 0);
    // nothing else in a river's water
    for (const k of KINDS) if (k.id !== 'bankRocks') assert.equal(k.gate(14, 0.1, m, { edge: -5, half: 50, fresh: 0 }), 0, `${k.id} not in the river`);
  });
}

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
console.log('Viewer terrain (design/vesper/viewer/terrain.*, src/vesper/viewer/terrain-field.js)');
{
  const json = fs.readFileSync(new URL('../../design/vesper/viewer/terrain.json', import.meta.url), 'utf8');
  const field = terrainField(unpackSnapshot(json, new Uint8Array(fs.readFileSync(new URL('../../design/vesper/viewer/terrain.bin', import.meta.url)))));
  ok('the snapshot gives the Planet\'s own heights and colours (re-bake with tools/vesper/bake-terrain.js if not)', () => {
    const d = new Vector3(), c = { r: 0, g: 0, b: 0, setRGB(r, g, b) { this.r = r; this.g = g; this.b = b; return this; }, copy(o) { return this.setRGB(o.r, o.g, o.b); }, lerp(o, t) { return this.setRGB(this.r + (o.r - this.r) * t, this.g + (o.g - this.g) * t, this.b + (o.b - this.b) * t); } }, rgb = [0, 0, 0];
    for (let k = 0; k < 400; k++) {
      d.set(Math.sin(k * 1.37), Math.cos(k * 0.71), Math.sin(k * 2.13 + 1)).normalize();
      for (const f of [900, 60000]) {
        const h = planet.height(d, f); assert.equal(field.height(d, f), h, 'height');
        planet.colorAt(d, h, (k % 7) * 0.05, f, c); field.colourAt(d, h, (k % 7) * 0.05, f, rgb);
        near(rgb[0], c.r, 1e-9, 'red'); near(rgb[1], c.g, 1e-9, 'green'); near(rgb[2], c.b, 1e-9, 'blue');
      }
    }
  });
  ok('a tile: finite, a skirt round it, every index in range', () => {
    const N = 16, t = buildTile(field, { face: 2, level: 10, ix: 511, iy: 600, N }), nv = (N + 1) ** 2 + 4 * N;
    assert.equal(t.h.length, nv); assert.equal(t.rgb.length, nv * 4);
    for (const a of [t.rel, t.dir, t.h, t.grad, t.hc, t.gradc]) for (const v of a) assert.ok(Number.isFinite(v));
    assert.ok(t.skirt.slice(0, (N + 1) ** 2).every((v) => v === 0) && t.skirt.slice((N + 1) ** 2).every((v) => v > 0));
    for (const i of tileIndex(N)) assert.ok(i < nv);
    near(t.h[0], planet.height(new Vector3(...t.dir.slice(0, 3)).normalize(), t.freq), 0.05, 'corner height');
  });
  ok('the sky: blue by day, a red sun and an orange horizon at sunset, a violet twilight', () => {
    const R = 1062000, o = [0, R + 30, 0], sun = (deg) => [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180), 0];
    const noon = sunTransmittance(o, sun(80), R), low = sunTransmittance(o, sun(2), R);
    assert.ok(noon[2] / noon[0] > 0.45, `noon sun ${noon}`);
    assert.ok(low[2] / low[0] < 0.1 && low[0] > 0.1, `low sun ${low}`);
    const zen = skyRadiance(o, [0, 1, 0], sun(60), R);
    assert.ok(zen[2] > zen[1] && zen[1] > zen[0], `noon zenith ${zen}`);
    const hz = skyRadiance(o, [Math.cos(0.02), Math.sin(0.02), 0], sun(0), R);
    assert.ok(hz[0] > 1.5 * hz[2], `sunset horizon ${hz}`);
    const dusk = skyRadiance(o, [0, 1, 0], sun(-4), R);
    assert.ok(dusk[2] > dusk[1] && dusk[0] > dusk[1], `twilight zenith ${dusk}`);
    assert.deepEqual(sunTransmittance(o, sun(-10), R), [0, 0, 0]);
  });
  ok('a coarse tile has no lone specks of colour (they alias into dandruff)', () => {
    const N = 64, n1 = N + 1, t = buildTile(field, { face: 0, level: 8, ix: 128, iy: 85, N });
    let specks = 0, land = 0;
    for (let j = 1; j < N; j++) for (let i = 1; i < N; i++) {
      const o = j * n1 + i; if (t.h[o] < 0) continue; land++;
      const nb = [-1, 1, -n1, n1, -n1 - 1, -n1 + 1, n1 - 1, n1 + 1].map((k) => o + k);
      const dist = (p) => Math.abs(t.rgb[4 * p] - t.rgb[4 * o]) + Math.abs(t.rgb[4 * p + 1] - t.rgb[4 * o + 1]) + Math.abs(t.rgb[4 * p + 2] - t.rgb[4 * o + 2]);
      if (nb.every((p) => dist(p) > 40)) specks++;
    }
    assert.ok(land > 1000, 'a tile on land');
    assert.ok(specks / land < 0.003, `${specks} specks in ${land}`);
  });
  ok('rivers: a few, each from land down to the sea, and a tile on one finds its water', () => {
    const json = JSON.parse(fs.readFileSync('design/vesper/viewer/rivers.json', 'utf8'));
    assert.ok(json.rivers.length >= 3 && json.rivers.length <= 8, 'a few rivers');
    for (const r of json.rivers) {
      const P = r.points, dir = (p) => directionOf(p[0], p[1]);
      assert.ok(planet.height(dir(P[0]), planet.fullMaxFreq) > 0, 'rises on land');
      assert.ok(P.every((p) => p[2] > 0 && p[2] < 1000 && p[3] > 0), 'widths and speeds');
    }
    field.rivers = prepareRivers(json);
    // a tile 20 m a vertex across the middle of the first river: its own water is there
    const P = json.rivers[0].points[Math.floor(json.rivers[0].points.length / 2)], d = directionOf(P[0], P[1]);
    let wet = 0, best = { c: -2 };
    for (let f = 0; f < 6; f++) for (let iy = 0; iy < 64; iy++) for (let ix = 0; ix < 64; ix++) {
      const n = 64, a = -1 + (ix + 0.5) * 2 / n, b = -1 + (iy + 0.5) * 2 / n, o = {};
      faceDirOf(f, a, b, o); const c = o.x * d.x + o.y * d.y + o.z * d.z; if (c > best.c) best = { c, f, ix, iy };
    }
    const t = buildTile(field, { face: best.f, level: 6, ix: best.ix, iy: best.iy, N: 32 });
    for (let k = 0; k < 33 * 33; k++) if (t.riv[4 * k + 1] < 0) wet++;
    field.rivers = null;
    assert.ok(wet > 0, 'some ground under the river');
    assert.ok(t.riv.every(Number.isFinite) && t.flow.every(Number.isFinite));
  });
  ok('river flow field: fast mid-channel, slow at the banks, turning with the channel; an outflow off each mouth', () => {
    const json = JSON.parse(fs.readFileSync('design/vesper/viewer/rivers.json', 'utf8'));
    field.rivers = prepareRivers(json, field);
    assert.equal(field.rivers.mouths.length, json.rivers.length, 'a mouth to each river');
    // the tile ~6 m a vertex in the first southern river's channel (river 1, node 27)
    const tileAt = (lat, lon, level, N) => {
      const d = directionOf(lon, lat); let best = { c: -2 };
      for (let f = 0; f < 6; f++) { const o = {}; faceDirOf(f, 0, 0, o); const c = o.x * d.x + o.y * d.y + o.z * d.z; if (c > best.c) best = { c, f, ix: 0, iy: 0 }; }
      for (let L = 1; L <= level; L++) {
        let bb = { c: -2 };
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          const ix = best.ix * 2 + dx, iy = best.iy * 2 + dy, o = {}; faceDirOf(best.f, -1 + (ix + 0.5) * 2 / (1 << L), -1 + (iy + 0.5) * 2 / (1 << L), o);
          const c = o.x * d.x + o.y * d.y + o.z * d.z; if (c > bb.c) bb = { c, f: best.f, ix, iy };
        }
        best = bb;
      }
      return buildTile(field, { face: best.f, level, ix: best.ix, iy: best.iy, N });
    };
    const P = json.rivers[1].points[27], t = tileAt(P[1], P[0], 10, 64), n = 65 * 65;
    let mid = 0, nm = 0, bank = 0, nb = 0; const ways = [];
    for (let k = 0; k < n; k++) {
      const e = t.riv[4 * k + 1], half = t.riv[4 * k + 2]; if (e >= 0) continue;
      const sp = Math.hypot(t.flow[3 * k], t.flow[3 * k + 1], t.flow[3 * k + 2]);
      if (-e > 0.6 * half) { mid += sp; nm++; } else if (-e < 0.15 * half) { bank += sp; nb++; }
      if (sp > 0.05) ways.push([t.flow[3 * k] / sp, t.flow[3 * k + 1] / sp, t.flow[3 * k + 2] / sp]);
    }
    assert.ok(nm > 20 && nb > 20, 'mid-channel and banks on the tile');
    assert.ok(mid / nm > 1.3 * (bank / nb), `faster in the middle (${(mid / nm).toFixed(2)} against ${(bank / nb).toFixed(2)} m/s)`);
    let least = 1; for (const w of ways) least = Math.min(least, w[0] * ways[0][0] + w[1] * ways[0][1] + w[2] * ways[0][2]);
    assert.ok(least < Math.cos(25 * Math.PI / 180), 'not all one way');
    const m = field.rivers.mouths[1], lon = Math.atan2(m.p[0], m.p[2]) * 180 / Math.PI, lat = Math.asin(m.p[1]) * 180 / Math.PI;
    const s = tileAt(lat - 0.05, lon, 7, 32); let jet = 0;
    for (let k = 0; k < 33 * 33; k++) if (s.h[k] < 0 && Math.hypot(s.flow[3 * k], s.flow[3 * k + 1], s.flow[3 * k + 2]) > 0.1) jet++;
    field.rivers = null;
    assert.ok(jet > 5, 'its outflow runs out into the sea');
  });
  ok('an estuary: one water from river to sea, fresh and calm at the mouth, no beach of red sand about it', () => {
    const json = JSON.parse(fs.readFileSync('design/vesper/viewer/rivers.json', 'utf8'));
    field.rivers = prepareRivers(json, field);
    // the 红滩河's mouth, on a tile ~40 m a vertex
    const m = field.rivers.mouths[1], mp = { x: m.p[0], y: m.p[1], z: m.p[2] };
    let best = { c: -2 }; const L = 10, n = 1 << L;
    for (let f = 0; f < 6; f++) { const o = {}; faceDirOf(f, 0, 0, o); const c = o.x * mp.x + o.y * mp.y + o.z * mp.z; if (c > best.c) best = { c, f }; }
    let bt = { c: -2 };
    for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) { const o = {}; faceDirOf(best.f, -1 + (ix + 0.5) * 2 / n, -1 + (iy + 0.5) * 2 / n, o); const c = o.x * mp.x + o.y * mp.y + o.z * mp.z; if (c > bt.c) bt = { c, ix, iy }; }
    const t = buildTile(field, { face: best.f, level: L, ix: bt.ix, iy: bt.iy, N: 32 }), n1 = 33;
    field.rivers = null;
    assert.ok(t.fresh.length === t.h.length && t.fresh.every((f) => f >= 0 && f <= 1), 'fresh in 0..1 at every vertex');
    // the field is smooth: no step between neighbours (the two waters do not meet at a seam)
    let step = 0, water = 0, fresh = 0;
    for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) {
      const o = j * n1 + i;
      if (i + 1 < n1) step = Math.max(step, Math.abs(t.fresh[o + 1] - t.fresh[o]));
      if (j + 1 < n1) step = Math.max(step, Math.abs(t.fresh[o + n1] - t.fresh[o]));
      if (t.h[o] < 0) { water++; fresh += t.fresh[o]; }
    }
    assert.ok(step < 0.25, `fresh steps by ${step.toFixed(2)} between neighbours`);
    assert.ok(water > 0.3 * n1 * n1, 'the mouth is open water');
    assert.ok(fresh / water > 0.8, `the water about the mouth the river's (fresh ${(fresh / water).toFixed(2)})`);
    // the shore's waves calmed there (the sea's slot of riv: the share of the shore's waves kept)
    let keep = 0; for (let o = 0; o < n1 * n1; o++) if (t.h[o] < 0) keep += t.riv[4 * o];
    assert.ok(keep / water < 0.35, 'calm water');
    // the water is one body: the drowned vertices all joined (4-neighbours) but for a few
    const seen = new Uint8Array(n1 * n1); let biggest = 0;
    for (let o0 = 0; o0 < n1 * n1; o0++) {
      if (seen[o0] || t.h[o0] >= 0) continue;
      let size = 0; const st = [o0]; seen[o0] = 1;
      while (st.length) { const o = st.pop(); size++; const i = o % n1, j = (o - i) / n1;
        for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) { if (a < 0 || b < 0 || a >= n1 || b >= n1) continue; const q = b * n1 + a; if (!seen[q] && t.h[q] < 0) { seen[q] = 1; st.push(q); } } }
      biggest = Math.max(biggest, size);
    }
    assert.ok(biggest > 0.9 * water, `one body of water (${biggest} of ${water} vertices)`);
  });
  ok('the sea: a wind sea spread about the wind and swells from other quarters, crossing', () => {
    for (const [lon, lat] of [[-3.45, -25.95], [40, 2], [-31, 41]]) {
      const a = directionOf(lon, lat), anchor = new Vector3(a.x, a.y, a.z), trains = seaState(anchor, zonal);
      assert.equal(trains.length, WAVES);
      const wind = trains.filter((t) => t.wind), swell = trains.filter((t) => !t.wind);
      assert.ok(wind.length === 18 && swell.length === 6);
      const angle = (p, q) => Math.acos(Math.max(-1, Math.min(1, p.dir.dot(q.dir)))) * 180 / Math.PI;
      let spread = 0; for (const p of wind) for (const q of wind) spread = Math.max(spread, angle(p, q));
      assert.ok(spread > 60, `the wind sea spread over ${spread.toFixed(0)}°`);
      assert.ok(angle(swell[1], swell[4]) > 45, 'two swells from different quarters');
      assert.ok(angle(swell[1], wind[1]) > 20 || angle(swell[4], wind[1]) > 20, 'swell across the wind sea');
      for (const t of trains) { assert.ok(Math.abs(t.dir.dot(anchor)) < 1e-6, 'tangent'); assert.ok(t.amp > 0 && Number.isFinite(t.amp)); }
    }
  });
  ok('river names: one to each baked river, tied by the mouth', () => {
    const json = JSON.parse(fs.readFileSync('design/vesper/viewer/rivers.json', 'utf8'));
    const named = nameRivers(json.rivers, VESPER.radiusMeters);
    assert.equal(VESPER_RIVERS.canon, false);
    assert.equal(new Set(named.map((r) => r.id)).size, named.length, 'no name twice');
    assert.ok(named.every((r) => !r.zh.startsWith('无名河')), 'every river named');
    for (const r of named) assert.ok(r.lengthKm > 100 && r.lengthKm < 3000, `${r.zh} ${r.lengthKm} km`);
    // shuffled, the names stay with the same water
    const again = nameRivers([...json.rivers].reverse(), VESPER.radiusMeters).reverse();
    assert.deepEqual(again.map((r) => r.id), named.map((r) => r.id));
  });
  ok('near-ground tiles settle: a still camera stops building', () => {
    const R = VESPER.radiusMeters, spin = new Group(), view = { spin, uniforms: { camPos: { value: new Vector3() } } };
    const t = new TerrainTiles(view, null), pending = [];
    t.field = { R, fullMaxFreq: 4e5, height: () => 0 };
    t.workers = [0, 1].map(() => ({ idle: true, postMessage({ tile }) { pending.push([this, tile]); } }));
    const f1 = new Float32Array(1), f3 = new Float32Array(3), f4 = new Float32Array(4);
    const done = (key) => ({ key, lo: 0, hi: 0, rel: f3, dir: f3, h: f1, grad: f3, hc: f1, gradc: f3, rgb: new Uint8Array(4), skirt: f1, riv: f4, flow: f3, centre: [0, 0, 1], ms: 0 });
    // 300 m over the ground, looking out a little below the horizon
    const cam = new PerspectiveCamera(36, 16 / 9, 1e-6, 10);
    cam.position.set(0, 0, 1 + 300 / R); cam.up.set(0, 0, 1); cam.lookAt(0.2, 0, 1 - 0.04); cam.updateMatrixWorld();
    view.uniforms.camPos.value.copy(cam.position);
    const built = [];
    for (let frame = 0; frame < 1500; frame++) {
      t.update(cam, 3, 1080);
      for (const [w, tile] of pending.splice(0, 3)) { w.idle = true; t.busy.delete(tile.key); t.add(done(tile.key)); }
      t.pump();
      built.push(t.stats.built);
    }
    assert.ok(t.stats.built > 100, 'it built the ground');
    assert.equal(built[1499], built[1199], `still building: ${built[1199]} -> ${built[1499]}`);
    assert.equal(t.queue.length, 0);
  });
  ok('the swirl map closes on itself east to west', () => {
    const W = 64, H = 4, src = new Uint8Array(W * H * 4);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) src[4 * (j * W + i)] = i * 4;   // a ramp: worst case at the wrap
    const { w, data } = seamlessCloudData(src, W, H, 8);
    for (let j = 0; j < H; j++) assert.ok(Math.abs(data[j * w] - data[j * w + w - 1]) <= 6, 'no step at the wrap');
  });
}

ok('GLB export: a valid glTF 2.0 container', () => {
  const glb = toGLB(makePlant('tidalVane', { lod: 1 }), FLORA.tidalVane);
  const v = new DataView(glb.buffer ?? glb, glb.byteOffset ?? 0);
  assert.equal(v.getUint32(0, true), 0x46546c67); assert.equal(v.getUint32(4, true), 2); assert.equal(v.getUint32(8, true), glb.byteLength);
});

// 风梳木 from the hand-made assets: only when the baked files are in the checkout
const attachFile = new URL('../../design/vesper/flora/windHarp/attach.json', import.meta.url);
if (fs.existsSync(attachFile)) {
  const { placeLeaves } = await import('../../src/vesper/flora/wind-harp-asset.js');
  ok('风梳木 assets: leaves hang from the crown, downwind, repeatably', () => {
    const attach = JSON.parse(fs.readFileSync(attachFile, 'utf8'));
    assert.ok(attach.tips.length >= 20, `${attach.tips.length} branch tips`);
    const a = placeLeaves(attach, { seed: 4410, height: 4, forms: 0 }), b = placeLeaves(attach, { seed: 4410, height: 4, forms: 0 });
    assert.deepEqual(a, b, 'same seed, same tree');
    assert.ok(a.leaves.length >= 40 && a.leaves.length <= 110, `${a.leaves.length} leaves`);
    let down = 0;
    for (const l of a.leaves) {
      assert.ok(l.p[1] > 0.4 * 4 && l.p[1] < 4.2, `leaf at height ${l.p[1]}`);
      assert.ok(l.p[1] - l.sv[1] * 0.66 > 0.05 * 4, 'the blade stays off the ground');
      near(Math.hypot(...l.q), 1, 1e-9, 'unit quaternion');
      // where the blade tip goes: local -x (and down), rotated by q
      const [x, y, z, w] = l.q, v = [-1, 0, 0];
      const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
      const r = [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]];
      if (r[0] > 0) down++;
    }
    assert.ok(down > 0.75 * a.leaves.length, `${down} of ${a.leaves.length} leaves point downwind`);
    const turned = placeLeaves(attach, { seed: 4410, height: 4, gust: 180, forms: 0 });
    assert.notDeepEqual(turned.leaves[0].q, a.leaves[0].q, 'today\'s wind turns the leaves');
    assert.equal(placeLeaves(attach, { seed: 4410, fronds: 40, forms: 0 }).leaves.length, 40);
  });
  ok('风梳木 leaf forms: one per tree (straps, pinnate, weeping), and no leaf through another', () => {
    const attach = JSON.parse(fs.readFileSync(attachFile, 'utf8'));
    const lb = fs.readFileSync(new URL('../../design/vesper/flora/windHarp/leaf.glb', import.meta.url)), ex = JSON.parse(lb.subarray(20, 20 + lb.readUInt32LE(12)).toString()).scenes[0].extras;
    assert.ok(ex.axes && ex.proxy && ex.proxy.p.length === ex.proxy.cols * ex.proxy.rows * 3);
    const place = (o) => placeLeaves(attach, { seed: 4410, height: 4, ...o }, ex.length, ex.axes, ex.proxy);
    const seen = new Set();
    for (const seed of [4410, 77, 902, 3141, 515, 2024]) { const t = placeLeaves(attach, { seed, height: 4 }); assert.equal(new Set(t.forms).size, 1, 'one form a tree'); seen.add(t.forms[0]); }
    assert.equal(seen.size, 3, 'the preset seeds show all three');
    assert.equal(placeLeaves(attach, { seed: 4410 }).forms[0], 'strap', 'the model\'s seed keeps the straps');
    const proxyTris = (m) => { const P = ex.proxy, pts = []; for (let i = 0; i < P.cols * P.rows; i++) { const [x, y, z] = P.p.slice(i * 3, i * 3 + 3); pts.push([0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r])); } return gridTris(pts, P.cols, P.rows); };
    const M4 = (l) => { const [x, y, z, w] = l.q, sv = l.sv, m = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0, 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, ...l.p, 1]; for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) m[c * 4 + r] *= sv[c]; return m; };
    for (const form of [1, 2, 3]) {
      const a = place({ form });
      assert.deepEqual(place({ form }), a, 'repeatable');
      assert.equal(new Set(a.forms).size, 1);
      if (form === 1) assert.ok(a.leaves.length >= 35 && a.leaflets.length === 0, `${a.leaves.length} straps`);
      else {
        assert.ok(a.leaves.length === 0 && a.rachis.length >= 40 && a.leaflets.length >= 8 * a.rachis.length, `${a.rachis.length} fronds, ${a.leaflets.length} leaflets`);
        for (const l of a.leaflets) { assert.equal(l.m.length, 16); for (const v of l.m) assert.ok(Number.isFinite(v)); }
        for (const r of a.rachis) { assert.ok(r.pts.length > 8 && r.r0 > r.r1); for (const q of r.pts) assert.ok(q.every(Number.isFinite)); }
      }
      // checked again from scratch: no two cards cross
      const crowd = new Crowd(0.25);
      for (const l of [...a.leaves.map(M4), ...a.leaflets.map((l) => l.m)]) { const t = proxyTris(l); assert.ok(crowd.fits(t), 'a leaf through another'); crowd.add(t); }
    }
    // weeping midribs hang further than pinnate ones
    const drop = (t) => t.rachis.reduce((s2, r) => s2 + r.pts[0][1] - r.pts[r.pts.length - 1][1], 0) / t.rachis.length;
    assert.ok(drop(place({ form: 3 })) > drop(place({ form: 2 })));
  });
  const shapeFile = new URL('../../design/vesper/flora/windHarp/shape.json', import.meta.url);
  if (fs.existsSync(shapeFile)) {
    const { makeTrunk, MODEL_SEED } = await import('../../src/vesper/flora/wind-harp-trunk.js');
    ok('风梳木 generated trunk: the model\'s crown and bend by default, varied by seed and sliders', () => {
      const shape = JSON.parse(fs.readFileSync(shapeFile, 'utf8'));
      const box = (t) => { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const m of t.meshes) for (let i = 0; i < m.p.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], m.p[i + k]); hi[k] = Math.max(hi[k], m.p[i + k]); } return { lo, hi }; };
      const a = makeTrunk(shape, { seed: MODEL_SEED, height: 4 });
      assert.deepEqual(a, makeTrunk(shape, { seed: MODEL_SEED, height: 4 }), 'same seed, same trunk');
      assert.equal(a.tips.length, shape.branches.length, 'as many crown branches as the model');
      const { lo, hi } = box(a);
      assert.ok(hi[1] > 3.8 && hi[1] < 4.2 && lo[1] > -0.2, `height ${lo[1]}..${hi[1]}`);
      for (const m of a.meshes) { for (const v of m.p) assert.ok(Number.isFinite(v)); for (const i of m.idx) assert.ok(i < m.p.length / 3); }
      // the crown leans the way the model's does, and bend scales it
      const lean = (t) => { const s = t.meshes[0].p, n = s.length / 3, top = (n - 1) * 3; return Math.hypot(s[top] - s[0], s[top + 2] - s[2]); };
      assert.ok(lean(makeTrunk(shape, { bend: 0 })) < 0.5 * lean(a), 'bend 0 straightens the trunk');
      assert.ok(lean(makeTrunk(shape, { bend: 2 })) > 1.5 * lean(a), 'bend 2 doubles the lean');
      assert.equal(makeTrunk(shape, { branches: 50 }).tips.length, 50);
      assert.notDeepEqual(makeTrunk(shape, { seed: 77 }).meshes[0].p.slice(0, 300), a.meshes[0].p.slice(0, 300), 'another seed, another trunk');
      assert.ok(makeTrunk(shape, { lod: 1 }).tri < 0.3 * a.tri, 'a light LOD');
      // with the modelled foot kept, no generated roots, and every branch grows from inside the trunk
      const f = makeTrunk(shape, { foot: 0.33 });
      assert.deepEqual(f.meshes.map((m) => m.name), ['Trunk', 'Branches']);
      const tr = f.meshes[0].p, br = f.meshes[1].p;
      const ring = (i) => [tr[i * 3] / f.scale, tr[i * 3 + 1] / f.scale, tr[i * 3 + 2] / f.scale];   // tips are in model units
      let worst = 0;
      for (const tip of f.tips) {
        const b = tip.base;                                          // where the branch tube starts
        let d = 1e9; for (let i = 0; i < tr.length / 3; i += 3) { const q = ring(i); d = Math.min(d, Math.hypot(q[0] - b[0], q[1] - b[1], q[2] - b[2])); }
        worst = Math.max(worst, d);
      }
      assert.ok(worst < 0.06 * shape.height, `branches start ${worst.toFixed(3)} from the trunk surface at most`);
      assert.ok(br.length > 0);
      // the leaves grow from the generated branches
      assert.ok(placeLeaves(a.attach, { seed: MODEL_SEED, height: 4 }).forms.length >= 40);
    });
  }
} else console.log('  -- 风梳木 assets not in this checkout (design/vesper/flora/windHarp/), skipped');

// hand-made parts placed by the generators (铜卷叶's frond, 盐窗囊's pod): only when the baked files are here
const glbExtras = (url) => { const b = fs.readFileSync(url); return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()).scenes[0].extras; };
const ccLeaf = new URL('../../design/vesper/flora/copperCoil/leaf.glb', import.meta.url);
const swPod = new URL('../../design/vesper/flora/saltWindow/pod.glb', import.meta.url);
if (fs.existsSync(ccLeaf) && fs.existsSync(swPod)) {
  ok('铜卷叶 with the hand-made frond: textured cards on the same coiling curves, generated heart and roots', () => {
    const leaf = glbExtras(ccLeaf);
    assert.equal(leaf.kind, 'vesper-leaf'); assert.equal(leaf.width.length, 33);
    const plain = makePlant('copperCoil', {}), p = makePlant('copperCoil', { parts: { leaf } });
    assert.deepEqual(makePlant('copperCoil', { parts: { leaf } }), p, 'repeatable');
    const cards = p.M.filter((m) => m.part === 'leaf');
    assert.equal(cards.length, p.N, 'every frond is a card');
    assert.ok(p.M.some((m) => m.name === 'Rhizome') && p.M.some((m) => m.name === 'Rootlets'), 'the heart and the roots are still generated');
    for (const m of cards) {
      let last = -1;
      for (let i = 1; i < m.uv.length; i += 2) { assert.ok(m.uv[i] >= -1e-6 && m.uv[i] <= 1 + 1e-6); if (i % 14 === 1) { assert.ok(m.uv[i] >= last - 1e-6, 'v runs base -> tip'); last = m.uv[i]; } }
    }
    // the same plant: same size, far fewer triangles
    for (let k = 0; k < 6; k++) assert.ok(Math.abs(p.bounds[k] - plain.bounds[k]) < 0.02, `bounds ${p.bounds} vs ${plain.bounds}`);
    assert.ok(p.tri < 0.6 * plain.tri, `${p.tri} vs ${plain.tri} triangles`);
  });
  ok('盐窗囊 with the hand-made pod: one copy per pod, standing where the generated pod stood', () => {
    const pod = glbExtras(swPod);
    assert.equal(pod.kind, 'vesper-pod'); assert.ok(pod.length > 0.5 && pod.radius > 0.2);
    const plain = makePlant('saltWindow', {}), p = makePlant('saltWindow', { parts: { pod } });
    assert.equal(p.inst.length, p.N);
    assert.ok(!p.M.some((m) => m.name === 'Pods') && p.M.some((m) => m.name === 'Taproot'), 'pods instanced, taproot generated');
    assert.equal(p.scale, plain.scale, 'the plant keeps its size'); assert.ok(Math.abs(p.bounds[4] - plain.bounds[4]) < 1e-9);
    for (const it of p.inst) {
      assert.equal(it.m.length, 16); for (const v of it.m) assert.ok(Number.isFinite(v));
      const up = [it.m[4], it.m[5], it.m[6]], len = Math.hypot(...up) * pod.length;
      assert.ok(up[1] > 0 && len > 0.02 && len < 0.13, `pod axis ${up}, ${len.toFixed(3)} m long`);
      assert.ok(it.m[13] < 0.01, 'its foot at the ground');
      // its own roots: fibres from its foot
      const tap = p.M.find((m) => m.name === 'Taproot').p;
      let near = 0; for (let i = 0; i < tap.length; i += 3) if (Math.hypot(tap[i] - it.m[12], tap[i + 1] - it.m[13], tap[i + 2] - it.m[14]) < 0.025) near++;
      assert.ok(near > 20, `roots under each pod (${near} vertices)`);
    }
    // no pod through another (their lathe outlines)
    for (const seed of [1312, 7, 260, 4321, 88, 1999]) assert.equal(makePlant('saltWindow', { seed, parts: { pod } }).inst.length, makePlant('saltWindow', { seed, parts: { pod } }).N);
  });
} else console.log('  -- hand-made parts not in this checkout, skipped');

const fwLeaf = new URL('../../design/vesper/flora/frostWeave/leaf.glb', import.meta.url);
const fwStem = new URL('../../design/vesper/flora/frostWeave/stem.glb', import.meta.url);
if (fs.existsSync(fwLeaf) && fs.existsSync(fwStem)) {
  ok('霜绒毯 with the hand-made leaf and stolon: a modelled leaf in every rosette place, textured runners', () => {
    const leaf = glbExtras(fwLeaf), stem = glbExtras(fwStem);
    assert.equal(leaf.kind, 'vesper-leaf'); assert.equal(stem.kind, 'vesper-stem'); assert.ok(leaf.axes && stem.length > 0);
    const plain = makePlant('frostWeave', {}), parts = { leaf, stem }, p = makePlant('frostWeave', { parts });
    assert.deepEqual(makePlant('frostWeave', { parts }), p, 'repeatable');
    for (let k = 0; k < 6; k++) assert.ok(Math.abs(p.bounds[k] - plain.bounds[k]) < 0.1 * Math.abs(plain.bounds[k]) + 0.003, `about the same mat: ${p.bounds} vs ${plain.bounds}`);
    assert.ok(!p.M.some((m) => m.name === 'Rosettes' || m.name === 'Hairs'), 'no generated leaves or hair blades');
    const st = p.M.find((m) => m.name === 'Stolons');
    assert.equal(st.part, 'stem'); assert.ok(p.M.some((m) => m.name === 'Rootlets'));
    assert.ok(Math.max(...st.uv.filter((_, i) => i % 2)) > 3, 'the stolon texture repeats along the runners');
    assert.ok(p.inst.length > 100 && p.inst.every((it) => it.part === 'leaf'));
    const H = p.bounds[4];
    for (const it of p.inst) {
      for (const v of it.m) assert.ok(Number.isFinite(v));
      assert.ok(it.o >= 0 && it.o <= 1);
      const det = it.m[0] * (it.m[5] * it.m[10] - it.m[6] * it.m[9]) - it.m[4] * (it.m[1] * it.m[10] - it.m[2] * it.m[9]) + it.m[8] * (it.m[1] * it.m[6] - it.m[2] * it.m[5]);
      assert.ok(det > 0, 'not mirrored');
      const tip = [0, 1, 2].map((r) => it.m[12 + r] + leaf.length * (it.m[r] * leaf.axes.along[0] + it.m[4 + r] * leaf.axes.along[1] + it.m[8 + r] * leaf.axes.along[2]));
      assert.ok(tip[1] > it.m[13] && tip[1] < 1.5 * H, 'leaves rise from the node');
    }
    // no leaf through another (the proxies, curled as the shader curls them; the crown, where all
    // the leaves of a rosette join, aside), and the rosettes lie flat
    const PX = leaf.proxy, Nm = leaf.axes.normal, crowd = new Crowd(0.025), W = (it, q, v) => {
      const c = it.o * 0.45 * v * v, q2 = [0, 1, 2].map((k) => q[k] + Nm[k] * c);
      return [0, 1, 2].map((r) => it.m[r] * q2[0] + it.m[4 + r] * q2[1] + it.m[8 + r] * q2[2] + it.m[12 + r]);
    };
    let tilt = 0;
    for (const it of p.inst) {
      const pts = [];
      for (let i = 0; i < PX.cols * PX.rows; i++) pts.push(W(it, PX.p.slice(i * 3, i * 3 + 3), Math.floor(i / PX.cols) / (PX.rows - 1)));
      const t = gridTris(pts.slice(PX.cols), PX.cols, PX.rows - 1); assert.ok(crowd.fits(t), 'a leaf through another'); crowd.add(t);
      const a = [0, 1, 2].map((r) => it.m[r] * leaf.axes.along[0] + it.m[4 + r] * leaf.axes.along[1] + it.m[8 + r] * leaf.axes.along[2]);
      tilt += Math.atan2(a[1], Math.hypot(a[0], a[2])) / p.inst.length;
    }
    assert.ok(tilt < 0.45, `rosettes lie flat (mean leaf rise ${(tilt * 57.3).toFixed(0)}°)`);
    // dew: no beads, tiny drops on the rim hairs, each on a placed leaf's outline
    assert.ok(!p.M.some((m) => m.name === 'Dew'), 'no dew beads in the air');
    assert.ok(leaf.rim && leaf.rim.n >= 30 && p.glints.length > 400 * 4, `${p.glints.length / 4} rim drops`);
    const rims = p.inst.map((it) => { const q = []; for (let i = 0; i < leaf.rim.n; i++) { const r = leaf.rim.p.slice(i * 3, i * 3 + 3), v = (r[0] * leaf.axes.along[0] + r[1] * leaf.axes.along[1] + r[2] * leaf.axes.along[2]) / leaf.length; q.push(W(it, r, Math.min(1, Math.max(0, v)))); } return q; });
    const segD = (x, a, b) => { const ab = [0, 1, 2].map((k) => b[k] - a[k]), t = Math.max(0, Math.min(1, ((x[0] - a[0]) * ab[0] + (x[1] - a[1]) * ab[1] + (x[2] - a[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1))); return Math.hypot(...[0, 1, 2].map((k) => a[k] + ab[k] * t - x[k])); };
    for (let i = 0; i < p.glints.length; i += 4 * 9) {
      const x = [p.glints[i], p.glints[i + 1], p.glints[i + 2]];
      let best = 1e9; for (const q of rims) for (let j = 0; j + 1 < q.length; j++) best = Math.min(best, segD(x, q[j], q[j + 1]));
      assert.ok(best < 0.0003, `a drop ${(best * 1000).toFixed(2)} mm off every leaf's rim`);
      assert.ok(p.glints[i + 3] >= 0 && p.glints[i + 3] < 1);
    }
    assert.equal(makePlant('frostWeave', { parts, melt: 0.1 }).glints.length, 0, 'no dew on a dry slope');
    // a dry slope: old leaves
    const dry = makePlant('frostWeave', { parts, melt: 0.1 });
    const mean = (q) => q.inst.reduce((s, it) => s + it.o, 0) / q.inst.length;
    assert.ok(mean(dry) > mean(p) + 0.3, 'dry leaves are old');
  });
}

const rocksFile = new URL('../../design/vesper/ground/rocks/rocks.glb', import.meta.url);
const shellFile = new URL('../../design/vesper/fauna/shellback/shellback.glb', import.meta.url);
if (fs.existsSync(rocksFile) && fs.existsSync(shellFile)) {
  ok('石块 and 叠甲兽: 21 separate stones standing on y = 0 with a lighter LOD1; the walker keeps its rig and clips, textures at 2K', () => {
    const rd = (f) => { const b = fs.readFileSync(f), n = b.readUInt32LE(12); return { js: JSON.parse(b.subarray(20, 20 + n).toString()), bin: b.subarray(28 + n) }; };
    const R = rd(rocksFile), ex = R.js.scenes[0].extras;
    assert.equal(ex.kind, 'vesper-rocks'); assert.equal(ex.stones.length, 21);
    for (const st of ex.stones) {
      const l0 = R.js.meshes.find((m) => m.name === `${st.name}_LOD0`), l1 = R.js.meshes.find((m) => m.name === `${st.name}_LOD1`);
      assert.ok(l0 && l1, st.name);
      const a0 = R.js.accessors[l0.primitives[0].attributes.POSITION];
      assert.ok(Math.abs(a0.min[1]) < 1e-5, 'foot at y = 0');
      assert.ok(Math.abs(a0.min[0] + a0.max[0]) < 1e-4 && Math.abs(a0.min[2] + a0.max[2]) < 1e-4, 'centred');
      assert.ok(st.tris[1] < 0.6 * st.tris[0]);
      const uv = R.js.accessors[l1.primitives[0].attributes.TEXCOORD_0];
      assert.ok(uv.count > 0);
      // closed: every edge (by position, across UV seams) has a face on both sides, so no hole shows
      const acc = (i) => { const a = R.js.accessors[i], v = R.js.bufferViews[a.bufferView], n = { SCALAR: 1, VEC3: 3 }[a.type] * a.count, o = (v.byteOffset || 0) + (a.byteOffset || 0);
        const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[a.componentType]; return new T(R.bin.buffer.slice(R.bin.byteOffset + o, R.bin.byteOffset + o + n * T.BYTES_PER_ELEMENT)); };
      for (const l of [l0, l1]) {
        const P = acc(l.primitives[0].attributes.POSITION), I = acc(l.primitives[0].indices), id = new Map(), w = [];
        for (let i = 0; i < P.length / 3; i++) { const k = `${P[3 * i].toFixed(6)},${P[3 * i + 1].toFixed(6)},${P[3 * i + 2].toFixed(6)}`; if (!id.has(k)) id.set(k, id.size); w.push(id.get(k)); }
        const E = new Map();
        for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) { const a = w[I[t + e]], c = w[I[t + (e + 1) % 3]]; if (a === c) continue; const k = a < c ? a * 1e7 + c : c * 1e7 + a; E.set(k, (E.get(k) || 0) + 1); }
        let open = 0; for (const n of E.values()) if (n === 1) open++;
        assert.equal(open, 0, `${l.name}: ${open} open edges`);
      }
    }
    const S = rd(shellFile), se = S.js.scenes[0].extras;
    assert.equal(se.kind, 'vesper-creature'); assert.equal(S.js.animations.length, 2); assert.equal(S.js.skins.length, 1);
    assert.ok(se.length > 0.9 && se.length < 1.1 && S.js.nodes.some((n) => n.name === 'Head'));
    for (const im of S.js.images) {
      const bv = S.js.bufferViews[im.bufferView], b = S.bin.subarray(bv.byteOffset, bv.byteOffset + bv.byteLength);
      // JPEG: find the SOF0/SOF2 frame for its size
      let o = 2, w = 0; while (o < b.length) { const m = b[o + 1], L = b.readUInt16BE(o + 2); if (m === 0xc0 || m === 0xc2) { w = Math.max(b.readUInt16BE(o + 5), b.readUInt16BE(o + 7)); break; } o += 2 + L; }
      assert.ok(w > 0 && w <= 2048, `${im.name}: ${w}px`);
    }
    assert.ok(fs.statSync(shellFile).size < 8e6);
  });
}

const tvFan = new URL('../../design/vesper/flora/tidalVane/fan.glb', import.meta.url);
const tvWhole = new URL('../../design/vesper/flora/tidalVane/whole.glb', import.meta.url);
// one mesh's attributes out of a GLB (float accessors, tightly packed, and its indices)
const glbMesh = (url, name) => {
  const b = fs.readFileSync(url), jl = b.readUInt32LE(12), js = JSON.parse(b.subarray(20, 20 + jl).toString()), bin = 20 + jl + 8;
  const acc = (i) => { const a = js.accessors[i], v = js.bufferViews[a.bufferView], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type] * a.count, o = bin + (v.byteOffset || 0) + (a.byteOffset || 0);
    const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[a.componentType]; return new T(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + n * T.BYTES_PER_ELEMENT)); };
  const pr = js.meshes.find((m) => m.name === name).primitives[0], out = { I: acc(pr.indices) };
  for (const [k, i] of Object.entries(pr.attributes)) out[k] = acc(i);
  return out;
};
if (fs.existsSync(tvFan)) {
  ok('潮扇 with the hand-made fan: open as modelled, folded into a pointed spindle along its ribs when the tide is out', () => {
    const fan = glbExtras(tvFan);
    assert.equal(fan.kind, 'vesper-fan'); assert.ok(fan.ribs.u.length >= 8 && fan.amax > fan.amin);
    for (let j = 0; j < fan.ribs.v.length; j++) for (let i = 1; i < fan.ribs.u.length; i++) assert.ok(fan.ribs.u[i][j] >= fan.ribs.u[i - 1][j], 'ribs in order');
    const make = (o) => makePlant('tidalVane', { parts: { fan }, ...o });
    const open = make({ open: 1 }), shut = make({ open: 0 }), half = make({ open: 0.5 });
    assert.deepEqual(make({ open: 1 }), open, 'repeatable');
    const fm = open.M.find((m) => m.name === 'Fan_1' && m.part === 'fan');
    assert.ok(fm && open.M.some((m) => m.name === 'Holdfast'), 'a textured fan on the generated holdfast');
    for (const v of fm.p) assert.ok(Number.isFinite(v));
    for (let i = 0; i < fm.uv.length; i++) assert.ok(fm.uv[i] >= 0 && fm.uv[i] <= 1);
    // the open plant is its height; closed it stands lower and narrower
    assert.ok(Math.abs(open.bounds[4] - 0.17) < 1e-6);
    assert.ok(shut.bounds[4] < 0.85 * open.bounds[4] && half.bounds[4] <= open.bounds[4] + 1e-6);
    const spread = (q) => { const f = q.M.find((m) => m.name === 'Fan_1').p; let lo = 1e9, hi = -1e9; for (let i = 0; i < f.length; i += 3) { lo = Math.min(lo, f[i]); hi = Math.max(hi, f[i]); } return hi - lo; };
    assert.ok(spread(shut) < 0.45 * spread(open), `closed ${spread(shut).toFixed(3)} vs open ${spread(open).toFixed(3)} m across`);
    assert.ok(spread(half) < spread(open) && spread(half) > spread(shut));
    // the stipe runs into the fan's foot without a break
    const st = open.M.find((m) => m.name === 'Stipe_1'), fn = open.M.find((m) => m.name === 'Fan_1');
    let top = -1, ti = 0; for (let i = 1; i < st.p.length; i += 3) if (st.p[i] > top) { top = st.p[i]; ti = i - 1; }
    let gap = 1e9; for (let i = 0; i < fn.p.length; i += 3) gap = Math.min(gap, Math.hypot(fn.p[i] - st.p[ti], fn.p[i + 1] - st.p[ti + 1], fn.p[i + 2] - st.p[ti + 2]));
    assert.ok(gap < 0.002, `stipe top ${(gap * 1000).toFixed(1)} mm from the fan`);
    for (let i = 0; i < fn.n.length; i++) assert.ok(Number.isFinite(fn.n[i]), 'fan normals');
    // fans do not cut through each other, and the tide does not change how many there are
    for (const seed of [48, 731, 2900]) {
      const counts = [1, 0.5, 0].map((o) => make({ seed, fans: 3, open: o }).M.filter((m) => m.name.startsWith('Fan')).length);
      assert.ok(counts.every((c) => c === counts[0]), `${seed}: ${counts}`);
    }
    // with the uploaded model whole (whole.glb): fan, stipe and holdfast one mesh, one per fan, in place of
    // the card and the generated holdfast and stipe; its pad on the ground
    const whole = glbExtras(tvWhole);
    assert.equal(whole.kind, 'vesper-whole'); assert.ok(whole.neck > 0 && whole.min[1] < 0);
    assert.ok(whole.lod_tris[0] < 0.4 * whole.source_tris && whole.lod_tris[1] < 0.4 * whole.lod_tris[0], `faces ${whole.lod_tris}`);
    assert.ok(whole.closed_max[1] < 0.8 * whole.max[1], 'shut, it stands lower');
    for (const seed of [6120, 48, 731]) for (const o of [1, 0.5, 0]) {
      const q = makePlant('tidalVane', { parts: { fan, whole }, seed, fans: seed === 731 ? 3 : 0, open: o });
      assert.ok(!q.M.some((m) => m.name === 'Holdfast' || m.name.startsWith('Stipe_') || m.name.startsWith('Fan_')), 'no generated parts but the dew');
      const ws = q.inst.filter((it) => it.part === 'whole');
      assert.ok(ws.length >= 1 && ws.every((it) => Math.abs(it.open - o * o * (3 - 2 * o)) < 1e-9), `${seed}/${o}: the tide on every fan`);
      assert.ok(q.bounds[1] >= 0 && q.bounds[1] < 1e-6);
      for (const it of ws) {
        const m = it.m, det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
        assert.ok(det > 0, 'not mirrored (a reflected instance turns inside out)');
        const padLow = m[13] + m[5] * whole.min[1];
        assert.ok(padLow < 0 && padLow > -0.004, `${seed}/${o}: the pad ${(padLow * 1000).toFixed(1)} mm into the ground`);
      }
    }
    // shutting moves only the blade: the stipe and holdfast stay, and no triangle tears (every edge of the
    // shut form within a few times its open length)
    for (const lod of [0, 1]) {
      const g = glbMesh(tvWhole, `whole_LOD${lod}`), P = g.POSITION, Q = g._CLOSED, I = g.I;
      assert.equal(Q.length, P.length);
      for (let i = 0; i < P.length; i += 3) if (P[i + 1] < 0) assert.ok(Math.hypot(Q[i] - P[i], Q[i + 1] - P[i + 1], Q[i + 2] - P[i + 2]) < 1e-6, 'the stipe stays');
      const len = (A, a, b) => Math.hypot(A[3 * a] - A[3 * b], A[3 * a + 1] - A[3 * b + 1], A[3 * a + 2] - A[3 * b + 2]);
      let worst = 0;
      for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
        const a = I[t + e], b = I[t + (e + 1) % 3], lo = len(P, a, b);
        if (lo > 1e-4) worst = Math.max(worst, len(Q, a, b) / lo);
      }
      assert.ok(worst < 6, `LOD${lod}: an edge stretched ${worst.toFixed(1)}x when shut`);
    }
    // the plain generator still works, with its own slider
    assert.ok(makePlant('tidalVane', { open: 0 }).tri > 0);
  });
}

console.log('Dense ecologies and the weather');
{
  const { KINDS } = await import('../../src/vesper/viewer/surface-scatter.js');
  const { loadGround, frameAt, dirOf } = await import('./eco-ground.js');
  const eco = JSON.parse(fs.readFileSync('design/vesper/viewer/eco-patches.json', 'utf8'));
  const def = JSON.parse(fs.readFileSync('design/vesper/viewer/eco-patches.def.json', 'utf8'));
  ok('every dense ecology baked, its copies on its own ground where their kind may stand', () => {
    assert.deepEqual(eco.patches.map((p) => p.id), def.patches.map((p) => p.id));
    const G = loadGround();
    for (const P of eco.patches) {
      const F = frameAt(P.lat, P.lon); G.about(F.A);
      for (const [id, flat] of Object.entries(P.inst)) {
        const kd = KINDS.find((k) => k.id === id); assert.ok(kd, id);
        assert.equal(flat.length % 8, 0); assert.equal(flat.length / 8, P.count[id]);
        const m = { copperCoil: 0, tidalVane: 0, frostWeave: 0, saltWindow: 0, shellback: 0, windHarp: id === 'copperCoil' ? 1 : 0, [id]: 1 };
        for (let q = 0; q < flat.length; q += 8 * Math.max(1, Math.floor(flat.length / 8 / 40))) {
          const [v, x, z, y] = flat.slice(q, q + 4);
          assert.ok(Math.hypot(x, z) < P.radius + 3, `${P.id}/${id}: inside`);
          assert.ok(v >= 0 && v < (kd.seeds?.length ?? 1), 'a variant it has');
          const g = G.at(dirOf(F, x, z, G.R));
          assert.ok(y <= g.drawn + 0.02 && y > g.drawn - 4.5, `${P.id}/${id}: on the drawn ground (${y} vs ${g.drawn.toFixed(2)})`);
          assert.ok(kd.gate(g.h, Math.hypot(g.gE, g.gN), m, g) > 0.05 || id === 'copperCoil', `${P.id}/${id} at ${x},${z}: ground it may stand on`);
        }
      }
      assert.ok(Object.values(P.count).reduce((a, b) => a + b, 0) > 500, `${P.id}: dense`);
      assert.ok(Number.isFinite(P.view.lat) && Number.isFinite(P.view.look) && P.view.alt > 0);
    }
  });
  const { AutoAir } = await import('../../src/vesper/viewer/weather.js');
  ok('自动能见度: clear dry air far, wet air nearer, sea fog a few km, the salt flat dusty', () => {
    const map = (wet, fog) => ({ w: 4, h: 2, data: Uint8Array.from({ length: 16 }, (_, i) => Math.round((i % 2 ? fog : wet) * 255)) });
    const cloud = (c) => ({ w: 4, h: 2, data: Uint8Array.from({ length: 32 }, (_, i) => (i % 4 ? 0 : Math.round(c * 255))) });
    const planet = (wet, fog, c = 0, salt = null) => ({ climate: map(wet, fog), cloudPx: cloud(c), meta: { radius: 1.062e6, saltBasin: salt }, uniforms: { cover: { value: 1 }, cloudShift: { value: 0 } } });
    const at = (p, lat = 20, lon = 0) => new AutoAir(p).at(new Vector3(Math.cos(lat * Math.PI / 180) * Math.sin(lon * Math.PI / 180), Math.sin(lat * Math.PI / 180), Math.cos(lat * Math.PI / 180) * Math.cos(lon * Math.PI / 180)));
    const dry = at(planet(0.1, 0)), wet = at(planet(0.9, 0)), over = at(planet(0.9, 0, 0.8)), fog = at(planet(0.9, 0.8, 0.5)), salt = at(planet(0.1, 0, 0, { latDeg: 20, lonDeg: 0 }));
    assert.ok(dry.V > 90e3 && wet.V < 25e3 && over.V < wet.V && fog.V < 3e3 && fog.V >= 600, JSON.stringify({ dry, wet, over, fog }));
    assert.ok(fog.H < 250 && dry.H > 1000 && salt.V <= 38e3 && salt.H > 1800, JSON.stringify({ fog, salt }));
    assert.ok(/海雾/.test(fog.info) && /盐原/.test(salt.info) && /干燥/.test(dry.info) && /阴/.test(over.info));
    // it follows smoothly
    const a = new AutoAir(planet(0.1, 0)), d = new Vector3(0, 0.34, 0.94); a.update(0.016, d);
    a.planet = planet(0.9, 0.8, 0.5); a.t = 1; const one = a.update(0.5, d).V;
    assert.ok(one < dry.V && one > 20e3, `eases: ${one}`);
  });
}

console.log(`vespertest: ${passed} passed`);
