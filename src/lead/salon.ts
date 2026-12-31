// L1167 (D-66) : le salon du lead. Avec `lead.salon: on`, la session du lead ne fait que discuter, décider et trancher ; `cadence lead tour --court`
// lui donne en 30 lignes au plus ce qui attend une décision : les ⚠ de l'en-tête perf, les questions des runs en attente, les lignes « au lead »
// du moteur (L1081) que le lead n'a pas dites lues (`--lu <rang>`), et les créneaux — rien d'autre. Le tour complet reste `cadence lead tour`.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { cleLot, lireEtat, lireJournal, moteurConnu, type Demandeur } from './moteur-etat.js';
import { closAuPlan } from '../../scripts/lot-du-plan.mjs';
import { depuisSonDossier } from '../registre/reprise.js';
import { lecteurDePlans, type LotsDuPlan } from '../salle/salle-tranche.js';
import type { RunSalle } from '../salle/salle-types.js';

/** Le plafond du tour court, toutes lignes comprises (D-66 : un tour de 15 k jetons relu à chaque appel du salon). */
export const TOUR_COURT_MAX = 30;

type Evenement = ReturnType<typeof lireJournal>[number];

/** Les événements du journal du moteur qui s'adressent au lead : trou signalé, lot fini, revue rendue (L1167/t2), lot intégré ou suite (L1167/t4), correction en tête (L1104), lancement refusé ou douteux, récupération en échec. */
const AU_LEAD = new Set<Evenement['type']>(['signal', 'fini', 'revue', 'integre', 'suite', 'correction', 'refus', 'douteux']);
function auLead(e: Evenement): boolean {
  return AU_LEAD.has(e.type) || (e.type === 'recupere' && e.cause !== undefined);
}

const hhmm = (a: string): string => `${a.slice(11, 16)} UTC`;
const lotDe = (e: { projet?: string; lot?: string }): string => `${e.projet ?? '?'}${e.lot ? `:${e.lot}` : ''}`;

/** Le début de la ligne d'une intégration (L1167/t4) : lot intégré, ou rendu au lead. */
const INTEGRATION: Partial<Record<Evenement['type'], (lot: string) => string>> = {
  integre: (l) => `INTÉGRÉ ${l}`, suite: (l) => `SUITE ${l} au lead`, correction: (l) => `CORRECTION ${l}`,
};

/** La ligne d'un événement « au lead ». */
function ligneMoteur(e: Evenement): string {
  const sur = e.machine ? ` sur ${e.machine}` : '';
  if (e.type === 'signal') return `moteur ${hhmm(e.a)} : ⚠ trou de ${e.minutes ?? '?'} min${sur} : ${e.cause ?? '?'}`;
  if (e.type === 'revue') return `REVUE ${lotDe(e)} : ${e.cause ?? '?'} → ${e.fichier ?? '?'}`;
  const integration = INTEGRATION[e.type];
  if (integration) return `${integration(lotDe(e))} : ${e.cause ?? '?'}`;
  if (e.type === 'fini') return `moteur ${hhmm(e.a)} : FINI ${lotDe(e)}${sur}${e.run ? ` (run ${e.run})` : ''}`;
  if (e.type === 'recupere') return `moteur ${hhmm(e.a)} : ⚠ récupération de ${lotDe(e)}${sur} en échec : ${e.cause}`;
  return `moteur ${hhmm(e.a)} : ${e.type === 'refus' ? 'lancement refusé' : 'lancement douteux'} ${lotDe(e)}${sur} : ${e.cause ?? '?'}`;
}

const fichierSalon = (home: string): string => join(home, 'salon.json');

