// cadence run : une demande, une session (Opus par défaut, --modele), de bout en bout.
// Le produit joue EXACTEMENT un bras mesuré au banc, choisi par l'aiguillage (aiguillage.ts) : brief v2d + hook « lecture obligatoire »
// quand la demande a des références à lire, brief de Claude seul sinon ; mêmes interdictions. Puis : rebase sur la branche de départ, porte complète UNE fois
// (une reprise de la même session si elle est rouge), intégration en avance rapide ; si la cible a avancé entre-temps, rebase et porte rejoués.
// Le plan (raf) et deliver restent ceux de la v1.
import { execFileSync, spawnSync } from 'node:child_process'; import { juges } from '../../../scripts/config-du-lead.mjs'; // L1073 : cadence.yaml jugé par la porte de livraison du lead
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path'; import { abandonnerRebase, rendreGelsDeCote, retirerGelsNonSuivis } from '../../../scripts/gel-du-run.mjs'; // L1076
import { fileURLToPath } from 'node:url'; import type { VerifierConnexion } from '../../../scripts/connexion-run.mjs';
import { parse } from 'yaml'; import { noterTueuse } from '../../../scripts/commandes-hote.mjs'; // L897 : une session tuée par sa propre commande
import { argsClaude, creerExecuteur, libererReglages, lire, noterPasse, OUTILS_INTERDITS, type Executeur } from '../session/claude.js';
import { ajouterSession, claudeVide } from '../session/environnement.js'; import { etapeAnalyse } from '../../../scripts/analyse.mjs'; // l'étape analyse de la porte, cliquet par outil
import { aiguiller, avecPiecesALire, piecesDuRun, BRAS_COMPLET, BRAS_LEGER, chemin, modeleRun, referencesDuDepot } from './aiguillage.js';
import { departDuLot, depotPrincipal, noterDossierRuns, lignePasses, modeleDit, numeroCorrection, PASSE_FABLE, runsDuLot, type Passe, type Revue } from './escalade.js';
import { champsDepart, correctionAuPlafond, rougeARepondre, type Plafond } from '../../../scripts/plafond-escalade.mjs'; import { ecrireEtat, enBref } from '../../../scripts/cause-du-run.mjs'; // plafond de coût du lot avant Fable ; L1137 : cause d'arrêt
import { citer, heureLocale, nomLimite, reconnaitreQuota, type Quota } from './quota.js'; import { champsSansIntegration, laisserCible } from '../../../scripts/sans-integration-run.mjs'; // L1123
import { causeSession, ligneCause } from '../trace.js'; import { echecOuReprise, lignesReprisesApi, type EtatApi } from '../../../scripts/reprise-api.mjs'; // erreur d'API passagère, la même session reprise
import { arreterGroupe, dansGroupe, dormir, type AvecGroupe } from '../processus.js'; import { lecture, type Lecture } from '../../../scripts/pieces-run.mjs';
import { CONSIGNE_FINI, garderRapport, noterReponse, noterTravail, origineRapport, reprendreTravail, type EtatRapport } from '../rapport.js';
import { cheminWorktree, HOOKS, OUTILS_DU_LEAD, reglagesRun } from '../socle.js';
import { briefRegistre, entreeCommitee, lignesEtatsRemis, preparerRegistre, registreAIntegrer, registreOuvert } from '../registre.js';
import { fichiersNonCommites, nommerFichiers } from '../../../scripts/arbre-non-commite.mjs'; import * as arbre from '../../../scripts/arbre-du-run.mjs'; // même lecture que src/repo/repo-held.ts ; L1236 : ni rebase ni porte sur un arbre sale
import { environnementDuRun, demarrerOuRefuser, refusReponse, refusTenuSansSession, vuSousVerrou, type AvecPerimeAuLancement } from '../../../scripts/environnement-run.mjs'; // même lecture que src/verify/verify-gate.ts, au lancement aussi
import { commandesDeRegeneration, regenerer, retirerRegenerations, TRAILER_REGENERATION } from './regenerer.js';
import { avecRefusCadence, commandesNommees, interditsDuRun, leverPourCadence } from '../../../scripts/commandes-du-brief.mjs'; // commandes cadence permises
import { jouerPorte, lignesGelCommite, ligneTestsTouches, quelleSuite, sansCorrectionSurSignal, signalDe, TRAILER_GEL } from './porte-run.js'; // la porte jouée, son verdict et sa mesure
import { clePorte as cleLue, lireEtapes } from '../../../scripts/etapes-porte.mjs'; import { arretSansRendu, avecContrat, champsContrat, contratAvantIntegration, contratDeCorrection, ecrireContrat, lireContrat, SUJET_CONTRAT, texteDuBrief, type Instantane } from '../../../scripts/contrat-run.mjs'; // mêmes étapes que verify --gate ; porte: (orchestrate: refusée)
import { avecMesure, lignesRejoues, lignesRepli, plafondDuRun, plafondMemoireDuDepot, sessionPlafonnee, type Rejoues, type Sonde } from './rejeu.js'; // rouges rejoués seuls avant correction, commits des corrections ; run.memoryMax
import { lirePorteRapide as lireTestsTouches, suiviCible, type PorteRapide, type SuiviCible } from '../../../scripts/porte-rapide.mjs'; // run.fastGate, les tests touchés seulement
import { ligneNouveautes, lotVisible } from '../../../scripts/nouveautes-du-run.mjs'; // entrée Nouveautés d'un lot visible
import { arretMaquette, consignesLotVisible, noterNouveautes, reponseMaquette, type Maquette } from './lot-visible.js'; // Nouveautés (L794), maquette d'un écran neuf (L875)
import { appliquerAttente, sousTachesDesCommits, sousTachesDuRun, type EtatAttente } from '../../../scripts/attente-fin-run.mjs'; // sous_taches et attente_restee de l'état
import { avancerSurDerives, commiterStart, lignesDerives } from './derives.js'; import { passeCorrection } from './correction.js'; import { relaiDuDetail } from './relais.js'; // un fichier dérivé du plan n'empêche pas l'intégration ; commit de départ du lot
import { gitAvecReessai, sousVerrouIntegration } from './integration.js'; import { departRun } from '../../../scripts/depart-run.mjs'; import { lignesNonIntegre, ouDefaire, retirerRefs } from '../../../scripts/branche-du-lot.mjs'; // intégration sérialisée par dépôt, verrou git réessayé
import { finBoucle, optionsBoucle, passeBoucle, repriseBoucle, type Boucle } from './boucle.js'; // L947 : revue, correction, verdicts, livraison et QA enchaînés (run.loop)
import { cleRun, copierDeps, liensDuDepot } from './deps.js'; import { connaissancesDuRun } from '../../../scripts/connaissances-run.mjs'; // node_modules et .venv liés en dur dans le worktree ; L1016 : les pièges vécus du projet
import { argsUnion, attributsUnion, ligneUnion, rebaseUnion, recouvrent, unionsARelire } from './union.js'; // carte, notes de version et run.union fusionnés par union au rebase
import { noterCoutDePasse, type ReleveCout } from '../../../scripts/cout-session.mjs'; // L1234 : coût d'une passe, écart au relevé de sa session
import { debutProcessus, inscrireCreneau, occupantVivant, prendreVerrou, rendreVerrou, roleVerrou } from '../verrou.js';
import { etapeDeSujet, noterEtape, SUJET_CONFLIT, SUJET_QA, SUJET_REVUE } from '../../../scripts/etapes-du-run.mjs';

/** Le run reprend une minute après l'heure de remise à zéro annoncée, relit son état au plus tard toutes les 10 min (une reprise par --reponse arrête
 * l'attente), et ne reprend pas plus de 5 fois de suite sur un quota (une heure de remise à zéro qui ne remet rien à zéro ne boucle pas). */
const MARGE_REPRISE_MS = 60_000, TRANCHE_ATTENTE_MS = 10 * 60_000, REPRISES_QUOTA_MAX = 5;
const REPRISE_QUOTA = `Le quota est revenu : reprends le travail là où tu t'étais arrêté, dans le même dossier, ${CONSIGNE_FINI}.`;
const BASCULE_FABLE = `La limite Opus est atteinte : tu continues sur Fable. Reprends le travail là où tu t'étais arrêté, dans le même dossier, ${CONSIGNE_FINI}.`;

/** Un conflit au rebase sur la cible, rendu à la session ; `resolu` absent tant qu'elle y travaille (reprise après quota, signal, question), faux si elle
 * ne l'a pas résolu, `message` : son dernier mot. */
export interface Conflit { cible: string; sur: string; fichiers: string[]; resolu?: boolean; message?: string }
/** Une porte rouge rendue à la session pour correction ; `rouge` : la sortie de la porte, `message` : le dernier mot de la session,
 * `verte` : la porte rejouée après la correction, absente tant qu'elle n'a pas été rejouée. `commits` et `fichiers`, ce que ses sessions ont commité
 * (la mesure des passes « porte rouge » sans commit de code, scripts/passes-porte-rouge.mjs). */
