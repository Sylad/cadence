// L1167/t4 (D-66, salon étape 3) : le moteur intègre le lot dont la revue jetable (moteur-revues.ts) a rendu « conforme » : il reporte les commits de
// la branche gardée du run (jusqu'au sha relu) sur la branche courante du dépôt principal, joue les tests ciblés du lot (`cadence verify --gate --sha
// <tête> --tests …`, ceux que le lot a touchés), note la revue et clôt le lot (`raf review`, `raf done`) et commite le plan (la commande que raf done
// donne). Au salon ne monte qu'une ligne : « INTÉGRÉ <projet>:<lot> … » ou, au premier écueil (arbre modifié, conflit, test rouge, raf refusé),
// « SUITE <projet>:<lot> au lead : <cause> », ses propres commits annulés (remise à l'état d'avant, ou revert si d'autres commits sont venus après).
// L1104 : avant raf done, les cas d'éval que le lot touche (clé `evals`) sans verdict vert sont joués (`cadence eval`). Une revue « non conforme »
// récente : le code est reporté de même (tests ciblés verts), sinon laissé (« à refaire depuis main ») ; la revue est notée au plan (`raf review`),
// et la correction passe en tête du moteur (moteur-corrections.ts) — jusqu'au 3e non conforme du jour du lot : alors SUITE au lead.
// L1136 : un lot qui cite le banc sans preuve de banc à la tête (banc-preuve.ts) reste reporté, tests ciblés verts, mais ni raf review ni raf done :
// « SUITE … au lead : banc dû — … », le lead joue le banc, le note, puis note la revue et clôt.
// L1133 : les défauts hors de la fiche du lot, que la revue a mis à part, deviennent des sous-lots au plan avec la revue notée (moteur-sous-lots.ts).
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentBranch, gitRoot, PROGRAM_COMMIT_VAR, tryGit } from '../git.js';
import { planLoader, readPlanConfig } from '../plan/plan-config.js';
import { isRecurring, runOfPastPass } from '../plan/recurring.js';
import { printUncommittedPlan } from '../plan/plan-uncommitted.js';
import type { Plan } from '../plan/plan.js';
import { gateInPlace } from '../repo/repo-held.js';
import { gelActif, gelTexte } from '../repo/gel-release.js';
import { markIntegration } from '../repo/integration-moteur.js';
import { evalRefusal, filesOfCommits, readEvalEntries } from '../lot-evals.js';
import { CODE_NON_JUGEE } from '../../scripts/eval-plugin.mjs';
import { lotWork } from '../plan/audit.js';
import { bancDu } from '../plan/banc-preuve.js';
import type { Defaut } from '../../scripts/echanges-ia.mjs';
import { conforme, nonConforme } from '../../scripts/revue-cle.mjs';
import { reporterCommits } from './moteur-conflits.js';
import { revueRefaite } from './moteur-revues.js';
import { creerSousLots, horsFicheDe, resteSousLots } from './moteur-sous-lots.js';
import { raisonDuMur, type Mur } from './moteur-quota.js';
import { cleLot, ecrireEtat, journaliser, jourLocal, lireJournal, porteurIci, type EtatMoteur, type Lance } from './moteur-etat.js';
import { GIT_MAX_BUFFER } from '../../scripts/git-tampon.mjs';

/** Ce qu'une commande `raf` ou `cadence` a rendu : son code, sa sortie (stdout et stderr), `horsDelai` quand elle a été tuée au délai. */
export interface Rendu { code: number; sortie: string; horsDelai?: boolean }
/** Joue `raf` ou `cadence` (ceux de ce paquet) dans `cwd`. Remplaçable par les tests. */
export type Cli = (bin: 'raf' | 'cadence', args: string[], cwd: string, env: NodeJS.ProcessEnv) => Rendu;

/** Les tests ciblés tiennent au plus ce délai (une porte entière n'est pas jouée ici). */
const DELAI_TESTS_MS = 20 * 60_000;

const cliPaquet: Cli = (bin, args, cwd, env) => {
  const js = fileURLToPath(new URL(`../../bin/${bin}.js`, import.meta.url));
  return rendu(spawnSync(process.execPath, [js, ...args], { cwd, env, encoding: 'utf8', timeout: DELAI_TESTS_MS, maxBuffer: 64 * 1024 * 1024 }));
};

