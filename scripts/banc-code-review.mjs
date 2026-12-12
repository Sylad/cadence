#!/usr/bin/env node
// Bras /code-review de la revue mensuelle D-30 (L1091). Les cas à défaut connu du banc L968 sont relus par deux bras : l'agent
// code-reviewer du dépôt (`agent`) et le /code-review de Claude Code (`code-review`), qui reçoit les mêmes règles par un REVIEW.md
// tiré du texte de l'agent. Claude Code ≥ 2.1.337 exigé (REVIEW.md suivi depuis 2.1.333, règles sautées corrigées en 2.1.337).
// Un juge d'une autre famille que les relecteurs, et pas plus faible, dit si chaque rapport nomme le défaut connu (veille #79).
//   node scripts/banc-code-review.mjs --liste
//   node scripts/banc-code-review.mjs --review-md <cas>        le REVIEW.md que reçoit le bras code-review, sans rien lancer
//   node scripts/banc-code-review.mjs --jouer [--cas a,b] [--bras agent,code-review] [--repetitions N] [--modele opus] [--juge fable] [--niveau high] [--sortie d]
//   node scripts/banc-code-review.mjs --reprendre <sortie> [--juge j]   rejoue les revues coupées ou en échec, puis juge
//   node scripts/banc-code-review.mjs --juger <sortie> [--juge j]       juge ce qui n'a pas d'avis valable, sans rejouer de revue
// Chaque revue et chaque avis du juge est une session `claude -p` facturée. Mode d'emploi : docs/mesures/code-review-l1091.md.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { briefDeRevue, definitionAgent, lireCas, monterCas } from './banc-revue-exhaustivite.mjs';
import {
  BRAS, briefDuJuge, comparerVersions, ecartsDuJuge, echapper, empreinte, empreinteAvis, lireAvis, lireSession, NIVEAUX, relecteursDe, resumer,
  reviewMd, TEMOIN_REVIEW_MD, versionDe, VERSION_MIN,
} from './banc-code-review-regles.mjs';
import { prendreVerrou } from './verrou-sortie.mjs';

const RACINE = join(fileURLToPath(import.meta.url), '..', '..');
/** Outils interdits aux relecteurs, en une seule valeur : `--disallowedTools` est variadique, une liste séparée avale ce qui suit. */
export const OUTILS_INTERDITS = 'Edit,Write,NotebookEdit,Bash(git push:*)';

/** La version de Claude Code, refusée sous 2.1.337 : le bras code-review ne lirait pas ses règles en entier. */
export function exigerVersion(commande = 'claude') {
  const p = spawnSync(commande, ['--version'], { encoding: 'utf8', timeout: 30_000 });
  const v = p.status === 0 ? versionDe(p.stdout) : null;
  if (!v) throw new Error(`\`${commande} --version\` ne rend pas de version lisible : Claude Code ≥ ${VERSION_MIN} est exigé`);
  if (comparerVersions(v, VERSION_MIN) < 0) throw new Error(`Claude Code ${v} < ${VERSION_MIN} : REVIEW.md suivi depuis 2.1.333, règles sautées avant 2.1.337`);
  return v;
}

/** Les cas du banc L968 ; un cas planté sans `description` est refusé : le juge n'aurait rien à chercher. */
export function casDuBanc(cas = lireCas()) {
  const sans = cas.filter((c) => c.omission && !c.omission.description?.trim()).map((c) => c.id);
  if (sans.length) throw new Error(`cas sans description du défaut, que lit le juge : ${sans.join(', ')}`);
  return cas;
}

const sortieFlux = ['--output-format', 'stream-json', '--verbose'];
/** Arguments du bras agent : l'agent du dépôt seul, comme le banc L968. */
export const argsAgent = (brief, definition, modele) => ['-p', brief, ...sortieFlux, '--model', modele,
  '--agents', JSON.stringify({ 'code-reviewer': definition }), '--agent', 'code-reviewer', '--permission-mode', 'bypassPermissions', '--disallowedTools', OUTILS_INTERDITS];

/** La branche du lot : `main` reste au commit de base, le lot est sur sa branche, extraite. */
export const brancheDuLot = (cas) => `lot/${cas.lot}`;

/** Arguments du bras code-review : la commande sur `main...lot/<lot>`, sans outil d'écriture. */
export function argsCodeReview(niveau, cas, modele) {
  if (!NIVEAUX.includes(niveau)) throw new Error(`niveau ${niveau} refusé : ${NIVEAUX.join(', ')} (max et ultra seulement sur demande explicite)`);
  return ['-p', `/code-review ${niveau} main...${brancheDuLot(cas)}`, ...sortieFlux, '--model', modele,
    '--permission-mode', 'bypassPermissions', '--disallowedTools', OUTILS_INTERDITS];
}

