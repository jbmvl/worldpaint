// Compte rendu court de `node --test`, pour que la sortie tienne dans le
// contexte d'un assistant : une ligne si tout passe, sinon les premiers échecs,
// chacun réduit à son message et à sa première ligne de pile dans le projet.
// `TESTS_TOUT=1` rend les échecs entiers.

import { relative } from 'node:path';

const FAILURES_SHOWN = 8;
const MESSAGE_LINES = 6;
const LINE_CHARS = 160;
const STDERR_LINES = 10;

export default async function* testReporter(source) {
  const all = Boolean(process.env.TESTS_TOUT);
  const counts = {};
  let failures = 0, stderrLines = 0;
  for await (const { type, data } of source) {
    if (type === 'test:stderr') {
      const lines = data.message.trimEnd().split('\n');
      const shown = all ? lines : lines.slice(0, Math.max(0, STDERR_LINES - stderrLines));
      stderrLines += lines.length;
      for (const line of shown) yield `${short(line, all)}\n`;
    } else if (type === 'test:fail' && data.details.error.failureType !== 'subtestsFailed') {
      if (++failures > FAILURES_SHOWN && !all) continue;
      const { error } = data.details;
      const at = data.file ? `${relative(process.cwd(), data.file)}:${data.line}` : '';
      const text = String(error.cause?.stack ?? error.cause ?? error.message);
      yield `✖ ${data.name} ${at}\n${all ? text : summary(text)}\n`;
    } else if (type === 'test:diagnostic' && data.nesting === 0) {
      const [, name, value] = /^(\w+) (\d+)/.exec(data.message) ?? [];
      if (name) counts[name] = Number(value);
    }
  }
  if (!all && stderrLines > STDERR_LINES) yield `… ${stderrLines - STDERR_LINES} lignes d'erreur standard de plus\n`;
  if (!all && failures > FAILURES_SHOWN) yield `… ${failures - FAILURES_SHOWN} échecs de plus (TESTS_TOUT=1)\n`;
  const { tests = 0, pass = 0, fail = 0, cancelled = 0, skipped = 0, todo = 0 } = counts;
  const rest = Object.entries({ 'annulés': cancelled, 'sautés': skipped, 'à faire': todo }).filter(([, n]) => n);
  yield `${tests} tests, ${pass} réussis, ${fail} échecs${rest.map(([name, n]) => `, ${n} ${name}`).join('')}\n`;
}

const short = (line, all) => (all || line.length <= LINE_CHARS ? line : `${line.slice(0, LINE_CHARS)}…`);

function summary(text) {
  const lines = text.split('\n').filter((line) => line.trim());
  const isFrame = (line) => /^\s+at /.test(line);
  const message = lines.filter((line) => !isFrame(line));
  const frames = lines.filter((line) => isFrame(line) && !/node:|node_modules/.test(line));
  const frame = frames.find((line) => line.includes('/src/')) ?? frames[0];
  const kept = message.slice(0, MESSAGE_LINES).map((line) => short(line));
  if (message.length > MESSAGE_LINES) kept.push('…');
  if (frame) kept.push(`  ${frame.trim().replace(`file://${process.cwd()}/`, '')}`);
  return kept.join('\n');
}
