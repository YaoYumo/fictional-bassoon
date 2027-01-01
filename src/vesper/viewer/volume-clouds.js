// Volumetric clouds for the Vesper viewer, in WebGL2.
//
// Close up (and at the limb) a cloud sheet has no thickness, so near the
// planet the 2D deck fades out and these take over. They are ray marched
// through a shell ~1.5–9 km up (raised with the terrain exaggeration):
//   * where there is cloud, and how much, is the same field as the 2D deck
//     (swirl map × climate × cover, clouds.js), so the hand-over is seamless;
//   * the shape inside a column is a tiling Perlin-Worley volume, eroded by
//     finer Worley noise; fuller columns tower higher;
//   * each sample is lit by a short march toward the sun (self-shadowing),
//     a two-lobe Henyey-Greenstein phase (silver lining against the sun),
//     a cheap multiple-scattering term, sky light and the planet's shadow.
// Cost: the march runs at a fraction of the screen resolution with a per-
// frame jitter, and a temporal pass reprojects and blends the last frames
// (history clamped to the current neighbourhood, so it does not ghost).
// The terrain's distance comes from a small depth pass (the near ground's
// tiles where there are any, else the globe), so peaks cut into the clouds;
// no cloud forms inside the ground, and it thins out over the last stretch
// above it, so a cloud meets a slope softly instead of in a hard line; and
// far clouds sink into the haze as the far ground does.
// Needs EXT_color_buffer_float; without it the 2D deck stays.
import * as THREE from 'three';
import { CLOUD_GLSL } from './clouds.js';
import { ATMO_GLSL } from './atmosphere.js';
import { cloudNoise } from './noise3d.js';

export const QUALITY = {
  medium: { scale: 0.5, steps: 48, light: 5 },
  high: { scale: 0.75, steps: 72, light: 6 },
};

const QUAD_VS = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// distance to the displaced terrain, stored as its reciprocal (cleared to 0 = nothing there)
const DEPTH_FS = /* glsl */`
  uniform vec3 camPos; varying vec3 vDir, vPos;
  void main() { gl_FragColor = vec4(1.0 / length(vPos - camPos), 0.0, 0.0, 1.0); }
`;

