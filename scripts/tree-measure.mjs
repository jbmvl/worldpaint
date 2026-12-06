#!/usr/bin/env node
/*
 * tree-measure — le coût des arbres : triangles de chaque silhouette du
 * catalogue à ses trois niveaux de détail, puis une forêt pleine du banc
 * `demo/lab/forest.html` par mélange d'essences (appels de dessin, triangles,
 * ms par image). Sortie JSON, pour comparer deux états du catalogue.
 *
 *   node scripts/tree-measure.mjs [<fichier.json>] [--sans-foret]
 */

import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { treePrototype } from '../src/models/treeKit.js';
import { defaultTheme } from '../src/themes/default.js';
import { resolveTheme } from '../src/themes/theme.js';
import { winterTheme } from '../src/themes/winter.js';

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith('--'));
const withForest = !args.includes('--sans-foret');

const triangles = (variants, volume) => variants.map((v, i) => [0, 1, 2].map((d) => treePrototype(v, i, volume, d).positions.length / 9));
const { volume } = defaultTheme.trees;
const result = {
  prototypes: triangles(defaultTheme.trees.variants, volume),
  winterPrototypes: triangles(resolveTheme(winterTheme).trees.variants, volume),
};

// Mélanges : un pays de plaine, une montagne, une côte méditerranéenne.
const MIXES = {
  plaine: ['oak', 'beech', 'hornbeam', 'birch', 'ash', 'chestnut'],
  montagne: ['fir', 'spruce', 'larch', 'scots_pine', 'black_pine'],
  mediterranee: ['holm_oak', 'cork_oak', 'aleppo_pine', 'stone_pine', 'olive', 'eucalyptus'],
};

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    try {
      const require = createRequire(join(process.execPath, '..', '..', 'lib', 'node_modules', '/'));
      return require('playwright');
    } catch {
      return import('./cdpBrowser.mjs');
    }
  }
}

if (withForest) {
  const port = 4180 + Math.floor(Math.random() * 500);
  const server = spawn(process.execPath, ['demo/server.mjs'], { env: { ...process.env, PORT: String(port) } });
  await new Promise((resolve) => server.stdout.once('data', resolve));
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    result.forest = {};
    for (const [name, trees] of Object.entries(MIXES)) {
      const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
      await page.goto(`http://localhost:${port}/demo/lab/forest.html?essences=${trees.join(',')}`);
      await page.waitForFunction(() => window.forestLabReady, null, { timeout: 180000 });
      result.forest[name] = {};
      for (const view of ['sol', 'lisiere', 'haut']) {
        result.forest[name][view] = await page.evaluate(async (view) => {
          window.forestLab.set({ view, detail: 'auto' });
          const { calls, triangles, medianMs, worstMs, plants } = await window.forestLab.measure(40);
          return { calls, triangles, medianMs, worstMs, plants };
        }, view);
      }
      await page.close?.();
    }
  } finally {
    await browser.close();
    server.kill();
  }
}

const text = JSON.stringify(result);
if (out) writeFileSync(out, text);
console.log(text);