/** Le rendu d'un spawnSync ; tuée au délai (`timeout`), la commande est `horsDelai` (revue 2 de L1167/t4 : pas « rouge »). */
export const rendu = (r: SpawnSyncReturns<string>): Rendu => ({
  code: r.status ?? 1,
  sortie: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}`,
  ...((r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT' ? { horsDelai: true } : {}),
});

interface SuiviIntegrations {
  /** L'heure réelle, lue au moment d'écrire chaque événement (les tests ciblés tiennent des minutes). */
  horloge: () => Date;
  env: NodeJS.ProcessEnv;
  home: string;
  etat: EtatMoteur;
  lignes: string[];
  dirDe: (projet: string) => string;
  cli?: Cli;
  /** L1104 : une machine du moteur déclare-t-elle `corriger` ? Sans elle, une revue non conforme monte au lead. */
  corrige?: boolean;
  /** L1325 : le mur de quota au moment de l'appel ; pendant le mur, un lot dont des cas d'éval sont à jouer attend. */
  murCourant: () => Mur | null;
}

/** L1104 : au 3e non conforme du jour d'un lot, plus de correction automatique : SUITE au lead. */
const NON_CONFORMES_MAX = 3;
/** L1104 : une revue non conforme rendue il y a plus longtemps (état d'avant L1104, moteur arrêté) est laissée au lead. */
const NON_CONFORME_RECENT_MS = 12 * 3_600_000;

/** Un fichier de test qu'un lanceur de tests sait jouer seul (pas un utilitaire rangé sous test/). */
const FICHIERS_DE_TEST = [/\.(test|spec)\.[cm]?[jt]sx?$/, /_test\.(py|go)$/, /(^|\/)test_[^/]*\.py$/];

/**
 * Le passage des intégrations : chaque lot à la revue conforme, pas encore intégré, l'est (ou monte au lead) ; chaque revue non conforme rendue
 * depuis moins de 12 h est reportée et sa correction mise en tête (L1104 ; une revue rendue à 23 h 50 vue après minuit compris). Plus ancienne
 * (état d'avant L1104, moteur arrêté longtemps), elle n'est pas touchée : son code serait reporté hors de tout suivi. Un lot dont le dépôt porte une porte jouée en place (L1109) ou le gel d'une release (L1112) attend.
 * L1325 : une revue refaite depuis son verdict (`oubliee`) n'est pas intégrée, le passage qui suit la relit. Rend le nombre de lots tentés.
 */
export function integrations(p: SuiviIntegrations): number {
  reprendreIntegrations(p);
  const depuis = p.horloge().getTime() - NON_CONFORME_RECENT_MS;
  const recente = (fin: string | undefined): boolean => !!fin && Date.parse(fin) >= depuis;
  const lots = p.etat.lances.filter((x) => x.revue?.sha && x.revue.verdict && !x.integration
    && (conforme(x.revue.verdict) || (nonConforme(x.revue.verdict) && recente(x.revue.fin))));
  let tentes = 0;
  for (const l of lots) {
    // revue L1109, défaut 2 : la marque est posée avant de chercher la porte, et tenue tout le report (cherry-pick, tests ciblés, plan) ; une porte
    // en place qui part pendant ce temps la voit et ne joue pas (verify-gate.ts), au lieu de finir non probante
    const depot = l.depot ?? gitRoot(p.dirDe(l.projet)) ?? p.dirDe(l.projet);
    const rendre = markIntegration(depot, `le moteur intègre ${cleLot(l.projet, l.lot)}`);
    try {
      // L1325 : le verdict a pu être rendu des jours avant (mur de quota, porte, gel) : son fichier est relu juste avant d'agir
      if (oubliee(p, l) || attente(p, l, depot)) continue;
      integrer(p, l);
      tentes++;
    } finally {
      rendre();
    }
  }
  return tentes;
}

/**
 * L1325 : la revue a été refaite depuis le verdict rendu (`revueRefaite`) : rien n'est fait sur lui. Le code n'est pas sur la branche (pas encore
 * reporté, ou report annulé en attendant le mur) : le lot redevient « fini sans revue », le passage qui suit relit le fichier (`demarrer`).
 */
function oubliee(p: SuiviIntegrations, l: Lance): boolean {
  const ecart = revueRefaite(l);
  if (!ecart) return false;
  const rendu = l.revue!.verdict;
  for (const k of ['revue', 'attendEvals', 'attentePorte'] as const) delete l[k];
  ecrireEtat(p.home, p.etat);
  p.lignes.push(`revue de ${cleLot(l.projet, l.lot)} refaite depuis son verdict « ${rendu} » (${ecart.dit}) : rien n'est fait sur ce verdict, relue au passage qui suit`);
  return true;
}

/**
 * Ce que le lot attend dans `depot`, ou null. L1109 : une porte jouée en place (`verify.inPlace: true`) lit l'arbre principal du dépôt ; le report
 * y déplacerait HEAD (la garde laisse passer les commits d'un programme) et la rendrait non probante. L1112 : `cadence release` gèle le projet
 * (src/repo/gel-release.ts) jusqu'au push de son tag ; un report rendrait non probante la porte du commit de version. L1325 : un lot dont le
 * report a montré des cas d'éval à jouer (`attendEvals`) attend la fin du mur de quota, `cadence eval` est facturé.
 */