export interface Correction { rouge: string; message?: string; verte?: boolean; commits?: number; fichiers?: string[] }
export type EtatRun = 'en-cours' | 'interrompu' | 'attente' | 'quota' | 'sans-commit' | 'echec' | 'conflit' | 'porte-rouge' | 'environnement-perime' | 'sans-porte' | 'refus-integration' | 'integre' | 'plafond-cout' | 'fini-sans-integration' | 'connexion' | 'contrat-incomplet';
/** `rapport`, `rapport_tour`, `rapport_sans_marqueur`, `messages` : ../rapport.ts (EtatRapport, issues #57 et #58). */
export interface Etat extends EtatRapport, Rejoues, AvecGroupe, EtatAttente, EtatApi, AvecPerimeAuLancement, Lecture { id: string; repo: string; branche: string; cible: string; base: string; worktree: string; fichier: string; demande: string;
  /** L1140 : le dépôt principal (git-common-dir), lu par l'escalade des runs suivants du lot. */ depot?: string; /** L1236 : laissés non commités par un passage rendu sans-commit ; l'arbre de référence (départ du run, puis après chaque porte), gardé à travers questions et quotas (../../../scripts/arbre-du-run.mjs) */ laisses?: string[]; arbre_reference?: [string, string][] | null;
  taille: string; modele?: string; acces_cluster: boolean; registre?: string; lot?: string; session: string; cout_usd: number;
  /** L1234 : par id de session, le dernier total_cost_usd lu et ce qui a été estimé depuis (cout-session.mjs, coutDePasse) ; une reprise ajoute l'écart. */ cout_sessions?: Record<string, ReleveCout>;
  etat: EtatRun; detail: string; debut: string; integre?: string; quota?: Quota; journal?: string; conflits?: Conflit[]; corrections?: Correction[];
  /** escalade.ts : pourquoi `modele` ; le run est une correction après revue (un run du lot déjà intégré) ; passes de correction du lot avant ce run ;
   * revues non conformes du plan au lancement, de code et UX (L874) ; chaque session jouée, son modèle et pourquoi. */
  modele_raison?: string; correction_revue?: boolean; corrections_avant?: number; revue?: Revue; revue_ux?: Revue; passes?: Passe[];
  /** plafond.ts : run.escalationCostCap lu au lancement (null : aucun) ; `plafond` : l'escalade refusée parce que le coût cumulé du lot l'atteignait. */
  plafond_escalade?: number | null; plafond?: Plafond; /** L1137 : pourquoi le run s'est arrêté (scripts/cause-du-run.mjs, posée par sauver). */ cause?: string;
  /** clore.ts : la tête du worktree à la fin d'un run non intégré (archivée par --clore, lue par --liste quand la branche est retirée) ; `clos` : posé par
   * --clore, avec ses archives et ce qui est resté (worktree non propre, branche) ; `force` : un état clos avant la 5e passe, sans preuve d'intégration. */
  tete?: string; /** La porte lue au commit du run quand elle diffère de celle de la cible, reprise au détail de l'état integre. */
  porte_changee?: string; /** Ce que l'analyse d'une porte verte dit à relire (ligne de base neuve, config changée par déclaration). */
  analyse_dite?: string[]; // `sensibles_charge` et `signaux_rejoues` (L842, L1026) : Rejoues, ./rejeu.ts
  /** La porte rapide (run.fastGate) n'a joué que les tests touchés : la ligne qui le dit ; `portes` : chaque porte jouée, sa portée, son issue et sa durée. */
  porte_rapide?: string; portes?: { ciblee: boolean; ok: boolean; duree_s: number }[];
  /** `spec_check` : le brief nomme `cadence spec check` (scripts/commandes-du-brief.mjs) ; la session peut la lancer, reprises comprises. `lot_visible` :
   * le lot du plan est visible (scripts/nouveautes-du-run.mjs) ; `nouveautes` : à la fin, les entrées du commit du run qui le citent (null : git illisible). */
  spec_check?: boolean; lot_visible?: boolean; nouveautes?: { entrees: string[] | null; manquante: boolean }; tuee_par?: string; // L897 : la commande Bash après laquelle la session s'est arrêtée avant son result (pkill -f…), --liste la dit
  /** L875 : le lot ajoute un écran (`screen: page`), sa maquette passe par l'humain avant le code (lot-visible.ts). */ maquette?: Maquette; connaissances_jetons?: number; contrat?: Instantane; // L1016 : jetons estimés des connaissances données à la session (scripts/connaissances-run.mjs)
  /** La cible a avancé pendant la porte par des commits sur des fichiers que le run ne touche pas : rebasé sur `sur` ; `porte` a jugé le run avant ;
   * `plan_seul` : les commits arrivés ne touchent que le plan, le registre ou les connaissances, la porte n'est pas rejouée ; sinon elle l'est sur le sha rebasé. */
  cible_avancee?: { sur: string; commits: number; fichiers: string[]; porte: string; plan_seul?: boolean }[];
  /** Des fichiers dérivés du plan modifiés dans l'arbre principal et par le run, régénérés par plan.onWrite après l'avance rapide (la ligne du détail). */
  derives?: string; /** Les états du registre changés par la session et remis par le run (../registre.ts, remettreEtats), dits au rapport. */ etats_remis?: string[];
  /** Chaque rebase dont l'union a gardé les deux versions d'une même ligne (union.ts, ligneUnion), à relire. */
  unions?: string[]; /** L947 : la boucle de run.loop (./boucle.ts), ses passes, ses verdicts, son temps et son coût, la livraison et la QA. */ boucle?: Boucle;
  /** `sans_integration` (L1123) : lancé avec --sans-integration, sa porte verte finit en fini-sans-integration, la cible inchangée ; gardé pour --reponse. */
  clos?: { date: string; cible: string; tete: string; integre?: boolean; archives?: string[]; restes?: string[]; force?: true }; sans_integration?: true }
/** `maintenant` et `attendre` : l'horloge et l'attente du quota, simulées par les tests ; `attendre: null` rend la main sans attendre la remise à zéro
 * (la reprise après une erreur d'API passagère se fait alors sans attente). */
interface Opts { exec?: Executeur; out: (l: string) => void; sansPorte?: boolean; raf?: string; maintenant?: () => Date; attendre?: ((ms: number) => void) | null; sondeMemoire?: Sonde } // sondeMemoire : la sonde du plafond mémoire, pour les tests

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const essaiGit = (cwd: string, ...a: string[]) => spawnSync('git', a, { cwd, encoding: 'utf8' }), dossierRuns = (repo: string) => join(dirname(repo), '.cadence-run');
/** Le fichier d'état du run `id` du dépôt qui contient `repo` (--reponse, --clore). */
export const fichierRun = (repo: string, id: string) => { const racine = git(repo, 'rev-parse', '--show-toplevel'); return join(dossierRuns(racine), `${basename(racine)}-${id}.json`); };
// Écriture atomique (fichier temporaire puis rename) : writeFileSync vide le fichier avant de l'écrire, et un lecteur concurrent (cadence run --liste, un
// autre run du dépôt, le test de deux runs --fond) lit alors un JSON vide (« Unexpected end of JSON input »). Le temporaire, nommé `<nom>.json.<pid>.tmp`,
// n'est pas lu comme un état (filtre `.json`) et part avec le run à la purge (annexes de purger.ts).
export const sauver = (e: Etat) => ecrireEtat(e); const lireEtat = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as Etat;

// Le run tient la branche cible du début à la fin ; le pre-commit de raf (raf hook install) y refuse un commit du lead sur un fichier que le run touche
// (`worktree` dit où ; un commit disjoint passe, le run s'y rebase) ; raf add|note|done|review|ux|demande écrivent au plan en attente. Lu par repo-held.ts.
const RAF = fileURLToPath(new URL('../../../bin/raf.js', import.meta.url));
const fichierTenu = (repo: string) => join(resolve(repo, git(repo, 'rev-parse', '--git-common-dir')), 'cadence', 'tenu', `run-${process.pid}.json`);
// `start` écrit : un fichier laissé par un run tué (Ctrl-C, SIGKILL, PC éteint) ne tient plus la branche quand son pid est repris.
function tenir(e: Etat): void {
  const f = fichierTenu(e.repo);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify({ pid: process.pid, start: debutProcessus(process.pid), kind: 'run', label: `cadence run ${e.id}`, branch: e.cible, since: new Date().toISOString(), worktree: e.worktree, ...(e.lot ? { lot: e.lot } : {}) }));
}
/**
 * Joue le run en tenant la branche : une exception (un git qui échoue, l'exécuteur qui lève) finit le run en échec et rend le dépôt comme les autres fins.
 * Un run tué par un signal ne passe pas ici : son fichier reste, mais un porteur mort (pid absent ou repris, `start` à l'appui) ne tient rien.
 */
