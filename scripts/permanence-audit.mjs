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
 * Une ligne par visite, puis ses maillages les plus touchés ; `--tout` les
 * liste tous, identiques compris, avec des exemples de positions.
 */
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';

const SHOWN = 6;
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
  page.on('pageerror', (e) => { process.exitCode = 1; console.error('erreur de page :', e.message); });
  // Une couche en échec ne lève rien : elle prévient, et deux décors également incomplets se ressemblent.
  const partial = new Set();
  page.on('console', (m) => {
    const line = m.text().split('\n')[0];
    if (!/partiel|non semée|interrompus|impossible/.test(line) || partial.has(line)) return;
    partial.add(line);
    process.exitCode = 1;
    console.error('décor incomplet :', line);
  });
  await page.goto(`http://localhost:${port}/demo/lab/permanence.html?${query}`);
  await page.waitForFunction('window.permanenceLabReady === true', null, { timeout: 60000 });
  const options = { away: Number(flag('away', 700)), radius: Number(flag('radius', 150)), only: flag('visite', null), shifted: Number(flag('decale', 0)), reach: Number(flag('portee', 0)) };
  if (flag('depart', null)) options.from = flag('depart').split(',').map(Number);
  const result = await page.evaluate((o) => window.permanenceLab.run(o), options);
  if (args.includes('--json')) console.log(JSON.stringify(result));
  else for (const [visit, rows] of Object.entries(result)) {
    const all = args.includes('--tout');
    const weight = (r) => r.lost + r.gained + r.changed;
    const differing = rows.filter(weight).sort((a, b) => weight(b) - weight(a));
    const shown = all ? rows : differing.slice(0, SHOWN);
    console.log(`${visit} : ${differing.length} maillages différents sur ${rows.length}`);
    for (const r of shown) {
      console.log(`  ${r.key} ${r.total} -${r.lost} +${r.gained} ~${r.changed} (${r.shift === null ? '> 2' : r.shift} m)${all ? ` ${r.examples.map((e) => `[${e}]`).join(' ')}` : ''}`);
    }
    if (!all && differing.length > SHOWN) console.log(`  … ${differing.length - SHOWN} de plus (--tout)`);
  }
} finally {
  await browser.close();
  server.kill();
}
