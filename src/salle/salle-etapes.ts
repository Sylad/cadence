// L1126 : d'un état de cadence run (le JSON de ../.cadence-run/<dépôt>-<id>.json) au run de la salle : son statut, sa raison et la chaîne de ses
// étapes. Les étapes sont celles que le run a notées (v2/src/run/etapes.ts) et celles que son état prouve (lancement, maquette, intégration) :
// aucune étape n'est inventée, une étape « Revue » n'apparaît que si le run a une revue.
import { readFileSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import type { EtapeRun, PassageRun, RunSalle, StatutRun } from './salle-types.js';
import { gesteSansSession, REPRENABLES } from '../../scripts/environnement-run.mjs';
import { causeSansCommit } from '../../scripts/arbre-du-run.mjs'; // revue L1236 (défaut 1) : la cause d'un run sans-commit lue dans son détail
import { titreDemande } from '../../scripts/echanges-ia.mjs'; // revue L1195 (D2) : un brief se nomme par son but
import { champLots } from '../../scripts/fournee-run.mjs';

/** Ce que la salle lit d'un état de cadence run (sous-ensemble de Etat, v2/src/run/run.ts ; v2 ne se lit pas depuis src/). */
export interface EtatBrut {
  id: string;
  repo: string;
  /** Le dépôt principal (écrit au lancement depuis L1140) ; `repo` est le dossier de lancement, un worktree parfois retiré depuis. */
  depot?: string;
  lot?: string;
  lots?: string[];
  lots_sans_commit?: string[] | null;
  demande?: string;
  etat: string;
  debut: string;
  modele?: string;
  cout_usd?: number;
  integre?: string;
  /** La branche où le run s'intègre : la principale, ou celle de son lot quand il est lancé depuis un dossier de travail. */
  cible?: string;
  /** Lancé avec --sans-integration (L1123) : il finit porte verte, sans intégration ; sa chaîne n'a pas d'étape « Intégré ». */
  sans_integration?: boolean;
  maquette?: { etat: string; demandee?: string; reponses?: string[] };
  /** delai_ms (L1214) : sur une entrée « porte », le délai de chaque commande que la porte a pris (allongé selon ses workers, L812). */
  etapes?: { nom: string; depuis: string; delai_ms?: number }[];
  /** L1259 : les corrections après porte rouge (v2/src/run/run.ts, Correction) ; la dernière sans `verte` attend sa porte rejouée, `verte: false` l'a vue rouge. */
  corrections?: { verte?: boolean }[];
  travail?: { debut: string; fin: string }[];
  boucle?: unknown;
  quota?: { reprise?: string | null };
  clos?: unknown;
  /** L1061 : arrêté avant toute session (pendant son lancement, npm ci interrompu, environnement refusé) : rien à reprendre par --reponse. */
  lancement?: true;
  interrompu_au_lancement?: true;
  perime_au_lancement?: true;
  /** La question posée par la session d'un run en attente (le contenu de son `.question.md`) ; d'un run arrêté, sa cause (sans-commit : revue L1236). */
  detail?: string;
}

/** Ce qu'on sait du run hors de son état : un processus vivant tient-il son verrou, et quand a-t-il donné signe de vie pour la dernière fois. */
interface Signaux {
  vivant: boolean;
  dernier: string;
  maintenant: Date;
  bloqueApresMin: number;
  /** L1208 : le silence permis à un run dans sa porte, dont les commandes se taisent jusqu'à leur délai (PORTE_BLOQUE_APRES_MIN par défaut). */
  porteApresMin?: number;
  machine: string;
  /** L1297 : un processus vivant tient-il le verrou du run, quel que soit son état ; absent : inconnu. */
  processus?: boolean;
  /** L1297 : la branche principale du dépôt du run (estPrincipale, salle-projets.ts), et le lancement du run suivant du même lot. */
  estPrincipale?: (repo: string, branche: string) => boolean;
  relance?: string;
  /** Le fichier d'état lu, où est la question entière (L1167). */
  fichier?: string;
}

/** Les états de fin qui attendent quelqu'un : la raison dite à l'humain, et l'étape où le run s'est arrêté. */
const ARRETS: Record<string, { raison: string; etape: string }> = {
  'porte-rouge': { raison: 'porte rouge, corrections épuisées', etape: 'porte' },
  conflit: { raison: 'conflit au rebase non résolu', etape: 'integration' },
  'refus-integration': { raison: 'intégration refusée', etape: 'integration' },
  echec: { raison: 'échec de la session', etape: 'session' },
  'sans-commit': { raison: "la session n'a rien commité", etape: 'session' },
  'sans-porte': { raison: 'aucune porte déclarée dans cadence.yaml', etape: 'porte' },
  'plafond-cout': { raison: 'plafond de coût atteint', etape: 'session' },
  'contrat-incomplet': { raison: 'contrat incomplet : un point sans rendu', etape: 'session' },
  'environnement-perime': { raison: 'environnement périmé (npm ci refusé)', etape: 'porte' },
  connexion: { raison: "connexion à l'API perdue", etape: 'session' },
  interrompu: { raison: 'processus du run arrêté', etape: 'session' },
};
const FINIS = new Set(['integre', 'fini-sans-integration']);

/** Le nom affiché d'une étape notée par cadence run ; une étape inconnue garde son nom. */
const NOMS: Record<string, string> = { lance: 'Lancé', maquette: 'Maquette', session: 'Session', porte: 'Porte', revue: 'Revue', integration: 'Intégré', qa: 'QA' };
const ORDRE = ['lance', 'maquette', 'session', 'porte', 'revue', 'integration', 'qa'];

/**
 * L1208 : une porte ne dit rien tant que ses commandes tournent (tests sous CADENCE_TEST_WORKERS=1, aucun cœur libre : plus de 20 min). Le run vivant
 * dans sa porte n'est dit bloqué qu'au-delà du délai de ses commandes (L812), 90 min par défaut, ou quand son processus meurt.
 */
export const PORTE_BLOQUE_APRES_MIN = 90;
/** Le début de la raison d'un run bloqué dans sa porte faute d'événement (le fil de bord le date au délai de la porte). */
export const PORTE_MUETTE = 'porte sans événement';

const minutes = (depuis: string, maintenant: Date) => Math.floor((maintenant.getTime() - Date.parse(depuis)) / 60_000);
const heure = (iso: string) => new Date(iso).toTimeString().slice(0, 5);

/** Le statut d'un run qui attend : une question (la maquette à valider en est une) ou un quota. */
function attente(e: EtatBrut): { statut: StatutRun; raison: string } | null {
  if (e.etat === 'attente') return { statut: 'attend', raison: e.maquette && e.maquette.etat !== 'repondue' ? 'maquette à valider' : 'question posée' };
  if (e.etat === 'quota') return { statut: 'attend', raison: `quota${e.quota?.reprise ? ` : reprise à ${heure(e.quota.reprise)}` : ''}` };
  return null;
}

/** Le statut et sa raison. */
export function statutDuRun(e: EtatBrut, s: Signaux): { statut: StatutRun; raison: string } {
  if (FINIS.has(e.etat)) return { statut: 'fini', raison: e.etat === 'integre' ? `intégré${e.integre ? ` (${e.integre})` : ''}` : 'fini sans intégration' };
  const a = attente(e);
  if (a) return a;
  if (e.interrompu_au_lancement) return { statut: 'bloque', raison: 'npm ci interrompu au lancement, aucune session' };
  if (e.etat === 'sans-commit') return { statut: 'bloque', raison: causeSansCommit(e.detail).raison }; // revue L1236 : commité mais un fichier laissé n'est pas « rien commité »
  if (e.etat !== 'en-cours') return { statut: 'bloque', raison: ARRETS[e.etat]?.raison ?? e.etat };
  if (!s.vivant) return { statut: 'bloque', raison: e.lancement ? 'arrêté pendant son lancement, avant toute session' : ARRETS.interrompu!.raison };
  const muet = minutes(s.dernier, s.maintenant);
  if (muet < s.bloqueApresMin) return { statut: 'vol', raison: '' };
  return etapeCourante(e) === 'porte' ? statutEnPorte(e, s, muet) : { statut: 'bloque', raison: `sans événement depuis ${muet} min` };
}

/**
 * L1214 : le délai noté par la porte en cours (delai_ms de sa dernière entrée « porte », en minutes entières vers le haut), null sans délai lisible.
 * Celui d'une porte d'avant ne compte pas : une porte rejouée n'a que le sien, noté dès son début (v2/src/run/rejeu.ts).
 */
function delaiNote(e: EtatBrut): number | null {
  const ms = e.etapes?.at(-1)?.nom === 'porte' ? e.etapes.at(-1)!.delai_ms : undefined;
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 60_000) : null;
}

