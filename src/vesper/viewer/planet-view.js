// 潮痕 from orbit, drawn with WebGL2 from the maps tools/vesper/bake-viewer.js
// takes out of the game's own Planet: albedo, height, the five habitats.
// The globe is a unit sphere in the chart's frame (lon 0 = +z, east = +x,
// north = +y). It is tilted by the axial tilt and spun about its own y axis.
import * as THREE from 'three';
import { CLOUD_GLSL, climate } from './clouds.js';
import { faceDir } from './terrain-field.js';
import { WATER_GLSL, WAVE_VS_GLSL, Sea, riverTexture, currentTexture } from './water.js';
import { ZONAL_GLSL } from './clouds.js';
import { zonal } from './clouds.js';
import { ATMO_GLSL } from './atmosphere.js';
import { GROUND_GLSL } from './ground-detail.js';

const MAPS = 'design/vesper/viewer/', SOURCE = 'design/vesper/source/';
export const TINTS = { copperCoil: '#e6782a', windHarp: '#3cdcaa', tidalVane: '#ffd63c', frostWeave: '#c03cd0', saltWindow: '#ffffff', shellback: '#ff5a7a' };

const COMMON = /* glsl */`
  #define PI 3.141592653589793
  // equirectangular lookups without a seam: of the two ways of unrolling the
  // longitude, take the one whose derivatives do not jump (Tarini 2012)
  struct Look { vec2 uv; vec2 dx; vec2 dy; };
  Look lookOf(vec3 d) {
    float u = atan(d.x, d.z) / (2.0 * PI) + 0.5, v = asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5, u2 = fract(u + 0.5) - 0.5;
    vec2 a = vec2(u, v), b = vec2(u2, v);
    vec2 ax = dFdx(a), ay = dFdy(a), bx = dFdx(b), by = dFdy(b);
    if (abs(ax.x) + abs(ay.x) > abs(bx.x) + abs(by.x) + 1e-6) return Look(b, bx, by);
    return Look(a, ax, ay);
  }
  vec4 look(sampler2D t, Look l) { return textureGrad(t, l.uv, l.dx, l.dy); }
  vec4 lookAt(sampler2D t, Look l, vec2 off) { return textureGrad(t, l.uv + off, l.dx, l.dy); }
  Look shifted(Look l, vec2 off) { return Look(l.uv + off, l.dx, l.dy); }
  // a pixel's footprint on the ground, in radians
  float footprint(Look l, float lat) { vec2 s = vec2(2.0 * PI * max(cos(lat), 0.05), PI); return max(length(l.dx * s), length(l.dy * s)); }
`;

const PLANET_VS = /* glsl */`
  #define PI 3.141592653589793
  uniform sampler2D heightMap; uniform float exag, radiusM;
  varying vec3 vDir, vPos;
  void main() {
    vec3 d = normalize(position);
    vec2 uv = vec2(atan(d.x, d.z) / (2.0 * PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5);
    float h = textureLod(heightMap, uv, 0.0).r;
    vec3 p = d * (1.0 + max(h, 0.0) * exag / radiusM);
    vDir = d; vPos = p;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

// A tile of the ground near the camera (terrain-tiles.js): its own heights,
// colours and slopes, computed by the game's own field. Positions come
// relative to the tile's centre so that single precision holds a metre.
const TILE_VS = /* glsl */`
  attribute vec3 tdir, tgrad, tgradc, tflow; attribute float th, thp, thc, tskirt, tfresh; attribute vec4 trgb, triv, tbed;
  uniform float exag, radiusM;
  // the tiles' rule for detail (terrain-tiles.js): focal length (px), pixels a
  // vertex spacing may cover, and the distances (radii) past which it grows
  uniform vec4 lodK, lodF; uniform vec2 lodG; uniform vec3 camPos;
  // the fine detail's own coordinates: metres from an origin near the camera
  // (single precision about the planet's centre holds only some 10 cm)
  uniform mat3 viewToPlanet; uniform vec3 camOffM;
  varying vec3 vDir, vPos, vAlbedo, vNormal, vFlow, vDetail, vSeabed, vBed; varying float vH, vDc, vUp, vSk, vFresh; varying vec4 vRiv;
  ${ZONAL_GLSL}
  ${WAVE_VS_GLSL}
  vec3 linear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
  void main() {
    // the morph: as a tile nears the distance where its parent takes over
    // (the tiles' own rule, for this vertex), its ground goes over to the
    // parent's surface, so that where a finer tile meets a coarser one the
    // two edges meet too (no wall of skirt along a ridge, where the finer
    // tile's extra relief stood above the coarser one)
    // (under the sea the depth morphs too, so the seabed seen through the
    // shallows does not step along a tile's edge)
    float hM = th;
    if (lodK.x > 0.0) {
      float dist = max(length(camPos - tdir * (1.0 + max(th, 0.0) / radiusM)), 2e-6);
      float lpx = lodK.y * max(1.0, sqrt(dist / lodK.z));
      if (dist > lodK.w) lpx *= pow(dist / lodK.w, 1.5);
      // finer close by, coarser deep in the haze (terrain-tiles.js, atmosphere.js hazeTau)
      float dm = dist * radiusM;
      lpx *= 0.8 + 0.2 * smoothstep(400.0, 1500.0, dm);
      if (lodF.x > 0.0) {
        float a1 = max(th, 0.0) * exag, base = min(lodG.y, a1), a0 = max(lodF.w - base, 0.0), H = max(lodG.x, 1.0);
        a1 -= base;
        float x = (a1 - a0) / H, ea = exp(-a0 / H);
        float avg = abs(x) < 1e-3 ? ea * (1.0 - 0.5 * x) : (ea - exp(-a1 / H)) / x;
        float s = lodF.y, rr = max(lodF.z, 1e-3), W = dm <= s ? 0.0 : (dm < s + rr ? (dm - s) * (dm - s) / (2.0 * rr) : dm - s - 0.5 * rr);
        lpx *= exp(0.5 * min(8.0, lodF.x * W * avg));
      }
      float r = (triv.w / radiusM) / dist * lodK.x / lpx;
      hM = mix(th, thp, 1.0 - smoothstep(0.5, 0.62, r));
      hM = th < 0.0 ? min(hM, -1e-3) : max(hM, 0.0);
    }
    // exaggerate the relief as coarse as the globe's maps, and only that
    float up = th < 0.0 ? 0.0 : hM + max(thc, 0.0) * (exag - 1.0);
    float lift = (up - tskirt * exag) / radiusM;
    // the sea: its waves, near enough to have vertices for them
    // (the skirts too: hung from the moved edge, else a gap opens between them
    // and the globe's dark sea shows through in a line along the tile's edge)
    if (th < 0.0) {
      float dist = length((modelViewMatrix * vec4(position, 1.0)).xyz) * radiusM;
      float amp = seaWindAmp(asin(clamp(tdir.y, -1.0, 1.0)));
      if (dist < 3000.0) lift += seaHeightVS(tdir, -th, -thc, -tgradc, amp, dist * 0.004, clamp(triv.x, 0.0, 1.0)) / radiusM;
    }
    // the depth and its gradient (m/m) of the coarse relief, for the shore's
    // waves: on so gentle a shelf the fine relief's bumps would tangle them
    vSeabed = th < 0.0 ? -tgradc : vec3(0.0); vDc = -thc;
    // the height of this very point (down a skirt too), and 1 at a skirt's foot
    vUp = up - tskirt * exag; vSk = tskirt > 0.0 ? 1.0 : 0.0;
    vDir = tdir; vPos = tdir * (1.0 + lift); vH = hM; vAlbedo = linear(trgb.rgb); vBed = linear(tbed.rgb); vRiv = triv; vFlow = tflow; vFresh = tfresh;
    vNormal = th < 0.0 ? tdir : normalize(tdir - tgrad - (thc > 0.0 ? tgradc * (exag - 1.0) : vec3(0.0)));
    vec4 mv = modelViewMatrix * vec4(position + tdir * lift, 1.0);
    vDetail = viewToPlanet * mv.xyz * radiusM + camOffM;
    gl_Position = projectionMatrix * mv;
  }
