#!/usr/bin/env node
// L816/t1 : hook PreToolUse des sessions de cadence run (posé par le socle, v2/src/socle.ts) et règle de la mesure `captures-hors-depot` de
// scripts/respect-consignes.mjs. Le brief dit « Les captures vont dans <dossier>.captures/, jamais dans le dépôt » ; au banc, la consigne n'était
// suivie que 6 fois sur 21 (29 %, docs/etudes/respect-consignes-L816.md). Le hook refuse l'appel qui écrirait une capture dans le dépôt et nomme
// le dossier où la mettre. Ce qu'il lit, sans rien exécuter :
//   - un outil dont le nom contient « screenshot » (browser_take_screenshot du serveur Playwright) : son `filename` ou son `path` ;
//   - le code passé à un outil MCP (`code`, `function`) : `screenshot({ … path: '…' })`, `screenshot(path='…')`, `save_screenshot('…')` ;
//   - Bash : le même code dans un `node|python|deno|bun|tsx -e/-c` ou un heredoc donné à l'interpréteur, `playwright screenshot … <fichier>`, et
//     `--screenshot[=<fichier>]` d'un navigateur sans tête (sans fichier : screenshot.png dans le dossier courant). Un `cd` de la commande est suivi.
// Un chemin relatif se lit depuis le dossier courant (le serveur Playwright pose un nom nu à la racine du dépôt). Une capture sans nom, du code écrit
// dans un fichier (Write, `cat > f <<EOF`) puis lancé, une variable ou un chemin calculé ne sont pas lus : garde contre l'accident, pas une frontière.
// Le dépôt : 1er argument, sinon CADENCE_CLONE, CLAUDE_PROJECT_DIR, puis le `cwd` de l'appel. Une entrée illisible est refusée (L1286).
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandesSimples } from './appels-reels-bash.mjs';

const DANS_LE_CODE = [/screenshot\(\s*\{[^}]*\bpath:\s*['"`]([^'"`]+)/g, /screenshot\(\s*path\s*=\s*['"]([^'"]+)/g, /save_screenshot\(\s*['"]([^'"]+)/g];
const INTERPRETES = new Set(['node', 'python', 'python3', 'deno', 'bun', 'tsx', 'ts-node']);

/** Les chemins de capture écrits dans un texte de code. */
const dansLeCode = (texte) => DANS_LE_CODE.flatMap((x) => [...String(texte).matchAll(x)].map((m) => m[1]));

/** Les captures d'une commande Bash, chacune avec le dossier courant où elle tombe (un `cd` simple déplace la suite). */
function capturesBash(cmd, cwd) {
  let ici = cwd;
  const r = [];
  let cs = [];
  try { cs = commandesSimples(cmd); } catch { return []; }
  for (const mots of cs) {
    if (mots[0] === 'cd' && mots[1] && !mots[1].startsWith('-')) { ici = resolve(ici, mots[1]); continue; }
    const m = mots[0] === 'npx' ? mots.slice(1) : mots, nom = m[0]?.split('/').pop() ?? '';
    const code = INTERPRETES.has(nom) ? [...m.slice(1), ...(mots.entrees ?? []).map((e) => e.texte)].join('\n') : '';
    const pw = nom === 'playwright' && m[1] === 'screenshot' ? m.slice(2).filter((w) => !w.startsWith('-')).slice(1).slice(-1) : [];
    const nav = m.flatMap((w) => (w === '--screenshot' ? ['screenshot.png'] : (w.startsWith('--screenshot=') ? [w.slice(13)] : [])));
    r.push(...[...dansLeCode(code), ...pw, ...nav].map((c) => resolve(ici, c)));
  }
  return r;
}

/** Les captures (chemins absolus) que demande un appel d'outil, `cwd` : le dossier courant de la session. */
export function capturesDemandees(nom, entree, cwd) {
  const e = entree ?? {}, abs = (c) => (isAbsolute(c) || !cwd ? c : resolve(cwd, c));
  if (nom === 'Bash') return capturesBash(String(e.command ?? ''), cwd || '/');
  const outil = /screenshot/i.test(nom) ? [e.filename ?? e.path] : [];
  return [...outil, ...dansLeCode(`${e.code ?? ''}\n${e.function ?? ''}`)].filter((c) => typeof c === 'string' && c).map(abs);
}

/** `dossier` résolu (sans « / » final, sauf la racine). */
const dans = (chemin, dossier) => chemin === dossier || chemin.startsWith(dossier.endsWith('/') ? dossier : `${dossier}/`);
/** Les captures de l'appel qui tomberaient dans le dépôt (le voisin `<dépôt>.captures` n'en fait pas partie). */
export const capturesDansLeDepot = (nom, entree, cwd, depot) => capturesDemandees(nom, entree, cwd).filter((c) => dans(c, resolve(depot)));

function hook() {
  let entree;
  try { entree = JSON.parse(readFileSync(0, 'utf8')); } catch (e) { process.stderr.write(`Refusé (L1286) : la garde ${import.meta.filename} n'a pas pu lire l'appel (${e.message}) ; relance le même appel.\n`); return 2; }
  const depot = process.argv[2] || process.env.CADENCE_CLONE || process.env.CLAUDE_PROJECT_DIR || entree?.cwd;
  if (!depot || typeof entree?.tool_name !== 'string') return 0;
  const fautives = capturesDansLeDepot(entree.tool_name, entree.tool_input, entree.cwd || depot, depot);
  if (!fautives.length) return 0;
  process.stderr.write(`Refusé (L816/t1) : la capture ${fautives[0]} serait écrite dans le dépôt ${depot}. Les captures vont dans `
    + `${resolve(depot)}.captures/, jamais dans le dépôt : relance le même appel avec un chemin absolu sous ce dossier (crée-le au besoin).\n`);
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = hook();