function tenu(e: Etat, o: Opts, corps: () => Etat): Etat {
  tenir(reprendreTravail(e)); const retirer = inscrireCreneau(e); // le run vivant prend un créneau de sessions (../verrou.ts)
  try {
    return dansGroupe(e, o.out, corps); // ce qu'un run tué a laissé est arrêté ; tout ce que le run lance porte sa marque, fin() l'arrête
  } catch (x) {
    e.etat = 'echec'; e.detail = `erreur pendant le run : ${(x as Error).message ?? x}`;
    return fin(e, o);
  } finally {
    rmSync(fichierTenu(e.repo), { force: true }); retirer();
  }
}
// Un seul processus joue ou attend un run ; verrou `<run>.verrou` (../verrou.ts), lu aussi par src/lead/quota-tour.ts (mort : l'attente est arrêtée).
export const fichierVerrou = (fichier: string) => fichier.replace(/\.json$/, '.verrou');
export const occupantRun = (fichier: string) => occupantVivant(fichierVerrou(fichier));
export const etatVu = (e: Etat): EtatRun => (e.etat === 'en-cours' && !occupantRun(e.fichier) ? 'interrompu' : e.etat); // processus mort (lanceur fermé, kill, PC éteint) ; sur disque, en-cours
function verrouiller(e: Etat, role = 'session'): void { // L1061 : « lancement » le temps de la vérification de l'environnement, aucune session encore
  const p = prendreVerrou(fichierVerrou(e.fichier), role), quand = e.quota?.reprise ? ` après ${heureLocale(e.quota.reprise)}` : '';
  if (p) throw new Error(`cadence run : ${refusTenuSansSession(e.id, p, p.role === 'attente' ? `le processus ${p.pid} attend la remise à zéro du quota de ${e.id} et reprendra seul la session${quand} ; `
    + `pour reprendre maintenant : kill ${p.pid}, puis relance cette commande` : `une session de ce run tourne déjà (processus ${p.pid}) : attends sa fin`)}`);
}

const cadenceYaml = (repo: string) => (existsSync(join(repo, 'cadence.yaml')) ? parse(readFileSync(join(repo, 'cadence.yaml'), 'utf8')) as { porte?: object; analyse?: unknown; run?: unknown } | null : null);
const cfg = (repo: string): { o: { prodAccess?: boolean }; refus?: string } => { const c = cleLue(cadenceYaml(repo)); return { o: (c.valeur ?? {}) as { prodAccess?: boolean }, refus: c.refus }; }; // refus : orchestrate: (ancien nom) là
/** Les étapes de verify --gate (scripts/etapes-porte.mjs : build puis test, en chaîne ou en parties) ; `refus` : cadence.yaml que
 * verify --gate refuserait, rien n'est joué ni noté. L'analyse (clé analyse:, scripts/analyse.mjs) après le build, avant les tests, contre `cible`. */
function etapesDeCadenceYaml(repo: string, cible = 'main'): { commandes: string[]; tests: string[]; rapide?: PorteRapide | null; refus?: string } {
  const { o, refus } = cfg(repo), p: ReturnType<typeof lireEtapes> = refus ? { refus } : lireEtapes(o), a = etapeAnalyse(cadenceYaml(repo)?.analyse, cible);
  let rapide: PorteRapide | null = null, r: string | undefined; // run.fastGate mal formé, rien n'est joué (comme une porte que verify --gate refuserait)
  try { rapide = lireTestsTouches(cadenceYaml(repo)?.run, o, 'cadence.yaml'); } catch (x) { r = (x as Error).message; }
  if (p.refus !== undefined || a.refus !== undefined || r !== undefined) return { commandes: [], tests: [], refus: p.refus !== undefined ? (refus ? p.refus : `porte.${p.refus}`) : a.refus ?? r };
  const [build, ...reste] = p.etapes, avant = build?.nom === 'build' ? build.commandes : [], tests = (avant.length ? reste : p.etapes).flatMap((x) => x.commandes);
  return { commandes: [...avant, ...a.commandes, ...tests], tests, rapide };
}
const commandesDeCadenceYaml = (repo: string, cible?: string): string[] => etapesDeCadenceYaml(repo, cible).commandes;
/** La porte d'un run est lue dans cadence.yaml AU COMMIT DU RUN (le worktree, rebasé sur la cible) : un run qui corrige sa propre commande de porte est
 * jugé par elle. Quand elle diffère de celle de l'arbre principal, la sortie le dit (une porte affaiblie par le run se voit dans le journal et à la revue). */
function commandesDuRun(e: Etat, out: (l: string) => void, avance: SuiviCible): string[] {
  const cmds = commandesDeCadenceYaml(e.worktree, e.cible), principal = commandesDeCadenceYaml(e.repo, e.cible);
  const dit = cmds.join('\n') === principal.join('\n') ? undefined
    : `porte lue au commit du run (cadence.yaml changé par le run) : ${cmds.join(' puis ') || 'aucune commande'} — l'arbre principal (${e.cible}) aurait joué : ${principal.join(' puis ') || 'aucune commande'}`;
  // Dite une fois par changement (pas à chaque essai ni rebase), gardée pour le détail de l'état integre (comme un conflit résolu).
  if (dit && dit !== e.porte_changee) out(dit);
  e.porte_changee = dit;
  // Avec run.fastGate, l'étape des tests ne joue que les tests touchés depuis le départ du lot sur la cible (scripts/porte-rapide.mjs, repli sûr sur la suite)
  // L1149 : après un rebase disjoint, `avance` cible la porte sur les fichiers du lot et ceux arrivés sur la cible
  const { tests, rapide } = etapesDeCadenceYaml(e.worktree, e.cible), depart = essaiGit(e.worktree, 'merge-base', 'HEAD', e.cible).stdout.trim();
  const t = avance.etape(e.worktree, depart, rapide ?? null, cadenceYaml(e.worktree), tests);
  if (t.ligne) out(t.ligne);
  e.porte_rapide = t.ciblee ? t.ligne : undefined;
  return [...cmds.slice(0, cmds.length - tests.length), ...t.commandes];
}
// Issue #55 : rien de ce qui lie un processus à la session Claude Code lanceuse (pid, socket, auth rafraîchie par l'hôte) ; `neuve` : 1re session.
export const LIEN_HOTE = /^CLAUDE_(PID|SSH_\w+|CODE_(CHILD_SESSION|MESSAGING_\w+|SDK_HAS_HOST_AUTH_REFRESH|HOST_SESSION_ID|SESSION_ID))$/;
/** `sujet` : une session qui ne fait pas le travail demandé (la résolution d'un conflit) ; ses messages ne remplacent pas le rapport du travail. */
function session(e: Etat, prompt: string, o: Opts, neuve = false, sujet?: string): boolean {
  rendreGelsDeCote(e.worktree).forEach((l) => o.out(l)); if (!neuve && sujet !== SUJET_QA) retirerRegenerations(e.worktree, e.id, e.base); // L1076 (revue r3) : la base mise de côté est rendue avant CHAQUE session (travail, reprise, correction, conflit refusé sans rebase en cours) ; la session ne travaille jamais par-dessus la régénération (rien pendant un rebase en cours) ; ni la QA (L947), après l'intégration
  arbre.noterDebutPassage(e); const plafonnee = sessionPlafonnee(e.worktree, { sonde: o.sondeMemoire }), exec = o.exec ?? creerExecuteur(); // dans un scope systemd plafonné (run.memoryMax), la commande passée à l'exécuteur à chaque appel (les tests du run la voient) ; L1236 : l'arbre de référence, s'il n'y en a pas encore (base rendue)
  // Le modèle est celui du lancement, gardé dans l'état (une reprise par --reponse ne le change pas) ; un état ancien qui n'en a pas : opus.
  // porte.prodAccess (comme les vagues de la v1) : sans lui, ni kubectl, ni helm, ni KUBECONFIG ; avec lui, la session joue le banc du projet.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !LIEN_HOTE.test(k) && !/^CADENCE_(RUN_JOURNAL|RUN_ID|RUN_VEILLEUR_BAT|LECTURE_BORNEE|LECTURE_ZONES|BANC)$/.test(k))), CADENCE_CLONE: e.worktree, CADENCE_PIECES: JSON.stringify(e.pieces), CADENCE_BANC_RACINE: dossierRuns(e.repo), ...(e.acces_cluster ? {} : { KUBECONFIG: '/dev/null' }), NODEVICE_SELECT: '1' }; // jamais la garde de lecture d'un bras de banc (CADENCE_LECTURE_BORNEE, _ZONES) : un run lit ses pièces hors du worktree ; jamais CADENCE_BANC (L1074) : un run n'est pas un banc, ses notifications partent ; comme environnementNeutre du banc (../bench/bras.ts), une capture Playwright n'attend pas l'affichage
  const coupes = e.acces_cluster ? OUTILS_INTERDITS.filter((x) => !/kubectl|helm/.test(x)) : OUTILS_INTERDITS;
  const interdits = [...interditsDuRun(coupes, { specCheck: e.spec_check }), ...OUTILS_DU_LEAD]; // cadence analyse permise ; cadence spec check aussi quand le brief la nomme ; les outils du lead coupés
  e.passes = [...(e.passes ?? []), { quoi: quoiPasse(e, neuve, sujet), modele: e.modele ?? 'opus', raison: e.modele_raison ?? (e.modele ? 'choisi au lancement' : 'par défaut') }];
  sauver(noterEtape(e, etapeDeSujet(sujet, e))); // L1126 : lue par la salle
  const bras = { ...(e.mode === 'leger' ? BRAS_LEGER : BRAS_COMPLET), modele: e.modele ?? 'opus' }; // ses hooks s'ajoutent à ceux du socle
  const socle = reglagesRun(e.worktree, process.env, bras.settings, `${e.demande}\n${readFileSync(bras.brief, 'utf8')}`); // skills cités par la demande ou le brief gardés, les mêmes à chaque session du run
  const reglages = avecRefusCadence(socle, HOOKS, { specCheck: e.spec_check }); // tout cadence ou raf hors analyse bornée et spec check|qa refusé par hook
  // Coupes du socle (../socle.ts) ; ce que commite une session de correction s'ajoute à sa correction (avecMesure)
  const oe = { cwd: e.worktree, env, commande: plafonnee.argv, sauvegarde: e }; // L1227 : `sauvegarde` lit e.lot (commit wip à T-15 min, avant SIGTERM)
  const brut = avecMesure(e.corrections, e.worktree, sujet === SUJET_CORRECTION,
    () => exec(['-p', prompt, ...(neuve ? ['--session-id', e.session] : e.session ? ['--resume', e.session] : []), ...argsClaude(bras, e.worktree, interdits, reglages)], oe));
  const id = ajouterSession(claudeVide(), brut.stdout).modeles.join(', '); // issue #61 : l'id exact de la session, pas l'alias passé à --model
  const r = lire(brut), cause = causeSession(brut); plafonnee.apres(brut.code, o.out); if (cause) o.out(cause); // une session tuée dans son scope plafonné le dit ; une session arrêtée par un signal le dit dans le journal, avant la suite habituelle
  noterTueuse(e, r.diagnostic, brut.stdout, (t) => o.out(ligneCause(t))); noterPasse(e.passes.at(-1)!, id, r.jetons); // L897 : sa dernière commande l'a-t-elle tuée ? ; issue #61 : l'id exact de la session ; L820 : ses jetons, lus par cadence perf
  const reprise = e.session; e.session = r.session || e.session; noterCoutDePasse(e, r.passe, e.session, reprise); // L1234 : total_cost_usd est cumulé, une reprise n'ajoute que l'écart au relevé de la session reprise, même rendue sous un autre id
  // Une fin de quota n'est pas un échec. La limite Opus seule bascule sur fable dans la même session ; hebdo et 5 h bloquent tous les modèles : on attend.
  const q = reconnaitreQuota(r.resultat || brut.stdout, (o.maintenant ?? (() => new Date()))(), { ...r, stdout: brut.stdout });
  // Issue #57 : chaque message de la session va au journal et à l'état quelle que soit sa fin (travail fini, échec, délai, signal, quota) : c'est là que le
  // lead lit ce qui a été fait et ce qui reste. Le rapport est le dernier message marqué « === FINI === » (../rapport.ts, consigne du brief), fixé seulement
  // si le travail a fini ; ce qui vient après lui va au journal sans le remplacer. Sans marqueur, le dernier message, et l'état le dit (à vérifier au journal).
  garderRapport(e, r.messages, o.out, !q && !r.echec, sujet);
  // Le dernier mot d'une session à sujet va à ce qu'elle traite (le conflit, la correction), à chaque passage : reprise après quota et bascule comprises
  const mot = r.messages.filter((m) => !m.apres).at(-1)?.texte; arbre.noterMotDuPassage(e, r.messages); // L1236 : le mot de CE passage, jamais celui d'un précédent
  const vise = sujet === SUJET_CONFLIT ? e.conflits?.at(-1) : sujet === SUJET_CORRECTION ? e.corrections?.at(-1) : undefined;
  if (mot && vise) vise.message = mot;
  if (q?.limite === 'opus' && (e.modele ?? 'opus') === 'opus') {
    o.out('limite Opus atteinte : bascule sur fable, même session');
    e.modele = 'fable';
    e.modele_raison = 'limite Opus atteinte';
    sauver(e);
    return session(e, e.session ? BASCULE_FABLE : prompt, o, false, sujet); // L1236 : la bascule garde l'arbre de référence
  }
  if (q) {
    e.etat = 'quota'; e.quota = q;
    e.detail = `${nomLimite(q.limite)} atteinte ; ${q.reprise ? `reprise seule après ${heureLocale(q.reprise)}` : `${q.raison ?? 'heure de reprise illisible'}, pas de reprise seule`}`
      + ` (${citer(q)}) ; pour reprendre avant : cadence run --reponse ${e.id} "reprends" (refusé tant qu'un processus attend : cadence run --liste donne son pid)`;
    return false;
  }
  if (r.echec) return echecOuReprise(e, r, { ...o, fini: CONSIGNE_FINI, heure: heureLocale, dormir }, sauver, (consigne) => session(e, consigne, o, false, sujet)); // erreur d'API passagère, la même session reprise ; sinon echec
  sauver(e);
  return true;
}

