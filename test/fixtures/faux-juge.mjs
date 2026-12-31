#!/usr/bin/env node
// L1363 : le faux juge des tests (CADENCE_CLAUDE_BIN). FAUX_JUGE nomme son dossier : reponses.json, une action par appel dans l'ordre
// { structured } | { code, erreur } | { muet: true } | { texte } | { signal }, et appels.jsonl où chaque appel est journalisé.
// Sa sortie est celle d'un vrai `claude -p` (claude-result.sample.json) avec un autre jugement. Comme claude, il lit les crochets SessionStart du
// settings.json de CLAUDE_CONFIG_DIR (un dossier temporaire du test) et verse leur sortie dans son contexte, sauf si ses arguments l'isolent.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';

const args = process.argv.slice(2), dir = process.env.FAUX_JUGE;
const valeur = (nom) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : undefined);
const crochets = () => {
  const f = join(process.env.CLAUDE_CONFIG_DIR ?? '/nulle-part', 'settings.json');
  const isole = args.includes('--safe-mode') || valeur('--setting-sources') === '' || JSON.parse(valeur('--settings') ?? '{}').disableAllHooks;
  if (isole || !existsSync(f)) return '';
  return (JSON.parse(readFileSync(f, 'utf8')).hooks?.SessionStart ?? []).flatMap((m) => m.hooks).map((h) => execSync(h.command, { encoding: 'utf8' })).join('');
};
const brief = readFileSync(0, 'utf8');
const journal = join(dir, 'appels.jsonl');
const rang = existsSync(journal) ? readFileSync(journal, 'utf8').trim().split('\n').length : 0;
appendFileSync(journal, `${JSON.stringify({ args, env: process.env, contexte: crochets() + brief, cwd: process.cwd() })}\n`);
const r = JSON.parse(readFileSync(join(dir, 'reponses.json'), 'utf8'))[rang] ?? { muet: true };
if (r.signal) process.kill(process.pid, r.signal);
if (r.erreur) console.error(r.erreur);
if (r.texte) console.log(r.texte);
if (r.structured) {
  const reel = JSON.parse(readFileSync(join(import.meta.dirname, 'claude-result.sample.json'), 'utf8'));
  console.log(JSON.stringify({ ...reel, session_id: valeur('--session-id'), structured_output: r.structured }));
}
process.exitCode = r.code ?? 0;
