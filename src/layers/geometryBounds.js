/**
 * La sphère englobante d'un grand tampon, par lots : la même que
 * `computeBoundingSphere` de three.js (centre de la boîte, puis sommet le plus
 * éloigné), sans tenir la page le temps d'un maillage entier.
 */
const VALUES_PER_STEP = 2048 * 3;

export function* geometryBoundsSteps(THREE, geometry) {
  const positions = geometry.attributes.position.array;
  if (!positions.length) { geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0); return; }
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let start = 0; start < positions.length; start += VALUES_PER_STEP) {
    const end = Math.min(positions.length, start + VALUES_PER_STEP);
    for (let i = start; i < end; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
    }
    yield;
  }
  const center = new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
  let radiusSquared = 0;
  for (let start = 0; start < positions.length; start += VALUES_PER_STEP) {
    const end = Math.min(positions.length, start + VALUES_PER_STEP);
    for (let i = start; i < end; i += 3) {
      const x = positions[i] - center.x, y = positions[i + 1] - center.y, z = positions[i + 2] - center.z;
      radiusSquared = Math.max(radiusSquared, x * x + y * y + z * z);
    }
    yield;
  }
  geometry.boundingSphere = new THREE.Sphere(center, Math.sqrt(radiusSquared));
}
