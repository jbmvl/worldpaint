#!/usr/bin/env node
/*
 * costs-bench — les trois coûts d'une version du moteur sur un lieu enregistré :
 * RAM, génération initiale, fluidité au mouvement (`demo/lab/costs.html`).
 *
 *   node scripts/costs-bench.mjs [--root <dépôt>] [--lieu station-montreuil-bellay]
 *        [--runs 3] [--out reports/costs.json] [--lng … --lat …] [--move 0]
 *        [--latence 100 --debit 20] [--cpu 3] [--near 0] [--detail 375] [--saison automne|hiver]
 *        [--court] [--trajet 600] [--jeu] [--avant <dépôt>] [--tout]
 *
 * `--court` : une passe, un quart de tour et 133 m de trajet, une vingtaine de
 * secondes. Il suffit à voir une régression franche ; un écart de quelques
 * pour cent ne se juge qu'au banc long, trois passes.
 *
 * `--trajet <mètres>` allonge ou raccourcit le trajet. Le court ne contient qu'une
 * relève, la première après le chargement, qui refait aussi le bord du premier
 * montage : pour juger le coût en régime, 600 m.
 *
 * `--jeu` : les réglages d'une course de 1230 bornes — objets bornés à 375 m, abords
 * montés à 150 m puis élargis, bloc de 3 tuiles, 10 m/s sur 1 200 m jamais visités.
 * C'est lui qui juge un changement ; sans lui, le banc mesure les défauts du moteur.
 *
 * CPU par km : le temps occupé du fil principal (`TaskDuration`, tour sur place
 * compris), rendu exclu. Le mur par km y ajoute les attentes du minuteur entre
 * deux images, environ 4 ms chacune : il ne se lit que d'une version à l'autre.
 *
 * `--avant <dépôt>` mesure les deux versions dans la même commande, passes
 * alternées (avant, après, avant…) pour que l'état de la machine pèse autant
 * sur l'une que sur l'autre, puis rend le tableau avant/après. Avec `--court`,
 * la comparaison tient en une minute.
 *
 * La sortie est courte ; `--tout` y ajoute le relevé complet, que `--out` écrit
 * toujours, passes et couches comprises.
 *
 * Sans Playwright, le banc pilote Chrome par son protocole de débogage
 * (`cdpBrowser.mjs`).
 *
 * `--root` désigne une autre copie du dépôt (un `git worktree` d'un commit
 * ancien) : la page du banc et le lieu y sont copiés s'ils manquent, et
 * `node_modules` y est relié. Chaque passe ouvre un navigateur neuf.
 *
 * RAM : tas JS retenu après GC forcé (CDP `HeapProfiler.collectGarbage` puis
 * `Runtime.getHeapUsage`), pic du tas pendant le travail (`performance.memory`
 * précis), et PSS cumulée des processus Chromium (pic et après GC), lue dans
 * `/proc` — Linux seulement (0 ailleurs). Les médianes des passes sont rendues.
 */
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import os from 'node:os';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const here = resolve(dirname(new URL(import.meta.url).pathname), '..');
const root = resolve(flag('root', here));
const lieu = flag('lieu', 'station-montreuil-bellay');
const short = args.includes('--court');
const runs = Number(flag('runs', short ? 1 : 3));
// Trois images par mètre : 10 m/s à 30 images par seconde.
const metres = Number(flag('trajet', 0));
const ride = { ...(short && { turnFrames: 60, runFrames: 400 }), ...(metres && { runFrames: metres * 3 }) };
const before = flag('avant', null);
/** Avertissements du moteur qui disent qu'il manque du décor. */
const PARTIAL = /partiel|non semée|interrompus|impossible/;
const median = (values) => { const v = values.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
const out = flag('out', null);
const lng = flag('lng', null), lat = flag('lat', null);
const withMove = flag('move', '1') !== '0';
// Réseau simulé (CDP) : latence en ms et débit descendant en Mbit/s, pour les tuiles comme en ligne.
const latency = Number(flag('latence', 0)), mbps = Number(flag('debit', 0));
// Ralentissement du CPU (CDP), pour approcher un téléphone : 3 rend à peu près un iPhone en économie d'énergie.
const cpuRate = Number(flag('cpu', 1));
const port = Number(process.env.PORT) || 4300 + Math.floor(Math.random() * 500);

if (root !== here) {
  cpSync(join(here, 'demo/lab/costs.html'), join(root, 'demo/lab/costs.html'));
  if (!existsSync(join(root, 'demo/lab/suncalc-global.js'))) cpSync(join(here, 'demo/lab/suncalc-global.js'), join(root, 'demo/lab/suncalc-global.js'));
  // Le manifeste est suivi par git, pas les tuiles : un dossier sans relief mesurerait un monde plat.
  if (!existsSync(join(root, 'demo/lab/places', lieu, 'dem'))) cpSync(join(here, 'demo/lab/places', lieu), join(root, 'demo/lab/places', lieu), { recursive: true });
  if (!existsSync(join(root, 'node_modules'))) symlinkSync(join(here, 'node_modules'), join(root, 'node_modules'));
}

if (before) {
  await compare(resolve(before));
  process.exit(0);
}

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
  .catch(() => import('/opt/node-tools/node_modules/playwright/index.js'))
  .catch(() => import('./cdpBrowser.mjs'))
  .then((m) => m.default ?? m);

/** `/proc` n'existe que sous Linux : ailleurs la PSS n'est pas mesurée (0). */
const HAS_PROC = existsSync('/proc');

/** Le processus principal du navigateur, reconnu à un drapeau propre à la passe. */
function browserPid(marker) {
  if (!HAS_PROC) return 0;
  const pids = readdirSync('/proc').filter((d) => /^\d+$/.test(d)).filter((d) => {
    try { return readFileSync(`/proc/${d}/cmdline`, 'utf8').split('\0').includes(marker); } catch { return false; }
  }).map(Number);
  return Math.min(...pids);
}

/** PSS cumulée (octets) du processus et de ses descendants. */
function pss(pid) {
  if (!HAS_PROC) return 0;
  const children = new Map();
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const ppid = Number(readFileSync(`/proc/${d}/stat`, 'utf8').split(') ')[1].split(' ')[1]);
      if (!children.has(ppid)) children.set(ppid, []);
      children.get(ppid).push(Number(d));
    } catch { /* processus disparu */ }
  }
  let total = 0;
  const stack = [pid];
  while (stack.length) {
    const p = stack.pop();
    try { total += Number(/Pss:\s+(\d+)/.exec(readFileSync(`/proc/${p}/smaps_rollup`, 'utf8'))[1]) * 1024; } catch { /* idem */ }
    stack.push(...(children.get(p) ?? []));
  }
  return total;
}

