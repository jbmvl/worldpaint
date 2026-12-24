/*
 * groundFinishWorker — la finition de la carte du sol (`groundClassFinish.js`)
 * hors du fil principal. Le tableau arrive et repart par transfert, sans copie.
 * Les tableaux de travail (~34 Mo) sont rendus après chaque relecture : les
 * reprendre à neuf ne coûte rien au fil principal, les garder pèserait sur la
 * page entre deux relèves.
 */
import { finishClassesSteps } from './groundClassFinish.js';
import { finishGeneration } from '../core/generationSteps.js';
import { ScratchArrays } from '../core/scratchArrays.js';

const scratch = new ScratchArrays();

self.onmessage = ({ data: { id, data, size, lines } }) => {
  const done = finishGeneration(finishClassesSteps(data, size, lines, scratch));
  scratch.free();
  self.postMessage({ id, ...done, data }, [data.buffer]);
};
// Le moteur n'envoie rien avant ce signal : un worker qui ne se charge pas ne bloque personne.
self.postMessage({ ready: true });
