import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Io } from '../io.js';
import { ajouterBanc } from './ajouter.js';
import { classerAuPassage, commandeBilan, lignesClassement } from './bilan.js';
import { chargerBanc, listerBancs, piecesBanc, racineBanc, sequencesDe, type Banc } from './banc.js';
import { bootId, fichierPassage, tenantVivant } from '../../../scripts/verrou-banc.mjs'; // même lecture du verrou que cadence suivant
import { lignesCharge, nombreCoeurs, seuilCharge } from './charge.js';
import { relectureDuPassage } from './borne.js';
import { avantLeBanc, suivreCharge, type Machine, type ReglagesCharge } from './charge-banc.js';
import { chargerBras, executeurClaude, fichiersBras, lancerBras, modelesDesBras, type Mesure } from './bras.js';
import { libererReglages, type DefBras, type Executeur } from '../session/claude.js';
import { enteteEnvironnement, environnement, ligneComparaison, modelesExacts, passagePrecedent, versionClaude, type Environnement } from './environnement.js';
import { fuitesDuBras, trierFuitesReference } from './fuites.js';
import { refusVersion } from '../../../scripts/environnement-banc.mjs';
import { bancsDeLigne, solutionsCourantes } from '../../../scripts/temoins-calibrage.mjs';
import { chargerSequence } from '../sequence/sequence.js';
import { echecDuJuge, etatGit, juger, travailNonLivre, type Jugement } from './juges.js';
import { preparer } from './preparer.js';
import { distPerime, ligneRefus, nonCommite } from './refus-complet.js';
import { signalerHooksNotification } from './notifications.js';
import { lignesUnites } from './unites.js';
import { avecPorts } from './ports.js';
import { SUFFIXE_BRUIT_PARALLELE, SUFFIXE_BRUIT_PARALLELE_MAIN, type DecisionParallele } from './parallele.js';
import { commandeBruit, decisionCourt } from './bruit.js';
import { mesurerSansJuge, sansLivrable } from './sans-juge.js';
import { refusSoir } from './semaine.js';
import { BANCS_COURT, BARRE_SPEC, banBase, LIBELLE_COURT, bruitParBanc, ecartPaire, SUFFIXE_BRUIT_COMPTE, SUFFIXE_BRUIT_MAIN, ligneHistorique, titreVerdict, parisJour, PUBLIE, rapport, statut, verdict, verdictSansJuge, type MesureSansJuge, type PassageLu, type ResultatBanc, type Verdict } from './verdict.js';

export const REPO = join(import.meta.dirname, '..', '..', '..'), RECETTE_GIT = 'v2/scripts/ecran.mjs', PERIMETRE_GIT = 'v2/scripts/perimetre.mjs'; // RECETTE_GIT : la recette d'écran que lisent bras et juges, dans l'empreinte (L1086) ; PERIMETRE_GIT : consigne de périmètre et taille du diff, après elle (L1090)
/** Les agents de lecture forcés d'un bras (L1125). */
const AGENTS_GIT = 'v2/scripts/agents-lecture.mjs';
export const TEMOINS_GIT = 'scripts/temoins-calibrage.mjs', SUIVIS = ['v2/hooks', RECETTE_GIT, PERIMETRE_GIT, TEMOINS_GIT, AGENTS_GIT]; // TEMOINS_GIT : le script qui décide quelles sorties sont mesurables (L1089)

