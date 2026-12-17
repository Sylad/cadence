// Le banc complet, court avec juges puis chaque séquence, cadence-run contre A ; ses rouges lèvent les alertes de la garde.
// Il ne tourne pas à heure fixe : seule la porte de publication le demande (verifier-publication, cadence release), une fois par version de v2.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Io } from '../io.js';
import { sequence } from '../sequence/cli.js';
import { chargerSequence } from '../sequence/sequence.js';
import { codeFinal, horsDevis, partiesDuDevis, solutionsCourantes } from '../../../scripts/temoins-calibrage.mjs';
import { racineBanc, sequencesDe } from './banc.js';
import { chargerBras } from './bras.js';
import { bench, empreinte, PARALLELES, REPO } from './cli.js';
import { bruitDuSamedi, bruitParalleleDuComplet, decisionCourt, ligneDecision, numerosARemesurer } from './bruit.js';
import type { DecisionParallele } from './parallele.js';
import { COURT, ligneOrdre, ordreParRouges } from './ordre.js';
import { prevol } from './prevol.js';
import { avantLancement, lireForfait, type Borne, type Rigueur } from './borne.js';
import { chargeExterne, chargeMachine, nombreCoeurs } from './charge.js';
import { direRestes } from './restes.js';
import { construireV2, distPerime, effacerRefus, ENV_CONSTRUIT, nonCommite, noterRefus, relancerV2 } from './refus-complet.js';
import { parisJour, PUBLIE, resteAJouer } from './verdict.js';

export const USAGE_COMPLET = 'usage : cadence2 bench complet [--sequences id1,id2] [--juge modèle] [--tout] [--jusquau-bout] [--budget <$>] [--devis]';
/** Posée sur la relance après construction, l'heure du lancement du banc : le délai du premier rouge part de là, pas de la relance. */
export const ENV_LANCE = 'CADENCE_BANC_LANCE';
/** Un objet par banc complet, le délai entre son lancement et son premier rouge (ou sa fin verte), sous la racine du banc. */
export const FICHIER_DELAIS = 'premier-rouge.jsonl';

export { sequencesDe } from './banc.js'; // la garde (cli.ts) les lit aussi

/** Construire v2 quand son dist est périmé, puis se relancer sur le dist neuf. `repo` : le dépôt du code mesuré. Substituable dans les tests. */
export type Construction = {
  repo: string; perime: (repo: string) => string | null; nonCommite: (repo: string) => string | null; construire: (repo: string) => string | null;
  relancer: (repo: string, args: string[], env: NodeJS.ProcessEnv, noter: (cause: string) => void) => Promise<number>;
};
export const CONSTRUCTION: Construction = { repo: REPO, perime: distPerime, nonCommite, construire: construireV2, relancer: relancerV2 };

/** `verifier` : charge chaque séquence avant tout bras (chemins introuvables ou d'un autre utilisateur refusés) ; absent, rien n'est vérifié.
 * `prevol`, le pré-vol (null s'il passe, sinon sa cause) ; `empreinte`, celle du code mesuré, pour la reprise : absents, ni pré-vol ni reprise. */
type Deps = { bench: typeof bench; sequence: typeof sequence; bruit: typeof bruitDuSamedi; construction?: Construction; verifier?: (racine: string, id: string) => unknown;
  prevol?: (parties: string[], io: Io) => Promise<string | null>; empreinte?: () => string;
  /** L902 : la décision du parallèle (absente : tout en série) et le banc de bruit en parallèle qui la mesure. */
  decision?: (racine: string, maintenant: Date) => DecisionParallele; bruitParallele?: (io: Io) => Promise<number>;
  /** L1184 : devis, plafond, forfait, banc éclair et instrument avant toute session (borne.ts) ; absente, le banc n'est pas borné (tests). */
  rigueur?: Rigueur };
const DEPS: Deps = { bench, sequence, bruit: bruitDuSamedi, construction: CONSTRUCTION, verifier: chargerSequence, prevol: (p, io) => prevol(p, io),
  empreinte: () => empreinte(REPO), decision: decisionCourt, bruitParallele: (io) => bruitParalleleDuComplet(io),
  rigueur: { externe: () => chargeExterne() ?? chargeMachine()[0], coeurs: nombreCoeurs, forfait: lireForfait } };

/** Les options de parallèle du court et des séquences (L902), vides en série. */
type Parallele = { court: string[]; sequence: string[] };
/** Répétitions d'une séquence au banc complet, jouées ensemble quand le parallèle est admis. */
export const REPETITIONS_COMPLET = 2;

