// L1073 : la porte de `cadence run` (v2/src/run/run.ts) juge le cadence.yaml du commit qu'elle intègre avec la porte de livraison du lead, par les
// fonctions de src/verify/config-du-run.ts prises dans le même paquet que ce run. JavaScript sans dépendance, comme les autres scripts que v2 importe hors
// de son rootDir (et hors du budget de lignes de v2/src).
// Quel code : la source quand elle se charge (les tests, sous vitest ou le chargeur TypeScript de v2/test/fond) ; sinon dist/, celui que joue
// `cadence verify --gate` (bin/cadence.js) — un paquet publié n'a pas src/, une copie de dev sans chargeur TypeScript ne résout pas ses imports .js.
// Ni l'un ni l'autre (paquet sans dist/) : tout est refusé avec la raison, jamais un run vert sans le jugement du lead.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SOURCE = new URL('../src/verify/config-du-run.ts', import.meta.url);
const COMPILE = new URL('../dist/verify/config-du-run.js', import.meta.url);

/** Les juges qui refusent tout avec `cause` (module introuvable) ; --sans-porte reste au lead. */
export function jugesAbsents(cause, chemin = fileURLToPath(COMPILE)) {
  const r = `porte de livraison du lead introuvable (${chemin} : ${String(cause?.message ?? cause).split('\n')[0]}) : reconstruire cadence (npm run prepare)`;
  return {
    arretDuRun: (_n, _e, sansPorte) => !sansPorte,
    detailArret: () => r,
    rougeAvecConfig: (_e, rouge) => rouge ?? r,
  };
}

/** Charge la source si elle est là et se charge, sinon le code compilé ; `importer` : les tests passent le leur. */
export async function chargerJuges(importer = (u) => import(u), source = SOURCE, compile = COMPILE) {
  if (existsSync(fileURLToPath(source))) {
    try {
      return await importer(source.href);
    } catch {
      // une copie de dev jouée sans chargeur TypeScript : ses imports .js ne se résolvent pas, le code compilé est celui de verify --gate
    }
  }
  return importer(compile.href).catch((e) => jugesAbsents(e, fileURLToPath(compile)));
}

export const juges = await chargerJuges();