/** La session a posé une question (fichier `<worktree>.question.md`) : le run attend la réponse de l'humain. L875 : de même quand la maquette d'un écran
 * neuf n'a pas été soumise (ni porte ni intégration avant), lot-visible.ts. */
function question(e: Etat, o: Opts): Etat | null {
  if (arretMaquette(e, o.out)) return fin(e, o);
  const q = `${e.worktree}.question.md`;
  if (!existsSync(q)) return null;
  e.etat = 'attente'; e.detail = readFileSync(q, 'utf8'); rmSync(q); o.out(`question (réponds : cadence run --reponse ${e.id} "…") :\n${e.detail}`); return fin(e, o);
}

// La branche cible avance pendant la porte quand un autre run s'intègre : le run se
// rebase, rejoue la porte et retente l'avance rapide, 3 fois au plus ; un conflit de rebase est rendu à la même session, le lead ne reçoit que ce qu'elle n'a pas su résoudre.
const REBASES_MAX = 3;
const rebaseEnCours = (wt: string) => ['rebase-merge', 'rebase-apply'].some((d) => existsSync(resolve(wt, git(wt, 'rev-parse', '--git-path', d))));
const fichiersGit = (cwd: string, ...a: string[]) => essaiGit(cwd, ...a, '-z').stdout.split('\0').filter(Boolean);
const consigneConflit = (e: Etat, fichiers: string[]) => `Le rebase de ta branche sur ${e.cible}, qui a avancé pendant ton travail, est en conflit sur : ${fichiers.join(', ')}.\n`
  + `Le rebase est en cours dans ${e.worktree}. Résous chaque conflit en gardant les deux intentions (le travail de ${e.cible} et le tien), git add, puis `
  + `\`GIT_EDITOR=true git -c core.attributesFile='${attributsUnion(e.worktree)}' rebase --continue\` (L970 : garde la fusion par union des fichiers où chaque lot `
  + `ajoute ses lignes), jusqu'à la fin du rebase, sans --skip ni --abort. Ne commite rien d'autre, ${CONSIGNE_FINI}.`;

// Même modèle pour la correction après porte rouge : son « fini » ne remplace pas le rapport du travail ; la porte rouge, ce que la session en
// dit et la porte rejouée ensuite sont AJOUTÉS à l'état (`corrections`) et au journal.
// L947 : les passes de la boucle (run.loop), la revue et ses corrections, puis la QA après livraison : leur « fini » ne remplace pas non plus le rapport.
const SUJET_CORRECTION = 'correction après porte rouge'; // les autres sujets : scripts/etapes-du-run.mjs
/** Ouvre une correction ; une correction encore en attente de sa porte (reprise par --reponse) a été suivie d'une porte rouge : elle n'a pas rendu la porte verte.
 * À la 3e passe de correction du lot (celles des runs précédents du lot comprises), la session passe sur fable, la même session.
 * Sauf au-delà du plafond de coût du lot : le run ne relance pas la session (état plafond-cout, rend vrai) ; une réponse du lead (`parLead`) continue
 * sans escalade, sur le modèle actuel. */
function ouvrirCorrection(e: Etat, rouge: string, out: (l: string) => void, parLead = false, signal?: number): boolean {
  const c = e.corrections?.at(-1), runs = () => (e.lot ? runsDuLot(dirname(e.fichier), e.repo, e.lot, e.id) : []);
  if (c && c.verte === undefined) c.verte = false; // L932 : une commande tuée par un signal au rejeu aussi n'ouvre aucune correction
  const rendu = sansCorrectionSurSignal(e, rouge, signal, () => correctionAuPlafond(e, rouge, out, { numero: numeroCorrection(e) + 1, passe: PASSE_FABLE, parLead, runs }));
  sauver(e);
  return rendu;
}
/** Ce que fait une session, pour la ligne des modèles du rapport. */
function quoiPasse(e: Etat, neuve: boolean, sujet?: string): string {
  if (sujet === SUJET_CORRECTION) return `correction ${numeroCorrection(e)} (porte rouge)`;
  if (sujet && sujet !== SUJET_CORRECTION) return sujet; // résolution du conflit au rebase, revue de la boucle, QA après livraison
  if (neuve) return e.correction_revue ? `correction ${(e.corrections_avant ?? 0) + 1} (après revue)` : 'travail';
  return 'reprise';
}
/** Une session reprise (--reponse, quota) pendant une résolution de conflit ou une correction la continue : même sujet, le rapport du travail reste. */
const sujetEnCours = (e: Etat) => (e.conflits?.length && e.conflits.at(-1)?.resolu === undefined ? SUJET_CONFLIT
  : e.corrections?.length && e.corrections.at(-1)?.verte === undefined ? SUJET_CORRECTION : e.boucle?.passes.at(-1)?.en_cours ? SUJET_REVUE : undefined);
/** Les commandes de run.regenerate (cadence.yaml) jouées avant la porte et commitées en un commit du lot (./regenerer.ts). */
function regenererRun(e: Etat, out: (l: string) => void): { ok: boolean; sortie: string } | null {
  const g = regenerer(e.worktree, e.id, e.lot);
  if (g?.commit) out(`fichiers générés régénérés avant la porte (run.regenerate, L781) : commit ${g.commit} (${nommerFichiers(g.fichiers ?? [])})`);
  return g;
}
/** Les commits du run sous ces trailers (régénération, gel du formatage) arrivés sur la cible (relus à l'intégration : un commit retiré avant un rebase n'y est plus). */
const regenerations = (e: Etat, ...cles: string[]) => essaiGit(e.worktree, 'log', `--format=%h%x09%(trailers:${cles.map((c) => `key=${c}`).join(',')},valueonly)`, `${e.base}..HEAD`).stdout
  .split('\n').map((l) => l.split('\t')).filter(([, v]) => v?.trim() === e.id).map(([h]) => h);
