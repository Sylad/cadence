#!/usr/bin/env node
// Hook PreToolUse de toute session de cadence run (L840, L792, L953). Les motifs de --disallowedTools ne savent pas dire « cadence analyse sans --ecrire »,
// « cadence spec sauf check|qa » ni « gh en lecture seule » : il refuse tout cadence ou raf hors `cadence analyse` bornée et, avec --spec, `cadence spec check|qa`, et tout gh hors lecture.
import { readFileSync } from 'node:fs';
import { cadenceHorsPermises, ghHorsLecture } from '../../scripts/commandes-du-brief.mjs';

let entree;
try { entree = JSON.parse(readFileSync(0, 'utf8')); } catch (e) { process.stderr.write(`Refusé (L1286) : la garde ${import.meta.filename} n'a pas pu lire l'appel (${e.message}) ; relance le même appel.\n`); process.exit(2); }
const commande = entree?.tool_name === 'Bash' ? entree.tool_input?.command ?? '' : '';
const refus = commande ? cadenceHorsPermises(commande, entree.cwd, { specCheck: process.argv.includes('--spec') }) : null;
if (refus) {
  process.stderr.write(`Refusé par cadence run : \`${refus}\` — dans cette session, les seules commandes cadence permises sont \`cadence analyse\` (sans option, `
    + '--init, --contre <ref>, --outil <nom>, --help) et, quand le brief les nomme, `cadence spec check|qa <fiche.yaml>` ; le plan, les vagues, les autres '
    + 'modes d\'analyse et les autres outils de cadence et de raf restent au lead.\n');
  process.exit(2);
}
const gh = commande ? ghHorsLecture(commande, entree.cwd) : null;
if (gh) {
  process.stderr.write(`Refusé par cadence run : \`${gh}\` — gh est en lecture seule dans cette session : issue|pr view|list, pr diff|checks, repo view, `
    + 'run|release view|list, search, label list, et `gh api <chemin>` en GET (sans -f, -F, --input, -X autre que GET, ni graphql).\n');
  process.exit(2);
}
