// Le moteur de lots (L1081, D-71) : un passage, joué périodiquement (minuteur), occupe les places libres des machines déclarées (clé `moteur:`)
// avec les lots que rend `cadence suivant`, seul responsable de l'ordre ; le moteur ne fait que boucher les trous. Il voit les runs de chaque
// machine (runs délégués compris, qui tiennent leur dépôt), ne relance jamais un lot qu'il a lancé, passe au lot suivant quand un lancement
// est refusé, saute un lot refusé deux fois, ne tire ni un lot de banc ni un lot dont le travail est dans un autre dépôt, récupère les runs finis
// et signale au lead chaque trou de plus de `signal` minutes avec sa cause. L'état est sur disque : un redémarrage ne perd rien.
import { dirname } from 'node:path';
import type { Day } from '../dates.js';
import { RafError, type Lot } from '../plan/plan-types.js';
import { leadTourEntries, type TourEntry } from './lead.js';
import { prochainLot, type Suivant } from './suivant.js';
import { disponibilite, type Disponibilite } from './lancement.js';
import { heureOuverte, trouverMoteur, type ConfigMoteur, type MachineMoteur } from './moteur-config.js';
import { etatMachine, jouer, projetsParRacine, type EtatMachine, type RunVu } from './moteur-machines.js';
import { cleLot, ecrireEtat, journaliser, lireEtat, minutesEntre, prendreVerrou, type EtatMoteur, type Lance } from './moteur-etat.js';

/** Un lot refusé ce nombre de fois n'est plus tiré (jusqu'à `cadence moteur oublier`). */
const REFUS_MAX = 2;

/** Pourquoi le moteur ne tire jamais ce lot (pur), ou null : lot de banc, travail dans un autre dépôt. */
export function horsMoteur(lot: Pick<Lot, 'title' | 'uses' | 'repos'>): string | null {
  if (lot.uses?.includes('banc') || /^banc\b/i.test(lot.title.trim())) return 'lot de banc : lancé par le lead sur la machine du banc';
  if (lot.repos?.length) return 'travail dans un autre dépôt (repos:) : se lance depuis ce dépôt-là';
  return null;
}

interface Passage {
  parent: string;
  today: Day;
  now: Date;
  env: NodeJS.ProcessEnv;
  home: string;
  cfg: ConfigMoteur;
  etat: EtatMoteur;
  entries: TourEntry[];
  lignes: string[];
  /** projet → pourquoi il est tenu (run vu sur une machine, lot lancé à l'instant). */
  tenus: Map<string, string>;
  /** Lots vus sur une machine (en cours ou finis), lancés par d'autres que le moteur : jamais tirés. */
  vusAilleurs: Set<string>;
  /** Lots refusés pendant ce passage : on passe au suivant. */
  refusesIci: Map<string, string>;
}

const iso = (d: Date): string => d.toISOString();

/** Le dossier d'un projet du tour, sinon celui de la clé `moteur:`. */
const dirDe = (p: Passage, projet: string): string => p.entries.find((e) => e.row.project === projet)?.dir ?? dirname(p.cfg.file);

/** Le lot est-il écarté du tirage du moteur ? Une question est signalée une fois pour un lot refusé deux fois. */
function ecarte(p: Passage, projet: string, lot: Lot): boolean {
  const cle = cleLot(projet, lot.id);
  if (p.refusesIci.has(cle) || p.vusAilleurs.has(cle) || horsMoteur(lot) !== null) return true;
  if (p.etat.lances.some((l) => cleLot(l.projet, l.lot) === cle)) return true;
  if ((p.etat.refus[cle] ?? 0) < REFUS_MAX) return false;
  question(p, `refus:${cle}`, { projet, lot: lot.id, cause: `lancement refusé ${p.etat.refus[cle]} fois : lot sauté (cadence moteur oublier ${cle} pour le reprendre)` });
  return true;
}

/** Signale une question au lead une seule fois (journal et sortie). */
function question(p: Passage, cle: string, ev: { projet: string; lot?: string; machine?: string; cause: string }): void {
  if (p.etat.questions.includes(cle)) return;
  p.etat.questions.push(cle);
  journaliser(p.home, { a: iso(p.now), type: 'question', ...ev });
  p.lignes.push(`? ${ev.projet}${ev.lot ? `:${ev.lot}` : ''}${ev.machine ? ` sur ${ev.machine}` : ''} : ${ev.cause}`);
}