const MARCH_FS = /* glsl */`
  precision highp float;
  precision highp sampler3D;
  #define PI 3.141592653589793
  struct Look { vec2 uv; vec2 dx; vec2 dy; };
  ${CLOUD_GLSL}
  ${ATMO_GLSL}
  uniform sampler2D depthMap, heightMap; uniform sampler3D noiseVol; uniform float inAir;
  uniform mat4 invPVS; uniform vec3 camPos, sunDir;
  uniform float rBot, rTop, exag, sigmaK, noiseScale, pxRad, frame, radiusM;
  uniform int maxSteps, lightSteps;
  varying vec2 vUv;
  const vec3 SKY = vec3(0.30, 0.56, 1.0);

  vec2 sphere(vec3 o, vec3 d, float r) { float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c; if (h < 0.0) return vec2(-1.0); h = sqrt(h); return vec2(-b - h, -b + h); }
  float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / pow(1.0 + g2 - 2.0 * g * c, 1.5); }   // x 4 pi: isotropic = 1
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

  float column, hN;   // set by density(): the 2D field and the height in the shell
  float density(vec3 p, float lod, bool fine) {
    float r = length(p); hN = (r - rBot) / (rTop - rBot);
    if (hN <= 0.0 || hN >= 1.0) return 0.0;
    vec3 d = p / r; float lat = asin(clamp(d.y, -1.0, 1.0));
    vec2 uv = vec2(atan(d.x, d.z) / (2.0 * PI) + 0.5, lat / PI + 0.5);
    float f = cloudFieldAt(uv, lat, lod);
    column = f;
    float cov = smoothstep(0.03, 0.55, f);
    if (cov < 0.02) return 0.0;
    // none inside the ground (as the globe draws it, exaggerated), thinning
    // out over the last ~1.3 km (x exag) above it: a cloud wraps a slope
    float gr = 1.0 + max(textureLod(heightMap, uv, 0.0).r, 0.0) * exag / radiusM;
    cov *= smoothstep(gr, gr + 0.17 * (rTop - rBot), r);
    if (cov < 0.02) return 0.0;
    // fuller columns tower higher; rounded bases, softer tops
    float top = mix(0.28, 1.0, clamp(f * 1.05, 0.0, 1.0));
    float prof = smoothstep(0.0, 0.12, hN) * (1.0 - smoothstep(top * 0.45, top, hN));
    if (prof <= 0.0) return 0.0;
    // the noise lives in the planet's frame. The shell is drawn exag times
    // thicker than it is; the noise's height is squeezed only by sqrt(exag),
    // so that from the ground the towers are not stretched into tall streaks
    vec3 q = d * (1.0 + (r - 1.0) / sqrt(exag)) * noiseScale + vec3(cloudTime * 0.004, 0.0, cloudTime * 0.002);
    // two scales of billow: cloud clusters ~200 km, single towers ~50 km
    float n = textureLod(noiseVol, q, 0.0).r * 0.62 + textureLod(noiseVol, q * 0.27 + 0.37, 0.0).r * 0.38;
    float s = clamp((n - (1.0 - cov)) / max(cov, 0.05), 0.0, 1.0) * prof;
    if (!fine || s <= 0.0) return s * cov;
    // erode: wisps at the base, curled billows at the top
    float w = textureLod(noiseVol, q * 3.3 + vec3(0.0, cloudTime * 0.01, 0.0), 0.0).g;
    w = mix(w, 1.0 - w, clamp(hN * 3.0, 0.0, 1.0));
    return clamp((s - w * 0.32) / (1.0 - w * 0.32), 0.0, 1.0) * cov;
  }

  void main() {
    vec2 ndc = vUv * 2.0 - 1.0;
    vec4 a = invPVS * vec4(ndc, -1.0, 1.0), b = invPVS * vec4(ndc, 1.0, 1.0);
    vec3 ro = camPos, rd = normalize(b.xyz / b.w - a.xyz / a.w);
    vec2 tt = sphere(ro, rd, rTop);
    gl_FragColor = vec4(0.0);
    if (tt.y <= 0.0) return;
    float t0 = max(tt.x, 0.0), t1 = tt.y;
    vec2 tb = sphere(ro, rd, rBot);
    if (tb.x > 0.0) t1 = min(t1, tb.x);           // the near side of the shell only
    float g = textureLod(depthMap, vUv, 0.0).r, tg = g > 0.0 ? 1.0 / g : 1e9;
    t1 = min(t1, tg);                             // stop at the ground
    if (t1 <= t0) return;
    float H = rTop - rBot, len = t1 - t0;
    int n = int(clamp(len / H * 20.0, 12.0, float(maxSteps)));
    float dt = len / float(n), jit = fract(ign(gl_FragCoord.xy) + frame * 0.61803398);
    // mip level of the swirl map for this distance (texel ~ pi / 1536 rad)
    float lod = log2(max(pxRad * (t0 + 0.3 * len) / (PI / 1536.0), 1.0));
    // seen from the side (from low down, or at the limb) every texel of the
    // swirl map would stand up as its own thin tower, a streak top to bottom:
    // there the columns come from a blurrier mip, and the noise shapes them
    float graze = 1.0 - abs(dot(normalize(ro + rd * (t0 + 0.3 * len)), rd));
    lod = max(lod, 2.5 * smoothstep(0.6, 0.95, graze));
    float mu = dot(rd, sunDir), phase = mix(hg(mu, 0.62), hg(mu, -0.25), 0.3);
    float T = 1.0; vec3 L = vec3(0.0); vec2 tw = vec2(0.0);
    // the sunlight's colour where the ray enters the clouds (atmosphere.js)
    vec3 sunCol = sunTintAt((ro + rd * t0) * radiusM, sunDir, radiusM) * vec3(1.0, 0.97, 0.92);
    for (int i = 0; i < 160; i++) {
      if (i >= n || T < 0.02) break;
      float t = t0 + (float(i) + jit) * dt;
      vec3 p = ro + rd * t;
      // and softly where the ray meets it: the fine ground is not the globe
      float dens = density(p, lod, true) * smoothstep(0.0, 0.05 * H, tg - t);
      if (dens <= 0.002) continue;
      float h0 = hN;
      vec3 up = normalize(p); float sunUp = dot(up, sunDir);
      // toward the sun: a few growing steps
      float od = 0.0, ds = H * 0.035, tl = 0.0;
      for (int k = 0; k < 8; k++) {
        if (k >= lightSteps) break;
        tl += ds; od += density(p + sunDir * (tl - 0.5 * ds), lod + 1.0, k < 2) * ds; ds *= 1.9;
      }
      float beer = exp(-od * sigmaK), ms = max(beer, 0.32 * exp(-od * sigmaK * 0.2));
      // the planet's shadow and the sunset colour of low sun
      float lit = smoothstep(-0.035, 0.04, sunUp);
      float day = smoothstep(-0.12, 0.2, sunUp);
      vec3 S = sunCol * lit * 2.5 * (phase * beer + 0.55 * ms) + SKY * day * (0.06 + 0.12 * h0) + vec3(0.002);
      // the haze between, as over the far ground (planet-view.js): along the
      // way through the air, toward the pale sky at the horizon
      float path = min(t, 0.012 / max(abs(dot(up, rd)), 0.03));
      float hz = 1.0 - exp(-pow(path / 0.1, 1.42));
      S = mix(S, vec3(0.62, 0.72, 0.86) * day * 0.9, hz * 0.85 * (1.0 - inAir));
      float tr = exp(-dens * sigmaK * dt);
      L += T * S * (1.0 - tr); tw += vec2(t, 1.0) * T * (1.0 - tr);
      T *= tr;
    }
    // from inside the air, the air between as over the ground: the same
    // model as the sky's, out to the clouds' mean depth
    if (inAir > 0.0 && tw.y > 1e-3) {
      vec3 Ta, ins = atmScatter(ro * radiusM, rd, tw.x / tw.y * radiusM, sunDir, radiusM, 8, Ta);
      L = mix(L, L * Ta + ins * (1.0 - T), inAir);
    }
    gl_FragColor = vec4(L, 1.0 - T);
  }
`;