function obstacle(p: SuiviIntegrations, l: Lance, depot: string): { qui: string; ligne: string } | null {
  const h = gateInPlace(depot);
  if (h) {
    const qui = `${h.label} (pid ${h.pid}, depuis ${h.since})`;
    return { qui, ligne: `une porte joue en place dans ${depot} (${qui}) — intégré au passage qui suit sa fin` };
  }
  const g = gelActif(depot, p.horloge());
  if (!g) {
    const mur = l.attendEvals ? p.murCourant() : null;
    return mur && { qui: `quota ${mur.jusqua}`, ligne: `cas d'éval du lot à jouer, ${raisonDuMur(mur, p.horloge())} — intégré au passage qui suit` };
  }
  if (!g.gel) return { qui: `gel à la main ${g.fichier}`, ligne: `${gelTexte(null)} (${g.fichier}) gèle ${depot} — intégré au passage qui suit son retrait` };
  const qui = `${g.gel.label} (pid ${g.gel.pid}, depuis ${g.gel.since})`;
  return { qui, ligne: `${gelTexte(g.gel)} gèle ${depot} — intégré au passage qui suit le push du tag v${g.gel.version} (gel : ${g.fichier}, à retirer si la release est abandonnée)` };
}

/** Le lot attend le passage suivant, sans geste ; l'attente est dite une fois par porte, par gel ou par mur. */
function attente(p: SuiviIntegrations, l: Lance, depot: string): boolean {
  const o = obstacle(p, l, depot);
  if (!o) {
    if (l.attentePorte) {
      delete l.attentePorte;
      ecrireEtat(p.home, p.etat);
    }
    return false;
  }
  if (l.attentePorte !== o.qui) {
    l.attentePorte = o.qui;
    ecrireEtat(p.home, p.etat);
    p.lignes.push(`ATTENTE ${cleLot(l.projet, l.lot)} : ${o.ligne}`);
  }
  return true;
}

/** Les revues non conformes du lot rendues le jour `jour` (heure locale), d'après le journal du moteur (celle qui vient d'être rendue comprise). */
function nonConformesDuJour(home: string, l: Pick<Lance, 'projet' | 'lot'>, jour: string): number {
  return lireJournal(home)
    .filter((e) => e.type === 'revue' && e.projet === l.projet && e.lot === l.lot && nonConforme(e.cause ?? '') && jourLocal(e.a) === jour).length;
}

/**
 * Revue 2 de L1167/t4 : une intégration restée « en cours » dans l'état est celle d'un passage mort (ce passage tient le verrou) : la branche
 * porte peut-être les commits du lot, rien n'est retenté, SUITE au lead.
 */
function reprendreIntegrations(p: SuiviIntegrations): void {
  for (const l of p.etat.lances.filter((x) => x.enIntegration)) {
    delete l.enIntegration;
    if (l.integration) continue;
    const depot = l.depot ?? gitRoot(p.dirDe(l.projet)) ?? p.dirDe(l.projet);
    const reste = l.revue?.sha ? resteSousLots({ depot, lot: l.lot, sha: l.revue.sha, horsFiche: horsFicheDe(l.revue.fichier), env: p.env }) : '';
    noter(p, l, { suite: `intégration interrompue, main contient peut-être les commits de ${l.lot}${reste}` });
  }
}

function integrer(p: SuiviIntegrations, l: Lance): void {
  const depot = l.depot ?? gitRoot(p.dirDe(l.projet)) ?? p.dirDe(l.projet);
  // marquée en cours avant tout geste : un passage tué pendant le report laisse la marque au suivant
  l.enIntegration = porteurIci();
  delete l.attendEvals;
  ecrireEtat(p.home, p.etat);
  const verdict = conforme(l.revue!.verdict!) ? 'conforme' : 'non conforme';
  const r = reporterEtDire({ depot, lot: l.lot, sha: l.revue!.sha!, fichier: l.revue!.fichier, horsFiche: horsFicheDe(l.revue!.fichier), env: p.env, cli: p.cli ?? cliPaquet, verdict, lance: l.a,
    mur: () => {
      const mur = p.murCourant();
      return mur && raisonDuMur(mur, p.horloge());
    } });
  delete l.enIntegration;
  if ('attendEvals' in r) {
    // L1325 : la branche est à son état d'avant et rien n'est noté : le lot est repris au passage qui suit la fin du mur
    l.attendEvals = true;
    ecrireEtat(p.home, p.etat);
    attente(p, l, depot);
    return;
  }
  if (verdict === 'conforme' || 'suite' in r) return noter(p, l, r);
  corriger(p, l, r);
}

/**
 * L1104 : la suite d'une revue non conforme, son code reporté (ou à refaire) et la revue notée au plan : la correction passe en tête du moteur,
 * sauf au 3e non conforme du jour du lot, ou sans machine qui déclare `corriger` : alors SUITE au lead.
 */
