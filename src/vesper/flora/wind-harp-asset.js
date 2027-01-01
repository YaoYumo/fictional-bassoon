// 风梳木 from the hand-made assets (design/vesper/flora/windHarp/): the trunk as modelled, and
// leaves hung procedurally from its branch tips. Pure maths, no three.js: the viewer turns the
// placements into an InstancedMesh, the tests can run it in Node.
//
// attach.json (tools/vesper/bake-flora-asset.py) lists the crown's branch tips in the trunk's own
// units (Y up, the model ~0.98 tall), each with a path from the tip back toward the trunk. The
// leaf card (leaf.glb) hangs from its origin: the blade runs down, and its tip swings out
// toward -x, so a yaw of PI sends it downwind (+x, the way the crown leans).
import { rng, fork, clip, mix, pow } from './kit.js';

export const ASSET_DIR = 'design/vesper/flora/windHarp/';

// wind: the prevailing wind the trunk grew in; gust: where today's wind blows, in degrees from it.
// "弯曲主干记录常年风向，悬垂叶尖显示当下风向" -- when the two disagree, the wind has turned.
// bend, branches: the generated trunk (wind-harp-trunk.js); model: the modelled trunk instead, to compare.
export const defaults = { seed: 4410, height: 4, bend: 1, branches: 0, wind: 0.7, gust: 0, humidity: 70, fronds: 0, model: false, lod: 0 };

// point and direction `d` model units back along a tip's path
function along(path, d) {
  let left = d;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (left <= seg || i === path.length - 1) {
      const t = seg > 0 ? clip(left / seg) : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
    left -= seg;
  }
  return path[0].slice();
}

// quaternion helpers, [x, y, z, w]
const qAxis = (ax, a) => { const s = Math.sin(a / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(a / 2)]; };
const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

/**
 * Leaf placements for one tree.
 * @param attach  parsed attach.json
 * @param opts    { seed, height (m), wind 0..1, humidity 0..100, fronds (0 = by seed) }
 * @param leafLength  arc length of the leaf card in its own units (leaf.glb extras.length)
 * @returns { scale, leaves: [{ p:[x,y,z] (m), q:[x,y,z,w], s, sv:[x,y,z] (per-axis scale) }], config }
 */
export function placeLeaves(attach, opts = {}, leafLength = 1.286) {
  const config = { ...defaults, ...opts };
  const seed = config.seed >>> 0, r = rng(seed), wind = clip(config.wind), wet = clip(config.humidity / 100);
  const H = clip(config.height, 2.5, 5.5), scale = H / attach.height;    // model units -> metres
  const tips = attach.tips;
  if (!tips?.length) return { scale, leaves: [], config };
  // how many: the seed, fuller where the fog is heavier
  const N = config.fronds ? Math.round(config.fronds) : Math.round(r(90, 125) * (0.75 + 0.45 * wet));
  // a tree keeps some tips bare, and some carry a tassel
  const weight = tips.map((_, i) => { const g = fork(seed, 500 + i); return g() < 0.15 ? 0 : pow(g(0.2, 1), 1.5); });
  const total = weight.reduce((a, b) => a + b, 0) || 1;
  const spread = mix(1.5, 0.45, wind);
  const gust = (config.gust || 0) * Math.PI / 180, across = [Math.sin(gust), 0, Math.cos(gust)];   // tilt about this: -y swings downwind                                 // how far round from downwind they may turn
  const leaves = [];
  for (let k = 0; k < N; k++) {
    const g = fork(seed, 2000 + k);
    let x = g() * total, i = 0;
    while (i < tips.length - 1 && (x -= weight[i]) > 0) i++;
    const path = tips[i].path;
    // a curtain off the arch: at the tips and back along the upper limbs
    const back = pow(g(), 1.3) * 0.38 * attach.height;
    const p = along(path, back);
    const yaw = Math.PI + gust + (g() - 0.5) * 2 * spread;
    const tilt = wind * g(0.1, 0.45) + g(-0.1, 0.1);                   // streamed out downwind
    const pitch = g(-0.18, 0.18);
    const q = qMul(qAxis(across, tilt), qMul(qAxis([1, 0, 0], pitch), qAxis([0, 1, 0], yaw)));
    // long strips as in the atlas: about half the tree, never down to the ground
    const y = p[1] * scale, drop = 0.62;                                 // metres of fall per metre of blade
    const len = Math.min(g(0.34, 0.58) * H * (0.9 + 0.2 * wet), Math.max(0.15 * H, (y - 0.1 * H) / drop));
    const sc = len / leafLength;
    // stretched to hang: longer down than across, the strip narrower than the blade as modelled
    leaves.push({ p: p.map((v) => v * scale), q, s: sc, sv: [sc * 0.85, sc * 1.2, sc * g(0.45, 0.6)] });
  }
  return { scale, leaves, config };
}
