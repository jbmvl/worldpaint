#!/usr/bin/env node
/*
 * prepare-decor — bâtit sous Node le décor des lieux de `demo/prepared/settings.js`
 * et l'écrit, compressé, dans `demo/prepared/<lieu>.wpd.gz`.
 *
 *   NODE_USE_ENV_PROXY=1 node scripts/prepare-decor.mjs [lieu…]
 *
 * À relancer dès que le moteur ou un thème change : la clé d'un décor ne voit
 * pas le code qui l'a bâti.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import * as THREE from 'three';
import './nodeCanvas.mjs';
import { createWorld } from '../src/index.js';
import { PLACES, WORLD_OPTIONS, vectorSource } from '../demo/prepared/settings.js';

const vector = await vectorSource();
for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(PLACES)) {
  const { lng, lat } = PLACES[name];
  const start = performance.now();
  const world = createWorld({ THREE, scene: new THREE.Scene(), vector, ...WORLD_OPTIONS });
  const bytes = await world.prepareDecor(lng, lat);
  const file = gzipSync(bytes, { level: 9 });
  await writeFile(join(import.meta.dirname, `../demo/prepared/${name}.wpd.gz`), file);
  console.log(`${name} : ${Math.round(performance.now() - start)} ms, ${(bytes.length / 1e6).toFixed(1)} Mo bruts, ${(file.length / 1e6).toFixed(2)} Mo à télécharger`);
  world.dispose();
}
process.exit(0);