const server = spawn(process.execPath, [join(root, 'demo/server.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ok, ko) => { server.stdout.once('data', ok); server.once('exit', (code) => ko(Error(`serveur arrêté : ${code}`))); });

const passes = [];
try {
  for (let run = 0; run < runs; run++) {
    const marker = `--costs-bench-run=${process.pid}-${run}`;
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: [marker, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'],
    });
    const pid = browserPid(marker);
    let peak = 0;
    const sampler = setInterval(() => { if (pid) peak = Math.max(peak, pss(pid)); }, 100);
    try {
      const page = await browser.newPage({ viewport: { width: 480, height: 300 } });
      const errors = [], missing = [];
      page.on('pageerror', (e) => errors.push(e.message));
      // Une couche en échec ne lève rien : elle prévient et laisse un décor incomplet, donc une mesure flatteuse.
      page.on('console', (m) => { if (PARTIAL.test(m.text())) errors.push(m.text().split('\n')[0]); });
      page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) missing.push(new URL(r.url()).pathname); });
      await page.route('**/*', (r) => (new URL(r.request().url()).hostname === 'localhost' ? r.continue() : r.abort()));
      const cdp = await page.context().newCDPSession(page);
      if (latency || mbps) {
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: mbps ? mbps * 125000 : -1, uploadThroughput: -1 });
      }
      if (cpuRate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });
      let tileBytes = 0, tileCount = 0;
      page.on('requestfinished', async (r) => { if (!/\/places\//.test(r.url())) return; tileCount++; tileBytes += (await r.sizes().catch(() => ({ responseBodySize: 0 }))).responseBodySize; });
      const heapAfterGc = async () => {
        await cdp.send('HeapProfiler.collectGarbage');
        await cdp.send('HeapProfiler.collectGarbage');
        return (await cdp.send('Runtime.getHeapUsage')).usedSize;
      };
      await cdp.send('Performance.enable');
      const busyMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value * 1000;
      const query = new URLSearchParams({ lieu, ...(args.includes('--jeu') ? { jeu: '1' } : {}), ...(lng ? { lng } : {}), ...(lat ? { lat } : {}), ...(flag('precompile', null) ? { precompile: flag('precompile') } : {}), ...(flag('near', null) ? { near: flag('near') } : {}), ...(flag('detail', null) ? { detail: flag('detail') } : {}), ...(flag('budget', null) ? { budget: flag('budget') } : {}), ...(flag('render-every', null) ? { renderEvery: flag('render-every') } : {}), ...(flag('saison', null) ? { saison: flag('saison') } : {}) });
      await page.goto(`http://localhost:${port}/demo/lab/costs.html?${query}`);
      await page.waitForFunction(() => window.costsLabReady, null, { timeout: 120000 });
      const baseline = { heap: await heapAfterGc(), pss: pss(pid) };
      peak = 0;
      const mount = await page.evaluate(() => window.costsLab.mount());
      mount.pssPeakBytes = peak;
      mount.heapRetainedBytes = await heapAfterGc();
      mount.pssBytes = pss(pid);
      let move = null;
      if (withMove) {
        peak = 0;
        const busyBefore = await busyMs();
        move = await page.evaluate((options) => window.costsLab.move(options), ride);
        move.cpuPerKm = (await busyMs() - busyBefore - move.drawMs) / move.km;
        move.pssPeakBytes = peak;
        move.heapRetainedBytes = await heapAfterGc();
        move.pssBytes = pss(pid);
      }
      const webgl = await page.evaluate(() => { const gl = window.costsLab.renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : null; });
      passes.push({ baseline, mount, move, errors, missing, webgl, tiles: { count: tileCount, bytes: tileBytes } });
      if (runs > 1) console.error(`passe ${run + 1}/${runs} : ${Math.round(mount.totalMs)} ms`);
    } finally {
      clearInterval(sampler);
      // SwiftShader peut faire attendre la fermeture une vingtaine de secondes : la mesure est déjà prise.
      await Promise.race([browser.close(), new Promise((ok) => setTimeout(ok, 2000))]);
      if (pid) try { process.kill(pid, 'SIGKILL'); } catch { /* déjà fermé */ }
    }
  }
} finally {
  server.kill();
}

