#!/usr/bin/env node
// Précision des relecteurs (veille #78), mesurée sur les lots du bras témoin (mêmes lots, même relevé). Chaque revue
// d'un lot (code-reviewer, ux-reviewer) entre au relevé avec ses constats ; le lead tranche chaque constat (fondé, sans défaut,
// préexistant) ; un bras « filtre indépendant » (une session neuve, docs/mesures/precision-relecteurs-l969/filtre-constats.md)
// tranche les mêmes constats sans voir la vérité. Mesure : part des constats fondés par relecteur, avant et après filtre, et coût.
//   node scripts/precision-relecteurs.mjs --ajouter <releve.json> <rapport.md> --lot L --relecteur r --bras temoin|cadence [--projet p] [--cout $] [--duree s]
//   node scripts/precision-relecteurs.mjs --trancher <releve.json> --revue N C1=fonde C2=sans-defaut C3=preexistant
//   node scripts/precision-relecteurs.mjs --filtrer <releve.json> --revue N --depot <d> [--modele sonnet] [--avec-claude-md] [--a-blanc]
//   node scripts/precision-relecteurs.mjs --resumer <releve.json>
// --filtrer lance une session `claude -p` facturée. Le filtre juge sans les CLAUDE.md du projet ni de l'utilisateur (`omitClaudeMd` de son
// agent, L1010) ; --avec-claude-md joue le bras de comparaison, avec eux, sur les mêmes constats. Mode d'emploi : docs/mesures/precision-relecteurs-l969.md.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { definitionAgent, guillemets } from './banc-revue-exhaustivite.mjs';
import { lireSortie } from './environnement-banc.mjs';

const RACINE = join(fileURLToPath(import.meta.url), '..', '..');
export const AGENT_FILTRE = join(RACINE, 'docs/mesures/precision-relecteurs-l969/filtre-constats.md');
export const STATUTS = ['fonde', 'sans-defaut', 'preexistant'];
export const BRAS = ['temoin', 'cadence'];
/**
 * `claudeMdExcludes` d'une session sans aucun CLAUDE.md (le même que `SANS_CLAUDE_MD` de src/session-claude/launch.ts) : `omitClaudeMd`
 * ne s'applique qu'à un sous-agent, or le filtre est l'agent principal de sa session (`--agent`) ; mesuré en Claude Code 2.1.337.
 */
export const SANS_CLAUDE_MD = ['**/CLAUDE.md', '**/CLAUDE.local.md'];
const GRAVITES = { blocking: 'blocking', bloquant: 'blocking', major: 'major', majeur: 'major', minor: 'minor', mineur: 'minor' };

/** Le libellé d'une ligne, sans puce, dièses ni gras en tête : « - **Not verified**: x » → « not verified**: x ». */
function libelle(ligne) {
  let t = ligne.trim();
  for (const marque of ['- ', '* ']) if (t.startsWith(marque)) t = t.slice(2).trimStart();
  while (t.startsWith('#')) t = t.slice(1);
  t = t.trimStart();
  if (t.startsWith('**')) t = t.slice(2).trimStart();
  return t.toLowerCase();
}
/** Les autres sections du rapport (code-reviewer, ux-reviewer) : leur titre ferme celle des constats. */
const AUTRES_SECTIONS = ['not verified', 'non vérifié', 'proposed sub-tasks', 'sous-tâches proposées', 'pre-existing defects', 'défauts préexistants',
  'verdict', 'requirements', 'exigences', 'commits reviewed', 'described mockup', 'scenarios tried', 'scénarios joués', 'scénarios essayés'];
/** Un titre de section parmi `noms` : un titre markdown, ou le nom, une parenthèse éventuelle (`(L968)`), puis rien, `**` ou `:` (pas « verdict line is… »). */
function estSection(ligne, noms) {
  const l = libelle(ligne).trimEnd();
  return noms.some((m) => {
    if (!l.startsWith(m)) return false;
    const reste = l.slice(m.length).replace(/^ \([^()]*\)/, '');
    return ligne.trimStart().startsWith('#') || reste === '' || reste.startsWith('**') || reste.startsWith(':');
  });
}
const estTitreConstats = (ligne) => estSection(ligne, ['findings', 'constats']);
/** Une ligne seulement en gras (`**Not verified**`, `**Requirements**:`). */
const enGrasSeule = (ligne) => {
  const t = ligne.trim();
  return t.startsWith('**') && (t.endsWith('**') || t.endsWith('**:')) && t.split('**').length === 3;
};
const finDeSection = (ligne) => estSection(ligne, AUTRES_SECTIONS) || /^#{1,2}\s/.test(ligne) || enGrasSeule(ligne);

