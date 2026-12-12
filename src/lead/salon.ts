// L1167 (D-66) : le salon du lead. Avec `lead.salon: on`, la session du lead ne fait que discuter, décider et trancher ; `cadence lead tour --court`
// lui donne en 30 lignes au plus ce qui attend une décision : les ⚠ de l'en-tête perf, les questions des runs en attente, les lignes « au lead »
// du moteur (L1081) écrites depuis le tour court précédent, et les créneaux — rien d'autre. Le tour complet reste `cadence lead tour`.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cleLot, lireEtat, lireJournal, moteurConnu } from './moteur-etat.js';
import type { RunSalle } from '../salle/salle-types.js';

/** Le plafond du tour court, toutes lignes comprises (D-66 : un tour de 15 k jetons relu à chaque appel du salon). */
export const TOUR_COURT_MAX = 30;

type Evenement = ReturnType<typeof lireJournal>[number];

/** Les événements du journal du moteur qui s'adressent au lead : trou signalé, lot fini, lancement refusé ou douteux, récupération en échec. */
function auLead(e: Evenement): boolean {
  return e.type === 'signal' || e.type === 'fini' || e.type === 'refus' || e.type === 'douteux' || (e.type === 'recupere' && e.cause !== undefined);
}

const hhmm = (a: string): string => `${a.slice(11, 16)} UTC`;
const lotDe = (e: { projet?: string; lot?: string }): string => `${e.projet ?? '?'}${e.lot ? `:${e.lot}` : ''}`;

/** La ligne d'un événement « au lead ». */
function ligneMoteur(e: Evenement): string {
  const sur = e.machine ? ` sur ${e.machine}` : '';
  if (e.type === 'signal') return `moteur ${hhmm(e.a)} : ⚠ trou de ${e.minutes ?? '?'} min${sur} : ${e.cause ?? '?'}`;
  if (e.type === 'fini') return `moteur ${hhmm(e.a)} : FINI ${lotDe(e)}${sur}${e.run ? ` (run ${e.run})` : ''}`;
  if (e.type === 'recupere') return `moteur ${hhmm(e.a)} : ⚠ récupération de ${lotDe(e)}${sur} en échec : ${e.cause}`;
  return `moteur ${hhmm(e.a)} : ${e.type === 'refus' ? 'lancement refusé' : 'lancement douteux'} ${lotDe(e)}${sur} : ${e.cause ?? '?'}`;
}

const fichierSalon = (home: string): string => join(home, 'salon.json');

/** Le nombre de lignes du journal du moteur déjà montrées par un tour court ; 0 sans tour court précédent ou fichier illisible. */
export function lignesVues(home: string): number {
  try {
    const n = (JSON.parse(readFileSync(fichierSalon(home), 'utf8')) as { journalVu?: unknown }).journalVu;
    return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Retient jusqu'où le journal a été montré (écriture d'un coup, comme l'état du moteur). */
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

/** La dernière cause d'une question du moteur, d'après le journal (la clé `question:projet:lot` ou `refus:projet:lot` de l'état). */
function causeQuestion(journal: Evenement[], cle: string): string | undefined {
  const lot = cle.slice(cle.indexOf(':') + 1);
  const refus = cle.startsWith('refus:');
  return journal.filter((e) => e.type === 'question' && cleLot(e.projet ?? '', e.lot ?? '') === lot && (e.cause ?? '').startsWith('lancement refusé') === refus)
    .at(-1)?.cause;
}

/**
 * Les questions en attente : celles des runs de cette machine (une réponse ou une maquette attendue, pas un quota), puis celles que le moteur a
 * relevées sur les machines et qui ne sont pas encore répondues (un lot vu des deux côtés n'est dit qu'une fois).
 */
export function questionsEnAttente(runs: RunSalle[], home: string): string[] {
  const vus = new Set<string>();
  const lignes = runs.filter((r) => r.statut === 'attend' && !r.raison.startsWith('quota')).map((r) => {
    vus.add(cleLot(r.projet, r.lot ?? ''));
    const texte = r.question ? ` : ${r.question}` : '';
    return `question ${lotDe(r)} (run ${r.id}, ${r.raison})${texte} — ${r.reprendre ?? `cadence run --reponse ${r.id} "…"`}`;
  });
  if (!moteurConnu(home)) return lignes;
  const journal = lireJournal(home);
  for (const cle of lireEtat(home).questions) {
    const lot = cle.slice(cle.indexOf(':') + 1);
    if (vus.has(lot)) continue;
    vus.add(lot);
    lignes.push(`question ${lot} (moteur) : ${causeQuestion(journal, cle) ?? 'question en attente'}`);
  }
  return lignes;
}

/**
 * Le tour court, assemblé : les ⚠ perf, les questions, les lignes du moteur, puis les créneaux, en `TOUR_COURT_MAX` lignes au plus. Les créneaux
 * sont toujours dits ; au-delà du plafond, la dernière ligne avant eux compte ce qui reste. Les lignes du moteur non montrées le seront au tour
 * court suivant : `vues` est le rang du journal à retenir (celui de la dernière ligne montrée, ou `vuesAvant` si aucune ne l'est).
 */
export function tourCourt(
  s: { perf: string[]; questions: string[]; moteur: { ligne: string; rang: number }[]; creneaux: string[] }, vuesAvant: number,
): { lignes: string[]; vues: number } {
  const place = TOUR_COURT_MAX - s.creneaux.length;
  const avant = [...s.perf, ...s.questions];
  const tout = avant.length + s.moteur.length;
  if (tout <= place) return { lignes: [...avant, ...s.moteur.map((m) => m.ligne), ...s.creneaux], vues: s.moteur.at(-1)?.rang ?? vuesAvant };
  const gardees = [...avant, ...s.moteur.map((m) => m.ligne)].slice(0, place - 1);
  const moteurMontre = Math.max(0, gardees.length - avant.length);
  const reste = tout - gardees.length;
  const suite = `… ${reste} ${reste > 1 ? 'lignes' : 'ligne'} de plus : le tour court suivant redit les lignes du moteur non montrées ; le tour complet : cadence lead tour`;
  return { lignes: [...gardees, suite, ...s.creneaux], vues: moteurMontre ? s.moteur[moteurMontre - 1]!.rang : vuesAvant };
}

/** Les dossiers où chercher les états des runs (`.cadence-run/`) : le dossier du tour et le dossier parent de chaque projet. */
export const dossiersDesRuns = (parent: string, projets: string[]): string[] => [...new Set([parent, ...projets.map((d) => dirname(d))])]
  .filter((d) => existsSync(d));
