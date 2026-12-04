// Compte rendu court de `node --test` : les échecs et le bilan, rien par test
// réussi, pour que la sortie tienne dans le contexte d'un assistant.

import { relative } from 'node:path';

export default async function* testReporter(source) {
  for await (const { type, data } of source) {
    if (type === 'test:stderr') yield data.message;
    else if (type === 'test:fail' && data.details.error.failureType !== 'subtestsFailed') {
      const { error } = data.details;
      const ou = data.file ? `${relative(process.cwd(), data.file)}:${data.line}` : '';
      yield `✖ ${data.name} ${ou}\n${(error.cause?.stack ?? error.cause ?? error.message)}\n\n`;
    } else if (type === 'test:diagnostic' && data.nesting === 0) yield `${data.message}\n`;
  }
}