export function empreinte(repo: string): string {
  try {
    const arbres = ['v2/src', 'v2/briefs'].map((p) => execFileSync('git', ['rev-parse', `HEAD:${p}`], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
    const l = execFileSync('git', ['ls-tree', 'HEAD', ...SUIVIS], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n'); // hooks d'un bras : absents sans eux
    return empreinteArbres(arbres, ...SUIVIS.map((p) => l.find((x) => x.endsWith(`\t${p}`))));
  } catch { return 'inconnue'; }
}

/** L'empreinte à partir des arbres de v2/src et v2/briefs et des lignes `ls-tree` de v2/hooks, de la recette, de perimetre.mjs, du script des témoins puis d'agents-lecture.mjs (sans elles : les calculs d'avant L1086, L1090, L1089 et L1125 ; chaque ligne porte son chemin) ; `bench bilan` la recalcule pour chaque commit. */
export const empreinteArbres = (arbres: string[], ...lignes: (string | undefined)[]) => createHash('sha1').update([...arbres, ...lignes].filter(Boolean).join('\n')).digest('hex').slice(0, 12);

/** Premier sujet de commit « Taille … » de base..HEAD (le bras classe sa demande). */
const tailleDeclaree = (c: string, base: string): string | undefined => { try { return execFileSync('git', ['log', '--reverse', '--format=%s', `${base}..HEAD`], { cwd: c, encoding: 'utf8' }).split('\n').find((l) => l.startsWith('Taille')); } catch { return undefined; } };

/** Le dépôt dont le banc lance le code, branche et commit (le `cadence2` du PATH peut être un clone arrêté sur une autre branche). */
export const depotMesure = (repo: string): string => {
  const g = (...a: string[]) => { try { return execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return '?'; } };
  return `${repo} (${g('symbolic-ref', 'HEAD').replace('refs/heads/', 'branche ')}, ${g('rev-parse', 'HEAD').slice(0, 8)})`;
};

/** Le passage ne mesure que ce que l'empreinte décrit : null = prêt, sinon la raison du refus. */
export function pretAPasser(repo: string, bras: Record<string, DefBras>, racine = '', version = versionClaude): string | null { // version : injectée par les tests
  const sale = nonCommite(repo) ?? distPerime(repo);
  if (sale) return sale;
  const briefs = join(repo, 'v2', 'briefs') + '/';
  for (const d of Object.values(bras)) for (const f of fichiersBras(d))
    if (!resolve(racine, f).startsWith(briefs)) return `brief ou réglages du bras ${d.nom} hors de ${briefs} : ${f}`;
  return refusVersion(version()); // L1087 : Claude Code ≥ VERSION_MIN_BANC, relu à chaque contrôle, avant toute session
}


/** Un seul passage à la fois par racine : verrou à création exclusive, repris si son pid est mort. */
export function verrouiller(racine: string): () => void {
  const f = fichierPassage(racine);
  mkdirSync(racine, { recursive: true });
  for (let essai = 0; ; essai++) {
    try {
      const fd = openSync(f, 'wx'); writeFileSync(fd, `${process.pid} ${new Date().toISOString()} ${bootId()}`.trim()); closeSync(fd);
      return () => rmSync(f, { force: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || essai > 0) throw e;
      const contenu = readFileSync(f, 'utf8');
      if (tenantVivant(contenu)) throw new Error(`un passage est déjà en cours (${contenu}) : ${f}`);
      rmSync(f, { force: true });
    }
  }
}

/** Garde le patch et les commits du bras à côté du clone, puis efface le clone (≈ 1 Go) ; captures et journaux restent. */
export function archiver(c: string, base: string | undefined): void {
  libererReglages(c);
  if (base) for (const [ext, a] of [['patch', ['diff', '--binary', `${base}..HEAD`]], ['commits.txt', ['log', '--oneline', `${base}..HEAD`]]] as const)
    try { writeFileSync(`${c}.${ext}`, execFileSync('git', a, { cwd: c, encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'ignore'] })); } catch { /* clone illisible */ }
  rmSync(c, { recursive: true, force: true });
}

/** `micro` (banc 1) et `mecanique` (1, 3 et 7) : sans juge IA, jamais pour publier. `Enfants` : un processus cadence2 par banc, `paralleles` à la fois.
 * `bruit`, A contre A sans juge, remesure le bruit de temps des bancs ; ni vert ni rouge, il n'écrit pas dans l'historique que lit la garde. */
export type Niveau = 'micro' | 'mecanique' | 'bruit';

/** Le second bras d'un passage A contre A, même définition que A sous un autre nom (les mesures d'un banc sont rangées par nom de bras). */
export const jumeau = (b: string) => `${b}-bis`;
/** Les bras de bras.yaml, plus le jumeau de la référence quand le candidat l'est. */
export function brasDuPassage(racine: string, ref: string, cand: string): Record<string, DefBras> {
  const bras = chargerBras(racine);
  return cand === jumeau(ref) && bras[ref] && !bras[cand] ? { ...bras, [cand]: { ...bras[ref], nom: cand } } : bras;
}
/** `pas_horloge_ms` (tests) : horloge des bras joués dans les enfants, avancée de ce pas à chaque lecture depuis `maintenant` ; sinon l'horloge réelle. */
export type Enfants = { lanceur: string[]; paralleles: number; env?: NodeJS.ProcessEnv; pas_horloge_ms?: number };
/** Horloge qui avance de `pas_ms` à chaque lecture : chaque bras lit début puis fin et dure `pas_ms`, quelle que soit la charge machine. */
export function horlogeAPas(depart: string | Date, pas_ms: number): () => Date {
  let t = new Date(depart).getTime();
  return () => new Date((t += pas_ms));
}

type OptPassage = { racine: string; numeros?: string[]; ref: string; cand: string; hebdo: boolean; juge: string; repetitions?: number; garderClones?: boolean;
  exec: Executeur; prep: typeof preparer; maintenant: Date; empreinte: string; home: string; out: (l: string) => void; eclair?: boolean;
  niveau?: Niveau; enfants?: Enfants; depot?: string; bruitCompte?: boolean; version?: () => string; horloge?: () => Date;
  charge?: () => number[]; malgreCharge?: string[]; reglagesCharge?: ReglagesCharge;
  /** Passage du pré-vol du banc complet (`prevol.ts`) : nommé `<run>-prevol`, sans ligne d'historique ; il rend ses résultats. */ prevol?: boolean;
  /** --jusquau-bout (L1184) : tous les bancs se jouent même quand la relecture aveugle ne peut plus être tenue. */ auBout?: boolean }; // reglagesCharge : cœurs, seuil et relevé, remplacés par les tests ; charge : load average, remplacé par les tests ; malgreCharge : occupants nommés quand --malgre-charge a forcé le banc ; version : claude --version ; horloge : début et fin des bras joués en ligne (duree_s, « temps total ») ; les deux remplacées par les tests

/** Un banc (une répétition) à jouer, sérialisable pour un processus enfant. `joues` : passages antérieurs de ce banc, pour alterner l'ordre des bras. */
export type Tache = { racine: string; dirRun: string; run: string; ref: string; cand: string; N: number; juge: string; garderClones: boolean; i: number;
  maintenant: string; home: string; sansJuge: boolean; bid: string; k: number; joues?: number; pas_horloge_ms?: number; bras: Record<string, DefBras> }; // bras : lus une fois au départ du passage (L1090)
/** `rejeu` : clones gardés dont la suite est rouge, à rejouer seuls après les autres bancs du passage. */
type Joue = { r: ResultatBanc; clones: Record<string, string>; rejeu?: { bid: string; dossier: string; bras: Record<string, { clone: string; base: string }> } };

const idTache = (t: Tache) => (t.N > 1 ? `${t.bid}#${t.k}` : t.bid);

const enEchec = (bras: string, banc: string, quand: string, echec: string): Mesure => ({ bras, banc, debut: quand, fin: quand, duree_s: 0, tokens: 0, cout_usd: 0, questions: 0, questions_texte: [], sessions: [], echec });

export async function passage(o: OptPassage): Promise<Verdict & { eclair_ok?: boolean; resultats?: ResultatBanc[] }> {
  const liberer = verrouiller(o.racine);
  try { return await passageVerrouille(o); } finally { try { rmSync(join(o.racine, 'en-cours.json'), { force: true }); } finally { liberer(); } }
}

/** Un banc : préparation, bras l'un après l'autre (ordre alterné), fuites, puis les juges, ou la mesure sans juge ; écrit resultat.json. */
export function jouerBanc(t: Tache, exec: Executeur, prep: typeof preparer, out: (l: string) => void, signaler: (phase: string) => void, horloge?: () => Date): Joue {
  // L'ordre alterne d'un banc, d'une répétition et d'un passage du même banc à l'autre : sinon un même bras joue toujours premier à un banc.
  const ordre = (t.i + t.k - 1 + (t.joues ?? 0)) % 2 === 0 ? [t.ref, t.cand] : [t.cand, t.ref];
  const idBanc = idTache(t); const sous = t.N > 1 ? join(t.bid, `r${t.k}`) : t.bid;
  const mesures: Record<string, Mesure> = {}; const clones: Record<string, string> = {}; const fuites: Record<string, string[]> = {}; const aVerifier: Record<string, string[]> = {}; const suiteBase: Record<string, number> = {}; const bases: Record<string, string> = {};
  const fuitesSignalees: Record<string, string[]> = {};
  const mapping: Record<string, string> = {}; // c1/c2 -> bras : écrit seulement après les juges (aveugle)
  let jugement: Jugement | null = null; let sansJuge: Record<string, MesureSansJuge> | undefined; let nonLivre: Record<string, string> | undefined; let phase = 'banc invalide'; let b: Banc | undefined;
  let exceptionJuges: string | undefined; // L1098 : juger() a levé, il n'a écrit aucune raison
  const aller = (p: string) => { phase = p; signaler(p); };
  try {
    const bc = chargerBanc(t.racine, t.bid); b = bc;
    ordre.forEach((n, j) => {
      const c = join(t.dirRun, sous, `c${j + 1}`);
      mapping[`c${j + 1}`] = n; clones[n] = c;
      aller('préparation'); suiteBase[n] = prep(bc, c).testsBase;
      out(`${idBanc} : bras ${n}…`);
      const avant = etatGit(c); bases[n] = avant.head;
      aller(`bras ${n}`); const m = lancerBras(bc, t.bras[n], c, exec, horloge, { pieces: piecesBanc(bc), racine: t.racine });
      mesures[n] = { ...m, banc: idBanc, echec: m.echec ?? travailNonLivre(avant, etatGit(c)), taille_declaree: tailleDeclaree(c, avant.head) };
      aller('fuites'); const fu = fuitesDuBras(t.home, t.racine, t.bid, c); fuites[n] = fu.certaines; aVerifier[n] = fu.a_verifier;
    });
    if (clones[t.ref] && clones[t.cand]) { // une fuite de la référence sans effet possible sur le candidat (jouée après lui) est signalée, pas bloquante
      const tri = trierFuitesReference(fuites[t.ref], join(t.dirRun, sous), clones[t.cand], ordre.indexOf(t.ref) > ordre.indexOf(t.cand));
      fuites[t.ref] = tri.bloquantes; if (tri.signalees.length) fuitesSignalees[t.ref] = tri.signalees;
    }
    if (ordre.some((n) => mesures[n].echec !== null)) out(`${idBanc} : un bras en échec, ${t.sansJuge ? 'mesure sautée' : 'juges sautés'}`);
    else if (t.sansJuge) {
      // Sans juge, rien d'autre ne verrait qu'un bras n'a écrit que du plan ou de la doc ; son temps ne compte pas, le banc est à rejouer
      const nl = Object.fromEntries(ordre.flatMap((n) => { const x = sansLivrable(clones[n], bases[n]); return x ? [[n, x]] : []; }));
      if (Object.keys(nl).length) { nonLivre = nl; out(`${idBanc} : banc non mesurable, à rejouer (${Object.entries(nl).map(([n, x]) => `${n} : ${x}`).join(' ; ')})`); }
      else {
        aller('mesure sans juge');
        sansJuge = Object.fromEntries(ordre.map((n) => [n, mesurerSansJuge(bc, clones[n])]));
      }
    } else {
      out(`${idBanc} : juges…`);
      aller('juges');
      jugement = juger(bc, clones, join(t.racine, 'eval', t.run, sous), t.juge, exec);
    }
  } catch (e) {
    const texte = e instanceof Error ? e.message : String(e), msg = `${phase} : ${texte}`;
    if (phase === 'juges') exceptionJuges = `exception pendant les juges : ${texte}`;
    for (const n of ordre) if (!mesures[n]) {
      mesures[n] = enEchec(n, idBanc, t.maintenant, msg);
      fuites[n] = []; aVerifier[n] = [];
    }
    out(`${idBanc} : ${msg}`);
  }
  const r: ResultatBanc = { banc: idBanc, taille: b?.taille ?? 'fonction', visible: b?.visible ?? false, reponses: b?.reponses ?? false, frais: b?.frais ?? false,
    mesures, jugement, fuites, fuites_a_verifier: aVerifier, ...(Object.keys(fuitesSignalees).length && { fuites_signalees: fuitesSignalees }), ...(sansJuge && { sans_juge: sansJuge }), ...(nonLivre && { non_livre: nonLivre }) };
  Object.assign(r, echecDuJuge(join(t.racine, 'eval', t.run, sous))); // L1098 : un banc non jugé dit pourquoi
  if (exceptionJuges && !r.jugement_echec) r.jugement_echec = exceptionJuges;
  mkdirSync(join(t.dirRun, sous), { recursive: true });
  writeFileSync(join(t.dirRun, sous, 'resultat.json'), JSON.stringify({ ...r, clones: mapping, suite_base: suiteBase }, null, 2));
  const aRejouer = ordre.filter((n) => sansJuge && (!sansJuge[n].suite_ok || sansJuge[n].caches_ok === false)); // rouge peut-être de charge, clone gardé
  if (!t.garderClones) for (const n of ordre) if (clones[n] && !aRejouer.includes(n)) archiver(clones[n], bases[n]);
  return { r, clones: mapping, ...(aRejouer.length && { rejeu: { bid: t.bid, dossier: join(t.dirRun, sous), bras: Object.fromEntries(aRejouer.map((n) => [n, { clone: clones[n], base: bases[n] }])) } }) };
}

const PHASE = '@phase ';

/** Processus enfant (`cadence2 bench _banc <tache.json>`) : joue le banc avec claude, écrit `<tache.json>.joue.json`, ses phases sur la sortie. */
export function bancEnfant(f: string, out: (l: string) => void): number {
  const t = JSON.parse(readFileSync(f, 'utf8')) as Tache;
  const horloge = t.pas_horloge_ms ? horlogeAPas(t.maintenant, t.pas_horloge_ms) : undefined; // posée par les tests (Enfants.pas_horloge_ms)
  writeFileSync(`${f}.joue.json`, JSON.stringify(jouerBanc(t, executeurClaude, preparer, out, (p) => out(PHASE + p), horloge)));
  return 0;
}

/** Un banc dans un processus enfant, sur les ports de sa voie (`e.voie`, L902). Un enfant qui ne démarre pas, meurt sans résultat ou en laisse un illisible
 * met les deux bras en échec ; le passage continue. */
function bancDansEnfant(t: Tache, e: Enfants & { voie: number }, dir: string, out: (l: string) => void, signaler: (phase: string) => void): Promise<Joue> {
  return new Promise((fin) => {
    const id = idTache(t); const f = join(dir, `${id.replace('#', '-r')}.tache.json`);
    writeFileSync(f, JSON.stringify(e.pas_horloge_ms ? { ...t, pas_horloge_ms: e.pas_horloge_ms } : t));
    let termine = false; let erreur: string | undefined;
    const finir = (cause?: string) => {
      if (termine) return;
      termine = true;
      if (!cause) {
        try { return fin(JSON.parse(readFileSync(`${f}.joue.json`, 'utf8')) as Joue); } catch (x) { cause = `résultat du banc illisible (${x instanceof Error ? x.message : String(x)})`; }
      }
      out(`${id} : ${cause}`);
      const mesures = { [t.ref]: enEchec(t.ref, id, t.maintenant, cause), [t.cand]: enEchec(t.cand, id, t.maintenant, cause) };
      fin({ r: { banc: id, taille: 'fonction', visible: false, reponses: false, frais: false, mesures, jugement: null, fuites: { [t.ref]: [], [t.cand]: [] } }, clones: {} });
    };
    const p = spawn(e.lanceur[0], [...e.lanceur.slice(1), 'bench', '_banc', f], { env: avecPorts(e.env ?? process.env, e.voie), stdio: ['ignore', 'pipe', 'pipe'] });
    for (const flux of [p.stdout, p.stderr]) createInterface({ input: flux }).on('line', (l) => (l.startsWith(PHASE) ? signaler(l.slice(PHASE.length)) : out(l)));
    p.on('error', (x) => { erreur = x.message; if (p.pid === undefined) finir(`processus du banc non démarré (${erreur})`); }); // sans écouteur, l'erreur ferait tomber le passage entier
    p.on('close', (code, signal) => {
      if (existsSync(`${f}.joue.json`)) return finir();
      finir(`processus du banc arrêté sans résultat (${erreur ?? signal ?? `code ${code}`})`);
    });
  });
}

/** Au plus `n` tâches à la fois ; les résultats gardent l'ordre des tâches. `voie` (0 à n-1) : la file qui joue la tâche, pour ses ports (L902). */
export async function enParallele<T, R>(taches: T[], n: number, jouer: (t: T, voie: number) => Promise<R>): Promise<R[]> {
  const res: R[] = []; let suivant = 0;
  const file = async (voie: number) => { for (let i = suivant++; i < taches.length; i = suivant++) res[i] = await jouer(taches[i], voie); };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, taches.length)) }, (_, v) => file(v)));
  return res;
}