export const correctionFaite = (c: Correction) => `porte rouge (${enBref(c.rouge)}) corrigée par la session, porte verte ensuite${c.message ? ` ; la session : ${c.message}` : ''}`;
const correctionVerte = (e: Etat, c: Correction | undefined, out: (l: string) => void) => { if (c) { c.verte = true; sauver(e); out(correctionFaite(c)); } };
const conflitResolu = (e: Etat, c: Conflit) => `conflit au rebase sur ${e.cible} (${c.sur.slice(0, 7)}) résolu par la session, fichiers : ${c.fichiers.join(', ')}`
  + `${c.message ? ` ; la session : ${c.message}` : ''}`;

/**
 * Rebase le worktree sur `cible` ; en conflit, la même session le résout. Rend l'état de fin si le run s'arrête, null pour continuer.
 * Le conflit est AJOUTÉ à l'état (`conflits`) et au journal, résolu ou non ; le rapport du travail reste celui du travail (sujet de la session, ../rapport.ts).
 */
function rebaser(e: Etat, o: Opts, cible: string): Etat | null {
  abandonnerRebase(e.worktree).forEach((l) => o.out(l)); // une résolution coupée (quota, signal) repart de zéro ; L1076 : bases mises de côté rendues
  const coupe = e.conflits?.at(-1);
  if (coupe && coupe.resolu === undefined) coupe.resolu = false; // le conflit de la résolution coupée n'est pas résolu ; le rebase rejoué ouvre le sien
  retirerRegenerations(e.worktree, e.id, e.base); retirerGelsNonSuivis(e.worktree, cible).forEach((l) => o.out(l)); // rejouée après le rebase ; L1076 : base non suivie
  const aRelire = unionsARelire(e.worktree, cible); // une ligne modifiée des deux côtés, gardée deux fois par l'union, est dite au journal
  const unionDite = () => {
    if (aRelire.length) { const l = ligneUnion(e.cible, cible, aRelire); e.unions = [...(e.unions ?? []), l]; sauver(e); o.out(l); }
    rendreGelsDeCote(e.worktree).forEach((l) => o.out(l)); return null; // le rebase a abouti ; L1076 (revue r2) : les bases mises de côté pour lui sont oubliées
  };
  const rb = essaiGit(e.worktree, ...argsUnion(e.worktree), 'rebase', '-q', cible); if (rb.status === 0) return unionDite(); // sans conflit où chacun ajoute à la fin
  const fichiers = fichiersGit(e.worktree, 'diff', '--name-only', '--diff-filter=U'); if (arbre.refusSansConflit(e, rb, fichiers, o.out)) return fin(e, o); // L1236 : refus sans fichier en conflit, rien à rendre à la session
  const c: Conflit = { cible: e.cible, sur: cible, fichiers };
  e.conflits = [...(e.conflits ?? []), c]; sauver(e);
  o.out(`conflit au rebase sur ${e.cible} (${fichiers.join(', ')}) : reprise de la session pour le résoudre`);
  const repondu = session(e, consigneConflit(e, fichiers), o, false, SUJET_CONFLIT), enCours = rebaseEnCours(e.worktree);
  abandonnerRebase(e.worktree).forEach((l) => o.out(l)); // L1076 : un rebase qui n'aboutit pas rend les bases mises de côté
  if (!repondu) return fin(e, o);
  const q = question(e, o);
  if (q) return q;
  if (enCours || essaiGit(e.worktree, 'merge-base', '--is-ancestor', cible, 'HEAD').status !== 0) {
    c.resolu = false;
    e.etat = 'conflit'; e.detail = `conflit au rebase sur ${e.cible} (fichiers : ${fichiers.join(', ')}) : la session ne l'a pas résolu, rebase annulé`; return fin(e, o);
  }
  c.resolu = true; sauver(e);
  o.out(conflitResolu(e, c));
  return unionDite();
}

/** Avance rapide de la cible sur la branche du run : null si faite, sinon la raison, et si la cible a bougé depuis `cible` (un rebase de plus la règle). */
function avancer(e: Etat, br: string, cible: string, out: (l: string) => void): { avance: boolean; raison: string } | null {
  if (git(e.repo, 'rev-parse', e.cible) !== cible) return { avance: true, raison: `${e.cible} a avancé pendant la porte` };
  const actuelle = essaiGit(e.repo, 'symbolic-ref', '-q', '--short', 'HEAD').stdout.trim();
  if (actuelle === e.cible) {
    // git refuse (« Your local changes would be overwritten ») quand l'arbre principal a des changements non commités sur un fichier que le run modifie.
    // fichiersNonCommites dit un dossier non suivi en « dossier/ » : seul un fichier que le run crée et qui y existe déjà fait refuser git.
    const locales = fichiersNonCommites(e.repo) ?? [], dossiers = locales.filter((f) => f.endsWith('/'));
    const sales = fichiersGit(e.repo, 'diff', '--name-only', cible, br).filter((t) => locales.includes(t) || (dossiers.some((d) => t.startsWith(d)) && existsSync(join(e.repo, t))));
    // Des fichiers dérivés du plan seuls sont régénérés après l'avance rapide ; tout autre fichier garde le refus
    if (sales.length) return avancerSurDerives(e.repo, sales, { avancer: () => gitAvecReessai(e.repo, ['merge', '-q', '--ff-only', br], out, undefined, e.id), aAvance: () => git(e.repo, 'rev-parse', e.cible) !== cible,
      dire: (l) => { e.derives = l; }, refus: () => ({ avance: false, raison: `modifications non commitées dans l'arbre principal (${e.repo}) sur des fichiers que le run modifie aussi : ${nommerFichiers(sales)}. `
      + `Commite-les ou mets-les de côté, puis : cadence run --reponse ${e.id} "intègre"` }) });
  }
  // Un index.lock ou une ref verrouillée par un autre processus (le lead qui commite) est réessayé ; un index.lock orphelin est retiré, un verrou laissé nommé
  const m = gitAvecReessai(e.repo, actuelle === e.cible ? ['merge', '-q', '--ff-only', br] : ['fetch', '-q', '.', `${br}:${e.cible}`], out, undefined, e.id);
  return m.status === 0 ? null : { avance: git(e.repo, 'rev-parse', e.cible) !== cible, raison: `${m.stderr}`.trim() || 'avance rapide impossible' };
}

/** L'avance rapide sous le verrou d'intégration du dépôt ; un autre run qui intègre est attendu (borné), au-delà le lot est rendu en le nommant. */
const integrer = (e: Etat, br: string, cible: string, out: (l: string) => void) =>
  sousVerrouIntegration(e.repo, e.id, out, () => avancer(e, br, cible, out), (raison) => ({ avance: false, raison }));
/** « Disjoint » ne compare que des chemins ; un test, un module importé, package.json ou v2/budget.json arrivés changent ce que la porte juge.
 * Seuls le plan, le registre des demandes et les connaissances du projet (L1266), que la porte ne lit jamais, laissent intégrer sans la rejouer. */
const dePlan = (f: string) => ['.cadence/raf.yaml', '.cadence/connaissances.md'].includes(f) || f.startsWith('docs/plan/') || f.startsWith('.cadence/demandes/');
/** Issue #70 : la cible est passée de `cible` (vue par la porte) à `nouvelle` par des commits disjoints des fichiers du run, sans cadence.yaml (la porte) :
 * rebase sans conflit possible. Un run à commits de régénération ou de gel du formatage garde le chemin du rebase à porte rejouée (ils dépendent du départ). L1149 (revue) : un fichier commun fusionné par union (la carte) ne compte pas, sauf union à relire (./union.ts, recouvrent). */
function rebaserDisjoint(e: Etat, cible: string, nouvelle: string, out: (l: string) => void): NonNullable<Etat['cible_avancee']>[number] | null {
  if (regenerations(e, TRAILER_REGENERATION, TRAILER_GEL).length) return null;
  const run = new Set(fichiersGit(e.worktree, 'diff', '--name-only', '--no-renames', cible, 'HEAD'));
  const leurs = fichiersGit(e.repo, 'diff', '--name-only', '--no-renames', cible, nouvelle); // le diff net, puis chaque commit arrivé (revue de L1266 : un fichier ajouté puis retiré n'est pas au diff net, la porte ne l'a pas jugé)
  const fichiers = [...new Set([...leurs, ...fichiersGit(e.repo, 'log', '--diff-merges=first-parent', '--name-only', '--no-renames', '--format=', `${cible}..${nouvelle}`)])];
  if (fichiers.includes('cadence.yaml') || fichiers.some((f) => run.has(f) && !leurs.includes(f)) || recouvrent(e.worktree, nouvelle, leurs.filter((f) => run.has(f)))) return null;
  const porte = git(e.worktree, 'rev-parse', '--short', 'HEAD'); retirerGelsNonSuivis(e.worktree, nouvelle).forEach((l) => out(l)); // L1076 : avant le rebase
  const passe = rebaseUnion(e.worktree, nouvelle); abandonnerRebase(e.worktree).forEach((l) => out(l)); if (!passe) return null; // L1076 : passé, les copies sont oubliées ; sinon rendues
  return { sur: nouvelle, commits: Number(git(e.repo, 'rev-list', '--count', `${cible}..${nouvelle}`)), fichiers, porte, plan_seul: fichiers.every(dePlan) };
}
const cibleAvancee = (e: Etat, a: NonNullable<Etat['cible_avancee']>[number]) => `${e.cible} a avancé pendant la porte sur des fichiers que le run ne touche pas `
  + `(${a.commits} commit${a.commits > 1 ? 's' : ''}${a.fichiers.length ? ` : ${nommerFichiers(a.fichiers)}` : ''}) : rebasé, `
  + (a.plan_seul ? `intégré sans rejouer la porte, qui a jugé ${a.porte} : ils ne touchent que le plan, le registre des demandes ou les connaissances du projet, que la porte ne lit pas (L796)`
    : `porte rejouée sur le sha rebasé (L796)`);
