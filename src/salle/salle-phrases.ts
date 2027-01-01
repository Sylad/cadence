// L1347 : les phrases de la salle (docs/salle.md, « Places ») : la phrase d'état (P2), « À regarder » (P3) et celle de chaque événement. Tout vient des
// places (salle-lots.ts), des machines, des lignes et du complément ; rien n'est compté ici une seconde fois. Textes entiers : la page coupe.
import { correctionLancee, finiRate, livraisonDe, motNu, relecteurDe, verdictConforme, type Journal, type NomsConnus } from './salle-lignes.js';
import { dureeDeCarte, ecart, estMuette, type LotsSalle } from './salle-lots.js';
import { compte, dureeDite, heureDite, raisonCourte, typo } from './salle-textes.js';
import { estQuestion } from './salle-tranche.js';
import type {
  ARegarder, ChiffresSalle, ColonneTravail, DonneesComplement, Evenement, MachineSalle, PhraseSalle, PlaceLot, RegleLot, RunSalle, VueSalle,
} from './salle-types.js';

export interface EntreesTextes {
  maintenant: Date;
  machines: readonly MachineSalle[];
  journal: Journal;
  lots: LotsSalle;
  /** Les sources qui ne se lisent pas en ce moment. */
  pannes: readonly Evenement[];
  complement: VueSalle['complement'];
  chiffres: Pick<ChiffresSalle, 'attenteRelecture'> | undefined;
  noms: NomsConnus;
}

const combien = (lots: readonly PlaceLot[]): number => lots.reduce((n, l) => n + (l.lots?.length ?? 1), 0);
const estLot = (l: PlaceLot) => l.signe !== 'horslot';

/** Ce que font les lots, puis ce qu'ils attendent, dans l'ordre de la phrase ; les termes nuls sont omis, trois au plus. */
function termesDe({ lots, runs }: LotsSalle): string[] {
  const actifs = (c: ColonneTravail) => combien(lots.filter((l) => l.actif && estLot(l) && l.colonne === c));
  const regle = (...r: RegleLot[]) => combien(lots.filter((l) => l.regle && r.includes(l.regle)));
  const attend = (test: (r: RunSalle) => boolean) => combien(lots.filter((l) => { const r = runs.get(l.cle); return r?.statut === 'attend' && test(r); }));
  const dire = (n: number, un: string, plusieurs: string) => (n ? [`${n} ${n > 1 ? plusieurs : un}`] : []);
  return [
    ...dire(actifs('code'), 'se code', 'se codent'), ...dire(actifs('tests'), 'en tests', 'en tests'), ...dire(actifs('relecture'), 'est relu', 'sont relus'),
    ...dire(actifs('correction'), 'se corrige', 'se corrigent'), ...dire(attend((r) => !estQuestion(r)), 'attend le quota', 'attendent le quota'),
    ...dire(attend(estQuestion) + regle('9c'), 'pose une question', 'posent une question'), ...dire(regle('8b'), 'attend sa correction', 'attendent leur correction'),
    ...dire(regle('9a', '9b'), 'attend un relecteur', 'attendent un relecteur'), ...dire(regle('7a', '7b'), 'attend son entrée', 'attendent leur entrée'),
  ].slice(0, 3);
}

/** Ce qui est en panne, compté ; vide : rien. */
function pannesDe(o: EntreesTextes): string[] {
  const { lots, runs, arretes } = o.lots, bloques = combien(lots.filter((l) => runs.get(l.cle)?.statut === 'bloque'));
  const muettes = o.machines.filter((m) => estMuette(m, o.maintenant)).length;
  return [...(bloques ? [compte(bloques, 'lot bloqué', 'lots bloqués')] : []), ...(arretes.length ? [compte(arretes.length, 'lot arrêté en route', 'lots arrêtés en route')] : []),
    ...(muettes ? [compte(muettes, 'machine muette', 'machines muettes')] : []), ...(o.pannes.length ? [compte(o.pannes.length, 'source illisible', 'sources illisibles')] : [])];
}

const AUCUN = 'aucun lot en cours';