/**
 * Une suite rouge d'un bras est rejouée seule, après la fin de tous les bancs du passage, comme porte.testReplay : sous la charge de bancs parallèles,
 * des findBy expirent alors qu'ils passent au calme. Le rejeu compte, la mesure sous charge reste dans `rejoue`. Le clone est archivé ensuite.
 */
export function rejouerSuites(joues: Joue[], racine: string, garderClones: boolean, out: (l: string) => void): void {
  for (const { r, rejeu } of joues) for (const [n, { clone, base }] of Object.entries(rejeu?.bras ?? {})) {
    const avant = r.sans_juge![n];
    out(`${r.banc} : suite de ${n} rouge pendant les autres bancs, rejouée seule…`);
    try {
      r.sans_juge![n] = { ...mesurerSansJuge(chargerBanc(racine, rejeu!.bid), clone, undefined, true), rejoue: { suite_ok: avant.suite_ok, caches_ok: avant.caches_ok } };
      const f = join(rejeu!.dossier, 'resultat.json');
      writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), sans_juge: r.sans_juge }, null, 2));
    } catch (e) { out(`${r.banc} : rejeu de ${n} impossible, la suite reste rouge (${e instanceof Error ? e.message : String(e)})`); }
    finally { if (!garderClones) archiver(clone, base); }
  }
}

