// 潮痕's weather for the viewer.
//
// The cloud *pattern* is the designed swirl map (design/vesper/source/clouds.png).
// Where it may thicken and where it must thin is not painted: it is worked
// out here from the planet's own heights, the way the atlas describes the
// climate. Air rides the zonal winds (westerlies over most of each
// hemisphere, a narrow band of easterly trades at the equator), takes up water over the sea, loses it as it
// is lifted over high ground and arrives dry and sinking in the lee. So the
// west breach lets wet air into the ring sea, the crater rims wear caps of
// cloud and the 白脊盐原 east of them sits under clear sky. Low sea fog (the
// fog the 风梳木 combs) gathers on sheltered water and windward coasts below
// ~1,050 m.
//
// No three.js here, so tools can import it under node.

const DEG = Math.PI / 180;

/**
 * Zonal wind at a latitude (radians): + blows east (westerlies), − west.
 * The atlas has the westerlies reach down to the ring sea (16°N) and drive
 * the fog in through the west breach, so the easterly trades are a narrow
 * equatorial band here, with weak polar easterlies past ~70°.
 * Shared with the shader (ZONAL_GLSL must stay the same function).
 */
export function zonal(lat) {
  const a = Math.abs(lat) / DEG;
  return -(1 - smooth(4, 11, a)) + smooth(8, 16, a) * (1 - smooth(55, 68, a)) - 0.6 * smooth(66, 76, a) * (1 - smooth(84, 90, a));
}
export const ZONAL_GLSL = /* glsl */`
  float zonal(float lat) {
    float a = abs(lat) * ${(1 / DEG).toFixed(5)};
    return -(1.0 - smoothstep(4.0, 11.0, a)) + smoothstep(8.0, 16.0, a) * (1.0 - smoothstep(55.0, 68.0, a)) - 0.6 * smoothstep(66.0, 76.0, a) * (1.0 - smoothstep(84.0, 90.0, a));
  }
`;
function smooth(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

/**
 * The climate under the clouds, from a height map in metres (row 0 = north,
 * column 0 = longitude −180°, east increasing).
 * Returns RG bytes, `w`×`h`, row 0 = north: R = how much cloud the air can
 * carry here (0.5 is neutral), G = low sea fog.
 */
export function climate(heights, hw, hh, { w = 512, h = 256 } = {}) {
  const fx = hw / w, fy = hh / h, N = w * h;
  const elev = new Float32Array(N), sea = new Float32Array(N);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let e = 0, s = 0, n = 0;
    for (let y = Math.floor(j * fy); y < Math.floor((j + 1) * fy); y++) for (let x = Math.floor(i * fx); x < Math.floor((i + 1) * fx); x++) {
      const m = heights[y * hw + x]; e += Math.max(m, 0); s += m < 0 ? 1 : 0; n++;
    }
    elev[j * w + i] = e / n / 1000; sea[j * w + i] = s / n;
  }
  // how much land lies around: sheltered water (the ring sea) is ringed by it
  const landAround = blur(sea.map((s) => 1 - s), w, h, 14, 3);
  // carry the air along each latitude with its wind, three times round so it settles
  const M = new Float32Array(N), LIFT = new Float32Array(N), SINK = new Float32Array(N), STR = new Float32Array(N);
  const row = new Float32Array(w);
  for (let j = 0; j < h; j++) {
    const lat = (0.5 - (j + 0.5) / h) * Math.PI, u = zonal(lat), dir = u >= 0 ? 1 : -1, strength = smooth(0.05, 0.35, Math.abs(u));
    // smooth the ground along the wind a little: air feels slopes, not single cells
    for (let i = 0; i < w; i++) { let e = 0; for (let k = -2; k <= 2; k++) e += elev[j * w + (i + k + w) % w]; row[i] = e / 5; }
    let m = 0.7, lift = 0, sink = 0, prev = row[dir > 0 ? w - 1 : 0];
    for (let lap = 0; lap < 3; lap++) for (let k = 0; k < w; k++) {
      const i = dir > 0 ? k : w - 1 - k, o = j * w + i, e = row[i], dh = e - prev; prev = e;
      const s = sea[o];
      m += s * (1 - m) * 0.05;                        // the sea gives water back
      m *= 1 - (1 - s) * 0.004;                       // a long way over land dries the air
      const up = Math.max(dh, 0), down = Math.max(-dh, 0);
      m -= Math.min(m, up * 0.3);                     // lifted air rains out on the windward side
      lift = lift * 0.8 + up * 1.4;                   // cap clouds on rising ground
      sink = sink * 0.95 + down * 0.7;                // sinking, warming air past the ridge: clear
      if (lap === 2) { M[o] = m; LIFT[o] = Math.min(lift, 0.6); SINK[o] = Math.min(sink, 0.8); STR[o] = strength; }
    }
  }
  // air spreads sideways too (through the breach and over the ring sea): smooth across latitudes
  const Mb = blur(M, w, h, 3, 2), Sb = blur(SINK, w, h, 3, 2), Lb = blur(LIFT, w, h, 2, 1);
  const cloud = new Float32Array(N), fog = new Float32Array(N);
  for (let j = 0; j < h; j++) {
    const a = Math.abs((0.5 - (j + 0.5) / h) * Math.PI);
    for (let i = 0; i < w; i++) {
      const o = j * w + i, m = Mb[o], s = sea[o], e = elev[o];
      let c = Math.min(1, Math.max(0, 0.2 + 0.7 * m + Lb[o] - 0.8 * Sb[o]));
      c = 0.5 + (c - 0.5) * STR[o];
      // polar air: cold, dry, but often overcast
      const p = smooth(62 * DEG, 80 * DEG, a);
      cloud[o] = c + (0.62 - c) * p * 0.6;
      const low = 1 - smooth(0.25, 1.05, e), sheltered = smooth(0.2, 0.6, landAround[o]);
      fog[o] = low * smooth(0.35, 0.85, m) * sheltered * (1 - smooth(50 * DEG, 62 * DEG, a)) * (0.4 + 0.6 * STR[o]) * (1 - Math.min(1, 1.6 * Sb[o]) * (1 - s));
    }
  }
  const C = blur(cloud, w, h, 3, 2), F = blur(fog, w, h, 2, 2);
  const out = new Uint8Array(N * 2);
  for (let k = 0; k < N; k++) { out[2 * k] = Math.round(Math.min(1, Math.max(0, C[k])) * 255); out[2 * k + 1] = Math.round(Math.min(1, Math.max(0, F[k])) * 255); }
  return { w, h, data: out };
}