/** Lit l'état de chaque machine, une fois par passage. */
function lireMachines(p: Passage): Map<string, EtatMachine> {
  const projets = projetsParRacine(p.entries);
  return new Map(p.cfg.machines.map((m) => [m.id, etatMachine(m, { cwd: dirname(p.cfg.file), env: p.env, home: p.home, projets })]));
}

const enCours = (runs: RunVu[]): RunVu[] => runs.filter((r) => !r.fini);
const vuSur = (l: Lance, runs: RunVu[]): boolean => enCours(runs).some((r) => r.projet === l.projet && (r.lot === undefined || r.lot === l.lot));

/** Les lots lancés qui ne sont plus en cours sur leur machine (après la grâce) passent finis, et sont récupérés. */
function recupererFinis(p: Passage, vues: Map<string, EtatMachine>): void {
  for (const l of p.etat.lances.filter((x) => !x.fini)) {
    const v = vues.get(l.machine);
    if (!v || 'erreur' in v || vuSur(l, v.runs) || minutesEntre(l.a, p.now) < p.cfg.grace) continue;
    l.fini = iso(p.now);
    journaliser(p.home, { a: l.fini, type: 'fini', machine: l.machine, projet: l.projet, lot: l.lot });
    p.lignes.push(`fini ${l.projet}:${l.lot} sur ${l.machine} (lancé à ${l.a.slice(11, 16)} UTC)`);
    recuperer(p, l);
  }
}

/** Joue la commande `recuperer` de la machine d'un lot fini, s'il y en a une ; un échec est journalisé et dit. */
function recuperer(p: Passage, l: Lance): void {
  const m = p.cfg.machines.find((x) => x.id === l.machine);
  if (!m?.recuperer) return;
  const dir = dirDe(p, l.projet);
  const erreur = jouer(m.recuperer, { projet: l.projet, lot: l.lot, dir, machine: l.machine }, { cwd: dir, env: p.env, lancement: false });
  journaliser(p.home, { a: iso(p.now), type: 'recupere', machine: l.machine, projet: l.projet, lot: l.lot, ...(erreur ? { cause: erreur } : {}) });
  if (erreur) p.lignes.push(`⚠ récupération de ${l.projet}:${l.lot} sur ${l.machine} en échec : ${erreur}`);
}

/** Un run vu sur `machine` : il tient son projet, son lot n'est pas tiré, sa question est signalée une fois ; rend la clé de sa question. */
function noterRun(p: Passage, machine: string, r: RunVu): string | null {
  if (r.lot) p.vusAilleurs.add(cleLot(r.projet, r.lot));
  if (r.fini) return null;
  p.tenus.set(r.projet, r.lot ? `run ${r.lot} en cours sur ${machine}` : `run en cours sur ${machine}`);
  if (!r.question) return null;
  const cle = `question:${cleLot(r.projet, r.lot ?? '')}`;
  question(p, cle, { projet: r.projet, ...(r.lot ? { lot: r.lot } : {}), machine, cause: r.question });
  return cle;
}

/** Les runs vus sur les machines, puis les lots lancés par le moteur que leur machine ne montre pas encore : chacun tient son projet. */
function noterRuns(p: Passage, vues: Map<string, EtatMachine>): void {
  const questions = new Set<string>();
  for (const [machine, v] of vues) {
    if ('erreur' in v) continue;
    for (const r of v.runs) {
      const q = noterRun(p, machine, r);
      if (q) questions.add(q);
    }
  }
  // une question répondue sort de la liste : la suivante du même run sera signalée
  p.etat.questions = p.etat.questions.filter((q) => !q.startsWith('question:') || questions.has(q));
  for (const l of p.etat.lances.filter((x) => !x.fini)) if (!p.tenus.has(l.projet)) p.tenus.set(l.projet, `${l.lot} lancé sur ${l.machine} à ${l.a.slice(11, 16)} UTC`);
}

