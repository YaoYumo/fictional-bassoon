// The drawn ground for the node tools (bake-eco-patches.js): the terrain
// field the viewer's tiles are built from (terrain-field.js), asked as the
// surface assets ask it (terrain-worker.js 'ground', 地形夸张 off): per unit
// direction the height (m, the estuaries drowned), the height as drawn, the
// drawn slope east and north (m/m), and by a great river the signed distance
// to its water's edge, its half width and how fresh the water at a mouth.
import fs from 'node:fs';
import { unpackSnapshot, terrainField, prepareRivers, nearGround, groundAt, TILE_DETAIL } from '../../src/vesper/viewer/terrain-field.js';

export function loadGround(dir = 'design/vesper/viewer/') {
  const field = terrainField(unpackSnapshot(fs.readFileSync(dir + 'terrain.json', 'utf8'), new Uint8Array(fs.readFileSync(dir + 'terrain.bin'))));
  field.rivers = prepareRivers(JSON.parse(fs.readFileSync(dir + 'rivers.json', 'utf8')), field);
  const R = field.R, f = Math.min(field.fullMaxFreq, TILE_DETAIL * R / 0.7), q = {}, g = [0, 0, 0, 0];
  let near = null;
  const drawn = (x, y, z) => { const l = Math.hypot(x, y, z); q.x = x / l; q.y = y / l; q.z = z / l; const h = groundAt(field, near, q, f, g)[0]; return h < 0 ? 0 : h; };
  return {
    field, R,
    // rivers about a centre (unit vector), for the points asked after
    about(c) { near = nearGround(field, c, 35e3 / R); },
    // the ground at a unit direction d: { h, drawn, gE, gN, edge, half, fresh }
    at(d, step = 1.5) {
      const { x, y, z } = d, r = 1 / Math.max(1e-9, Math.hypot(x, z));
      const ex = z * r, ez = -x * r, nx = -y * x * r, ny = 1 / r, nz = -y * z * r, k = step / R;
      const d0 = drawn(x, y, z), h = g[0], edge = g[1], half = g[2], fresh = g[3];
      const dE = drawn(x + ex * k, y, z + ez * k), dN = drawn(x + nx * k, y + ny * k, z + nz * k);
      return { h, drawn: d0, gE: (dE - d0) / step, gN: (dN - d0) / step, edge, half, fresh };
    },
  };
}
// a chart position (degrees) as a unit direction, and the east / south axes there
export function frameAt(latDeg, lonDeg) {
  const la = latDeg * Math.PI / 180, lo = lonDeg * Math.PI / 180, c = Math.cos(la);
  const A = { x: c * Math.sin(lo), y: Math.sin(la), z: c * Math.cos(lo) };
  const el = Math.hypot(A.z, A.x), E = { x: A.z / el, y: 0, z: -A.x / el };
  const N = { x: A.y * E.z - A.z * E.y, y: A.z * E.x - A.x * E.z, z: A.x * E.y - A.y * E.x };
  return { A, E, S: { x: -N.x, y: -N.y, z: -N.z } };
}
// the unit direction x m east and z m south of a frame's centre (as surface-scatter.js dirOf)
export function dirOf(F, x, z, R) {
  const { A, E, S } = F, px = A.x + (E.x * x + S.x * z) / R, py = A.y + (E.y * x + S.y * z) / R, pz = A.z + (E.z * x + S.z * z) / R, l = Math.hypot(px, py, pz);
  return { x: px / l, y: py / l, z: pz / l };
}