/** P2 : la phrase d'état, la première vraie. Une panne passe avant un moteur arrêté : elle ne se cache pas. */
export function phraseDe(o: EntreesTextes): PhraseSalle {
  if (o.machines.every((m) => !m.lu && !estMuette(m, o.maintenant))) return { etat: 'lecture', titre: 'Lecture en cours', detail: compte(o.machines.length, 'machine') };
  const actives = o.lots.lots.filter((l) => l.actif), pannes = pannesDe(o), termes = termesDe(o.lots), moteur = o.complement?.donnees?.moteur;
  if (pannes.length) return { etat: 'coince', titre: 'Ça coince', detail: [...pannes, ...(actives.length ? ['le reste avance'] : [])].join(', ') };
  if (moteur?.etat === 'arrete') {
    return { etat: 'arrete', titre: 'Moteur arrêté', detail: [...(moteur.depuis ? [`depuis ${heureDite(moteur.depuis)}`] : []), ...(termes.length ? termes : [AUCUN])].join(', ') };
  }
  if (actives.some(estLot)) return { etat: 'avance', titre: 'Ça avance', detail: termes.join(', ') };
  if (actives.length) return { etat: 'avance', titre: 'Ça avance', detail: `${actives[0]!.lot} en cours` };
  const n = o.lots.afaire.n;
  return { etat: 'arret', titre: 'À l’arrêt', detail: termes.length ? termes.join(', ') : [AUCUN, ...(n ? [`${n} à faire`] : [])].join(', ') };
}

const NON_LUE = 'attend une réponse, question non lue';

/** La question d'un run, entière quand sa machine la rend ; sans « DÉCISION-LEAD : » en tête ni le chemin de son fichier d'état. */
export const questionNue = (r: RunSalle | undefined): string | undefined =>
  (r?.questionEntiere ?? r?.question?.replace(/ \(question entière : .*\)$/, ''))?.trim().replace(/^DÉCISION-LEAD\s*:\s*/, '');

/** La question d'un lot, entre guillemets. */
function questionDite(r: RunSalle | undefined, ligne: Evenement | undefined): string {
  const apres = ligne ? ligne.texte.indexOf(') : ') : -1;
  const question = questionNue(r) ?? (apres >= 0 ? ligne!.texte.slice(apres + 4).trim().replace(/^DÉCISION-LEAD\s*:\s*/, '') : '');
  return question ? `«\u00a0${typo(question)}\u00a0»` : NON_LUE;
}

/** La dernière ligne QUESTION du lot ; pour un run, pas avant la minute de son lancement : ce serait la question d'un autre. */
function ligneDeQuestion(o: EntreesTextes, cle: string, r: RunSalle | undefined): Evenement | undefined {
  const des = r ? Math.floor(Date.parse(r.debut) / 60_000) * 60_000 : -Infinity;
  return o.journal.lots.get(cle)?.parlantes.filter((p) => p.sens === '9c' && p.t >= des).at(-1)?.e;
}

/** Les lots conformes restés dehors : une entrée pour un lot, une seule pour tous à partir de deux. */
function entreesRatees(lots: readonly PlaceLot[], maintenant: Date): ARegarder[] {
  const ratees = lots.filter((l) => l.regle === '7a').sort((a, b) => ecart(a.depuis, b.depuis)), une = ratees[0];
  if (!une) return [];
  const duree = dureeDeCarte(une, maintenant), reste = ratees.length - 3;
  if (ratees.length === 1) return [{ niveau: 'jaune', sujet: une.lot, projet: une.projet, texte: `conforme mais resté dehors, ${duree}`, depuis: une.depuis }];
  const noms = ratees.slice(0, 3).map((l) => l.lot).join(', ') + (reste > 0 ? ` et ${compte(reste, 'autre')}` : '');
  return [{ niveau: 'jaune', sujet: `${combien(ratees)} lots restés dehors`, texte: `${noms} : conformes, ${duree} au plus`, depuis: une.depuis }];
}