/** L1208 : un run vivant dans sa porte, muet depuis `muet` min (au moins bloqueApresMin) : bloqué au délai de ses commandes, en vol avant.
 * L1214 : ce délai est le plus grand de 90 min (ou porteApresMin) et de celui que la porte a noté (jusqu'à 120 min au plancher des workers). */
function statutEnPorte(e: EtatBrut, s: Signaux, muet: number): { statut: StatutRun; raison: string } {
  const delai = Math.max(s.porteApresMin ?? PORTE_BLOQUE_APRES_MIN, delaiNote(e) ?? 0);
  if (muet >= delai) return { statut: 'bloque', raison: `${PORTE_MUETTE} depuis ${muet} min (délai de ses commandes : ${delai} min)` };
  // « depuis » compte de la dernière entrée dans la porte : une porte rejouée après une correction repart
  const entree = (e.etapes ?? []).filter((x) => x.nom === 'porte').at(-1)?.depuis ?? s.dernier;
  return { statut: 'vol', raison: `porte en cours depuis ${Math.max(muet, minutes(entree, s.maintenant))} min` };
}

/** La première heure où le run est entré dans chaque étape notée. */
function debuts(e: EtatBrut): Map<string, string> {
  const m = new Map<string, string>([['lance', e.debut]]);
  if (e.maquette?.demandee) m.set('maquette', e.maquette.demandee);
  for (const x of e.etapes ?? []) if (x.nom !== 'fin' && !m.has(x.nom)) m.set(x.nom, x.depuis);
  return m;
}

