// The ground underfoot, for the tiles of the near ground (planet-view.js):
// what no vertex can hold and the game's terrain colours do not say, made up
// in the shader from the place's own colour and slope, each kind fading out
// before a pixel grows too big for it (so it never shimmers far off).
//
//   gravel (砂砾) — a reg of pebbles (~0.4 m cells) with cobbles (~1.3 m) here
//     and there, each stone its own tone and a dome the sun picks out, thicker
//     along the river banks;
//   rubble (碎石) — on and below steep slopes, angular blocks (~2.2 m) that
//     fill their cells, each face tilted its own way, dark cracks between;
//   salt (盐晶) — on the bright, warm salt flats (白脊盐原, the east slopes):
//     a crust of polygons (~3.5 m) with raised white ridges, and crystals
//     that catch the sun one by one as the eye moves (ice glitters too, less);
//   sand and the wind (风沙) — in the hollows, ripples across the wind
//     (~0.6 m, and ~4 m megaripples), the gentle side upwind and the steep
//     side down; and where the zonal wind is strong, streamers of blowing
//     sand (or salt dust) racing over the ground along it.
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

  // albedo and n changed in place; returns the glitter (a share of the sun)
  float groundDetail(vec2 P, vec3 d, float lat, float fpD, float hollow, float bank, float steep,
                     inout vec3 albedo, inout vec3 n, vec3 v, vec3 sun, float time) {
    float lum = dot(albedo, vec3(0.3, 0.5, 0.2)), warm = albedo.r - albedo.b;
    float ice = smoothstep(0.30, 0.45, lum) * smoothstep(0.0, 0.03, -warm);
    float salt = smoothstep(0.20, 0.34, lum) * smoothstep(0.02, 0.07, warm);
    float dry = (1.0 - ice) * (1.0 - salt);
    float rubble = dry * smoothstep(0.10, 0.28, steep);
    float sand = dry * (1.0 - rubble) * smoothstep(-0.1, 0.05, hollow) * (1.0 - bank);
    float gravel = dry * (1.0 - rubble) * (1.0 - sand);
    float wind = zonal(lat);
    vec2 w = normalize(vec2(1.0, 0.0) * sign(wind + 1e-4));   // the wind blows east or west (detE is east)
    vec2 grad = vec2(0.0); float tone = 1.0, spark = 0.0; vec2 id;

    // --- gravel: cobbles over a reg of pebbles, over grit
    if (gravel > 0.01) {
      float fc = gFade(fpD, 1.3), fp = gFade(fpD, 0.4), fg = gFade(fpD, 0.06);
      float tg = 1.0;
      if (fg > 0.0) tg = mix(1.0, 0.8 + 0.4 * gNoise(P / 0.03), fg);
      if (fp > 0.0) {
        vec4 c = gVoronoi(P / 0.4, id);
        float r = 0.28 + 0.14 * gHash21(id + 3.7), aa = fpD / 0.4 + 0.03;
        float st = (1.0 - smoothstep(r - aa, r + aa, c.x)) * step(0.45 - 0.35 * bank, gHash21(id + 9.1)) * (1.0 - 0.7 * sand);
        float H = sqrt(max(r * r - c.x * c.x, 0.0));
        grad += c.zw / max(H, 0.2) * 0.15 * st * fp;
        // the stones a little paler or darker than the grit between, some redder, some greyer
        tg = mix(tg * 0.94, 0.78 + 0.42 * gHash21(id + 1.3), st * fp);
      }
      if (fc > 0.0) {
        vec4 c = gVoronoi(P / 1.3 + 17.0, id);
        float r = 0.30 + 0.12 * gHash21(id + 5.1), aa = fpD / 1.3 + 0.02;
        float st = (1.0 - smoothstep(r - aa, r + aa, c.x)) * step(0.72 - 0.45 * bank, gHash21(id + 2.2));
        float H = sqrt(max(r * r - c.x * c.x, 0.0));
        grad += c.zw / max(H, 0.2) * 0.3 * st * fc;
        tg = mix(tg, 0.72 + 0.45 * gHash21(id + 4.4), st * fc);
      }
      tone = mix(tone, tg, gravel);
    }
    // --- rubble: angular blocks filling their cells, cracks between
    if (rubble > 0.01) {
      float fr = gFade(fpD, 2.2);
      if (fr > 0.0) {
        vec4 c = gVoronoi(P / 2.2 + 41.0, id);
        float edge = c.y - c.x, aa = fpD / 2.2 + 0.02;
        float crack = 1.0 - smoothstep(0.02, 0.06 + aa, edge);
        vec2 tilt = (gHash22(id + 8.8) - 0.5) * 1.1;
        grad += tilt * (1.0 - crack) * fr * rubble;
        tone = mix(tone, mix(0.62 + 0.5 * gHash21(id + 6.6), 0.35, crack), fr * rubble);
      }
    }
    // --- salt: crust polygons with raised ridges; glittering crystals
    if (salt > 0.01) {
      float fs = gFade(fpD, 3.5);
      if (fs > 0.0) {
        vec4 c = gVoronoi(P / 3.5 + 73.0, id);
        float edge = c.y - c.x, aa = fpD / 3.5 + 0.01;
        float ridge = 1.0 - smoothstep(0.0, 0.10 + aa, edge);
        float rise = (1.0 - smoothstep(0.04, 0.22, edge)) * smoothstep(0.0, 0.04, edge);
        grad -= normalize(c.zw + 1e-5) * rise * 0.6 * fs * salt;
        float crust = mix(1.0, 0.86 + 0.22 * gNoise(P / 0.35 + 5.0), gFade(fpD, 0.35));
        tone = mix(tone, mix(0.9 * crust, 1.22, ridge), fs * salt);
      }
    }
    // --- crystals that catch the sun: each cell of a pixel or so a facet
    // tilted its own way; one in a few faces the eye and lights up
    float glitter = salt + 0.5 * ice;
    if (glitter > 0.01 && fpD < 0.6) {
      float sc = 0.03 * exp2(ceil(log2(max(fpD * 1.5, 0.03) / 0.03)));
      vec2 cell = floor(P / sc);
      vec2 tt = (gHash22(cell + 0.37) - 0.5) * 0.5;
      vec3 t1 = normalize(cross(vec3(0.0, 1.0, 0.0), d) + vec3(1e-6)), t2 = cross(d, t1);
      vec3 nf = normalize(n + t1 * tt.x + t2 * tt.y);
      float a = max(dot(reflect(-sun, nf), v), 0.0);
      spark = pow(a, 600.0) * step(0.6, gHash21(cell + 2.9)) * glitter * (1.0 - smoothstep(0.15, 0.6, fpD)) * 60.0;
    }
    // --- sand: ripples across the wind, gentle upwind and steep down; the
    // crests wander a little
    if (sand > 0.01) {
      vec2 cr = vec2(-w.y, w.x);
      for (int k = 0; k < 2; k++) {
        float L = k == 0 ? 0.6 : 4.0, A = k == 0 ? 0.03 : 0.15, f = gFade(fpD, k == 0 ? L * 0.6 : L);
        if (f <= 0.0) continue;
        float ph = dot(P, w) / L + (k == 0 ? 0.7 : 1.1) * gNoise(vec2(dot(P, cr), dot(P, w)) / (L * vec2(3.0, 6.0)) + float(k) * 9.0);
        float x = fract(ph), s = x < 0.7 ? 1.0 / 0.7 : -1.0 / 0.3;
        // soften the kink at the crest and the trough over a pixel
        float soft = clamp(min(min(x, 1.0 - x), abs(x - 0.7)) * L / max(fpD, 1e-3), 0.0, 1.0);
        grad += w * (A / L) * s * mix(0.4, 1.0, soft) * f * sand;
        tone = mix(tone, tone * (0.97 + 0.06 * (x < 0.7 ? x / 0.7 : 1.0)), f * sand * 0.5);
      }
    }
    // --- the wind lifting it: streamers along the wind, a few metres long,
    // racing at some 5 m/s; only where the zonal wind is strong and the ground loose
    float loose = sand + 0.7 * salt + 0.6 * gravel;
    float gust = smoothstep(0.45, 0.9, abs(wind)) * loose;
    if (gust > 0.01) {
      float f = gFade(fpD, 3.0);
      if (f > 0.0) {
        vec2 cr = vec2(-w.y, w.x), q = vec2(dot(P, w) - time * 5.0, dot(P, cr));
        float s1 = gNoise(q / vec2(14.0, 1.5)), s2 = mix(0.5, gNoise(q / vec2(5.0, 0.5) + 3.3), gFade(fpD, 1.0));
        float puff = 0.5 + 0.5 * sin(time * 0.7 + dot(P, w) * 0.02);
        float stream = smoothstep(0.55, 0.85, s1 * 0.7 + s2 * 0.45) * f * gust * puff;
        albedo = mix(albedo, vec3(dot(albedo, vec3(0.3, 0.5, 0.2))) * vec3(1.3, 1.12, 0.95) + 0.06, stream * 0.75);
      }
    }
    albedo *= tone;
    // the slope, as east and north of the origin, onto this tangent plane
    vec3 g3 = grad.x * detE + grad.y * detN; g3 -= d * dot(g3, d);
    n = normalize(n - g3);
    return spark;
  }
`;