/** Une machine écartée, ou qui tient plus de places qu'elle n'en a ; chaque moitié seulement si elle est vraie. */
function machinesChargees(o: EntreesTextes): ARegarder[] {
  return o.lots.rivieres.flatMap((r): ARegarder[] => {
    if (r.muette) return [];
    const prises = r.prises ?? 0, enVol = o.lots.lots.filter((l) => l.machine === r.machine && o.lots.runs.get(l.cle)?.statut === 'vol').length;
    const trop = !r.depasse ? [] : prises > r.tenues ? [`${compte(prises, 'place prise', 'places prises')} pour ${r.places}`]
      : enVol === r.tenues ? [`${compte(r.tenues, 'lot')} pour ${compte(r.places!, 'place')}`] : [`${compte(r.tenues, 'place tenue', 'places tenues')} pour ${r.places}`];
    const texte = [...(r.ecartee ? [raisonCourte(r.ecartee, [r.machine])] : []), ...trop].join(', ');
    return texte ? [{ niveau: 'jaune', sujet: r.machine, texte }] : [];
  });
}

function machinesSansLecture(o: EntreesTextes): { muettes: ARegarder[]; jamais: ARegarder[]; figees: ARegarder[] } {
  const muettes = o.machines.filter((m) => estMuette(m, o.maintenant));
  return {
    muettes: muettes.filter((m) => m.lu).map((m) => ({ niveau: 'rouge', sujet: m.nom, depuis: m.erreurDepuis!,
      texte: `ne répond plus depuis ${heureDite(m.erreurDepuis!)}, ses lots sont montrés tels qu’à cette heure` })),
    jamais: muettes.filter((m) => !m.lu).map((m) => ({ niveau: 'rouge', sujet: m.nom, depuis: m.erreurDepuis!, texte: 'ne répond pas, ses lots sont inconnus' })),
    figees: o.machines.filter((m) => m.figeDepuis && !muettes.includes(m)).map((m) => ({ niveau: 'jaune', sujet: m.nom, depuis: m.figeDepuis!,
      texte: `n’envoie plus rien depuis ${heureDite(m.figeDepuis!)}` })),
  };
}

const raisonDePanne = (e: Evenement): string => { const i = e.texte.indexOf('illisible : '); return raisonCourte(i < 0 ? e.texte : e.texte.slice(i + 'illisible : '.length)); };

function moteurArrete(moteur: DonneesComplement['moteur']): ARegarder[] {
  if (moteur?.etat !== 'arrete') return [];
  const texte = `arrêté${moteur.depuis ? ` depuis ${heureDite(moteur.depuis)}` : ''}${moteur.raison ? ` : ${raisonCourte(moteur.raison)}` : ''}`;
  return [{ niveau: 'jaune', sujet: 'Moteur', texte, ...(moteur.depuis ? { depuis: moteur.depuis } : {}) }];
}

/** Les entrées des lots : bloqués, arrêtés en route, qui posent une question, lents. */
function lotsARegarder(o: EntreesTextes): Record<'bloques' | 'arretes' | 'questions' | 'lents', ARegarder[]> {
  const { lots, runs, arretes } = o.lots, du = (l: PlaceLot) => ({ sujet: l.lot, projet: l.projet });
  const raison = (r: RunSalle) => raisonCourte(r.raison, [r.projet, r.machine]);
  return {
    bloques: lots.flatMap((l) => {
      const r = runs.get(l.cle);
      return r?.statut === 'bloque' ? [{ niveau: 'rouge', ...du(l), texte: `bloqué : ${raison(r)}`, depuis: l.jusqua ?? l.depuis }] : [];
    }),
    arretes: arretes.map((r) => ({ niveau: 'rouge', sujet: r.lot ?? 'sans lot', projet: r.projet, depuis: r.fin ?? r.dernier,
      texte: `arrêté en route à ${heureDite(r.fin ?? r.dernier)} : ${raison(r)}` })),
    questions: lots.flatMap((l) => {
      const r = runs.get(l.cle);
      if (l.regle !== '9c' && !(r && estQuestion(r))) return [];
      return [{ niveau: 'jaune', ...du(l), texte: questionDite(r, ligneDeQuestion(o, l.cle, r)), depuis: l.jusqua ?? l.depuis }];
    }),
    lents: lots.filter((l) => l.signe === 'lent').map((l) => ({ niveau: 'jaune', ...du(l), depuis: l.depuis,
      texte: `${dureeDeCarte(l, o.maintenant)} de ${l.colonne}, ${l.note} que la moyenne` })),
  };
}