const DISJOINTS_MAX = 10; // une cible qui avance sans fin finit par le chemin des rebases (refus après REBASES_MAX)
const apres = (e: Etat, o: Opts, quoi?: string): Etat | null => question(e, o) ?? (arbre.sansCommit(e, quoi) ? fin(e, o) : null); // L1236 : question, puis commits ; la correction aussi (revue : la question avant l'arbre, jamais perdue)
const corriger = (e: Etat, c: { prompt: string; neuve: boolean }, o: Opts) => session(e, c.prompt, o, c.neuve, SUJET_CORRECTION) ? apres(e, o, 'la correction') : fin(e, o);

/** Après chaque passage de session : question, commits, puis rebase, porte et avance rapide, rejoués tant que la cible avance. */
function suite(e: Etat, o: Opts): Etat {
  const arret0 = apres(e, o); if (arret0) return arret0; // L1236 (issue #93) : aucun commit, ou un arbre qui n'est pas son commit : « sans-commit » avec le dernier mot, ni rebase ni porte
  const arret = arretSansRendu(e, prets(e, o, SUJET_CONTRAT), false, CONSIGNE_FINI); if (arret) return arret;
  const arretSansCommande = () => {
    e.etat = 'sans-porte'; // une porte que verify --gate refuserait n'est pas jouée à moitié ; L1073 : ni celle que refuserait la porte du lead, cible comprise
    e.detail = juges.detailArret(e, etapesDeCadenceYaml(e.worktree));
    return fin(e, o);
  };
  if (juges.arretDuRun(commandesDeCadenceYaml(e.worktree).length, e, o.sansPorte)) return arretSansCommande(); // L1073 : un refus causé par le run est un rouge
  const br = git(e.worktree, 'rev-parse', '--abbrev-ref', 'HEAD');
  let disjoints = 0;
  for (let rebase = 1, avance = suiviCible(); ;) { // L1149 : après un rebase disjoint, la porte rejouée est ciblée
    let cible = avance.cible(e.worktree, git, e.repo, 'rev-parse', e.cible); // L1149 (revue) : juste après un rebase disjoint, la cible de ce rebase
    const arret = rebaser(e, o, cible);
    if (arret) return arret;
    const reprise = repriseBoucle(e, prets(e, o, SUJET_REVUE)); if (typeof reprise !== 'string') return reprise; // L947 (revue M1) : reprise en revue, porte rejouée sur ses seules corrections
    // Porte complète une fois ; rouge, la même session corrige une fois, la porte est rejouée (un seul site de porte) ; run.regenerate a sa propre correction.
    for (let rouges = 0, rougesRegeneration = 0; reprise === 'rejouer';) {
      const cmds = commandesDuRun(e, o.out, avance); // relue à chaque essai, au commit qui sera intégré (après le rebase, après la correction)
      if (juges.arretDuRun(cmds.length, e, o.sansPorte)) return arretSansCommande();
      sauver(noterEtape(e, 'porte')); const r = registreAIntegrer(e, cible, o.out); // sans option, rien au registre ; --registre D-n, aucune entrée neuve ; un état changé est remis
      const { vieux, rouge } = environnementDuRun(e, o.out, r, undefined, cmds); // sans r : outils de la porte (L1135), npm ci (échec rendu ; L963 verrou refusé : rouge)
      if (vieux) { e.etat = 'environnement-perime'; e.detail = vieux; return fin(e, o); } // pas de rouge trompeur, pas de correction demandée à la session
      const g = rouge ? null : regenererRun(e, o.out), rouges2 = juges.rougeAvecConfig(e, rouge, g); // avant la porte, qui juge le commit intégré, données générées comprises ; L1073 : config jugée après
      const p = rouges2 ? { ok: false, sortie: rouges2 } : g && !g.ok ? g : jouerPorte(avance.aJouer(cmds, commandesDuRun, e, o.out), e, o.out, sauver); // L1149 (revue) : relues après un commit de régénération
      arbre.reprendreReference(e); const c = e.corrections?.at(-1), attendue = c?.verte === undefined ? c : undefined; // L1236 (revue) : ce que la porte, la régénération ou l'environnement laissent n'est pas à la correction
      if (p.ok) {
        correctionVerte(e, attendue, o.out);
        break;
      }
      // Un échec de régénération a sa propre correction, il ne prend pas celle de la porte
      if ((g && !g.ok ? rougesRegeneration++ : rouges++) === 1) { if (attendue) attendue.verte = false; e.etat = 'porte-rouge'; e.detail = p.sortie; return fin(e, o); }
      if (ouvrirCorrection(e, p.sortie, o.out, false, signalDe(p))) return fin(e, o); // plafond de coût du lot, la session n'est pas relancée sur Fable
      o.out(`porte rouge : reprise de la session pour corriger :\n${p.sortie}`);
      const c2 = passeCorrection(e, p.sortie + contratDeCorrection(e), quelleSuite(e)), arret = corriger(e, c2, o); if (arret) return arret; // L938 : run léger, session neuve avec un résumé du travail ; L1236 : la porte n'est pas rejouée sur un arbre sale
    }
    // L947 : corrections de revue, porte rejouée ; L1123 : un run --sans-integration finit ici, ni avance rapide ni retrait (laisserCible)
    const p = prets(e, o, SUJET_REVUE), b = laisserCible(e, cible, p, contratAvantIntegration(e, p, passeBoucle(e, p))); if (b === 'rejouer') continue; else if (b !== 'suite') return b;
    sauver(noterEtape(e, 'integration')); let refus = integrer(e, br, cible, o.out), rejouer = false;
    // La cible a avancé sur des fichiers disjoints : rebase ; que du `dePlan`, avance rapide sans porte ; sinon porte ciblée rejouée sur le sha rebasé,
    // sans compter parmi les rebases (un commit disjoint ne rend plus le lot ; L1149 : il ne coûte plus une porte complète)
    while (refus?.avance && disjoints < DISJOINTS_MAX) {
      const a = rebaserDisjoint(e, cible, git(e.repo, 'rev-parse', e.cible), o.out);
      if (!a) break;
      disjoints++;
      e.cible_avancee = [...(e.cible_avancee ?? []), a]; sauver(e); o.out(cibleAvancee(e, a));
      if (!a.plan_seul) { rejouer = avance.rebase(e.worktree, cible, a.sur); break; }
      cible = a.sur; refus = integrer(e, br, cible, o.out);
    }
    if (rejouer) continue;
    if (!refus) { sousTachesDesCommits(e, cible, o.raf); break; } // les sous-tâches que la demande nomme ET qu'un commit du run déclare (Sous-taches-faites:), closes en rendant le dépôt
    if (!refus.avance || rebase === REBASES_MAX) {
      e.etat = 'refus-integration'; e.detail = refus.avance ? `${e.cible} a encore avancé après ${REBASES_MAX} rebases : ${refus.raison}` : refus.raison; return fin(e, o);
    }
    rebase++;
    o.out(`${e.cible} a avancé pendant la porte : rebase et porte rejouée (${rebase}/${REBASES_MAX})`);
  }
  e.integre = git(e.repo, 'rev-parse', '--short', e.cible); e.etat = 'integre';
  e.detail = detailIntegre(e, o); noterNouveautes(e);
  const registre = registreOuvert(e.worktree), retirer = () => sousVerrouIntegration(e.repo, e.id, o.out, () => retirerRun(e), () => retirerRun(e)); // branch -D, prune : refs
  return finBoucle(e, { ...prets(e, o, SUJET_QA), retirer, fin: () => fin(e, o, registre) }); // L947 : verdicts, puis livraison et QA si prévues ; sinon retirer et fin
}
/** L947 : ce que run.ts prête à la boucle (./boucle.ts) : la session reprise sur le sujet de la passe, la question, la fin, l'état, le journal, raf. */
// L1236 (seconde revue) : après une passe de la boucle ou une reprise que `arbre.quoiDuPassage` nomme, la question puis l'arbre, comme après le travail
// et la correction ; pas après la QA, qui suit l'intégration.
const prets = (e: Etat, o: Opts, sujet: string) => ({ session: (pr: string) => session(e, avecContrat(e, pr, sujet), o, false, sujet), question: () => (arbre.quoiDuPassage(sujet) ? apres(e, o, arbre.quoiDuPassage(sujet)) : question(e, o)),
  fin: () => fin(e, o), sauver: () => sauver(e), out: o.out, raf: o.raf ?? RAF, detail: () => detailIntegre(e, o) });