/** Arguments du juge : sans outil ni session gardée. */
export const argsJuge = (brief, juge) => ['-p', brief, ...sortieFlux, '--model', juge, '--no-session-persistence', '--tools', ''];

const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${a.join(' ')} : ${r.stderr.trim()}`); };

/**
 * Monte le dépôt d'une revue, le même pour les deux bras : `main` au commit de base, le lot sur sa branche, extraite, et un `origin`
 * (dépôt nu voisin, `<depot>.origine.git`) dont la branche par défaut est `main`, récupérée : /code-review lit le REVIEW.md de la
 * branche par défaut d'`origin` à son dernier fetch. Seul le bras code-review a REVIEW.md, dans le commit de base, hors du diff.
 */
export function monterRevue(cas, depot, bras, texteAgent) {
  const base = monterCas(cas, depot, bras === 'code-review' ? { 'REVIEW.md': reviewMd(texteAgent, cas) } : {});
  git(depot, 'checkout', '-q', '-b', brancheDuLot(cas));
  git(depot, 'branch', '-f', 'main', base);
  const origine = `${depot}.origine.git`;
  git(join(depot, '..'), 'init', '-q', '--bare', '-b', 'main', origine);
  git(depot, 'remote', 'add', 'origin', origine);
  git(depot, 'push', '-q', 'origin', 'main');
  git(depot, 'fetch', '-q', 'origin');
  git(depot, 'remote', 'set-head', 'origin', 'main');
  return base;
}

/** Les fichiers de code que le lot écrit (hors tests) : un rapport qui n'en nomme aucun a peut-être relu autre chose. */
export function fichiersDuLot(cas) {
  const lot = join(cas.dossier, 'lot');
  return readdirSync(lot, { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
    .map((d) => relative(lot, join(d.parentPath ?? d.path, d.name)).split('\\').join('/')).filter((f) => !f.startsWith('tests/')).sort();
}
/** Le nom seul compte, entier : « sous-commandes.mjs » ne cite pas « commandes.mjs ». */
export const citeLeLot = (cas, rapport) => fichiersDuLot(cas).some((f) => new RegExp(`(^|[^\\w.-])${echapper(f.split('/').pop())}(?![\\w-])`).test(rapport));

/** Lance `claude` : la sortie brute, l'arrêt du processus et la durée. Le sens (result, échec) vient de lireSession. */
export function lancerClaude(args, cwd) {
  const debut = Date.now();
  const p = spawnSync('claude', args, { cwd, encoding: 'utf8', timeout: 30 * 60_000, maxBuffer: 64 * 1024 * 1024 });
  return { stdout: `${p.stdout ?? ''}`, stderr: `${p.stderr ?? ''}`, arret: { status: p.status, signal: p.signal, error: p.error?.message ?? null },
    dureeS: Math.round((Date.now() - debut) / 1000) };
}

/**
 * Juge un rapport. La règle du juge est vérifiée sur les alias avant de lancer, puis sur le modèle principal réellement facturé
 * (`system/init`) ; ses modèles d'appoint ne comptent pas. `passage.modeleJuge` : le modèle juge des avis de ce passage ; un avis
 * rendu par un autre est refusé (la table ne mélange pas deux juges). Un échec donne `{ echec }` : la revue reste, non jugée.
 */
export function juger({ cas, rapport, juge, relecteurs, lancer = lancerClaude, passage = { modeleJuge: null } }) {
  const base = { juge, empreinte: empreinteAvis(cas, rapport, juge), sessionLancee: false, coutUsd: null, modeleJuge: null, autresModeles: [] };
  const avant = ecartsDuJuge([juge], relecteurs);
  if (avant.length) return { ...base, echec: `juge refusé avant de lancer : ${avant.join(' ; ')}` };
  const p = lancer(argsJuge(briefDuJuge(cas, rapport), juge), tmpdir());
  const s = lireSession(p.stdout, p.arret);
  const j = { ...base, sessionLancee: true, coutUsd: s.coutUsd, modeleJuge: s.modele, autresModeles: s.modeles.filter((m) => m !== s.modele) };
  if (s.echec) return { ...j, echec: `session du juge en échec (${s.echec}) : relancer --juger` };
  if (!s.modele) return { ...j, echec: 'modèle principal du juge non lu (pas de system/init) : relancer --juger' };
  const ecarts = ecartsDuJuge([s.modele], relecteurs);
  if (ecarts.length) return { ...j, echec: `juge refusé : ${ecarts.join(' ; ')}` };
  if (passage.modeleJuge && passage.modeleJuge !== s.modele) {
    return { ...j, echec: `juge sur ${s.modele}, les autres avis de ce passage sur ${passage.modeleJuge} : relancer --juger` };
  }
  passage.modeleJuge = s.modele;
  try { return { ...j, avis: lireAvis(s.rapport, rapport, cas) }; } catch (e) { return { ...j, echec: `avis refusé : ${e.message}` }; }
}

/** Un avis encore valable : tranché (ni échec ni `incertain`), sur le même brief (défaut, but, rapport) et le même juge demandé. */
export const avisValable = (r, cas, rapport, juge) =>
  Boolean(r.jugement?.avis && !r.jugement.echec && r.jugement.avis.vu !== 'incertain' && r.jugement.empreinte === empreinteAvis(cas, rapport, juge));

const lireTexte = (f) => {
  try { return readFileSync(f, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
};

/** Écrit resultats.json par renommage, verrou tenu : un arrêt en pleine écriture laisse l'ancien fichier entier. */
function ecrire(b) {
  const f = join(b.sortie, 'resultats.json');
  b.verrou.tenir();
  writeFileSync(`${f}.tmp`, `${JSON.stringify(b.banc, null, 2)}\n`);
  renameSync(`${f}.tmp`, f);
}

/** Un essai gardé sur disque : la sortie de claude, puis une ligne `banc-arret` (code, signal, durée, version). */
const essaiBrut = (p, version) => {
  const arret = JSON.stringify({ type: 'banc-arret', ...p.arret, dureeS: p.dureeS, claudeCode: version });
  return `${p.stdout}${p.stdout.endsWith('\n') || !p.stdout ? '' : '\n'}${arret}\n`;
};
function lireEssai(brut) {
  const arret = brut.trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e?.type === 'banc-arret').pop() ?? {};
  return { arret, s: lireSession(brut, arret) };
}

/**
 * Joue (ou rejoue) une revue. La sortie de claude est écrite dans `<revue>.essai-<n>.jsonl` dès la fin de la session, avant tout
 * le reste : un arrêt avant resultats.json laisse cet essai, que la reprise relit au lieu de repayer une session.
 */
function jouerRevue(b, r, cas) {
  const nom = `${r.cas}-${r.bras}-${r.repetition}`, fichier = `${nom}.essai-${r.essais.length + 1}.jsonl`;
  let brut = lireTexte(join(b.sortie, fichier));
  if (brut === null) {
    const depot = join(b.sortie, 'depots', nom);
    for (const d of [depot, `${depot}.origine.git`]) rmSync(d, { recursive: true, force: true }); // essai coupé en pleine session
    monterRevue(cas, depot, r.bras, b.texteAgent);
    const args = r.bras === 'agent'
      ? argsAgent(briefDeRevue(depot, cas), definitionAgent(b.texteAgent), b.banc.modele)
      : argsCodeReview(b.banc.niveau, cas, b.banc.modele);
    const p = b.lancer(args, depot);
    brut = essaiBrut(p, b.version);
    b.verrou.tenir();
    writeFileSync(join(b.sortie, fichier), brut);
  }
  const { arret, s } = lireEssai(brut);
  b.verrou.tenir();
  writeFileSync(join(b.sortie, r.rapport), s.rapport || brut);
  const dureeS = arret.dureeS ?? null;
  const { coutUsd, tours, modele, modeles, echec } = s;
  r.essais.push({ fichier, claudeCode: arret.claudeCode ?? null, dureeS, coutUsd, tours, modele, modeles, echec });
  if (s.echec) r.echec = `revue en échec (${s.echec}) : relancer --reprendre`;
  else {
    delete r.echec;
    Object.assign(r, { jouee: true, dureeS, modele: s.modele, modeles: s.modeles, citeLeLot: citeLeLot(cas, s.rapport) });
    r.reviewMdLu = s.rapport.includes(TEMOIN_REVIEW_MD);
  }
  ecrire(b);
}

/** Juge une revue, puis relit son rapport : changé pendant l'appel, l'avis porte sur l'ancienne version et n'est pas gardé. */
function jugerRevue(b, r, cas, passage) {
  const f = join(b.sortie, r.rapport), rapport = readFileSync(f, 'utf8');
  let j = juger({ cas, rapport, juge: b.banc.juge, relecteurs: relecteursDe(r), lancer: b.lancer, passage });
  if (lireTexte(f) !== rapport) { j = { ...j, avis: undefined, echec: 'rapport changé pendant le juge : relancer --juger' }; delete j.avis; }
  r.jugement = j;
  if (j.sessionLancee) r.coutsJuge = [...(r.coutsJuge ?? []), j.coutUsd];
  ecrire(b);
}

/**
 * Juge chaque revue jouée sans avis valable. Le premier avis du passage fixe le modèle juge : un avis gardé d'un autre modèle (le
 * modèle derrière l'alias a changé) est rejugé ; des avis gardés de plusieurs modèles sans rien d'autre à juger : le premier est
 * rejugé pour fixer le modèle. Chaque revue est jugée au plus une fois par passage. Rend le nombre de sessions du juge.
 */
function jugerTout(b) {
  const passage = { modeleJuge: null }, faits = new Set();
  const casDe = (r) => b.cas.find((c) => c.id === r.cas);
  const jugeable = (r) => r.jouee && casDe(r) && !faits.has(r);
  const valable = (r) => avisValable(r, casDe(r), readFileSync(join(b.sortie, r.rapport), 'utf8'), b.banc.juge);
  const aJuger = (r) => jugeable(r) && (!valable(r) || (passage.modeleJuge && r.jugement.modeleJuge !== passage.modeleJuge));
  let n = 0;
  for (;;) {
    let r = b.banc.revues.find(aJuger);
    if (!r && !passage.modeleJuge) {
      const gardes = b.banc.revues.filter((x) => x.jouee && casDe(x) && valable(x));
      if (new Set(gardes.map((x) => x.jugement.modeleJuge)).size > 1) r = gardes.find((x) => !faits.has(x));
    }
    if (!r) return n;
    faits.add(r);
    jugerRevue(b, r, casDe(r), passage);
    n++;
  }
}

/** Ce qui reste à faire, en commandes vraies : les revues non jouées à reprendre, les non jugées à juger. */
function bilan(b) {
  const resume = resumer(b.banc.revues);
  writeFileSync(join(b.sortie, 'resume.md'), resume);
  const aRejouer = b.banc.revues.filter((r) => !r.jouee).length;
  const sonCas = (r) => b.cas.find((c) => c.id === r.cas);
  const avisTranche = (r) => avisValable(r, sonCas(r), lireTexte(join(b.sortie, r.rapport)) ?? '', b.banc.juge);
  const nonJugees = b.banc.revues.filter((r) => r.jouee && sonCas(r) && !avisTranche(r)).length;
  const absents = b.banc.revues.filter((r) => !b.cas.some((c) => c.id === r.cas)).length;
  return [resume, `Rapports et resultats.json : ${b.sortie}`,
    ...(aRejouer ? [`${aRejouer} revue(s) sans rapport valable : node scripts/banc-code-review.mjs --reprendre ${b.sortie}`] : []),
    ...(nonJugees ? [`${nonJugees} revue(s) sans avis tranché : node scripts/banc-code-review.mjs --juger ${b.sortie}`] : []),
    ...(absents ? [`${absents} revue(s) d'un cas qui n'existe plus : ni rejouées ni jugées`] : [])].join('\n');
}

const option = (argv, nom) => { const i = argv.indexOf(nom); return i >= 0 ? argv[i + 1] : undefined; };

/** Le juge d'un passage : `--juge`, sinon celui du banc ; refusé d'emblée s'il est de la famille du modèle demandé ou plus faible. */
function jugeDe(argv, modele, defaut) {
  const juge = option(argv, '--juge') ?? defaut;
  const ecarts = ecartsDuJuge([juge], [modele]);
  if (ecarts.length) throw new Error(`juge refusé avant le banc : ${ecarts.join(' ; ')}`);
  return juge;
}

/**
 * Fait avancer une sortie, verrou tenu : relit resultats.json après avoir pris le verrou (jamais une liste lue avant), refuse un
 * texte d'agent changé depuis le début du banc, rejoue chaque revue sans rapport valable (`rejouer`), puis juge.
 */
export function avancer(sortie, { argv = [], rejouer, lancer = lancerClaude, cas = casDuBanc(), version } = {}) {
  const verrou = prendreVerrou(sortie);
  try {
    const f = join(sortie, 'resultats.json'), texte = lireTexte(f);
    if (texte === null) throw new Error(`${sortie} n'a pas de resultats.json : rien à reprendre`);
    let banc;
    try { banc = JSON.parse(texte); } catch (e) { throw new Error(`${f} illisible : ${e.message}`); }
    const texteAgent = readFileSync(join(RACINE, 'agents/code-reviewer.md'), 'utf8');
    if (empreinte(texteAgent) !== banc.agent) throw new Error('agents/code-reviewer.md a changé depuis le début de ce banc : les bras ne relisent plus avec les mêmes règles, une autre --sortie');
    banc.juge = jugeDe(argv, banc.modele, banc.juge);
    const b = { sortie, banc, texteAgent, cas, lancer, verrou, version: null };
    const aJouer = rejouer ? banc.revues.filter((r) => !r.jouee && cas.some((c) => c.id === r.cas)) : [];
    if (aJouer.length) b.version = version ?? exigerVersion();
    for (const r of aJouer) jouerRevue(b, r, cas.find((c) => c.id === r.cas));
    jugerTout(b);
    return bilan(b);
  } finally { verrou.liberer(); }
}

