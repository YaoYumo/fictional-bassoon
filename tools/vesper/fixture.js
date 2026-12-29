// The Vesper body exactly as the game assembles it: catalogue record ->
// generateSystemSpec -> applySystemBodyTuning -> Planet. Shared by the Vesper
// tests and preview tools.
import { Vector3 } from 'three';
import { GalaxyCatalog } from '../../src/galaxy-layout.js';
import { generateSystemSpec } from '../../src/astronomy.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../../src/world-config.js';
import { VESPER_BODY_ID, VESPER_SYSTEM_ID } from '../../src/vesper/world.js';

export function vesperBody() {
  const galaxyId = ACTIVE_GALAXY_ID, seed = getGalaxyConfig(galaxyId).seed;
  const star = new GalaxyCatalog(seed).getSystem(VESPER_SYSTEM_ID);
  const tuningOf = (bodyId) => resolveBodyTuning({ galaxyId, seed, systemId: star.id, bodyId });
  const system = applySystemBodyTuning(generateSystemSpec(seed, star), tuningOf);
  const spec = system.bodies.find((body) => body.bodyId === VESPER_BODY_ID);
  return { seed, star, system, spec, tuning: tuningOf(VESPER_BODY_ID) };
}

export async function vesperPlanet() {
  const { Planet } = await import('../../src/planet.js');
  const { spec, tuning } = vesperBody();
  return new Planet({ ...spec, tuning, posUniv: new Vector3(), deferRoots: true });
}
