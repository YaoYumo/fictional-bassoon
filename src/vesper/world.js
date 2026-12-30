// 潮痕 · Vesper — an authored world layered over the procedural galaxy.
// Design source: design/vesper/ (Field Atlas 01, Flora atlas, concept maps).
//
//   diameter 2,124 km · gravity ≈ 0.17 g · day 31 h · ≈ 52 % water incl. under ice
//
import { meta as chartMeta } from './chart-data.js';

// Everything here is plain data or pure functions so the same definition feeds
// the astronomy dossier, Planet construction, the landform worker and the
// node tools/tests. The original generators are not forked: Vesper is a
// `bodyTuning` entry (src/world-config.js) whose `chart` names this module.

export const VESPER_ID = 'vesper';
export const VESPER_SYSTEM_ID = 'MW-0919';   // 欧拉 伽马-8576星系, F5V + M3V, 2.7 cells from home
export const VESPER_BODY_ID = 'planet-4';    // 278 K in the procedural dossier: a cold, salty sea world

export const VESPER = Object.freeze({
  name: '潮痕',
  nameEn: 'Vesper',
  radiusMeters: 1062000,          // 2,124 km diameter, Earth's 1/6
  surfaceGravity: 0.17,           // in g, "等密度假设下的重力"
  rotationPeriodHours: 31,
  axialTilt: 0.33,                // rad (≈ 19°): seasonal caps and a southern storm belt
  waterShare: 0.52,
  // the drowned crater, as the bake found it on the concept map
  basin: Object.freeze({ latDeg: 15.94, lonDeg: -0.40, radiusKm: 313, breach: 'west' }),
  saltBasin: Object.freeze({ latDeg: 16.8, lonDeg: 70.9, name: '白脊盐原' }),
});

// Colours, sRGB hex, read from the concept maps (design/vesper/source).
// Applied over Planet.buildPalette's ramp; landform/palette.js then bends its
// measured reflectances toward these hues.
export const VESPER_PALETTE = Object.freeze({
  // seabed under the water, deep -> shallow; the atlas's shelves are a muted
  // grey-teal (#2c6e74), not jade-shelf's lagoon green (#41ae93)
  sea: [[0, '#05202a'], [0.45, '#0a3946'], [0.8, '#155763'], [1, '#367a7c']],
  land: [[0, '#c98a5c'], [0.06, '#b8693d'], [0.22, '#a95a34'], [0.45, '#9a5434'],
    [0.62, '#87503a'], [0.78, '#6f6670'], [1, '#8a8f9c']],
  forest: '#5c3f2a',            // fog-forest canopy: copper veins over teal membranes, from altitude a brown-olive
  rock: '#5d6472',              // the grey-blue rim and range rock
  snow: '#e3ebef',
  salt: '#e8e2d6',
  beach: '#b5532e',             // 南岸红滩
  // Linear reflectances of the ground cover, in landform/palette.js LAND
  // order. Earth's table leans toward green turf; Vesper has no grass. Wet
  // ground is copper mats and fog-forest litter, the dry country an iron
  // regolith, the heights grey-blue rock with purple-black frost weave.
  cover: [
    [0.112, 0.048, 0.021],   // turf   -> copper-coil mats and fog-forest litter
    [0.300, 0.150, 0.072],   // straw  -> dry ochre regolith
    [0.082, 0.046, 0.056],   // heath  -> frost weave over scree, purple-black
    [0.235, 0.102, 0.052],   // earth  -> red-brown soil
    [0.420, 0.205, 0.102],   // desert -> salmon dust of the dry lee
    [0.198, 0.208, 0.246],   // pale   -> grey-blue rim rock
    [0.050, 0.052, 0.060],   // dark   -> basalt of the sluice country
    [0.240, 0.086, 0.040],   // rust   -> iron
    [0.360, 0.128, 0.058],   // beach  -> 南岸红滩, red sand
    [0.860, 0.880, 0.900],   // snow
  ],
});

// Body tuning in the format resolveBodyTuning returns (see src/world-config.js).
export const VESPER_TUNING = Object.freeze({
  chart: VESPER_ID,
  name: VESPER.name,
  type: 'lush',                   // landform path: liquid sea, rivers, rain shadow, clouds
  radiusMeters: VESPER.radiusMeters,
  surfaceGravity: VESPER.surfaceGravity,
  rotationPeriodHours: VESPER.rotationPeriodHours,
  axialTilt: VESPER.axialTilt,
  atmosphereHeightMeters: 92000,
  cloudCoverage: 0.5,
  weatherStyle: 'temperate-synoptic',
  seaWater: 'jade-shelf',
  palette: VESPER_PALETTE,
  atmosphere: Object.freeze({
    composition: Object.freeze(['N₂', 'CO₂', 'Ar', 'H₂O']),
    // thin and oxygen-poor: the pumps of the old engineers are failing
    pressureBar: 0.46,
    greenhouseK: 22,
    state: '人工补给的稀薄大气，缓慢逸散',
    // Not in Field Atlas 01: added at the design owner's request, and kept
    // regional. Thin air breaks down at a lower voltage (Paschen), and dry,
    // wind-blown salt and dust charge themselves by rubbing; the humid fog
    // coasts bleed the charge away again, so there is none on the west side.
    discharge: Object.freeze({
      canon: false,
      summary: '稀薄干燥的空气击穿电压低，风扬盐尘摩擦起电；海雾湿润的西岸则把电荷泄掉，所以只在几处出现。',
      regions: Object.freeze([
        Object.freeze({ id: 'saltFlat', zh: '白脊盐原', what: '盐闪：夜里干风扬起盐尘时，地面上一闪一闪的蓝白色电晕放电，雾天不出现' }),
        Object.freeze({ id: 'leeGaps', zh: '东坡干风口', what: '背风下沉的干风穿过山口，岩脊和金属残骸上有尖端放电（嘶声、蓝光），会干扰无线电' }),
        Object.freeze({ id: 'stormBelt', zh: '南部风暴带', what: '锋面云里的闪电，夜面从轨道上可见' }),
      ]),
    }),
  }),
  clouds: Object.freeze({
    coverage: 0.5,
    probability: 0.92,
    condensates: Object.freeze(['H₂O液滴', '盐雾气溶胶', 'H₂O冰晶']),
    regime: '西风海雾与南部锋面带',
  }),
});

// The landform spec for Vesper (src/landform/world.js asks for it). Plain,
// JSON-safe data: it is the cache key and travels to the landform worker.
export function vesperLandformSpec({ seed, R }) {
  return {
    seed, R, chart: VESPER_ID,
    water: true,
    // a little under the chart's dry share, so the lowest valleys drown into inlets
    land: Math.round((chartMeta.shares.land - 0.012) * 1000) / 1000,
    relief: 1,
    // equatorial snow line, metres: the rim summits and the far north keep snow
    snow: 2600,
    rain: 0.56,
  };
}

export function isVesperTuning(tuning) { return tuning?.chart === VESPER_ID; }
