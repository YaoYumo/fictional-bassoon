// The moving water of the Vesper viewer: the sea's waves and currents and the
// few great rivers (tools/vesper/bake-flow.js bakes both flow fields).
//
// Waves, as a real sea is made: not one train but two or three systems at
// once, crossing one another.
//   - The wind sea: six bands of length (~80 m down to ~4 m about a 55 m
//     peak, a Pierson–Moskowitz share of the energy each), three directions
//     to a band spread about the local wind (narrow at the peak, wide in the
//     short waves), so that the crests are short and broken rather than
//     endless parallel lines. The wind has the planet's belts: the trades
//     blow toward the equator and west, the westerlies poleward and east, the
//     polar easterlies toward the equator again.
//   - Swell: long, low, regular waves (140–230 m) come in from storms far off,
//     across the wind sea: from the storm belt of this hemisphere's westerlies
//     and, weaker, from the trades.
//   - In groups: each train's height rises and falls over ten wavelengths.
//   - At the shore (tiles, which know the seabed's depth and slope): the waves
//     turn to come in square to the depth's contours, shorten and steepen as
//     it shoals (Green's law) and break at about 0.78 of the depth.
// They travel at the deep-water speed of this gravity (0.17 g: a 60 m wave
// takes 15 s to pass, half again as slow as on Earth), laid out in the tangent
// plane of an anchor under the camera; when the camera moves far the anchor
// follows and each train's phase is carried over, so the sea does not jump. Each train is drawn only as
// fine as the pixel can hold it; what it cannot hold goes into the roughness
// of the sun's glint (a Beckmann lobe), which is all there is to see of the
// waves from orbit.
// Currents: the glint's roughness is stirred by a pattern carried along by the
// current (a two-phase flow map, sped up a few hundred times from orbit and at
// its own pace close by), so from high up the currents show as streaks and
// eddies in the sun's reflection, and close by as ripples drifting with them.
// Rivers: from orbit a line in a texture drawn here from the courses (as wide
// as a pixel at least, fainter when narrower); close by the tiles carry the
// signed distance to the course and whether the ground is under the river's
// own water (terrain-field.js), and its current at each vertex: a field of
// directions and speeds, fast mid-channel, slow at the banks, turning through
// the bends, eddying behind them and spreading out off the mouths; the tiles'
// shader adds turbulent eddies and carries ripples and streaks along it.
import * as THREE from 'three';

export const GRAVITY = 0.17 * 9.80665;
const TAU = Math.PI * 2, SHELF = 0.0012;       // this world's shores shelve gently: ~1 m deeper every km
export const WAVES = 24;          // 18 of wind sea (6 bands x 3 directions), 6 of swell (2 systems x 3)