function corriger(p: SuiviIntegrations, l: Lance, r: { sha: string; dit: string; refaire?: boolean }): void {
  const a = p.horloge().toISOString(), lot = cleLot(l.projet, l.lot);
  // compté au jour de la revue (pas de l'intégration, qui peut venir après minuit)
  const n = Math.max(1, nonConformesDuJour(p.home, l, jourLocal(l.revue!.fin ?? a)));
  l.integration = { a, sha: r.sha };
  const arret = n >= NON_CONFORMES_MAX ? `${n}e non conforme du jour : plus de correction automatique` : !p.corrige ? 'aucune machine du moteur ne déclare corriger' : null;
  if (arret) {
    l.integration.suite = `${arret} ; ${r.dit}`;
    journaliser(p.home, { a, type: 'suite', projet: l.projet, lot: l.lot, cause: l.integration.suite });
    p.lignes.push(`SUITE ${lot} au lead : ${l.integration.suite}`);
  } else {
    l.correction = { a, n, refaire: !!r.refaire, fichier: l.revue!.fichier };
    // la correction se lance de nouveau : les refus d'avant (lancement du lot neuf) ne comptent pas contre elle
    delete p.etat.refus[lot];
    const cause = `en tête du moteur (non conforme n° ${n} du jour${r.refaire ? ', à refaire depuis la branche courante' : ''}) ; ${r.dit}`;
    journaliser(p.home, { a, type: 'correction', projet: l.projet, lot: l.lot, cause, fichier: l.revue!.fichier });
    p.lignes.push(`CORRECTION ${lot} : ${cause}`);
  }
  ecrireEtat(p.home, p.etat);
}

/** Note l'issue d'une intégration dans l'état, au journal et au salon, à l'heure réelle de l'écriture. */
function noter(p: SuiviIntegrations, l: Lance, r: Issue): void {
  const a = p.horloge().toISOString(), lot = cleLot(l.projet, l.lot);
  if ('suite' in r) {
    // L1136 : « banc dû », le code reste reporté (sha) et le lot ouvert au plan
    l.integration = { a, suite: r.suite, ...(r.sha ? { sha: r.sha } : {}) };
    // L1363 : lu par cadence inquisition ; un code reporté et gardé (sha) n'est pas un refus d'intégration
    journaliser(p.home, { a, type: 'suite', projet: l.projet, dossier: resolve(p.dirDe(l.projet)), lot: l.lot, cause: r.suite, ...(r.sha ? {} : { refus: 'integration' as const }) });
    p.lignes.push(`SUITE ${lot} au lead : ${r.suite}`);
  } else {
    l.integration = { a, sha: r.sha };
    journaliser(p.home, { a, type: 'integre', projet: l.projet, lot: l.lot, cause: r.dit });
    p.lignes.push(`INTÉGRÉ ${lot} : ${r.dit}`);
  }
  ecrireEtat(p.home, p.etat);
}

const court = (sha: string): string => sha.slice(0, 9);
/** La dernière ligne non vide d'une sortie, pour la cause d'une suite. */
const derniere = (s: string): string => s.trim().split('\n').filter((x) => x.trim()).at(-1)?.trim() ?? '';
/**
 * La cause d'un refus de raf (L1251) : un refus écrit sur plusieurs lignes — son en-tête « raf: … : », puis ses lignes en retrait (une par
 * écart, la dernière son remède) — se résume à son en-tête ; tout autre refus, à sa dernière ligne.
 */
function causeDuRefus(sortie: string): string {
  const lignes = sortie.trimEnd().split('\n').filter((x) => x.trim());
  const tete = lignes.map((x) => !/^\s/.test(x)).lastIndexOf(true);
  if (tete < 0 || tete === lignes.length - 1) return derniere(sortie);
  return lignes[tete]!.trim().replace(/:$/, '').trimEnd();
}

interface Report {
  depot: string; lot: string; sha: string; fichier: string; env: NodeJS.ProcessEnv; cli: Cli; plan?: string;
  /** L'heure du lancement (ISO) : d'un passage clos d'un lot récurrent, rien n'est reporté (L1290). */
  lance: string;
  /** Ce que `raf done` fait du plan, en clair : un lot récurrent clôt un passage et revient à todo (L1290). */
  clos?: string;
  /** L1104 : la revue reportée ; « non conforme » : pas de raf done, et un report impossible (conflit, test rouge) laisse le lot à refaire. */
  verdict: 'conforme' | 'non conforme';
  /** L1325 : la raison du mur de quota en vigueur à l'appel, null sans mur ; `evalsRetenues` : elle a retenu une éval de ce report. */
  mur: () => string | null;
  evalsRetenues?: boolean;
  /** L1133 : les défauts hors fiche de la revue, lus avec le verdict ; `refusSousLot` : pourquoi raf n'a pas pris l'un d'eux. */
  horsFiche: Defaut[];
  refusSousLot?: string;
}
/** `refaire` (non conforme) : le code n'est pas sur la branche courante, la correction refait le lot depuis elle. */
type Issue = { sha: string; dit: string; refaire?: boolean } | { suite: string; sha?: string };

