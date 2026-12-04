// Mesure (docs/cadence-hud.md) : les appels de suivi du lead par heure, avant et après le panneau des machines de cadence-hud (`/hud machines`).
// Le lead suit les runs des autres machines à la main : `banc-mini-blue.sh recup|etat|attendre`, `cadence run --liste` (souvent par ssh), `tail` d'un journal.
// Ce script les compte dans les transcripts Claude Code de la session du lead (fichiers `.jsonl` d'un dossier de ~/.claude/projects/), appels des
// sous-agents exclus (`isSidechain`), sur une plage d'heures ; la plage donnée fait le dénominateur, sinon l'écart entre le premier et le dernier message vu.
//   node scripts/suivi-lead.mjs <fichier.jsonl | dossier>… [--depuis <date ISO>] [--jusqu <date ISO>] [--json]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Les genres d'appel de suivi, dans l'ordre du rendu ; une commande qui en cite plusieurs compte pour le premier. */
export const GENRES = [
  ['recup', /banc-mini-blue\.sh\s+(?:recup|etat|attendre)\b|\brecup\b/],
  ['liste', /cadence\s+run\s+--liste\b/],
  ['tail', /(?:^|[\s|;&('"])tail\s/], // la commande tail, pas une option `--tail`
];

/** Le genre de suivi d'une commande shell, null pour une autre commande. */
export function genre(commande) {
  return GENRES.find(([, motif]) => motif.test(commande))?.[0] ?? null;
}

/** Les appels Bash et Monitor du lead (hors sous-agents) d'une ligne de transcript : `{ quand, commande }` chacun. */
export function appelsDeLigne(ligne) {
  let o;
  try {
    o = JSON.parse(ligne);
  } catch {
    return [];
  }
  if (o?.type !== 'assistant' || o.isSidechain || !Array.isArray(o.message?.content)) return [];
  const quand = Date.parse(o.timestamp ?? '');
  if (!Number.isFinite(quand)) return [];
  return o.message.content
    .filter((b) => b?.type === 'tool_use' && (b.name === 'Bash' || b.name === 'Monitor') && typeof b.input?.command === 'string')
    .map((b) => ({ quand, commande: b.input.command }));
}

/** Les fichiers `.jsonl` des chemins donnés (un dossier : ses fichiers directs). */
export function transcripts(chemins) {
  return chemins.flatMap((c) => {
    if (!existsSync(c)) throw new Error(`introuvable : ${c}`);
    if (!statSync(c).isDirectory()) return [c];
    return readdirSync(c).filter((f) => f.endsWith('.jsonl')).sort().map((f) => join(c, f));
  });
}

/** Compte les appels de suivi des lignes données, sur [depuis, jusqu] (ms, bornes absentes : ouvertes). */
export function mesurer(lignes, { depuis = -Infinity, jusqu = Infinity } = {}) {
  const compte = Object.fromEntries(GENRES.map(([g]) => [g, 0]));
  let premier = Infinity, dernier = -Infinity;
  for (const { quand, commande } of lignes.flatMap(appelsDeLigne)) {
    if (quand < depuis || quand > jusqu) continue;
    premier = Math.min(premier, quand);
    dernier = Math.max(dernier, quand);
    const g = genre(commande);
    if (g) compte[g] += 1;
  }
  const debut = Number.isFinite(depuis) ? depuis : premier, fin = Number.isFinite(jusqu) ? jusqu : dernier;
  const heures = fin > debut ? (fin - debut) / 3600_000 : 0;
  const total = Object.values(compte).reduce((a, b) => a + b, 0);
  const parHeure = (n) => (heures > 0 ? Math.round((n / heures) * 10) / 10 : null);
  return { debut: Number.isFinite(debut) ? new Date(debut).toISOString() : null, fin: Number.isFinite(fin) ? new Date(fin).toISOString() : null, heures: Math.round(heures * 10) / 10, compte, total, parHeure: Object.fromEntries([...GENRES.map(([g]) => [g, parHeure(compte[g])]), ['total', parHeure(total)]]) };
}

/** Le rendu texte d'une mesure. */
export function rendre(m) {
  const ligne = (nom, n, h) => `  ${nom.padEnd(6)} ${String(n).padStart(4)}  ${h === null ? '-' : `${h} / h`}`;
  return [
    `appels de suivi du lead : ${m.debut ?? '?'} → ${m.fin ?? '?'} (${m.heures} h)`,
    ...GENRES.map(([g]) => ligne(g, m.compte[g], m.parHeure[g])),
    ligne('total', m.total, m.parHeure.total),
  ].join('\n');
}

function date(texte, option) {
  const t = Date.parse(texte ?? '');
  if (!Number.isFinite(t)) throw new Error(`${option} : date illisible : ${texte}`);
  return t;
}

function principal(argv) {
  const chemins = [], o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') o.json = true;
    else if (argv[i] === '--depuis' || argv[i] === '--jusqu') o[argv[i].slice(2)] = date(argv[++i], argv[i - 1]);
    else if (argv[i].startsWith('--')) throw new Error(`option inconnue : ${argv[i]} (attendu : --depuis <date ISO>, --jusqu <date ISO>, --json)`);
    else chemins.push(resolve(argv[i]));
  }
  if (!chemins.length) throw new Error('usage : node scripts/suivi-lead.mjs <fichier.jsonl | dossier>… [--depuis <date ISO>] [--jusqu <date ISO>] [--json]');
  const lignes = transcripts(chemins).flatMap((f) => readFileSync(f, 'utf8').split('\n'));
  const m = mesurer(lignes, o);
  return o.json ? JSON.stringify(m, null, 2) : rendre(m);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(principal(process.argv.slice(2))); } catch (err) { console.error(`suivi-lead : ${err.message}`); process.exit(2); }
}
