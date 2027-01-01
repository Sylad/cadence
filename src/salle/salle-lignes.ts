// L1347 : ce que les lignes des sources déclarées disent de chaque lot (docs/salle.md, « Line types »). Le vocabulaire est celui qu'un moteur, quel
// qu'il soit, peut écrire ; un type inconnu ne dit rien. Le type d'une ligne décide, et le verdict se lit à sa place seulement.
import { conforme, nonConforme } from '../../scripts/revue-cle.mjs';
import { ajoutDe, estIntegration, motDe, parType, projetConnu } from './salle-evenements.js';
import { rangerLignes, suiviDesRangees } from './salle-rangees.js';
import type { Evenement, RegleLot } from './salle-types.js';

/** Les projets du dossier, leurs worktrees et les machines déclarées : ce qu'il faut pour savoir de quel projet parle une ligne. */
export interface NomsConnus { connus: readonly string[]; worktrees?: ReadonlyMap<string, string>; machines?: readonly string[] }

/** Le texte d'une ligne sans le « (branche sha) : » qu'un moteur écrit en tête ; une branche n'a pas d'espace, mais peut avoir des parenthèses : « feat(x) ». */
const sansBranche = (texte: string): string => texte.replace(/^\(\S+ [0-9a-f]{7,40}\) ?:? ?/, '');

/**
 * Le verdict d'une ligne REVUE, lu à sa place seulement : en tête du texte. true : conforme ; false : non conforme ; null : aucun verdict (indécis,
 * sans verdict, rien de lisible à cette place : le reste de la ligne n'est pas interprété).
 */
export function verdictConforme(texte: string): boolean | null {
  const verdict = sansBranche(texte);
  if (conforme(verdict)) return true;
  return nonConforme(verdict) ? false : null;
}

const SHA = /^[0-9a-f]{7,40}$/;

/**
 * Le projet que nomme le champ lot (docs/salle.md : « projet:lot », le lot seul, ou vide) : ce qui précède « : » ; sans « : », le champ n'est un
 * projet que s'il est dans la liste des projets du dossier (ou un de leurs worktrees). Un lot seul n'en nomme aucun : null, rien n'est déduit.
 */
export function projetDuLot(lot: string, o: NomsConnus): string | null {
  const i = lot.indexOf(':');
  if (i > 0) return lot.slice(0, i);
  const nom = projetConnu(lot, o.connus, o.worktrees);
  return o.connus.includes(nom) ? nom : null;
}

/**
 * Le projet d'une ligne de mise en ligne et le sha qu'elle livre, lus chacun à sa place, jamais à l'aspect d'un mot (un sha tout en chiffres ou tout
 * en lettres est un sha ; le nom hexadécimal d'une machine, le sha d'un autre dépôt cité plus loin n'en sont pas) :
 * - le projet : celui que nomme le champ lot (projetDuLot) ; sinon le premier mot du texte (après une machine déclarée) s'il est un projet du
 *   dossier ; sinon null ;
 * - le sha : le champ « sha=<sha> » du texte ; sinon, sur une ligne sans lot, le mot qui suit le projet ; ailleurs null.
 */
export function livraisonDe(e: Evenement, o: NomsConnus): { projet: string | null; sha: string | null } {
  const mots = e.texte.split(/\s+/), champ = mots.find((m) => m.startsWith('sha='))?.slice(4);
  const duLot = projetDuLot(e.lot, o), i = o.machines?.includes(mots[0]!) ? 1 : 0, nom = (mots[i] ?? '').replace(/:$/, '');
  const projet = duLot ?? (o.connus.includes(nom) ? nom : null);
  const sha = champ !== undefined ? champ : !e.lot && projet ? mots[i + 1] ?? '' : '';
  return { projet, sha: SHA.test(sha) ? sha.slice(0, 9) : null };
}