/** Les passages déjà rapportés (`rapports/<run>.json` d'un banc court, micro ou mécanique ; les séquences n'ont pas de `resultats`), dans l'ordre des noms. */
export function lirePassages(racine: string): PassageLu[] {
  const d = join(racine, 'rapports');
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => f.endsWith('.json')).sort().flatMap((f) => {
    try { const x = JSON.parse(readFileSync(join(d, f), 'utf8')) as { resultats?: unknown }; return Array.isArray(x.resultats) ? [{ run: f.slice(0, -5), resultats: x.resultats as ResultatBanc[] }] : []; }
    catch { return []; }
  });
}

/** Le suffixe du nom d'un passage : `-bruit` (compté, banc complet) ou `-bruit-main` pour A contre A, `-bruit-parallele` ou `-bruit-parallele-main`
 * quand ses bancs tournent en même temps (L902) ; `-prevol` pour le pré-vol. */
const suffixePassage = (o: OptPassage): string => {
  if (o.niveau === 'bruit' && o.enfants) return o.bruitCompte ? SUFFIXE_BRUIT_PARALLELE : SUFFIXE_BRUIT_PARALLELE_MAIN;
  if (o.niveau === 'bruit') return o.bruitCompte ? SUFFIXE_BRUIT_COMPTE : SUFFIXE_BRUIT_MAIN;
  return o.prevol ? '-prevol' : '';
};

