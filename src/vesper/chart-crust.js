// Vesper's crust: the authored stand-in for landform/crust-map.js. Same
// contract (`fieldsAt(n, P)` -> crust, u, rain, extra, sea), so the stream-power
// carve and the rain-shadow climate of landform/build.js run over it unchanged.
// What the concept fixes, the chart gives: the coast, the grey ranges, the
// drowned crater with its western breach and the enclosed basin behind the
// eastern divide. What it cannot know (how hard the rock is, the small swell of
// the hills) comes from seeded noise, as on every other world.
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';
import { basinFrame, chartCrust, chartIce, chartRock, chartSalt, chartShelf } from './chart.js';

const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const bump = (x, c, w) => { const d = (x - c) / w; return Math.exp(-d * d); };

export function createChartCrust({ seed, relief = 1 }) {
  const A = new TerrainSimplex(makeRng(seed + ':vesper:A'));
  const B = new TerrainSimplex(makeRng(seed + ':vesper:B'));
  const C = new TerrainSimplex(makeRng(seed + ':vesper:C'));
  const frame = {};

  // out: crust (> 0 land), steep (stream-power uplift), hard, salt, rim
  function sample(x, y, z, out) {
    // the chart is a little too clean at its own pixel scale: fray it at the
    // grid's, and never move a shore by more than a few kilometres
    const fray = 0.010 * A.noise(x * 24, y * 24, z * 24) + 0.005 * A.noise(x * 61 + 7, y * 61, z * 61);
    let crust = chartCrust(x, y, z);
    const near = 1 - smooth(0.0, 0.06, Math.abs(crust));
    crust += fray * near;

    basinFrame(x, y, z, frame);
    // A ring of uplifted crust round the impact; it has fallen in to the
    // west, where the outer sea broke through.
    const gap = Math.exp(-((frame.fromBreach / 0.42) ** 2));
    const crest = bump(frame.r, 1.0, 0.085) * (1 - 0.92 * gap);
    const terrace = bump(frame.r, 0.84, 0.05) * (1 - gap) * 0.45;
    const ejecta = smooth(1.05, 1.15, frame.r) * (1 - smooth(1.2, 1.9, frame.r)) * (1 - 0.7 * gap);
    // a sheltered impact floor: shallower than the open ocean, deepest at its centre
    if (frame.r < 0.97 && crust < 0) crust = Math.max(crust, -0.035 - 0.05 * (1 - frame.r));
    if (crust > 0) crust += 0.10 * crest + 0.04 * ejecta;

    const rock = chartRock(x, y, z), salt = chartSalt(x, y, z), ice = chartIce(x, y, z), shelf = chartShelf(x, y, z);
    const upland = smooth(-0.2, 0.7, B.noise(x * 2.3, y * 2.3 - 17, z * 2.3));
    const grain = 0.75 + 0.5 * smooth(-0.5, 0.6, C.noise(x * 9, y * 9, z * 9 + 3));
    out.crust = crust;
    out.rim = crest;
    out.salt = salt;
    out.ice = ice;
    out.young = clamp(rock + crest);
    out.steep = relief * (0.030 + 0.045 * upland + 0.60 * rock * grain + 0.75 * crest + 0.18 * terrace + 0.05 * ejecta)
      * (1 - 0.93 * salt) * (1 - 0.95 * shelf);
    out.hard = clamp(0.45 + 0.5 * C.noise(x * 7.3 - 5, y * 7.3, z * 7.3) + 0.35 * crest + 0.2 * rock);
    return out;
  }

  const o = {};
  function fieldsAt(n, P) {
    const c = 6 * n * n, crust = new Float32Array(c), u = new Float32Array(c), rain = new Float32Array(c), extra = new Float32Array(c), sea = new Uint8Array(c);
    for (let i = 0; i < c; i++) {
      const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
      sample(x, y, z, o);
      crust[i] = o.crust; sea[i] = o.crust < 0 ? 1 : 0;
      // coastal plains stay low, except where the rim or a range runs to the sea
      const inland = smooth(0, 0.14, o.crust);
      const grain = Math.exp(0.5 * B.noise(x * 17, y * 17, z * 17) + 0.3 * A.noise(x * 46, y * 46, z * 46));
      u[i] = o.steep * grain * (0.25 + 0.75 * Math.max(inland, o.young));
      // the lee basin takes little rain; the cap takes its water as snow
      rain[i] = (1 - 0.75 * o.salt) * (1 - 0.4 * o.ice);
      extra[i] = o.hard;
    }
    return { crust, u, rain, extra, sea };
  }
  return { sample, fieldsAt, cut: 0, plates: [] };
}