const summary = summarize(passes, root);
if (out) { mkdirSync(dirname(resolve(out)), { recursive: true }); writeFileSync(resolve(out), JSON.stringify({ summary, passes }, null, 2) + '\n'); }
if (args.includes('--tout')) console.log(JSON.stringify(summary, null, 2));
else {
  const { ram, generation: g, trajet, scene, fluidite, erreurs, tuilesManquantes } = summary;
  console.log(`${lieu}, ${runs} passe(s) : première image ${g.totalMs} ms, scène complète ${g.sceneCompleteMs} ms ; génération ${trajet.generationParKmMs ?? '—'} ms/km, trajet p95 ${fluidite.trajet.imageP95Ms ?? '—'} ms`);
  console.log(`tas ${ram.tasRetenuApresMontageMo} Mo, pic ${ram.tasPicMontageMo} au montage, ${ram.tasPicTrajetMo ?? '—'} au trajet ; ${scene.appels} appels, ${scene.triangles} triangles`);
  if (tuilesManquantes.length) console.log(`${tuilesManquantes.length} tuiles manquantes, dont ${tuilesManquantes[0]}`);
  if (erreurs.length) console.log(`${erreurs.length} erreurs, dont ${erreurs[0].slice(0, 200)}`);
}

/** Médianes des passes. */
function summarize(passes, root) {
const MB = (b) => (b == null ? null : Math.round(b / 2 ** 20));
const ms = (v) => (v == null ? null : Math.round(v * 10) / 10);
const pick = (f) => median(passes.map((p) => { try { return f(p); } catch { return null; } }));
return {
  root, lieu, runs, date: new Date().toISOString(), cpu: cpuRate, reseau: { latenceMs: latency, debitMbps: mbps, tuiles: passes[0]?.tiles },
  machine: { cpu: os.cpus()[0].model, cores: os.cpus().length, node: process.version, webgl: passes[0]?.webgl },
  ram: {
    tasRetenuApresMontageMo: MB(pick((p) => p.mount.heapRetainedBytes)),
    tasPicMontageMo: MB(pick((p) => p.mount.heapPeakBytes)),
    pssApresMontageMo: MB(pick((p) => p.mount.pssBytes)),
    pssPicMontageMo: MB(pick((p) => p.mount.pssPeakBytes)),
    tasRetenuApresTrajetMo: MB(pick((p) => p.move.heapRetainedBytes)),
    tasPicTrajetMo: MB(pick((p) => p.move.heapPeakBytes)),
    pssPicTrajetMo: MB(pick((p) => p.move.pssPeakBytes)),
    geometrieMo: MB(pick((p) => p.mount.bufferBytes)),
    geometrieApresTrajetMo: MB(pick((p) => p.move.bufferBytes)),
  },
  generation: {
    totalMs: Math.round(pick((p) => p.mount.totalMs)),
    createMs: Math.round(pick((p) => p.mount.createMs)),
    mountAtMs: Math.round(pick((p) => p.mount.mountMs)),
    filesMs: Math.round(pick((p) => p.mount.queuesMs)),
    premiereImageMs: Math.round(pick((p) => p.mount.firstFrameMs)),
    sceneCompleteMs: Math.round(pick((p) => p.mount.fullMs ?? p.mount.totalMs)),
    elargissementImageP95Ms: ms(pick((p) => p.mount.widen?.p95)),
    elargissementImagesPlusDe50Ms: pick((p) => p.mount.widen?.over50),
    passesMs: passes.map((p) => Math.round(p.mount.totalMs)),
    couches: passes[Math.floor((passes.length - 1) / 2)]?.mount.layers,
  },
  fluidite: Object.fromEntries(['turn', 'run'].map((k) => [k === 'turn' ? 'tour' : 'trajet', {
    imageP50Ms: ms(pick((p) => p.move[k].frame.p50)), imageP95Ms: ms(pick((p) => p.move[k].frame.p95)),
    imageP99Ms: ms(pick((p) => p.move[k].frame.p99)), imageMaxMs: ms(pick((p) => p.move[k].frame.max)),
    imagesPlusDe16Ms: pick((p) => p.move[k].frame.over16), imagesPlusDe50Ms: pick((p) => p.move[k].frame.over50),
    advanceP95Ms: ms(pick((p) => p.move[k].advance.p95)), renderP95Ms: ms(pick((p) => p.move[k].render.p95)),
  }])),
  trajet: { cpuParKmMs: ms(pick((p) => p.move.cpuPerKm)), murParKmMs: ms(pick((p) => p.move.wallPerKm)), generationParKmMs: ms(pick((p) => p.move.generationPerKm)) },
  scene: { appelsTrajet: ms(pick((p) => p.move.meanCalls)), appels: pick((p) => p.mount.calls), triangles: pick((p) => p.mount.triangles), maillages: pick((p) => p.mount.meshes), recentrages: pick((p) => p.move.recenters), relevesFaites: pick((p) => p.move.refreshDone) },
  erreurs: [...new Set(passes.flatMap((p) => p.errors))],
  tuilesManquantes: [...new Set(passes.flatMap((p) => p.missing))],
};
}