async function passageVerrouille(o: OptPassage): Promise<Verdict & { eclair_ok?: boolean; resultats?: ResultatBanc[] }> {
  const { jour: date, hhmm } = parisJour(o.maintenant); // nom du passage à l'heure de Paris, comme statut
  const id = `${date}-${hhmm}-${o.empreinte}${suffixePassage(o)}`;
  const dirRun = join(o.racine, 'runs', id);
  const bras = brasDuPassage(o.racine, o.ref, o.cand);
  for (const n of [o.ref, o.cand]) if (!bras[n]) throw new Error(`bras « ${n} » absent de ${o.racine}/bras.yaml`);
  const N = o.repetitions ?? 1;
  const ids = listerBancs(o.racine, o.numeros);
  const passes = lirePassages(o.racine);
  const dejaJoues = (bid: string) => passes.filter((p) => p.resultats.some((r) => banBase(r.banc) === bid)).length;
  const version = (o.version ?? versionClaude)(); // au lancement, avant toute session
  const charge = suivreCharge(o.charge, o.enfants !== undefined, o.reglagesCharge); // charge au départ, avant la première session, puis pic pendant
  const debut = new Date(); const phases: Record<string, string> = {}; let termines = 0;
  const taches: Tache[] = ids.flatMap((bid, i) => Array.from({ length: N }, (_, k) => ({
    racine: o.racine, dirRun, run: id, ref: o.ref, cand: o.cand, N, juge: o.juge, garderClones: o.garderClones ?? false,
    maintenant: o.maintenant.toISOString(), home: o.home, sansJuge: o.niveau !== undefined, bid, i, k: k + 1, joues: dejaJoues(bid), bras,
  })));
  /** `en-cours.json` : ce que le HUD montre pendant le passage (écrit par renommage, jamais à moitié) ; `en_parallele` : la phase de chaque banc en cours. */
  const signaler = (t: Tache) => (phase: string) => {
    const f = join(o.racine, 'en-cours.json');
    phases[idTache(t)] = phase;
    writeFileSync(`${f}.tmp`, JSON.stringify({ run: id, debut: debut.toISOString(), candidat: o.cand, reference: o.ref, bancs_total: ids.length * N, banc: t.bid, repetition: t.k,
      phase, phase_debut: new Date().toISOString(), termines, en_parallele: phases }));
    renameSync(`${f}.tmp`, f);
  };
  const fini = (t: Tache, j: Joue) => { termines++; delete phases[idTache(t)]; return j; };
  const dirTaches = join(dirRun, 'taches');
  if (o.enfants) mkdirSync(dirTaches, { recursive: true });
  if (o.depot) { o.out(`banc ${o.niveau ?? 'avec juges'} : dépôt mesuré ${o.depot}, empreinte ${o.empreinte}, ${o.enfants ? Math.min(o.enfants.paralleles, taches.length) : 1} banc(s) à la fois`);
    signalerHooksNotification({ ...process.env, HOME: o.home }, o.out); } // L1074 : un hook de notification qui ne se tait pas sous CADENCE_BANC
  const enfants = o.enfants;
  const rl = relectureDuPassage(o, taches, idTache); // L1184 : arrêt dès que la relecture aveugle ne peut plus être tenue
  const joues = rl.joues(await charge.pendant(() => (enfants
    ? enParallele(taches, enfants.paralleles, rl.attendre(async (t, voie: number) =>
      fini(t, await bancDansEnfant(t, { ...enfants, voie }, dirTaches, o.out, signaler(t)))))
    : taches.map(rl.garde((t) => fini(t, jouerBanc(t, o.exec, o.prep, o.out, signaler(t), o.horloge)))))));
  const { ch, marque } = charge.finir(o.malgreCharge, o.out); // fin des bancs mesurés, avant les rejeux seuls, qui ne sont pas des temps
  rejouerSuites(joues, o.racine, o.garderClones ?? false, o.out);
  const res = joues.map((j) => j.r);
  const v = (o.niveau ? verdictSansJuge : verdict)(res, o.ref, o.cand, { ...BARRE_SPEC, bruit: bruitParBanc(passes, o.maintenant), ...marque }); // temps non mesurables sous la charge ; bruit tiré des passages d'avant celui-ci, sur les 14 derniers jours
  const e = o.eclair ? controlesEclair(res, o.ref, o.cand) : undefined;
  e?.lignes.forEach((l) => o.out(l));
  const duree_s = Math.round((Date.now() - debut.getTime()) / 1000);
  mkdirSync(join(o.racine, 'rapports'), { recursive: true });
  const base = join(o.racine, 'rapports', id);
  const env = environnement(version, Object.fromEntries([o.ref, o.cand].map((n) => [n, bras[n].modele])), res.flatMap((r) => Object.values(r.mesures)), { alias: o.juge, jugements: res.map((r) => r.jugement) });
  const entete = enteteEnvironnement(env, passagePrecedent(o.racine, id));
  const classement = classerAuPassage(v, res); // charge et réseau tout de suite, le reste par bench bilan
  writeFileSync(`${base}.md`, rapport(res, o.ref, o.cand, v, { date, empreinte: o.empreinte, repetitions: N, eclair: e?.lignes, niveau: o.niveau, depot: o.depot, duree_s, environnement: entete, charge: lignesCharge(ch), classement: lignesClassement(classement) }));
  writeFileSync(`${base}.json`, JSON.stringify({ verdict: v, classement, environnement: env, charge: ch, resultats: res.map((r, i) => ({ ...r, clones: joues[i].clones })) }, null, 2));
  if (entete[0].startsWith('⚠')) o.out(entete[0]);
  if (o.niveau === 'bruit') { // seul l'écart compte, lu au prochain passage dans rapports/<run>.json ; la garde ne voit pas ce passage
    const ecarts = res.map((r) => ecartPaire(r)); // toujours montré, compté pour le seuil seulement quand le banc complet l'a joué
    o.out(`bruit remesuré, ${o.ref} contre ${o.cand} : ${res.map((r, i) => `${r.banc} ${ecarts[i]?.toFixed(2) ?? 'non mesuré'}`).join(' ; ')} — ${duree_s} s — rapport : ${base}.md`);
    if (!o.bruitCompte) o.out('bruit lancé à la main : mesure montrée, non comptée pour le seuil de temps (seules comptent les paires du banc complet)');
    return { ...v, vert: ecarts.every((x) => x !== null) };
  }
  if (o.prevol) return { ...v, resultats: res }; // le pré-vol ne juge que les rouges systémiques, la garde ne le voit pas
  appendFileSync(join(o.racine, 'historique.jsonl'), `${ligneHistorique(v, { date: o.maintenant.toISOString(), empreinte: o.empreinte,
    candidat: o.cand, reference: o.ref, modele_candidat: bras[o.cand].modele, ...bancsDeLigne(ids, res), hebdo: o.hebdo, frais: new Set(res.filter((r) => r.frais).map((r) => banBase(r.banc))).size,
    ...(e && { eclair_ok: e.ok }), ...(o.niveau && { niveau: o.niveau }), ...(o.malgreCharge && { malgre_charge: true }), ...marque, duree_s, modeles_exacts: modelesExacts(env) })}\n`);
  o.out(`${titreVerdict(v)} — ${duree_s} s — rapport : ${base}.md`);
  return { ...v, eclair_ok: e?.ok };
}