/**
 * L902 : le court (3 bancs à la fois) et les deux répétitions de chaque séquence en même temps, seulement si le banc de bruit l'admet
 * (`decisionParallele`). Si la décision manque de paires parallèles, ou que la dernière a 7 jours, le banc de bruit en parallèle (A contre A, bancs
 * du court, 3 à la fois, 3 répétitions) se joue d'abord, puis la décision se relit. Sinon, tout en série, comme avant. Son code ne compte pas.
 */
async function paralleleDuComplet(io: Io, d: Deps, racine: string): Promise<Parallele> {
  if (!d.decision) return { court: [], sequence: [] };
  let dec = d.decision(racine, io.now());
  if (dec.aRemesurer && d.bruitParallele) {
    io.out(`banc complet : banc de bruit en parallèle d'abord (L902, A contre A, bancs du court ${PARALLELES} à la fois) — ${dec.raison}`);
    await d.bruitParallele(io);
    dec = d.decision(racine, io.now());
  }
  io.out(`banc complet : parallèle ${ligneDecision(dec)}`);
  return dec.admis ? { court: ['--paralleles', String(PARALLELES)], sequence: ['--paralleles', String(REPETITIONS_COMPLET)] } : { court: [], sequence: [] };
}

/**
 * `cadence2 bench complet` : le court et les répétitions des séquences en parallèle quand le banc de bruit l'admet (L902, `paralleleDuComplet`) ; d'abord, s'il y en a, les bancs du court à remesurer (`bench bruit`, A contre A sans juge, sur chaque banc bruité ou dont
 * le bruit expire sous 7 jours, seul passage A contre A compté pour le seuil ; joué avant le court pour que son verdict lise un bruit frais, hors du code
 * de retour), puis le court (1, 3 et 7, avec juges, en série), puis chaque séquence (`--sequences`, défaut : celles de la racine), deux répétitions,
 * cadence-run contre A ; puis `statut`, dont les lignes ⚠ portent une alerte au journal. 0 si tout vert, 2 si le court est refusé (séquences aussi), 1 sinon.
 * Le banc s'arrête dès que son verdict ne peut plus être vert : sinon les séquences tournent des heures après un court rouge.
 * La garde (verdict.ts, gardeEnQuatreRegles) exige le dernier court vert et, pour chaque séquence, toutes les répétitions de son dernier run vertes :
 * un court rouge ou non mesurable, une répétition rouge, une séquence refusée rendent ce banc définitivement rouge. Les répétitions et séquences
 * restantes ne se jouent pas ; une ligne « SAUTÉ — » les nomme avec la cause ; `statut` tourne quand même (alerte au journal).
 * `--jusquau-bout` (L900) force à tout jouer malgré un rouge définitif (chaque répétition, chaque séquence) : le premier rouge est daté quand il tombe.
 * Un v2/dist périmé est construit (`npm run build`), puis le banc se relance sur le dist neuf ; tout refus (code 2) ou toute erreur laisse sa cause
 * dans `complet-refus.txt`, que `bench statut` montre en ⚠ (hook de démarrage, tour du lead) jusqu'au prochain banc complet qui mesure.
 * Seul ce que la garde n'a pas encore vert sur l'empreinte se joue (`resteAJouer` ; `--tout` rejoue tout), ce qui rougit le plus
 * souvent d'abord (`ordreParRouges`), après un pré-vol (`prevol.ts`) dont un rouge systémique refuse le banc (code 2) ; le délai du premier rouge
 * va dans `premier-rouge.jsonl`.
 */
