/*
 * demo/ride.js — suivre la route : la caméra avance sur sa voie comme le ferait
 * le mobile d'un jeu, avec les seules questions que le moteur sait entendre
 * (`roadSnapAt`, `roadLaneAt`, `roadPositionAt`). Aucun itinéraire : à chaque
 * carrefour, elle prend la branche la plus droite.
 */

const EYE_M = 1.6;
const PROBE_INTERVAL_S = 0.1;
const START_RADIUS_M = 200;
const PROBE_RADIUS_M = 6;
/** Caps essayés autour du cap courant, du plus droit au demi-tour. */
const TURNS = [0, ...Array.from({ length: 18 }, (_, i) => [(i + 1) * 10, -(i + 1) * 10]).flat()].map((deg) => (deg * Math.PI) / 180);

/**
 * @param {{getWorld: () => Object|null, position: {x: number, y: number, z: number}}} context
 *        `position` est déplacée en place.
 */
export function createRide({ getWorld, position }) {
  let active = false;
  let heading = 0; // radians, 0 vers -z, positif vers +x
  let wanted = 0;
  let probeIn = 0;

  const direction = (angle) => ({ x: Math.sin(angle), z: -Math.cos(angle) });
  const turnTo = (angle) => Math.atan2(Math.sin(angle - heading), Math.cos(angle - heading));

  /** Le centre de sa voie `reach` mètres devant, au cap le plus droit possible. */
  function aim(world, reach) {
    let best = null;
    for (const turn of TURNS) {
      const dir = direction(heading + turn);
      const x = position.x + dir.x * reach;
      const z = position.z + dir.z * reach;
      const at = world.frame.toLngLat(x, z);
      const to = world.frame.toLngLat(x + dir.x * 8, z + dir.z * 8);
      const lane = world.roadLaneAt(at.lng, at.lat, { aheadLng: to.lng, aheadLat: to.lat, radius: PROBE_RADIUS_M });
      if (!lane) continue;
      const shift = (lane.own.inner + lane.own.outer) / 2;
      const cost = Math.abs(shift) + Math.abs(turn) * 6;
      if (!best || cost < best.cost) best = { cost, x: x - dir.z * shift, z: z + dir.x * shift };
      // Un cap plus tourné ne peut plus faire mieux.
      if (best.cost <= Math.abs(turn) * 6) break;
    }
    return best;
  }

  return {
    get active() { return active; },
    /** @returns {boolean} faux sans route à portée. */
    start(startHeading) {
      const world = getWorld();
      if (!world?.frame) return false;
      heading = wanted = startHeading;
      const dir = direction(heading);
      const at = world.frame.toLngLat(position.x, position.z);
      const to = world.frame.toLngLat(position.x + dir.x * 20, position.z + dir.z * 20);
      const snapped = world.roadSnapAt(at.lng, at.lat, { aheadLng: to.lng, aheadLat: to.lat, radius: START_RADIUS_M });
      if (!snapped) return false;
      const local = world.frame.toLocal(snapped.lng, snapped.lat);
      position.x = local.x;
      position.z = local.z;
      position.y = world.roadPositionAt(snapped.lng, snapped.lat, EYE_M).y;
      probeIn = 0;
      active = true;
      return true;
    },
    stop() { active = false; },
    /** Avance d'une image ; rend le virage pris, en radians, pour tourner le regard d'autant. */
    advance(delta, speed) {
      const world = getWorld();
      if (!active || !world?.frame) return 0;
      probeIn -= delta;
      if (probeIn <= 0) {
        probeIn = PROBE_INTERVAL_S;
        const target = aim(world, Math.max(7, speed * 0.7));
        if (target) wanted = Math.atan2(target.x - position.x, position.z - target.z);
      }
      const turn = turnTo(wanted) * Math.min(1, delta * Math.max(3, speed * 0.4));
      heading += turn;
      const dir = direction(heading);
      position.x += dir.x * speed * delta;
      position.z += dir.z * speed * delta;
      const at = world.frame.toLngLat(position.x, position.z);
      const to = world.frame.toLngLat(position.x + dir.x * 10, position.z + dir.z * 10);
      const { y } = world.roadPositionAt(at.lng, at.lat, EYE_M, { aheadLng: to.lng, aheadLat: to.lat, y: position.y });
      position.y += (y - position.y) * Math.min(1, delta * 12);
      return turn;
    },
  };
}