/** Le détail de l'état integre : ce qui est à relire (porte changée, analyse, conflits résolus, corrections…) et la revue conseillée. */
function detailIntegre(e: Etat, o: Opts): string {
  const regenere = regenerations(e, TRAILER_REGENERATION);
  // Intégré, mais une fusion écrite par la session est à relire ; de même pour une correction après porte rouge
  return [...(e.porte_changee ? [`${e.porte_changee} — à relire : la porte qui a jugé le run est la sienne`] : []), ...(e.analyse_dite ?? []).map((l) => `${l} — à relire`), ...ligneTestsTouches(e),
    ...lignesRejoues(e), ...(e.cible_avancee ?? []).map((a) => cibleAvancee(e, a)), ...lignesDerives(e), ...lignesEtatsRemis(e),
    ...(e.conflits ?? []).filter((c) => c.resolu).map((c) => conflitResolu(e, c)), ...(e.unions ?? []), ...lignesReprisesApi(e, heureLocale), ...(e.corrections ?? []).filter((c) => c.verte).map(correctionFaite),
    ...(regenere.length ? [`fichiers générés régénérés par le run avant la porte (run.regenerate, L781) : commit ${regenere.join(', ')}`] : []), ...lignesGelCommite(regenerations(e, TRAILER_GEL)), ...revueDuLot(e, o)].join('\n');
}
const revueDuLot = (e: Etat, o: Opts) => (e.lot ? `${spawnSync(process.execPath, [o.raf ?? RAF, 'commits', e.lot, '--revue'], { cwd: e.repo, encoding: 'utf8', timeout: 60_000 }).stdout ?? ''}`.split('\n').filter((l) => l.startsWith('revue conseillée : ')) : []); // la mesure du tour (src/review/review-advice.ts), par raf sur le dépôt intégré
/** run.regenerate déclarée (la consigne dit alors de ne pas régénérer) ; une clé mal formée n'est pas lue ici, la régénération la rendra. */
const aRegenerer = (wt: string) => { try { return commandesDeRegeneration(wt).length > 0; } catch { return false; } };

/** Le brief envoyé par cadence run. Le registre choisi, les commandes cadence permises, puis la ligne « Taille » du banc
 * retirée (elle casserait commitlint). */
export function briefEnvoye(brut: string, registre: string | undefined, o: { specCheck?: boolean; analyse?: boolean } = {}): string {
  const lignes = briefRegistre(registre)(leverPourCadence(brut, o)).split('\n');
  return lignes.filter((l) => !l.startsWith('- Taille fixée par le gardien')).join('\n');
}
/** Les réglages de session d'un worktree retiré (aussi par --clore, clore.ts). */
export const oublierReglages = (worktree: string) => { libererReglages(worktree); rmSync(`${worktree}.reglages`, { recursive: true, force: true }); };
/** Retire le worktree, la branche et les réglages d'un run intégré : tout son travail est sur la cible. */
function retirerRun(e: Etat): void {
  essaiGit(e.repo, 'worktree', 'remove', '--force', e.worktree);
  retirerRefs(e); // prune, sa branche ; L1114 : la branche du lot, si elle est encore la sienne
  oublierReglages(e.worktree);
}

function fin(e: Etat, o: Opts, registre = registreOuvert(e.worktree)): Etat {
  arreterGroupe(e, o.out); // tout ce que le run a lancé est arrêté, à chaque fin
  if (e.etat !== 'integre' && existsSync(e.worktree)) { e.tete = essaiGit(e.worktree, 'rev-parse', 'HEAD').stdout.trim() || e.tete; noterNouveautes(e); }
  rmSync(fichierTenu(e.repo), { force: true }); // rend la branche, puis raf applique le plan mis en attente pendant le run (refusé si un autre programme la tient)
  const attente = appliquerAttente(noterTravail(noterEtape(e, 'fin')), o.raf); // ses lignes sont dites après la ligne de fin ; le tronçon de travail finit ici (revue L919)
  const duree = Math.round((Date.now() - Date.parse(e.debut)) / 1000);
  const ou = e.integre ? ` (${e.cible} = ${e.integre})` : '', rapport = e.rapport_tour ? ` · ${origineRapport(e)}` : '';
  o.out(`cadence run ${e.id} : ${e.etat}${ou} · ${duree} s · ${e.cout_usd.toFixed(2)} $${rapport}${relaiDuDetail(e)}`); // L938 : un détail long va à un fichier, le lead lit son début et le chemin
  if (e.passes?.length) o.out(lignePasses(e.passes)); // quel modèle a joué chaque passe, et pourquoi
  if (e.lot && e.nouveautes) o.out(ligneNouveautes(e.lot, e.nouveautes.entrees)); // « Nouveautés manquante » pour un lot visible sans entrée
  for (const r of registre) o.out(`registre : ${r}`);
  lignesNonIntegre(e).forEach((l) => o.out(l)); // L1114 : un refus d'intégration pose ses commits sur run/<lot> et la nomme, puis le worktree gardé
  attente.forEach((l) => o.out(l)); // en dernier, là où le lead lit la fin du run
  sauver(e); // l'état final après les lignes de fin : qui le voit (--liste, le lead) lit un journal --fond complet
  return e;
}