/** Banc éclair : deux contrôles rapides sur le banc 1 (temps ≤ 1,2 × A, aucune question du candidat). */
export function controlesEclair(res: ResultatBanc[], ref: string, cand: string): { lignes: string[]; ok: boolean } {
  const rouge = (cause: string) => ({ ok: false, lignes: [`temps candidat ≤ ${BARRE_SPEC.temps_max_retouche.toString().replace('.', ',')} × A : ROUGE (${cause})`, `questions du candidat : 0 / ? ROUGE (${cause})`] });
  if (res.length === 0) return rouge('aucun banc joué');
  for (const r of res) for (const b of [ref, cand]) {
    const x = r.mesures[b];
    if (!x) return rouge(`mesure absente : bras ${b}, banc ${r.banc}`);
    if (x.echec !== null) return rouge(`bras en échec : ${b}, ${x.echec}`);
  }
  const m = (b: string) => res.reduce((a, r) => ({ t: a.t + r.mesures[b].duree_s, q: a.q + r.mesures[b].questions }), { t: 0, q: 0 });
  const a = m(ref), c = m(cand), tempsOk = c.t <= BARRE_SPEC.temps_max_retouche * a.t, questionsOk = c.q === 0;
  return { ok: tempsOk && questionsOk, lignes: [
    `temps candidat ≤ ${BARRE_SPEC.temps_max_retouche.toString().replace('.', ',')} × A : ${tempsOk ? 'ok' : 'ROUGE'} (${c.t} s contre ${a.t} s)`,
    `questions du candidat : 0 / ${c.q} ${questionsOk ? 'ok' : 'ROUGE'}`] };
}

const option = (args: string[], nom: string): string | undefined => { const i = args.indexOf(`--${nom}`); return i >= 0 ? args[i + 1] : undefined; };

const entierOption = (args: string[], nom: string, defaut: number): number | null => { const v = option(args, nom); if (v === undefined) return defaut; return /^[1-9]\d*$/.test(v) ? Number(v) : null; };

/** Trois bancs à la fois par défaut pour micro et mécanique. */
export const PARALLELES = 3;

/** Bancs joués en même temps : micro et mécanique en parallèle ; les passages avec juges, que la garde compte, en série, sauf le court quand le banc
 * de bruit admet le parallèle (L902, `decisionParallele` : deux bras identiques joués en parallèle restent dans le seuil de temps de chaque banc).
 * `decision` : lue pour le seul passage `court` (`choix.court`). Le nombre, ou la raison du refus. */
export function bancsALaFois(choix: { niveau?: Niveau; court?: boolean }, demande: number | undefined, decision?: () => DecisionParallele): number | string {
  if (choix.niveau) return demande ?? PARALLELES;
  if (demande === undefined || demande <= 1) return 1;
  const d = choix.court && decision?.();
  if (!d) return '--paralleles N > 1 avec juges seulement pour le court (L902) ; hebdo, éclair et lancer tournent en série';
  return d.admis ? demande : `--paralleles N > 1 refusé pour le court, en série (L902) : ${d.raison}`;
}

/** La commande qui lance le banc de CE dépôt, celui dont la garde de publication lit l'empreinte. */
export const commandeBanc = (repo: string, sous: string) => `node ${join(repo, 'v2', 'bin', 'cadence2.js')} bench ${sous}`;

/** Les bras qu'exige la garde, écrits dans la commande : `bench sequence` a ses propres défauts (candidat sequence-v2). */
const BRAS_PUBLIES = `--candidat ${PUBLIE.candidat} --reference ${PUBLIE.reference}`;

/** Ce qu'il faut lancer, depuis la version à publier, pour que la garde accepte : le banc complet de l'empreinte, seul déclenché par la
 * porte de publication (`cadence release`) ; une fois par version de v2, puisqu'il vaut pour toute publication de la même empreinte. */
export const pourPublier = (repo: string) => `lancer, depuis la version à publier : « ${commandeBanc(repo, 'complet')} » (court avec juges puis chaque séquence, ${PUBLIE.candidat} contre ${PUBLIE.reference} ; plusieurs heures, une fois par version de v2)`;

/** Les commandes qui rejouent les bancs rouges d'une alerte (`a_rejouer` du statut : le court, ou la séquence de cet id), sur la version corrigée. */
export const rejouerAuComplet = (repo: string, aRejouer: string[]) =>
  aRejouer.map((b) => `« ${commandeBanc(repo, b === 'court' ? 'court' : `${b} --repetitions 2 ${BRAS_PUBLIES}`)} »`).join(', ');

