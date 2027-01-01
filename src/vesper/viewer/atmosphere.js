// The air of Vesper, for the viewer: the sky from low down, the colour of the
// far ground and clouds seen through the air, and the colour of the sunlight
// itself as the sun goes low.
//
// One small physical model behind all three, single scattering marched along
// the ray (a few steps, spaced closer near the eye) with the sunlight's
// transmittance to each step from Chapman's grazing-incidence function:
//   - Rayleigh, scale height 40 km (a cold, light gravity: 0.17 g) and some
//     2.5x the Earth's column, as 0.46 bar at this gravity is; so the low sun
//     goes orange and red sooner and deeper than on Earth;
//   - a dusty haze (Mie, scale height 9 km, strongly forward: the salt and sand
//     the wind lifts), which makes the bright glow about the sun;
//   - a high absorbing layer (60–150 km, an ozone-like band that takes out the
//     greens and yellows) which turns the twilight sky violet and indigo over
//     the orange of the horizon, rather than Earth-grey;
//   - a crude multiple-scattering term to lift the shadowed side a little.
// And apart from the air, a ground haze (atmHaze: the salt and dust the wind
// keeps up, the sea's spray and mist) lying on the ground and thinning upward
// from it (hazeS.z its scale height, over the lower of the ground under the
// eye and the ground looked at, so it fills the valleys and the plains and
// leaves the heights above it): grey, scattering mostly forward, as thick as
// the visibility says (hazeB = 3.912 / the visibility, the Koschmieder limit,
// less the clear way near the eye; 0 for none). Close by there is next to
// none of it: along a way it begins some distance off (hazeS.x) and comes up
// to full over the next hazeS.y. Only the ways to the ground and the sea take
// it, never the sky or the clouds, which stay as clear as the air makes them.
// Its optical depth: the height's exponential along a straight line, with the
// line's dip between its ends; its light a single colour along the way (the
// sunlight one optical depth in, plus the sky's light).
// Lengths in metres, from the planet's centre; R the radius.
// Tuned against a JS copy of the same model (tools/vesper/sky-preview.mjs).
export const HAZE_H = 300;   // the ground haze's scale height by default (m)
export const ATMO = {
  HR: 40000, HM: 9000, TOP: 240000, OZ_A: 60000, OZ_B: 150000,
  BR: [3.0e-6, 7.5e-6, 19e-6], BM: 2.5e-6, BO: [1.2e-6, 3.0e-6, 0.08e-6], G: 0.75, MS: 0.2, EXPOSURE: 6.6,
};
const f = (x) => x.toExponential(4), v3 = (a) => `vec3(${a.map(f).join(', ')})`;