/** P3 : « À regarder » : les rouges puis les jaunes, dans l'ordre de docs/salle.md, chaque cas du plus ancien au plus récent. */
export function aRegarder(o: EntreesTextes): ARegarder[] {
  const { bloques, arretes, questions, lents } = lotsARegarder(o), { muettes, jamais, figees } = machinesSansLecture(o);
  const c = o.complement, attente = o.chiffres?.attenteRelecture;
  const cas: ARegarder[][] = [
    bloques, arretes, muettes, jamais,
    o.pannes.map((e) => ({ niveau: 'rouge', sujet: e.source ?? 'Une source', texte: `ne se lit plus : ${raisonDePanne(e)}`, depuis: e.heure })),
    moteurArrete(c?.donnees?.moteur), questions,
    (c?.donnees?.questions ?? []).flatMap((q) => (q.texte ? [{ niveau: 'jaune', sujet: 'Question', texte: q.texte, ...(q.depuis ? { depuis: q.depuis } : {}) }] : [])),
    entreesRatees(o.lots.lots, o.maintenant),
    o.journal.bloquees.map(({ projet, e }) => ({ niveau: 'jaune', sujet: projet, texte: `mise en ligne bloquée : ${raisonCourte(e.texte, [projet, e.machine])}`, depuis: e.heure })),
    figees, machinesChargees(o), lents,
    attente?.rouge && attente.minutes !== null
      ? [{ niveau: 'jaune', sujet: 'Relecture', texte: `un lot attend son relecteur ${dureeDite(attente.minutes * 60_000)}, seuil ${dureeDite(attente.borne.desMinutes * 60_000)}` }] : [],
    c?.echec ? [{ niveau: 'jaune', sujet: 'Relevé des places', texte: `ne répond plus : ${raisonCourte(c.echec)}` }] : [],
  ];
  return cas.flatMap((entrees) => entrees.sort((a, b) => ecart(a.depuis, b.depuis)).map((e) => ({ ...e, texte: typo(e.texte) })));
}

type Phrase = NonNullable<Evenement['phrase']>;
/** Le fait que dit un événement (deux événements du même fait n'ont qu'une phrase) et sa phrase. */
interface Dit { fait: string; phrase: Phrase }
const dit = (fait: string, texte: string, niveau?: Phrase['niveau']): Dit => ({ fait, phrase: { texte: typo(texte), ...(niveau ? { niveau } : {}) } });

/** « alpha:L1 » → « L1 » ; un run sans lot n'a que son projet. */
const nomDuLot = (lot: string): string => lot.slice(lot.indexOf(':') + 1);

const PHRASES: Record<string, (lot: string, e: Evenement) => Dit | null> = {
  lance: (l, e) => dit('lance', `${l} lancé${e.machine ? ` sur ${e.machine}` : ''}`),
  fini: (l, e) => (finiRate(e) ? dit('rate', `${l} arrêté sans finir`, 'jaune') : dit('code', `${l} codé, attend un relecteur`)),
  a_revoir: (l) => dit('code', `${l} codé, attend un relecteur`),
  relecture: (l, e) => { const nom = relecteurDe(e); return dit('relecture', nom ? `${l} relu par ${nom}` : `${l} en relecture`); },
  revue: (l, e) => { const v = verdictConforme(e.texte); return dit('verdict', v === null ? `${l} relu sans verdict` : v ? `${l} conforme` : `${l} à corriger`); },
  'codex-prouve': (l) => dit('verdict', `${l} à corriger`),
  'correction-sur-place': (l, e) => (correctionLancee(e) ? dit('correction', `${l} en correction`) : null),
  'corrige-sur-place': (l) => dit('corrige', `${l} corrigé`),
  integre: (l) => dit('integre', `${l} intégré`, 'vert'),
  question: (l) => dit('question', `${l} pose une question`, 'jaune'),
  repondu: (l) => dit('repondu', `réponse donnée à ${l}`),
  bloque: (l) => dit('bloque', `${l} bloqué`, 'rouge'),
  refus: (l, e) => dit('refus', `${l} non lancé${e.machine ? ` sur ${e.machine}` : ''}`, 'jaune'),
  relance: (l) => dit('relance', `${l} relancé`),
};