// blend this frame into the reprojected history
const ACCUM_FS = /* glsl */`
  precision highp float;
  uniform sampler2D cur, hist; uniform mat4 invPVS, prevPVS; uniform vec3 camPos;
  uniform float rMid, blend; uniform vec2 texel;
  varying vec2 vUv;
  void main() {
    vec4 c = texture(cur, vUv), lo = c, hi = c;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec4 s = texture(cur, vUv + vec2(i, j) * texel); lo = min(lo, s); hi = max(hi, s);
    }
    // where was this cloud last frame? take the point where the ray meets the middle of the deck
    vec2 ndc = vUv * 2.0 - 1.0;
    vec4 a = invPVS * vec4(ndc, -1.0, 1.0), b = invPVS * vec4(ndc, 1.0, 1.0);
    vec3 rd = normalize(b.xyz / b.w - a.xyz / a.w);
    float bb = dot(camPos, rd), cc = dot(camPos, camPos) - rMid * rMid, h = bb * bb - cc;
    float t = h > 0.0 ? -bb - sqrt(h) : -bb;
    vec4 pc = prevPVS * vec4(camPos + rd * max(t, 0.0), 1.0);
    vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
    if (blend >= 1.0 || pc.w <= 0.0 || any(lessThan(puv, vec2(0.0))) || any(greaterThan(puv, vec2(1.0)))) { gl_FragColor = c; return; }
    vec4 hs = clamp(texture(hist, puv), lo, hi);
    gl_FragColor = mix(hs, c, blend);
  }
`;

// onto the screen, over the planet (premultiplied), tone mapped like everything else
const COMPOSITE_FS = /* glsl */`
  uniform sampler2D clouds, depthMap; uniform float amount, debug;
  varying vec2 vUv;
  void main() {
    vec4 c = texture(clouds, vUv);
    if (debug == 1.0) { gl_FragColor = vec4(vec3(c.a), 1.0); return; }
    if (debug == 2.0) { gl_FragColor = vec4(vec3(texture(depthMap, vUv).r * 0.3), 1.0); return; }
    float a = c.a * amount;
    if (a < 0.002) discard;
    gl_FragColor = vec4(c.rgb / max(c.a, 1e-4), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb *= gl_FragColor.a;
  }
`;