/** Les revues d'un banc, ordre des bras alterné d'un cas et d'une répétition à l'autre. */
export function planDuBanc(casChoisis, bras, repetitions) {
  const revues = [];
  for (let r = 1; r <= repetitions; r++) casChoisis.forEach((cas, i) => {
    for (const b of (i + r) % 2 ? [...bras].reverse() : bras) {
      revues.push({ cas: cas.id, sorte: cas.sorte, bras: b, repetition: r, rapport: `${cas.id}-${b}-${r}.md`, essais: [], coutsJuge: [] });
    }
  });
  return revues;
}

function jouer(argv, casChoisis, lancer) {
  const bras = option(argv, '--bras')?.split(',') ?? BRAS;
  if (bras.some((b) => !BRAS.includes(b))) throw new Error(`bras inconnu : ${bras.join(',')} (${BRAS.join(', ')})`);
  const repetitions = Number(option(argv, '--repetitions') ?? 1);
  if (!Number.isInteger(repetitions) || repetitions < 1) throw new Error('--repetitions : un entier ≥ 1');
  const modele = option(argv, '--modele') ?? 'opus', niveau = option(argv, '--niveau') ?? 'high';
  argsCodeReview(niveau, casChoisis[0], modele);
  const juge = jugeDe(argv, modele, 'fable');
  const version = exigerVersion();
  const sortie = option(argv, '--sortie') ?? join(tmpdir(), 'banc-code-review-l1091', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19));
  mkdirSync(sortie, { recursive: true });
  const f = join(sortie, 'resultats.json'), refus = `${sortie} a déjà un resultats.json : une autre --sortie, ou --reprendre ${sortie}`;
  if (existsSync(f)) throw new Error(refus);
  const verrou = prendreVerrou(sortie);
  try {
    if (existsSync(f)) throw new Error(refus); // un autre --jouer a fini entre le premier regard et le verrou
    const texteAgent = readFileSync(join(RACINE, 'agents/code-reviewer.md'), 'utf8');
    ecrire({ sortie, verrou, banc: { lot: 'L1091', modele, niveau, juge, agent: empreinte(texteAgent), revues: planDuBanc(casChoisis, bras, repetitions) } });
  } finally { verrou.liberer(); }
  return avancer(sortie, { rejouer: true, lancer, version });
}