// ---------------------------------------------------------------- the wind
// The wind's belts, as the cloud deck's zonal() (east +) with a meridional
// part (north +): the trades blow toward the equator, the westerlies poleward,
// the polar easterlies toward the equator again.
const DEG = Math.PI / 180, sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export function meridional(lat) {
  const a = Math.abs(lat) / DEG, s = Math.sign(lat);
  return s * (-0.5 * sm(3, 9, a) * (1 - sm(22, 30, a)) + 0.35 * sm(32, 40, a) * (1 - sm(55, 64, a)) - 0.3 * sm(66, 74, a) * (1 - sm(84, 90, a)));
}
/** How rough the wind sea is at a latitude (1 in the windy belts). */
export const seaWindAmp = (lat, zonal) => 0.45 + 0.75 * Math.abs(zonal(lat));
const SEA_WIND_GLSL = /* glsl */`
  float meridional(float lat) {
    float a = abs(lat) * ${(1 / DEG).toFixed(5)}, s = sign(lat);
    return s * (-0.5 * smoothstep(3.0, 9.0, a) * (1.0 - smoothstep(22.0, 30.0, a)) + 0.35 * smoothstep(32.0, 40.0, a) * (1.0 - smoothstep(55.0, 64.0, a)) - 0.3 * smoothstep(66.0, 74.0, a) * (1.0 - smoothstep(84.0, 90.0, a)));
  }
  float seaWindAmp(float lat) { return 0.45 + 0.75 * abs(zonal(lat)); }
  // the way the wind blows at d (unit, tangent)
  vec3 windDir(vec3 d, float lat) {
    vec3 e = normalize(vec3(d.z, 0.0, -d.x) + vec3(1e-6, 0.0, 0.0)), n = cross(d, e);
    return normalize(e * zonal(lat) + n * meridional(lat) + e * 1e-3);
  }
  // each train in groups: its height rising and falling over some ten
  // wavelengths along and across it (slow enough to leave the slope alone)
  float waveGroup(vec4 K, vec3 p, float i) {
    vec3 side = cross(K.xyz, waveAnchor);
    return 1.0 + 0.55 * sin(0.083 * K.w * dot(p, side) + 1.7 * i) * cos(0.061 * K.w * dot(p, K.xyz) + 2.3 * i);
  }
`;
// The waves at the shore, for the tiles (which know the seabed's depth and
// its slope): crests along the depth's contours, coming in square to them;
// the phase the integral of the shallow-water wavenumber across a shelf of a
// typical slope (so that a swell shortens as it shoals: ~70 m long over 5 m
// of water, ~30 m over 1 m; on a shore steeper or flatter than this world's
// usual 1 in 800 the waves come closer together or farther apart), its height growing by Green's law until it
// breaks at 0.78 of the depth, and rising and falling along the shore in
// sets. Over steep ground (cliffs) and flat (a still lagoon) there are none.
const SHORE_GLSL = /* glsl */`
  uniform float shoreA0, shoreC, shorePhase;
  #define SHELF_K 0.0012
  float shoreShare(float depth, float slope) {
    return (1.0 - smoothstep(4.0, 9.0, depth)) * (1.0 - smoothstep(0.06, 0.2, slope)) * smoothstep(0.0002, 0.0006, slope) * smoothstep(0.0, 0.3, depth);
  }
  // the slope it gives the surface; its height, how near breaking, the phase.
  // depth: the water's own (m); depthC, gradSmooth: the depth of the ground
  // seen ~2 km coarse (terrain-field.js: the same wherever a tile asks, so
  // that the crests run on from one tile into the next), for the phase
  vec3 shoreWave(vec3 p, float depth, float depthC, vec3 gradSmooth, float fpM, out float eta, out float brk, out float ph) {
    // where the smoothed ground still stands (just) above the sea, the water's
    // own depth, only its last few centimetres (deeper, the fine relief's
    // hollows would ring themselves with crests)
    depthC = max(depthC, min(depth, 0.15));
    float slope = length(gradSmooth);
    float w = shoreShare(depthC, slope) * smoothstep(0.0, 0.3, depth);
    eta = 0.0; brk = 0.0; ph = 0.0;
    if (w <= 0.0) return vec3(0.0);
    // the phase across the shelf as it shelves here (shoreC is for this
    // world's usual 1 in 800): the wave's length at each depth comes out true
    // however steep the shore, ~40 m over a metre of water
    float sq = sqrt(max(depthC, 0.03)), sk = SHELF_K / clamp(slope, SHELF_K / 3.0, SHELF_K * 12.0);
    ph = shoreC * sk * sq + shorePhase;
    vec3 gph = gradSmooth * (0.5 * shoreC * sk / sq);          // the phase's gradient (seaward)
    float kl = length(gph), fade = 1.0 - smoothstep(0.08, 0.25, fpM * kl / 6.2831853);
    // sets, and crests broken along their length: higher and lower stretches
    // of the shore some 100-400 m long, wandering slowly
    float sets = sin(dot(p, vec3(0.0071, 0.0043, -0.0057)) + 0.13 * shorePhase) * cos(dot(p, vec3(-0.0031, 0.0067, 0.0049)) - 0.05 * shorePhase);
    sets = 0.55 + 0.45 * sets * (0.6 + 0.4 * sin(dot(p, vec3(0.023, -0.017, 0.011)) + 0.3 * shorePhase));
    float A0 = shoreA0 * sets * pow(6.0 / max(depth, 0.3), 0.25), cap = 0.39 * max(depth, 0.0);
    float A = min(A0, cap) * w;
    brk = smoothstep(0.75, 1.0, A0 / max(cap, 1e-3)) * w;
    // pitched forward as it nears breaking: the shoreward face the steeper
    float c2 = 0.18 + 0.3 * brk;
    eta = A * fade * (sin(ph) + c2 * sin(2.0 * ph - 0.8));
    return gph * (A * fade * (cos(ph) + 2.0 * c2 * cos(2.0 * ph - 0.8)));
  }
`;

