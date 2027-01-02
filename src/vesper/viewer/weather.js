// How far one sees over the ground where the camera is, from the region and
// the weather there ("自动" 地面能见度 / 雾层高度): the same climate the cloud
// deck is drawn from (clouds.js climate(): how much water the air carries, R,
// and the low sea fog, G) and the cloud over the place right now (the swirl
// map, drifting with the cloud shift, times the climate and the 云量 slider,
// as the cloud shader has it).
//
//   - dry air (the lee of the crater rims, the horse latitudes, the salt
//     flats): 60–100 km, the haze thin and high;
//   - wet air (the windward coasts, the ring sea): 20–40 km;
//   - overcast: a third to a half less;
//   - the sea fog corridors (the west breach, the cold-current coasts, where
//     the 风梳木 comb the fog): a few km, down to ~1 km in the thick of it,
//     the fog lying low (150–300 m);
//   - 白脊盐原: dust, 30–45 km at most, the haze up to ~2 km.
// Both follow the camera smoothly (a few seconds), in log space.
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const DEG = Math.PI / 180;

export class AutoAir {
  constructor(planet) {
    this.planet = planet;
    this.V = null; this.H = null; this.t = 1e9; this.target = null; this.info = null;
  }

  // a byte map (row 0 north, column 0 at −180°), bilinear, channel c of k
  static sample(map, k, c, lon, lat) {
    const { w, h, data } = map, x = (lon / (2 * Math.PI) + 0.5) * w - 0.5, y = clamp((0.5 - lat / Math.PI) * h - 0.5, 0, h - 1);
    const i0 = Math.floor(x), j0 = Math.floor(y), fx = x - i0, fy = y - j0, j1 = Math.min(h - 1, j0 + 1);
    const at = (i, j) => data[k * (j * w + (((i % w) + w) % w)) + c];
    return ((at(i0, j0) * (1 - fx) + at(i0 + 1, j0) * fx) * (1 - fy) + (at(i0, j1) * (1 - fx) + at(i0 + 1, j1) * fx) * fy) / 255;
  }

  // the visibility (m) and the haze's height (m) the region and the weather give at a unit direction (planet frame)
  at(dir) {
    const p = this.planet, cli = p.climate, cl = p.cloudPx, U = p.uniforms;
    const lon = Math.atan2(dir.x, dir.z), lat = Math.asin(clamp(dir.y, -1, 1)), a = Math.abs(lat) / DEG;
    const wet = cli ? AutoAir.sample(cli, 2, 0, lon, lat) : 0.5, seaFog = cli ? AutoAir.sample(cli, 2, 1, lon, lat) : 0;
    const cover = U.cover.value;
    // the cloud over the place and ~25 km round it (the swirl map is ~10 km a texel)
    let over = 0;
    if (cl) {
      const shift = U.cloudShift.value * 2 * Math.PI, r = 25e3 / p.meta.radius;
      for (const [du, dv] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const la = lat + dv * r, lo = lon + du * r / Math.max(0.1, Math.cos(lat)) + shift;
        const field = AutoAir.sample(cl, 4, 0, lo, la) * (0.45 + 1.0 * (cli ? AutoAir.sample(cli, 2, 0, lo - shift, la) : 0.5)) * cover;
        over += smooth(0.06, 0.62, field) / 5;
      }
    }
    // the clear-air visibility from how wet the air is (km, log-spaced)
    let V = Math.exp(Math.log(100) + (Math.log(22) - Math.log(100)) * smooth(0.25, 0.8, wet));
    V *= 1 - 0.5 * over;
    // the sea fog: where the climate lays it and the cloud is about (the cover slider thickens it)
    const fog = clamp(seaFog * clamp(cover, 0, 1.4) * 1.6) * (0.55 + 0.45 * over);
    V *= 1 - 0.96 * smooth(0.05, 0.75, fog);
    // polar air: clear but often overcast; 白脊盐原: dust
    V *= 1 + 0.3 * smooth(62, 78, a) * (1 - over);
    const sb = p.meta.saltBasin, salt = sb ? 1 - smooth(300e3, 700e3, angle(dir, sb.lonDeg, sb.latDeg) * p.meta.radius) : 0;
    V = V * (1 - salt) + Math.min(V, 38) * salt;
    V = clamp(V, 0.6, 100) * 1000;
    // the haze's height: low under sea fog, high in dry air and over the dust
    let H = Math.exp(Math.log(1400) + (Math.log(450) - Math.log(1400)) * smooth(0.3, 0.8, wet));
    H = H * (1 - smooth(0.05, 0.6, fog)) + 160 * smooth(0.05, 0.6, fog);
    H = H * (1 - salt) + 2000 * salt;
    const what = fog > 0.3 ? '海雾' : salt > 0.5 ? '盐原扬尘' : wet > 0.62 ? '湿润' : wet < 0.35 ? '干燥' : '温和';
    const sky = over > 0.65 ? '阴' : over > 0.3 ? '多云' : '晴';
    return { V, H, info: `${what} · ${sky}` };
  }

  // follow the camera (dir: unit, planet frame); returns { V, H, info }
  update(dt, dir) {
    this.t += dt;
    if (this.t > 0.5 || !this.target) { this.target = this.at(dir); this.t = 0; }
    const T = this.target;
    if (this.V == null) { this.V = T.V; this.H = T.H; }
    const k = 1 - Math.exp(-dt / 2.5);
    this.V = Math.exp(Math.log(this.V) + (Math.log(T.V) - Math.log(this.V)) * k);
    this.H = Math.exp(Math.log(this.H) + (Math.log(T.H) - Math.log(this.H)) * k);
    this.info = T.info;
    return { V: this.V, H: this.H, info: T.info };
  }
}

// the angle (rad) between a unit direction and a chart position
function angle(d, lonDeg, latDeg) {
  const lo = lonDeg * DEG, la = latDeg * DEG, c = Math.cos(la);
  return Math.acos(clamp(d.x * c * Math.sin(lo) + d.y * Math.sin(la) + d.z * c * Math.cos(lo), -1, 1));
}