`;

// The rivers' water close by, as a field of currents: the tiles give the mean
// current at each vertex (terrain-field.js: fastest in mid-channel, thrown to
// the outer bank in a bend, an eddy running back behind its point); on top of
// it the eddies and boils of a turbulent river, a stir without divergence
// (the curl of a noise) about half the river's width across and carried down
// it. Ripples and streaks are carried along the sum, each streak laid out
// along the current where it is.
const RIVER_FLOW_GLSL = /* glsl */`
  vec2 riverStir(vec2 P, vec2 f, float Le, float t) {
    float cyc = 24.0, p0 = fract(t / cyc), p1 = fract(t / cyc + 0.5), w0 = 1.0 - abs(2.0 * p0 - 1.0);
    vec2 q0 = (P - f * cyc * (p0 - 0.5)) / Le, q1 = (P - f * cyc * (p1 - 0.5)) / Le + 19.3;
    const float e = 0.2;
    float a = gNoise(q0), ax = gNoise(q0 + vec2(e, 0.0)), ay = gNoise(q0 + vec2(0.0, e));
    float b = gNoise(q1), bx = gNoise(q1 + vec2(e, 0.0)), by = gNoise(q1 + vec2(0.0, e));
    vec2 c0 = vec2(ay - a, a - ax) / e, c1 = vec2(by - b, b - bx) / e;
    return mix(c1, c0, w0) / sqrt(w0 * w0 + (1.0 - w0) * (1.0 - w0));
  }
  // streaks of foam and bubbles drawn out down the current F, carried at its
  // pace: in overlapping cells of their own, each laid out along the current
  // about its own middle, so that where the current turns they turn with it
  // instead of smearing (directional flow, blended four cells to a point)
  float riverStreaks(vec2 P, vec2 F, float t, float fq) {
    float sp = length(F); vec2 fd = F / max(sp, 1e-4), cr = vec2(-fd.y, fd.x);
    float cyc = 8.0, p0 = fract(t / cyc), p1 = fract(t / cyc + 0.5), w0 = 1.0 - abs(2.0 * p0 - 1.0);
    const float C = 20.0; vec2 g = P / C - 0.5, b = floor(g), fr = g - b;
    float sum = 0.0, ww = 0.0;
    for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
      vec2 cell = b + vec2(float(i), float(j)), Q = P - (cell + 0.5) * C, o = gHash22(cell) * 50.0;
      float w = (i == 0 ? 1.0 - fr.x : fr.x) * (j == 0 ? 1.0 - fr.y : fr.y);
      float al = dot(Q, fd), ac = dot(Q, cr);
      float a0 = al - sp * cyc * (p0 - 0.5), a1 = al - sp * cyc * (p1 - 0.5) + 37.0;
      float s0 = gNoise(vec2(a0 / 14.0, ac / 1.6) + o) * 0.65 + (gNoise(vec2(a0 / 4.0, ac / 0.5) + o + 7.0) - 0.5) * 0.35 * fq;
      float s1 = gNoise(vec2(a1 / 14.0, ac / 1.6) + o) * 0.65 + (gNoise(vec2(a1 / 4.0, ac / 0.5) + o + 7.0) - 0.5) * 0.35 * fq;
      sum += w * (mix(s1, s0, w0) - 0.325); ww += w * w;
    }
    return sum / sqrt(max(ww, 1e-4)) + 0.5;
  }
  // value noise and its gradient
  vec3 gNoiseD(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
    float a = gHash21(i), b = gHash21(i + vec2(1.0, 0.0)), c = gHash21(i + vec2(0.0, 1.0)), e = gHash21(i + vec2(1.0, 1.0));
    float k1 = b - a, k2 = c - a, k3 = a - b - c + e;
    return vec3(a + k1 * u.x + k2 * u.y + k3 * u.x * u.y, du * vec2(k1 + k3 * u.y, k2 + k3 * u.x));
  }
  // the river's surface: three wide sets of ripples (~6, 3.7, 2.3 m) and two
  // fine ones (0.8, 0.4 m), each carried at its own pace and a little across
  // the current (a flow map's two phases), their coordinates pushed about by
  // a noise so that they break up rather than run in rows. The slope (east,
  // north of the tile's frame); into s2 the mean square slope of what a pixel
  // fpM metres across cannot hold
  vec2 riverRipples(vec2 P, vec2 F, float t, float fpM, out float s2) {
    vec2 warp = vec2(gNoise(P / 5.0), gNoise(P / 5.0 + 17.0)) - 0.5;
    float sp = length(F); vec2 fd = sp > 1e-3 ? F / sp : vec2(0.8, 0.6);
    float cyc = 5.0, p0 = fract(t / cyc), p1 = fract(t / cyc + 0.5), w0 = 1.0 - abs(2.0 * p0 - 1.0);
    vec2 g = vec2(0.0); s2 = 0.0;
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      float L = i == 0 ? 6.0 : i == 1 ? 3.7 : i == 2 ? 2.3 : i == 3 ? 0.8 : 0.4;
      float A = i < 3 ? 0.07 : 0.09;
      float an = i == 0 ? 0.0 : i == 1 ? 0.45 : i == 2 ? -0.5 : i == 3 ? 0.8 : -0.3;
      float k = i == 0 ? 1.0 : i == 1 ? 0.85 : i == 2 ? 1.15 : i == 3 ? 1.3 : 0.9;
      float f = gFade(fpM, L);
      s2 += 0.5 * A * A * (1.0 - f);
      if (f <= 0.0) continue;
      vec2 v = mat2(cos(an), sin(an), -sin(an), cos(an)) * fd * (sp * k + 0.12);
      vec2 q = P / L + warp * 0.8 + fi * 7.1;
      vec3 n0 = gNoiseD(q - v * (cyc * (p0 - 0.5) / L)), n1 = gNoiseD(q - v * (cyc * (p1 - 0.5) / L) + 3.7);
      g += mix(n1.yz, n0.yz, w0) * (A * f);
    }
    return g;
  }
  // the sun's caustics on the bed under shallow water: a bright net crawling
  // over it (two cell patterns' edges, drifting apart), weaker the deeper (at
  // 4 m and more 40% of the shallows')
  float caustics(vec2 P, float t, float depth) {
    vec2 id;
    vec4 a = gVoronoi(P / 1.1 + vec2(0.11, 0.07) * t, id), b = gVoronoi(P / 0.75 + vec2(-0.06, 0.12) * t + 3.3, id);
    float na = 1.0 - smoothstep(0.0, 0.2, a.y - a.x), nb = 1.0 - smoothstep(0.0, 0.2, b.y - b.x);
    return smoothstep(0.3, 1.1, 0.65 * (na + nb)) * mix(1.0, 0.4, smoothstep(0.3, 4.0, depth)) * smoothstep(0.0, 0.12, depth);
  }
  // to see the field itself (水流矢量): an arrow to a cell some 26 pixels
  // across, as long as the current is fast and coloured by it (blue slow,
  // green, red fast: ref m/s and more)
  vec4 flowArrow(vec2 P, vec2 F, float fpM, float ref) {
    float sp = length(F); if (sp < 1e-3) return vec4(0.0);
    float C = exp2(ceil(log2(fpM * 26.0))), px = fpM / C;
    vec2 q = P / C - floor(P / C) - 0.5, fd = F / sp, cr = vec2(-fd.y, fd.x);
    float a = dot(q, fd), b = dot(q, cr), x = clamp(sp / ref, 0.0, 1.0), L = 0.1 + 0.32 * min(sp / ref, 1.2);
    float shaft = (1.0 - smoothstep(0.018, 0.018 + px, abs(b))) * step(-L, a) * step(a, L - 0.12);
    float head = step(L - 0.2, a) * step(a, L) * (1.0 - smoothstep(0.0, px, abs(b) - (L - a) * 0.5));
    vec3 c = x < 0.5 ? mix(vec3(0.1, 0.35, 1.0), vec3(0.1, 1.0, 0.55), x * 2.0) : mix(vec3(0.1, 1.0, 0.55), vec3(1.0, 0.25, 0.08), x * 2.0 - 1.0);
    return vec4(c, max(shaft, head));
  }
