// The moving water of the Vesper viewer: the sea's waves and currents and the
// few great rivers (tools/vesper/bake-flow.js bakes both flow fields).
//
// Waves: a dozen long-crested trains spread about the local wind, their
// lengths and heights from a wind-sea spectrum, travelling at the deep-water
// speed of this gravity (0.17 g: a 60 m wave takes 15 s to pass, half again as
// slow as on Earth). They are laid out in the tangent plane of an anchor under
// the camera; when the camera moves far the anchor follows and each train's
// phase is carried over, so the sea does not jump. Each train is drawn only as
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
// own water (terrain-field.js), and flowing ripples go down it.
import * as THREE from 'three';

export const GRAVITY = 0.17 * 9.80665;
const TAU = Math.PI * 2;
export const WAVES = 12;

// ---------------------------------------------------------------- shader
export const WATER_GLSL = /* glsl */`
  #define WAVES ${WAVES}
  uniform sampler2D currentMap, riverMap;
  uniform vec4 waveK[WAVES];      // direction (unit, in the anchor's tangent plane) and wavenumber (rad/m)
  uniform vec2 waveP[WAVES];      // phase now (rad) and height (m)
  uniform vec3 waveAnchor;        // unit direction under the camera
  uniform float seaTime, currentScale;
  vec3 eastAt(vec3 d) { return normalize(vec3(d.z, 0.0, -d.x) + vec3(1e-6, 0.0, 0.0)); }
  // the current (m/s) as a vector in the tangent plane, from the baked map
  vec3 currentAt(Look l, vec3 d) {
    vec2 c = (textureGrad(currentMap, l.uv, l.dx, l.dy).rg * 255.0 - 128.0) / 127.0 * currentScale;
    vec3 e = eastAt(d), n = cross(d, e);
    return e * c.x + n * c.y;
  }
  // each train in groups: its height rising and falling over some ten
  // wavelengths along and across it (slow enough to leave the slope alone)
  float waveGroup(vec4 K, vec3 p, float i) {
    vec3 side = cross(K.xyz, waveAnchor);
    return 1.0 + 0.55 * sin(0.083 * K.w * dot(p, side) + 1.7 * i) * cos(0.061 * K.w * dot(p, K.xyz) + 2.3 * i);
  }
  // the waves at d: the slope they give the surface (a tangent vector, rise
  // over run) and, into sig2, the mean square slope of all that is too fine
  // for a pixel fpM metres across
  // p: the place in metres from the anchor (close by from a finer source
  // than d, whose single precision holds only some 6 cm on this planet)
  vec3 seaSlope(vec3 d, vec3 p, float fpM, float amp, out float sig2, out float eta) {
    vec3 g = vec3(0.0);
    sig2 = 0.0012;                                   // capillary ripples, never resolved
    eta = 0.0;                                       // the height of what is resolved (m)
    for (int i = 0; i < WAVES; i++) {
      vec4 K = waveK[i]; float k = K.w, a = waveP[i].y * amp * waveGroup(K, p, float(i)), s = a * k;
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
// calmed over the last few metres of depth, so the shore stays put.
export const WAVE_VS_GLSL = /* glsl */`
  #define WAVES ${WAVES}
  uniform vec4 waveK[WAVES]; uniform vec2 waveP[WAVES]; uniform vec3 waveAnchor;
  // each train in groups: its height rising and falling over some ten
  // wavelengths along and across it (slow enough to leave the slope alone)
  float waveGroup(vec4 K, vec3 p, float i) {
    vec3 side = cross(K.xyz, waveAnchor);
    return 1.0 + 0.55 * sin(0.083 * K.w * dot(p, side) + 1.7 * i) * cos(0.061 * K.w * dot(p, K.xyz) + 2.3 * i);
  }
  float seaHeightVS(vec3 d, float depth, float amp, float spacing) {
    vec3 p = (d - waveAnchor) * radiusM; float eta = 0.0;
    for (int i = 0; i < WAVES; i++) {
      vec4 K = waveK[i]; float k = K.w, a = waveP[i].y * amp * waveGroup(K, p, float(i));
      float f = 1.0 - smoothstep(0.08, 0.2, spacing * k / 6.2831853);
      float ph = k * dot(K.xyz, p) - waveP[i].x;
      eta += a * f * (sin(ph) - 0.125 * cos(2.0 * ph));
    }
    return eta * smoothstep(0.0, 4.0, -depth);
  }
`;

// ---------------------------------------------------------------- waves
/**
 * A wind sea for a wind blowing along `wind` (unit, tangent at `anchor`):
 * WAVES trains, lengths from ~3 to ~110 m about a peak at `peak` metres, the
 * crest directions spread cos² about the wind. Significant height `hs`.
 */
export function windSea(anchor, wind, { peak = 55, hs = 1.4, seed = 7 } = {}) {
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const side = new THREE.Vector3().crossVectors(anchor, wind).normalize();
  const trains = []; let variance = 0;
  for (let i = 0; i < WAVES; i++) {
    const length = peak * Math.exp(0.7 - (i + rnd()) / WAVES * 3.6);   // ~110 m down to ~3 m
    const k = TAU / length;
    // a Pierson–Moskowitz-like share of the energy, by the length's ratio to the peak
    const x = length / peak, energy = Math.pow(x, 3.5) * Math.exp(-1.25 * Math.pow(x, 4)) + 0.002;
    const spread = (rnd() * 2 - 1) * (0.6 + 0.6 * i / WAVES) * 1.1;   // short waves less aligned
    const dir = wind.clone().multiplyScalar(Math.cos(spread)).addScaledVector(side, Math.sin(spread)).normalize();
    trains.push({ dir, k, omega: Math.sqrt(GRAVITY * k), energy, phase: rnd() * TAU });
    variance += energy;
  }
  // Hs = 4 sigma: share the variance out as amplitudes (a² / 2 each)
  const sigma2 = (hs / 4) ** 2;
  for (const t of trains) t.amp = Math.sqrt(2 * sigma2 * t.energy / variance);
  return trains;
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
    uniforms.waveP.value = Array.from({ length: WAVES }, () => new THREE.Vector2());
  }
  // the wind's direction at a place (clouds.js zonal belts: only east or west)
  static windAt(d, zonal) {
    const lat = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)), e = new THREE.Vector3(d.z, 0, -d.x);
    if (e.lengthSq() < 1e-8) e.set(1, 0, 0);
    return e.normalize().multiplyScalar(Math.sign(zonal(lat)) || 1);
  }
  update(dt, under, radius, zonal) {
    this.time += dt;
    const U = this.U;
    if (!this.anchor || this.anchor.angleTo(under) > 300e3 / radius) {
      // far off: a new sea about the new wind (the old one was out of sight)
      this.anchor = under.clone();
      this.trains = windSea(this.anchor, Sea.windAt(this.anchor, zonal));
      U.waveAnchor.value.copy(this.anchor);
    } else if (this.anchor.angleTo(under) > 20e3 / radius) {
      // move the anchor, and the phases with it, so that nothing moves on the water
      const delta = this.anchor.clone().sub(under).multiplyScalar(radius);
      for (const t of this.trains) t.phase += t.k * t.dir.dot(delta);
      this.anchor.copy(under); U.waveAnchor.value.copy(under);
    }
    this.trains.forEach((t, i) => {
      t.phase = (t.phase + t.omega * dt) % TAU;
      U.waveK.value[i].set(t.dir.x, t.dir.y, t.dir.z, t.k);
      U.waveP.value[i].set(t.phase, t.amp);
    });
    U.seaTime.value = this.time % 3600;
  }
}