/** Un item de liste (`- `, `* `, `1. `, `1) `) ou un titre `###` : son retrait et son contenu ; `null` pour une autre ligne. */
function item(ligne) {
  const t = ligne.trimStart();
  const m = /^(?:[-*]|\d{1,3}[.)]|#{3,6})\s/.exec(t);
  return m ? { retrait: ligne.length - t.length, contenu: t.slice(m[0].length).trim() } : null;
}

/** Le premier `fichier.ext:ligne` d'un texte. */
function lieuDe(texte) {
  for (const mot of texte.split(/[\s`'"(),;[\]]+/)) {
    const m = /^([\w./@-]+):(\d+)/.exec(mot);
    if (m && m[1].includes('.') && !m[1].endsWith('.')) return `${m[1]}:${m[2]}`;
  }
  return null;
}

/**
 * Les constats d'un rapport de revue : les items de premier niveau de sa section « Findings » (liste, liste numérotée ou titre),
 * numérotés C1, C2… dans l'ordre du rapport, avec la gravité et le premier `fichier:ligne` qu'ils citent. La section s'arrête au
 * titre d'une autre section, à un titre markdown de niveau 1 ou 2, ou à une ligne seulement en gras.
 */
export function extraireConstats(rapport) {
  const lignes = rapport.split('\n');
  const debut = lignes.findIndex(estTitreConstats);
  if (debut < 0) return [];
  const section = [];
  for (const ligne of lignes.slice(debut + 1)) {
    if (finDeSection(ligne)) break;
    section.push(ligne);
  }
  const retrait = Math.min(...section.map(item).filter(Boolean).map((x) => x.retrait));
  const items = [];
  for (const ligne of section) {
    const x = item(ligne);
    if (x?.retrait === retrait) items.push(x.contenu);
    else if (items.length && ligne.trim()) items[items.length - 1] += ` ${ligne.trim()}`;
  }
  return items.map((texte, i) => {
    const gravite = /\b(blocking|bloquant|major|majeur|minor|mineur)\b/i.exec(texte)?.[1].toLowerCase();
    return { id: `C${i + 1}`, gravite: gravite ? GRAVITES[gravite] : null, lieu: lieuDe(texte), texte, verite: null, filtre: null };
  });
}

export function lireReleve(fichier) {
  if (!existsSync(fichier)) return { revues: [] };
  const releve = JSON.parse(readFileSync(fichier, 'utf8'));
  if (!Array.isArray(releve.revues)) throw new Error(`${fichier} : pas de liste « revues »`);
  return releve;
}
const ecrireReleve = (fichier, releve) => writeFileSync(fichier, `${JSON.stringify(releve, null, 2)}\n`);

/** La revue n° N du relevé (à partir de 1, l'ordre d'ajout). */
function revueN(releve, n) {
  const i = Number(n);
  if (!Number.isInteger(i) || i < 1 || i > releve.revues.length) throw new Error(`--revue : un numéro de 1 à ${releve.revues.length}`);
  return releve.revues[i - 1];
}

const nombre = (v, nom) => {
  if (v === undefined) return null;
  const x = Number(v);
  if (!Number.isFinite(x) || x < 0) throw new Error(`${nom} : un nombre ≥ 0`);
  return x;
};

/** `--ajouter` : une revue entre au relevé avec ses constats extraits, vérité et filtre à trancher. */
export function ajouter(fichier, rapport, { lot, relecteur, bras, projet, cout, duree }) {
  if (!lot || !relecteur) throw new Error('--lot et --relecteur sont requis');
  if (!BRAS.includes(bras)) throw new Error(`--bras : ${BRAS.join(' ou ')}`);
  const releve = lireReleve(fichier);
  const constats = extraireConstats(readFileSync(rapport, 'utf8'));
  releve.revues.push({ lot, projet: projet ?? null, bras, relecteur, rapport, coutUsd: nombre(cout, '--cout'), dureeS: nombre(duree, '--duree'), filtre: null, constats });
  ecrireReleve(fichier, releve);
  return `revue n° ${releve.revues.length} : ${lot} ${relecteur} (${bras}), ${constats.length} constat(s)\n${constats.map((c) => `  ${c.id} [${c.gravite ?? '?'}] ${c.lieu ?? '—'} ${c.texte.slice(0, 100)}`).join('\n')}`;
}

/** Applique des paires `C1=fonde` au champ `champ` des constats d'une revue ; un id ou un statut inconnu est refusé. */
function appliquerStatuts(revue, paires, champ) {
  for (const p of paires) {
    const [id, statut] = p.split('=');
    const c = revue.constats.find((x) => x.id === id);
    if (!c) throw new Error(`constat inconnu : ${id} (${revue.constats.map((x) => x.id).join(', ') || 'aucun'})`);
    if (!STATUTS.includes(statut)) throw new Error(`statut inconnu pour ${id} : ${statut} (${STATUTS.join(', ')})`);
    c[champ] = statut;
  }
}

/** `--trancher` : la vérité du lead, constat par constat. Ne montre pas le statut du filtre. */
export function trancher(fichier, n, paires) {
  if (!paires.length) throw new Error('rien à trancher : C1=fonde C2=sans-defaut …');
  const releve = lireReleve(fichier);
  const revue = revueN(releve, n);
  appliquerStatuts(revue, paires, 'verite');
  ecrireReleve(fichier, releve);
  const restent = revue.constats.filter((c) => !c.verite).map((c) => c.id);
  return `revue n° ${n} : ${paires.length} tranché(s)${restent.length ? `, restent ${restent.join(', ')}` : ', tout est tranché'}`;
}

/** Le brief du filtre : le lot et les constats numérotés, sans le verdict du relecteur ni la vérité. */
export const briefDuFiltre = (depot, revue) => [
  `Repository: ${depot}`, `Lot: ${revue.lot}`, '', 'Findings to check:',
  ...revue.constats.map((c) => `${c.id}. ${c.texte}`),
].join('\n');

/**
 * Arguments de la session du filtre. Un agent `omitClaudeMd` reçoit `claudeMdExcludes` (SANS_CLAUDE_MD) dans `--settings` ;
 * `avecClaudeMd` (bras de comparaison, L1010) le lui retire : même agent, même brief, avec les CLAUDE.md.
 */
export function argsFiltre(brief, definition, modele, avecClaudeMd = false) {
  const { omitClaudeMd, ...sansDrapeau } = definition;
  const sansClaudeMd = Boolean(omitClaudeMd) && !avecClaudeMd;
  return [
    '-p', brief, '--output-format', 'stream-json', '--verbose', '--model', modele, // L1087 : en flux, les messages prouvent qui a écrit le result
    '--agents', JSON.stringify({ 'filtre-constats': sansClaudeMd ? definition : sansDrapeau }), '--agent', 'filtre-constats',
    ...(sansClaudeMd ? ['--settings', JSON.stringify({ claudeMdExcludes: SANS_CLAUDE_MD })] : []),
    '--permission-mode', 'bypassPermissions', '--disallowedTools', 'Edit,Write,NotebookEdit,Bash(git push:*)', // L1087 : une seule valeur (option variadique)
  ];
}

/** Les statuts du filtre : le dernier bloc ```json de sa réponse, un statut par constat de la revue. */
export function statutsDuFiltre(reponse, revue) {
  const i = reponse.lastIndexOf('```json');
  if (i < 0) throw new Error('réponse du filtre sans bloc json');
  const bloc = reponse.slice(i + '```json'.length);
  const fin = bloc.indexOf('```');
  const liste = JSON.parse(fin < 0 ? bloc : bloc.slice(0, fin));
  if (!Array.isArray(liste)) throw new Error('bloc json du filtre : une liste attendue');
  const paires = liste.map((x) => `${x.id}=${x.statut}`);
  const manquants = revue.constats.filter((c) => !liste.some((x) => x.id === c.id)).map((c) => c.id);
  if (manquants.length) throw new Error(`le filtre n'a pas tranché ${manquants.join(', ')}`);
  return paires;
}

/** La session `claude -p` du filtre, dans le dépôt : sa sortie JSON et sa durée ; une sortie illisible ou un échec lève une erreur. */
function sessionFiltre(args, depot) {
  const debut = Date.now();
  const p = spawnSync('claude', args, { cwd: depot, encoding: 'utf8', timeout: 30 * 60_000, maxBuffer: 64 * 1024 * 1024 });
  const dureeS = Math.round((Date.now() - debut) / 1000);
  const { json, echec } = lireSortie(p.stdout, p.status); // L1087 : le result du flux décide, jamais le code de sortie (2.1.337 : code non nul après un outil refusé)
  if (echec) throw new Error(`claude a échoué (${echec})${p.error ? ` (${p.error.message})` : ''} : ${String(p.stderr || p.stdout || '').slice(-300)}`);
  return { json, dureeS };
}

/**
 * `--filtrer` : une session neuve tranche les constats d'une revue ; statuts, coût et durée vont au relevé, sous `filtre` (sans
 * CLAUDE.md, `claudeMd: false`) ou, avec `avecClaudeMd`, sous `filtreAvecClaudeMd` (le bras de comparaison de L1010).
 */
export function filtrer(fichier, n, { depot, modele = 'sonnet', aBlanc = false, avecClaudeMd = false }) {
  if (!depot) throw new Error('--depot est requis : le clone du projet au commit relu');
  const releve = lireReleve(fichier);
  const revue = revueN(releve, n);
  if (!revue.constats.length) return `revue n° ${n} : aucun constat, rien à filtrer`;
  const definition = definitionAgent(readFileSync(AGENT_FILTRE, 'utf8'));
  const args = argsFiltre(briefDuFiltre(depot, revue), definition, modele, avecClaudeMd);
  if (aBlanc) return `(cd ${guillemets(depot)} && claude ${args.map(guillemets).join(' ')})`;
  const { json, dureeS } = sessionFiltre(args, depot);
  const champ = avecClaudeMd ? 'filtreAvecClaudeMd' : 'filtre';
  appliquerStatuts(revue, statutsDuFiltre(json.result, revue), champ);
  revue[champ] = { modele, claudeMd: avecClaudeMd || !definition.omitClaudeMd, coutUsd: json.total_cost_usd ?? null, dureeS, reponse: json.result };
  ecrireReleve(fichier, releve);
  const bras = revue[champ].claudeMd ? 'avec CLAUDE.md' : 'sans CLAUDE.md';
  return `revue n° ${n} filtrée (${bras}) : ${revue.constats.filter((c) => c[champ] === 'fonde').length}/${revue.constats.length} gardé(s), ${revue[champ].coutUsd ?? '?'} $, ${dureeS} s`;
}

const pct = (a, b) => (b ? `${Math.round((100 * a) / b)} %` : 'n/d');
const somme = (xs) => xs.reduce((s, x) => s + (x ?? 0), 0);
const grave = (c) => c.gravite === 'blocking' || c.gravite === 'major';

/** Les chiffres d'un groupe de revues : précision brute (constats tranchés), précision des constats gardés par le filtre, coûts. */
export function chiffres(revues) {
  const tranches = revues.flatMap((r) => r.constats.filter((c) => c.verite));
  const fondes = tranches.filter((c) => c.verite === 'fonde');
  const filtres = tranches.filter((c) => c.filtre);
  const gardes = filtres.filter((c) => c.filtre === 'fonde');
  const perdus = filtres.filter((c) => c.verite === 'fonde' && c.filtre !== 'fonde');
  return {
    revues: revues.length,
    constats: somme(revues.map((r) => r.constats.length)),
    tranches: tranches.length,
    fondes: fondes.length,
    sansDefaut: tranches.filter((c) => c.verite === 'sans-defaut').length,
    preexistantsBloquants: tranches.filter((c) => c.verite === 'preexistant' && grave(c)).length,
    precision: pct(fondes.length, tranches.length),
    filtres: filtres.length,
    gardes: gardes.length,
    precisionFiltre: pct(gardes.filter((c) => c.verite === 'fonde').length, gardes.length),
    perdus: perdus.length,
    perdusGraves: perdus.filter(grave).length,
    coutRevuesUsd: somme(revues.map((r) => r.coutUsd)),
    coutFiltreUsd: somme(revues.map((r) => r.filtre?.coutUsd)),
  };
}

/**
 * Le filtre sans CLAUDE.md contre le filtre avec (L1010), sur les MÊMES constats : ceux que la vérité a tranchés et que les deux bras
 * ont filtrés. Seules comptent les revues dont `filtre` a tourné sans CLAUDE.md (`claudeMd: false`) et qui ont `filtreAvecClaudeMd` ;
 * un `filtre` d'avant L1010 (sans `claudeMd`) tournait avec, il est à rejouer. Coûts : ceux des deux sessions de ces revues.
 */
export function comparerClaudeMd(revues) {
  const paires = revues.filter((r) => r.filtre?.claudeMd === false && r.filtreAvecClaudeMd?.claudeMd === true);
  const communs = paires.flatMap((r) => r.constats.filter((c) => c.verite && c.filtre && c.filtreAvecClaudeMd));
  const bras = (champ) => {
    const gardes = communs.filter((c) => c[champ] === 'fonde');
    const perdus = communs.filter((c) => c.verite === 'fonde' && c[champ] !== 'fonde');
    const precision = pct(gardes.filter((c) => c.verite === 'fonde').length, gardes.length);
    return { gardes: gardes.length, precision, perdus: perdus.length, perdusGraves: perdus.filter(grave).length };
  };
  return {
    revues: paires.length, constats: communs.length, fondes: communs.filter((c) => c.verite === 'fonde').length,
    sans: { ...bras('filtre'), coutUsd: somme(paires.map((r) => r.filtre.coutUsd)) },
    avec: { ...bras('filtreAvecClaudeMd'), coutUsd: somme(paires.map((r) => r.filtreAvecClaudeMd.coutUsd)) },
    desaccords: communs.filter((c) => c.filtre !== c.filtreAvecClaudeMd).length,
  };
}

/** `--resumer` : une ligne par relecteur et par bras du témoin, puis le total ; puis, dès qu'un bras avec CLAUDE.md a tourné, la comparaison de L1010. */
export function resumer(releve) {
  const groupes = new Map();
  for (const r of releve.revues) {
    const cle = `${r.relecteur} · ${r.bras}`;
    groupes.set(cle, [...(groupes.get(cle) ?? []), r]);
  }
  const lignes = [
    '| Relecteur · bras | Revues | Constats (tranchés) | Fondés | Sans défaut | Préexistants graves | Précision | Filtre : gardés | Précision filtrée | Fondés perdus (graves) | Coût revues ($) | Coût filtre ($) |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const [cle, revues] of [...[...groupes].sort(), ['total', releve.revues]]) {
    const c = chiffres(revues);
    lignes.push(`| ${cle} | ${c.revues} | ${c.constats} (${c.tranches}) | ${c.fondes} | ${c.sansDefaut} | ${c.preexistantsBloquants} | ${c.precision} | ${c.gardes}/${c.filtres} | ${c.precisionFiltre} | ${c.perdus} (${c.perdusGraves}) | ${c.coutRevuesUsd.toFixed(2)} | ${c.coutFiltreUsd.toFixed(2)} |`);
  }
  if (releve.revues.some((r) => r.filtreAvecClaudeMd)) {
    lignes.push('', 'Filtre sans contre avec CLAUDE.md (L1010), sur les mêmes constats :', '',
      '| Relecteur · bras | Revues | Constats communs | Fondés | Sans : gardés | Sans : précision | Sans : perdus (graves) | Avec : gardés | Avec : précision | Avec : perdus (graves) | Désaccords | Coût sans ($) | Coût avec ($) |',
      '|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const [cle, revues] of [...[...groupes].sort(), ['total', releve.revues]]) {
      const c = comparerClaudeMd(revues);
      const bras = (b) => `${b.gardes} | ${b.precision} | ${b.perdus} (${b.perdusGraves})`;
      lignes.push(`| ${cle} | ${c.revues} | ${c.constats} | ${c.fondes} | ${bras(c.sans)} | ${bras(c.avec)} | ${c.desaccords} | ${c.sans.coutUsd.toFixed(2)} | ${c.avec.coutUsd.toFixed(2)} |`);
    }
  }
  return `${lignes.join('\n')}\n`;
}

const option = (argv, nom) => { const i = argv.indexOf(nom); return i >= 0 ? argv[i + 1] : undefined; };
const USAGE = 'usage : --ajouter <releve> <rapport> --lot L --relecteur r --bras temoin|cadence | --trancher <releve> --revue N C1=fonde … | --filtrer <releve> --revue N --depot d [--modele m] [--avec-claude-md] [--a-blanc] | --resumer <releve>';

export function main(argv) {
  const commande = ['--ajouter', '--trancher', '--filtrer', '--resumer'].find((c) => argv.includes(c));
  const releve = commande && option(argv, commande);
  if (!releve) throw new Error(USAGE);
  if (commande === '--resumer') return resumer(lireReleve(releve));
  if (commande === '--ajouter') {
    const rapport = argv[argv.indexOf(commande) + 2];
    if (!rapport || rapport.startsWith('--')) throw new Error(USAGE);
    return ajouter(releve, rapport, { lot: option(argv, '--lot'), relecteur: option(argv, '--relecteur'), bras: option(argv, '--bras'), projet: option(argv, '--projet'), cout: option(argv, '--cout'), duree: option(argv, '--duree') });
  }
  if (commande === '--trancher') return trancher(releve, option(argv, '--revue'), argv.filter((a) => /^C\d+=/.test(a)));
  return filtrer(releve, option(argv, '--revue'), { depot: option(argv, '--depot'), modele: option(argv, '--modele'), aBlanc: argv.includes('--a-blanc'), avecClaudeMd: argv.includes('--avec-claude-md') });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { console.log(main(process.argv.slice(2))); } catch (e) { console.error(`precision-relecteurs : ${e.message}`); process.exit(2); }
}
