// Apply an authored palette (hex stops, see VESPER_PALETTE) over the ramp that
// Planet.buildPalette made. `stops` and `col` are planet.js's own helpers, so
// the colours go through the same sRGB -> linear decode as every other world.
// The seabed stops come after the ocean-composition alignment, so they must
// stay in the composition's hue family (jade-shelf: teal); they only temper it.
export function applyTunedPalette(p, palette, { stops, col }) {
  if (!palette) return p;
  if (palette.land) p.land = stops(palette.land);
  if (palette.sea && p.sea) p.sea = stops(palette.sea);
  for (const key of ['forest', 'rock', 'snow', 'salt', 'beach']) if (palette[key]) p[key] = col(palette[key]);
  if (palette.cover) p.cover = palette.cover.map((c) => [...c]);
  return p;
}
