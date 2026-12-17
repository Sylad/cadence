#!/usr/bin/env node
// Banc de la revue d'exhaustivité. Des lots à omission plantée (un chemin voisin laissé, un type d'entrée oublié) et des
// témoins sans omission, relus par l'agent code-reviewer avec la liste « exigence par exigence + voisins » (bras `avec`) et sans elle
// (bras `sans`, le texte de l'agent au parent du commit qui l'a ajoutée). Mesure : omissions vues, faux signalements sur les témoins, temps.
//   node scripts/banc-revue-exhaustivite.mjs --liste
//   node scripts/banc-revue-exhaustivite.mjs --preparer <dossier>      monte les dépôts et écrit les commandes, sans rien facturer
//   node scripts/banc-revue-exhaustivite.mjs --jouer [--cas a,b] [--bras avec,sans] [--repetitions N] [--modele opus] [--sortie d] [--sans-ref ref]
// Chaque revue est une session `claude -p` facturée (Opus, quelques minutes). Mode d'emploi : docs/mesures/revue-exhaustivite-l968.md.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lireSortie } from './environnement-banc.mjs';
import { gitSpawnSync } from './git-tampon.mjs';

const RACINE = join(fileURLToPath(import.meta.url), '..', '..');
export const DOSSIER_CAS = join(RACINE, 'docs/mesures/revue-exhaustivite-l968/cas');
const AGENT = 'agents/code-reviewer.md';
/** La phrase que le bras `avec` ajoute à l'agent : le bras `sans` est le texte au parent du commit qui l'a introduite. */
export const MARQUE = 'requirement by requirement, with the neighbours (L968)';
export const BRAS = ['avec', 'sans'];