/** La ligne ⚠ d'une alerte du banc complet. Elle ne bloque pas la publication d'une version corrigée ; elle se
 * rejoue au banc ciblé, si le correctif touche la séquence, ou au banc complet de la prochaine publication ; le hook de démarrage et le tour la
 * reprennent (lignes qui nomment « banc complet »). */
export const ligneAlerte = (s: ReturnType<typeof statut>, repo = REPO): string[] => (s.alerte
  ? [`⚠ ${s.alerte} : ne bloque pas la publication d'une version corrigée (L903) ; à rejouer vert, sur la version corrigée ou une suivante, au banc complet de la prochaine publication (ou au banc ciblé s'il touche la séquence, L975) : ${s.a_rejouer.join(', ')} (${rejouerAuComplet(repo, s.a_rejouer)}) ; corriger le défaut, et revenir sur une version publiée depuis qu'il est apparu`]
  : []);

/** Les lignes ⚠ de la garde : ni « samedi manqué » ni « aucun banc complet », puisque le banc complet ne tourne que pour publier. */
export const alertesGarde = (s: ReturnType<typeof statut>, repo = REPO): string[] => ligneAlerte(s, repo);

export const SOUS: Record<string, { numeros?: string[]; niveau?: Niveau; court?: boolean }> = {
  court: { numeros: BANCS_COURT, court: true }, hebdo: {}, eclair: { numeros: ['1'] },
  micro: { numeros: ['1'], niveau: 'micro' }, mecanique: { numeros: BANCS_COURT, niveau: 'mecanique' } };

/** `cadence2 bench comparer <a> <b>` (noms de rapports/, .json ou .md tolérés) dit d'abord si l'environnement de b diffère de celui de a, puis le titre de
 * chaque rapport. 0 environnements identiques, 1 différents ou non comparables, 2 usage ou rapport illisible. */
function comparer(racine: string, [a, b]: string[], io: Io): number {
  if (!a || !b) { io.err('usage : cadence2 bench comparer <passage-a> <passage-b> (noms des rapports de ~/bench-cadence/rapports/)'); return 2; }
  const nom = (r: string) => r.replace(/\.(json|md)$/, ''), f = (r: string, ext: string) => join(racine, 'rapports', `${nom(r)}.${ext}`);
  let x: { environnement?: Environnement }, y: typeof x;
  try { [x, y] = [a, b].map((r) => JSON.parse(readFileSync(f(r, 'json'), 'utf8'))); } catch (e) { io.err(`bench comparer : ${e instanceof Error ? e.message : String(e)}`); return 2; }
  const ligne = y.environnement ? ligneComparaison(nom(a), x.environnement, y.environnement) : `Environnement non comparable : ${nom(b)} ne le note pas (rapport d'avant L742)`;
  io.out(`${nom(b)} contre ${nom(a)} — ${ligne}`);
  for (const r of [a, b]) io.out(`${nom(r)} : ${existsSync(f(r, 'md')) ? readFileSync(f(r, 'md'), 'utf8').split('\n')[0].replace(/^#\s*/, '') : 'rapport .md absent'}`);
  return ligne.startsWith('Environnement identique') ? 0 : 1;
}

/** `cadence2 bench statut` : une alerte du banc complet se lit ici (⚠, reprise par le hook de démarrage et le tour) ; toujours 0. */
function ecrireStatut(s: ReturnType<typeof statut>, emp: string, refus: (string | null)[], repo: string, io: Io): number {
  io.out(`banc : dernier passage ${s.dernier ?? 'aucun'} ; garde : banc complet (L975) ; publication ${s.publication_ok ? 'permise' : 'refusée'} sur l'empreinte ${emp}${s.publication_ok ? '' : ` : ${pourPublier(repo)}`}`);
  for (const l of alertesGarde(s, repo)) io.out(l);
  for (const l of refus) if (l) io.out(l); // un banc complet qui n'a pas mesuré se voit au tour du lead, avec sa cause ; L1090 : un bras.yaml refusé aussi, celui de la lecture qui a donné les modèles
  for (const l of lignesUnites(repo, io.env)) io.out(l); // L1075 : unité du minuteur installée différente de v2/systeme/ (⚠) ou absente (info)
  if (s.frais_semaine === 0) io.out('⚠ aucun banc frais cette semaine : en ajouter avec « cadence2 bench ajouter »');
  return 0;
}

/** Ce que la garde exige (PUBLIE), avec les séquences de la racine et la solution de référence courante de chacune (L1089). */
const publication = (racine: string, ids = sequencesDe(racine)) => ({ ...PUBLIE, sequences: ids, solutions: solutionsCourantes(racine, ids, chargerSequence) });