/** L1347 (P4) : les passages du run, dans l'ordre noté ; « fin » finit le dernier sans en être un. Rien quand l'état n'en note aucun. */
export function passagesDe(e: EtatBrut): { passages?: PassageRun[] } {
  const notees = e.etapes ?? [];
  const finDe = (i: number) => (notees[i + 1] ? { fin: notees[i + 1]!.depuis } : {});
  const passages = notees.flatMap((x, i) => (x.nom === 'fin' ? [] : [{ nom: NOMS[x.nom] ?? x.nom, debut: x.depuis, ...finDe(i) }]));
  return passages.length ? { passages } : {};
}

/** L'étape courante : la dernière notée, sinon la maquette tant qu'elle n'est pas répondue, sinon la session. */
function etapeCourante(e: EtatBrut): string {
  if (e.etat === 'integre') return 'integration';
  const arret = ARRETS[e.etat];
  if (arret && !(e.etapes ?? []).some((x) => x.nom === arret.etape)) return arret.etape;
  const notees = (e.etapes ?? []).filter((x) => x.nom !== 'fin');
  if (notees.length) return notees.at(-1)!.nom;
  return e.maquette && e.maquette.etat !== 'repondue' ? 'maquette' : 'session';
}

/** La fin du run : l'étape « fin » notée, sinon le dernier tronçon de travail. */
export function finDuRun(e: EtatBrut): string | undefined {
  return e.etapes?.filter((x) => x.nom === 'fin').at(-1)?.depuis ?? e.travail?.at(-1)?.fin;
}

/** L1297 : depuis quand un run attend : la plus récente des fins que son état note (l'étape « fin », le dernier tronçon de travail). */
function poseeDe(e: EtatBrut, statut: StatutRun): { posee?: string } {
  if (statut !== 'attend') return {};
  const posee = [finDuRun(e), e.travail?.at(-1)?.fin].flatMap((x) => (x ? [x] : [])).sort().at(-1);
  return posee ? { posee } : {};
}

