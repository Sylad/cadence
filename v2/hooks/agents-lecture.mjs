#!/usr/bin/env node
// L1125 : hook PreToolUse (Agent, Task) d'un bras du banc déclaré `agents_lecture: true` (v2/scripts/agents-lecture.mjs le pose). Chaque argument est
// « type=modèle » : un agent de ce type part sur ce modèle, même si l'appel en donne un autre (la garde `gardes.modeleAgents`, elle, garde le modèle de
// l'appel). Un autre type d'agent, un autre outil ou une entrée illisible passe tel quel : le rapport du banc dit le modèle réellement vu.
import { readFileSync } from 'node:fs';

const table = new Map(process.argv.slice(2).map((a) => /** @type {[string, string]} */ (a.split('='))));
let entree;
try { entree = JSON.parse(readFileSync(0, 'utf8')); } catch { process.exit(0); }
const appel = entree?.tool_input, modele = ['Agent', 'Task'].includes(entree?.tool_name) ? table.get(appel?.subagent_type) : undefined;
if (modele) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...appel, model: modele } } }));
