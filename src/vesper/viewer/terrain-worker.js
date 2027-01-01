// Builds terrain tiles for the viewer off the main thread (terrain-field.js).
import { unpackSnapshot, terrainField, buildTile, prepareRivers } from './terrain-field.js';

let field = null;
self.onmessage = ({ data }) => {
  if (data.type === 'init') {
    field = terrainField(unpackSnapshot(data.json, new Uint8Array(data.bin)));
    if (data.rivers) field.rivers = prepareRivers(data.rivers, field);
    self.postMessage({ type: 'ready' });
    return;
  }
  if (data.type === 'tile') {
    const t0 = performance.now(), tile = buildTile(field, data.tile);
    tile.key = data.tile.key; tile.ms = performance.now() - t0; tile.type = 'tile';
    self.postMessage(tile, [tile.rel.buffer, tile.dir.buffer, tile.h.buffer, tile.hp.buffer, tile.grad.buffer, tile.hc.buffer, tile.gradc.buffer, tile.rgb.buffer, tile.bed.buffer, tile.skirt.buffer, tile.riv.buffer, tile.flow.buffer, tile.index.buffer]);
  }
};
