// Builds terrain tiles for the viewer off the main thread (terrain-field.js).
import { unpackSnapshot, terrainField, buildTile, prepareRivers, TILE_DETAIL, COARSE } from './terrain-field.js';

let field = null;
self.onmessage = ({ data }) => {
  if (data.type === 'init') {
    field = terrainField(unpackSnapshot(data.json, new Uint8Array(data.bin)));
    if (data.rivers) field.rivers = prepareRivers(data.rivers, field);
    self.postMessage({ type: 'ready' });
    return;
  }
  if (data.type === 'ground') {
    // the ground at points for the scatter (surface-scatter.js): per unit
    // direction its height (m), its height as drawn (the coarse relief
    // exaggerated), and the drawn ground's slope east and north (m/m)
    const P = data.dirs, n = P.length / 3, out = new Float32Array(n * 4), R = field.R, s = data.step, e = data.exag;
    const f = Math.min(field.fullMaxFreq, TILE_DETAIL * R / 0.7), q = {};
    const drawn = (x, y, z) => { const l = Math.hypot(x, y, z); q.x = x / l; q.y = y / l; q.z = z / l; const h = field.height(q, f); return [h, h < 0 ? 0 : h + Math.max(field.height(q, COARSE), 0) * (e - 1)]; };
    for (let i = 0; i < n; i++) {
      const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2], r = 1 / Math.max(1e-9, Math.hypot(x, z));
      const ex = z * r, ez = -x * r, nx = -y * x * r, ny = 1 / r, nz = -y * z * r, k = s / R;
      const [h, d0] = drawn(x, y, z), [, dE] = drawn(x + ex * k, y, z + ez * k), [, dN] = drawn(x + nx * k, y + ny * k, z + nz * k);
      out[4 * i] = h; out[4 * i + 1] = d0; out[4 * i + 2] = (dE - d0) / s; out[4 * i + 3] = (dN - d0) / s;
    }
    self.postMessage({ type: 'ground', job: data.job, out }, [out.buffer]);
    return;
  }
  if (data.type === 'tile') {
    const t0 = performance.now(), tile = buildTile(field, data.tile);
    tile.key = data.tile.key; tile.ms = performance.now() - t0; tile.type = 'tile';
    self.postMessage(tile, [tile.rel.buffer, tile.dir.buffer, tile.h.buffer, tile.hp.buffer, tile.grad.buffer, tile.hc.buffer, tile.gradc.buffer, tile.rgb.buffer, tile.bed.buffer, tile.skirt.buffer, tile.riv.buffer, tile.flow.buffer, tile.fresh.buffer, tile.index.buffer]);
  }
};