/** L1259 : ce que dit la porte rouge d'un run qui la corrige : la session corrige (en vol), ou s'est arrêtée ou attend avant de la rejouer. */
export const PORTE_EN_CORRECTION = 'rouge · correction en cours', PORTE_A_REJOUER = 'rouge · à rejouer';

/**
 * L1259 : la dernière porte jouée du run a été rouge. Chaque porte rouge qui laisse le run continuer ouvre une correction (`{ rouge }`, sans
 * `verte`) ; la porte rejouée la pose verte (correctionVerte) ou rouge (`verte: false`, avant d'en ouvrir une autre), v2/src/run/run.ts. Tant
 * que la dernière correction n'est pas verte, la porte d'avant reste rouge ; sans correction (aucune porte rouge), rien ne change.
 */
function porteACorriger(e: EtatBrut): boolean {
  const c = Array.isArray(e.corrections) ? e.corrections.at(-1) : undefined;
  return !!c && typeof c === 'object' && c.verte !== true;
}

/** L'état d'une étape à `ecart` rangs de la courante (négatif : avant) ; une étape après la courante est faite quand elle a été vue (`vue`). */
function etatDeLEtape(ecart: number, statut: StatutRun, vue: boolean): EtapeRun['etat'] {
  if (statut === 'fini' || ecart < 0) return 'fait';
  if (ecart === 0) return statut === 'bloque' ? 'rouge' : 'actif';
  return vue ? 'fait' : 'avenir';
}

/** La chaîne des étapes : celles qu'a le run, dans l'ordre de cadence run ; la courante est active (rouge si le run est bloqué). */
export function chaineDuRun(e: EtatBrut, statut: StatutRun): { etape: string; etapes: EtapeRun[] } {
  const vus = debuts(e), courante = etapeCourante(e);
  const sansIntegration = !!e.sans_integration || e.etat === 'fini-sans-integration';
  const toujours = sansIntegration ? ['lance', 'session', 'porte'] : ['lance', 'session', 'porte', 'integration'];
  const presentes = ORDRE.filter((n) => toujours.includes(n) || vus.has(n) || n === courante || (n === 'revue' && !!e.boucle));
  const ici = presentes.indexOf(courante), fin = finDuRun(e), aRejouer = statut !== 'fini' && porteACorriger(e);
  // Revue L1126 : une étape notée après la courante (la revue d'une porte rejouée) reste faite, sauf l'intégration, faite seulement une fois intégré.
  // L1259 : sauf la porte rouge que la session corrige, rouge jusqu'à ce qu'elle rejoue (elle redevient alors la courante, active).
  const etapes = presentes.map((n, i): EtapeRun => {
    const rougeACorriger = i > ici && n === 'porte' && aRejouer && vus.has(n);
    const etat = rougeACorriger ? 'rouge' : etatDeLEtape(i - ici, statut, vus.has(n) && n !== 'integration');
    const suivante = presentes.slice(i + 1).map((x) => vus.get(x)).find(Boolean);
    return { nom: NOMS[n] ?? n, etat, ...(vus.get(n) ? { debut: vus.get(n) } : {}), ...(etat === 'fait' && (suivante ?? fin) ? { fin: suivante ?? fin } : {}),
      ...(rougeACorriger ? { note: statut === 'vol' ? PORTE_EN_CORRECTION : PORTE_A_REJOUER } : {}) };
  });
  return { etape: NOMS[courante] ?? courante, etapes };
}

const echapper = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Le projet que nomme un dossier de travail de cadence run, sans son dépôt (revue de L1126/t4, majeur 2 : worktree retiré) : le nom sans le préfixe
 * « .<machine>- » d'un dossier caché, sans les suffixes « --passe-<n> » et « -lead », puis sans le lot qui le termine (« / » écrit « _ »), ou sans un
 * lot frère de la même tâche (« L1126_t1 » pour le lot L1126/t2 : les passes t2 à t5 tournent dans le dossier de t1). Rien quand le nom ne se
 * termine pas ainsi : « atlas-web-admin » n'est pas un dossier de travail d'« atlas-web » pour le lot L1.
 */