/** Joue `args` (git ou sh) dans le dépôt, commit marqué programme de cadence ; rend la cause d'un échec, null s'il réussit. */
function jouer(r: Report, cmd: string, args: string[]): string | null {
  const c = spawnSync(cmd, args, { cwd: r.depot, env: { ...r.env, [PROGRAM_COMMIT_VAR]: '1' }, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER });
  return c.status === 0 ? null : derniere(`${c.stdout ?? ''}${c.stderr ?? ''}`) || `code ${c.status}`;
}

/** Le statut au plan de `ref` (`L3` ou `L3/t1`), undefined s'il n'y est pas. */
export function statutAuPlan(plan: Plan, ref: string): string | undefined {
  const [id, tache] = ref.split('/');
  const lot = plan.lots().find((x) => x.id === id);
  return tache ? lot?.tasks.find((t) => t.id === tache)?.status : lot?.status;
}

/** Pourquoi le plan ne laisse rien reporter du lot : il est clos, ou le passage relu l'est déjà (lot récurrent, L1290) ; null : le report peut se faire. */
function closAuPlan(plan: Plan, r: Report): string | null {
  const statut = statutAuPlan(plan, r.lot);
  if (statut === 'done' || statut === 'dropped') return `${r.lot} déjà ${statut} au plan : rien reporté`;
  const lot = plan.lots().find((x) => x.id === r.lot.split('/')[0]);
  if (runOfPastPass(lot, r.lance)) return `${r.lot} : passage déjà clos au plan : rien reporté`;
  r.clos = lot && isRecurring(lot) && !r.lot.includes('/') ? 'passage clos au plan' : 'plan à done';
  return null;
}

/** `reporter`, puis, quelle que soit l'issue, les défauts hors fiche qui ne sont pas au plan (L1133). Un lot qui attend est repris en entier. */
function reporterEtDire(r: Report): Issue | { attendEvals: true } {
  const i = reporter(r);
  if ('attendEvals' in i) return i;
  const reste = resteSousLots(r);
  return 'suite' in i ? { ...i, suite: `${i.suite}${reste}` } : { ...i, dit: `${i.dit}${reste}` };
}

/**
 * Le report sur la branche courante du dépôt des commits de la branche relue jusqu'à `sha`, puis tests ciblés, raf review, raf done et commit du plan.
 * Refusé avant tout geste : HEAD détachée, plan non commité, lot déjà done, arbre suivi modifié. Au premier écueil, seuls les commits de
 * l'intégration sont annulés (`annuler`) et la cause est rendue.
 */
function reporter(r: Report): Issue | { attendEvals: true } {
  const { depot, sha } = r;
  const branche = currentBranch(depot);
  if (!branche) return { suite: `${depot} en HEAD détachée : rien reporté` };
  let plan: Plan;
  try {
    plan = planLoader(depot)();
  } catch (e) {
    return { suite: `plan de ${depot} illisible (${(e as Error).message}) : rien reporté` };
  }
  const fichierPlan = relative(depot, plan.path).split('\\').join('/');
  if (tryGit(depot, ['status', '--porcelain', '--', fichierPlan]) !== '') return { suite: `plan ${fichierPlan} non commité : rien reporté` };
  const clos = closAuPlan(plan, r);
  if (clos) return { suite: clos };
  r.plan = plan.path;
  if (tryGit(depot, ['status', '--porcelain', '--untracked-files=no']) !== '') return { suite: `arbre de ${depot} modifié (ou illisible) : rien reporté` };
  const avant = tryGit(depot, ['rev-parse', 'HEAD'])!;
  const base = tryGit(depot, ['merge-base', avant, sha]);
  if (!base) return { suite: `${court(sha)} sans ancêtre commun avec ${branche} : rien reporté` };
  // les commits de la branche relue absents de la branche courante (un commit déjà repris à l'identique est sauté)
  const commits = (tryGit(depot, ['rev-list', '--reverse', '--no-merges', '--right-only', '--cherry-pick', `${avant}...${sha}`]) ?? '').split('\n').filter(Boolean);
  // revue 1 de L1104 : un conflit sur un fichier que le projet sait fusionner (clé conflicts) est réglé par sa commande
  const { echec, regles } = reporterCommits(r, commits);
  if (echec) {
    // --abort rend HEAD d'avant le report sans toucher aux modifications d'autrui (reset --merge)
    tryGit(depot, ['cherry-pick', '--abort']);
    if (tryGit(depot, ['rev-parse', 'HEAD']) !== avant) return { suite: `report de ${court(sha)} sur ${branche} en échec (${echec}), ${branche} NON remise à ${court(avant)}` };
    const cause = `report de ${commits.length} commit(s) de ${court(sha)} sur ${branche} en échec (${echec}) ; ${branche} remise à ${court(avant)}`;
    return r.verdict === 'conforme' ? { suite: cause } : aRefaire(r, branche, cause);
  }
  const tete = tryGit(depot, ['rev-parse', 'HEAD'])!;
  // compté sur la branche : un commit que la résolution d'un conflit a vidé n'est pas reporté
  const n = Number(tryGit(depot, ['rev-list', '--count', `${avant}..${tete}`]) ?? commits.length);
  if (r.verdict === 'non conforme') return avecConflits(reportNonConforme(r, { branche, base, avant, tete, n }), regles);
  const suite = apresReport(r, branche, base, tete);
  if (typeof suite !== 'string') return avecConflits(issueReportee(suite, `${n} commit(s) reporté(s) sur ${branche}`), regles);
  return issueAnnulee(r, suite, { branche, avant, tete });
}

