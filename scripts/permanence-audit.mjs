#!/usr/bin/env node
/*
 * permanence-audit — le même lieu, atteint par des chemins différents, porte-t-il
 * le même paysage ? (`demo/lab/permanence.html`)
 *
 *   node scripts/permanence-audit.mjs [--lieu lyon] [--lng … --lat …] [--root <dépôt>]
 *        [--away 700] [--depart=est,sud] [--radius 150] [--saison hiver] [--visite départ] [--detail 375]
 *        [--decale 115] [--portee 150] [--tout] [--json]
 *
 * Rend, par visite et par maillage, le nombre d'éléments (sommets ou instances)
 * perdus, gagnés, ou restés en place avec un autre aspect. Le « montage direct
 * refait » est le témoin : tout écart y serait un tirage non déterministe.
 * Entre parenthèses, l'écart médian des éléments perdus à leur plus proche voisin.
 * `--tout` liste aussi les maillages identiques.
 */
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const joined = args.find((a) => a.startsWith(`--${name}=`));
  if (joined) return joined.slice(name.length + 3);
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : args[i + 1];
};
const root = resolve(flag('root', join(import.meta.dirname, '..')));
const port = Number(process.env.PORT) || 4300 + Math.floor(Math.random() * 500);
const query = new URLSearchParams({ lieu: flag('lieu', 'station-montreuil-bellay') });
for (const name of ['lng', 'lat', 'saison', 'detail']) if (flag(name, null)) query.set(name, flag(name, null));

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
  .catch(() => import('/opt/node-tools/node_modules/playwright/index.js'))
  .catch(() => import('./cdpBrowser.mjs'))
  .then((m) => m.default ?? m);

const server = spawn(process.execPath, [join(root, 'demo/server.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ok, ko) => { server.stdout.once('data', ok); server.once('exit', (code) => ko(Error(`serveur arrêté : ${code}`))); });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('erreur de page :', e.message));
  await page.goto(`http://localhost:${port}/demo/lab/permanence.html?${query}`);
  await page.waitForFunction('window.permanenceLabReady === true', null, { timeout: 60000 });
  const options = { away: Number(flag('away', 700)), radius: Number(flag('radius', 150)), only: flag('visite', null), shifted: Number(flag('decale', 0)), reach: Number(flag('portee', 0)) };
  if (flag('depart', null)) options.from = flag('depart').split(',').map(Number);
  const result = await page.evaluate((o) => window.permanenceLab.run(o), options);
  if (args.includes('--json')) console.log(JSON.stringify(result));
  else for (const [visit, rows] of Object.entries(result)) {
    const differing = rows.filter((r) => r.lost + r.gained + r.changed);
    console.log(`\n${visit} : ${differing.length} maillages différents sur ${rows.length}`);
    for (const r of args.includes('--tout') ? rows : differing) {
      console.log(`  ${r.key.padEnd(48)} ${String(r.total).padStart(7)}  -${r.lost} +${r.gained} ~${r.changed}  (${r.shift === null ? '> 2' : r.shift} m)  ${r.examples.map((e) => `[${e}]`).join(' ')}`);
    }
  }
} finally {
  await browser.close();
  server.kill();
}
