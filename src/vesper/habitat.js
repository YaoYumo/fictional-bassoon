// Where each of Vesper's five plants grows (design/vesper: Flora atlas 01-06).
// "海雾、潮汐、融雪和地下渗水决定了五种植物各自的边界" — fog, tide, melt and seep
// draw the edge of each. Every term is read from the same pure functions the
// terrain, collision and scatter use (Planet.height / groundAt / landMoisture),
// so a plant seen from the air is the plant you walk up to.
//
// habitatAt(planet, dir, out, scale) -> densities 0..1 per species, plus the
// readings. `scale` is the footprint of the sample in metres: 0 (the default)
// asks about the point itself, as scatter does; a map cell kilometres across
// asks whether the habitat occurs anywhere in it. The tide bands are metres
// wide and the ground at map scale is only known to within the relief of the
// cell, so there a band counts as present when the ground of the cell (its
// centre and four points half a cell out) spans it.
//
// Over these the climate (climate.js): the year's sun on the ground's own face,
// the sea off the coast (warm current or cold, and the fog a cold one brings
// in on an onshore wind) and the humidity. With the viewer's currents map
// (planet.vesper.currents, tools/vesper/bake-viewer.js) the coasts differ;
// without it (the game) there is no sea fog and the humidity is the ground's.
import { basinFrame, chartIce, chartSalt } from './chart.js';
import { sunAt, airAt, beltWind } from './climate.js';

const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const band = (lo0, lo1, hi0, hi1, x) => smooth(lo0, lo1, x) * (1 - smooth(hi0, hi1, x));
const DEG = 180 / Math.PI;
// A height band [lo0..hi1] (soft edges lo0-lo1, hi0-hi1) seen through a
// footprint whose ground spans [h0, h1]: the share of the band inside it.
function within(lo0, lo1, hi0, hi1, h, h0, h1) {
  if (h1 - h0 < 0.5 * (lo1 - lo0 + hi1 - hi0) + 1e-3) return band(lo0, lo1, hi0, hi1, h);
  const lo = 0.5 * (lo0 + lo1), hi = 0.5 * (hi0 + hi1), a = Math.max(lo, h0), b = Math.min(hi, h1);
  return clamp((b - a) / Math.max(1e-6, Math.min(hi - lo, h1 - h0)));
}
const probe = { x: 0, y: 0, z: 0 };

// Tide (metres about mean sea level). Two tides a 31-hour day; the range is
// set by the design ("退潮时碎石堤浮出水面"), not derived from a moon.
export const TIDE = Object.freeze({ range: 3.4, spring: 4.6, periodHours: 15.5 });

export const SPECIES = Object.freeze([
  { id: 'copperCoil', zh: '铜卷叶', en: 'Copper Coil', size: [0.15, 0.30] },
  { id: 'windHarp', zh: '风梳木', en: 'Wind Harp', size: [3, 5] },
  { id: 'tidalVane', zh: '潮扇', en: 'Tidal Vane', size: [0.12, 0.22] },
  { id: 'frostWeave', zh: '霜绒毯', en: 'Frost Weave', size: [0.02, 0.03] },
  { id: 'saltWindow', zh: '盐窗囊', en: 'Salt Window', size: [0.05, 0.12] },
]);
// the creatures, mapped as the plants are (the stones lie wherever the ground
// is stony, and the viewer scatters them from the ground itself)
export const FAUNA = Object.freeze([
  { id: 'shellback', zh: '叠甲兽', en: 'Shellback', size: [0.6, 1.1] },
]);

// The prevailing wind at a direction, as landform/climate.js lays its belts
// (without its wander): a unit tangent vector the air moves along.
export function windAt(x, y, z, out = {}) {
  const lat = Math.asin(clamp(y, -1, 1)), t = clamp(Math.abs(lat) * DEG / 90) * Math.PI / 2;
  let along = -Math.cos(3 * t), up = -0.45 * Math.sin(6 * t) * Math.sign(y || 1);
  const q = 1 / Math.sqrt(along * along + up * up + 1e-9); along *= q; up *= q;
  const r = 1 / Math.max(1e-4, Math.hypot(x, z)), ex = -z * r, ez = x * r, nx = -y * x * r, ny = 1 / r, nz = -y * z * r;
  out.x = along * ex + up * nx; out.y = up * ny; out.z = along * ez + up * nz;
  return out;
}

