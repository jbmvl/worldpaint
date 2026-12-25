/*
 * rockFill — quels triangles de la bulle sont de la roche.
 *
 * La roche se décide par triangle entier, sur sa propre facette : une coupe de
 * la pente interpolée entre les sommets traversait les triangles d'une paroi
 * plus étroite qu'une maille, où chaque sommet moyenne la paroi avec le plat
 * voisin, et y dessinait des dents.
 *
 * Un triangle est de la roche quand sa facette passe le milieu de l'intervalle
 * de pente du thème (`slopeStart`, `slopeEnd`), le seuil du relief lointain.
 * Entre `rockFillStart` et ce milieu, il le devient aussi quand au moins deux
 * de ses trois voisins de côté le sont : il comble un trou dans une paroi.
 * Raide mais isolé sur un versant, il garde sa matière.
 *
 * La marque passe au shader dans `roadMask`, au-delà de 1 (`ROCK_FILL_FLAG`) :
 * pas d'attribut de plus. Un sommet est partagé par six triangles ; le shader
 * ne retient que les triangles dont les trois sommets sont marqués, et dont la
 * facette dessinée passe encore `rockFillStart`, sans quoi le pré plat cerné
 * de roche la prendrait aussi.
 */

/** Ajouté à `roadMask` sur un sommet d'un triangle de roche ; le masque, lui, reste dans [0, 1]. */
export const ROCK_FILL_FLAG = 2;
/** Passes de comblement : assez pour un vide de quelques triangles. */
export const ROCK_FILL_PASSES = 3;

/** Vrai si la facette de côtés u et v est à coup sûr sous le seuil dont `flat2` est le carré ; faux pour une facette sans aire. */
function isFlat(ux, uy, uz, vx, vy, vz, flat2) {
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  return ny * ny > flat2 * (nx * nx + ny * ny + nz * nz);
}

/**
 * Marque les sommets des triangles de roche d'une maille régulière de `n`×`n`
 * cellules, découpée comme `terrainBubble` (a, c, b puis b, c, d).
 *
 * @param {Float32Array} positions Sommets, x y z.
 * @param {number} n Cellules par côté.
 * @param {{slopeStart:number, slopeEnd:number, rockFillStart:number}} look Seuils du thème, en pente relative (1 − n.y).
 * @param {Float32Array} roadMask Reçoit `ROCK_FILL_FLAG` en plus sur les sommets marqués.
 * @returns {number} triangles de roche.
 */
export function markRockFill(positions, n, look, roadMask) {
  const { slopeStart, slopeEnd, rockFillStart } = look;
  const side = n + 1;
  const facetSteep = (p, q, r) => {
    const ux = positions[q * 3] - positions[p * 3], uy = positions[q * 3 + 1] - positions[p * 3 + 1], uz = positions[q * 3 + 2] - positions[p * 3 + 2];
    const vx = positions[r * 3] - positions[p * 3], vy = positions[r * 3 + 1] - positions[p * 3 + 1], vz = positions[r * 3 + 2] - positions[p * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    return 1 - Math.abs(ny) / Math.sqrt(nx * nx + ny * ny + nz * nz);
  };
  const markVertex = (v) => { if (roadMask[v] < ROCK_FILL_FLAG) roadMask[v] += ROCK_FILL_FLAG; };
  const mark = (p, q, r) => { markVertex(p); markVertex(q); markVertex(r); };

  // Triangle 2·cell (a, c, b) et 2·cell + 1 (b, c, d).
  const cut = (slopeStart + slopeEnd) / 2;
  const rock = new Uint8Array(n * n * 2);
  let count = 0;
  // Presque tout est plat : comparer les carrés l'écarte sans racine ni
  // division. La marge laisse les cas serrés au calcul exact.
  const flat = 1 - cut + 1e-6;
  const flat2 = flat > 0 ? flat * flat : Infinity;
  let top = n, bottom = -1;
  for (let j = 0; j < n; j++) {
    const before = count;
    let b = j * side, d = b + side;
    let bx = positions[b * 3], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
    let dx = positions[d * 3], dy = positions[d * 3 + 1], dz = positions[d * 3 + 2];
    for (let i = 0; i < n; i++) {
      const a = b, c = d, ax = bx, ay = by, az = bz, cx = dx, cy = dy, cz = dz;
      b++;
      d++;
      bx = positions[b * 3]; by = positions[b * 3 + 1]; bz = positions[b * 3 + 2];
      dx = positions[d * 3]; dy = positions[d * 3 + 1]; dz = positions[d * 3 + 2];
      const cell = (j * n + i) * 2;
      if (!isFlat(cx - ax, cy - ay, cz - az, bx - ax, by - ay, bz - az, flat2) && facetSteep(a, c, b) >= cut) { rock[cell] = 1; count++; mark(a, b, c); }
      if (!isFlat(cx - bx, cy - by, cz - bz, dx - bx, dy - by, dz - bz, flat2) && facetSteep(b, c, d) >= cut) { rock[cell + 1] = 1; count++; mark(b, c, d); }
    }
    if (count > before) {
      if (top === n) top = j;
      bottom = j;
    }
  }
  if (!count || !(rockFillStart < cut)) return count;

  const isRock = (i, j, upper) => (i >= 0 && j >= 0 && i < n && j < n && rock[(j * n + i) * 2 + (upper ? 0 : 1)] ? 1 : 0);

  // Un vide fait souvent plusieurs triangles : chaque passe comble ceux que
  // la précédente a bordés. Peu de passes, pour ne pas gagner un versant
  // raide de proche en proche.
  for (let pass = 0; pass < ROCK_FILL_PASSES; pass++) {
    let added = 0;
    // Un triangle comblé borde de la roche : une rangée d'écart au plus, et la
    // rangée comblée porte la suivante dans la même passe.
    for (let j = Math.max(0, top - 1); j < n && j <= bottom + 1; j++) {
      const before = added;
      for (let i = 0; i < n; i++) {
        const a = j * side + i, b = a + 1, c = a + side, d = c + 1;
        const cell = (j * n + i) * 2;
        // Voisins de côté : (a, c, b) touche (b, c, d) de sa cellule, de la
        // cellule à gauche et de celle du dessus ; (b, c, d) l'inverse.
        if (!rock[cell]) {
          const around = (rock[cell + 1] ? 1 : 0) + isRock(i - 1, j, false) + isRock(i, j - 1, false);
          if (around >= 2 && facetSteep(a, c, b) >= rockFillStart) { rock[cell] = 2; added++; mark(a, b, c); }
        }
        if (!rock[cell + 1]) {
          const around = (rock[cell] ? 1 : 0) + isRock(i + 1, j, true) + isRock(i, j + 1, true);
          if (around >= 2 && facetSteep(b, c, d) >= rockFillStart) { rock[cell + 1] = 2; added++; mark(b, c, d); }
        }
      }
      if (added > before) {
        top = Math.min(top, j);
        bottom = Math.max(bottom, j);
      }
    }
    count += added;
    if (!added) break;
  }
  return count;
}