// ---------------------------------------------------------------- shader
export const WATER_GLSL = /* glsl */`
  #define WAVES ${WAVES}
  uniform sampler2D currentMap, riverMap;
  uniform vec4 waveK[WAVES];      // direction (unit, in the anchor's tangent plane) and wavenumber (rad/m)
  uniform vec3 waveP[WAVES];      // phase now (rad), height (m), 1 for the wind sea (0 for swell)
  uniform vec3 waveAnchor;        // unit direction under the camera
  uniform float seaTime, currentScale;
  vec3 eastAt(vec3 d) { return normalize(vec3(d.z, 0.0, -d.x) + vec3(1e-6, 0.0, 0.0)); }
  ${SEA_WIND_GLSL}
  ${SHORE_GLSL}
  // the current (m/s) as a vector in the tangent plane, from the baked map
  vec3 currentAt(Look l, vec3 d) {
    vec2 c = (textureGrad(currentMap, l.uv, l.dx, l.dy).rg * 255.0 - 128.0) / 127.0 * currentScale;
    vec3 e = eastAt(d), n = cross(d, e);
    return e * c.x + n * c.y;
  }
  // the waves at d: the slope they give the surface (a tangent vector, rise
  // over run) and, into sig2, the mean square slope of all that is too fine
  // for a pixel fpM metres across
  // p: the place in metres from the anchor (close by from a finer source
  // than d, whose single precision holds only some 6 cm on this planet)
  // windK: how rough the wind sea is here (seaWindAmp); deepK: how much of
  // the open sea's trains is left (less on the shelf, where the shore's own come in)
  vec3 seaSlope(vec3 d, vec3 p, float fpM, float windK, float deepK, out float sig2, out float eta) {
    vec3 g = vec3(0.0);
    sig2 = 0.0012;                                   // capillary ripples, never resolved
    eta = 0.0;                                       // the height of what is resolved (m)
    for (int i = 0; i < WAVES; i++) {
      vec4 K = waveK[i]; float k = K.w, a = waveP[i].y * mix(1.0, windK, waveP[i].z) * deepK * waveGroup(K, p, float(i)), s = a * k;
      // at least four pixels to a wavelength, else it is only roughness
      float f = 1.0 - smoothstep(0.08, 0.25, fpM * k / 6.2831853);
      float ph = k * dot(K.xyz, p) - waveP[i].x;
      // a little sharper crests than a sine: the Stokes harmonic
      g += K.xyz * (s * f * (cos(ph) + 0.25 * sin(2.0 * ph)));
      eta += a * f * (sin(ph) - 0.125 * cos(2.0 * ph));
      sig2 += 0.53 * s * s * (1.0 - f);
    }
    return g - d * dot(g, d);
  }
  // a pattern carried by a flow: q the place in units of the pattern's size L,
  // m the flow in L per cycle (already sped up as wanted), pL the pixel in L
  float carried(vec3 q, vec3 m, float cycle, float pL) {
    float t = seaTime / cycle, p0 = fract(t), p1 = fract(t + 0.5), w0 = 1.0 - abs(2.0 * p0 - 1.0);
    float a = fbm(q - m * (p0 - 0.5) + vec3(0.0, 0.0, 3.1), 3, pL), b = fbm(q - m * (p1 - 0.5) + vec3(7.3, 0.0, 0.0), 3, pL);
    return mix(b, a, w0);
  }
  // the slope of such a pattern of ripples L metres across and about 0.1 L
  // high, carried at the flow's own speed; nothing once a pixel outgrows them.
  // Measured from the anchor, so single precision holds a centimetre.
  vec3 ripples(vec3 d, vec3 p, vec3 flow, float L, float cycle, float fpM) {
    float fade = 1.0 - smoothstep(0.12 * L, 0.5 * L, fpM);
    if (fade <= 0.0) return vec3(0.0);
    vec3 e = eastAt(d), n = cross(d, e), q = p / L, m = flow * (cycle / L);
    float pL = fpM / L, s = 0.15;
    float c = carried(q, m, cycle, pL), ce = carried(q + e * s, m, cycle, pL), cn = carried(q + n * s, m, cycle, pL);
    return (e * (ce - c) + n * (cn - c)) / s * 0.1 * fade;
  }
  // reflected sun (Beckmann lobe, Schlick Fresnel) for a surface normal n and mean square slope sig2
  float glint(vec3 n, vec3 v, vec3 l, float sig2) {
    vec3 h = normalize(l + v); float c = max(dot(n, h), 1e-3), c2 = c * c, t2 = (1.0 - c2) / c2;
    float D = exp(-t2 / sig2) / (3.14159265 * sig2 * c2 * c2);
    float F = 0.02 + 0.98 * pow(1.0 - max(dot(h, v), 0.0), 5.0);
    return D * F / (4.0 * max(dot(n, v), 0.08)) * max(dot(n, l), 0.0);
  }
`;