export const ATMO_GLSL = /* glsl */`
  #define ATM_HR ${f(ATMO.HR)}
  #define ATM_HM ${f(ATMO.HM)}
  #define ATM_TOP ${f(ATMO.TOP)}
  #define ATM_OZA ${f(ATMO.OZ_A)}
  #define ATM_OZB ${f(ATMO.OZ_B)}
  const vec3 ATM_BR = ${v3(ATMO.BR)}, ATM_BO = ${v3(ATMO.BO)};
  uniform float hazeB;
  uniform vec4 hazeS;      // where along a way the ground haze begins, over how far it comes up to full, its scale height, the ground under the eye (m)
  // how much of a way of length L the haze fills (in metres at full density)
  float hazeW(float L) {
    float s = hazeS.x, r = max(hazeS.y, 1e-3);
    return L <= s ? 0.0 : (L < s + r ? (L - s) * (L - s) / (2.0 * r) : L - s - 0.5 * r);
  }
  const float ATM_BM = ${f(ATMO.BM)}, ATM_BME = ${f(ATMO.BM * 1.1)}, ATM_G = ${ATMO.G.toFixed(3)}, ATM_MS = ${ATMO.MS.toFixed(3)}, ATM_EXP = ${ATMO.EXPOSURE.toFixed(2)};
  // the column along a ray from height h (in scale heights) at cos zenith c,
  // in scale heights, X = R / H; for rays that clear the planet only
  float atmChapman(float X, float h, float c) {
    float s = sqrt(X + h);
    if (c >= 0.0) return s / (s * c + 1.0) * exp(-h);
    float x0 = sqrt(1.0 - c * c) * (X + h), c0 = sqrt(x0);
    return 2.0 * c0 * exp(min(X - x0, 0.0)) - s / (1.0 - s * c) * exp(-h);
  }
  vec2 atmSphere(vec3 o, vec3 d, float r) {
    float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c;
    if (h < 0.0) return vec2(-1.0); h = sqrt(h); return vec2(-b - h, -b + h);
  }
  float atmInside(vec3 p, vec3 d, float r) { vec2 q = atmSphere(p, d, r); return q.y < 0.0 ? 0.0 : q.y - max(q.x, 0.0); }
  // the sunlight left at p (metres from the centre) toward the sun s
  vec3 atmSun(vec3 p, vec3 s, float R) {
    float r = length(p), alt = max(r - R, 0.0), mu = dot(p, s) / r;
    // behind the planet's limb, softly over a few km of the tangent height
    float tan_h = mu < 0.0 ? r * sqrt(1.0 - mu * mu) - R : 1e9;
    if (tan_h < -3000.0) return vec3(0.0);
    float muC = max(mu, -sqrt(max(1.0 - (R * R) / (r * r), 0.0)));
    float cR = atmChapman(R / ATM_HR, alt / ATM_HR, muC) * ATM_HR, cM = atmChapman(R / ATM_HM, alt / ATM_HM, muC) * ATM_HM;
    float oz = atmInside(p, s, R + ATM_OZB) - atmInside(p, s, R + ATM_OZA);
    return exp(-(ATM_BR * cR + ATM_BME * cM + ATM_BO * oz)) * smoothstep(-3000.0, 3000.0, tan_h);
  }
  // the colour of the sunlight on the ground at cos zenith mu, against the
  // noon sun's (softened: the full reddening would leave the last ten degrees
  // of every day dim and brown)
  vec3 sunTintAt(vec3 p, vec3 s, float R) {
    vec3 zen = exp(ATM_BR * ATM_HR + ATM_BME * ATM_HM + ATM_BO * (ATM_OZB - ATM_OZA));
    return pow(clamp(atmSun(p, s, R) * zen, 0.0, 1.0), vec3(0.6));
  }
  vec3 sunTint(float mu, float R) { return sunTintAt(vec3(0.0, R + 10.0, 0.0), vec3(sqrt(1.0 - mu * mu), mu, 0.0), R); }
  // the ground haze's optical depth from o along d to tEnd (to the ground or the sea)
  float hazeDepth(vec3 o, vec3 d, float tEnd, float R) {
    float H = max(hazeS.z, 1.0);
    float a0 = length(o) - R, a1 = length(o + d * tEnd) - R, am = length(o + d * (0.5 * tEnd)) - R;
    float base = min(hazeS.w, a1);
    a0 = max(a0 - base, 0.0); a1 = max(a1 - base, 0.0); am = max(am - base, 0.0);
    float x = (a1 - a0) / H, ea = exp(-a0 / H);
    float avg = abs(x) < 1e-3 ? ea * (1.0 - 0.5 * x) : (ea - exp(-a1 / H)) / x;
    return hazeB * hazeW(tEnd) * avg * exp(clamp((0.5 * (a0 + a1) - am) / H, 0.0, 20.0));
  }
  // the ground haze over light L seen along a way from o along d to the ground
  // or the sea tEnd off, T the air's transmittance along it (both updated)
  vec3 atmHaze(vec3 L, inout vec3 T, vec3 o, vec3 d, float tEnd, vec3 s, float R) {
    if (hazeB <= 0.0) return L;
    float th = exp(-hazeDepth(o, d, tEnd, R));
    // its light: the sunlight one optical depth in, scattered mostly forward,
    // and the light of the sky and of the haze about it
    vec3 ps = o + d * min(tEnd, hazeS.x + 0.5 * hazeS.y + min(1.0 / hazeB, 3e4)); float mus = dot(ps, s) / length(ps);
    float c = dot(d, s), gH = 0.55, PH = 0.0795775 * (1.0 - gH * gH) / pow(1.0 + gH * gH - 2.0 * gH * c, 1.5);
    vec3 S = atmSun(ps, s, R) * (0.28 + 2.4 * PH) + vec3(0.14, 0.17, 0.22) * smoothstep(-0.15, 0.25, mus);
    T *= th;
    return L * th + S * (1.0 - th);
  }
  // the light the air scatters toward o along d out to tEnd (and no further
  // than the top of the air), N steps; T the transmittance over the same way
  vec3 atmScatter(vec3 o, vec3 d, float tEnd, vec3 s, float R, int N, out vec3 T) {
    T = vec3(1.0);
    vec2 top = atmSphere(o, d, R + ATM_TOP);
    float t0 = max(top.x, 0.0), t1 = min(tEnd, top.y);
    if (top.y <= 0.0 || t1 <= t0) return vec3(0.0);
    float c = dot(d, s), g2 = ATM_G * ATM_G;
    float PR = 0.0596831 * (1.0 + c * c), PM = 0.0795775 * (1.0 - g2) / pow(1.0 + g2 - 2.0 * ATM_G * c, 1.5);
    vec3 tau = vec3(0.0), L = vec3(0.0);
    float span = t1 - t0, fN = float(N);
    for (int i = 0; i < 24; i++) {
      if (i >= N) break;
      // squared spacing: short steps near the eye, where the air is densest
      float x = (float(i) + 0.5) / fN, t = t0 + span * x * x, ds = span * 2.0 * x / fN;
      vec3 p = o + d * t; float r = length(p), alt = max(r - R, 0.0);
      float rr = exp(-alt / ATM_HR), rm = exp(-alt / ATM_HM), oz = step(ATM_OZA, alt) * step(alt, ATM_OZB);
      vec3 ext = ATM_BR * rr + ATM_BME * rm + ATM_BO * oz;
      vec3 Tv = exp(-(tau + ext * ds * 0.5)), Ts = atmSun(p, s, R);
      vec3 sR = ATM_BR * rr, sM = vec3(ATM_BM * rm);
      float mup = dot(p, s) / r;
      L += Tv * (Ts * (sR * PR + sM * PM) + ATM_MS * sqrt(Ts) * max(mup + 0.1, 0.0) * (sR + sM) * 0.0795775) * ds;
      tau += ext * ds;
    }
    T = exp(-tau);
    L *= ATM_EXP;
    return L;
  }
`;

