#!/usr/bin/env node
/*
 * tree-board-shot — photographie la planche des arbres (`demo/lab/tree-board.html`) :
 * chaque silhouette du catalogue en été, automne et hiver.
 *
 *   node scripts/tree-board-shot.mjs <fichier.png> ['variants=0,5&cell=320']
 */

import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const [out = 'tree-board.png', params = ''] = process.argv.slice(2);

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

const port = 4180 + Math.floor(Math.random() * 500);
const server = spawn(process.execPath, ['demo/server.mjs'], { env: { ...process.env, PORT: String(port) } });
await new Promise((resolve) => server.stdout.once('data', resolve));

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const url = `http://localhost:${port}/demo/lab/tree-board.html${params ? `?${params}` : ''}`;
  // Une première page mesure la planche, la seconde la photographie à sa taille.
  let page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(url);
  await page.waitForFunction(() => window.treeBoardReady, null, { timeout: 120000 });
  const { width, height, count } = await page.evaluate(() => window.treeBoard);
  page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('favicon.ico') && errors.push(m.text()));
  await page.goto(url);
  await page.waitForFunction(() => window.treeBoardReady, null, { timeout: 120000 });
  await page.screenshot({ path: out });
  console.log(out, `${count} silhouettes`, `${width}×${height}`);
  if (errors.length) console.error('Erreurs de page :\n' + errors.join('\n'));
} finally {
  await browser.close();
  server.kill();
}