/**
 * Les commits du lot annulés après `suite` : elle monte au lead ; L1325 : une éval retenue par le mur fait attendre le lot, seulement si la branche
 * est rendue à `avant` (des commits annulés par revert seraient sautés par le report suivant, `--cherry-pick`).
 */
function issueAnnulee(r: Report, suite: string, o: { branche: string; avant: string; tete: string }): { suite: string } | { attendEvals: true } {
  const annule = annuler(r, o.branche, o.avant, o.tete);
  if (r.evalsRetenues && tryGit(r.depot, ['rev-parse', 'HEAD']) === o.avant) return { attendEvals: true };
  return { suite: `${suite} ; ${annule.dit}` };
}

/** Revue 1 de L1104 : l'issue d'un report dont le code est resté sur la branche dit les conflits que le résolveur du projet a réglés. */
function avecConflits(i: Issue, regles: string[]): Issue {
  if (!regles.length || !('dit' in i) || i.refaire) return i;
  return { ...i, dit: `${i.dit} ; conflit de ${regles.join(', ')} réglé (clé conflicts)` };
}

/** L'issue d'un report gardé : intégré (`dit`), ou L1136 « banc dû » au lead, le code reporté (`banc`). */
function issueReportee(r: { sha: string; dit: string } | { sha: string; banc: string }, reporte: string): Issue {
  return 'banc' in r ? { sha: r.sha, suite: `banc dû — ${reporte} ${r.banc}` } : { sha: r.sha, dit: `${reporte} ${r.dit}` };
}

/**
 * L1104 : le code d'une revue non conforme reporté sur la branche courante : les tests ciblés verts, il y reste et la revue est notée au plan ;
 * rouges ou injouables, ses commits sont annulés et le lot est à refaire depuis la branche (annulation impossible : SUITE au lead).
 */
function reportNonConforme(r: Report, o: { branche: string; base: string; avant: string; tete: string; n: number }): Issue {
  const { branche, base, avant, tete, n } = o;
  const t = testsCibles(r, base, tete);
  if (t.rouge) {
    const annule = annuler(r, branche, avant, tete);
    if (!annule.ok) return { suite: `${t.rouge} ; ${annule.dit}` };
    return aRefaire(r, branche, `${t.rouge} ; ${annule.dit}`);
  }
  const verdict = `non conforme : revue auto ${court(r.sha)} (${relative(dirname(r.depot), r.fichier)}), reporté sur ${branche} ${court(tete)}`;
  return { sha: tryGit(r.depot, ['rev-parse', 'HEAD'])!, dit: `${n} commit(s) reporté(s) sur ${branche} ${court(tete)}, ${t.dit}, ${noterRevue(r, verdict)}` };
}

/** L1104 : le code non reporté (conflit, tests rouges) : la revue est notée au plan, le lot est à refaire depuis la branche courante. */
function aRefaire(r: Report, branche: string, cause: string): Issue {
  const verdict = `non conforme : revue auto ${court(r.sha)} (${relative(dirname(r.depot), r.fichier)}), non reporté sur ${branche} : à refaire`;
  return { sha: tryGit(r.depot, ['rev-parse', 'HEAD'])!, dit: `${cause}, ${noterRevue(r, verdict)}`, refaire: true };
}

/**
 * L1104 : `raf review <lot> "<verdict>"` et le commit du plan qu'il donne ; rend ce qui a été fait. Refusé, ou le plan modifié par un autre pendant
 * l'intégration : le plan est laissé tel qu'avant, le code reporté reste (la revue est dans son fichier, la correction se lance quand même).
 */
function noterRevue(r: Report, verdict: string): string {
  const modifie = planModifie(r);
  if (modifie) return `revue non notée au plan (${modifie})`;
  const g = gardePlan(r);
  const sous = creerSousLots(r);
  const rv = r.cli('raf', ['review', r.lot.split('/')[0]!, verdict], r.depot, r.env);
  if (rv.code !== 0) return `revue non notée au plan (${g.remettre(`raf review refusé : ${derniere(rv.sortie)}`)})`;
  const commande = commandeDuPlan(rv.sortie);
  const refus = commande ? jouer(r, 'sh', ['-c', commande]) : null;
  if (refus) return `revue non notée au plan (${g.remettre(`commit du plan refusé : ${refus}`)})`;
  return `${commande ? `revue notée au plan, commitée ${court(tryGit(r.depot, ['rev-parse', 'HEAD'])!)}` : 'revue notée au plan sans commit'}${sous}`;
}