// The sea's surface moved by the same trains, for the near ground's vertices
// (terrain-tiles.js: a vertex or two a metre close by): only the trains long
// enough for the vertices about (spacing guessed from the distance), and
// calmed over the last few metres of depth, so the shore stays put (there
// the shore's own waves, which are never higher than 0.39 of the depth).
export const WAVE_VS_GLSL = /* glsl */`
  #define WAVES ${WAVES}
  uniform vec4 waveK[WAVES]; uniform vec3 waveP[WAVES]; uniform vec3 waveAnchor;
  ${SEA_WIND_GLSL}
  ${SHORE_GLSL}
  // depth (m, > 0), that of the ground seen ~2 km coarse and its gradient, the vertices' spacing (m)
  float seaHeightVS(vec3 d, float depth, float coarse, vec3 gradDepth, float windK, float spacing, float ringK) {
    vec3 p = (d - waveAnchor) * radiusM; float eta = 0.0, sEta, sBrk, sPh;
    shoreWave(p, depth, coarse, gradDepth, spacing, sEta, sBrk, sPh);
    float deepK = 1.0 - 0.35 * shoreShare(coarse, length(gradDepth));
    for (int i = 0; i < WAVES; i++) {
      vec4 K = waveK[i]; float k = K.w, a = waveP[i].y * mix(1.0, windK, waveP[i].z) * deepK * waveGroup(K, p, float(i));
      float f = 1.0 - smoothstep(0.08, 0.2, spacing * k / 6.2831853);
      float ph = k * dot(K.xyz, p) - waveP[i].x;
      eta += a * f * (sin(ph) - 0.125 * cos(2.0 * ph));
    }
    return eta * smoothstep(0.0, 4.0, depth) + sEta * ringK * smoothstep(0.0, 0.5, depth);
  }
`;

// ---------------------------------------------------------------- waves
/**
 * A wind sea for a wind blowing along `wind` (unit, tangent at `anchor`):
 * 18 trains in six bands of length from ~80 to ~4 m about a peak at `peak`
 * metres, three directions to a band about the wind: a cos^2s spread, narrow
 * (s ~ 8) at the peak and wide (s ~ 1, held to ±45°) in the short waves, each
 * band turned at random within its spread and each train's length a little off its band's, so that
 * no two make a regular pattern together. Significant height `hs`.
 */
export function windSea(anchor, wind, { peak = 55, hs = 1.4, seed = 7 } = {}) {
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const side = new THREE.Vector3().crossVectors(anchor, wind).normalize();
  const trains = []; let variance = 0;
  for (let b = 0; b < 6; b++) {
    const band = peak * Math.exp(0.4 - (b + 0.5) / 6 * 3.0);             // ~80 m down to ~4 m
    const x = band / peak, share = Math.pow(x, 3.5) * Math.exp(-1.25 * Math.pow(x, 4)) + 0.004;
    // the spread's half width (rad): a cos^2s lobe holds most of its energy within ~1.2/sqrt(s)
    const sExp = 8 * Math.pow(Math.min(1, x), 2.5) + 1, width = Math.min(0.75, 1.15 / Math.sqrt(sExp)), turn = (rnd() - 0.5) * 0.8 * width;
    for (let j = -1; j <= 1; j++) {
      const length = band * (0.86 + 0.28 * rnd()), k = TAU / length;
      const a = turn + j * width * (0.6 + 0.5 * rnd());
      const dir = wind.clone().multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a)).normalize();
      // the middle direction holds the most: two crossing trains of a height
      // and length make a lattice
      const energy = share * (j === 0 ? 0.6 : 0.2);
      trains.push({ dir, k, omega: Math.sqrt(GRAVITY * k), energy, phase: rnd() * TAU, wind: 1 });
      variance += energy;
    }
  }
  const sigma2 = (hs / 4) ** 2;
  for (const t of trains) t.amp = Math.sqrt(2 * sigma2 * t.energy / variance);
  return trains;
}

