// 潮痕 from orbit, drawn with WebGL2 from the maps tools/vesper/bake-viewer.js
// takes out of the game's own Planet: albedo, height, the five habitats.
// The globe is a unit sphere in the chart's frame (lon 0 = +z, east = +x,
// north = +y). It is tilted by the axial tilt and spun about its own y axis.
import * as THREE from 'three';

const MAPS = 'design/vesper/viewer/', SOURCE = 'design/vesper/source/';
export const TINTS = { copperCoil: '#e6782a', windHarp: '#3cdcaa', tidalVane: '#ffd63c', frostWeave: '#c03cd0', saltWindow: '#ffffff' };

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

const PLANET_FS = /* glsl */`
  ${COMMON}
  uniform sampler2D albedoMap, heightMap, habA, habB, cloudMap;
  uniform vec3 sunDir, camPos;                 // in the planet's own frame
  uniform float radiusM, texW, texH, relief, cloudShift, cloudShadow, habOn;
  uniform vec3 habMaskA; uniform vec2 habMaskB;
  uniform vec3 tint0, tint1, tint2, tint3, tint4;
  uniform vec3 pick; uniform float pickOn, pickR;
  varying vec3 vDir, vPos;
  const vec3 SKY = vec3(0.30, 0.56, 1.0), SUN = vec3(1.0, 0.96, 0.9);

  void main() {
    vec3 d = normalize(vDir);
    Look l = lookOf(d);
    vec3 albedo = look(albedoMap, l).rgb;
    float h = look(heightMap, l).r;
    // the slope from the heights about: a footprint's worth apart, never less than a texel
    float su = max(1.0 / texW, max(abs(l.dx.x), abs(l.dy.x))), sv = max(1.0 / texH, max(abs(l.dx.y), abs(l.dy.y)));
    float hE = max(lookAt(heightMap, l, vec2(su, 0)).r, 0.0), hW = max(lookAt(heightMap, l, vec2(-su, 0)).r, 0.0);
    float hN = max(lookAt(heightMap, l, vec2(0, sv)).r, 0.0), hS = max(lookAt(heightMap, l, vec2(0, -sv)).r, 0.0);
    float lat = asin(clamp(d.y, -1.0, 1.0)), lon = atan(d.x, d.z);
    vec3 east = vec3(cos(lon), 0.0, -sin(lon)), north = vec3(-sin(lat) * sin(lon), cos(lat), -sin(lat) * cos(lon));
    float dE = 2.0 * PI * radiusM * max(cos(lat), 0.02) * su, dN = PI * radiusM * sv;
    vec3 n = h < 0.0 ? d : normalize(d - relief * ((hE - hW) / (2.0 * dE) * east + (hN - hS) / (2.0 * dN) * north));

    vec3 v = normalize(camPos - vPos);
    float day = smoothstep(-0.10, 0.25, dot(d, sunDir));
    float nl = max(dot(n, sunDir), 0.0) * smoothstep(-0.05, 0.12, dot(d, sunDir));
    vec3 col = albedo * (SUN * nl * 2.1 + SKY * 0.05 * day + vec3(0.004));
    // clouds cast their shadows a little down-sun
    vec3 cd = normalize(d + sunDir * 0.004);
    Look lc = lookOf(cd); lc.uv.x += cloudShift;
    col *= 1.0 - cloudShadow * 0.55 * look(cloudMap, lc).r;
    if (h < 0.0) {
      // open water: the sun's glint and the sky off the sea
      vec3 hv = normalize(sunDir + v); float nh = max(dot(d, hv), 0.0);
      float fres = 0.02 + 0.98 * pow(1.0 - max(dot(d, v), 0.0), 5.0);
      col += (SUN * (pow(nh, 260.0) * 2.2 + pow(nh, 30.0) * 0.10) + SKY * 0.35 * fres) * day;
    }
    // the air along the limb
    col += SKY * pow(1.0 - max(dot(d, v), 0.0), 3.0) * 0.55 * smoothstep(-0.25, 0.45, dot(d, sunDir));
    if (habOn > 0.0) {
      vec3 a = look(habA, l).rgb * habMaskA; vec2 b = look(habB, l).rg * habMaskB;
      float lit = 0.35 + 0.65 * max(nl, 0.0);
      col = mix(col, tint0 * lit, clamp(sqrt(a.r) * 1.2, 0.0, 1.0) * habOn);
      col = mix(col, tint2 * lit, clamp(sqrt(a.b) * 1.2, 0.0, 1.0) * habOn);
      col = mix(col, tint4 * lit, clamp(sqrt(b.g) * 1.2, 0.0, 1.0) * habOn);
      col = mix(col, tint3 * lit, clamp(sqrt(b.r) * 1.2, 0.0, 1.0) * habOn);
      col = mix(col, tint1 * lit, clamp(sqrt(a.g) * 1.2, 0.0, 1.0) * habOn);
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
  varying vec3 vDir, vPos;
  void main() { vDir = normalize(position); vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const CLOUD_FS = /* glsl */`
  ${COMMON}
  uniform sampler2D cloudMap; uniform vec3 sunDir, camPos; uniform float cloudShift, opacity;
  varying vec3 vDir, vPos;
  void main() {
    vec3 d = normalize(vDir); Look l = lookOf(d); l.uv.x += cloudShift;
    float c = look(cloudMap, l).r;
    float nl = smoothstep(-0.08, 0.35, dot(d, sunDir));
    vec3 v = normalize(camPos - vPos);
    float edge = 1.0 - pow(1.0 - max(dot(d, v), 0.0), 4.0);
    gl_FragColor = vec4(vec3(1.0, 0.98, 0.95) * (nl * 1.9 + 0.01), smoothstep(0.08, 0.75, c) * opacity * edge);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const AIR_VS = /* glsl */`
  varying vec3 vN, vW;
  void main() { vN = normalize(normalMatrix * normal); vW = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const AIR_FS = /* glsl */`
  uniform vec3 sunWorld; varying vec3 vN, vW;
  void main() {
    float i = pow(clamp(0.66 - dot(vN, vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 3.5);
    float lit = smoothstep(-0.35, 0.5, dot(vW, sunWorld));
    gl_FragColor = vec4(vec3(0.32, 0.6, 1.0) * i * lit * 2.2, 1.0);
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
    let got = 0; const files = ['albedo.png', 'height.png', 'habitat-a.png', 'habitat-b.png'].map((f) => MAPS + f).concat(SOURCE + 'clouds.png');
    const done = (url) => onProgress(0.1 + 0.75 * (++got / files.length), url);
    onProgress(0.1, 'maps.json');
    const [albedo, height, ha, hb, cloud] = await Promise.all(files.map((f) => pixels(f, done)));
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
    this.hw = w; this.hh = h;

    const tint = (id) => new THREE.Color(TINTS[id]);
    this.uniforms = {
      albedoMap: { value: texFromBitmap(albedo.bmp, THREE.SRGBColorSpace) }, heightMap: { value: heightTex },
      habA: { value: texFromBitmap(ha.bmp, THREE.NoColorSpace) }, habB: { value: texFromBitmap(hb.bmp, THREE.NoColorSpace) },
      cloudMap: { value: texFromBitmap(cloud.bmp, THREE.NoColorSpace) },
      sunDir: { value: new THREE.Vector3() }, camPos: { value: new THREE.Vector3() },
      radiusM: { value: meta.radius }, texW: { value: w }, texH: { value: h }, exag: { value: 8 }, relief: { value: 5 },
      cloudShift: { value: 0 }, cloudShadow: { value: 1 }, habOn: { value: 0 },
      habMaskA: { value: new THREE.Vector3(1, 1, 1) }, habMaskB: { value: new THREE.Vector2(1, 1) },
      tint0: { value: tint('copperCoil') }, tint1: { value: tint('windHarp') }, tint2: { value: tint('tidalVane') }, tint3: { value: tint('frostWeave') }, tint4: { value: tint('saltWindow') },
      pick: { value: new THREE.Vector3(0, 0, 1) }, pickOn: { value: 0 }, pickR: { value: 0.012 },
    };
    const planet = new THREE.Mesh(new THREE.SphereGeometry(1, 768, 384),
      new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: PLANET_VS, fragmentShader: PLANET_FS }));
    this.spin.add(planet); this.planet = planet;

    this.cloudUniforms = { cloudMap: this.uniforms.cloudMap, sunDir: this.uniforms.sunDir, camPos: this.uniforms.camPos, cloudShift: this.uniforms.cloudShift, opacity: { value: 0.9 } };
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(1.0075, 256, 128),
      new THREE.ShaderMaterial({ uniforms: this.cloudUniforms, vertexShader: CLOUD_VS, fragmentShader: CLOUD_FS, transparent: true, depthWrite: false }));
    this.spin.add(this.clouds);

    this.airUniforms = { sunWorld: { value: this.sun } };
    this.air = new THREE.Mesh(new THREE.SphereGeometry(1.045, 128, 64),
      new THREE.ShaderMaterial({ uniforms: this.airUniforms, vertexShader: AIR_VS, fragmentShader: AIR_FS, side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.tilt.add(this.air);

    this.scene.add(this.stars());
    this.tilt.rotation.z = meta.axialTilt;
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
    return new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false }));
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
      habitat: { copperCoil: A[k] / 255, windHarp: A[k + 1] / 255, tidalVane: A[k + 2] / 255, frostWeave: B[k] / 255, saltWindow: B[k + 1] / 255 },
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
    this.scene.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.spin.matrixWorld).invert();
    this.uniforms.sunDir.value.copy(this.sun).transformDirection(inv);
    this.uniforms.camPos.value.copy(this.camera.position).applyMatrix4(inv);
  }
  render() { this.renderer.render(this.scene, this.camera); }
}