/**
 * Annule les commits de l'intégration (`avant..tete`), jamais ceux d'un autre ni ses modifications non commitées : HEAD encore à `tete`,
 * la branche revient à `avant` par `reset --keep` (refusé plutôt que d'écraser une modification locale) ; un commit venu après (un `plan:`
 * du lead pendant les tests), les commits du lot sont annulés par revert. Rend ce qui a été fait, pour la ligne SUITE.
 */
function annuler(r: Report, branche: string, avant: string, tete: string): { dit: string; ok: boolean } {
  const { depot } = r;
  if (avant === tete) return { dit: `${branche} inchangée`, ok: true };
  if (tryGit(depot, ['rev-parse', 'HEAD']) === tete) {
    const refus = jouer(r, 'git', ['reset', '-q', '--keep', avant]);
    return refus ? { dit: `${branche} NON remise à ${court(avant)} (${refus})`, ok: false } : { dit: `${branche} remise à ${court(avant)}`, ok: true };
  }
  const refus = jouer(r, 'git', ['revert', '--no-edit', `${avant}..${tete}`]);
  if (!refus) return { dit: `commits du lot annulés par revert sur ${branche} (commits venus après gardés)`, ok: true };
  tryGit(depot, ['revert', '--abort']);
  return { dit: `commits du lot NON annulés sur ${branche} (revert en échec : ${refus})`, ok: false };
}

/** Les tests ciblés du lot (les fichiers de test qu'il touche entre `base` et le sha relu), joués à `tete` : `rouge` dit pourquoi ils ne passent pas. */
function testsCibles(r: Report, base: string, tete: string): { rouge?: string; dit: string } {
  const tests = (tryGit(r.depot, ['-c', 'core.quotepath=off', 'diff', '--name-only', '--diff-filter=d', base, r.sha]) ?? '').split('\n')
    .filter((f) => FICHIERS_DE_TEST.some((x) => x.test(f)));
  if (!tests.length) return { dit: 'aucun test ciblé touché' };
  const t = r.cli('cadence', ['verify', '--gate', '--sha', tete, '--tests', tests.join(',')], r.depot, r.env);
  if (t.code !== 0) return { rouge: `tests ciblés ${etatDesTests(t)} (${derniere(t.sortie)})`, dit: '' };
  return { dit: `${tests.length} test(s) ciblé(s) verts` };
}

/**
 * L1104 : les cas d'éval du plugin que le lot touche (clé `evals` du dépôt) sans verdict vert pour le contenu de la tête sont joués (`cadence eval
 * <lot>`, facturé ; jamais pendant un mur de quota, L1325) avant raf done, qui les exige ; rend pourquoi le lot ne peut pas être clos, null quand rien ne manque.
 */
function evalsExigees(r: Report, base: string): string | null {
  let entries: ReturnType<typeof readEvalEntries>;
  try {
    entries = readEvalEntries(join(r.depot, 'cadence.yaml'));
  } catch (e) {
    return `clé evals illisible (${(e as Error).message})`;
  }
  if (!entries.length) return null;
  const id = r.lot.split('/')[0]!;
  // revue 1 de L1104 : comme raf done, tous les commits du lot sur la branche (une 1re passe déjà reportée comprise), pas le seul report
  let duLot: string[];
  try {
    duLot = filesOfCommits(r.depot, lotWork(planLoader(r.depot)(), r.depot, id).map((w) => w.sha));
  } catch (e) {
    return `commits de ${id} illisibles (${(e as Error).message})`;
  }
  const fichiers = [...new Set([...(tryGit(r.depot, ['-c', 'core.quotepath=off', 'diff', '--name-only', base, r.sha]) ?? '').split('\n').filter(Boolean), ...duLot])];
  if (!evalRefusal(r.depot, entries, id, fichiers)) return null;
  const mur = r.mur();
  if (mur) {
    r.evalsRetenues = true;
    return `cas d'éval non joués (${mur})`;
  }
  const e = r.cli('cadence', ['eval', id], r.depot, r.env);
  if (e.code !== 0) return `cas d'éval ${raisonEval(e)} (${derniere(e.sortie)})`;
  // relu après le jeu : un cas joué vert mais sur un autre contenu (fichier changé pendant) n'est pas un verdict pour la tête
  return evalRefusal(r.depot, entries, id, fichiers) ? `cas d'éval sans verdict vert pour la tête après cadence eval ${id}` : null;
}

/** Pourquoi `cadence eval` n'a pas rendu vert ; code 3 (L1287) : non jugée, le lot n'est pas en cause. */
const raisonEval = (e: Rendu): string => (e.horsDelai ? 'hors délai' : e.code === CODE_NON_JUGEE ? 'non jugée' : 'rouges ou non joués');

