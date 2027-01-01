// The ground underfoot, for the tiles of the near ground (planet-view.js):
// what no vertex can hold and the game's terrain colours do not say, made up
// in the shader from the place's own colour and slope, each kind fading out
// before a pixel grows too big for it (so it never shimmers far off).
//
//   gravel (砂砾) — stones at four scales (grit ~0.16 m, pebbles ~0.45 m,
//     cobbles ~1.3 m, boulders ~3.2 m apart), each its own size (more small
//     than large), its own outline (stretched, lobed, turned its own way) and
//     its own dome (flat slabs to round cobbles) and tone, lying in clusters
//     and bare patches, each with its shadow and a dark seam where it meets
//     the ground; thicker along the river banks, and boulders and cobbles
//     strewn along the sea's shore;
//   rubble (碎石) — on and below steep slopes, blocks (~2.2 m apart) and
//     stones (~0.7 m) of every size lying close, darker and greyer;
//   the salt flats and ice are left bare and smooth (no crust polygons and
//     no glittering crystals: they drew a mesh of cells over the mountains);
//   sand and the wind (风沙) — in the hollows, ripples across the wind
//     (~0.6 m, and ~4.5 m megaripples, winding, forking and dying out), the
//     gentle side upwind and the steep side down; and where the zonal wind is strong, the gusts: ragged sheets
//     of drifting sand (or salt dust) swept along with them, coming and going.
// Coordinates: metres in the tangent plane of an origin near the camera
// (detE east, detN north there), which moves only when the camera is too
// high for any of this to show.
export const GROUND_GLSL = /* glsl */`
  vec2 gHash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy);
  }
  float gHash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float gNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(gHash21(i), gHash21(i + vec2(1, 0)), f.x), mix(gHash21(i + vec2(0, 1)), gHash21(i + vec2(1, 1)), f.x), f.y);
  }
  // cells: x the distance to the nearest point, y to the next, zw the way
  // from here to the nearest point; id that cell
  vec4 gVoronoi(vec2 p, out vec2 id) {
    vec2 i = floor(p), f = fract(p), o1 = vec2(0.0); float d1 = 8.0, d2 = 8.0; id = i;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y)), r = g + 0.1 + 0.8 * gHash22(i + g) - f;
      float dd = dot(r, r);
      if (dd < d1) { d2 = d1; d1 = dd; o1 = r; id = i + g; } else if (dd < d2) d2 = dd;
    }
    return vec4(sqrt(d1), sqrt(d2), o1);
  }
  // how much of a feature S metres across a pixel fpD across can still hold
  float gFade(float fpD, float S) { return 1.0 - smoothstep(0.08, 0.3, fpD / S); }
  // one scale of stones, S metres apart, in dens of the cells (0-1): each its
  // own size (more small than large), outline (an ellipse up to 1.9:1 with
  // lobes, turned its own way) and dome (flat slab to round cobble), the
  // highest of those about winning. sunL: xy the way to the sun along the
  // ground (unit), z the tangent of its height (<= 0: no shadows). Adds the
  // slope (m/m) to grad; returns what it does to the ground's colour (the
  // stones' own tones; their shadows and the seams about them)
  vec3 gStones(vec2 P, float S, float seed, float dens, float fpD, vec3 sunL, inout vec2 grad) {
    vec2 p = P / S + seed, i0 = floor(p), f = p - i0;
    float best = 0.0, cover = 0.0, shadow = 0.0, seam = 0.0, aa = fpD / S + 0.015;
    vec2 g = vec2(0.0); vec3 tint = vec3(1.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y)), cell = i0 + o;
      vec4 hh = vec4(gHash22(cell), gHash22(cell + 7.3));
      if (hh.x > dens) continue;
      vec2 q = f - o - 0.2 - 0.6 * gHash22(cell + 1.9);
      float r = mix(0.12, 0.43, hh.y * hh.y), an = hh.z * 6.2832, asp = 1.0 + 0.9 * hh.w, ca = cos(an), sa = sin(an);
      float hgt = r * mix(0.25, 0.85, fract(hh.w * 7.31)), ra = sqrt(asp);
      vec2 e = vec2(ca * q.x + sa * q.y, -sa * q.x + ca * q.y) * vec2(1.0 / ra, ra);
      float th = atan(e.y, e.x), R = r * (1.0 + 0.15 * sin(3.0 * th + hh.y * 40.0) + 0.08 * sin(5.0 * th + hh.z * 50.0));
      float u = length(e) / R, inS = 1.0 - smoothstep(1.0 - aa / R, 1.0 + aa / R, u);
      seam = max(seam, (1.0 - smoothstep(1.0, 1.3, u)) * (1.0 - inS));
      if (sunL.z > 0.0) {
        vec2 qs = q + sunL.xy * hgt * 0.75 / max(sunL.z, 0.1);
        vec2 es = vec2(ca * qs.x + sa * qs.y, -sa * qs.x + ca * qs.y) * vec2(1.0 / ra, ra);
        shadow = max(shadow, 1.0 - smoothstep(0.8 * R, 1.02 * R + aa, length(es)));
      }
      if (inS > 0.0) {
        float uu = min(u, 0.95), H = hgt * sqrt(1.0 - uu * uu) * inS;
        if (H > best) {
          best = H; cover = inS;
          float sl = min(hgt * uu / (R * sqrt(1.0 - uu * uu)), 2.5);
          g = -normalize(q + 1e-5) * sl * inS;
          // stones of the ground's own rock, darker and paler; one in four a grey or dark basalt
          float t = 0.8 + 0.6 * fract(hh.y * 13.7 + hh.z * 3.1);
          tint = t * mix(vec3(1.0), vec3(0.72, 0.76, 0.86), step(0.75, fract(hh.z * 5.3 + hh.w)));
        }
      }
    }
    grad += g;
    // (the stones' tops a little paler, as dust-polished rock is; the shadows
    // soft, for the sky lights them too)
    vec3 k = mix(vec3(1.0 - 0.32 * shadow - 0.15 * seam), tint * (1.0 + 0.8 * best), cover);
    return k;
  }

  // albedo and n changed in place; returns the glitter (a share of the sun: none now)
  float groundDetail(vec2 P, vec3 d, float lat, float fpD, float hollow, float bank, float steep, float coast,
                     inout vec3 albedo, inout vec3 n, vec3 v, vec3 sun, float time) {
    float lum = dot(albedo, vec3(0.3, 0.5, 0.2)), warm = albedo.r - albedo.b;
    float ice = smoothstep(0.30, 0.45, lum) * smoothstep(0.0, 0.03, -warm);
    float salt = smoothstep(0.20, 0.34, lum) * smoothstep(0.02, 0.07, warm);   // salt flats: bare, smooth crust
    float dry = (1.0 - ice) * (1.0 - salt);
    float rubble = dry * smoothstep(0.10, 0.28, steep);
    float sand = dry * (1.0 - rubble) * smoothstep(-0.1, 0.05, hollow) * (1.0 - bank);
    float gravel = dry * (1.0 - rubble) * (1.0 - sand);
    float wind = zonal(lat);
    vec2 w = normalize(vec2(1.0, 0.0) * sign(wind + 1e-4));   // the wind blows east or west (detE is east)
    vec2 grad = vec2(0.0); float tone = 1.0, spark = 0.0; vec2 id; vec3 tint = vec3(1.0);
    // the sun along the ground and the tangent of its height, for the stones' shadows
    float sh = dot(sun, d); vec2 s2 = vec2(dot(sun, detE), dot(sun, detN));
    vec3 sunL = vec3(s2 / max(length(s2), 1e-4), sh / max(length(s2), 1e-3));
    // clusters and bare patches of stones, some tens of metres across
    float clump = clamp(gNoise(P / 9.0 + 3.1) * 0.75 + gNoise(P / 31.0 + 8.2) * 0.6 - 0.2, 0.0, 1.0);

    // --- gravel: grit, pebbles, cobbles and boulders, each scale in its own clusters
    if (gravel > 0.01) {
      float fg = gFade(fpD, 0.06);
      float tg = fg > 0.0 ? mix(1.0, 0.8 + 0.4 * gNoise(P / 0.03), fg) : 1.0;
      vec3 k = vec3(tg), gsum = vec3(0.0);
      vec2 gg = vec2(0.0);
      float lay = 1.0 - 0.7 * sand;
      if (gFade(fpD, 0.16) > 0.0) { vec2 g0 = vec2(0.0); float fs = gFade(fpD, 0.16);
        k *= mix(vec3(1.0), gStones(P, 0.16, 0.0, (0.25 + 0.5 * clump) * lay, fpD, sunL, g0), fs); gg += g0 * fs; }
      if (gFade(fpD, 0.45) > 0.0) { vec2 g0 = vec2(0.0); float fs = gFade(fpD, 0.45);
        k *= mix(vec3(1.0), gStones(P, 0.45, 17.0, (0.15 + 0.45 * clump + 0.3 * bank) * lay, fpD, sunL, g0), fs); gg += g0 * fs; }
      if (gFade(fpD, 1.3) > 0.0) { vec2 g0 = vec2(0.0); float fs = gFade(fpD, 1.3);
        k *= mix(vec3(1.0), gStones(P, 1.3, 41.0, (0.05 + 0.3 * clump * clump + 0.35 * bank) * lay, fpD, sunL, g0), fs); gg += g0 * fs; }
      if (gFade(fpD, 3.2) > 0.0) { vec2 g0 = vec2(0.0); float fs = gFade(fpD, 3.2);
        k *= mix(vec3(1.0), gStones(P, 3.2, 73.0, 0.1 * clump * clump * clump * lay, fpD, sunL, g0), fs); gg += g0 * fs; }
      grad += gg * 0.9 * gravel;
      tint *= mix(vec3(1.0), k, gravel);
    }
    // --- the shore: cobbles and boulders strewn along it, thickest in clusters
    if (coast > 0.01 && (1.0 - ice) > 0.5) {
      vec2 gg = vec2(0.0); vec3 k = vec3(1.0);
      if (gFade(fpD, 0.9) > 0.0) { vec2 g0 = vec2(0.0); float fs = gFade(fpD, 0.9);
        k *= mix(vec3(1.0), gStones(P, 0.9, 91.0, coast * (0.1 + 0.45 * clump), fpD, sunL, g0), fs); gg += g0 * fs; }
      if (gFade(fpD, 2.6) > 0.0) { vec2 g0 = vec2(0.0); float fs = gFade(fpD, 2.6);
        k *= mix(vec3(1.0), gStones(P, 2.6, 113.0, coast * (0.06 + 0.4 * clump * clump), fpD, sunL, g0), fs); gg += g0 * fs; }
      grad += gg * 0.9; tint *= k;
    }
    // --- rubble: on and below steep slopes, blocks and stones of every size
    // lying close together (no tiling of polygons), darker and greyer
    if (rubble > 0.01) {
      vec2 gg = vec2(0.0); vec3 k = vec3(1.0);
      if (gFade(fpD, 2.2) > 0.0) { vec2 g0 = vec2(0.0); float fs = gFade(fpD, 2.2);
        k *= mix(vec3(1.0), gStones(P, 2.2, 131.0, 0.3 + 0.45 * clump, fpD, sunL, g0), fs); gg += g0 * fs; }
      if (gFade(fpD, 0.7) > 0.0) { vec2 g0 = vec2(0.0); float fs = gFade(fpD, 0.7);
        k *= mix(vec3(1.0), gStones(P, 0.7, 151.0, 0.35 + 0.4 * clump, fpD, sunL, g0), fs); gg += g0 * fs; }
      grad += gg * 0.8 * rubble; tint *= mix(vec3(1.0), k * 0.9, rubble);
    }
    // --- sand: ripples across the wind, gentle upwind and steep down. Not
    // rows: the crests wind and fork (the phase pushed about at two scales),
    // die out here and there and leave patches with none; the ~4.5 m
    // megaripples low and broad
    if (sand > 0.01) {
      vec2 cr = vec2(-w.y, w.x);
      for (int k = 0; k < 2; k++) {
        float L = k == 0 ? 0.6 : 4.5, A = k == 0 ? 0.028 : 0.06, f = gFade(fpD, k == 0 ? L * 0.6 : L);
        if (f <= 0.0) continue;
        vec2 a = vec2(dot(P, cr), dot(P, w)) / L + float(k) * 9.0;
        float ph = dot(P, w) / L + 1.5 * gNoise(a / vec2(4.0, 7.0)) + 0.55 * gNoise(a / vec2(1.2, 1.8) + 5.0);
        float env = smoothstep(0.2, 0.55, gNoise(a / vec2(2.5, 1.5) + 13.0)) * smoothstep(0.1, 0.45, gNoise(a / 14.0 + 21.0));
        float x = fract(ph), s = x < 0.7 ? 1.0 / 0.7 : -1.0 / 0.3;
        // soften the kink at the crest and the trough over a pixel
        float soft = clamp(min(min(x, 1.0 - x), abs(x - 0.7)) * L / max(fpD, 1e-3), 0.0, 1.0);
        grad += w * (A / L) * s * mix(0.4, 1.0, soft) * f * sand * env;
        tone = mix(tone, tone * (0.975 + 0.05 * (x < 0.7 ? x / 0.7 : 1.0)), f * sand * env * 0.5);
      }
    }
    // --- the wind lifting it: where the zonal wind is strong and the ground
    // loose, gusts sweeping through (some 60 m across, at ~6 m/s) carry ragged
    // sheets of drifting sand along the ground, pushed about as they go
    float loose = sand + 0.7 * salt + 0.6 * gravel;
    float gust = smoothstep(0.45, 0.9, abs(wind)) * loose;
    if (gust > 0.01) {
      float f = gFade(fpD, 2.0);
      if (f > 0.0) {
        vec2 cr = vec2(-w.y, w.x), q = vec2(dot(P, w), dot(P, cr));
        float env = smoothstep(0.45, 0.8, gNoise(vec2(q.x - time * 6.0, q.y) / 60.0 + 4.4));
        if (env > 0.0) {
          vec2 m = vec2(q.x - time * 4.5, q.y);
          m += 2.5 * vec2(gNoise(m / 8.0 + vec2(0.0, time * 0.1)), gNoise(m / 8.0 + 5.2)) - 1.25;
          float sheet = gNoise(m / vec2(6.0, 3.5)) * 0.65 + gNoise(m / vec2(1.8, 1.1) + 2.0) * 0.35 * gFade(fpD, 0.8);
          float drift = smoothstep(0.55, 0.85, sheet) * env * f * gust;
          albedo = mix(albedo, vec3(dot(albedo, vec3(0.3, 0.5, 0.2))) * vec3(1.25, 1.1, 0.95) + 0.04, drift * 0.45);
        }
      }
    }
    albedo *= tint;
    albedo *= tone;
    // the slope, as east and north of the origin, onto this tangent plane
    vec3 g3 = grad.x * detE + grad.y * detN; g3 -= d * dot(g3, d);
    n = normalize(n - g3);
    return spark;
  }
`;