`;

const PLANET_FS = /* glsl */`
  ${COMMON}
  ${CLOUD_GLSL}
  ${ATMO_GLSL}
  uniform sampler2D albedoMap, heightMap, habA, habB;
  uniform vec3 sunDir, camPos;                 // in the planet's own frame
  uniform float radiusM, texW, texH, relief, cloudShadow, cloudAlt, habOn;
  ${WATER_GLSL}
  #ifdef TILE
  uniform vec3 detE, detN, detToWave;
  uniform float flowShow;
  uniform vec4 lodK;
  ${GROUND_GLSL}
  ${RIVER_FLOW_GLSL}
  // 盐闪's arcs in the air (discharge-arcs.js): each a segment (ends in the
  // fine coordinates, m; w its strength) lighting the ground about it
  uniform vec4 arcA[4], arcB[4];
  #endif
  uniform vec3 habMaskA, habMaskB;
  uniform vec3 tint0, tint1, tint2, tint3, tint4, tint5;
  uniform vec3 pick, saltCentre; uniform float pickOn, pickR;
  uniform float riverMark, inAir;
  varying vec3 vDir, vPos;
  #ifdef TILE
  varying vec3 vAlbedo, vNormal, vFlow, vDetail, vSeabed, vBed; varying float vH, vDc, vUp, vSk, vFresh; varying vec4 vRiv;
  #endif
  const vec3 SKY = vec3(0.30, 0.56, 1.0), SUN = vec3(1.0, 0.96, 0.9);
  const vec3 SILT = vec3(0.07, 0.06, 0.042);    // a river's muddy water (and its plume off the mouth)
  // an estuary's, thick with the mud the tide stirs up: ochre, as bright again
  // (upstream's SILTY_MOUTH, src/landform/channel.js, reddened to this world's iron)
  const vec3 SILT_MOUTH = vec3(0.15, 0.112, 0.066);
  // the estuary's one water (estK in main): its small chop drifting on the
  // outflow, its roughness, and the murk that hides the bed (m)
  #define estuarySlope(d, wp, cur, fpM) (ripples(d, wp, (cur) + vec3(1e-4), 5.0, 8.0, fpM) * 0.8)
  const float EST_S2 = 0.0035, EST_DEPTH = 3.0, EST_CLEAR = 0.3;
  float heightOf(vec3 d) {
    vec2 uv = vec2(atan(d.x, d.z) / (2.0 * PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5);
    return max(textureLod(heightMap, uv, 0.0).r, 0.0);
  }

  void main() {
    vec3 d = normalize(vDir);
    Look l = lookOf(d);
    float lat = asin(clamp(d.y, -1.0, 1.0)), lon = atan(d.x, d.z);
    float spark = 0.0;
  #ifdef TILE
    // the pixel's footprint from the fine coordinates: the longitude and
    // latitude's own derivatives are below single precision a few hundred
    // metres up (a pixel there moves them less than their last bit)
    float fpT = max(length(dFdx(vDetail)), length(dFdy(vDetail)));
    // down a skirt (hung from a tile's edge to hide the crack where it meets
    // a coarser one, seen edge-on) the footprint from the distance instead:
    // else the water there lost its waves and glint and drew a dark seam
    if (vSk > 0.0 && lodK.x > 0.0) fpT = length(camPos - vPos) * radiusM / lodK.x;
    vec3 albedo = vAlbedo; float h = vH;
    vec3 n = h < 0.0 ? d : normalize(vNormal);
    // close by, what the tile's vertices cannot hold: mottled ground at a few
    // scales (~60 m, ~9 m), layered rock on steep slopes, and a fine bump that
    // the sun picks out. Each scale fades out before a pixel can alias it.
    if (h >= 0.0) {
      // the footprint along the ground: drawn flat (east and north) a pattern
      // stretches up a steep face, and down a skirt entirely; there it fades
      float fpD = fpT / max(dot(normalize(vNormal), d) * (1.0 - vSk), 0.05);
      if (fpD < 40.0) {
        float near = 1.0 - smoothstep(12.0, 40.0, fpD);
        // the place in 3D (the height too: a cliff's face is not one streak)
        vec3 q = d * (radiusM + vUp);
        float m1 = fbm(q / 60.0, 3, fpD / 60.0), m2 = fbm(q / 9.0, 3, fpD / 9.0);
        float steep = smoothstep(0.18, 0.45, 1.0 - dot(n, d));
        // rock: darker, greyer, in beds a few metres thick that wander a little
        float bed = sin((h + m1 * 18.0) / 3.2) * 0.5 + 0.5;
        bed *= 1.0 - smoothstep(0.4, 1.0, fpD / 3.2);
        vec3 rock = mix(vec3(dot(albedo, vec3(0.3, 0.5, 0.2))), albedo, 0.55) * (0.72 + 0.22 * bed);
        albedo = mix(albedo, rock, steep * near);
        // mottling: brighter, yellower sand against darker, redder grit
        float m = m1 * 0.9 + m2 * 0.6;
        albedo *= max(1.0 + near * m * vec3(0.75, 0.85, 1.0), 0.4);
        // the bump: a few metres of hummock and gravel, its slope by differences a footprint apart
        vec3 t1 = normalize(cross(abs(d.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), d)), t2 = cross(d, t1);
        float e = max(fpD, 0.25), sc = 4.0;
        float b0 = fbm(q / sc, 3, fpD / sc);
        float bx = fbm((q + t1 * e) / sc, 3, fpD / sc), by = fbm((q + t2 * e) / sc, 3, fpD / sc);
        n = normalize(n - (0.9 + 0.8 * steep) * near * ((bx - b0) * t1 + (by - b0) * t2) * sc / e * 0.35);
        // closer still: gravel, rubble, salt crust and crystals, sand ripples
        // and blowing sand (ground-detail.js)
        if (fpD < 1.2) {
          vec2 P = vec2(dot(vDetail, detE), dot(vDetail, detN));
          float bank = step(0.5, vRiv.z) * (1.0 - smoothstep(3.0, 25.0, vRiv.y));
          // the sea's shore: the last few metres above it
          float coast = (1.0 - smoothstep(1.0, 4.0, h)) * (1.0 - steep);
          spark = groundDetail(P, d, lat, fpD, m1, bank, steep, coast, albedo, n, normalize(camPos - vPos), sunDir, cloudTime);
        }
      }
    }
  #else
    vec3 albedo = look(albedoMap, l).rgb;
    float h = look(heightMap, l).r;
    // the slope from the heights about, a footprint apart (never less than a
    // texel) along two directions on the sphere itself: no pinch at the poles
    float eps = max(PI / texH, footprint(l, lat) * 0.7);
    vec3 t1 = normalize(cross(abs(d.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), d)), t2 = cross(d, t1);
    float g1 = heightOf(normalize(d + t1 * eps)) - heightOf(normalize(d - t1 * eps));
    float g2 = heightOf(normalize(d + t2 * eps)) - heightOf(normalize(d - t2 * eps));
    vec3 n = h < 0.0 ? d : normalize(d - relief * (g1 * t1 + g2 * t2) / (2.0 * eps * radiusM));
  #endif

    vec3 v = normalize(camPos - vPos);
    float mu = dot(d, sunDir), day = smoothstep(-0.10, 0.25, mu);
    float nl = max(dot(n, sunDir), 0.0) * smoothstep(-0.05, 0.12, mu);
    // the sunlight through the air (atmosphere.js): yellow, then orange and
    // red as the sun goes down; and the sky's own light, violet at twilight
    vec3 sunC = SUN * sunTint(max(mu, 0.0), radiusM);
    vec3 skyC = mix(vec3(0.30, 0.26, 0.62), SKY, smoothstep(0.0, 0.3, mu));
    // the low haze (atmosphere.js hazeB) between the sun and the ground takes
    // some of the sunlight and gives it back as a paler, softer light from
    // all over the sky (only from inside the air, as the haze itself is drawn)
    if (hazeB > 0.0 && inAir > 0.0) {
      float hzS = exp(-0.5 * hazeB * hazeS.z * atmChapman(radiusM / max(hazeS.z, 1.0), 0.0, max(mu, 0.0)) * inAir);
      skyC += sunC * (1.0 - hzS) * 2.6 * smoothstep(-0.1, 0.3, mu);
      sunC *= hzS;
    }
    // the sky's light most on ground that faces up into it
    // (from low down the whole bright sky is overhead, the more so at sunset)
    float skyK = 1.0 + inAir * (0.6 + 1.2 * (1.0 - smoothstep(0.0, 0.35, mu)));
    vec3 col = albedo * (sunC * nl * 2.1 + skyC * (0.05 + 0.07 * max(dot(n, d), 0.0)) * day * skyK + vec3(0.004));
    col += sunC * spark * min(nl * 4.0, 1.0);
  #ifdef TILE
    // the beach at the water's edge: the sand darkened by the water as high
    // as the waves run up; over it the swash, a film of water that each wave
    // sends up the beach and draws back (the shore's period, higher in the
    // sets along it), its edge wandering with the sand's own small rises and
    // laced with foam, so the sea does not stop at one clean line
    if (h >= 0.0 && h < 0.7 && fpT < 6.0 && vRiv.y > 30.0) {
      vec2 Pw = vec2(dot(vDetail, detE), dot(vDetail, detN));
      float hn = h + 0.06 * (gNoise(Pw / 5.0) - 0.5) + 0.03 * (gNoise(Pw / 1.3 + 7.0) - 0.5) * gFade(fpT, 1.3);
      float upS = 0.5 + 0.5 * sin(shorePhase - 0.6 + 1.2 * gNoise(Pw / 25.0));
      float run = 0.015 + 0.12 * upS * upS;
      float wetS = 1.0 - smoothstep(0.14, 0.32, hn);
      float film = 1.0 - smoothstep(run - 0.006, run + 0.004, hn);
      // no swash about a river's mouth (terrain-field.js freshAt): the
      // estuary's water lies still against its mud
      float still = 1.0 - smoothstep(0.3, 0.8, vFresh);
      run *= still; film *= still;
      float lace = smoothstep(0.35, 0.7, gNoise(Pw / 0.8 + shorePhase) * 0.6 + gNoise(Pw / 0.25 + 3.0) * 0.4 * gFade(fpT, 0.25));
      float edgeF = (1.0 - smoothstep(0.0, 0.012 + fpT * 0.003, abs(hn - run))) * lace * 0.8 * smoothstep(0.05, 0.4, upS) * still;
      float sunUp = smoothstep(-0.04, 0.08, mu);
      col *= mix(1.0, 0.58, wetS);
      col += sunC * min(glint(d, v, sunDir, 0.03) * 0.25, 1.0) * wetS * (1.0 - film) * sunUp;   // the wet sand's sheen
      if (film > 0.0) {
        // the film reflects the sky as the water does
        float fresF = 0.02 + 0.98 * pow(1.0 - max(dot(d, v), 0.0), 5.0);
        vec3 skyF = SKY * 0.35 * day;
        if (inAir > 0.0) {
          vec3 rd = reflect(-v, d); rd = normalize(rd + d * max(0.03 - dot(rd, d), 0.0));
          vec3 Tf, skf = atmScatter(vPos * radiusM + d * 2.0, rd, 1e9, sunDir, radiusM, 4, Tf);
          skyF = mix(skyF, skf * 0.9, inAir);
        }
        vec3 filmC = col * 0.9 + skyF * fresF + sunC * min(glint(d, v, sunDir, 0.004) * 1.3, 5.0) * sunUp;
        col = mix(col, filmC, film);
      }
      vec3 foamC = vec3(0.82, 0.85, 0.86) * (sunC * max(mu, 0.0) * 2.1 * smoothstep(-0.05, 0.12, mu) + skyC * 0.1 * day + vec3(0.004));
      col = mix(col, foamC, clamp(edgeF, 0.0, 1.0) * 0.85);
    }
  #endif
  #ifdef TILE
    float fpM = max(fpT, 1e-3), px = fpM / radiusM;
  #else
    float px = footprint(l, lat), fpM = px * radiusM;
  #endif
    // the great rivers (water.js): from orbit a line in a texture, close by the
    // tiles' own distance to the course, and at last the river's own water
    float riv = 0.0; vec3 rflow = vec3(0.0);
    if (h >= 0.0) {
  #ifdef TILE
      // never narrower than most of a pixel (fainter then), as on the globe
      float hwD = max(vRiv.z, 0.7 * fpM), aa = max(fpM, 1.0), faint = min(1.0, 0.25 + vRiv.z / hwD);
      // coarse tiles: a band about the course; finer than the river is wide:
      // the landform's own water, its edge widened by as much as the band was
      float band = 1.0 - smoothstep(hwD - aa, hwD + aa, abs(vRiv.x));
      float own = 1.0 - smoothstep(-aa, aa, vRiv.y - (hwD - vRiv.z));
      riv = mix(band, own, smoothstep(2.5, 1.2, vRiv.w / max(vRiv.z, 1.0))) * faint * step(0.5, vRiv.z);
      rflow = vFlow;
  #else
      vec4 rv = textureGrad(riverMap, l.uv, l.dx, l.dy);
      riv = rv.a;
      if (riv > 0.003) {
        vec3 rc = rv.rgb / rv.a; vec2 fd = rc.rg * 2.0 - 1.0; vec3 e = eastAt(d);
        rflow = normalize((e * fd.x + cross(d, e) * fd.y) + d * 1e-5) * rc.b * 2.5;
      }
  #endif
    }
    // water: the sea's waves and currents, the rivers' ripples, both with the
    // sun's glint as rough as what the pixel cannot hold (ice has none). Close
    // by, where the water is shallow and clear enough, the bed shows through:
    // bent by the surface's slope (refraction: the deeper the more), with the
    // sun's caustics crawling over it, and taken by the water with depth.
    float wet = h < 0.0 ? 1.0 - smoothstep(0.2, 0.4, dot(albedo, vec3(0.3, 0.5, 0.2))) : riv;
    vec2 flowF = vec2(0.0); float flowRef = 1.0;      // the current here (m/s, east and north of the tile's frame)
    if (wet > 0.002) {
      vec3 wn = d, base; float sig2, foam = 0.0;
      // the light on a surface facing up: for the bed under the water and the water's body
      vec3 lit = sunC * max(mu, 0.0) * 2.1 * smoothstep(-0.05, 0.12, mu) + skyC * 0.06 * day + vec3(0.004);
      // the place in metres from the waves' anchor: on the tiles from their
      // own fine coordinates, which hold a millimetre
  #ifdef TILE
      vec3 wp = vDetail + detToWave;
      vec2 P = vec2(dot(vDetail, detE), dot(vDetail, detN));
      // the water's depth (m), how far one sees into it (m), what it takes
      // of the bed's light per metre, the bed lit
      float depthW = 0.0, clear = 1.0; vec3 absorb = vec3(0.3), bedCol = col;
      // the estuary's water, river's and sea's alike (where the tiles have one
      // as the sea, the other as a river's surface, as the drowned mouth and
      // the river coming down into it): one surface, one colour, one murk,
      // the same small chop drifting on the outflow, so that no seam shows
      // where one branch meets the other
      float estK = smoothstep(0.5, 0.85, vFresh);
  #else
      vec3 wp = (d - waveAnchor) * radiusM;
  #endif
      if (h < 0.0) {
        vec3 cur = currentAt(l, d); float cs = length(cur);
  #ifdef TILE
        // off a river's mouth its outflow spreads into the sea (terrain-field.js)
        // its silt: as thick as the river's at the mouth, thinning as the jet
        // slows and spreads, its edge soft and a little ragged
        cur += vFlow;
        float plume = smoothstep(0.0, 1.0, length(vFlow) / 0.35 + 0.25 * (carried(wp / 40.0, vFlow * 0.3, 20.0, fpM / 40.0) - 0.0) - 0.05) * 0.95;
        // and the estuary as one water with the river (terrain-field.js
        // freshAt, as upstream's ocean does): how fresh, its edge ragged and
        // drifting; the silt as thick as the river's where it is all river's
        // water, the wind's ripples and the swell calmed there
        float fr = clamp(vFresh + 1.2 * vFresh * (1.0 - vFresh) * carried(wp / 90.0, cur * 0.3 + 0.02, 30.0, fpM / 90.0), 0.0, 1.0);
        plume = max(plume, smoothstep(0.05, 0.75, fr));
        float calmed = 1.0 - 0.85 * smoothstep(0.35, 0.95, fr);
  #else
        float calmed = 1.0;
  #endif
        // from orbit: patches of rough and smooth water drawn out along the
        // current (sped up 5000x over a 24 s cycle, ~40 km across, so a cycle
        // draws a patch out along the current about its own length)
        float stir = carried(d * (radiusM / 40000.0), cur * (5000.0 * 24.0 / 40000.0), 24.0, fpM / 40000.0);
        float amp = seaWindAmp(lat), eta, deepK = 1.0;
        vec3 wind = windDir(d, lat), sg = vec3(0.0);
        float sEta = 0.0, sBrk = 0.0, sPh = 0.0;
  #ifdef TILE
        // at the shore: the swell turned square to the depth's contours,
        // shortening and steepening until it breaks
        float depth = -h;
        sg = shoreWave(wp, depth, vDc, vSeabed, fpM, sEta, sBrk, sPh);
        // none where the contours bend tightly (terrain-field.js: the share
        // kept, in the river slot, which the sea does not use)
        float ringK = clamp(vRiv.x, 0.0, 1.0);
        sg *= ringK; sEta *= ringK; sBrk *= ringK;
        deepK = 1.0 - 0.35 * shoreShare(vDc, length(vSeabed));
  #endif
        // (the swell and the shore's breakers calmed; the wind's own short
        // chop stays, a little lower: an estuary is not a mirror)
        float chop = mix(0.65, 1.0, calmed);
        vec3 g = seaSlope(d, wp, fpM, amp, deepK, sig2, eta) * chop + sg * calmed; eta = eta * chop + sEta * calmed;
        float rough = smoothstep(-0.28, 0.28, stir);
        sig2 *= mix(0.35, 1.0 + 1.6 * smoothstep(0.1, 0.6, cs), rough) * mix(0.7, 1.0, calmed);
        // close by: ripples drifting with the current and the wind
        g += ripples(d, wp, cur + 0.6 * wind, 5.0, 8.0, fpM);
        wn = normalize(d - g);
  #ifdef TILE
        flowF = vec2(dot(cur, detE), dot(cur, detN)); flowRef = 0.6;
        if (estK > 0.0) { wn = normalize(d - mix(g, estuarySlope(d, wp, cur, fpM), estK)); sig2 = mix(sig2, EST_S2, estK); }
  #endif
        // the seabed seen through the water: dimmer and less green than ground
        // in the open air would be, the shelves muted as on the atlas
        base = mix(vec3(dot(col, vec3(0.3, 0.5, 0.2))), col, 0.8) * vec3(0.62, 0.62, 0.68);
  #ifdef TILE
        // the river's silt carried out in its plume
        // (at its thin edge greener and clearer, the silt settling)
        vec3 siltHere = mix(SILT * vec3(0.8, 1.05, 1.2), mix(SILT, SILT_MOUTH, smoothstep(0.55, 0.95, vFresh)), smoothstep(0.4, 0.85, fr));
        base = mix(base, siltHere * lit, plume);
        base = mix(base, mix(SILT, SILT_MOUTH, smoothstep(0.55, 0.95, vFresh)) * lit, estK);
        // the shallows: a sandy bed through clear water, lost some 4 m down
        // (less where the river's silt comes out)
        depthW = depth; clear = mix(4.0, mix(0.9, 0.35, smoothstep(0.55, 0.95, vFresh)), plume); absorb = mix(vec3(0.38, 0.09, 0.06), vec3(0.12, 0.18, 0.32), plume);
        depthW = mix(depthW, max(depthW, EST_DEPTH), estK); clear = mix(clear, EST_CLEAR, estK);
        // the bed: the beach's own sand carried on under the water, wet
        // (terrain-field.js: the ground's colour there just above the sea), as
        // dark as the wet sand at the water's edge, so that the two meet in one
        // colour at the waterline
        bedCol = vBed * 0.58 * lit;
  #endif
        // whitecaps: where the wind is strong, on the highest crests of a wave
        // group, in patches drawn out downwind and drifting, broken up into
        // foam. Only once the waves that carry the energy (tens of metres)
        // are resolved: with only the longest trains in the pixel, their
        // crests made regular stripes of foam all over the sea. Farther off
        // only their share of the sea, a faint whitening of the windy belts.
        float windy = smoothstep(0.75, 1.15, amp), seen = 1.0 - smoothstep(0.6, 2.5, fpM);
        // (from afar a faint share only, rising gently with the wind: at 2% of
        // the sea, gated on the belts' wind, it had laid a pale veil over the
        // windy belts, and the calm belts between showed as dark bands across
        // the ocean from orbit)
        float far = smoothstep(0.45, 1.2, amp) * 0.004;
        float near = 0.0;
        if (seen > 0.0 && windy > 0.0) {
          float crest = eta / (0.35 * (amp * 1.4 + 0.6));
          vec3 drift = (cur + 1.2 * wind) * (10.0 / 12.0);
          float patches = carried(wp / 12.0, drift, 10.0, fpM / 12.0);
          float lace = carried(wp / 2.2 + 5.0, drift * (12.0 / 2.2), 10.0, fpM / 2.2);
          near = smoothstep(1.15, 2.1, crest + 0.8 * patches) * smoothstep(0.0, 0.25, patches + 0.1) * smoothstep(-0.1, 0.25, lace) * windy;
        }
        foam = mix(far, near, seen) * calmed;
  #ifdef TILE
        // the surf: where the shore's waves break, a white curl on the face of
        // each crest and a bore of foam left behind it, broken up along the
        // crest; in the surf zone the old foam, and the wash at the edge.
        // Only close enough to draw them (from high up the coast kept a band)
        float surfSeen = 1.0 - smoothstep(1.5, 5.0, fpM);
        if (sBrk > 0.0 && surfSeen > 0.0) {
          float x = fract((sPh - 1.5708) / 6.2831853), aw = fwidth(sPh) / 6.2831853;
          // x: 0 at the crest, rising seaward behind it (the wave runs toward x < 0)
          float curl = smoothstep(0.93, 0.995, x) + (1.0 - smoothstep(0.0, 0.05, x));
          float bore = (1.0 - smoothstep(0.02, 0.35, x)) * 0.65;
          float brkUp = carried(wp / 9.0, cur * (6.0 / 9.0), 6.0, fpM / 9.0), lace = carried(wp / 2.0 + 3.0, cur * 3.0, 6.0, fpM / 2.0);
          float line = max(curl, bore) * smoothstep(-0.25, 0.2, brkUp + 0.3 * sBrk) * smoothstep(-0.2, 0.15, lace);
          line = mix(line, 0.22, smoothstep(0.12, 0.35, aw));
          // the old foam left in the surf zone, in streaks and patches
          float old = smoothstep(0.0, 0.3, lace + 0.15) * (0.25 + 0.3 * smoothstep(0.0, 0.5, brkUp));
          foam = max(foam, max(line, old) * sBrk * surfSeen);
        }
        // the wash: a band a few metres wide at the water's edge (how far from
        // it, from the depth and how fast it deepens: on a shelf this gentle
        // the last 0.4 m of depth reach hundreds of metres out), running up
        // and back with the waves, broken into a lace
        float deepen = max(length(vec2(dFdx(depth), dFdy(depth))) / fpM, 1e-4), fromEdge = depth / deepen;
        float reach = 2.5 + 2.0 * sin(shorePhase + 0.7);
        float wash = (1.0 - smoothstep(0.3 * reach, reach, fromEdge)) * (1.0 - smoothstep(0.3, 0.8, depth));
        float washLace = smoothstep(-0.15, 0.25, carried(wp / 1.5 + 9.0, cur * 4.0, 6.0, fpM / 1.5));
        foam = max(foam, wash * 0.65 * washLace * washLace * surfSeen * smoothstep(0.0, 0.6, amp) * (1.0 - 0.9 * smoothstep(0.2, 0.7, fr)));
        foam *= 1.0 - estK;
  #endif
      } else {
        // a river: muddy water, its surface carried down it at its own pace
        float sp = length(rflow);
        vec3 silt = SILT;
  #ifdef TILE
        // toward the mouth the estuary's own (as the sea's there: one water)
        silt = mix(SILT, SILT_MOUTH, smoothstep(0.55, 0.95, vFresh));
        // the current: the tiles' mean field and the eddies on it, as big as
        // about 0.3 of the river is wide
        vec2 f2 = vec2(dot(rflow, detE), dot(rflow, detN));
        float Le = clamp(0.3 * vRiv.z, 6.0, 45.0);
        vec2 stir = riverStir(P, f2, Le, seaTime) * (0.5 * length(f2) + 0.1) * (1.0 - smoothstep(0.3 * Le, Le, fpM));
        flowF = f2 + stir; sp = length(flowF);
        // how far across (from the landform's own edge where it knows it, else
        // from the course) and how deep: the bank shelving ~1 in 20 to 6 m
        float across = vRiv.y < 1000.0 ? clamp(1.0 + vRiv.y / max(vRiv.z, 1.0), 0.0, 1.0) : clamp(abs(vRiv.x) / max(vRiv.z, 1.0), 0.0, 1.0);
        depthW = vRiv.y < 1000.0 ? clamp(-vRiv.y * 0.05, 0.0, 6.0) : (1.0 - across) * 4.0;
        clear = mix(0.9, 0.35, smoothstep(0.55, 0.95, vFresh)); absorb = vec3(0.12, 0.18, 0.32);
        // still water carries no pattern; the shallows are calmer, rapids rougher
        float moving = smoothstep(0.04, 0.15, sp), calm = mix(0.35, 1.0, smoothstep(0.2, 2.5, depthW)), rapid = smoothstep(1.4, 2.4, sp);
        float s2r; vec2 rg = riverRipples(P, flowF * moving, seaTime, fpM, s2r);
        // slicks: smoother and rougher bands drawn out down the current, laid
        // out along it where it is (they show in the sky's and the sun's reflection)
        float fs = gFade(fpM, 1.6), fq = gFade(fpM, 0.5);
        float streak = riverStreaks(P, flowF, seaTime, fq);
        float slick = mix(1.0, mix(0.45, 1.5, smoothstep(0.3, 0.7, streak)), moving * gFade(fpM, 8.0));
        float rough = calm * slick * (1.0 + 0.8 * rapid);
        sig2 = (0.0012 + s2r * calm) * slick * (1.0 + 2.0 * rapid);
        wn = normalize(d - (detE * rg.x + detN * rg.y) * rough);
        // white water only where it runs fast, and a lace close along the banks
        foam = rapid * smoothstep(0.55, 0.8, streak) * fs + smoothstep(0.88, 1.0, across) * smoothstep(0.5, 0.75, streak) * 0.3 * fq * moving;
        foam = mix(rapid * 0.15, foam, fs);
        bedCol = col;
        if (estK > 0.0) {
          wn = normalize(d - mix(d - wn, estuarySlope(d, wp, rflow, fpM), estK)); sig2 = mix(sig2, EST_S2, estK);
          foam *= 1.0 - estK; depthW = mix(depthW, max(depthW, EST_DEPTH), estK); clear = mix(clear, EST_CLEAR, estK);
        }
  #else
        sig2 = 0.0015 + 0.004 * sp;
        wn = normalize(d - ripples(d, wp, rflow, 3.0, 6.0, fpM) * (0.5 + 0.3 * sp));
  #endif
        base = silt * lit;
      }
  #ifdef TILE
      // the bed through the water: bent by the surface's slope, the more the
      // deeper; its own grain and the caustics close by; its light taken by
      // the water (red first in the sea, blue first in a muddy river)
      float seen = exp(-depthW / clear);
      if (seen > 0.01) {
        vec3 ws = d - wn; vec2 Pr = P + vec2(dot(ws, detE), dot(ws, detN)) * depthW * 4.0;
        float tone = 1.0, fb = gFade(fpM, 0.6);
        if (fb > 0.0) {
          tone += fb * ((gNoise(Pr / 0.9) - 0.5) * 0.35 + (gNoise(Pr / 0.25 + 11.0) - 0.5) * 0.2 * gFade(fpM, 0.2));
          tone += fb * caustics(Pr, seaTime, depthW) * 1.3 * smoothstep(0.0, 0.15, mu);
        }
        vec3 bedK = vec3(tone);
        // the shore's cobbles and boulders carry on under the shallows
        if (h < 0.0 && gFade(fpM, 2.6) > 0.0) {
          vec2 gB = vec2(0.0); float cl = clamp(gNoise(Pr / 9.0 + 3.1) * 0.75 + gNoise(Pr / 31.0 + 8.2) * 0.6 - 0.2, 0.0, 1.0);
          float dens = (1.0 - smoothstep(0.5, 2.5, depthW)) * (0.06 + 0.4 * cl * cl) * (1.0 - smoothstep(0.03, 0.3, length(vFlow))) * (1.0 - smoothstep(0.2, 0.6, vFresh));
          bedK *= mix(vec3(1.0), gStones(Pr, 2.6, 113.0, dens, fpM, vec3(0.0), gB), gFade(fpM, 2.6));
          // their domes lit from the sun's side
          bedK *= clamp(1.0 - 0.6 * dot(gB, vec2(dot(sunDir, detE), dot(sunDir, detN))), 0.45, 1.6);
        }
        base = mix(base, bedCol * bedK * exp(-depthW * absorb), seen);
      }
  #endif
      float fres = 0.02 + 0.98 * pow(1.0 - max(dot(wn, v), 0.0), 5.0);
      // the sky it mirrors: from low down the sky's own colour that way (the
      // sunset's orange toward the sun, violet behind), from high up its blue
      vec3 skyR = SKY * 0.35 * day;
      if (inAir > 0.0) {
        vec3 rd = reflect(-v, wn); rd = normalize(rd + d * max(0.03 - dot(rd, d), 0.0));
        vec3 Tr, sk = atmScatter(vPos * radiusM + d * 2.0, rd, 1e9, sunDir, radiusM, 6, Tr);
        skyR = mix(skyR, sk * 0.9, inAir);
      }
      vec3 wcol = base + skyR * fres + sunC * min(glint(wn, v, sunDir, max(sig2, 4e-4)) * 1.3, 5.0) * smoothstep(-0.04, 0.08, mu);
      // foam: white, rough, lit by the sun and the sky like any ground
      vec3 foamCol = vec3(0.82, 0.85, 0.86) * (sunC * max(dot(wn, sunDir), 0.0) * smoothstep(-0.05, 0.12, mu) * 2.1 + skyC * 0.1 * day + vec3(0.004));
      wcol = mix(wcol, foamCol, clamp(foam, 0.0, 1.0));
      col = mix(col, wcol, clamp(wet, 0.0, 1.0));
  #ifdef TILE
      if (flowShow > 0.0) {
        vec4 ar = flowArrow(vec2(dot(vDetail, detE), dot(vDetail, detN)), flowF, fpM, flowRef);
        col = mix(col, ar.rgb * (0.25 + 0.5 * day), ar.a * clamp(wet * 2.0, 0.0, 1.0));
      }
  #endif
    }
    if (cloudShadow > 0.0) {
      // low sea fog: flat sheets on sheltered water and windward coasts, under the clouds
      float fogK = textureGrad(climateMap, l.uv, l.dx, l.dy).g;
      // a sheet with a fairly sharp, lobed edge (combed a little along the wind),
      // only faintly textured inside: how marine stratus looks from above
      vec3 fp = vec3(lon * cos(lat) * 14.0, lat * 24.0, cloudTime * 0.004);
      float lobes = fbm(fp, 4, px * 24.0), fine = fbm(fp * 9.0, 4, px * 216.0);
      // the longitude jumps at 180°: just west of it, fade into the noise carried
      // on past the jump, so the sheets meet themselves there without a seam
      float wrapK = 1.0 - smoothstep(-PI, -PI + 0.35, lon);
      if (wrapK > 0.0) {
        vec3 fq = fp + vec3(2.0 * PI * cos(lat) * 14.0, 0.0, 0.0);
        lobes = mix(lobes, fbm(fq, 4, px * 24.0), wrapK); fine = mix(fine, fbm(fq * 9.0, 4, px * 216.0), wrapK);
      }
      // Where the climate favours fog it comes as more of these sheets, not as
      // a thicker veil: the sheets show where the lobes rise over a level
      // that falls as the climate's fog rises. (A veil thresholded on the
      // climate alone lay over whole latitude belts of open sea, and the belts
      // without it showed as two dark bands across the ocean from orbit.)
      float fogC = clamp(fogK * clamp(cover, 0.0, 1.4) * 1.6, 0.0, 1.0);
      float lvl = mix(0.30, -0.12, fogC) - fine * 0.05;
      float fog = smoothstep(lvl, lvl + 0.07, lobes) * smoothstep(0.08, 0.35, fogC) * (0.22 + 0.2 * fine);
      vec3 fogCol = vec3(0.84, 0.88, 0.92) * (0.95 + 0.6 * fine) * (sunC * max(mu, 0.0) * smoothstep(-0.05, 0.15, mu) * 1.55 + skyC * 0.06 * day + vec3(0.004));
      // a sheet seen from above: close by, the camera is down among it, not over it
      fog *= smoothstep(0.01, 0.05, length(camPos - vPos));
      col = mix(col, fogCol, clamp(fog, 0.0, 0.9));
      // the clouds' shadows, cast down-sun from the cloud deck
      vec3 sunT = sunDir - d * mu;
      vec3 cd = normalize(d + sunT * cloudAlt / max(mu, 0.2));
      Look lc = lookOf(cd); float latc = asin(clamp(cd.y, -1.0, 1.0));
      col *= 1.0 - 0.62 * cloudDensity(cloudField(lc, latc), cd, px, 2);
    }
    // the air between: the path through a thin shell of it toward the camera,
    // long at the limb, short straight down, and only as long as the way there
    // when close to the ground
    float path = min(length(camPos - vPos), 0.012 / max(dot(d, v), 0.03));
    float air = 1.0 - exp(-pow(path / 0.1, 1.42));
    vec3 seen = col + SKY * air * 0.55 * smoothstep(-0.25, 0.45, dot(d, sunDir));
    if (inAir > 0.0) {
      // from inside the air: the same air as the sky's (atmosphere.js) along
      // the way from the eye, so the far ground goes the sky's colour behind
      // it, orange toward a low sun and violet away from it
      vec3 Ta, ins = atmScatter(camPos * radiusM, -v, length(camPos - vPos) * radiusM, sunDir, radiusM, 8, Ta);
      // and the ground haze lying on the ground between (atmosphere.js)
      ins = atmHaze(ins, Ta, camPos * radiusM, -v, length(camPos - vPos) * radiusM, sunDir, radiusM);
      seen = mix(seen, col * Ta + ins, inAir);
    }
    col = seen;
    // 盐闪 (world.js atmosphere.discharge, discharge-arcs.js): the ground lit by
    // an arc leaping through the air over it, only within some metres
  #ifdef TILE
    if (arcA[0].w + arcA[1].w + arcA[2].w + arcA[3].w > 0.0) {
      vec3 al = vec3(0.0);
      for (int i = 0; i < 4; i++) {
        if (arcA[i].w <= 0.0) continue;
        vec3 a = arcA[i].xyz, ab = arcB[i].xyz - a;
        float t = clamp(dot(vDetail - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
        vec3 lv = a + ab * t - vDetail; float dd = max(length(lv), 0.05);
        al += arcA[i].w * max(dot(n, lv / dd), 0.0) * 0.25 / (1.0 + dd * dd * 0.2) * exp(-dd / (0.15 * length(ab) + 2.5));
      }
      col += albedo * vec3(0.6, 0.72, 1.0) * al;
    }
  #endif
    if (habOn > 0.0) {
      vec3 a = look(habA, l).rgb * habMaskA; vec3 b = look(habB, l).rgb * habMaskB;
      float lit = 0.35 + 0.65 * max(nl, 0.0);
      col = mix(col, tint0 * lit, clamp(sqrt(a.r) * 1.2, 0.0, 1.0) * habOn);
      col = mix(col, tint2 * lit, clamp(sqrt(a.b) * 1.2, 0.0, 1.0) * habOn);
      col = mix(col, tint4 * lit, clamp(sqrt(b.g) * 1.2, 0.0, 1.0) * habOn);
      col = mix(col, tint3 * lit, clamp(sqrt(b.r) * 1.2, 0.0, 1.0) * habOn);
      col = mix(col, tint1 * lit, clamp(sqrt(a.g) * 1.2, 0.0, 1.0) * habOn);
      col = mix(col, tint5 * lit, clamp(sqrt(b.b) * 1.2, 0.0, 1.0) * habOn);
    }
    // the river markers (main.js): each great river picked out in a glowing
    // line two or three pixels wide whatever the distance, day or night
    if (riverMark > 0.0) {
  #ifdef TILE
      // the course is only kilometres-true: gone once the river is a few
      // pixels wide (below some 60 km), where its own water shows instead
      float rm = step(0.5, vRiv.z) * (1.0 - smoothstep(vRiv.z + 1.2 * fpM, vRiv.z + 2.6 * fpM, abs(vRiv.x)))
               * (1.0 - smoothstep(2.5, 6.0, vRiv.z / fpM));
  #else
      float rm = clamp(textureGrad(riverMap, l.uv, l.dx * 3.0, l.dy * 3.0).a * 5.0, 0.0, 1.0) * smoothstep(200.0, 600.0, fpM);
  #endif
      col = mix(col, vec3(0.30, 0.80, 1.0) * (0.6 + 0.4 * day), rm * 0.8 * riverMark);
    }
    if (pickOn > 0.0) {
      float a = acos(clamp(dot(d, pick), -1.0, 1.0)), w = fwidth(a) * 1.5;
      col = mix(col, vec3(1.0, 0.9, 0.6) * 1.5, smoothstep(w, 0.0, abs(a - pickR)) * 0.9);
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const CLOUD_VS = /* glsl */`
  uniform float cloudR;
  varying vec3 vDir, vPos;
  void main() { vDir = normalize(position); vPos = position * cloudR; gl_Position = projectionMatrix * modelViewMatrix * vec4(vPos, 1.0); }
`;
// The cloud deck: density from the swirl map, the winds and the climate
// (clouds.js); the tops are lit with a relief taken from the density's own
// slope, shadow each other toward the sun, go grey where thin, warm at the
// terminator and light up at the rim when the sun is behind them.
const CLOUD_FS = /* glsl */`
  ${COMMON}
  ${CLOUD_GLSL}
  ${ATMO_GLSL}
  uniform vec3 sunDir, camPos; uniform float opacity, radiusM;
  varying vec3 vDir, vPos;
  const vec3 SKY = vec3(0.30, 0.56, 1.0);
  void main() {
    vec3 d = normalize(vDir); Look l = lookOf(d);
    float lat = asin(clamp(d.y, -1.0, 1.0)), lon = atan(d.x, d.z), cl = max(cos(lat), 0.05);
    vec3 east = vec3(cos(lon), 0.0, -sin(lon)), north = vec3(-sin(lat) * sin(lon), cos(lat), -sin(lat) * cos(lon));
    float px = footprint(l, lat);
    float f = cloudField(l, lat), D = cloudDensity(f, d, px, 5);
    // relief: the field's slope, a footprint apart (never less than a texel of the swirl map)
    float eps = max(px * 1.5, 0.0021);
    float fE = cloudField(shifted(l, vec2(eps / (2.0 * PI * cl), 0.0)), lat), fN = cloudField(shifted(l, vec2(0.0, eps / PI)), lat);
    vec3 n = normalize(d - 0.018 * ((fE - f) * east + (fN - f) * north) / eps);
    // self-shadow: thicker cloud a few km toward the sun shades this one
    float mu = dot(d, sunDir);
    vec2 st = vec2(dot(sunDir, east), dot(sunDir, north)); st = st / max(length(st), 1e-4) * 0.0055;
    float fS = cloudField(shifted(l, vec2(st.x / (2.0 * PI * cl), st.y / PI)), lat);
    float self = exp(-max(fS - f, 0.0) * 2.6);
    float day = smoothstep(-0.12, 0.22, mu);
    float lam = max(dot(n, sunDir), 0.0) * 0.7 + max(mu, 0.0) * 0.3;
    // the sunlight's colour up there (atmosphere.js): orange to red at the terminator
    vec3 sunCol = sunTintAt(vPos * radiusM, sunDir, radiusM) * vec3(1.0, 0.97, 0.92);
    vec3 v = normalize(camPos - vPos);
    float thick = 0.62 + 0.38 * D;
    vec3 col = sunCol * lam * self * thick * 1.3 * day + SKY * 0.07 * day + vec3(0.0025);
    // silver lining: thin cloud against the sun
    col += sunCol * pow(max(dot(-v, sunDir), 0.0), 6.0) * (1.0 - D) * 0.5 * day;
    // lightning in the southern storm belt's fronts (world.js atmosphere.discharge),
    // seen on the night side: ~30 km cells of thick cloud flash now and then, twice
    float latD = lat * 57.29578, belt = smoothstep(-62.0, -52.0, latD) * (1.0 - smoothstep(-38.0, -30.0, latD));
    if (belt > 0.0 && D > 0.3) {
      vec3 q = d * 35.0, cell = floor(q); float tt = cloudTime * 2.5 + hash13(cell) * 61.0, slot = floor(tt), ph = fract(tt);
      float on = step(0.9965, hash13(cell + vec3(slot * 0.37, slot * 1.91, 0.0))) * (smoothstep(0.0, 0.05, ph) * (1.0 - smoothstep(0.08, 0.2, ph)) + 0.7 * smoothstep(0.3, 0.33, ph) * (1.0 - smoothstep(0.36, 0.5, ph)));
      vec3 at = (cell + 0.5) / 35.0; float r = length(d - normalize(at)) * 35.0;
      col += vec3(0.75, 0.8, 1.0) * on * belt * smoothstep(0.3, 0.7, D) * exp(-r * r * 6.0) * (1.6 - 1.3 * day);
    }
    float edge = 1.0 - pow(1.0 - max(dot(d, v), 0.0), 5.0);
    gl_FragColor = vec4(col, (1.0 - exp(-D * 3.4)) * opacity * edge);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const AIR_VS = /* glsl */`
  varying vec3 vN, vW;
  void main() { vN = normalize(normalMatrix * normal); vW = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const AIR_FS = /* glsl */`
  uniform vec3 sunWorld; uniform float fade; varying vec3 vN, vW;
  void main() {
    float i = pow(clamp(0.66 - dot(vN, vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 3.5);
    float lit = smoothstep(-0.35, 0.5, dot(vW, sunWorld));
    gl_FragColor = vec4(vec3(0.32, 0.6, 1.0) * i * lit * 2.2 * fade, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// A sphere from the six faces of a cube: cells of nearly one size everywhere,
// where a latitude-longitude sphere crowds a fan of slivers into each pole
function cubeSphere(n) {
  const pos = new Float32Array(6 * (n + 1) * (n + 1) * 3), idx = [], d = {};
  let v = 0;
  for (let f = 0; f < 6; f++) {
    const base = v;
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      faceDir(f, -1 + 2 * i / n, -1 + 2 * j / n, d);
      pos[3 * v] = d.x; pos[3 * v + 1] = d.y; pos[3 * v + 2] = d.z; v++;
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = base + j * (n + 1) + i, b = a + 1, c = a + n + 1, e = c + 1;
      idx.push(a, b, e, a, e, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(v > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.04);
  return g;
}

// The sky from low down (the glow of the air shell above is for seeing the
// planet from outside): blue overhead, paler to the horizon, the sun in it
const SKY_VS = /* glsl */`
  varying vec3 vW;
  void main() { vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const SKY_FS = /* glsl */`
  ${ATMO_GLSL}
  uniform vec3 up, sunWorld; uniform float amount, camR, radiusM; varying vec3 vW;
  void main() {
    vec3 v = normalize(vW), o = up * camR;
    // the air out to the top, or down to the sea-level ground below the horizon
    vec2 g = atmSphere(o, v, radiusM); float tEnd = g.x > 0.0 ? g.x : 1e9;
    vec3 T, c = atmScatter(o, v, tEnd, sunWorld, radiusM, 16, T);
    // the sun's disc, as much of it as comes through
    float s = max(dot(v, sunWorld), 0.0);
    c += atmSun(o, sunWorld, radiusM) * (smoothstep(0.99996, 0.99999, s) * 40.0 + pow(s, 3000.0) * 6.0) * (g.x > 0.0 ? 0.0 : 1.0);
    gl_FragColor = vec4(c * amount, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

async function pixels(url, done) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const blob = await res.blob();
  const opts = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
  // WebGL cannot flip an ImageBitmap on upload (three ignores flipY for one),
  // so the GPU copy is flipped as it is decoded: v = 1 is north
  const [bmp, gpu] = await Promise.all([createImageBitmap(blob, opts), createImageBitmap(blob, { ...opts, imageOrientation: 'flipY' })]);
  const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(bmp.width, bmp.height) : Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const data = g.getImageData(0, 0, bmp.width, bmp.height).data; bmp.close?.();
  done?.(url);
  return { w: gpu.width, h: gpu.height, data, bmp: gpu };
}
function texFromBitmap(bmp, colorSpace) {
  const t = new THREE.Texture(bmp);
  t.colorSpace = colorSpace; t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 8; t.flipY = false; t.needsUpdate = true;
  return t;
}

// The swirl map as drawn does not wrap: its east and west edges do not meet
// (they differ ~7x more than neighbouring columns), so wherever u + cloudShift
// crossed 0 a straight seam ran through the clouds, bent by the flow and slowly
// drifting with the shift. Here the last B columns are cross-faded into the
// first ones and dropped, so the map closes on itself; the second copy of the
// map keeps north at v = 1 as everywhere else.
export function seamlessCloudData(src, W, H, B = Math.round(W / 24)) {
  const w = W - B, out = new Uint8Array(w * H);
  for (let j = 0; j < H; j++) {
    const row = j * W * 4, o = (H - 1 - j) * w;
    for (let i = 0; i < w; i++) {
      let v = src[row + 4 * i];
      if (i < B) { const t = (i + 0.5) / B, s = t * t * (3 - 2 * t); v = v * s + src[row + 4 * (w + i)] * (1 - s); }
      out[o + i] = Math.round(v);
    }
  }
  return { w, data: out };
}
function seamlessClouds(cloud) {
  const { w, data } = seamlessCloudData(cloud.data, cloud.w, cloud.h);
  const t = new THREE.DataTexture(data, w, cloud.h, THREE.RedFormat, THREE.UnsignedByteType);
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

export class PlanetView {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.002, 100);
    this.tilt = new THREE.Group(); this.spin = new THREE.Group();
    this.tilt.add(this.spin); this.scene.add(this.tilt);
    this.sun = new THREE.Vector3(-0.6, 0.35, 0.72).normalize();
    this.spinAngle = 0; this.cloudShift = 0;
  }

  async load(onProgress = () => {}) {
    const res = await fetch(MAPS + 'maps.json');
    if (!res.ok) throw new Error(`${MAPS}maps.json: HTTP ${res.status}`);
    const meta = this.meta = await res.json();
    let got = 0; const files = ['albedo.png', 'height.png', 'habitat-a.png', 'habitat-b.png'].map((f) => MAPS + f).concat(SOURCE + 'clouds.png', MAPS + 'currents.png');
    const done = (url) => onProgress(0.1 + 0.75 * (++got / files.length), url);
    onProgress(0.1, 'maps.json');
    const flowP = fetch(MAPS + 'rivers.json').then((r) => { if (!r.ok) throw new Error(`${MAPS}rivers.json: HTTP ${r.status}`); return r.json(); });
    const [albedo, height, ha, hb, cloud, currents] = await Promise.all(files.map((f) => pixels(f, done)));
    const flow = this.flow = await flowP;
    // heights: 16 bits over two bytes -> metres, kept as floats for the readout
    // and uploaded as half floats, with row 0 at the bottom so that v = 1 is north
    const { w, h } = height, [lo, hi] = meta.heightRange, H = this.heights = new Float32Array(w * h), half = new Uint16Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const o = 4 * (j * w + i), m = ((height.data[o] << 8) | height.data[o + 1]) / 65535 * (hi - lo) + lo;
      H[j * w + i] = m; half[(h - 1 - j) * w + i] = THREE.DataUtils.toHalfFloat(m);
    }
    const heightTex = new THREE.DataTexture(half, w, h, THREE.RedFormat, THREE.HalfFloatType);
    // (no mipmaps: generating them for a half-float texture needs a renderable
    // float format, which not every GPU and driver has; the shader widens its
    // own height samples to the pixel's footprint instead)
    heightTex.wrapS = THREE.RepeatWrapping; heightTex.minFilter = THREE.LinearFilter; heightTex.magFilter = THREE.LinearFilter;
    heightTex.generateMipmaps = false; heightTex.needsUpdate = true;
    this.hab = { a: ha, b: hb, w: ha.w, h: ha.h };
    this.cloudPx = cloud;   // (weather.js: the cloud over a place, for the visibility)
    // where the clouds may gather and where the fog lies, from these heights (row 0 north; the texture's v = 1 is north)
    const cli = this.climate = climate(H, w, h), flip = new Uint8Array(cli.data.length), rowB = cli.w * 2;
    for (let j = 0; j < cli.h; j++) flip.set(cli.data.subarray(j * rowB, (j + 1) * rowB), (cli.h - 1 - j) * rowB);
    const climateTex = new THREE.DataTexture(flip, cli.w, cli.h, THREE.RGFormat, THREE.UnsignedByteType);
    climateTex.wrapS = THREE.RepeatWrapping; climateTex.minFilter = THREE.LinearMipmapLinearFilter; climateTex.magFilter = THREE.LinearFilter;
    climateTex.generateMipmaps = true; climateTex.needsUpdate = true;
    this.hw = w; this.hh = h;

    const tint = (id) => new THREE.Color(TINTS[id]);
    this.uniforms = {
      albedoMap: { value: texFromBitmap(albedo.bmp, THREE.SRGBColorSpace) }, heightMap: { value: heightTex },
      habA: { value: texFromBitmap(ha.bmp, THREE.NoColorSpace) }, habB: { value: texFromBitmap(hb.bmp, THREE.NoColorSpace) },
      cloudMap: { value: seamlessClouds(cloud) }, climateMap: { value: climateTex },
      sunDir: { value: new THREE.Vector3() }, camPos: { value: new THREE.Vector3() },
      radiusM: { value: meta.radius }, texW: { value: w }, texH: { value: h }, exag: { value: 1 }, relief: { value: 5 }, lodK: { value: new THREE.Vector4(0, 3, 1, 1e9) }, lodF: { value: new THREE.Vector4(0, 0, 1, 0) }, hazeS: { value: new THREE.Vector4(0, 1e-3, 300, 0) }, lodG: { value: new THREE.Vector2(300, 0) },
      cloudShift: { value: 0 }, cloudTime: { value: 0 }, cover: { value: 1 }, cloudShadow: { value: 1 }, cloudAlt: { value: 0 }, habOn: { value: 0 },
      habMaskA: { value: new THREE.Vector3(1, 1, 1) }, habMaskB: { value: new THREE.Vector3(1, 1, 1) },
      tint0: { value: tint('copperCoil') }, tint1: { value: tint('windHarp') }, tint2: { value: tint('tidalVane') }, tint3: { value: tint('frostWeave') }, tint4: { value: tint('saltWindow') }, tint5: { value: tint('shellback') },
      pick: { value: new THREE.Vector3(0, 0, 1) }, pickOn: { value: 0 }, pickR: { value: 0.012 }, riverMark: { value: 0 }, inAir: { value: 0 }, flowShow: { value: 0 }, hazeB: { value: 3.912 / 10000 }, arcA: { value: [] }, arcB: { value: [] },
      saltCentre: { value: PlanetView.dirOf(meta.saltBasin?.lonDeg ?? 70.9, meta.saltBasin?.latDeg ?? 16.8) },
      currentMap: { value: currentTexture(currents) }, riverMap: { value: riverTexture(flow.rivers, meta.radius) }, currentScale: { value: flow.currentScale },
      waveK: { value: [] }, waveP: { value: [] }, waveAnchor: { value: new THREE.Vector3(0, 0, 1) }, seaTime: { value: 0 },
      viewToPlanet: { value: new THREE.Matrix3() }, camOffM: { value: new THREE.Vector3() }, detToWave: { value: new THREE.Vector3() }, detE: { value: new THREE.Vector3(1, 0, 0) }, detN: { value: new THREE.Vector3(0, 1, 0) },
    };
    this.sea = new Sea(this.uniforms);
    // the globe, drawn only where no tile of the near ground is (stencil bit 1)
    const planet = new THREE.Mesh(cubeSphere(176), new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: PLANET_VS, fragmentShader: PLANET_FS,
      stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilWriteMask: 0,
      stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
    }));
    this.spin.add(planet); this.planet = planet;
    this.tileMaterial = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: TILE_VS, fragmentShader: PLANET_FS, defines: { TILE: '' },
      stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.ReplaceStencilOp,
    });

    const U = this.uniforms;
    this.cloudUniforms = { cloudMap: U.cloudMap, climateMap: U.climateMap, sunDir: U.sunDir, camPos: U.camPos, cloudShift: U.cloudShift, cloudTime: U.cloudTime, cover: U.cover, opacity: { value: 0.95 }, cloudR: { value: 1 }, radiusM: U.radiusM };
    this.clouds = new THREE.Mesh(cubeSphere(112),
      new THREE.ShaderMaterial({ uniforms: this.cloudUniforms, vertexShader: CLOUD_VS, fragmentShader: CLOUD_FS, transparent: true, depthWrite: false }));
    this.spin.add(this.clouds);

    this.airUniforms = { sunWorld: { value: this.sun }, fade: { value: 1 } };
    this.air = new THREE.Mesh(new THREE.SphereGeometry(1.045, 128, 64),
      new THREE.ShaderMaterial({ uniforms: this.airUniforms, vertexShader: AIR_VS, fragmentShader: AIR_FS, side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.tilt.add(this.air);

    this.starField = this.stars(); this.scene.add(this.starField);
    this.skyUniforms = { up: { value: new THREE.Vector3(0, 1, 0) }, sunWorld: { value: this.sun }, amount: { value: 0 }, camR: { value: meta.radius }, radiusM: { value: meta.radius } };
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({ uniforms: this.skyUniforms, vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, depthTest: false }));
    this.sky.renderOrder = -10; this.sky.frustumCulled = false; this.sky.visible = false; this.scene.add(this.sky);
    this.tilt.rotation.z = meta.axialTilt;
    this.setExag(1);
    onProgress(1, 'shaders');
  }

  stars() {
    const n = 4000, p = new Float32Array(n * 3), c = new Float32Array(n * 3);
    let s = 7;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < n; i++) {
      const z = 2 * r() - 1, a = r() * Math.PI * 2, q = Math.sqrt(1 - z * z), b = Math.pow(r(), 6) * 1.6 + 0.12, warm = r();
      p.set([q * Math.cos(a) * 60, z * 60, q * Math.sin(a) * 60], 3 * i);
      c.set([b * (0.85 + 0.3 * warm), b * 0.92, b * (1.15 - 0.3 * warm)], 3 * i);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    // added, so that fading them out (in the air, by day) can never darken the sky
    return new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending }));
  }

  // terrain exaggeration; the cloud deck (tops ~5.5 km, under the highest rims) rises with it
  setExag(x) {
    this.uniforms.exag.value = x;
    const alt = 5500 * x / this.meta.radius;
    this.cloudUniforms.cloudR.value = 1 + alt; this.uniforms.cloudAlt.value = alt;
  }

  // object-space direction of a chart longitude / latitude (degrees)
  static dirOf(lonDeg, latDeg) {
    const lon = THREE.MathUtils.degToRad(lonDeg), lat = THREE.MathUtils.degToRad(latDeg), c = Math.cos(lat);
    return new THREE.Vector3(c * Math.sin(lon), Math.sin(lat), c * Math.cos(lon));
  }
  toWorld(dir) { return this.spin.localToWorld(dir.clone()).normalize(); }

  // the readings under a direction in the planet's frame
  sample(dir) {
    const lon = Math.atan2(dir.x, dir.z), lat = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    const at = (w, h) => { const i = Math.min(w - 1, Math.floor((lon / (2 * Math.PI) + 0.5) * w)), j = Math.min(h - 1, Math.floor((0.5 - lat / Math.PI) * h)); return j * w + i; };
    const height = this.heights[at(this.hw, this.hh)], k = 4 * at(this.hab.w, this.hab.h), A = this.hab.a.data, B = this.hab.b.data;
    return {
      lon: THREE.MathUtils.radToDeg(lon), lat: THREE.MathUtils.radToDeg(lat), height,
      habitat: { copperCoil: A[k] / 255, windHarp: A[k + 1] / 255, tidalVane: A[k + 2] / 255, frostWeave: B[k] / 255, saltWindow: B[k + 1] / 255, shellback: B[k + 2] / 255 },
    };
  }

  // a direction in the planet's frame under a pointer, or null
  pickAt(ndc) {
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, this.camera);
    const hit = ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1.0), new THREE.Vector3());
    return hit ? this.spin.worldToLocal(hit).normalize() : null;
  }

  update(dt, { spinRate = 0, cloudRate = 0 } = {}) {
    this.spinAngle += dt * spinRate; this.spin.rotation.y = this.spinAngle;
    this.cloudShift = (this.cloudShift + dt * cloudRate) % 1; this.uniforms.cloudShift.value = this.cloudShift;
    this.uniforms.cloudTime.value += dt;
    this.scene.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.spin.matrixWorld).invert();
    this.uniforms.sunDir.value.copy(this.sun).transformDirection(inv);
    this.uniforms.camPos.value.copy(this.camera.position).applyMatrix4(inv);
    this.sea.update(dt, this.uniforms.camPos.value.clone().normalize(), this.meta.radius, zonal);
    // near and far to suit the height: a few metres up, the near plane must come in with the camera
    const d = this.camera.position.length(), alt = Math.max(d - (this.ground ?? 1), 1e-6);
    const near = THREE.MathUtils.clamp(alt * 0.3, 2e-6, 0.002), far = d + 1.2;
    if (Math.abs(near / this.camera.near - 1) > 0.05 || Math.abs(far / this.camera.far - 1) > 0.05) {
      this.camera.near = near; this.camera.far = far; this.camera.updateProjectionMatrix();
    }
    // the stars ride with the camera, just inside the far plane
    this.starField.position.copy(this.camera.position); this.starField.scale.setScalar(far * 0.9 / 60);
    this.starField.updateMatrixWorld();
    // inside the air: the sky comes up as the shell's glow goes
    const inAir = 1 - THREE.MathUtils.smoothstep(alt, 0.006, 0.05);
    this.airUniforms.fade.value = THREE.MathUtils.smoothstep(d, 1.05, 1.09);
    this.skyUniforms.amount.value = inAir; this.sky.visible = inAir > 0.002; this.uniforms.inAir.value = inAir;
    this.skyUniforms.up.value.copy(this.camera.position).normalize();
    this.skyUniforms.camR.value = d * this.meta.radius;
    // the fine ground's origin (ground-detail.js): moved only when the camera
    // is too high to see any of it, or very far off
    const camM = this.uniforms.camPos.value.clone().multiplyScalar(this.meta.radius);
    if (!this.detOrigin || (alt * this.meta.radius > 8000 && camM.distanceTo(this.detOrigin) > 2000) || camM.distanceTo(this.detOrigin) > 300e3) {
      const up = camM.clone().normalize();
      this.detOrigin = up.clone().multiplyScalar(this.meta.radius);
      const east = new THREE.Vector3(up.z, 0, -up.x); if (east.lengthSq() < 1e-10) east.set(1, 0, 0); east.normalize();
      this.uniforms.detE.value.copy(east); this.uniforms.detN.value.crossVectors(up, east).normalize();
    }
    this.uniforms.camOffM.value.copy(camM).sub(this.detOrigin);
    this.uniforms.detToWave.value.copy(this.detOrigin).addScaledVector(this.uniforms.waveAnchor.value, -this.meta.radius);
    this.camera.updateMatrixWorld();
    this.uniforms.viewToPlanet.value.setFromMatrix4(new THREE.Matrix4().copy(inv).multiply(this.camera.matrixWorld));
    this.sky.position.copy(this.camera.position); this.sky.scale.setScalar(far * 0.8); this.sky.updateMatrixWorld();
    this.starField.material.opacity = 1 - inAir; this.starField.visible = inAir < 0.995;
  }
  render() { this.renderer.render(this.scene, this.camera); }
}