export async function bench(args: string[], io: Io, repo = REPO, machine: Machine = {}): Promise<number> { // machine : charge et attente, remplacées par les tests
  const [sous, ...reste] = args;
  if (sous === '_banc' && reste[0]) return bancEnfant(reste[0], io.out);
  const racine = racineBanc(io.env);
  const hist = existsSync(join(racine, 'historique.jsonl')) ? readFileSync(join(racine, 'historique.jsonl'), 'utf8').split('\n') : [];
  const emp = empreinte(repo);
  const lire = () => modelesDesBras(racine, chargerBras), vu = (m: Record<string, string>) => statut(hist, io.now(), emp, m, publication(racine)); // bras.yaml lu UNE fois par commande : les modèles du verdict (illisible ou refusé : aucun) et la ligne de refus disent le même fichier
  if (sous === 'statut') { const lus = lire(); return ecrireStatut(vu(lus.modeles), emp, [ligneRefus(racine), ...lus.refus], repo, io); }
  if (sous === 'verifier-publication') { // le banc complet de l'empreinte publie ; une alerte d'une autre empreinte ne bloque pas ; elle suit la ligne du verdict, en ⚠ (cadence release la reprend)
    const lus = lire(), s = vu(lus.modeles);
    io.out(s.publication_ok ? `banc complet vert sur l'empreinte ${emp}`
      : `publication refusée sur l'empreinte ${emp} : il faut le banc complet vert (L975 : le mécanique ne suffit plus), le court avec juges (${LIBELLE_COURT}) et chaque séquence, ${PUBLIE.candidat} contre ${PUBLIE.reference}, même modèle, sans passage rouge après lui ; ${pourPublier(repo)}`);
    for (const l of [...ligneAlerte(s, repo), ...lus.refus]) io.out(l); // L1090 : un bras.yaml refusé nomme le bras
    return s.publication_ok ? 0 : 1;
  }
  if (sous === 'ajouter') {
    const [projetDir, lot, fichierDemande] = reste;
    const taille = option(reste, 'taille') ?? 'fonction';
    if (!projetDir || !lot || !fichierDemande || !['retouche', 'fonction', 'grosse'].includes(taille)) {
      io.err('usage : cadence2 bench ajouter <projet> <lot> <demande.md> --install c --tests c [--taille retouche|fonction|grosse] [--visible]'); return 2;
    }
    try {
      io.out(`banc ajouté : ${ajouterBanc({ racine, projetDir: resolve(io.cwd, projetDir), lot, demande: readFileSync(resolve(io.cwd, fichierDemande), 'utf8'),
        install: option(reste, 'install') ?? 'true', tests: option(reste, 'tests') ?? 'true', taille: taille as 'retouche' | 'fonction' | 'grosse', visible: reste.includes('--visible') })}`);
      return 0;
    } catch (e) { io.err(`cadence2 bench ajouter : ${e instanceof Error ? e.message : String(e)}`); return 1; }
  }
  if (sous === 'comparer') return comparer(racine, reste, io);
  if (sous === 'bilan' || sous === '--bilan') return commandeBilan(racine, reste, io, repo); // régressions réelles contre bruit, sur 4 semaines
  const bancs = option(reste, 'bancs');
  if (sous === 'bruit') return commandeBruit(racine, reste, io, repo); // bruit.ts ; --paralleles N : en parallèle, à la main, jamais compté (L902)
  const choix = sous === 'lancer' ? (bancs ? { numeros: bancs.split(',') } : null) : Object.hasOwn(SOUS, sous ?? '') ? SOUS[sous!] : null;
  if (choix === null) {
    io.err('usage : cadence2 bench micro|mecanique|court|hebdo|eclair|lancer --bancs 1,3|bruit [--bancs 3,7] [--paralleles N]|complet|cible [--depuis ref] [--liste]|statut|verifier-publication|comparer <a> <b>|bilan [--semaines N]|ajouter [--candidat c] [--reference r] [--repetitions N] [--paralleles N] [--garder-clones] [--malgre-charge] [--attendre [min]] [--malgre-heure] [--jusquau-bout : court, hebdo, eclair et lancer s\'arrêtent sinon dès que la relecture aveugle est perdue]');
    return 2;
  }
  const soir = choix.niveau === 'mecanique' && !reste.includes('--malgre-heure') ? refusSoir(io.now()) : null; // L937 : le mécanique de semaine, pas après 20 h
  if (soir) { io.err(soir); return 2; }
  const rep = entierOption(reste, 'repetitions', 1);
  const demande = option(reste, 'paralleles') === undefined ? undefined : entierOption(reste, 'paralleles', 1);
  if (rep === null || demande === null) { io.err('usage : --repetitions N et --paralleles N (entiers ≥ 1) avec micro|mecanique|court|hebdo|eclair|lancer'); return 2; }
  const par = bancsALaFois(choix, demande, () => decisionCourt(racine, io.now()));
  if (typeof par === 'string') { io.err(`bench refusé : ${par}`); return 2; }
  const avant = await avantLeBanc(reste, choix.niveau, io, machine), empP = empreinte(repo); // pas de banc mécanique sous la charge (refus, --attendre, --malgre-charge) ; empP : l'empreinte relue APRÈS l'attente (un commit fait pendant --attendre est mesuré sous la sienne, revue L1086)
  if ('refus' in avant) { io.err(`bench refusé : ${avant.refus}`); return 2; }
  const { malgreCharge } = avant;
  const ref = option(reste, 'reference') ?? PUBLIE.reference; const cand = option(reste, 'candidat') ?? PUBLIE.candidat;
  let refus: string | null;
  try {
    const tous = chargerBras(racine);
    refus = ref === cand ? `--candidat et --reference désignent le même bras (${ref})` : [ref, cand].find((n) => !tous[n]) ? `bras absent de ${racine}/bras.yaml` : empP === 'inconnue' ? 'empreinte inconnue (pas de dépôt git)'
      : pretAPasser(repo, { [ref]: tous[ref], [cand]: tous[cand] }, racine);
  } catch (e) { refus = e instanceof Error ? e.message : String(e); }
  if (refus) { io.err(`bench refusé : ${refus}`); return 2; }
  const v = await passage({ racine, numeros: choix.numeros, ...(malgreCharge && { malgreCharge }), niveau: choix.niveau, ref, cand, eclair: sous === 'eclair',
    hebdo: sous === 'hebdo', repetitions: rep, garderClones: reste.includes('--garder-clones'), juge: option(reste, 'juge') ?? 'opus', exec: executeurClaude, prep: preparer,
    maintenant: io.now(), empreinte: empP, home: io.env.HOME ?? '', out: io.out, depot: depotMesure(repo), auBout: reste.includes('--jusquau-bout'),
    reglagesCharge: { seuil: seuilCharge(machine.coeurs ?? nombreCoeurs(), io.env) }, // le seuil lu dans io.env, comme avant de lancer
    ...(par > 1 && { enfants: { lanceur: [process.execPath, join(repo, 'v2', 'bin', 'cadence2.js')], paralleles: par } }) });
  return v.non_mesurable ? 3 : v.vert && v.eclair_ok !== false ? 0 : 1;
}