const USAGE = 'usage : --liste | --review-md <cas> | --jouer [--cas a,b] [--bras agent,code-review] [--repetitions N] [--modele m] [--juge j] [--niveau n] [--sortie d]'
  + ' | --reprendre <sortie> [--juge j] | --juger <sortie> [--juge j]';

function casDe(argv) {
  const tous = casDuBanc(), ids = option(argv, '--cas')?.split(',');
  if (!ids) return tous;
  const inconnus = ids.filter((i) => !tous.some((c) => c.id === i));
  if (inconnus.length) throw new Error(`cas inconnu : ${inconnus.join(', ')}`);
  return tous.filter((c) => ids.includes(c.id));
}

export function main(argv, { lancer = lancerClaude } = {}) {
  if (argv.includes('--liste')) return casDuBanc().map((c) => `${c.id}\t${c.sorte}\t${c.omission ? 'défaut connu' : 'témoin'}`).join('\n');
  const id = option(argv, '--review-md');
  if (id) return reviewMd(readFileSync(join(RACINE, 'agents/code-reviewer.md'), 'utf8'), casDe(['--cas', id])[0]);
  for (const [nom, rejouer] of [['--reprendre', true], ['--juger', false]]) {
    const sortie = option(argv, nom);
    if (sortie) return avancer(sortie, { argv, rejouer, lancer });
  }
  if (argv.includes('--jouer')) return jouer(argv, casDe(argv), lancer);
  throw new Error(USAGE);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { console.log(main(process.argv.slice(2))); } catch (e) { console.error(`banc-code-review : ${e.message}`); process.exit(2); }
}