/** Places prises sur la machine : ses runs en cours, plus les lots lancés par le moteur qu'elle ne montre pas encore (grâce). */
function prises(p: Passage, m: MachineMoteur, runs: RunVu[]): number {
  return enCours(runs).length + p.etat.lances.filter((l) => !l.fini && l.machine === m.id && !vuSur(l, runs)).length;
}

/** Pourquoi la machine est chaude (raison valable), null si elle est froide ou non jugée ; `inconnue` : sondes illisibles (pas une raison valable). */
function chaleur(d: Disponibilite | null, id: string): { chaude?: string; inconnue?: string } {
  if (!d) return {};
  if (d.erreur) return { inconnue: `chaleur inconnue : ${d.erreur}` };
  const m = d.machines.find((x) => x.id === id);
  return m?.raisons.length ? { chaude: m.raisons.join(', ') } : {};
}

/** Tire et lance des lots sur la machine jusqu'à remplir `libres` places ; rend ce qui reste libre et pourquoi. */
function remplir(p: Passage, m: MachineMoteur, libres: number): { reste: number; vide?: string; refus?: string } {
  let reste = libres;
  let refus: string | undefined;
  while (reste > 0) {
    const s: Suivant = prochainLot(p.parent, p.today, {
      cap: Number.POSITIVE_INFINITY, env: p.env, now: p.now, entries: p.entries, tenus: p.tenus, ecarte: (projet, lot) => ecarte(p, projet, lot),
    });
    if (!s.next) return { reste, ...(refus ? { refus } : { vide: s.reason ?? 'aucun lot tirable' }) };
    const { project: projet, lot, dir } = s.next;
    const cle = cleLot(projet, lot);
    const erreur = jouer(m.lancer, { projet, lot, dir, machine: m.id }, { cwd: dir, env: p.env, lancement: true });
    if (erreur) {
      p.etat.refus[cle] = (p.etat.refus[cle] ?? 0) + 1;
      p.refusesIci.set(cle, erreur);
      refus = `lancement de ${cle} refusé : ${erreur}`;
      journaliser(p.home, { a: iso(p.now), type: 'refus', machine: m.id, projet, lot, cause: erreur });
      p.lignes.push(`refusé ${cle} sur ${m.id} (${p.etat.refus[cle]}/${REFUS_MAX}) : ${erreur} — lot suivant`);
      continue;
    }
    p.etat.lances.push({ projet, lot, machine: m.id, a: iso(p.now) });
    p.tenus.set(projet, `${lot} lancé sur ${m.id} à l'instant`);
    journaliser(p.home, { a: iso(p.now), type: 'lance', machine: m.id, projet, lot });
    p.lignes.push(`lancé ${cle} sur ${m.id}${s.next.kind === 'en cours' ? ' (en cours sans run ni commit : à reprendre)' : ''} · ${s.next.title}`);
    reste--;
  }
  return { reste };
}

/** Ouvre, prolonge, signale ou referme le trou de la machine ; `cause` null : pas de trou (machine pleine, ou raison valable). */
function majTrou(p: Passage, machine: string, cause: string | null): void {
  const ouvert = p.etat.trous[machine];
  if (cause === null) {
    if (!ouvert) return;
    journaliser(p.home, { a: ouvert.depuis, type: 'trou', machine, cause: ouvert.cause, minutes: minutesEntre(ouvert.depuis, p.now) });
    delete p.etat.trous[machine];
    return;
  }
  const t = ouvert ? { ...ouvert, cause } : { depuis: iso(p.now), cause };
  const duree = minutesEntre(t.depuis, p.now);
  if (!t.signale && duree >= p.cfg.signal) {
    t.signale = true;
    journaliser(p.home, { a: iso(p.now), type: 'signal', machine, cause, minutes: duree });
    p.lignes.push(`⚠ trou de ${duree} min sur ${machine} (place libre, lot tirable, heure ouverte) : ${cause}`);
  }
  p.etat.trous[machine] = t;
}