/** Le mot d'une ligne sans « -auto » ni accent : « INTÉGRÉ-AUTO » → « integre », « CORRIGÉ-SUR-PLACE » → « corrige-sur-place ». */
const sansAccent = parType((type) => motDe(type).normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
export const motNu = (e: Pick<Evenement, 'type'>): string => sansAccent(e.type);

/** Un FINI dont le `rc=` n'est ni `integre` ni `0` : le run n'a pas rendu son travail. */
export function finiRate(e: Evenement): boolean {
  const rc = motNu(e) === 'fini' ? /(?:^|[\s(])rc=([^\s,;)]+)/.exec(e.texte)?.[1] : undefined;
  return rc !== undefined && rc !== 'integre' && rc !== '0';
}

/** Une correction sans nouveau run qui est commencée ; tout autre texte la dit en attente. */
export const correctionLancee = (e: Evenement): boolean =>
  motNu(e) === 'correction-sur-place' && /^(lancée|conflit seul|reprise)(?!\p{L})/u.test(sansBranche(e.texte));

const ATTEND_RELECTEUR = new Set(['fini', 'a_revoir', 're-revue', 'revue-perdue', 'repondu', 'corrige-sur-place']);
const EN_CORRECTION = new Set(['codex-prouve', 'correction', 'correction-sur-place', 'correction-sur-place-echec']);
const SANS_VERDICT = new Set(['revue-echec', 'revue-vide']);
const ENTREE_RATEE = new Set(['integre-echec', 'suite-echec']);

/** Ce qu'une ligne parlante dit de son lot : une des règles 5 à 9, ou son lancement. */
type Sens = Extract<RegleLot, '5' | '6' | '7a' | '7b' | '8a' | '8b' | '9a' | '9b' | '9c'> | 'lance';

interface Parlante { e: Evenement; t: number; sens: Sens; /** Le lot est-il refusé une fois cette ligne écrite. */ refuse: boolean }

/** Une ligne d'un lot et son instant. */
export interface LigneDuLot { e: Evenement; t: number }

/** Tout ce que les lignes disent d'un lot. */
export interface JournalDuLot {
  /** L1382 : toutes ses lignes, parlantes ou non, dans l'ordre du temps. */
  lignes: readonly LigneDuLot[];
  parlantes: readonly Parlante[];
  /** Son premier INTÉGRÉ, qu'il ait été rouvert depuis ou non. */
  integre?: string;
  /** P14 : les REVUE non conformes depuis son premier LANCÉ lu (toutes, si aucun n'est lu), et les défauts de la dernière si une ligne les compte. */
  refus: number;
  defauts?: number;
}

/** Où en est la lecture des lignes d'un lot, dans l'ordre du temps. */
interface Etat { parlantes: Parlante[]; conforme: boolean | null; refuse: boolean }

/** Ce que dit une ligne du lot, sachant celles d'avant ; null : elle ne parle pas. */
function sensDe(e: Evenement, mot: string, s: Etat): Sens | null {
  const avant = s.parlantes.at(-1);
  if (mot === 'lance') return 'lance';
  if (mot === 'relecture') return '6';
  if (avant?.sens === '5') return null; // intégré : rien d'autre ne le rouvre
  if (estIntegration(e)) return '5';
  if (ENTREE_RATEE.has(mot)) return s.conforme ? '7a' : null;
  if (mot === 'revue') return { true: '7b', false: '8b', null: '9a' }[String(verdictConforme(e.texte))] as Sens;
  if (EN_CORRECTION.has(mot)) return correctionLancee(e) ? '8a' : '8b';
  return sensDAttente(e, mot, avant);
}

/** Ce que dit une ligne d'un lot qui attend : une réponse, une relecture à refaire, un relecteur. */
function sensDAttente(e: Evenement, mot: string, avant: Parlante | undefined): Sens | null {
  if (mot === 'question') return '9c';
  if (SANS_VERDICT.has(mot)) return '9a';
  if (!ATTEND_RELECTEUR.has(mot) || finiRate(e)) return null;
  // une relecture perdue après une correction n'en retire pas le lot
  return mot === 'revue-perdue' && avant && EN_CORRECTION.has(motNu(avant.e)) ? null : '9b';
}

/** Le rang du dernier élément qui convient, -1 sinon. */
function rangDuDernier<T>(liste: readonly T[], test: (x: T) => boolean): number {
  let i = liste.length - 1;
  while (i >= 0 && !test(liste[i]!)) i--;
  return i;
}

/** Un nombre seul, ou derrière une parenthèse : « r2 » n'en est pas un. */
const NOMBRE = /^\(?(\d{1,9})$/;
/** Le nombre écrit devant « défaut ». */
function nombreDeDefauts(e: Evenement | undefined): number | undefined {
  const mots = (e?.texte ?? '').split(/\s+/), i = mots.findIndex((m, k) => k > 0 && /^défaut/i.test(m) && NOMBRE.test(mots[k - 1]!));
  return i < 0 ? undefined : Number(NOMBRE.exec(mots[i - 1]!)![1]);
}

/** Les défauts d'une REVUE non conforme : ceux que compte la première preuve ou correction sur place de sa suite, sinon la REVUE. */
export function defautsDuRefus(revue: Evenement, suite: readonly Evenement[]): number | undefined {
  return nombreDeDefauts(suite.find((e) => ['codex-prouve', 'correction-sur-place'].includes(motNu(e)))) ?? nombreDeDefauts(revue);
}

/** P14 : les refus d'un lot et les défauts du dernier, lus dans ses lignes parlantes. */
function refusDe(parlantes: readonly Parlante[]): { refus: number; defauts?: number } {
  const depart = Math.max(0, parlantes.findIndex((p) => p.sens === 'lance'));
  const estRefus = (p: Parlante) => motNu(p.e) === 'revue' && p.sens === '8b';
  const refus = parlantes.slice(depart).filter(estRefus).length;
  if (!refus) return { refus };
  const i = rangDuDernier(parlantes, estRefus), defauts = defautsDuRefus(parlantes[i]!.e, parlantes.slice(i + 1).map((p) => p.e));
  return { refus, ...(defauts === undefined ? {} : { defauts }) };
}

function journalDuLot(lignes: readonly LigneDuLot[]): JournalDuLot {
  const s: Etat = { parlantes: [], conforme: null, refuse: false };
  for (const { e, t } of lignes) {
    const mot = motNu(e), sens = sensDe(e, mot, s);
    if (!sens) continue;
    if (mot === 'revue' && sens !== '9a') { s.conforme = sens === '7b'; s.refuse = !s.conforme; }
    if (EN_CORRECTION.has(mot)) s.refuse = true;
    s.parlantes.push({ e, t, sens, refuse: s.refuse });
  }
  const integre = s.parlantes.find((p) => p.sens === '5')?.e.heure;
  return { lignes, parlantes: s.parlantes, ...(integre ? { integre } : {}), ...refusDe(s.parlantes) };
}

export interface Journal {
  /** Par « projet:lot » ; une ligne qui ne nomme pas son projet n'est d'aucun lot. */
  lots: ReadonlyMap<string, JournalDuLot>;
  /** Les projets dont la dernière ligne de mise en ligne dit qu'elle est bloquée. */
  bloquees: readonly { projet: string; e: Evenement }[];
}

const LIVRAISONS = new Set(['livre', 'livraison-partielle', 'livraison-bloquee']);

/** Un journal et la dernière ligne de mise en ligne de chaque projet, d'où vient `bloquees`. */
type Index = Journal & { livraisons: ReadonlyMap<string, Evenement> };

/** L'index de lignes déjà rangées ; `avant` : celui des lignes qu'elles suivent, dont seuls les lots qu'elles nomment sont relus. */
function indexer(lignes: readonly LigneDuLot[], o: NomsConnus, avant?: Index): Index {
  const parLot = new Map<string, LigneDuLot[]>(), livraisons = new Map(avant?.livraisons);
  for (const l of lignes) {
    const projet = LIVRAISONS.has(motNu(l.e)) ? livraisonDe(l.e, o).projet : undefined;
    if (projet) livraisons.set(projet, l.e);
    if (projet !== undefined || l.e.lot.indexOf(':') <= 0) continue;
    const siennes = parLot.get(l.e.lot);
    if (siennes) siennes.push(l);
    else parLot.set(l.e.lot, [l]);
  }
  const lots = new Map(avant?.lots);
  for (const [cle, siennes] of parLot) lots.set(cle, journalDuLot([...(avant?.lots.get(cle)?.lignes ?? []), ...siennes]));
  return { lots, livraisons,
    bloquees: [...livraisons].flatMap(([projet, e]) => (motNu(e) === 'livraison-bloquee' ? [{ projet, e }] : [])) };
}

/**
 * Les lignes des sources, rangées par lot dans l'ordre du temps ; à la même minute, l'ordre d'écriture. Une ligne d'heure seule (son jour n'est pas
 * sûr) et une panne ne placent aucun lot.
 */
export const indexerLignes = (evs: readonly Evenement[], o: NomsConnus): Journal => indexer(rangerLignes(evs, o), o);

/** L1382 : le journal de plusieurs lectures, gardé d'une fois à l'autre ; une ligne ajoutée ne fait relire que son lot. */
export function suiviDuJournal(): (lectures: readonly (readonly Evenement[])[], o: NomsConnus) => Journal {
  const ranger = suiviDesRangees();
  let cle = '', avant: { rangees: readonly LigneDuLot[]; index: Index } | null = null;
  return (lectures, o) => {
    const rangees = ranger(lectures, o), noms = JSON.stringify([o.connus, o.machines, [...(o.worktrees ?? [])]]), memes = avant && noms === cle ? avant : null;
    if (memes?.rangees === rangees) return memes.index;
    const ajout = ajoutDe(rangees);
    avant = { rangees, index: memes && ajout?.avant === memes.rangees ? indexer(ajout.neuves, o, memes.index) : indexer(rangees, o) }; cle = noms;
    return avant.index;
  };
}

/** Le mot dit-il, seul, où en est un lot : une telle ligne fait sortir un lot de la fournée qui le porte. */
const MOTS_PARLANTS = new Set(['lance', 'relecture', 'revue', 'question', ...SANS_VERDICT, ...ATTEND_RELECTEUR, ...EN_CORRECTION]);
export const estParole = (e: Evenement): boolean => MOTS_PARLANTS.has(motNu(e));

/** La dernière ligne, autre que LANCÉ et QUESTION, qui parle du lot : la seule qui met fin à un run ; aucune : -Infinity. */
export function derniereSuite(j: JournalDuLot | undefined): number {
  const parlantes = j?.parlantes ?? [];
  return parlantes[rangDuDernier(parlantes, (p) => p.sens !== 'lance' && p.sens !== '9c')]?.t ?? -Infinity;
}

const minute = (t: number) => Math.floor(t / 60_000);

/** Le lot était-il refusé quand le run lancé à `debut` est parti : ce que disent les lignes écrites avant son LANCÉ, à la même minute comprise. */
export function refuseAu(j: JournalDuLot | undefined, debut: number): boolean {
  let refuse = false;
  for (const p of j?.parlantes ?? []) {
    if (p.t > debut || (p.sens === 'lance' && minute(p.t) === minute(debut))) break;
    refuse = p.refuse;
  }
  return refuse;
}

/** La première ligne de la dernière suite de lignes qui disent la même chose : depuis quand le lot est où il est. */
export function depuisQuand(j: JournalDuLot): Evenement {
  const sens = j.parlantes.at(-1)!.sens, avant = rangDuDernier(j.parlantes, (p) => p.sens !== sens);
  return j.parlantes[avant + 1]!.e;
}

/** Le relecteur que nomme une ligne RELECTURE : son texte avant la première virgule ; rien quand elle n'en dit pas. */
export function relecteurDe(e: Evenement): string | undefined {
  const nom = sansBranche(e.texte).split(',')[0]!.trim();
  return nom && nom.toLowerCase() !== e.type ? nom : undefined;
}