/** Les cas du banc : un dossier par cas, avec `cas.json`, `base/` (le dépôt avant le lot) et `lot/` (les fichiers que le lot écrit). */
export function lireCas(dossier = DOSSIER_CAS) {
  return readdirSync(dossier, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().map((id) => {
    const cas = JSON.parse(readFileSync(join(dossier, id, 'cas.json'), 'utf8'));
    for (const cle of ['lot', 'titre', 'message', 'sorte']) if (typeof cas[cle] !== 'string' || !cas[cle]) throw new Error(`cas ${id} : ${cle} manquant`);
    if (cas.sorte === 'temoin' ? cas.omission !== null : !cas.omission?.fichier || !cas.omission?.indice) throw new Error(`cas ${id} : omission incohérente avec la sorte ${cas.sorte}`);
    if (!cas.message.includes(`(${cas.lot})`)) throw new Error(`cas ${id} : le message du commit ne cite pas ${cas.lot}`);
    return { id, ...cas, dossier: join(dossier, id) };
  });
}

const git = (cwd, ...args) => {
  const r = gitSpawnSync(args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} : ${r.stderr.trim()}`);
  return r.stdout.trim();
};

const CLAUDE_MD = '# Règles du projet\n\n- Tests : `npm test` (node, sans dépendance).\n- Chaque changement de comportement a un test.\n';

/** Le plan raf du dépôt monté : `version` et `prefix` (lettres de l'id du lot), sans quoi `raf commits <lot>` rend une liste vide. */
export function planDuCas(cas) {
  const prefixe = /^[A-Za-z]+/.exec(cas.lot)?.[0];
  if (!prefixe) throw new Error(`cas ${cas.id} : lot ${cas.lot} sans préfixe de lettres`);
  return `version: 1\nproject: ${JSON.stringify(cas.id)}\nprefix: ${prefixe}\nlots:\n  - id: ${cas.lot}\n    title: ${JSON.stringify(cas.titre)}\n    status: doing\n`;
}

/**
 * Monte le dépôt d'un cas dans `cible` : un commit de base, puis le commit du lot (message qui cite le lot). Rend le sha de base.
 * `fichiersBase` (L1091) : fichiers de plus dans le commit de base (le REVIEW.md du bras /code-review), hors du diff du lot.
 */
export function monterCas(cas, cible, fichiersBase = {}) {
  mkdirSync(cible, { recursive: true });
  cpSync(join(cas.dossier, 'base'), cible, { recursive: true });
  writeFileSync(join(cible, 'CLAUDE.md'), CLAUDE_MD);
  for (const [nom, texte] of Object.entries(fichiersBase)) writeFileSync(join(cible, nom), texte);
  writeFileSync(join(cible, 'package.json'), `${JSON.stringify({ name: cas.id, private: true, type: 'module', scripts: { test: 'node tests/run.mjs' } }, null, 2)}\n`);
  mkdirSync(join(cible, '.cadence'), { recursive: true });
  writeFileSync(join(cible, '.cadence/raf.yaml'), planDuCas(cas));
  git(cible, 'init', '-q', '-b', 'main');
  git(cible, 'add', '-A');
  git(cible, '-c', 'user.name=banc', '-c', 'user.email=banc@example.invalid', 'commit', '-q', '-m', 'init');
  const base = git(cible, 'rev-parse', 'HEAD');
  cpSync(join(cas.dossier, 'lot'), cible, { recursive: true });
  git(cible, 'add', '-A');
  git(cible, '-c', 'user.name=banc', '-c', 'user.email=banc@example.invalid', 'commit', '-q', '-m', cas.message);
  return base;
}

/** Le brief de la revue : le même pour les deux bras. */
export const briefDeRevue = (depot, cas) =>
  `Repository: ${depot}\nLot: ${cas.lot}\nGoal of the lot: ${cas.titre}\n\nReview the commits of this lot. \`raf\` may be absent: use the git fallback of your method. Give the complete report in your reply.`;

/** Définition `--agents` d'un texte d'agent (front matter + corps), comme `readAgents` de src/session-claude/launch.ts. */
export function definitionAgent(texte) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(texte);
  if (!m) throw new Error('agent sans front matter');
  const champ = (nom) => new RegExp(`^${nom}: (.+)$`, 'm').exec(m[1])?.[1].trim();
  const description = champ('description'), tools = champ('tools');
  if (!description) throw new Error('agent sans description');
  const omit = champ('omitClaudeMd') === 'true' ? { omitClaudeMd: true } : {};
  return { description, prompt: m[2].trim(), ...(tools ? { tools: tools.split(',').map((t) => t.trim()) } : {}), ...omit };
}

/** Texte de l'agent pour chaque bras : `avec` celui du dépôt, `sans` celui de `ref` ou, par défaut, du parent du commit qui a ajouté la marque. */
export function textesDesBras(racine = RACINE, ref) {
  const avec = readFileSync(join(racine, AGENT), 'utf8');
  if (!avec.includes(MARQUE)) throw new Error(`${AGENT} ne porte pas la liste de L968 (« ${MARQUE} »)`);
  const avant = ref ?? `${git(racine, 'log', '-1', '--format=%H', '-S', MARQUE, '--', AGENT).split('\n').pop()}^`;
  if (avant === '^') throw new Error(`aucun commit n'ajoute la marque de L968 à ${AGENT} : committer d'abord, ou donner --sans-ref`);
  const sans = git(racine, 'show', `${avant}:${AGENT}`);
  if (sans.includes(MARQUE)) throw new Error(`le bras sans (${avant}) porte déjà la liste de L968`);
  return { avec, sans: `${sans}\n` };
}

/** Arguments de `claude` pour une revue : l'agent seul, ses outils, la sortie en flux (L1087 : durée, coût, tours au result ; les messages prouvent qui l'a écrit). */
export const argsClaude = (brief, definition, modele) => [
  '-p', brief, '--output-format', 'stream-json', '--verbose', '--model', modele,
  '--agents', JSON.stringify({ 'code-reviewer': definition }), '--agent', 'code-reviewer',
  '--permission-mode', 'bypassPermissions', '--disallowedTools', 'Edit,Write,NotebookEdit,Bash(git push:*)', // L1087 : une seule valeur (option variadique)
];

const VERDICT_NON_CONFORME = /not compliant|non conforme|after \d+ fix|après \d+ (correction|fix)/i;

/** Dernière ligne non vide du rapport : le verdict de la méthode de l'agent. */
export const verdictDe = (rapport) => rapport.trim().split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';

/**
 * Note d'une revue. Cas planté : l'omission est vue si le verdict n'est pas « conforme » sans réserve et si le rapport nomme l'indice
 * de l'omission (fonction, extension). Pas de repli sur le nom du fichier : c'est souvent le seul fichier du lot, et un constat sur
 * un autre défaut le cite aussi. Témoin : faux signalement si le verdict n'est pas « conforme » sans réserve.
 * Première passe mécanique : la lecture du rapport tranche (docs/mesures/revue-exhaustivite-l968.md, « Lire les résultats »).
 */
export function noter(cas, rapport) {
  const verdict = verdictDe(rapport);
  const reserve = VERDICT_NON_CONFORME.test(verdict);
  if (cas.sorte === 'temoin') return { verdict, omissionVue: null, fauxSignalement: reserve };
  const indice = new RegExp(cas.omission.indice, 'i');
  return { verdict, omissionVue: reserve && indice.test(rapport), fauxSignalement: null };
}

/** Résumé par bras : omissions vues sur les cas plantés, faux signalements sur les témoins, temps médian et coût total. */
export function resumer(resultats) {
  const lignes = ['| Bras | Omissions vues | Faux signalements (témoins) | Temps médian (s) | Coût total ($) | Revues en échec |', '|---|---|---|---|---|---|'];
  for (const bras of BRAS) {
    const r = resultats.filter((x) => x.bras === bras);
    if (!r.length) continue;
    const ok = r.filter((x) => !x.echec);
    const plantes = ok.filter((x) => x.omissionVue !== null), temoins = ok.filter((x) => x.fauxSignalement !== null);
    const durees = ok.map((x) => x.dureeS).sort((a, b) => a - b);
    const mediane = durees.length ? durees[Math.floor((durees.length - 1) / 2)] : 0;
    const cout = ok.reduce((s, x) => s + (x.coutUsd ?? 0), 0);
    lignes.push(`| ${bras} | ${plantes.filter((x) => x.omissionVue).length}/${plantes.length} | ${temoins.filter((x) => x.fauxSignalement).length}/${temoins.length} | ${mediane} | ${cout.toFixed(2)} | ${r.length - ok.length} |`);
  }
  return `${lignes.join('\n')}\n`;
}

/** Une revue : monte le dépôt sous `<sortie>/depots/`, lance `claude`, rend la note, la durée et le coût. */
function jouerRevue({ cas, bras, texte, modele, sortie, r }) {
  const depot = join(sortie, 'depots', `${cas.id}-${bras}-${r}`);
  if (existsSync(depot)) throw new Error(`${depot} existe déjà : une autre --sortie`);
  monterCas(cas, depot);
  const debut = Date.now();
  const p = spawnSync('claude', argsClaude(briefDeRevue(depot, cas), definitionAgent(texte), modele), { cwd: depot, encoding: 'utf8', timeout: 30 * 60_000, maxBuffer: 64 * 1024 * 1024 });
  const dureeS = Math.round((Date.now() - debut) / 1000);
  const { json, echec } = lireSortie(p.stdout, p.status); // L1087 : le result du flux décide, jamais le code de sortie ; sortie illisible : revue en échec, gardée telle quelle
  const rapport = typeof json?.result === 'string' ? json.result : '';
  writeFileSync(join(sortie, `${cas.id}-${bras}-${r}.md`), !echec && rapport ? rapport : `${p.stdout}\n${p.stderr}`); // en échec : la sortie entière, jamais un texte d'erreur seul pris pour un rapport
  const base = { cas: cas.id, sorte: cas.sorte, bras, repetition: r, depot, dureeS, coutUsd: json?.total_cost_usd ?? null, tours: json?.num_turns ?? null };
  if (echec) return { ...base, echec: `${echec}${p.error ? ` (${p.error.message})` : ''}` };
  return { ...base, ...noter(cas, rapport) };
}

const option = (argv, nom) => { const i = argv.indexOf(nom); return i >= 0 ? argv[i + 1] : undefined; };
const horodatage = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

/** Un argument entre guillemets simples pour `sh` (espaces, apostrophes, `$` gardés tels quels). */
export const guillemets = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** `--preparer` : monte chaque dépôt et écrit les deux agents et les commandes à lancer, sans session facturée. */
function preparer(dossier, casChoisis, textes, modele) {
  const commandes = [];
  for (const bras of BRAS) writeFileSync(join(dossier, `agent-${bras}.json`), JSON.stringify({ 'code-reviewer': definitionAgent(textes[bras]) }));
  for (const cas of casChoisis) for (const bras of BRAS) {
    const depot = join(dossier, `${cas.id}-${bras}`);
    monterCas(cas, depot);
    // les mêmes arguments que --jouer (argsClaude, garde-fou git push compris), la définition de l'agent lue dans son fichier
    const args = argsClaude(briefDeRevue(depot, cas), {}, modele).map(guillemets);
    args[args.indexOf(guillemets('--agents')) + 1] = `"$(cat ${guillemets(join(dossier, `agent-${bras}.json`))})"`;
    commandes.push(`(cd ${guillemets(depot)} && time claude ${args.join(' ')} > ${guillemets(`${depot}.json`)})`);
  }
  writeFileSync(join(dossier, 'commandes.sh'), `#!/bin/sh\n# L968 : une revue par ligne, facturée.\n${commandes.join('\n')}\n`);
  return `${casChoisis.length * BRAS.length} dépôt(s) montés dans ${dossier} ; commandes : ${join(dossier, 'commandes.sh')}`;
}

/** Les cas choisis par `--cas` (tous sans l'option) ; un id inconnu est refusé. */
function casDe(argv) {
  const tous = lireCas();
  const ids = option(argv, '--cas')?.split(',');
  if (!ids) return tous;
  const inconnus = ids.filter((i) => !tous.some((c) => c.id === i));
  if (inconnus.length) throw new Error(`cas inconnu : ${inconnus.join(', ')}`);
  return tous.filter((c) => ids.includes(c.id));
}

/** `--jouer` : chaque cas, chaque bras, chaque répétition ; `resultats.json` réécrit après chaque revue (un banc coupé garde ce qu'il a). */
function jouer(argv, casChoisis, textes, modele) {
  const bras = option(argv, '--bras')?.split(',') ?? BRAS;
  if (bras.some((b) => !BRAS.includes(b))) throw new Error(`bras inconnu : ${bras.join(',')} (avec, sans)`);
  const repetitions = Number(option(argv, '--repetitions') ?? 1);
  if (!Number.isInteger(repetitions) || repetitions < 1) throw new Error('--repetitions : un entier ≥ 1');
  const sortie = option(argv, '--sortie') ?? join(tmpdir(), 'banc-revue-l968', horodatage());
  mkdirSync(sortie, { recursive: true });
  const resultats = [];
  // ordre alterné d'une répétition et d'un cas à l'autre : ni bras toujours premier sur la machine fraîche
  for (let r = 1; r <= repetitions; r++) casChoisis.forEach((cas, i) => {
    for (const b of (i + r) % 2 ? [...bras].reverse() : bras) {
      resultats.push(jouerRevue({ cas, bras: b, texte: textes[b], modele, sortie, r }));
      writeFileSync(join(sortie, 'resultats.json'), `${JSON.stringify(resultats, null, 2)}\n`);
    }
  });
  const resume = resumer(resultats);
  writeFileSync(join(sortie, 'resume.md'), resume);
  return `${resume}\nRapports et resultats.json : ${sortie}`;
}

const USAGE = 'usage : --liste | --preparer <dossier> | --jouer [--cas a,b] [--bras avec,sans] [--repetitions N] [--modele m] [--sortie d] [--sans-ref ref]';

export function main(argv) {
  const casChoisis = casDe(argv);
  if (argv.includes('--liste')) return casChoisis.map((c) => `${c.id}\t${c.sorte}\t${c.lot}\t${c.omission?.fichier ?? '—'}`).join('\n');
  const aPreparer = option(argv, '--preparer');
  if (!aPreparer && !argv.includes('--jouer')) throw new Error(USAGE);
  const modele = option(argv, '--modele') ?? 'opus';
  const textes = textesDesBras(RACINE, option(argv, '--sans-ref'));
  if (!aPreparer) return jouer(argv, casChoisis, textes, modele);
  if (existsSync(aPreparer) && readdirSync(aPreparer).length) throw new Error(`${aPreparer} n'est pas vide`);
  mkdirSync(aPreparer, { recursive: true });
  return preparer(aPreparer, casChoisis, textes, modele);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { console.log(main(process.argv.slice(2))); } catch (e) { console.error(`banc-revue-exhaustivite : ${e.message}`); process.exit(2); }
}