/** Le plan tel qu'avant raf : `remettre` le rend à l'octet près et remet les fichiers que raf a modifiés (pas ceux qu'un autre modifiait déjà). */
function gardePlan(r: Report): { remettre: (cause: string) => string } {
  const copie = readFileSync(r.plan!);
  const sales = (): string[] => (tryGit(r.depot, ['-c', 'core.quotepath=off', 'diff', '--name-only', 'HEAD']) ?? '').split('\n').filter(Boolean);
  const dejaSales = new Set(sales());
  return {
    remettre: (cause) => {
      const nos = sales().filter((f) => !dejaSales.has(f));
      if (nos.length) tryGit(r.depot, ['checkout', 'HEAD', '--', ...nos]);
      writeFileSync(r.plan!, copie);
      return cause;
    },
  };
}

/**
 * Après le report : tests ciblés, raf review (sur le lot parent d'une sous-tâche, raf refuse la sienne), raf done, commit du plan. Rend la cause
 * d'un échec ; les fichiers que raf a modifiés sans commit sont alors remis (ceux qu'un autre modifiait déjà avant raf restent).
 */
function apresReport(r: Report, branche: string, base: string, tete: string): string | { sha: string; dit: string } | { sha: string; banc: string } {
  const { depot, lot, sha, env, cli } = r;
  const t = testsCibles(r, base, tete);
  if (t.rouge) return t.rouge;
  const evals = evalsExigees(r, base);
  if (evals) return evals;
  const modifie = planModifie(r);
  if (modifie) return modifie;
  const verdict = `conforme : revue auto ${court(sha)} (${relative(dirname(depot), r.fichier)}), reporté sur ${branche} ${court(tete)}`;
  const banc = bancALaTete(r);
  if (banc) {
    const id = lot.split('/')[0]!;
    return { sha: tete, banc: `${court(tete)}, ${t.dit}, plan non touché ; ${banc} ; puis raf review ${id} "${verdict}" et raf done ${id}` };
  }
  // le contenu exact du plan avant raf, remis tel quel au moindre échec
  const { remettre } = gardePlan(r);
  const sous = creerSousLots(r);
  const rv = cli('raf', ['review', lot.split('/')[0]!, verdict], depot, env);
  if (rv.code !== 0) return remettre(`raf review refusé (${derniere(rv.sortie)})`);
  const done = cli('raf', ['done', lot], depot, env);
  if (done.code !== 0) return remettre(`raf done refusé (${causeDuRefus(done.sortie)})`);
  // la commande de commit que raf done donne (plan, archive, fichiers dérivés, plan.regenerate), jouée telle quelle ; raf done d'une
  // sous-tâche ne la donne pas : la même, calculée ici
  const commande = commandeDuPlan(done.sortie) ?? (lot.includes('/') ? commandeDuPlan(commandeSousTache(depot, lot)) : undefined);
  const refus = commande ? jouer(r, 'sh', ['-c', commande]) : null;
  if (refus) return remettre(`commit du plan refusé (${refus})`);
  const fin = tryGit(depot, ['rev-parse', 'HEAD'])!;
  return { sha: fin, dit: `${court(tete)}, ${t.dit}, ${r.clos ?? 'plan à done'} ${commande ? `commité ${court(fin)}` : 'sans commit'}${sous}` };
}

/**
 * L1136 : le lot (pas une sous-tâche : raf done du lot parent tient la garde) cite le banc sans preuve à la tête reportée (une preuve notée sur la
 * branche du run ne vaut que si le report a gardé le même commit) : rend ce que dit `bancDu`, lu sur le plan commité de la branche courante.
 */
function bancALaTete(r: Report): string | null {
  if (r.lot.includes('/')) return null;
  try {
    return bancDu(planLoader(r.depot)(), r.depot, r.lot);
  } catch (e) {
    return `preuve de banc illisible (${(e as Error).message})`;
  }
}

const etatDesTests = (t: Rendu): string => {
  if (t.horsDelai) return 'hors délai';
  return t.code === 1 ? 'rouges' : 'non joués';
};

/** Revue 2 : le plan modifié pendant les tests (note du lead non commitée) n'est ni touché par raf ni commité avec « plan: … terminé ». */
function planModifie(r: Report): string | null {
  const fichierPlan = relative(r.depot, r.plan!).split('\\').join('/');
  return tryGit(r.depot, ['status', '--porcelain', '--', fichierPlan]) === '' ? null : `plan ${fichierPlan} modifié pendant l'intégration, laissé tel quel`;
}

/** La commande de commit du plan dans une sortie de raf (la dernière). */
const commandeDuPlan = (sortie: string): string | undefined => sortie.split('\n').filter((x) => /^\s+(\(.*\) && )?git add -- /.test(x)).at(-1)?.trim();

/** Ce que raf done dirait pour commiter le plan après la clôture d'une sous-tâche (raf ne le dit que pour un lot). */
function commandeSousTache(depot: string, lot: string): string {
  const lignes: string[] = [];
  try {
    printUncommittedPlan((x) => lignes.push(x), planLoader(depot)(), depot, lot, readPlanConfig(join(depot, 'cadence.yaml'), depot)?.commit);
  } catch {
    // plan illisible : rien à commiter d'ici, la ligne INTÉGRÉ dit « sans commit »
  }
  return lignes.join('\n');
}