export class VolumeClouds {
  /** @param {THREE.WebGLRenderer} renderer @param {import('./planet-view.js').PlanetView} planet */
  constructor(renderer, planet) {
    this.renderer = renderer; this.planet = planet;
    this.supported = renderer.capabilities.isWebGL2 !== false && !!renderer.extensions.get('EXT_color_buffer_float');
    this.quality = QUALITY.medium; this.frame = 0; this.fresh = true;
    if (!this.supported) return;
    const U = planet.uniforms;

    const { N, data } = cloudNoise(64);
    const vol = new THREE.Data3DTexture(data, N, N, N);
    vol.format = THREE.RGFormat; vol.type = THREE.UnsignedByteType; vol.unpackAlignment = 1;
    vol.wrapS = vol.wrapT = vol.wrapR = THREE.RepeatWrapping; vol.minFilter = vol.magFilter = THREE.LinearFilter;
    vol.generateMipmaps = false; vol.needsUpdate = true;

    this.depthMat = new THREE.ShaderMaterial({ uniforms: { heightMap: U.heightMap, exag: U.exag, radiusM: U.radiusM, camPos: U.camPos, lodK: U.lodK, lodF: U.lodF }, vertexShader: planet.planet.material.vertexShader, fragmentShader: DEPTH_FS });
    this.depthMesh = new THREE.Mesh(planet.planet.geometry, this.depthMat);
    this.depthMesh.matrixAutoUpdate = false;
    // the near ground's tiles, drawn first, keep the globe out where they are (stencil), as on screen
    const stencil = (ref, func, pass) => ({ stencilWrite: true, stencilRef: ref, stencilFunc: func, stencilWriteMask: pass === THREE.KeepStencilOp ? 0 : 0xff, stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: pass });
    Object.assign(this.depthMat, stencil(1, THREE.NotEqualStencilFunc, THREE.KeepStencilOp));
    this.tileDepthMat = new THREE.ShaderMaterial({ uniforms: this.depthMat.uniforms, vertexShader: planet.tileMaterial.vertexShader, fragmentShader: DEPTH_FS, ...stencil(1, THREE.AlwaysStencilFunc, THREE.ReplaceStencilOp) });
    this.depthScene = new THREE.Scene(); this.depthScene.add(this.depthMesh);

    this.marchU = {
      cloudMap: U.cloudMap, climateMap: U.climateMap, cloudShift: U.cloudShift, cloudTime: U.cloudTime, cover: U.cover,
      depthMap: { value: null }, heightMap: U.heightMap, radiusM: U.radiusM, noiseVol: { value: vol }, invPVS: { value: new THREE.Matrix4() }, camPos: U.camPos, sunDir: U.sunDir, inAir: U.inAir, hazeB: U.hazeB, hazeS: U.hazeS,
      rBot: { value: 1 }, rTop: { value: 1.01 }, exag: U.exag, sigmaK: { value: 1 }, noiseScale: { value: 1062 / 52 }, pxRad: { value: 0.001 }, frame: { value: 0 },
      maxSteps: { value: 48 }, lightSteps: { value: 5 },
    };
    this.accumU = { cur: { value: null }, hist: { value: null }, invPVS: this.marchU.invPVS, prevPVS: { value: new THREE.Matrix4() }, camPos: U.camPos, rMid: { value: 1 }, blend: { value: 1 }, texel: { value: new THREE.Vector2() } };
    this.compU = { clouds: { value: null }, depthMap: { value: null }, amount: { value: 1 }, debug: { value: { alpha: 1, depth: 2 }[new URLSearchParams(location.search).get('vdebug')] ?? 0 } };
    const quad = (fs, uniforms, extra = {}) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms, vertexShader: QUAD_VS, fragmentShader: fs, depthTest: false, depthWrite: false, ...extra }));
      m.frustumCulled = false; const s = new THREE.Scene(); s.add(m); return s;
    };
    this.marchScene = quad(MARCH_FS, this.marchU);
    this.accumScene = quad(ACCUM_FS, this.accumU);
    this.compScene = quad(COMPOSITE_FS, this.compU, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.size = new THREE.Vector2(); this.pvs = new THREE.Matrix4(); this.prev = new THREE.Matrix4();
  }

  setQuality(q) { this.quality = QUALITY[q] ?? QUALITY.medium; this.w = 0; }

  // render targets at the march resolution
  ensure() {
    const r = this.renderer, s = r.getDrawingBufferSize(this.size), k = this.quality.scale;
    const w = Math.max(64, Math.round(s.x * k)), h = Math.max(36, Math.round(s.y * k));
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h; this.fresh = true;
    for (const t of [this.depthRT, this.marchRT, this.histA, this.histB]) t?.dispose();
    const rt = (opts) => new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, ...opts });
    this.depthRT = rt({ type: THREE.FloatType, format: THREE.RedFormat, depthBuffer: true, stencilBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.marchRT = rt({ type: THREE.HalfFloatType });
    this.histA = rt({ type: THREE.HalfFloatType }); this.histB = rt({ type: THREE.HalfFloatType });
    this.accumU.texel.value.set(1 / w, 1 / h);
  }

  /** Draw over what is already on screen. `amount` 0..1 fades the whole layer; `tiles` the near ground (terrain-tiles.js). */
  render(camera, amount, tiles = null) {
    if (!this.supported || amount <= 0.001) { this.fresh = true; return; }
    this.ensure();
    const r = this.renderer, p = this.planet, U = p.uniforms, M = this.marchU, q = this.quality;
    const exag = U.exag.value, R = U.radiusM.value;
    // the deck: bases 1.5 km, tops up to 9 km, raised with the terrain exaggeration
    M.rBot.value = 1 + 1500 * exag / R; M.rTop.value = 1 + 9000 * exag / R;
    this.accumU.rMid.value = 1 + 4000 * exag / R;
    // the same optical depth through a column whatever the exaggeration
    M.sigmaK.value = 16 / (M.rTop.value - M.rBot.value);
    M.pxRad.value = THREE.MathUtils.degToRad(camera.fov) / this.h;
    M.maxSteps.value = q.steps; M.lightSteps.value = q.light; M.frame.value = this.frame++ % 64;
    // clip space -> the planet's own frame (where camPos and sunDir already are)
    this.pvs.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(p.spin.matrixWorld);
    M.invPVS.value.copy(this.pvs).invert();

    const prevTarget = r.getRenderTarget(), prevClear = r.getClearColor(new THREE.Color()), prevAlpha = r.getClearAlpha(), prevAuto = r.autoClear;
    r.setClearColor(0x000000, 0); r.autoClear = true;
    // 1. the terrain's distance
    this.depthMesh.matrix.copy(p.spin.matrixWorld); this.depthMesh.matrixWorldNeedsUpdate = true;
    r.setRenderTarget(this.depthRT); r.clear(true, true, true); r.autoClear = false;
    const drawn = [];
    for (const t of tiles?.tiles.values() ?? []) if (t.mesh.visible) { drawn.push([t.mesh, t.mesh.material]); t.mesh.material = this.tileDepthMat; }
    if (drawn.length) r.render(tiles.group, camera);
    for (const [m, mat] of drawn) m.material = mat;
    r.render(this.depthScene, camera);
    r.autoClear = true;
    // 2. march
    M.depthMap.value = this.depthRT.texture;
    r.setRenderTarget(this.marchRT); r.render(this.marchScene, this.quadCam);
    // 3. accumulate
    const A = this.accumU;
    A.cur.value = this.marchRT.texture; A.hist.value = this.histA.texture; A.prevPVS.value.copy(this.prev);
    A.blend.value = this.fresh ? 1 : 0.14;
    r.setRenderTarget(this.histB); r.render(this.accumScene, this.quadCam);
    [this.histA, this.histB] = [this.histB, this.histA];
    this.prev.copy(this.pvs); this.fresh = false;
    // 4. composite
    r.setRenderTarget(prevTarget); r.autoClear = false;
    this.compU.clouds.value = this.histA.texture; this.compU.depthMap.value = this.depthRT.texture; this.compU.amount.value = amount;
    r.render(this.compScene, this.quadCam);
    r.autoClear = prevAuto; r.setClearColor(prevClear, prevAlpha);
  }
}