/**
 * Swell: `systems` of [direction it travels (unit, tangent), wavelength (m),
 * significant height (m)], three long-crested trains each within a few
 * degrees and a few per cent of length of one another (the sets: they beat).
 */
export function swell(anchor, systems, seed = 11) {
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const trains = [];
  for (const [dir0, length0, hs] of systems) {
    const side = new THREE.Vector3().crossVectors(anchor, dir0).normalize(), amp = Math.sqrt(2 * (hs / 4) ** 2 / 3);
    for (let j = -1; j <= 1; j++) {
      const length = length0 * (1 + 0.06 * j + 0.03 * (rnd() - 0.5)), k = TAU / length, a = j * 0.09 + (rnd() - 0.5) * 0.04;
      const dir = dir0.clone().multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a)).normalize();
      trains.push({ dir, k, omega: Math.sqrt(GRAVITY * k), amp, phase: rnd() * TAU, wind: 0 });
    }
  }
  return trains;
}

/**
 * The whole sea about `anchor`: the wind sea about the wind there, and two
 * swells: from the storms of this hemisphere's westerlies (40–60°, the
 * southern ones the stronger: the 南部风暴带), travelling toward the equator
 * and east, and a shorter one from the trades, travelling west and poleward.
 */
export function seaState(anchor, zonal) {
  const lat = Math.asin(THREE.MathUtils.clamp(anchor.y, -1, 1)), hemi = lat < 0 ? -1 : 1;
  const e = new THREE.Vector3(anchor.z, 0, -anchor.x); if (e.lengthSq() < 1e-8) e.set(1, 0, 0); e.normalize();
  const n = new THREE.Vector3().crossVectors(anchor, e);
  const wind = e.clone().multiplyScalar(zonal(lat)).addScaledVector(n, meridional(lat)).addScaledVector(e, 1e-3).normalize();
  const along = (east, north) => e.clone().multiplyScalar(east).addScaledVector(n, north).normalize();
  // from the storm belt: toward the equator from poleward of here (from far
  // off in the belt itself, sideways and east); stronger in the south
  const fromStorms = along(0.55, -hemi * (Math.abs(lat) < 50 * DEG ? 0.85 : 0.2));
  const fromTrades = along(-0.85, hemi * 0.35);
  const storms = hemi < 0 ? 1.0 : 0.7;
  return [
    ...windSea(anchor, wind, { hs: 1.4 }),
    ...swell(anchor, [[fromStorms, 210, 0.9 * storms], [fromTrades, 140, 0.3]]),
  ];
}