/** Avant et après, passes alternées, chacune dans un processus du banc ; puis le tableau. */
async function compare(beforeRoot) {
  const skip = new Set(['--avant', '--root', '--runs', '--out']);
  const kept = args.filter((a, i) => !skip.has(a) && !skip.has(args[i - 1]));
  const dir = mkdtempSync(join(os.tmpdir(), 'costs-'));
  const sides = { avant: { root: beforeRoot, passes: [] }, apres: { root, passes: [] } };
  for (let run = 0; run < runs; run++) {
    for (const [name, side] of Object.entries(sides)) {
      const file = join(dir, `${name}-${run}.json`);
      const child = spawnSync(process.execPath, [new URL(import.meta.url).pathname, ...kept, '--root', side.root, '--runs', '1', '--out', file], { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
      if (child.status !== 0) throw new Error(`${name} : le banc a échoué\n${child.stderr.slice(-800)}`);
      side.passes.push(...JSON.parse(readFileSync(file, 'utf8')).passes);
    }
  }
  const a = summarize(sides.avant.passes, beforeRoot);
  const b = summarize(sides.apres.passes, root);
  const rows = [
    ['RAM', 'tas retenu après montage (Mo)', (s) => s.ram.tasRetenuApresMontageMo],
    ['RAM', 'pic du tas au montage (Mo)', (s) => s.ram.tasPicMontageMo],
    ['RAM', 'pic du tas au trajet (Mo)', (s) => s.ram.tasPicTrajetMo],
    ['RAM', 'tas retenu après trajet (Mo)', (s) => s.ram.tasRetenuApresTrajetMo],
    ['RAM', 'PSS pic (Mo, Linux seulement)', (s) => s.ram.pssPicMontageMo],
    ['RAM', 'géométrie (Mo)', (s) => s.ram.geometrieMo],
    ['génération', 'première image (ms)', (s) => s.generation.totalMs],
    ['génération', 'mountAt (ms)', (s) => s.generation.mountAtMs],
    ['génération', 'scène complète (ms)', (s) => s.generation.sceneCompleteMs],
    ['génération', "images > 50 ms à l'élargissement", (s) => s.generation.elargissementImagesPlusDe50Ms],
    ['CPU', 'relèves du décor au trajet', (s) => s.scene.relevesFaites],
    ['CPU', 'fil principal occupé par km (ms)', (s) => s.trajet.cpuParKmMs],
    ['CPU', 'mur par km, attentes comprises (ms)', (s) => s.trajet.murParKmMs],
    ['CPU', 'génération par km (ms)', (s) => s.trajet.generationParKmMs],
    ['GPU', 'appels de dessin, trajet', (s) => s.scene.appelsTrajet],
    ['GPU', 'appels de dessin, montage', (s) => s.scene.appels],
    ['fluidité', 'trajet p95 (ms)', (s) => s.fluidite.trajet.imageP95Ms],
    ['fluidité', 'trajet p99 (ms)', (s) => s.fluidite.trajet.imageP99Ms],
    ['fluidité', 'trajet max (ms)', (s) => s.fluidite.trajet.imageMaxMs],
    ['fluidité', 'images > 16 ms', (s) => s.fluidite.trajet.imagesPlusDe16Ms],
    ['fluidité', 'images > 50 ms', (s) => s.fluidite.trajet.imagesPlusDe50Ms],
    ['réseau', 'tuiles (Ko)', (s) => (s.reseau.tuiles ? Math.round(s.reseau.tuiles.bytes / 1024) : null)],
  ];
  const cell = (f, s) => { try { return f(s); } catch { return null; } };
  console.log(`${lieu}, ${runs} passe(s) de chaque côté${short ? ', banc court' : ''}\n`);
  console.log('| mesure | avant | après |\n| --- | ---: | ---: |');
  // Les lignes non mesurées ou identiques tiennent en une ligne chacune.
  const same = [], missing = [];
  for (const [group, label, f] of rows) {
    const [before, after] = [cell(f, a), cell(f, b)];
    if (before == null && after == null) missing.push(label);
    else if (before === after && !args.includes('--tout')) same.push(`${label} ${before}`);
    else console.log(`| ${group}, ${label} | ${before ?? '—'} | ${after ?? '—'} |`);
  }
  if (same.length) console.log(`identiques : ${same.join(', ')}`);
  if (missing.length) console.log(`non mesurés : ${missing.join(', ')}`);
  for (const [name, s] of [['avant', a], ['après', b]]) if (s.erreurs.length) console.log(`${s.erreurs.length} erreurs ${name}, dont ${s.erreurs[0].slice(0, 200)}`);
  if (out) { mkdirSync(dirname(resolve(out)), { recursive: true }); writeFileSync(resolve(out), JSON.stringify({ avant: a, apres: b, passes: sides }, null, 2) + '\n'); }
}
