/*
 * monuments — les ouvrages qui ont leur propre modèle, posés par un point.
 *
 * Quand les emprises OSM ne peuvent pas rendre un édifice (une tour en
 * treillis extrudée depuis ses piles est un bloc plein), il reçoit ici un
 * modèle (`models/`), posé par `layers/monumentLayer.js`. Le bâti ne dessine
 * alors rien dans son carré : voir `monumentCovering`.
 *
 * `halfM` est le demi-côté du carré au sol, `yawDeg` son angle avec le nord,
 * `visibleM` la distance jusqu'où le modèle est monté.
 */

export const MONUMENTS = Object.freeze([
  // Centre et orientation relevés sur les quatre piles des tuiles, aux points cardinaux.
  { id: 'tour-eiffel', name: 'Tour Eiffel', kind: 'eiffelTower', lng: 2.2945, lat: 48.85826, yawDeg: 45, halfM: 66, visibleM: 15000 },
  // Relevés sur les emprises des tuiles.
  { id: 'arc-de-triomphe', name: 'Arc de Triomphe', kind: 'triumphalArch', lng: 2.29504, lat: 48.87378, yawDeg: 65, halfM: 26, visibleM: 5000 },
  { id: 'porte-de-brandebourg', name: 'Brandenburger Tor', kind: 'columnGate', lng: 13.3777, lat: 52.51628, yawDeg: -84, halfM: 35, visibleM: 3000 },
  { id: 'colisee', name: 'Colosseo', kind: 'amphitheatre', lng: 12.49232, lat: 41.8902, yawDeg: -20, halfM: 95, visibleM: 5000 },
].map(Object.freeze));

/** Monuments à portée de `here`, avec leur position de scène dans le repère `frame`. */
export function monumentsWithin(frame, here, list = MONUMENTS) {
  const found = [];
  for (const monument of list) {
    const p = frame.toLocal(monument.lng, monument.lat);
    if (Math.hypot(p.x - here.x, p.z - here.z) <= monument.visibleM) found.push({ ...monument, x: p.x, z: p.z });
  }
  return found;
}

/** Le monument, déjà placé par `monumentsWithin`, dont le carré contient le point, ou `null`. */
export function monumentCovering(placed, x, z) {
  for (const monument of placed) {
    const yaw = (monument.yawDeg * Math.PI) / 180;
    const dx = x - monument.x;
    const dz = z - monument.z;
    const u = dx * Math.cos(yaw) - dz * Math.sin(yaw);
    const v = dx * Math.sin(yaw) + dz * Math.cos(yaw);
    if (Math.max(Math.abs(u), Math.abs(v)) <= monument.halfM) return monument;
  }
  return null;
}

/** Le carré au sol de chaque monument placé, dans la forme des emprises publiées par `buildingLayer`. */
export function monumentFootprints(placed) {
  return placed.map(({ x, z, halfM, yawDeg }) => {
    const yaw = (yawDeg * Math.PI) / 180;
    const corner = (u, v) => ({ x: x + (u * Math.cos(yaw) + v * Math.sin(yaw)) * halfM, z: z + (-u * Math.sin(yaw) + v * Math.cos(yaw)) * halfM });
    return { x, z, ring: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)] };
  });
}