// separable box blur, wrapping east-west, clamped at the poles
function blur(src, w, h, r, passes) {
  let a = Float32Array.from(src), b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let s = 0; for (let k = -r; k <= r; k++) s += a[j * w + (i + k + w) % w];
      b[j * w + i] = s / (2 * r + 1);
    }
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let s = 0; for (let k = -r; k <= r; k++) s += b[Math.min(h - 1, Math.max(0, j + k)) * w + i];
      a[j * w + i] = s / (2 * r + 1);
    }
  }
  return a;
}

// ------------------------------------------------------------------ shader
// Cloud density at a direction in the planet's frame. The swirls are
// advected by the zonal winds with a two-phase flow (so they never smear
// out), multiplied by the climate and eroded at their edges by fine
// noise that churns slowly, which is what gives them structure up close.
export const CLOUD_GLSL = /* glsl */`
  uniform sampler2D cloudMap, climateMap;
  uniform float cloudShift, cloudTime, cover;
  ${ZONAL_GLSL}
  float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  const mat3 ROT = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
  // octaves fade out once they are finer than a pixel, so far away it stays calm
  float fbm(vec3 p, int octaves, float px) {
    float s = 0.0, a = 0.5, f = 1.0;
    for (int k = 0; k < 6; k++) {
      if (k >= octaves) break;
      s += a * (vnoise(p * f) - 0.5) * (1.0 - smoothstep(0.25, 0.6, px * f));
      p = ROT * p; f *= 2.03; a *= 0.5;
    }
    return s;
  }
  // the swirl map, carried along by the winds
  float swirls(Look l, float lat) {
    float t = cloudTime * 0.012;                    // one flow cycle every ~80 s
    float p0 = fract(t), p1 = fract(t + 0.5), w0 = 1.0 - abs(2.0 * p0 - 1.0);
    vec2 flow = vec2(zonal(lat) * 0.022, 0.0);
    vec2 uv = l.uv + vec2(cloudShift, 0.0);
    float a = textureGrad(cloudMap, uv - flow * (p0 - 0.5), l.dx, l.dy).r;
    float b = textureGrad(cloudMap, uv - flow * (p1 - 0.5) + vec2(0.0, 0.0), l.dx, l.dy).r;
    return mix(b, a, w0);
  }
  // how much cloud before the fine erosion
  float cloudField(Look l, float lat) {
    float c = swirls(l, lat), k = textureGrad(climateMap, l.uv, l.dx, l.dy).r;
    return c * mix(0.45, 1.45, k) * cover;
  }
  // one bilinear fetch, but smooth across the texels (Quilez): plain bilinear
  // has kinks at every texel edge, and the clouds' sharp thresholds turn
  // those into stair steps along the edge of a cloud seen close by (further
  // off, the coarser mips blur them anyway)
  float smoothLod(sampler2D t, vec2 uv, float lod) {
    vec2 res = vec2(textureSize(t, 0)), p = uv * res + 0.5, i = floor(p), f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    return textureLod(t, (i + f - 0.5) / res, lod).r;
  }
  // the same at an explicit mip level, for the ray marcher (no derivatives inside a loop)
  float swirlsAt(vec2 uv0, float lat, float lod) {
    float t = cloudTime * 0.012;
    float p0 = fract(t), p1 = fract(t + 0.5), w0 = 1.0 - abs(2.0 * p0 - 1.0);
    vec2 flow = vec2(zonal(lat) * 0.022, 0.0), uv = uv0 + vec2(cloudShift, 0.0);
    return mix(smoothLod(cloudMap, uv - flow * (p1 - 0.5), lod), smoothLod(cloudMap, uv - flow * (p0 - 0.5), lod), w0);
  }
  float cloudFieldAt(vec2 uv, float lat, float lod) {
    // the climate map is 6x coarser than the swirl map
    return swirlsAt(uv, lat, lod) * mix(0.45, 1.45, smoothLod(climateMap, uv, max(lod - 2.58, 0.0))) * cover;
  }
  float cloudDensity(float field, vec3 d, float px, int octaves) {
    float n = fbm(d * 70.0 + vec3(0.0, cloudTime * 0.004, 0.0), octaves, px * 70.0);
    float e = field + n * (0.5 - 0.2 * clamp(field, 0.0, 1.0));
    return smoothstep(0.06, 0.62, e);
  }
`;