export { nouvelIdRun } from '../../../scripts/depart-run.mjs'; export const DEPART = { cheminWorktree, departDuLot, modeleRun, sauver }; // L1234 : le départ du lot, lu aussi par le lanceur --fond avant de se détacher
/** `modeleRaison` : d'où vient `modele` (--modele, CADENCE_RUN_MODELE) ; sans `modele`, opus « par défaut ». `id` : celui que le lanceur --fond a choisi. */
export function executerRun(a: { id?: string; repo: string; demande: string; pieces?: string[]; taille?: string; complet?: boolean; lot?: string; registre?: string; modele?: string; modeleRaison?: string; exec?: Executeur;
  sansMaquette?: boolean; lecteur?: Executeur | null; sansIntegration?: boolean; connexion?: VerifierConnexion; // L875 : le bras témoin de la mesure de l'étape maquette ; L1123 : porte verte, la cible ne bouge pas
  out: (l: string) => void; sansPorte?: boolean; raf?: string; maintenant?: () => Date; attendre?: ((ms: number) => void) | null; journal?: string; sondeMemoire?: Sonde }): Etat {
  const choisi = modeleRun(a.modele); // avant le worktree : un modèle inconnu ne crée rien, une entrée --registre absente non plus
  const repo = git(a.repo, 'rev-parse', '--show-toplevel'), cible = git(repo, 'rev-parse', '--abbrev-ref', 'HEAD');
  referencesDuDepot(repo); const pieces = piecesDuRun(repo, a.pieces); aiguiller(a.demande, repo, pieces, false, { lot: a.lot }); // L1235 : avec la doc de cadence analyse, comme après le worktree ; references: mal formée refusée avant le worktree, comme un modèle inconnu, une pièce ou une référence illisible, au-delà de la borne aussi (L1068) ; les autres en chemins absolus de l'arbre principal (ce que la session lit), dossier et glob développés en leurs fichiers (le hook ne compte qu'un chemin exact)
  if (a.registre && a.registre !== 'humaine') entreeCommitee(repo, a.registre);
  optionsBoucle(repo); liensDuDepot(repo, cadenceYaml(repo)); // L947 : run.loop mal formée refusée avant le worktree ; L1116 : run.links aussi
  const memoire = plafondMemoireDuDepot(repo), { id, runs, worktree, plafond, depart, rendu } = departRun(a, { choisi, repo, cible }, DEPART); // run.memoryMax mal formée refusée avant tout ; au plafond de coût du lot (L971), le run est rendu au lead sans session
  if (rendu) return rendu;
  const lu = lireContrat({ ...a, repo, pieces, modele: choisi }, { creer: creerExecuteur, lire, lienHote: LIEN_HOTE }); commiterStart(repo, a.lot, id, a.out, a.sansIntegration); // avant le worktree, qui part du commit ; sans lot, rien ; L1123 : sans intégration, rien sur la cible
  // Un fichier modifié à la main pendant un run peut faire refuser l'intégration : ce qui n'est pas commité au départ est nommé (lu avant le worktree).
  const sales = fichiersNonCommites(repo) ?? [];
  const modele = depart.modele, sousTaches = sousTachesDuRun({ id, repo, lot: a.lot, demande: a.demande, raf: a.raf });
  mkdirSync(runs, { recursive: true }); noterDossierRuns(repo, runs); // L1140 r1 : retrouvé après le retrait d'un worktree placé sous un autre parent
  git(repo, 'worktree', 'add', '-q', '-b', `cadence/run-${id}`, worktree, 'HEAD'); const contrat = ecrireContrat(worktree, lu, a.out); // L1254 : avant e.base
  const copie = copierDeps(repo, worktree, cleLue(cadenceYaml(worktree)).valeur, cleRun(cadenceYaml(worktree))); // L1023 : porte.worktreeDeps et porte.worktreeFiles aussi, dits après la ligne de lancement ; L1116 : run.links liés
  const nommees = commandesNommees(worktree, { ...cleLue(cadenceYaml(worktree)), sansMaquette: a.sansMaquette, plan: repo }, a.demande, a.lot, pieces); // L875/t1
  const aig = ouDefaire(() => aiguiller(a.demande, worktree, pieces, a.complet, { lot: a.lot, principal: repo }), () => retirerRun({ repo, worktree, branche: `cadence/run-${id}` } as Etat)); // L1235 : refus tardif, rien ne reste
  const visible = lotVisible(worktree, a.lot), porte = commandesDeCadenceYaml(worktree, cible); // visible: true ou screen ; L1135 : les outils de porte
  const e: Etat = { id, repo, branche: `cadence/run-${id}`, cible, base: git(worktree, 'rev-parse', 'HEAD'), worktree, fichier: join(runs, `${basename(repo)}-${id}.json`),
    demande: a.demande, depot: depotPrincipal(repo), cout_usd: 0, ...champsContrat(contrat), // L1140 : un run lancé depuis un worktree compte pour le dépôt principal
    ...lecture(aig.mode, aig.pieces.map((p) => chemin(worktree, p))), taille: a.taille ?? 'fonction', modele, acces_cluster: cfg(worktree).o.prodAccess === true, registre: a.registre, ...(a.lot ? { lot: a.lot } : {}),
    ...(nommees.nommeSpec ? { spec_check: true } : {}), ...(visible ? { lot_visible: true } : {}), ...champsSansIntegration(a.sansIntegration),
    ...champsDepart(depart, plafond), ...sousTaches.champs, ...(a.journal ? { journal: a.journal } : {}), session: crypto.randomUUID(), etat: 'en-cours', detail: '', debut: new Date().toISOString() };
  const lancer = { sauver, verrouiller, rendre: () => rendreVerrou(fichierVerrou(e.fichier)), retirer: retirerRun, out: a.out, a, commandes: porte };
  const refuse = demarrerOuRefuser(e, lancer); // refusé avant la session, 0 $ ; état écrit et verrouillé avant npm ci
  if (refuse) return refuse; roleVerrou(fichierVerrou(e.fichier), 'session'); // la vérification passée, le verrou tient la session
  a.out(`cadence run ${id} : session ${modeleDit(modele, depart.raison)} en mode ${aig.mode} (${aig.raison}) dans ${worktree}${aig.migration ? ` ; cadence.yaml : ${aig.migration}` : ''}`);
  [...copie.map((l) => `cadence run ${id} : ${l}`), ...sousTaches.lignes, ...lignesRepli(`cadence run ${id}`, memoire, { sonde: a.sondeMemoire, quoi: ['session', 'porte'] })].forEach((l) => a.out(l)); // sans systemd utilisateur (macOS), le plafond non appliqué, dit une fois
  if (sales.length) a.out(`cadence run ${id} : l'arbre principal a des modifications non commitées (hors plan en attente) : ${nommerFichiers(sales)} — le run part de `
    + `${e.base.slice(0, 7)} sans elles ; les commiter sur ${cible} pendant le run est refusé pour un fichier que le run touche (L796), et un fichier que le run change aussi fera échouer l'intégration`);
  const nouveautes = consignesLotVisible(e, { sansMaquette: a.sansMaquette, maintenant: a.maintenant, regenere: () => aRegenerer(worktree) }); // L794, L875
  const demande = `${a.demande}\n\n${a.lot ? `Lot du plan : ${a.lot}. Cite-le dans chaque message de commit, selon les conventions de commit du dépôt (par exemple feat(${a.lot}): …).\n\n` : ''}${sousTaches.consigne}${nommees.texte}${nouveautes}`
    + preparerRegistre(worktree, a.registre, { demande: a.demande, lot: a.lot, run: id }) + connaissancesDuRun(e, a.out) + texteDuBrief(contrat); // la demande de l'humain seule entre au registre ; L1016 : connaissances du worktree, bornées, à la suite
  const envoye = briefEnvoye(readFileSync(aig.bras.brief, 'utf8'), a.registre, { specCheck: nommees.nommeSpec, analyse: nommees.analyse });
  const brief = avecPiecesALire(envoye.replaceAll('{{DEMANDE}}', () => demande).replaceAll('{{CLONE}}', worktree)
    .replaceAll('{{QUESTION}}', `${worktree}.question.md`).replaceAll('{{BASE}}', e.base).replaceAll('{{TAILLE}}', e.taille), e.pieces); // les pièces que le hook exige, nommées dans le brief ; {{DEMANDE}} remplacé par fonction : $' ou $& restent tels quels
  const o = { exec: a.exec, out: a.out, sansPorte: a.sansPorte, raf: a.raf, maintenant: a.maintenant, attendre: a.attendre, sondeMemoire: a.sondeMemoire };
  try { return attendreQuota(tenu(e, o, () => (session(e, brief, o, true) ? suite(e, o) : fin(e, o))), o); } finally { rendreVerrou(fichierVerrou(e.fichier)); }
}

/** Reprend un run en attente (question) ou rendu (porte rouge, conflit, sans porte) : la réponse va à la même session. */
export function repondreRun(id: string, repo: string, reponse: string, o: Opts): Etat {
  const f = fichierRun(repo, id);
  if (!existsSync(f)) throw new Error(`cadence run : run inconnu : ${id} (${f})`);
  verrouiller(lireEtat(f)); // refusé si un processus vivant joue ou attend ce run ; l'état est relu sous le verrou
  try {
    const e = lireEtat(f), coupe = vuSousVerrou(e, null, etatVu) === 'interrompu' ? 'Ta session a été interrompue (le processus du run est mort) : reprends là où tu t\'étais arrêté, dans le même dossier. ' : ''; // 3e revue de L1061 : lu sous le verrou ; avant, la reprise --fond qui le tenait encore faisait voir le run vivant
    if (e.etat === 'integre') throw new Error(`cadence run : ${id} est déjà intégré`);
    // Un run clos n'a plus sa branche ; la session partirait pour rien et réécrirait son état
    if (e.clos) throw new Error(`cadence run : ${id} est clos (--clore) le ${e.clos.date.slice(0, 10)} : sa branche est retirée, son travail archivé (cadence run --archives), rien à reprendre ; une suite : cadence run "<demande>"`);
    refusReponse(e, { out: o.out, texte: reponse, sauver, fond: Boolean(process.env.CADENCE_RUN_JOURNAL) }); // refusé au lancement, rien à reprendre ; rendu environnement-perime et toujours périmé, aucune session
    // La réponse du lead, notée avec l'état qu'elle reprend (L919, bilan du banc) ; à une porte rouge, c'est une correction ;
    // de même au plafond de coût, sans escalade
    const rouge = rougeARepondre(noterReponse(e));
    if (rouge !== undefined) ouvrirCorrection(e, rouge, o.out, true);
    reponseMaquette(e); // L875 : la réponse à une maquette soumise franchit l'étape
    e.etat = 'en-cours'; delete e.quota; sauver(e); lignesRepli(`cadence run ${id}`, plafondDuRun(e.worktree), { sonde: o.sondeMemoire, quoi: ['session', 'porte'] }).forEach((l) => o.out(l)); // un run interrompu reprend la même session (son id est dans l'état dès le lancement), même worktree ; la session reprise sans plafond le dit, comme au lancement
    return attendreQuota(tenu(e, o, () => (session(e, `${coupe}Réponse de Sylvain : ${reponse}`, o, false, sujetEnCours(e)) ? suite(e, o) : fin(e, o))), o);
  } finally { rendreVerrou(fichierVerrou(f)); }
}

/** Un run en quota attend l'heure de remise à zéro, puis reprend la même session dans le même worktree. Pendant l'attente, la branche est rendue (fin()
 * est passé) : le lead travaille ; le verrou reste à ce processus (rôle « attente ») : un --reponse est refusé. Relue à chaque tranche, un état changé
 * à la main (plus en quota, autre heure) ou un verrou qui n'est plus le sien arrête cette attente. */
function attendreQuota(e: Etat, o: Opts): Etat {
  if (o.attendre === null) return e;
  const maintenant = o.maintenant ?? (() => new Date()), attendre = o.attendre ?? dormir;
  for (let n = 0; e.etat === 'quota' && e.quota?.reprise && n < REPRISES_QUOTA_MAX; n++) {
    const reprise = e.quota.reprise, attendu = () => { const x = lireEtat(e.fichier); return x.etat === 'quota' && x.quota?.reprise === reprise && occupantRun(e.fichier)?.pid === process.pid; }; roleVerrou(fichierVerrou(e.fichier), 'attente');
    o.out(`cadence run ${e.id} : ${nomLimite(e.quota.limite)} : attente de la remise à zéro, reprise seule de la session ${e.session} après ${heureLocale(reprise)}`); // l'attente se lit au journal
    for (let reste: number; (reste = Date.parse(reprise) + MARGE_REPRISE_MS - maintenant().getTime()) > 0;) {
      attendre(Math.min(reste, TRANCHE_ATTENTE_MS));
      if (!attendu()) { o.out(`cadence run ${e.id} : repris ailleurs pendant l'attente du quota, cette attente s'arrête`); return lireEtat(e.fichier); }
    }
    o.out(`cadence run ${e.id} : quota revenu : reprise de la session ${e.session}`);
    e.etat = 'en-cours'; delete e.quota; sauver(e); roleVerrou(fichierVerrou(e.fichier), 'session');
    e = tenu(e, o, () => (session(e, REPRISE_QUOTA, o, false, sujetEnCours(e)) ? suite(e, o) : fin(e, o)));
  }
  return e;
}
