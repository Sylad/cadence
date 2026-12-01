#!/usr/bin/env node
// Hook PreToolUse des bras du banc sans réglages propres (L967) : la référence A, et cadence run en mode léger (même bras). Refuse une recherche qui part de « / »
// ou de ~ (rechercheHorsClone de lecture.mjs, même règle que le hook du candidat). Clone et dossier personnel par l'environnement fixé au lancement
// (CADENCE_CLONE, HOME, posés par lancerBras). Fermé : environnement absent, entrée illisible ou exception = refus.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { rechercheHorsClone } from './lecture.mjs';

/** Décision pour une entrée de hook : null (permis) ou la raison du refus. */
export function decider(e, env) {
  if (!['Bash', 'Glob', 'Grep'].includes(e?.tool_name)) return null;
  if (!env.CADENCE_CLONE || !env.HOME) return 'Appel refusé : CADENCE_CLONE ou HOME absent, les limites du bras sont introuvables.';
  return rechercheHorsClone(e.tool_name, e.tool_input, e.cwd, env.CADENCE_CLONE, env.HOME);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  let raison;
  try { raison = decider(JSON.parse(readFileSync(0, 'utf8')), process.env); } catch (err) { raison = `hook en erreur : ${err?.message ?? err}`; }
  if (raison) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: raison } }));
    process.stderr.write(`${raison}\n`);
    process.exit(2);
  }
  process.exit(0);
}