/** Le nombre de lignes du journal du moteur que le lead a dites lues (`--lu`) ; 0 sans `--lu` précédent ou fichier illisible. */
export function lignesVues(home: string): number {
  try {
    const n = (JSON.parse(readFileSync(fichierSalon(home), 'utf8')) as { journalVu?: unknown }).journalVu;
    return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Retient jusqu'où le journal a été lu, sur `--lu` seulement : une lecture ne consomme rien (écriture d'un coup, comme l'état du moteur). */
export function retenirVues(home: string, n: number, now: Date): void {
  mkdirSync(home, { recursive: true });
  const tmp = `${fichierSalon(home)}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ journalVu: n, a: now.toISOString() })}\n`);
  renameSync(tmp, fichierSalon(home));
}

/**
 * Les lignes « au lead » du journal du moteur écrites après la ligne `vues`, chacune avec le rang de la ligne du journal qui la suit (ce que le
 * tour retient quand il la montre). Un journal plus court que `vues` (remplacé, vidé) se relit depuis le début.
 */
export function moteurDepuis(home: string, vues: number): { ligne: string; rang: number }[] {
  if (!moteurConnu(home)) return [];
  const journal = lireJournal(home);
  const depuis = vues > journal.length ? 0 : vues;
  return journal.flatMap((e, i) => (i >= depuis && auLead(e) ? [{ ligne: ligneMoteur(e), rang: i + 1 }] : []));
}

/** Le dernier événement d'une question du moteur, d'après le journal (la clé `question:projet:lot` ou `refus:projet:lot` de l'état). */
function evenementQuestion(journal: Evenement[], cle: string): Evenement | undefined {
  const lot = cle.slice(cle.indexOf(':') + 1);
  const refus = cle.startsWith('refus:');
  return journal.filter((e) => e.type === 'question' && cleLot(e.projet ?? '', e.lot ?? '') === lot && (e.cause ?? '').startsWith('lancement refusé') === refus)
    .at(-1);
}

/** Un chemin pour `sh` : tel quel s'il n'a que des signes sûrs, entre apostrophes sinon. */
const pourSh = (p: string): string => (/^[\w./@%+=:,-]+$/.test(p) ? p : `'${p.replaceAll("'", "'\\''")}'`);

/**
 * La commande qui répond à un run, jouable depuis `parent` (le dossier du salon) : `cadence run --reponse` cherche le run du dépôt du dossier
 * courant, la commande y entre d'abord (`cd alpha && …`) quand le dépôt n'est pas `parent` lui-même ; un worktree retiré est d'abord recréé (L1139).
 */
function geste(r: RunSalle, parent: string, g = r.reprendre ?? `cadence run --reponse ${r.id} "…"`): string {
  if (r.depot && r.depotPrincipal && !existsSync(r.depot) && g.startsWith('cadence ')) return depuisSonDossier({ repo: r.depot, depot: r.depotPrincipal }, g);
  const rel = r.depot ? relative(parent, r.depot) : '';
  return rel && g.startsWith('cadence ') ? `cd ${pourSh(rel)} && ${g}` : g;
}

/** Les lignes du tour : les questions ouvertes, et celles dont le lot (ou la sous-tâche) est clos au plan (L1242), qui n'attendent plus de réponse. */
interface Questions { ouvertes: string[]; perimees: string[] }

/** « lot clos » ou « tâche close » quand le plan du dossier `depot` clôt `lot` ; null : ouvert, absent du plan, ou plan illisible — la question reste ouverte. */
function closDans(lire: (dir: string) => LotsDuPlan | null, depot: string | undefined, lot: string | undefined): string | null {
  const lots = depot && lot ? lire(depot) : null;
  const clos = lots && closAuPlan((id) => lots.get(id), lot!);
  if (!clos) return null;
  return clos.startsWith('lot ') ? 'lot clos' : 'tâche close';
}

/** Le dossier du projet `nom` parmi ceux du tour ; deux dossiers du même nom ne tranchent rien. */
function depotDe(projets: string[], nom: string | undefined): string | undefined {
  const depots = projets.filter((d) => basename(d) === nom);
  return depots.length === 1 ? depots[0] : undefined;
}

/** La ligne d'un run de cette machine qui attend ; `clos` : ce que `closDans` dit de son lot. */
function questionDuRun(q: Questions, r: RunSalle, parent: string, clos: string | null): void {
  if (clos) q.perimees.push(`question périmée : ${clos}, ${lotDe(r)} (run ${r.id}) — ${geste(r, parent, `cadence run --clore ${r.id}`)}`);
  else q.ouvertes.push(`question ${lotDe(r)} (run ${r.id}, ${r.raison})${r.question ? ` : ${r.question}` : ''} — ${geste(r, parent)}`);
}

/**
 * La ligne d'une question que le moteur a relevée : son run se clôt sur sa machine. `qui` : les runs qui la posent au dernier passage (champ
 * `demandeurs` de l'état, L1138) — le journal garde la machine du premier run qui l'a posée, pas celle du run à clore ; sans ce champ (état
 * écrit avant L1138, refus de lancement), la machine n'est pas connue et la ligne le dit.
 */
function questionDuMoteur(q: Questions, lot: string, e: Evenement | undefined, qui: Demandeur[], clos: string | null): void {
  const machines = [...new Set(qui.map((d) => d.machine))].join(', ');
  const ou = `run à clore sur ${machines || 'sa machine'} (cadence run --liste, puis --clore <id>)`;
  if (clos) q.perimees.push(`question périmée : ${clos}, ${lot} (moteur) — ${ou}`);
  else q.ouvertes.push(`question ${lot} (moteur) : ${qui.at(-1)?.cause ?? e?.cause ?? 'question en attente'}`);
}

/**
 * Les questions en attente : celles des runs de cette machine (une réponse ou une maquette attendue, pas un quota), puis, avec un moteur déclaré
 * (`home` non null), celles qu'il a relevées sur les machines et qui ne sont pas encore répondues (un lot vu des deux côtés n'est dit qu'une fois).
 * `projets` : les dossiers des projets du tour, où lire le plan d'un lot du moteur.
 */
export function questionsEnAttente(runs: RunSalle[], home: string | null, parent: string, projets: string[], lire = lecteurDePlans()): Questions {
  const q: Questions = { ouvertes: [], perimees: [] };
  const vus = new Set<string>();
  for (const r of runs.filter((x) => x.statut === 'attend' && !x.raison.startsWith('quota'))) {
    vus.add(cleLot(r.projet, r.lot ?? ''));
    questionDuRun(q, r, parent, closDans(lire, r.depot, r.lot));
  }
  if (home === null || !moteurConnu(home)) return q;
  const journal = lireJournal(home);
  const etat = lireEtat(home);
  for (const cle of etat.questions) {
    const lot = cle.slice(cle.indexOf(':') + 1);
    if (vus.has(lot)) continue;
    vus.add(lot);
    const e = evenementQuestion(journal, cle);
    questionDuMoteur(q, lot, e, etat.demandeurs?.[cle] ?? [], cle.startsWith('question:') ? closDans(lire, depotDe(projets, e?.projet), e?.lot) : null);
  }
  return q;
}

/** Sans moteur déclaré, la ligne qui le dit, avec le compte des questions des runs de cette machine : jamais un tour vide qui passerait pour « rien ». */
export const ligneSansMoteur = (fichier: string, questions: number): string =>
  `moteur : non déclaré (aucune clé moteur: dans ${fichier} ni au-dessus) — seuls les runs de cette machine sont lus : ${questions === 0 ? 'aucun n\'attend de réponse' : `${questions} en attente d'une réponse`}`;

/** La ligne qui dit lues les lignes du moteur montrées, jusqu'au rang `rang` du journal. */
const ligneLu = (rang: number): string => `moteur : lu → cadence lead tour --court --lu ${rang}`;

/**
 * Le tour court, assemblé : les ⚠ perf, les questions, les lignes du moteur (suivies de la commande qui les dit lues), puis les créneaux, en
 * `TOUR_COURT_MAX` lignes au plus — des lignes à l'écran, pas des entrées : une entrée de deux lignes en compte deux. Les créneaux sont toujours dits ;
 * au-delà du plafond, la dernière ligne avant eux compte ce qui reste. `vues` est le rang du journal de la dernière ligne du moteur montrée
 * (`vuesAvant` si aucune ne l'est) ; le tour ne le retient pas, `--lu` le fait.
 */
export function tourCourt(
  s: { perf: string[]; questions: string[]; moteur: { ligne: string; rang: number }[]; creneaux: string[] }, vuesAvant: number,
): { lignes: string[]; vues: number } {
  const ecran = (x: string): string[] => x.split('\n');
  const creneaux = s.creneaux.flatMap(ecran);
  const avant = [...s.perf, ...s.questions].flatMap(ecran);
  const moteur = s.moteur.map((m) => ({ lignes: ecran(m.ligne), rang: m.rang }));
  const nMoteur = moteur.reduce((n, m) => n + m.lignes.length, 0);
  const place = TOUR_COURT_MAX - creneaux.length;
  const dernier = moteur.at(-1);
  if (avant.length + nMoteur + (dernier ? 1 : 0) <= place) {
    const lu = dernier ? [ligneLu(dernier.rang)] : [];
    return { lignes: [...avant, ...moteur.flatMap((m) => m.lignes), ...lu, ...creneaux], vues: dernier?.rang ?? vuesAvant };
  }
  const gardees = avant.slice(0, Math.max(0, place - 1));
  let libre = place - 1 - gardees.length - 1; // une ligne pour --lu
  const montres: typeof moteur = [];
  for (const m of moteur) {
    if (m.lignes.length > libre) break;
    montres.push(m);
    libre -= m.lignes.length;
  }
  const reste = avant.length - gardees.length + nMoteur - montres.reduce((n, m) => n + m.lignes.length, 0);
  const suite = `… ${reste} ${reste > 1 ? 'lignes' : 'ligne'} de plus : les lignes du moteur non dites lues reviennent au tour court suivant ; le tour complet : cadence lead tour`;
  const fin = montres.at(-1);
  return { lignes: [...gardees, ...montres.flatMap((m) => m.lignes), ...(fin ? [ligneLu(fin.rang)] : []), suite, ...creneaux], vues: fin?.rang ?? vuesAvant };
}

/** Les dossiers où chercher les états des runs (`.cadence-run/`) : le dossier du tour et le dossier parent de chaque projet. */
export const dossiersDesRuns = (parent: string, projets: string[]): string[] => [...new Set([parent, ...projets.map((d) => dirname(d))])]
  .filter((d) => existsSync(d));