export async function complet(args: string[], io: Io, d: Deps = DEPS): Promise<number> {
  const racine = racineBanc(io.env), erreurs: string[] = [];
  const suivi: Io = { ...io, err: (l) => { erreurs.push(l); io.err(l); } };
  const refuser = (cause: string) => { noterRefus(racine, io.now(), cause); return 2; };
  try {
    const construit = await construireAvant({ sous: 'complet', args, io, suivi, racine, c: horsDevis(args, io, d), refuser: () => refuser(erreurs.join(' ')) });
    if (construit !== null) return construit;
    const code = await mesurer(args, suivi, d, racine);
    return code === 2 ? refuser(erreurs.join(' ') || 'banc refusé (code 2), cause absente du journal') : code;
  } catch (e) {
    noterRefus(racine, io.now(), `erreur : ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
}

/**
 * Un v2/dist périmé est construit, puis `cadence2 bench <sous>` se relance sur le dist neuf ; null quand le dist est à jour (mesurer tout
 * de suite), sinon le code à rendre. `suivi` garde les erreurs pour `refuser`. Partagé par le banc complet et le banc ciblé du minuteur.
 */
export async function construireAvant({ sous, args, io, suivi, racine, c, refuser }: { sous: string; args: string[]; io: Io; suivi: Io; racine: string; c: Construction | undefined; refuser: () => number }): Promise<number | null> {
  const vieux = c?.perime(c.repo);
  if (!c || !vieux) return null;
  const sale = c.nonCommite(c.repo); // avant toute construction : jamais de travail en cours compilé dans le dist lié
  if (sale) { suivi.err(`bench ${sous} refusé, v2 non construit : ${sale}`); return refuser(); }
  if (io.env[ENV_CONSTRUIT]) { // posée par la relance : pas de seconde construction
    suivi.err(`bench ${sous} refusé : ${vieux} (encore après la construction)`); return refuser();
  }
  io.out(`banc ${sous} : ${vieux.replace(/ : lancer .*$/, '')} ; construction de v2 (npm run build) avant de mesurer`);
  const echec = c.construire(c.repo);
  if (echec) { suivi.err(`bench ${sous} refusé : la construction de v2 (npm run build) a échoué : ${echec}`); return refuser(); }
  io.out(`banc ${sous} : v2 construit, relance sur le dist neuf`);
  return c.relancer(c.repo, ['bench', sous, ...args], { ...io.env, [ENV_CONSTRUIT]: '1', [ENV_LANCE]: io.env[ENV_LANCE] ?? io.now().toISOString() }, (cause) => { noterRefus(racine, io.now(), cause); });
}

/** Une séquence que cette machine ne peut pas jouer est refusée avant le court, pas après deux heures de bras ; la cause, sinon null. */
function sequenceInvalide(ids: string[], d: Deps, racine: string): string | null {
  for (const id of ids) {
    try { d.verifier?.(racine, id); } catch (e) { return e instanceof Error ? e.message : String(e); }
  }
  return null;
}

/** Les séquences et les bras du banc, ou le code d'un usage faux ou d'un refus (une séquence que cette machine ne peut pas jouer). */
function optionsComplet(args: string[], io: Io, d: Deps, racine: string): { ids: string[]; bras: string[] } | number {
  const choix = args.indexOf('--sequences') >= 0 ? args[args.indexOf('--sequences') + 1] : undefined;
  const juge = args.indexOf('--juge') >= 0 ? args[args.indexOf('--juge') + 1] : undefined;
  if ((args.includes('--sequences') && !choix) || (args.includes('--juge') && !juge)) { io.err(USAGE_COMPLET); return 2; }
  const ids = choix ? choix.split(',').filter(Boolean) : sequencesDe(racine);
  if (ids.length === 0) { io.err(`bench complet refusé : aucune séquence sous ${join(racine, 'sequences')}`); return 2; }
  const invalide = sequenceInvalide(ids, d, racine);
  if (invalide) { io.err(`bench complet refusé, aucun bras lancé : ${invalide}`); return 2; }
  return { ids, bras: ['--candidat', PUBLIE.candidat, '--reference', PUBLIE.reference, ...(juge ? ['--juge', juge] : [])] };
}

async function mesurer(args: string[], io: Io, d: Deps, racine: string): Promise<number> {
  const o = optionsComplet(args, io, d, racine);
  if (typeof o === 'number') return o;
  const f = join(racine, 'historique.jsonl'), lire = () => (existsSync(f) ? readFileSync(f, 'utf8').split('\n') : []), hist = lire();
  const emp = d.empreinte?.() ?? 'inconnue';
  const q = { ids: o.ids, tout: args.includes('--tout'), emp, racine }, parties = partiesDuDevis(aJouer({ ...q, hist, io }), args, io, d, [COURT, ...o.ids]);
  if (!parties.length) return rienARejouer(io, d);
  const frequences = ordreParRouges(hist, parties), ordre = frequences.map((f) => f.partie);
  io.out(`banc complet : ${ordre.map((p) => (p === COURT ? 'court' : `séquence ${p}`)).join(', ')} (${PUBLIE.candidat} contre ${PUBLIE.reference})`);
  io.out(ligneOrdre(frequences));
  const borne = d.rigueur ? avantLancement({ args, io, racine, hist, ordre, emp, repetitions: REPETITIONS_COMPLET, r: d.rigueur }) : undefined;
  if (borne && 'code' in borne) return refusAvant(borne, () => chrono(racine, io, emp));
  const delai = chrono(racine, io, emp);
  const avorte = d.prevol ? await d.prevol(ordre, io) : null;
  if (avorte) { delai(avorte); return 2; }
  effacerRefus(racine); // le banc mesure : l'ancien refus n'est plus d'actualité
  const par = await paralleleDuComplet(io, d, racine);
  const ctx: Ctx = { bras: o.bras, par, io, d, racine, auBout: args.includes(JUSQU_AU_BOUT), borne };
  const cause = await jouerJusquAuRouge(ordre, ctx, (c) => delai(c === 2 ? 'court refusé' : c)); // un court refusé est aussi le premier rouge de ce banc
  if (cause === null) delai(null);
  direRestes(racine, io);
  if (cause === 2) return 2;
  await d.bench(['statut'], io); // puis L1089 : une partie reprise verte au départ que la garde redemande à la fin rend 1, jamais 0
  return codeFinal(cause, { jouees: parties, court: COURT, ids: o.ids }, () => aJouer({ ...q, hist: lire(), io: { ...io, out: () => {} } }), io.err);
}

/**
 * Les parties du banc complet à jouer (COURT, ids des séquences). Sans `--tout`, celles que la garde n'a pas encore vertes sur l'empreinte
 * du code mesuré (`resteAJouer`) : après un correctif qui ne change pas l'empreinte, seule la partie rouge (et ce que l'arrêt au rouge a sauté) se rejoue.
 */
function aJouer({ hist, ids, tout, emp, racine, io }: { hist: string[]; ids: string[]; tout: boolean; emp: string; racine: string; io: Io }): string[] {
  if (tout || emp === 'inconnue') return [COURT, ...ids];
  let modeles: Record<string, string> = {};
  try { modeles = Object.fromEntries(Object.values(chargerBras(racine)).map((b) => [b.nom, b.modele])); } catch { /* bras.yaml illisible : rien n'est repris */ }
  const r = resteAJouer(hist, emp, modeles, ids, solutionsCourantes(racine, ids, chargerSequence)), parties = [...(r.court ? [COURT] : []), ...r.sequences];
  const repris = [...(r.court ? [] : ['court']), ...ids.filter((id) => !r.sequences.includes(id)).map((id) => `séquence ${id}`)];
  if (!parties.length) io.out(`banc complet : rien à rejouer, le banc complet de l'empreinte ${emp} est déjà vert (--tout pour tout rejouer)`);
  else if (repris.length) io.out(`REPRIS — banc complet de l'empreinte ${emp} : déjà vert pour la garde, non rejoué : ${repris.join(', ')} ; seule la partie rouge ou non jouée se joue (--tout pour tout rejouer)`);
  return parties;
}

/** Rien à rejouer d'après la reprise ; le code est celui de la garde de publication (`verifier-publication`), jamais 0 quand elle
 * refuse (une règle que la reprise ne lit pas, un bras.yaml illisible). */
async function rienARejouer(io: Io, d: Deps): Promise<number> {
  await d.bench(['statut'], io);
  const garde = await d.bench(['verifier-publication'], io);
  if (garde !== 0) io.err('bench complet : rien rejoué d\'après la reprise, mais la garde de publication refuse : relancer avec --tout');
  return garde === 0 ? 0 : 1;
}

/** Le refus d'avant toute session (L1184) : son code ; un instrument invalide est aussi le premier rouge de ce banc, daté. */
function refusAvant(r: { code: 0 | 2; instrument?: string }, delai: () => (cause: string) => void): number {
  if (r.instrument) delai()(r.instrument);
  return r.code;
}

/** Ce que chaque partie du banc complet partage : les bras (et le juge), le parallèle (L902) ; `auBout` : --jusquau-bout (L900). */
type Ctx = { bras: string[]; par: Parallele; io: Io; d: Deps; racine: string; auBout: boolean; borne?: Borne };

/** Une partie du banc complet : la cause de son rouge, null si elle est verte, 2 si le court est refusé. Les bancs du court à remesurer
 * (A contre A) se jouent juste avant le court, où qu'il soit dans l'ordre. */
async function jouerPartie(p: string, { bras, par, io, d, racine, auBout }: Ctx): Promise<string | null | 2> {
  if (p !== COURT) {
    const code = await d.sequence([p, '--repetitions', String(REPETITIONS_COMPLET), ...bras, ...par.sequence, ...(auBout ? [] : ['--arret-au-rouge'])], io);
    return code === 0 ? null : `séquence ${p} ${code === 2 ? 'refusée' : 'rouge'}`;
  }
  const bruit = numerosARemesurer(racine, io.now());
  if (bruit.length) await d.bruit(bruit, io); // seul ce passage compte pour le bruit, pas `bench bruit` à la main
  const court = await d.bench(['court', ...bras, ...par.court, ...(auBout ? [JUSQU_AU_BOUT] : [])], io); // L1184 : sans --jusquau-bout, le court s'arrête quand la relecture aveugle est perdue
  if (court === 2) return 2;
  return court === 0 ? null : `court ${court === 3 ? 'non mesurable' : 'rouge'}`;
}

/** Option de `bench complet` (L900) : jouer toutes les parties et toutes les répétitions même quand le verdict est déjà définitivement rouge. */
export const JUSQU_AU_BOUT = '--jusquau-bout';

/**
 * Chaque partie, tant que le verdict du banc complet peut encore être vert ; au premier rouge définitif, `rouge` le date, les parties restantes ne se jouent
 * pas et une ligne « SAUTÉ — » les nomme avec la cause. Avec `auBout` (--jusquau-bout), tout se joue quand même, sauf après un court refusé (le banc
 * ne mesure rien : code 2). La cause du premier rouge, null si tout est vert, 2 si le court est refusé.
 */
async function jouerJusquAuRouge(ordre: string[], c: Ctx, rouge: (cause: string | 2) => void): Promise<string | null | 2> {
  let premier: string | null = null;
  for (let k = 0; k < ordre.length; k++) {
    const arret = arreter(ordre.slice(k), c, premier, rouge); // L1184 : aucune partie ne part au-delà du plafond, ni sur un forfait épuisé en route
    if (arret) return arret;
    const cause = await jouerPartie(ordre[k], c);
    if (cause === null) continue;
    if (premier === null) rouge(cause);
    if (cause === 2) return 2;
    premier ??= cause;
    const reste = ordre.length - k - 1;
    if (!c.auBout) { sautees(ordre.slice(k + 1), cause, c.io); return cause; }
    if (reste) c.io.out(`ROUGE — banc complet définitivement rouge (${cause}), joué jusqu'au bout (${JUSQU_AU_BOUT}) : ${reste} partie(s) restante(s)`);
  }
  return premier;
}

/** L1184 : l'arrêt du banc borné avant `reste[0]` (plafond, forfait épuisé en route), ARRÊT et SAUTÉ dits, le premier rouge daté ; null s'il continue. */
function arreter(reste: string[], c: Ctx, premier: string | null, rouge: (cause: string) => void): string | null {
  const arret = c.borne?.avant(reste[0]);
  if (!arret) return null;
  const cause = `banc arrêté, ${arret}`;
  if (premier === null) rouge(cause);
  c.io.err(`ARRÊT — banc complet arrêté avant ${reste[0] === COURT ? 'le court' : `la séquence ${reste[0]}`} : ${arret}`);
  sautees(reste, arret, c.io, 'banc complet borné');
  return premier ?? cause;
}

/** La ligne « SAUTÉ — » des parties non jouées après un rouge définitif, ou rien. */
function sautees(reste: string[], cause: string, io: Io, pourquoi = 'verdict définitivement rouge'): void {
  if (!reste.length) return;
  const s = reste.length > 1 ? 's' : '';
  const quoi = reste.includes(COURT) ? `partie${s} non jouée${s} : ${reste.map((p) => (p === COURT ? 'court' : p)).join(', ')}` : `séquence${s} non jouée${s} : ${reste.join(', ')}`;
  io.out(`SAUTÉ — banc complet arrêté, ${pourquoi} (${cause}) : ${quoi}`);
}

/**
 * Le délai entre le lancement du banc complet (ENV_LANCE si posée par la relance après construction, sinon maintenant) et son premier
 * rouge connu, c'est-à-dire écrit dans sa sortie (ligne « ROUGE — » ou « SAUTÉ — », que `banc-mini-blue.sh attendre` remonte au lead en moins
 * de 2 min). Rendu par une ligne « PREMIER ROUGE — » et une ligne de FICHIER_DELAIS ; un banc vert y note sa durée, sans rouge.
 */
function chrono(racine: string, io: Io, emp: string): (cause: string | null) => void {
  const lance = new Date(io.env[ENV_LANCE] ?? io.now().toISOString()), t0 = Number.isNaN(lance.getTime()) ? io.now() : lance;
  return (cause) => {
    const fin = io.now(), minutes = Math.round((fin.getTime() - t0.getTime()) / 60_000);
    if (cause) io.out(`PREMIER ROUGE — ${minutes} min après le lancement du banc complet (${parisJour(t0).hhmm.replace(/(\d\d)$/, ' h $1')}) : ${cause}`);
    appendFileSync(join(racine, FICHIER_DELAIS), `${JSON.stringify({ lancement: t0.toISOString(), [cause ? 'premier_rouge' : 'fin_verte']: fin.toISOString(), minutes, cause, empreinte: emp })}\n`);
  };
}