/**
 * The ground haze for a visibility V (m) and a scale height H (m): its
 * extinction at the ground (1/m), where along a way it begins and over how far
 * it comes up to full. Near nothing within about an eighth of V; the
 * extinction such that at V, all told, 2% of the contrast is left (the
 * Koschmieder limit).
 */
export function hazeFor(V, H = HAZE_H) {
  const s = Math.min(4000, Math.max(150, 0.12 * V)), r = 2 * s;
  return { b: 3.912 / Math.max(V - s - r / 2, 0.3 * V), s, r, H };
}
/** The haze's optical depth over a way L (m) long from height a0 to a1 (m), ground under the eye g (m), as the shaders have it (less the dip between). */
export function hazeTau(fog, L, a0, a1, g = 0) {
  if (!fog || !(fog.b > 0)) return 0;
  const { s, r, H } = fog, W = L <= s ? 0 : L < s + r ? (L - s) ** 2 / (2 * r) : L - s - r / 2;
  const base = Math.min(g, a1); a0 = Math.max(a0 - base, 0); a1 = Math.max(a1 - base, 0);
  const x = (a1 - a0) / H, ea = Math.exp(-a0 / H), avg = Math.abs(x) < 1e-3 ? ea * (1 - x / 2) : (ea - Math.exp(-a1 / H)) / x;
  return fog.b * W * avg;
}