/** La phrase d'un événement qu'un run prouve : ses entrées dans une étape n'en ont pas (« revue commence » n'est pas un verdict). */
function ditParUnRun(e: Evenement, r: RunSalle | undefined): Dit | null {
  const lot = nomDuLot(e.lot);
  if (e.type === 'question') return r && estQuestion(r) ? PHRASES.question!(lot, e) : null;
  // intégré sur la branche de son lot, il attend encore ; une branche que son état ne dit pas (version plus ancienne) : rien n'est affirmé
  if (e.type === 'integre') return r?.principale === undefined ? null : (r.principale ? PHRASES.integre! : PHRASES.a_revoir!)(lot, e);
  return e.type === 'lance' || e.type === 'bloque' ? PHRASES[e.type]!(lot, e) : e.type === 'fini' ? PHRASES.a_revoir!(lot, e) : null;
}

function ditParUneLigne(e: Evenement, journal: Journal, noms: NomsConnus): Dit | null {
  const mot = motNu(e);
  if (mot === 'livre' || mot === 'livraison-bloquee') {
    const { projet } = livraisonDe(e, noms);
    return !projet ? null : mot === 'livre' ? dit('livre', `${projet} mis en ligne`, 'vert') : dit('livraison', `${projet} : mise en ligne bloquée`, 'jaune');
  }
  if (mot === 'bloque' && !e.lot && e.machine) return dit('bloque', `${e.machine} bloqué`, 'rouge');
  if (!e.lot) return null;
  if (mot === 'integre-echec' || mot === 'suite-echec') {
    const ratee = journal.lots.get(e.lot)?.parlantes.some((p) => p.sens === '7a' && p.e.heure === e.heure && p.e.type === e.type);
    return ratee ? dit('ratee', `${nomDuLot(e.lot)} : entrée ratée`, 'jaune') : null;
  }
  return Object.hasOwn(PHRASES, mot) ? PHRASES[mot]!(nomDuLot(e.lot), e) : null;
}

/** Un run et le journal disent le même fait à quelques minutes près ; FINI et A_REVOIR d'un même rendu se suivent. */
const ECART_RUN_MS = 10 * 60_000, ECART_LIGNES_MS = 2 * 60_000;

/**
 * Les événements du fil, chacun avec sa phrase. Une ligne passe avant l'événement du run qui dit le même fait ; deux lignes « codé » du même lot à
 * moins de 2 min n'en font qu'une, la première écrite.
 */
export function avecPhrases(evs: Evenement[], runs: readonly RunSalle[], journal: Journal, noms: NomsConnus): Evenement[] {
  const parId = new Map(runs.map((r) => [`${r.id} ${r.machine}`, r])), dits = new Map<string, number[]>(), phrases = new Map<Evenement, Phrase>();
  const garder = (e: Evenement, d: Dit | null, ecart: number) => {
    if (!d) return;
    const cle = `${d.fait} ${e.lot}`, t = Date.parse(e.heure), heures = dits.get(cle) ?? [];
    if (heures.some((h) => Math.abs(h - t) < ecart)) return;
    dits.set(cle, [...heures, t]);
    phrases.set(e, d.phrase);
  };
  const anciens = evs.filter((e) => !e.panne).reverse();
  for (const e of anciens) if (!e.run) { const d = ditParUneLigne(e, journal, noms); garder(e, d, d?.fait === 'code' ? ECART_LIGNES_MS : 0); }
  for (const e of anciens) if (e.run) garder(e, ditParUnRun(e, parId.get(`${e.run} ${e.machine}`)), ECART_RUN_MS);
  return evs.map((e) => { const phrase = phrases.get(e); return phrase ? { ...e, phrase } : e; });
}