const wind = {}, frame = {}, belt = {}, seaS = {}, air = {};
export function habitatAt(planet, dir, out = {}, scale = 0) {
  const h = planet.height(dir, planet.fullMaxFreq);
  const g = planet.groundAt(dir);
  const { x, y, z } = dir;
  // slope from the landform gradient: groundAt's (gx, gy, gz) is already a
  // tangent vector of rise over run (as dunes.js reads it), uphill
  const grad = Math.hypot(g.gx, g.gy, g.gz);
  const slope = Math.min(3, grad);
  const moist = planet.landMoisture(dir);
  const snow = planet.snowLineAt(Math.abs(y));
  windAt(x, y, z, wind);
  // ground rising into the wind: a weather slope (> 0) or a lee (< 0)
  const facing = grad > 1e-4 ? (g.gx * wind.x + g.gy * wind.y + g.gz * wind.z) / grad : 0;
  const crease = clamp(g.crease ?? 0, -1, 1);           // > 0 hollows and gullies, < 0 spurs and crests
  const river = g.river ?? 1e5;
  const salt = chartSalt(x, y, z), ice = chartIce(x, y, z), open = 1 - smooth(0.15, 0.5, ice);   // shelf ice: no pools, no tide
  basinFrame(x, y, z, frame);
  // the span of the ground inside the footprint, and how far the local reliefs
  // (the steps of a sluice, the lip of a pool) are past seeing
  let h0 = h, h1 = h;
  if (scale > 1) {
    const a = 0.5 * scale / planet.R, r = 1 / Math.max(1e-6, Math.hypot(x, z));
    const ex = z * r, ez = -x * r, nx = -y * x * r, ny = 1 / r, nz = -y * z * r;
    const freq = Math.min(planet.fullMaxFreq, 2 * Math.PI * planet.R / scale / 2.2);
    for (const [u, v] of [[a, 0], [-a, 0], [0, a], [0, -a]]) {
      probe.x = x + u * ex + v * nx; probe.y = y + v * ny; probe.z = z + u * ez + v * nz;
      const q = 1 / Math.hypot(probe.x, probe.y, probe.z); probe.x *= q; probe.y *= q; probe.z *= q;
      const hh = planet.height(dir.clone ? dir.clone().set(probe.x, probe.y, probe.z) : probe, freq);
      h0 = Math.min(h0, hh); h1 = Math.max(h1, hh);
    }
  }
  const spread = 0.5 * (h1 - h0), blur = smooth(50, 2000, scale);
  // the climate: sun on the ground's face (at map scale the cell's mean: flat),
  // the sea off the coast, the air
  const sun = scale > 2000 ? sunAt(dir) : sunAt(dir, g.gx, g.gy, g.gz);
  const sea = planet.vesper?.currents ? planet.vesper.currents(dir, seaS) : null;
  airAt(dir, moist, sea, beltWind(dir, belt), air);
  const { fog, humid } = air, warm = sea ? sea.warm : 0, stream = sea ? sea.speed : 0;
  const N = (k, o) => planet.fieldAt(x * planet.R * k + o, y * planet.R * k + o, z * planet.R * k + o);

  // 风梳木: clustered in the fog corridors of windward slopes; ridge crests
  // left bare; too much rain shadow or too steep a face and none.
  const fogBelt = band(25, 90, 650, 1050, h);
  const groves = smooth(0.48, 0.62, N(0.0042, 1.3)) * smooth(0.4, 0.55, N(0.019, 8.1));
  // (they drink the fog: most where a cold current sends it in, or the air is
  // wet anyway; the hot low sun of the tropics without fog dries them out)
  const fogFed = 0.45 + 0.55 * clamp(fog * 1.6 + smooth(0.35, 0.75, humid));
  const windHarp = clamp(fogBelt * smooth(-0.05, 0.35, facing) * smooth(-0.05, 0.3, moist) * (1 - smooth(-0.15, -0.55, crease))
    * (1 - smooth(0.55, 0.9, slope)) * groves * fogFed * (1 - 0.5 * smooth(0.98, 1.08, sun) * (1 - clamp(fog * 2))));

  // 铜卷叶: the upper edge of tide pools (just above the reach of the tide) and
  // wet rock cracks under the drip of the fog forest; red layered rock, not sand.
  const pools = within(TIDE.range * 0.5, TIDE.spring * 0.6, 9, 16, h, h0, h1) * (smooth(0.04, 0.25, slope) * (1 - blur) + 0.7 * blur);
  // (only under the groves themselves: the drip is the wind harps' own)
  const drip = windHarp * smooth(0.1, 0.5, moist);
  // (their copper leaves burn in full sun: the shaded faces, humid air and the
  // mild water of a warm current suit them)
  const shade = 1 - 0.6 * smooth(0.85, 1.05, sun), mild = 0.75 + 0.25 * clamp(warm + 0.5);
  const copperCoil = clamp(open * Math.max(pools, 0.55 * drip) * smooth(0.0, 0.35, Math.max(moist, humid) + 0.2) * (0.6 + 0.4 * smooth(0.35, 0.6, N(0.21, 4.7))) * shade * mild);

  // 潮扇: the intertidal steps of basalt, in bands; the flood outlets (river
  // mouths) stay clear. Strongest round the sluice country of the crater's rim.
  const intertidal = within(-TIDE.spring * 0.5, -TIDE.range * 0.4, TIDE.range * 0.4, TIDE.spring * 0.55, h, h0, h1);
  const stepped = (smooth(0.05, 0.3, slope) + 0.5 * (g.rock ?? 0)) * (1 - blur) + 0.6 * blur;
  const rimShore = 0.5 + 0.5 * smooth(0.7, 0.95, frame.r) * (1 - smooth(1.15, 1.5, frame.r));
  // (filter feeders: where the current runs and a cold one wells up rich; their
  // fans open to the sun at low water)
  const fed = 0.45 + 0.55 * clamp(stream / 0.25 + Math.max(0, -warm) * 0.8), lit = 0.6 + 0.4 * smooth(0.55, 0.9, sun);
  const tidalVane = clamp(open * intertidal * clamp(stepped) * smooth(25, 120, river) * rimShore * (sea ? fed : 1) * lit);

  // 霜绒毯: the lower edge of lying snow, along meltwater runnels; dry windy
  // gaps keep only bare rock.
  const nearSnow = band(0.70, 0.84, 0.97, 1.04, h / Math.max(1, snow));
  // (the faces turned from the sun keep their snow and their melt longest)
  const frostWeave = clamp(nearSnow * smooth(-0.05, 0.4, crease + 0.25 * (1 - smooth(60, 400, river))) * (1 - smooth(-0.1, -0.5, facing) * 0.6)
    * (1.15 - 0.55 * smooth(0.45, 0.95, sun)));

  // 盐窗囊: only along the cracks of the salt crust, never on the whole crust:
  // the narrow dark lines of a cellular pattern, where seep reaches up.
  const cell = Math.abs(N(0.0023, 6.6) - 0.5) + 0.6 * Math.abs(N(0.0091, 2.2) - 0.5);
  const crack = 1 - smooth(0.035, 0.09, cell);
  // (their red windows want the strongest sun and the driest air)
  const saltWindow = clamp(smooth(0.25, 0.6, salt) * crack * (1 - smooth(0.08, 0.2, slope)) * band(-1, 0.5, 900, 1400, h)
    * (0.35 + 0.65 * smooth(0.7, 1.0, sun)) * (1 - 0.6 * smooth(0.45, 0.8, humid)));

  // 叠甲兽: grazes the low shore at low water (the 潮扇 and the film on the
  // rock), basks in the sun, keeps to warm water; a stony beach, not a cliff
  const shoreBand = within(-TIDE.range * 0.45, -TIDE.range * 0.1, 3, 8, h, h0, h1);
  const shellback = clamp(open * shoreBand * (1 - smooth(0.35, 0.7, slope) * (1 - blur)) * smooth(0.6, 0.95, sun)
    * (sea ? 0.35 + 0.65 * clamp(warm + 0.6) : 0.7) * smooth(25, 120, river) * (0.5 + 0.5 * smooth(0.4, 0.6, N(0.0061, 3.3))));

  out.h = h; out.slope = slope; out.moist = moist; out.facing = facing; out.crease = crease; out.river = river;
  out.snowLine = snow; out.spread = spread; out.salt = salt; out.ice = ice; out.basinR = frame.r;
  out.sun = sun; out.fog = fog; out.humid = humid; out.warm = warm; out.stream = stream; out.shellback = shellback;
  out.copperCoil = copperCoil; out.windHarp = windHarp; out.tidalVane = tidalVane; out.frostWeave = frostWeave; out.saltWindow = saltWindow;
  return out;
}