// ---------------------------------------------------------------- the same in JS
// (for the tests and tools/vesper/sky-preview.mjs; metres, R the radius)
function chapman(X, h, c) {
  const s = Math.sqrt(X + h);
  if (c >= 0) return s / (s * c + 1) * Math.exp(-h);
  const x0 = Math.sqrt(1 - c * c) * (X + h);
  return 2 * Math.sqrt(x0) * Math.exp(Math.min(X - x0, 0)) - s / (1 - s * c) * Math.exp(-h);
}
function sphere(o, d, r) {
  const b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2], c = o[0] ** 2 + o[1] ** 2 + o[2] ** 2 - r * r, h = b * b - c;
  if (h < 0) return null; const q = Math.sqrt(h); return [-b - q, -b + q];
}
const inside = (p, d, r) => { const q = sphere(p, d, r); return !q || q[1] < 0 ? 0 : q[1] - Math.max(q[0], 0); };
/** The sunlight left (RGB, 0..1) at p toward the unit vector s. */
export function sunTransmittance(p, s, R) {
  const A = ATMO, r = Math.hypot(...p), alt = Math.max(r - R, 0), mu = (p[0] * s[0] + p[1] * s[1] + p[2] * s[2]) / r;
  const tanH = mu < 0 ? r * Math.sqrt(1 - mu * mu) - R : 1e9;
  if (tanH < -3000) return [0, 0, 0];
  const muC = Math.max(mu, -Math.sqrt(Math.max(1 - (R * R) / (r * r), 0)));
  const cR = chapman(R / A.HR, alt / A.HR, muC) * A.HR, cM = chapman(R / A.HM, alt / A.HM, muC) * A.HM;
  const oz = inside(p, s, R + A.OZ_B) - inside(p, s, R + A.OZ_A);
  const soft = Math.min(1, Math.max(0, (tanH + 3000) / 6000)), k = soft * soft * (3 - 2 * soft);
  return [0, 1, 2].map((i) => Math.exp(-(A.BR[i] * cR + A.BM * 1.1 * cM + A.BO[i] * oz)) * k);
}
/** The light the air scatters toward o along the unit vector d, to the top or the ground (RGB, before tone mapping). */
export function skyRadiance(o, d, s, R, N = 16) {
  const A = ATMO, top = sphere(o, d, R + A.TOP); if (!top || top[1] <= 0) return [0, 0, 0];
  const g = sphere(o, d, R), t0 = Math.max(top[0], 0), t1 = g && g[0] > 0 ? g[0] : top[1], span = t1 - t0;
  const c = d[0] * s[0] + d[1] * s[1] + d[2] * s[2], g2 = A.G * A.G;
  const PR = 0.0596831 * (1 + c * c), PM = 0.0795775 * (1 - g2) / Math.pow(1 + g2 - 2 * A.G * c, 1.5);
  const tau = [0, 0, 0], L = [0, 0, 0];
  for (let i = 0; i < N; i++) {
    const x = (i + 0.5) / N, t = t0 + span * x * x, ds = span * 2 * x / N;
    const p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], r = Math.hypot(...p), alt = Math.max(r - R, 0);
    const rr = Math.exp(-alt / A.HR), rm = Math.exp(-alt / A.HM), oz = alt > A.OZ_A && alt < A.OZ_B ? 1 : 0;
    const Ts = sunTransmittance(p, s, R), mup = (p[0] * s[0] + p[1] * s[1] + p[2] * s[2]) / r;
    for (let k = 0; k < 3; k++) {
      const ext = A.BR[k] * rr + A.BM * 1.1 * rm + A.BO[k] * oz, Tv = Math.exp(-(tau[k] + ext * ds * 0.5));
      const sR = A.BR[k] * rr, sM = A.BM * rm;
      L[k] += Tv * (Ts[k] * (sR * PR + sM * PM) + A.MS * Math.sqrt(Ts[k]) * Math.max(mup + 0.1, 0) * (sR + sM) * 0.0795775) * ds;
      tau[k] += ext * ds;
    }
  }
  return L.map((v) => v * A.EXPOSURE);
}
