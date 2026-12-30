// What the chart adds to a Planet that the landform cannot know of: the salt
// crust of the enclosed lee basin, the caps of land ice, and a handle for the
// Vesper tools (habitat queries, previews). Pure CPU; the WGSL land cover will
// take the same terms when the renderer is ported (see design/vesper/README.md).
import { chartIce, chartSalt } from './chart.js';
import { VESPER, VESPER_ID } from './world.js';
import { habitatAt } from './habitat.js';

const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const SALT = [0.70, 0.67, 0.61], CRUST = [0.48, 0.43, 0.37], ICE = [0.80, 0.84, 0.88], SEA_ICE = [0.70, 0.76, 0.82];

export function attachChart(planet) {
  if (planet.tuning?.chart !== VESPER_ID) return;
  planet.vesper = { ...VESPER, habitat: (dir, out, scale) => habitatAt(planet, dir, out, scale) };
  planet.chartGround = chartGroundFor(planet);
  planet.chartSea = chartSeaFor();
}

// The authored ground on anything with fieldAt and R: the Planet, or the
// terrain field the viewer's workers rebuild from a snapshot. `a` is linear
// RGB, edited in place; `tilt` is the tangent of the slope.
export function chartGroundFor(planet) {
  return (dir, h, tilt, a, leaves) => {
    const salt = chartSalt(dir.x, dir.y, dir.z);
    if (salt > 0.02 && !leaves) {
      // a pan where it lies flat, crusted polygons breaking up toward its rim
      const x = dir.x * planet.R, y = dir.y * planet.R, z = dir.z * planet.R;
      const poly = planet.fieldAt(x * 0.0011 + 3.1, y * 0.0011 + 3.1, z * 0.0011 + 3.1);
      // 白脊盐原: white ridges and pans in streaks, the lee's salmon dust between
      const streak = planet.fieldAt(x * 0.00021 + 9.7, y * 0.00021 + 9.7, z * 0.00021 + 9.7);
      const flat = 1 - smooth(0.04, 0.16, tilt), k = smooth(0.3, 0.95, salt) * flat * (0.35 + 0.65 * smooth(0.38, 0.62, streak));
      for (let i = 0; i < 3; i++) a[i] += (SALT[i] + (CRUST[i] - SALT[i]) * smooth(0.55, 0.8, poly) - a[i]) * k;
    }
    const ice = chartIce(dir.x, dir.y, dir.z);
    if (ice > 0.05 && h >= 0) {
      const k = smooth(0.3, 0.85, ice) * (1 - 0.5 * smooth(0.5, 1.2, tilt));
      for (let i = 0; i < 3; i++) a[i] += (ICE[i] - a[i]) * k;
    }
  };
}

// What lies below sea level under the ice of the chart (the ice shelf, the
// capped land, the white the concept draws on polar water): the landform
// levels a low front down to the water like any coast and leaves pools and
// inlets in it, and there they are frozen over. The chart has no ice on the
// open sea. `out` is a colour (linear), edited in place.
export function chartSeaFor() {
  return (dir, h, out) => {
    const k = smooth(0.3, 0.8, chartIce(dir.x, dir.y, dir.z));
    if (k > 0) out.setRGB(out.r + (SEA_ICE[0] - out.r) * k, out.g + (SEA_ICE[1] - out.g) * k, out.b + (SEA_ICE[2] - out.b) * k);
  };
}
