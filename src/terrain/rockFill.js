/*
 * rockFill — les facettes raides que la teinte de roche saute sur une paroi
 * plus étroite qu'une maille.
 *
 * La roche est décidée par la pente lue aux sommets (`vSteep`, interpolée puis
 * coupée à mi-intervalle). Sur une marche que la maille ne tient pas — une
 * tranchée de quelques mètres, un ressaut du MNT —, chaque sommet moyenne la
 * paroi avec le plat voisin : la moitié des triangles de la paroi n'a que des
 * sommets « mous » et reste en herbe, entre des dents de roche. Le zébra est
 * fait de ces triangles-là, pourtant aussi raides que la paroi.
 *
 * Un triangle passe donc en roche quand sa propre facette dépasse un seuil bas
 * (`rockFillStart`) **et** qu'au moins deux de ses trois voisins de côté sont
 * déjà de la roche : il comble un trou dans une paroi. Raide mais isolé sur un
 * versant, il garde sa matière.
 *
 * La marque passe au shader dans `roadMask`, au-delà de 1 (`ROCK_FILL_FLAG`) :
 * pas d'attribut de plus. Un sommet est partagé par six triangles ; le shader
 * ne la retient que sur une facette elle-même au-delà du seuil bas, sans quoi
 * le pré plat qui touche la paroi la prendrait aussi.
 */

/** Ajouté à `roadMask` sur un sommet d'un triangle comblé ; le masque, lui, reste dans [0, 1]. */
export const ROCK_FILL_FLAG = 2;
/** Passes de comblement : assez pour un vide de quelques triangles. */
export const ROCK_FILL_PASSES = 3;

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Marque les sommets des triangles comblés d'une maille régulière de `n`×`n`
 * cellules, découpée comme `terrainBubble` (a, c, b puis b, c, d).
 *
 * @param {Float32Array} positions Sommets, x y z.
 * @param {Float32Array} normals Normales lissées par sommet.
 * @param {number} n Cellules par côté.
 * @param {{slopeStart:number, slopeEnd:number, rockFillStart:number}} look Seuils du thème, en pente relative (1 − n.y).
 * @param {Float32Array} roadMask Reçoit `ROCK_FILL_FLAG` en plus sur les sommets marqués.
 * @returns {number} triangles comblés.
 */
export function markRockFill(positions, normals, n, look, roadMask) {
  const { slopeStart, slopeEnd, rockFillStart } = look;
  if (!(rockFillStart < 1)) return 0;
  const side = n + 1;
  const steep = new Float32Array(side * side);
  for (let v = 0; v < steep.length; v++) steep[v] = smoothstep(slopeStart, slopeEnd, 1 - normals[v * 3 + 1]);

  // Triangle 2·cell (a, c, b) et 2·cell + 1 (b, c, d) : touché par la roche
  // dès qu'un sommet passe le seuil du shader. Sur une marche étroite, les
  // dents sont des triangles à moitié gris, que la coupe traverse.
  const rock = new Uint8Array(n * n * 2);
  let any = false;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * side + i, b = a + 1, c = a + side, d = c + 1;
      const cell = (j * n + i) * 2;
      if (Math.max(steep[a], steep[c], steep[b]) > 0.5) { rock[cell] = 1; any = true; }
      if (Math.max(steep[b], steep[c], steep[d]) > 0.5) { rock[cell + 1] = 1; any = true; }
    }
  }
  if (!any) return 0;

  const facetSteep = (p, q, r) => {
    const ux = positions[q * 3] - positions[p * 3], uy = positions[q * 3 + 1] - positions[p * 3 + 1], uz = positions[q * 3 + 2] - positions[p * 3 + 2];
    const vx = positions[r * 3] - positions[p * 3], vy = positions[r * 3 + 1] - positions[p * 3 + 1], vz = positions[r * 3 + 2] - positions[p * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    return 1 - Math.abs(ny) / Math.hypot(nx, ny, nz);
  };
  const isRock = (i, j, upper) => (i >= 0 && j >= 0 && i < n && j < n && rock[(j * n + i) * 2 + (upper ? 0 : 1)] ? 1 : 0);

  const mark = (p, q, r) => {
    for (const v of [p, q, r]) if (roadMask[v] < ROCK_FILL_FLAG) roadMask[v] += ROCK_FILL_FLAG;
  };
  // Un vide fait souvent plusieurs triangles : chaque passe comble ceux que
  // la précédente a bordés. Peu de passes, pour ne pas gagner un versant
  // raide de proche en proche.
  let filled = 0;
  for (let pass = 0; pass < ROCK_FILL_PASSES; pass++) {
    let added = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = j * side + i, b = a + 1, c = a + side, d = c + 1;
        const cell = (j * n + i) * 2;
        // Voisins de côté : (a, c, b) touche (b, c, d) de sa cellule, de la
        // cellule à gauche et de celle du dessus ; (b, c, d) l'inverse.
        if (rock[cell] !== 2) {
          const around = (rock[cell + 1] ? 1 : 0) + isRock(i - 1, j, false) + isRock(i, j - 1, false);
          if (around >= 2 && facetSteep(a, c, b) >= rockFillStart) { rock[cell] = 2; added++; mark(a, b, c); }
        }
        if (rock[cell + 1] !== 2) {
          const around = (rock[cell] ? 1 : 0) + isRock(i + 1, j, true) + isRock(i, j + 1, true);
          if (around >= 2 && facetSteep(b, c, d) >= rockFillStart) { rock[cell + 1] = 2; added++; mark(b, c, d); }
        }
      }
    }
    filled += added;
    if (!added) break;
  }
  return filled;
}