/** Une machine : ses places, ce qui la laisse libre, les lancements ; la ligne qui le dit et le trou à jour. */
function passerMachine(p: Passage, m: MachineMoteur, v: EtatMachine, d: () => Disponibilite | null, ouverte: boolean): void {
  if ('erreur' in v) {
    p.lignes.push(`machine ${m.id} : ${v.erreur}`);
    majTrou(p, m.id, ouverte ? v.erreur : null);
    return;
  }
  const pris = prises(p, m, v.runs);
  const libres = m.places - pris;
  const etatLigne = `machine ${m.id} : ${pris}/${m.places} places prises`;
  const libre = (raison: string, trou: string | null): void => {
    p.lignes.push(`${etatLigne} — libre, ${raison}`);
    majTrou(p, m.id, trou);
  };
  if (libres <= 0) {
    p.lignes.push(etatLigne);
    return majTrou(p, m.id, null);
  }
  if (!ouverte) return libre('heure fermée', null);
  const c = chaleur(d(), m.id);
  if (c.chaude) return libre(`machine chaude : ${c.chaude}`, null);
  if (c.inconnue) return libre(c.inconnue, c.inconnue);
  const r = remplir(p, m, libres);
  if (r.vide) return libre(`plan sans lot tirable (${r.vide})`, null);
  if (r.reste === 0) {
    p.lignes.push(`machine ${m.id} : ${m.places}/${m.places} places prises`);
    return majTrou(p, m.id, null);
  }
  p.lignes.push(`${etatLigne} — ${r.reste} libre : ${r.refus}`);
  majTrou(p, m.id, r.refus ?? 'place libre sans lancement');
}

/**
 * Un passage du moteur depuis le dossier parent `parent` : lit la clé `moteur:` (refus sans elle), prend le verrou du passage (un autre passage
 * vivant : rien, la ligne le dit), lit les machines, récupère les runs finis, remplit les places libres des machines froides aux heures ouvertes,
 * met les trous à jour et écrit l'état. Rend les lignes à imprimer.
 */
export function passage(parent: string, today: Day, o: { env: NodeJS.ProcessEnv; now: Date; home: string; depth?: number }): string[] {
  const cfg = trouverMoteur(parent);
  if (!cfg) throw new RafError(`moteur : aucune clé moteur: dans le cadence.yaml de ${parent} ni de ses parents (docs/moteur.md)`);
  const rendre = prendreVerrou(o.home);
  if (!rendre) return ['passage déjà en cours (verrou du moteur tenu par un processus vivant) : rien'];
  try {
    const p: Passage = {
      parent, today, now: o.now, env: o.env, home: o.home, cfg, etat: lireEtat(o.home), entries: leadTourEntries(parent, today, undefined, o.depth),
      lignes: [], tenus: new Map(), vusAilleurs: new Set(), refusesIci: new Map(),
    };
    const vues = lireMachines(p);
    recupererFinis(p, vues);
    noterRuns(p, vues);
    const ouverte = heureOuverte(cfg.heures, o.now);
    // les sondes ne sont lues qu'une fois, et seulement si une machine a une place libre à l'heure ouverte
    const sondes: { lu?: Disponibilite | null } = {};
    const d = (): Disponibilite | null => {
      if (!('lu' in sondes)) sondes.lu = disponibilite(parent, o.env);
      return sondes.lu ?? null;
    };
    for (const m of cfg.machines) passerMachine(p, m, vues.get(m.id)!, d, ouverte);
    ecrireEtat(o.home, p.etat);
    return p.lignes;
  } finally {
    rendre();
  }
}

/** Oublie un lot (lancements et refus) : le moteur pourra le tirer de nouveau. Rend vrai s'il y avait quelque chose à oublier. */
export function oublier(home: string, cle: string): boolean {
  const rendre = prendreVerrou(home);
  if (!rendre) throw new RafError('moteur oublier : un passage est en cours, réessayer dans un instant');
  try {
    const e = lireEtat(home);
    const avant = e.lances.length + Object.keys(e.refus).length + e.questions.length;
    e.lances = e.lances.filter((l) => cleLot(l.projet, l.lot) !== cle);
    delete e.refus[cle];
    e.questions = e.questions.filter((q) => q !== `refus:${cle}`);
    ecrireEtat(home, e);
    return e.lances.length + Object.keys(e.refus).length + e.questions.length < avant;
  } finally {
    rendre();
  }
}
