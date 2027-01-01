// Builds a Vesper plant off the main thread. The generators are pure JS
// (src/vesper/flora); the meshes come back as transferable typed arrays.
import { makePlant } from '../flora/index.js';

self.onmessage = ({ data: { job, id, opts } }) => {
  try {
    const t = performance.now(), p = makePlant(id, opts), transfer = [];
    const meshes = p.M.map((m) => {
      transfer.push(m.p.buffer, m.n.buffer, m.uv.buffer, m.rgb.buffer, m.idx.buffer);
      return { name: m.name, mat: m.mat, tex: m.tex, part: m.part, p: m.p, n: m.n, uv: m.uv, rgb: m.rgb, idx: m.idx };
    });
    self.postMessage({ job, id, meshes, bounds: p.bounds, tri: p.tri, N: p.N, target: p.target, config: p.config, inst: p.inst, glints: p.glints, ms: performance.now() - t }, p.glints ? [...transfer, p.glints.buffer] : transfer);
  } catch (error) {
    self.postMessage({ job, id, error: String(error?.stack || error) });
  }
};
