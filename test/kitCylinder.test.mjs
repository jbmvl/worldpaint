/* Un cylindre du kit est un volume fermé : chaque face regarde dehors. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Kit } from '../src/models/kit.js';

test('côtés et couvercles d’un cylindre, d’un cône et d’un évasement regardent dehors', () => {
  for (const [radiusBottom, radiusTop] of [[1, 1], [1, 0], [0, 1], [1, 1.3]]) {
    const kit = new Kit();
    kit.cylinder({ radiusBottom, radiusTop, height: 2, radial: 10, color: [1, 1, 1] });
    const { positions: p, normals: n } = kit;
    for (let i = 0; i < p.length; i += 9) {
      // Du cœur du volume vers le centre de la face.
      const out = [0, 1, 2].map((axis) => (p[i + axis] + p[i + 3 + axis] + p[i + 6 + axis]) / 3 - (axis === 1 ? 1 : 0));
      assert.ok(out[0] * n[i] + out[1] * n[i + 1] + out[2] * n[i + 2] > 0, `rayons ${radiusBottom}/${radiusTop}, triangle ${i / 9}`);
    }
  }
});