export function projetDuDossier(nom: string, lot?: string): string | null {
  if (!lot) return null;
  let sans = nom.startsWith('.') ? nom.replace(/^\.[^-]+-/, '') : nom, avant = '';
  while (sans !== avant) { avant = sans; sans = sans.replace(/--passe-[\w.]+$/, '').replace(/-lead$/, ''); }
  const lotU = lot.replace(/\//g, '_'), tache = lot.replace(/\/t\d+$/, '').replace(/\//g, '_');
  const m = new RegExp(`^(.+)-(?:${echapper(lotU)}|${echapper(tache)}(?:_t\\d+)?)$`).exec(sans);
  return m ? m[1]! : null;
}

/**
 * Le nom du projet d'un run : celui de son dépôt, jamais le dossier de travail (revue du 10-12 23 h 45 : « .bb-cadence-L1126_t1 » au lieu de
 * « cadence »). Un worktree git porte un fichier `.git` « gitdir: <dépôt>/.git/worktrees/<nom> » : le projet est le dossier du dépôt. Un worktree
 * déjà retiré se lit par son nom (projetDuDossier : « .bb-atlas-web-Q4_admin-6-lead » du lot Q4/admin-6 → « atlas-web »),
 * sinon sans le préfixe « .<mot>- » d'un dossier caché.
 */
export function nomDuProjet(repo: string, lot?: string): string {
  try {
    const lu = readFileSync(resolve(repo, '.git'), 'utf8').trim(), chemin = lu.startsWith('gitdir:') ? lu.slice('gitdir:'.length).trim() : '';
    const gitdir = chemin ? (isAbsolute(chemin) ? chemin : resolve(repo, chemin)) : '';
    const i = gitdir.replace(/\\/g, '/').lastIndexOf('/.git/worktrees/');
    if (i > 0) return basename(gitdir.slice(0, i));
  } catch { /* pas de fichier .git : un dépôt, ou un worktree retiré */ }
  const nom = basename(repo);
  if (!nom.startsWith('.')) return nom;
  return projetDuDossier(nom, lot) ?? (nom.replace(/^\.[^-]+-/, '') || nom);
}

/** L1139 : le projet d'un état de run : son dépôt écrit au lancement, sinon ce que dit son dossier. */
export const projetDuRun = (e: Pick<EtatBrut, 'repo' | 'depot' | 'lot'>): string => nomDuProjet(e.depot || e.repo, e.lot);

/** L1297 : un run rendu (porte rouge, conflit…) que plus aucun processus ne tient attend le lead dans le ciel pendant 12 h, puis il est arrêté. */
const RENDU_ARRETE_MS = 12 * 3600_000;
const renduDepuisLongtemps = (e: EtatBrut, s: Signaux): boolean =>
  s.processus === false && s.maintenant.getTime() - Date.parse(finDuRun(e) ?? s.dernier) > RENDU_ARRETE_MS;

/** Son processus est arrêté : interrompu, mort alors que le run était en cours (L1126/t2 : ni en vol ni dans le ciel), ou rendu depuis plus de 12 h (L1297). */
const estArrete = (e: EtatBrut, s: Signaux, statut: StatutRun) => statut === 'bloque'
  && (e.etat === 'interrompu' || (e.etat === 'en-cours' ? !s.vivant : renduDepuisLongtemps(e, s)));

/** L1297 : le run intégré l'est-il sur la branche principale ; rien quand son état ne dit pas sa branche. */
const principaleDe = (e: EtatBrut, s: Signaux): { principale?: boolean } =>
  (e.integre && e.cible && s.estPrincipale ? { principale: s.estPrincipale(e.repo, e.cible) } : {});

/** L1347 (P5) : ce que la salle garde d'une question. */
const QUESTION_MAX = 4000;

/** Une ligne sans texte : image, balise, filet, clôture de bloc ou titre vide d'une question en markdown. */
const sansTexte = (l: string): boolean => /^(!\[[^\]]*\]\([^)]*\)|<[^>]*>|[-*_=]{3,}|```.*|#+)$/.test(l);

/**
 * L1167 : la première ligne de texte de la question d'un run en attente (une question posée ou une maquette à valider), 160 signes au plus, pour le
 * tour court du salon ; la question qui a plus que cette ligne donne le chemin de son fichier d'état (clé `detail`). Rien sans question.
 */
function questionDe(e: EtatBrut, raison: string, fichier?: string): { question?: string; questionEntiere?: string } {
  if ((raison !== 'question posée' && raison !== 'maquette à valider') || typeof e.detail !== 'string') return {};
  const lignes = e.detail.split('\n').map((x) => x.trim()).filter(Boolean);
  const l = lignes.find((x) => !sansTexte(x));
  if (!l) return {};
  const texte = e.detail.trim(), questionEntiere = texte.length > QUESTION_MAX ? `${texte.slice(0, QUESTION_MAX - 1)}…` : texte;
  const coupee = l.length > 160 ? `${l.slice(0, 159)}…` : l;
  return { question: coupee !== l || lignes.length > 1 ? `${coupee} (question entière : ${fichier ?? 'cadence run --liste'})` : l, questionEntiere };
}

/** L1167 : le dépôt d'un run en attente, où `cadence run --reponse` le trouve. */
const depotDe = (e: EtatBrut, statut: StatutRun): { depot?: string; depotPrincipal?: string } =>
  (statut === 'attend' ? { depot: e.repo, ...(e.depot && e.depot !== e.repo ? { depotPrincipal: e.depot } : {}) } : {});

/**
 * L1297 : comment `cadence run` laisse sortir ce run de la ligne repliée. Tenu par un processus, --clore et --reponse le refusent ; --clore refuse
 * aussi un run qui se reprend (REPRENABLES), sauf arrêté pendant son lancement, sans session.
 */
function nettoyageDe(e: EtatBrut, s: Signaux): NonNullable<RunSalle['nettoyage']> {
  if (s.processus) return 'tenu';
  return REPRENABLES.includes(e.etat) && !e.lancement ? 'reprendre' : 'clore';
}

/** D'un run bloqué ou qui attend : la commande qui le reprend, son nettoyage, et (L1297) le lancement du run qui a repris son lot. */
const repriseDe = (e: EtatBrut, s: Signaux, statut: StatutRun): { reprendre?: string; relance?: string; nettoyage?: RunSalle['nettoyage'] } =>
  (statut !== 'bloque' && statut !== 'attend' ? {} : {
    // L1061 (revue du 11-12) : un run arrêté avant toute session se relance, --reponse le refuse
    reprendre: gesteSansSession(e, !s.vivant) ?? `cadence run --reponse ${e.id} "…"`, nettoyage: nettoyageDe(e, s), ...(s.relance ? { relance: s.relance } : {}),
  });

/** Le run de la salle, ou null pour un run clos (--clore). */
export function runDeEtat(e: EtatBrut, s: Signaux): RunSalle | null {
  if (e.clos) return null;
  const { statut, raison } = statutDuRun(e, s), { etape, etapes } = chaineDuRun(e, statut);
  const fin = statut === 'fini' || (statut === 'bloque' && e.etat !== 'en-cours') ? finDuRun(e) : undefined;
  return {
    id: e.id, projet: projetDuRun(e), ...(e.lot ? { lot: e.lot } : {}), ...champLots(e), demande: titreDemande(e.demande).slice(0, 120), machine: s.machine,
    statut, raison, etape, etapes, ...passagesDe(e), debut: e.debut, dernier: s.dernier, ...(fin ? { fin } : {}), ...poseeDe(e, statut),
    ...(e.integre ? { integre: e.integre } : {}),
    ...(e.modele ? { modele: e.modele } : {}), ...(typeof e.cout_usd === 'number' ? { cout: e.cout_usd } : {}),
    ...repriseDe(e, s, statut), ...(estArrete(e, s, statut) ? { arrete: true } : {}),
    ...questionDe(e, raison, s.fichier), ...depotDe(e, statut), ...principaleDe(e, s),
  };
}
