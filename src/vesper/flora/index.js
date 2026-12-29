// Vesper's five plants (design/vesper: Flora atlas). Each species module
// exports { id, zh, en, defaults, seeds, params, make, mats }; make(opts)
// returns { M, bounds, tri, target, N, config } in metres (kit.js).
// Where each grows is src/vesper/habitat.js; the ids match.
import { species as copperCoil } from './copper-coil.js';
import { species as windHarp } from './wind-harp.js';
import { species as tidalVane } from './tidal-vane.js';
import { species as frostWeave } from './frost-weave.js';
import { species as saltWindow } from './salt-window.js';

export const FLORA = Object.freeze({ copperCoil, windHarp, tidalVane, frostWeave, saltWindow });

export function makePlant(id, opts = {}) {
  const sp = FLORA[id];
  if (!sp) throw new RangeError(`Unknown Vesper plant: ${id}`);
  return sp.make({ ...sp.defaults, ...opts });
}