// ---------------------------------------------------------------- rivers
/** The rivers drawn into an equirectangular texture (row 0 north): RG the flow east and north, B the speed, A how much of the texel is water. */
export function riverTexture(rivers, radius, W = 4096, H = 2048) {
  const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = c.getContext('2d', { willReadFrequently: true });
  g.clearRect(0, 0, W, H); g.lineCap = 'round'; g.lineJoin = 'round';
  const texel = Math.PI / H * radius;                // metres north-south
  const X = (lon) => (lon / 360 + 0.5) * W, Y = (lat) => (0.5 - lat / 180) * H;
  for (const r of rivers) {
    const P = r.points;
    for (let k = 0; k + 1 < P.length; k++) {
      const [lo0, la0, hw0, sp0] = P[k], [lo1, la1] = P[k + 1];
      let dl = lo1 - lo0; if (dl > 180) dl -= 360; if (dl < -180) dl += 360;
      const cl = Math.cos(la0 * Math.PI / 180), e = dl * cl, n = la1 - la0, m = Math.hypot(e, n) || 1;
      const width = 2 * hw0 / texel, drawn = Math.max(width, 1.4);
      g.globalAlpha = Math.min(1, 0.25 + width / drawn);
      g.strokeStyle = `rgb(${Math.round(128 + 127 * e / m)}, ${Math.round(128 + 127 * n / m)}, ${Math.round(255 * Math.min(1, sp0 / 2.5))})`;
      g.lineWidth = drawn;
      for (const shift of [0, -W, W]) {
        const x0 = X(lo0) + shift, x1 = x0 + dl / 360 * W;
        if (Math.max(x0, x1) < -4 || Math.min(x0, x1) > W + 4) continue;
        g.beginPath(); g.moveTo(x0, Y(la0)); g.lineTo(x1, Y(la1)); g.stroke();
      }
    }
  }
  // premultiplied, so that filtering toward the empty texels about a line
  // does not bend its direction (the shader divides by alpha again)
  const img = g.getImageData(0, 0, W, H).data, flip = new Uint8Array(W * H * 4), row = W * 4;
  for (let j = 0; j < H; j++) {
    const o = (H - 1 - j) * row;
    for (let i = 0; i < row; i += 4) {
      const s = j * row + i, a = img[s + 3]; if (!a) continue;
      flip[o + i] = img[s] * a / 255; flip[o + i + 1] = img[s + 1] * a / 255; flip[o + i + 2] = img[s + 2] * a / 255; flip[o + i + 3] = a;
    }
  }
  const t = new THREE.DataTexture(flip, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** The currents map as a texture (v = 1 north). */
export function currentTexture(px) {
  const { w, h, data } = px, flip = new Uint8Array(w * h * 4), row = w * 4;
  for (let j = 0; j < h; j++) flip.set(data.subarray(j * row, (j + 1) * row), (h - 1 - j) * row);
  const t = new THREE.DataTexture(flip, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Keeps the wave trains' phases running and their anchor under the camera. */
export class Sea {
  constructor(uniforms) {
    this.U = uniforms; this.anchor = null; this.trains = null; this.time = 0;
    uniforms.waveK.value = Array.from({ length: WAVES }, () => new THREE.Vector4(1, 0, 0, 0.1));
    uniforms.waveP.value = Array.from({ length: WAVES }, () => new THREE.Vector3());
    // the shore's waves keep the longer swell's period
    uniforms.shoreA0 = { value: 0.4 }; uniforms.shoreC = { value: 20 }; uniforms.shorePhase = { value: 0 };
  }
  update(dt, under, radius, zonal) {
    this.time += dt;
    const U = this.U;
    if (!this.anchor || this.anchor.angleTo(under) > 300e3 / radius) {
      // far off: a new sea about the new wind (the old one was out of sight)
      this.anchor = under.clone();
      this.trains = seaState(this.anchor, zonal);
      U.waveAnchor.value.copy(this.anchor);
      // the shore: a swell's period, the usual shelf; ~0.4 m out where it begins to feel the bottom
      const sw = this.trains.find((t) => !t.wind), lat = Math.asin(THREE.MathUtils.clamp(this.anchor.y, -1, 1));
      this.shoreOmega = sw.omega; U.shoreC.value = 2 * sw.omega / (SHELF * Math.sqrt(GRAVITY));
      U.shoreA0.value = 0.3 + 0.2 * seaWindAmp(lat, zonal);
    } else if (this.anchor.angleTo(under) > 20e3 / radius) {
      // move the anchor, and the phases with it, so that nothing moves on the water
      const delta = this.anchor.clone().sub(under).multiplyScalar(radius);
      for (const t of this.trains) t.phase += t.k * t.dir.dot(delta);
      this.anchor.copy(under); U.waveAnchor.value.copy(under);
    }
    this.trains.forEach((t, i) => {
      t.phase = (t.phase + t.omega * dt) % TAU;
      U.waveK.value[i].set(t.dir.x, t.dir.y, t.dir.z, t.k);
      U.waveP.value[i].set(t.phase, t.amp, t.wind);
    });
    U.shorePhase.value = (this.time * this.shoreOmega) % TAU;
    U.seaTime.value = this.time % 3600;
  }
}
