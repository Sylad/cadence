// L1348 : critère 10 de la fiche v11 (§ 12) : chaque état du § 8, un cas et ses textes exacts. Jeu figé : test/fixtures/salle-acceptation/ (formes de
// src/salle/salle-types.ts et du § 6.2, noms inventés). Le serveur calcule la phrase, « À regarder » et la place des lots : chaque état les pose comme
// les §§ 3, 4.1 et 4.2 les écrivent, et le test lit ce que la page en montre.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { indexerLignes } from '../src/salle/salle-lignes.js';
import { avecPhrases } from '../src/salle/salle-phrases.js';
import type { Evenement, SigneLot, VueSalle } from '../src/salle/salle-types.js';
import { a, animations, composer, evenement, fermerTout, lotDe, lots, machineDe, manquants, ouvrir, presents, surEcran, teinte, teinteDe, vingtARegarder, vue, vueChargee, z, type Page, type PlaceLot, type Vue } from './salle-acceptation.js';

afterEach(fermerTout);

const ouvrirSalle = (v: Vue, l = 1920, h = 900) => ouvrir(v, l, h);
const ETATS = '[data-testid="lot"]';

/** Ce qu'on voit d'une carte : son texte, ses cadres (trait, style, teinte), son fond de barre animé ou non, sa place. */
async function carte(p: Page, lot: string) {
  const c = await p.lire((sel: string, nom: string) => {
    const e = [...document.querySelectorAll(sel)].find((x) => x.checkVisibility() && (x.textContent ?? '').replace(/\s/g, '').includes(nom));
    if (!e) return null;
    const cadres: { style: string; px: number; couleur: string }[] = [];
    for (const pseudo of [null, '::before', '::after']) {
      const s = getComputedStyle(e, pseudo);
      if (pseudo && s.content === 'none') continue;
      if (s.borderTopStyle !== 'none' && parseFloat(s.borderTopWidth)) cadres.push({ style: s.borderTopStyle, px: parseFloat(s.borderTopWidth), couleur: s.borderTopColor });
      if (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth)) cadres.push({ style: s.outlineStyle, px: parseFloat(s.outlineWidth), couleur: s.outlineColor });
      for (const o of s.boxShadow.split(/,(?![^(]*\))/)) { const m = /(rgba?\([^)]*\)).* ([\d.]+)px inset/.exec(o.trim()); if (m && Number(m[2])) cadres.push({ style: 'solid', px: Number(m[2]), couleur: m[1]! }); }
    }
    const r = e.getBoundingClientRect();
    return { texte: e.textContent ?? '', cadres, x: r.x, y: r.y, w: r.width, h: r.height,
      bouge: document.getAnimations().some((x) => x.playState === 'running' && e.contains((x.effect as KeyframeEffect).target)) };
  }, ETATS, lot);
  if (!c) return null;
  return { ...c, texte: c.texte.replace(/[\s\u00a0\u202f]+/g, ' '), cadres: c.cadres.map((k) => `${k.style} ${k.px}px ${teinte(k.couleur.match(/[\d.]+/g)!.slice(0, 3).map(Number))}`) };
}
/** Le fond de la rivière d'une machine, lu à l'écran au-dessus de son nom ; et la machine telle que la page la dit. */
async function riviere(p: Page, nom: string) {
  const r = await p.lire((sel: string, n: string) => {
    const e = [...document.querySelectorAll(sel)].find((x) => [...x.querySelectorAll('h3')].some((h) => h.textContent!.trim() === n));
    const h = e?.querySelector('h3')?.getBoundingClientRect();
    return e && h ? { texte: (e as HTMLElement).innerText.replace(/[\s\u00a0\u202f]+/g, ' '), x: Math.round(h.x), y: Math.round(h.bottom) } : null;
  }, z('machine'), nom);
  if (!r) return null;
  const rgb = await surEcran(p, (px, l, x: number, y: number) => {
    const vus = new Map<string, number>();
    for (let i = x; i < x + 90; i++) { const k = [...px.slice((y * l + i) * 4, (y * l + i) * 4 + 3)].join(); vus.set(k, (vus.get(k) ?? 0) + 1); }
    return [...vus].sort((p1, p2) => p2[1] - p1[1])[0]![0].split(',').map(Number);
  }, r.x, r.y);
  return { texte: r.texte, fond: teinte(rgb) };
}
/** La saturation de la couleur la plus présente au début de la barre d'une carte : une barre grise en a bien moins qu'une bleue. */
async function barre(p: Page, lot: string) {
  const c = (await carte(p, lot))!;
  const rgb = await surEcran(p, (px, l, x: number, y: number, h: number) => {
    const vus = new Map<string, number>();
    for (let j = Math.round(y + h * 0.3); j < y + h * 0.7; j++) for (let i = Math.round(x) + 3; i < x + 9; i++) { const k = [...px.slice((j * l + i) * 4, (j * l + i) * 4 + 3)].join(); vus.set(k, (vus.get(k) ?? 0) + 1); }
    return [...vus].sort((p1, p2) => p2[1] - p1[1])[0]![0].split(',').map(Number);
  }, c.x, c.y, c.h);
  return 1 - Math.min(...rgb) / Math.max(...rgb);
}
/** Ce qui bouge dans la boîte d'une rivière, l'eau dessinée derrière elle comprise. */
const mouvements = (p: Page, nom: string) => p.lire((sel: string, n: string) => {
  const r = [...document.querySelectorAll(sel)].find((x) => [...x.querySelectorAll('h3')].some((h) => h.textContent!.trim() === n))!.getBoundingClientRect();
  return document.getAnimations().filter((x) => {
    const b = x.playState === 'running' && (x.effect as KeyframeEffect).target?.getBoundingClientRect();
    return b && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top;
  }).length;
}, z('machine'), nom);
const sansMachine = (v: Vue, nom: string) => v.lots.filter((l) => l.machine !== nom);
const relecture = (lot: string, plus: Partial<PlaceLot>): PlaceLot => ({ cle: `beta:${lot}`, projet: 'beta', lot, titre: 'Les dates suivent la langue', titreCourt: 'Les dates suivent la langue', colonne: 'relecture', actif: false, depuis: a('15:12'), regle: '9a', ...plus });
/** Rien n'a encore été lu : ni machine, ni journal, ni complément. */
const premierChargement = () => vue((v) => {
  v.lots = []; v.regarder = []; v.evenements = []; v.moyennes = null; v.journee = [];
  for (const m of v.machines) { m.lu = undefined; m.enLecture = true; m.creneaux = undefined; }
  v.phrase = { etat: 'lecture', titre: 'Lecture en cours', detail: '3 machines' };
  Object.assign(v.complement, { lu: '', donnees: null });
  v.performance = { jours: [], record: null };
  v.temps = { fenetre: 1, groupes: [] };
  const c = v.chiffres;
  Object.assign(c, { enLigne: null, livraisons: null, couts: {}, parJour: c.parJour.map(({ jour }) => ({ jour, n: null })) });
  Object.assign(c.integres, { n: null, record: null });
  Object.assign(c.premierCoup, { n: null, sur: null, pourcent: null });
  Object.assign(c.delai, { minutes: null, lots: null });
});
const rienEnCours = () => vue((v) => {
  v.lots = []; v.regarder = []; v.journee = v.machines.map((m) => ({ machine: m.nom, barres: [] }));
  for (const [n, m] of Object.entries(v.complement.donnees.machines!)) Object.assign(m, { prises: 0, ecartee: undefined, temperature: n === 'est' ? undefined : 60 });
  v.complement.donnees.file = { n: 0, lots: [] };
  v.phrase = { etat: 'arret', titre: 'À l’arrêt', detail: 'aucun lot en cours' };
});
/** sud ne répond plus depuis 12 h 58 : il garde N106, et le journal a fait passer N105 en Relecture. */
const muette = () => vue((v) => {
  Object.assign(machineDe(v, 'sud'), { lu: a('12:58'), erreur: 'la connexion a expiré', erreurDepuis: a('12:58') });
  v.lots = v.lots.filter((l) => l.lot !== 'N105');
  v.lots.push(relecture('N105', { cle: 'alpha:N105', projet: 'alpha', note: 'relu sans verdict' }));
  Object.assign(lotDe(v, 'N106'), { signe: 'lu', note: 'lu à 12 h 58', actif: false, depuis: a('12:40') });
  v.regarder = [{ niveau: 'rouge', sujet: 'sud', texte: 'ne répond plus depuis 12 h 58, ses lots sont montrés tels qu’à cette heure', depuis: a('12:58') },
    ...v.regarder.filter((r) => r.sujet !== 'sud' && r.sujet !== 'N105')];
  v.phrase = { etat: 'coince', titre: 'Ça coince', detail: '1 machine muette, le reste avance' };
});
const moteurArrete = () => vue((v) => {
  v.lots = v.lots.filter((l) => l.machine !== 'nord' || l.lot === 'N102');
  Object.assign(v.complement.donnees, { moteur: { etat: 'arrete', depuis: a('14:00'), raison: 'arrêt du soir' } });
  v.complement.donnees.machines!.nord = { places: 3, prises: 1, temperature: 71 };
  v.regarder = [{ niveau: 'jaune', sujet: 'Moteur', texte: 'arrêté depuis 14 h 00 : arrêt du soir', depuis: a('14:00') }, ...v.regarder.filter((r) => r.sujet !== 'nord' && r.sujet !== 'N101')];
  v.phrase = { etat: 'arrete', titre: 'Moteur arrêté', detail: 'depuis 14 h 00, 2 se codent, 1 est relu' };
});
const correction = () => vue((v) => {
  v.lots.push(relecture('N111', { colonne: 'correction', regle: '8a', actif: true, refus: 3, note: '3 refus', depuis: a('15:20') }));
});
/** Le complément échoue depuis sa lecture de `lu` : le serveur garde ses dernières valeurs et dit l'échec (§ 6.2, « Donnée périmée »). */
const perimee = (lu: string) => vue((v) => {
  Object.assign(v.complement, { lu: a(lu), echec: 'délai dépassé' });
  // salle-complement.ts : au-delà de 2 min d’échec, le serveur n’envoie plus les valeurs
  if (Date.parse(v.maintenant) - Date.parse(a(lu)) > 120_000) Object.assign(v.complement, { donnees: null });
  for (const m of v.machines) m.creneaux = undefined; // sinon la page retomberait sur `creneaux` (§ 6.2)
  v.regarder = [...v.regarder.slice(0, 1), { niveau: 'jaune', sujet: 'Relevé des places', texte: 'ne répond plus : délai dépassé' }];
});

/**
 * Le tableau « Phrases des événements » du § 8, chaque type ; la phrase, sa couleur (null : ni vert, ni jaune, ni rouge) et le mot où la lire. Un groupe
 * tient dans les 4 lignes de [evenements]. Textes de REVUE, FINI, A_REVOIR, RELANCE, REFUS, RÉPONDU et LIVRÉ : formes du journal réel, telles que
 * test/salle*.test.ts les citent ; CODEX-PROUVÉ, CORRIGÉ-SUR-PLACE, LIVRAISON-BLOQUÉE et BLOQUÉ : formes de la fiche, le dépôt n'en a pas d'exemple.
 */
type Cas = [type: string, lot: string, texte: string, machine: string, phrase: string | null, couleur?: 'vert' | 'jaune' | 'rouge', mot?: string];
const PHRASES: Cas[][] = [
  [['LANCÉ', 'alpha:N601', 'nord', 'nord', 'N601 lancé sur nord'],
    ['FINI', 'alpha:N602', 'fini rc=1', 'nord', 'N602 arrêté sans finir', 'jaune', 'arrêté sans finir'],
    ['FINI', 'alpha:N603', 'fini rc=integre', 'nord', 'N603 codé, attend un relecteur'],
    ['RELECTURE', 'beta:N604', 'boréal, passe 1', '', 'N604 relu par boréal']],
  [['REVUE', 'beta:N605', '(tour/N605 d4b45c23b) : non conforme → .cadence/revues/N605.md', '', 'N605 à corriger'],
    ['CODEX-PROUVÉ', 'beta:N606', '2 défauts prouvés', '', 'N606 à corriger'],
    ['REVUE', 'beta:N607', 'indécis (session de revue arrêtée sans ligne VERDICT) → N607.md', '', 'N607 relu sans verdict'],
    ['CORRECTION-SUR-PLACE', 'gamma:N608', 'lancée', 'sud', 'N608 en correction']],
  [['CORRIGÉ-SUR-PLACE', 'gamma:N609', '1 commit', 'sud', 'N609 corrigé'],
    ['INTÉGRÉ', 'gamma:N610', 'sur la principale', '', 'N610 intégré', 'vert', 'intégré'],
    ['INTÉGRÉ-ÉCHEC', 'alpha:N611', 'conflit au report', '', 'N611 : entrée ratée', 'jaune', 'entrée ratée'],
    ['REVUE', 'alpha:N611', '(tour/N611 a1b2c3d4e) : conforme → .cadence/revues/N611.md', '', 'N611 conforme']],
  [['SUITE-ÉCHEC', 'alpha:N612', 'porte rouge', '', 'N612 : entrée ratée', 'jaune', 'entrée ratée'],
    ['REVUE', 'alpha:N612', 'conforme → .cadence/revues/N612.md', '', 'N612 conforme'],
    ['LIVRÉ', 'gamma', 'en ligne au sha 1a2b3c4', '', 'gamma mis en ligne', 'vert', 'mis en ligne'],
    ['LIVRAISON-BLOQUÉE', 'beta', 'essai rouge', '', 'beta : mise en ligne bloquée', 'jaune', 'mise en ligne bloquée']],
  [['QUESTION', 'beta:N613', '(sud) : garder les deux formats ?', 'sud', 'N613 pose une question', 'jaune', 'pose une question'],
    ['RÉPONDU', 'beta:N614', 'recommandation du run acceptée par le lead', 'sud', 'réponse donnée à N614'],
    ['BLOQUÉ', 'gamma:N615', 'push refusé', 'sud', 'N615 bloqué', 'rouge', 'bloqué'],
    ['RELANCE', 'gamma:N616', 'arrêté sans commit (rc=1), relancé au prochain passage', '', 'N616 relancé']],
  [['BLOQUÉ', 'est', 'disque plein', 'est', 'est bloqué', 'rouge', 'bloqué'],
    ['REFUS', 'gamma:N617', 'trop chaude', 'sud', 'N617 non lancé sur sud', 'jaune', 'non lancé sur'],
    // le même lot, à une minute : une seule ligne
    ['A_REVOIR', 'alpha:N618', '2 commit(s) gardés sur la branche tour/N618 jusqu’à la revue', 'nord', 'N618 codé, attend un relecteur'],
    ['FINI', 'alpha:N618', 'fini rc=0', 'nord', 'N618 codé, attend un relecteur']],
  // absents du tableau : omis
  [['LEÇONS', 'alpha:N691', '2 leçons', '', null], ['SUITE', 'alpha:N692', 'porte', '', null], ['VOISINS', 'alpha:N693', 'N601', '', null],
    ['LANCÉ', 'alpha:N619', 'est', 'est', 'N619 lancé sur est']],
];
/** Les événements d'un groupe, le plus récent d'abord, à une minute l'un de l'autre, avec la phrase que le serveur leur joint : une par fait, au plus ancien. */
const journalDe = (cas: Cas[]) => cas.map(([type, lot, texte, machine, phrase, niveau], i): Evenement => {
  const dite = phrase && !cas.slice(i + 1).some((c) => c[4] === phrase) ? { phrase: { texte: phrase, ...(niveau ? { niveau } : {}) } } : {};
  return { ...evenement(`15:${40 - i}`, type, lot, texte, machine), ...dite };
});
/** Ce que `zone` dit mal de ces événements : phrase absente ou doublée, couleur fausse, type qui devait être omis. */
async function phrasesFausses(p: Page, zone: string, cas: Cas[]) {
  const texte = (await p.texte(zone)).replace(/[\s\u00a0\u202f]+/g, ' '), fautes: string[] = [];
  for (const [type, lot, , , phrase, couleur, mot] of cas) {
    const nom = lot.split(':').at(-1)!;
    if (phrase === null) { if (texte.includes(nom)) fautes.push(`${type} : ${nom} devait être omis`); continue; }
    if (!presents(texte, [phrase]).length) { fautes.push(`${type} : « ${phrase} » absent`); continue; }
    if (texte.replaceAll(' ', '').split(phrase.replaceAll(' ', '')).length !== 2) fautes.push(`${type} : « ${phrase} » plus d'une fois`);
    const lue = await p.lire((q: string, l: string, m: string) => {
      const simple = (t: string | null) => (t ?? '').replace(/[\s\u00a0\u202f]+/g, ' ');
      const li = [...document.querySelectorAll(`${q} li`)].filter((e) => e.checkVisibility() && simple(e.textContent).replaceAll(' ', '').includes(l.replaceAll(' ', '')))[0];
      if (!li) return null;
      const w = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if (simple(n.textContent).includes(m)) return getComputedStyle(n.parentElement!).color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
      return null;
    }, zone, phrase, mot ?? phrase.split(' ').at(-1)!);
    const t = lue && teinte(lue);
    if (couleur ? t !== couleur : t === null || ['vert', 'jaune', 'rouge'].includes(t)) fautes.push(`${type} : « ${phrase} » en ${t} au lieu de ${couleur ?? 'blanc'}`);
  }
  return fautes;
}

const RACINE = join(import.meta.dirname, '..');
/** La vue que le vrai serveur compose de son propre jeu (test/salle-parcours.test.ts l'écrit). */
const vraieVue = () => JSON.parse(readFileSync(join(RACINE, 'test', 'fixtures', 'salle-places', 'vue.json'), 'utf8')) as VueSalle;

// Le contrôle des types de la porte (`tsc --noEmit`) couvre test/, que vitest joue sans rien typer.
it('L1348 : les fichiers d’acceptation passent le contrôle des types du projet (tsconfig.json)', () => {
  const lu = ts.readConfigFile(join(RACINE, 'tsconfig.json'), (f) => ts.sys.readFile(f)).config as unknown;
  const config = ts.parseJsonConfigFileContent(lu, ts.sys, RACINE);
  const programme = ts.createProgram(config.fileNames.filter((f) => f.includes('test/salle-acceptation')), { ...config.options, noEmit: true });
  // une dépendance déclarée que cette copie n'a pas installée (TS2307) tient à l'installation, pas au code : npm ci la pose
  const pasInstallee = (d: ts.Diagnostic) => d.code === 2307 && !existsSync(join(RACINE, 'node_modules', 'axe-core'))
    && ts.flattenDiagnosticMessageText(d.messageText, ' ').includes('\'axe-core\'');
  expect(ts.getPreEmitDiagnostics(programme).filter((d) => !pasInstallee(d)).map((d) => `${relative(RACINE, d.file?.fileName ?? '')} TS${d.code}`)).toEqual([]);
}, 60_000);

/** Les signes qu'une carte peut porter : le compilateur exige ici chacun de ceux du serveur, et aucun autre. */
const SIGNES: Record<SigneLot, true> = { lu: true, bloque: true, question: true, attente: true, ratee: true, lent: true, entrop: true, horslot: true };
const ARRETENT_LA_DUREE: readonly string[] = ['lu', 'bloque', 'question', 'attente'];
/** Ce qui, dans une vue, n'a pas la forme que le serveur envoie ; vide sur sa propre vue. */
function ecarts(v: VueSalle): string[] {
  const fautes: string[] = [], dire = (vrai: unknown, faute: string) => { if (vrai) fautes.push(faute); };
  for (const l of v.lots ?? []) {
    dire(l.signe && !Object.hasOwn(SIGNES, l.signe), `${l.lot} : signe ${l.signe}`);
    dire(!l.regle && l.signe !== 'horslot', `${l.lot} : sans regle`);
    dire(!l.machine !== (l.rang === undefined), `${l.lot} : rang hors d’une rivière, ou rivière sans rang`);
    dire(l.signe === 'entrop' && !l.enTrop, `${l.lot} : en trop sans enTrop`);
    dire(l.machine && ARRETENT_LA_DUREE.includes(l.signe ?? '') && !l.jusqua, `${l.lot} : durée sans jusqua`);
    dire(l.jusqua && l.jusqua < l.depuis, `${l.lot} : jusqua avant depuis`);
  }
  for (const [colonne, m] of Object.entries(v.moyennes ?? {})) dire(m !== null && typeof m.minutes !== 'number', `moyennes.${colonne} : pas { minutes, mesures }`);
  for (const e of v.evenements) dire(e.type !== e.type.toLowerCase(), `type ${e.type} en majuscules`);
  for (const m of v.machines) dire(m.lu !== undefined && typeof m.lu !== 'string', `${m.nom} : lu ${String(m.lu)}`);
  dire(v.complement?.donnees?.file && 'lue' in v.complement.donnees.file, 'complement.file.lue : le serveur l’écrit dans afaire');
  return [...new Set(fautes)];
}

it('L1348 : le jeu figé a les formes que le serveur envoie, dans chaque état', () => {
  const vraie = vraieVue();
  expect(ecarts(vraie), 'le contrôle lui-même, sur la vraie vue').toEqual([]);
  const etats = { normal: vue(), charge: vueChargee(), vingt: vingtARegarder(), premierChargement: premierChargement(), rienEnCours: rienEnCours(),
    muette: muette(), moteurArrete: moteurArrete(), correction: correction(), perimee: perimee('15:39'), sansSource: sansSource() };
  const absents = Object.keys(vraie).filter((k) => !(k in vue())).map((k) => `champ du serveur absent du jeu : ${k}`);
  expect([...absents, ...Object.entries(etats).flatMap(([nom, v]) => ecarts(v).map((f) => `${nom} : ${f}`))]).toEqual([]);
  // salle-complement.ts : au-delà de 2 min d'échec, le serveur n'envoie plus les valeurs
  expect([perimee('15:41').complement.donnees === null, perimee('15:39').complement.donnees]).toEqual([false, null]);
});

const NOMS = { connus: ['alpha', 'beta', 'gamma'], machines: ['nord', 'sud', 'est'] };
/** Les phrases portées, à leur événement ; espaces insécables et apostrophes ramenées à une forme. */
const phrasesDe = (evs: readonly Evenement[]) => evs.map((e) => (e.phrase
  ? `${e.lot} : ${e.phrase.texte.replace(/[\u00a0\u202f]/g, ' ').replaceAll('’', '\'')} [${e.phrase.niveau ?? 'blanc'}]` : ''));

it('L1348 : les phrases du jeu figé sont celles que le serveur compose des mêmes lignes', () => {
  for (const evs of [vue().evenements, journalDe(PHRASES.flat())]) {
    const lignes: Evenement[] = evs.map((e) => ({ ...e, phrase: undefined }));
    const serveur = phrasesDe(avecPhrases(lignes, [], indexerLignes(lignes, NOMS), NOMS));
    expect(serveur.filter(Boolean).length).toBeGreaterThan(10);
    expect(phrasesDe(evs)).toEqual(serveur);
  }
});

it('L1348 : la vue servie porte « À faire », les rivières et les totaux structurés du serveur', () => {
  const v = vue();
  expect([v.afaire?.n, v.rivieres?.length, v.totaux.entree?.n, v.totaux.entree?.ratees, v.totaux.tests]).toEqual([42, 3, 2, 2, 0]);
});

it('L1348 : totaux, rivières et « À faire » du jeu se comptent comme le serveur les compte, sur sa propre vue', () => {
  const vraie = vraieVue();
  expect(composer(vraie)).toEqual({ totaux: vraie.totaux, rivieres: vraie.rivieres, afaire: vraie.afaire });
});

// Joué partout, sans navigateur : un fichier dont tous les tests sont sautés ne fait pas son ménage et compte « non joué » (L1003).
it('jeu figé du critère 10 : des noms inventés, chaque lot à une seule place', () => {
  const v = vue();
  expect([...new Set(v.lots.map((l) => l.projet))].sort()).toEqual(['alpha', 'beta', 'gamma']);
  expect(new Set(v.lots.map((l) => l.cle)).size).toBe(v.lots.length);
});

it('lecture des textes : espace insécable, apostrophe et balise entre deux mots ne comptent pas ; un nombre ou un mot voisin n’est pas pris pour l’attendu', () => {
  expect(manquants('muette depuis\u00a012\u202fh\u00a058, à l\'arrêt, 8lots', ['muette depuis 12 h 58', 'à l’arrêt', '8 lots'])).toEqual([]);
  expect(manquants('18 lots, 1 place fermées, 23 h 290', ['8 lots', '1 place fermée', '23 h 29'])).toEqual(['8 lots', '1 place fermée', '23 h 29']);
  expect(presents('« non mesuré » (`N105`)', ['non mesuré', 'N105', 'N10'])).toEqual(['non mesuré', 'N105']);
});

describe.skipIf(!process.env.CADENCE_ACCEPTATION)('L1348 — critère 10, les états du § 8', () => {
  it('critère 10a, Normal : textes de [etat] [phrase] [regarder] [afaire] [evenements] [machine] [relecture] [correction] [entree] [legende]', async () => {
    const p = await ouvrirSalle(vue());
    expect(await p.manque('etat', ['15 h 42'])).toEqual([]);
    expect(await p.manque('connexion', ['En direct, 17 mars'])).toEqual([]);
    expect(await p.manque('mouvement', ['Arrêter le mouvement'])).toEqual([]);
    expect(await p.manque('phrase', ['Ça avance', '5 se codent, 1 est relu, 1 pose une question'])).toEqual([]);
    expect(await p.manque('regarder', ['6 à regarder', 'N105', '« Faut-il garder l’ancien format de date dans l’export, ou le remplacer partout ? »'])).toEqual([]);
    expect(await p.manque('afaire', ['À faire', '42', 'Le prochain', 'N301', 'alpha', 'Voir la file'])).toEqual([]);
    expect(await p.manque('evenements', ['Derniers événements', '15 h 37', 'N104/relais-nuit lancé sur nord', 'N108 relu par boréal', 'N108 codé, attend un relecteur', 'N211 intégré', 'Journal complet'])).toEqual([]);
    expect(await p.manque('parcours', ['Machines', '6 lots, 6 places', 'Code', '6 lots, 28 min en moyenne', 'Tests', '0 lot, 17 min', 'Rien ici', 'Relecture', '1 lot, 9 min en moyenne',
      'refusé', 'corrigé', 'Correction', '0 en cours, 0 en file', 'Rien à corriger', 'Entrée', '2 lots ratés', '1 place libre'])).toEqual([]);
    expect((await riviere(p, 'nord'))!.texte).toMatch(/4 lots, 3 places.*71 °C/);
    expect((await riviere(p, 'sud'))!.texte).toContain('2 lots, 2 places');
    expect((await riviere(p, 'sud'))!.texte).toContain('88 °C, trop chaude');
    expect((await riviere(p, 'est'))!.texte).toContain('température inconnue');
    expect(await teinteDe(p, z('machine'), '4 lots, 3 places')).toBe('jaune');
    expect(await p.manque('relecture', ['N108', 'par boréal', '6 min'])).toEqual([]);
    expect(await p.manque('legende', ['Comment lire', 'Barre', 'le temps déjà passé', 'Trait blanc', 'la durée moyenne', 'Jaune', 'à regarder', 'Rouge', 'en panne', 'Cadre tireté', 'en trop, en attente'])).toEqual([]);
    expect((await carte(p, 'N101'))!.texte).toMatch(/1 h 05.*2 fois plus/);
  }, 60_000);

  it('critère 10b, Normal : textes de [temps] [histoire] [journee] [resultats] [cadran], puis [plus] à 2464×1290', async () => {
    const p = await ouvrirSalle(vue());
    expect(await p.manque('temps', ['Où passe le temps d’un lot', '52 min d’attente sur alpha', 'alpha', '6 lots', 'Autres', '5 lots', '2 h 24', '1 h 17', 'Attente 52 / 9', 'Code 41 / 33', 'Tests 18 / 15', 'Relecture 12 / 8', 'Correction 21 / 12'])).toEqual([]);
    await p.attendre('l’histoire de N211', 5000, () => document.querySelector('[data-testid="histoire"]')!.textContent!.includes('N211'));
    expect(await p.manque('histoire', ['Histoire de N211', 'Tout lire', 'alpha, 3 h 21, dont 37 min à corriger, 20 min à relire, 1 h 18 d’attente'])).toEqual([]);
    expect(await p.manque('journee', ['La journée des machines', 'Une barre, un lot. Pleine : en cours. Contour : fini.', 'nord', 'sud', 'est', 'Aucun lot aujourd’hui'])).toEqual([]);
    expect(await p.manque('resultats', ['Intégrés aujourd’hui', '11', '15 hier', 'record 74 le 3', 'Tout voir', '15 h 31', 'N211', 'N210', 'N209', 'En ligne aujourd’hui', '4', '6 hier', 'Plus vite qu’avant ?', 'En tableau',
      'Lots intégrés', 'en baisse', 'rouge sous 8', 'Du premier coup', '47 %', 'pareil', 'rouge sous 40 %', 'Durée d’un lot', '1 h 35', 'plus courte', 'rouge dès 8 h', 'le 16', 'haut : 74 lots', 'haut : 100 %', 'haut : 6 h', 'aujourd’hui'])).toEqual([]);
    expect(await p.lire(() => document.querySelectorAll('[data-testid="cadran"]').length)).toBe(3);
    await p.taille(2464, 1290);
    expect(await p.manque('plus', ['Journal complet', 'Travail hors lot', 'Aucun en ce moment', 'Coût par étape, aujourd’hui', 'au moins 31,40 $', 'compris dans Code', '7,05 $', 'inconnu'])).toEqual([]);
    expect(await p.texte(z('journal-ouvrir')), 'le journal est à l’écran : pas de bouton').toBe('');
  }, 60_000);

  it('critère 10a, phrases des événements : chaque type du tableau dans [evenements], sa phrase, sa couleur ; FINI et A_REVOIR en une ligne ; types absents omis', async () => {
    const p = await ouvrirSalle(vue()), fautes: string[] = [];
    for (const cas of PHRASES) {
      await p.pousser(vue((v) => { v.evenements = journalDe(cas); }));
      fautes.push(...await phrasesFausses(p, z('evenements'), cas));
    }
    expect(fautes).toEqual([]);
  }, 60_000);

  it('critère 10b, phrases des événements : les mêmes, toutes, dans le journal complet de [detail]', async () => {
    const p = await ouvrirSalle(vue((v) => { v.evenements = journalDe(PHRASES.flat()); }));
    await p.clic(z('journal-ouvrir'));
    expect(await phrasesFausses(p, z('detail'), PHRASES.flat())).toEqual([]);
  }, 60_000);

  it('critère 10a, Donnée périmée : le complément échoue, ses valeurs restent 2 min suivies de leur heure, puis sont absentes ; « Relevé des places » dans [regarder]', async () => {
    const p = await ouvrirSalle(perimee('15:41'));
    expect((await riviere(p, 'nord'))!.texte).toMatch(/4 lots, 3 places.*71 °C.*à 15 h 41/);
    expect(await p.manque('afaire', ['42', 'à 15 h 41'])).toEqual([]);
    expect(await p.manque('regarder', ['Relevé des places', 'ne répond plus : délai dépassé'])).toEqual([]);
    expect(await teinteDe(p, z('regarder'), 'Relevé des places')).toBe('jaune');

    await p.pousser(perimee('15:39')); // plus de 2 min
    const nord = (await riviere(p, 'nord'))!.texte;
    expect(presents(nord, ['4 lots', 'température inconnue'])).toEqual(['4 lots', 'température inconnue']);
    expect(presents(`${nord} ${(await riviere(p, 'sud'))!.texte} ${await p.texte(z('parcours'))}`, ['3 places', '2 places', '6 places', '71 °C', '88 °C', 'trop chaude', 'à 15 h 39'])).toEqual([]);
    expect(await p.manque('afaire', ['–', 'non mesuré'])).toEqual([]);
    expect(presents(await p.texte(z('afaire')), ['42', 'N301'])).toEqual([]);
    expect(await p.manque('regarder', ['Relevé des places', 'ne répond plus : délai dépassé'])).toEqual([]);
  }, 60_000);

  it('critère 10b, Donnée périmée : au-delà de 2 min, le travail hors lot de [plus] est « non mesuré »', async () => {
    const p = await ouvrirSalle(perimee('15:39'), 2464, 1290);
    expect(await p.manque('plus', ['Travail hors lot', 'non mesuré'])).toEqual([]);
    expect(presents(await p.texte(z('plus')), ['Aucun en ce moment'])).toEqual([]);
  }, 60_000);

  it('critère 10a, Tests occupés : la carte [lot] est dans Tests, sur sa rangée, dans la rivière de sa [machine]', async () => {
    const p = await ouvrirSalle(vue((v) => { Object.assign(lotDe(v, 'N106'), { colonne: 'tests' }); }));
    const [code, test, voisin] = [await carte(p, 'N102'), await carte(p, 'N106'), await carte(p, 'N105')];
    expect(test!.x, 'à droite de toute la colonne Code').toBeGreaterThanOrEqual(code!.x + code!.w - 1);
    expect(test!.y - voisin!.y, 'la rangée qui suit celle de N105, 46 px plus bas').toBeCloseTo(46, 0);
    expect(test!.texte).toMatch(/N106.*gamma.*21 min/);
    expect(await p.manque('parcours', ['5 lots, 28 min en moyenne', '1 lot, 17 min'])).toEqual([]);
    expect(presents(await p.texte(z('parcours')), ['Rien ici'])).toEqual([]);
  }, 60_000);

  it('critère 10b, Tests occupés et Zone rouge : premier coup en rouge, « zone rouge » dans [resultats]', async () => {
    const p = await ouvrirSalle(vue((v) => {
      Object.assign(lotDe(v, 'N106'), { colonne: 'tests' });
      Object.assign(v.chiffres.premierCoup, { n: 2, sur: 15, pourcent: 13, rouge: true });
      v.performance.jours.at(-1)!.premierCoup = { n: 2, sur: 15 };
    }));
    expect(await p.manque('resultats', ['13 %', 'zone rouge', 'rouge sous 40 %'])).toEqual([]);
    expect(await teinteDe(p, z('resultats'), '13 %')).toBe('rouge');
    expect(await teinteDe(p, z('resultats'), 'zone rouge')).toBe('rouge');
  }, 60_000);

  it('critère 10a, Premier chargement : « Lecture en cours » dans [phrase], les titres, aucun 0 et aucune valeur inventée de [etat] à [legende]', async () => {
    const p = await ouvrirSalle(premierChargement());
    expect(await p.manque('phrase', ['Lecture en cours', '3 machines'])).toEqual([]);
    expect(await p.manque('parcours', ['Machines', 'Code', 'Tests', 'Relecture', 'Correction', 'Entrée', 'nord', 'sud', 'est'])).toEqual([]);
    expect(await p.manque('afaire', ['À faire', '–', 'non mesuré'])).toEqual([]);
    const textes = [await p.texte(z('afaire')), await p.texte(z('regarder')), await p.texte(z('evenements')), await p.texte(z('parcours'))].join(' ');
    expect(textes.match(/\d+/g) ?? [], 'aucun nombre : rien n’est lu').toEqual([]);
    expect(await p.lire(() => document.querySelectorAll('[data-testid="lot"]').length)).toBe(0);
  }, 60_000);

  it('critère 10b, Premier chargement : [resultats] [cadran] « non mesuré », aucun 0 dans [temps] [histoire] [resultats]', async () => {
    const p = await ouvrirSalle(premierChargement());
    const resultats = await p.texte(z('resultats'));
    expect(await p.manque('resultats', ['Intégrés aujourd’hui', 'En ligne aujourd’hui', 'Plus vite qu’avant ?', 'non mesuré'])).toEqual([]);
    expect(presents(resultats, ['0', '0 %', '0 min', '0 hier'])).toEqual([]);
    expect(await p.manque('temps', ['Pas encore assez de lots pour le dire'])).toEqual([]);
    expect(await p.manque('histoire', ['Touchez un lot pour lire son histoire'])).toEqual([]);
    expect(presents(`${await p.texte(z('temps'))} ${await p.texte(z('histoire'))}`, ['0', '0 min', '0 lot'])).toEqual([]);
  }, 60_000);

  it('critère 10a, Rien en cours : « À l’arrêt » dans [phrase], places libres, textes de vide de [regarder] [afaire] [relecture] [correction] [entree], eau immobile', async () => {
    const p = await ouvrirSalle(rienEnCours());
    expect(await p.manque('phrase', ['À l’arrêt', 'aucun lot en cours'])).toEqual([]);
    expect(await p.manque('regarder', ['Rien à regarder'])).toEqual([]);
    expect(await p.manque('afaire', ['0', 'rien en attente'])).toEqual([]);
    expect(await p.texte(z('afaire-ouvrir')), 'file vide : pas de bouton').toBe('');
    expect(await p.manque('parcours', ['3 places libres', '2 places libres', '1 place libre', 'Rien ici', 'Rien à corriger', 'Personne n’attend', '0 lot, 28 min en moyenne'])).toEqual([]);
    expect(await p.manque('entree', ['Personne n’attend'])).toEqual([]);
    expect(await p.manque('correction', ['Rien à corriger'])).toEqual([]);
    expect(await p.manque('relecture', ['Rien ici'])).toEqual([]);
    expect(await animations(p), 'l’eau ne coule pas').toBe(0);
    // places inconnues : la rivière le dit autrement
    await p.pousser(vue((v) => { v.lots = sansMachine(v, 'est'); machineDe(v, 'est').creneaux = undefined; delete v.complement.donnees.machines!.est; }));
    expect(await p.manque('parcours', ['Aucun lot', '6 lots, 5 places'])).toEqual([]);
  }, 60_000);

  it('critère 10b, Rien en cours : textes de vide de [journee] et de [temps]', async () => {
    const p = await ouvrirSalle(vue((v) => { const r = rienEnCours(); Object.assign(v, { lots: [], regarder: [], phrase: r.phrase, journee: r.journee, complement: r.complement, temps: { fenetre: 14, groupes: [] } }); }));
    expect((await p.texte(z('journee'))).replaceAll('’', '\'').match(/Aucun lot aujourd'hui/g) ?? []).toHaveLength(3);
    expect(await p.manque('temps', ['Pas encore assez de lots pour le dire'])).toEqual([]);
  }, 60_000);

  it('critère 10a, Machine muette : rivière rouge sombre, « 1 lot » sans places, « muette depuis 12 h 58 », cartes [lot] tiretées « lu à 12 h 58 » immobiles, [regarder] et [phrase] en rouge', async () => {
    const p = await ouvrirSalle(muette());
    const sud = (await riviere(p, 'sud'))!;
    expect(sud.fond).toBe('rouge');
    expect(presents(sud.texte, ['1 lot', 'muette depuis 12 h 58'])).toEqual(['1 lot', 'muette depuis 12 h 58']);
    expect(presents(sud.texte, ['2 places', '1 lot, 2 places', '88 °C', 'place libre'])).toEqual([]);
    expect(await teinteDe(p, z('machine'), 'muette depuis')).toBe('rouge');
    expect((await riviere(p, 'nord'))!.fond, 'les autres rivières restent bleues').toBe('bleu');
    const c = (await carte(p, 'N106'))!;
    expect(c.texte).toContain('lu à 12 h 58');
    expect(c.cadres.filter((k) => k.startsWith('dashed'))).not.toEqual([]);
    expect(c.bouge).toBe(false);
    expect(await mouvements(p, 'sud'), 'rien ne bouge dans la rivière muette, eau comprise').toBe(0);
    expect(await mouvements(p, 'nord'), 'l’eau de nord coule').toBeGreaterThan(0);
    expect(await barre(p, 'N106'), 'barre grise').toBeLessThan(0.7 * await barre(p, 'N102'));
    expect(await p.manque('parcours', ['5 lots, 4 places'])).toEqual([]);
    // le journal dit la suite de N105 : il a quitté la rivière
    expect(await p.manque('relecture', ['N105', 'relu sans verdict'])).toEqual([]);
    expect(await p.lire(() => [...document.querySelectorAll('[data-testid="lot"]')].filter((e) => e.checkVisibility() && e.textContent!.includes('N105')).length)).toBe(1);
    expect(await p.manque('regarder', ['sud', 'ne répond plus depuis 12 h 58, ses lots sont montrés tels qu’à cette heure'])).toEqual([]);
    expect(await teinteDe(p, z('regarder'), 'à regarder')).toBe('rouge');
    expect(await p.manque('phrase', ['Ça coince', '1 machine muette, le reste avance'])).toEqual([]);
    expect(await teinteDe(p, z('phrase'), 'Ça coince')).toBe('rouge');
    // le bord de la rivière muette est tireté rouge : le long de son fond, des points rouges clairs et des trous
    const bord = await surEcran(p, (px, l, [x, y, w, h]: number[]) => {
      const clair = (i: number) => px[i]! > 200 && px[i + 1]! < 190 && px[i + 2]! < 190;
      let mieux = { n: 0, trous: 0 };
      for (let j = y! - 14; j < y! + h! + 14; j++) { let n = 0, trous = 0, avant = false; for (let i = x!; i < x! + w!; i++) { const c2 = clair((j * l + i) * 4); if (c2) n++; if (avant && !c2) trous++; avant = c2; } if (n > mieux.n) mieux = { n, trous }; }
      return mieux;
    }, await p.lire((q: string) => { const e = [...document.querySelectorAll(q)].find((x) => x.textContent!.includes('muette depuis'))!.getBoundingClientRect(); return [Math.round(e.x) + 40, Math.round(e.y), 80, Math.round(e.height)]; }, z('machine')));
    expect(bord.n).toBeGreaterThan(20);
    expect(bord.trous).toBeGreaterThan(2);
  }, 60_000);

  it('critère 10a, Machine jamais lue en erreur : rivière rouge sans carte, « lots inconnus », « ne répond pas » dans [regarder]', async () => {
    const p = await ouvrirSalle(vue((v) => {
      Object.assign(machineDe(v, 'est'), { lu: undefined, erreur: 'hôte introuvable', erreurDepuis: a('15:30') });
      v.regarder.unshift({ niveau: 'rouge', sujet: 'est', texte: 'ne répond pas, ses lots sont inconnus', depuis: a('15:30') });
      v.phrase = { etat: 'coince', titre: 'Ça coince', detail: '1 machine muette, le reste avance' };
    }));
    const est = (await riviere(p, 'est'))!;
    expect(est.fond).toBe('rouge');
    expect(est.texte.toLowerCase()).toContain('lots inconnus');
    expect(await p.manque('parcours', ['Lots inconnus', '6 lots, 5 places'])).toEqual([]);
    expect(presents(est.texte, ['1 place', '1 place libre', '0 lot'])).toEqual([]);
    expect(await p.manque('regarder', ['7 à regarder', 'est', 'ne répond pas, ses lots sont inconnus'])).toEqual([]);
  }, 60_000);

  it('critère 10a, Machine figée : « figée depuis 15 h 20 » en jaune dans [machine], rivière bleue, places gardées, cartes [lot] immobiles', async () => {
    const p = await ouvrirSalle(vue((v) => {
      Object.assign(machineDe(v, 'sud'), { figeDepuis: a('15:20') });
      for (const l of v.lots) if (l.machine === 'sud') Object.assign(l, { signe: 'lu', note: 'lu à 15 h 20', actif: false });
      v.regarder = [{ niveau: 'jaune', sujet: 'sud', texte: 'n’envoie plus rien depuis 15 h 20', depuis: a('15:20') }, ...v.regarder.filter((r) => r.sujet !== 'sud')];
    }));
    const sud = (await riviere(p, 'sud'))!;
    expect(sud.fond).toBe('bleu');
    expect(presents(sud.texte, ['2 lots, 2 places', 'figée depuis 15 h 20'])).toEqual(['2 lots, 2 places', 'figée depuis 15 h 20']);
    expect(await teinteDe(p, z('machine'), 'figée depuis')).toBe('jaune');
    for (const lot of ['N105', 'N106']) expect(await carte(p, lot)).toMatchObject({ bouge: false, texte: expect.stringContaining('lu à 15 h 20') as string });
    for (const lot of ['N105', 'N106']) expect(await barre(p, lot), `${lot} : barre grise`).toBeLessThan(0.7 * await barre(p, 'N102'));
    expect(await mouvements(p, 'sud'), 'rien ne bouge dans la rivière figée, eau comprise').toBe(0);
    expect(await p.manque('regarder', ['n’envoie plus rien depuis 15 h 20'])).toEqual([]);
    expect(await p.manque('parcours', ['6 lots, 6 places'])).toEqual([]);
  }, 60_000);

  it('critère 10a, Lot bloqué : carte [lot] à bord rouge de 2 px, « bloqué », première de sa rivière ; [regarder] et [phrase] le disent', async () => {
    const p = await ouvrirSalle(vue((v) => {
      Object.assign(lotDe(v, 'N106'), { signe: 'bloque', note: 'bloqué', actif: false, rang: 1 });
      Object.assign(lotDe(v, 'N105'), { rang: 2 });
      v.lots.sort((x, y) => Number(y.signe === 'bloque') - Number(x.signe === 'bloque'));
      v.regarder.unshift({ niveau: 'rouge', sujet: 'N106', projet: 'gamma', texte: 'bloqué : push refusé au sha 94b1293', depuis: a('15:38') });
      v.phrase = { etat: 'coince', titre: 'Ça coince', detail: '1 lot bloqué, le reste avance' };
    }));
    const c = (await carte(p, 'N106'))!;
    expect(c.cadres).toContain('solid 2px rouge');
    expect(c.texte).toMatch(/N106.*gamma.*bloqué/);
    expect(c.bouge).toBe(false);
    expect(await teinteDe(p, ETATS, 'bloqué')).toBe('rouge');
    expect(c.y).toBeLessThan((await carte(p, 'N105'))!.y);
    const barre = await surEcran(p, (px, l, x: number, y: number) => [...px.slice((y * l + x) * 4, (y * l + x) * 4 + 3)], Math.round(c.x + 5), Math.round(c.y + 10));
    expect(teinte(barre), 'la barre est rouge sombre').toBe('rouge');
    expect(await p.manque('regarder', ['7 à regarder', 'N106', 'gamma', 'bloqué : push refusé au sha 94b1293'])).toEqual([]);
    expect(await p.manque('phrase', ['Ça coince', '1 lot bloqué, le reste avance'])).toEqual([]);
  }, 60_000);

  it('critère 10a, Moteur arrêté : [phrase] jaune, « 1 place fermée », « 2 places fermées » dans [parcours], les lots partis continuent', async () => {
    const p = await ouvrirSalle(moteurArrete());
    expect(await p.manque('phrase', ['Moteur arrêté', 'depuis 14 h 00'])).toEqual([]);
    expect(await teinteDe(p, z('phrase'), 'Moteur arrêté')).toBe('jaune');
    expect(await p.manque('parcours', ['2 places fermées', '1 place fermée'])).toEqual([]);
    expect(presents(await p.texte(z('parcours')), ['1 place libre', '2 places libres'])).toEqual([]);
    expect(await p.manque('regarder', ['Moteur', 'arrêté depuis 14 h 00 : arrêt du soir'])).toEqual([]);
    expect((await carte(p, 'N102'))!.bouge, 'un lot parti avance encore').toBe(true);
  }, 60_000);

  it('critère 10a, page coupée : « Coupé depuis » dans [connexion], tout reste affiché de [regarder] à [entree], rien ne bouge', async () => {
    const p = await ouvrirSalle(vue());
    const avant = await p.texte(z('parcours'));
    p.serveur.couper();
    await p.attendre('« Coupé depuis »', 25_000, () => document.querySelector('[data-testid="connexion"]')!.textContent!.includes('Coupé depuis'));
    expect((await p.texte(z('connexion'))).replace(/[\s\u00a0\u202f]+/g, ' ')).toMatch(/Coupé depuis 15 h 4[23], dernières données affichées/);
    expect(await teinteDe(p, z('connexion'), 'Coupé depuis')).toBe('rouge');
    expect(await p.texte(z('parcours'))).toBe(avant);
    expect(await p.manque('regarder', ['6 à regarder'])).toEqual([]);
    expect(await animations(p)).toBe(0);
  }, 60_000);

  it('critère 10a, Correction en cours : carte [lot] pleine dans [correction], « 1 en cours, 0 en file », « 3 refus », barre sur la moyenne de Correction, les flèches coulent', async () => {
    const p = await ouvrirSalle(correction());
    expect(await p.manque('correction', ['N111', 'beta', '22 min', '3 refus'])).toEqual([]);
    expect(await p.manque('parcours', ['1 en cours, 0 en file'])).toEqual([]);
    const c = (await carte(p, 'N111'))!;
    expect(c.cadres.filter((k) => k.startsWith('dashed'))).toEqual([]);
    expect(c.bouge).toBe(true);
    // 22 min pour une moyenne de 22 : la barre s'arrête à la moitié de la carte
    const fond = await surEcran(p, (px, l, x: number, y: number, w: number) => [0.02, 0.35, 0.65, 0.98].map((k) => { const i = (y * l + Math.round(x + k * w)) * 4; return [px[i]!, px[i + 1]!, px[i + 2]!]; }), Math.round(c.x), Math.round(c.y + c.h / 2), c.w);
    expect(fond[1], 'la barre va jusqu’à la moyenne').not.toEqual(fond[3]);
    expect(Math.max(...fond[2]!.map((v, i) => Math.abs(v - fond[3]![i]!))), 'et pas au-delà').toBeLessThan(40);
    // les deux flèches : un trait animé à gauche de « refusé » ou de « corrigé », sous Relecture
    const coulent = await p.lire(() => {
      const r = document.querySelector('[data-testid="relecture"]')!.getBoundingClientRect(), t = document.querySelector('[data-testid="correction"]')!.getBoundingClientRect();
      return document.getAnimations().filter((x) => x.playState === 'running').map((x) => (x.effect as KeyframeEffect).target!.getBoundingClientRect())
        .filter((b) => b.left >= r.left - 20 && b.right <= r.right + 20 && b.top >= r.top && b.bottom <= t.top + 40 && b.height > 20 && b.width < 12).length;
    });
    expect(coulent).toBe(2);
    // en file seulement : tireté, sans mouvement
    await p.pousser(vue((v) => { v.lots.push(relecture('N111', { colonne: 'correction', regle: '8b', refus: 3, note: '3 refus, en file' })); }));
    expect(await p.manque('parcours', ['0 en cours, 1 en file', '3 refus, en file'])).toEqual([]);
    expect((await carte(p, 'N111'))!.cadres.filter((k) => k.startsWith('dashed'))).not.toEqual([]);
  }, 60_000);

  it('critère 10a, Entrée ratée : cartes [lot] jaunes « ratée » dans [entree], barrage « fermé », entrée groupée dans [regarder]', async () => {
    const p = await ouvrirSalle(vue());
    expect(await p.manque('entree', ['N109', 'N110', 'ratée', '1 h 32', '24 min'])).toEqual([]);
    expect(await p.manque('parcours', ['Entrée', '2 lots ratés', 'fermé'])).toEqual([]);
    expect(await teinteDe(p, z('parcours'), 'fermé')).toBe('jaune');
    expect((await carte(p, 'N109'))!.cadres.filter((k) => k.endsWith('jaune'))).not.toEqual([]);
    expect(await p.manque('regarder', ['2 lots restés dehors', 'N109, N110 : conformes, 1 h 32 au plus'])).toEqual([]);
    // des entrées mêlées, puis toutes conformes : le barrage s'ouvre
    const conforme = relecture('N112', { colonne: 'entree', regle: '7b', note: 'conforme' });
    await p.pousser(vue((v) => { v.lots.push(conforme); }));
    expect(await p.manque('parcours', ['3 lots, dont 2 ratés', 'fermé'])).toEqual([]);
    await p.pousser(vue((v) => { v.lots = [...v.lots.filter((l) => l.colonne !== 'entree'), conforme, { ...conforme, cle: 'beta:N113', lot: 'N113' }]; }));
    expect(await p.manque('parcours', ['2 lots conformes'])).toEqual([]);
    expect(presents(await p.texte(z('parcours')), ['fermé'])).toEqual([]);
  }, 60_000);

  it('critère 10a, Plus de lots que de places : cadre tireté « en trop » sur la carte [lot], puis « + n autres » [machine-autres]', async () => {
    const p = await ouvrirSalle(vue());
    const c = (await carte(p, 'N104'))!;
    expect(c.texte).toMatch(/N104.*5 min.*en trop/);
    expect(c.cadres.filter((k) => k.startsWith('dashed') && k.endsWith('jaune'))).not.toEqual([]);
    expect(await p.manque('regarder', ['nord', '4 lots pour 3 places'])).toEqual([]);
    await p.pousser(vueChargee());
    expect(await p.texte(z('machine-autres'))).toMatch(/^\+\s\d+\sautres$/);
    expect(await teinteDe(p, z('machine-autres'), 'autre'), 'des cartes cachées sont en trop').toBe('jaune');
  }, 60_000);

  it('critère 10b, Durée > 6 h : « 23 h 29 » dans le tableau de [resultats], le haut du graphique reste à 6 h', async () => {
    const p = await ouvrirSalle(vue());
    expect(await p.manque('resultats', ['haut : 6 h'])).toEqual([]);
    await p.clic(z('tableau-ouvrir'));
    expect(await p.manque('detail', ['23 h 29', 'non mesuré'])).toEqual([]);
  }, 60_000);

  it('critère 10a, Sans source déclarée : les colonnes de [parcours] viennent des seuls runs', async () => {
    const p = await ouvrirSalle(sansSource());
    expect(await p.lire((q: string) => [...document.querySelectorAll(q)].filter((e) => e.checkVisibility()).length, ETATS)).toBe(6);
    expect(await p.manque('parcours', ['6 lots, 6 places', 'nord', 'sud', 'est'])).toEqual([]);
  }, 60_000);

  it('critère 10b, Sans source déclarée : [resultats] et ses [cadran] « non mesuré », aucune valeur, [temps] sans barre', async () => {
    const p = await ouvrirSalle(sansSource());
    const t = (await p.texte(z('resultats'))).replaceAll('’', '\'');
    expect((t.match(/non mesuré/g) ?? []).length, 'intégrés, en ligne et les trois cadrans').toBeGreaterThanOrEqual(5);
    expect(presents(t, ['0', '0 %', '0 min', '0 hier', 'zone rouge'])).toEqual([]);
    expect(await p.manque('temps', ['non mesuré'])).toEqual([]);
  }, 60_000);

  it('critère 10a, Sans configuration : une seule [machine] « locale », les mêmes zones', async () => {
    const p = await ouvrirSalle(vue((v) => {
      v.machines = [{ ...machineDe(v, 'nord'), nom: 'locale', libelle: '', creneaux: undefined }];
      v.lots = v.lots.filter((l) => l.machine === 'nord').map((l) => ({ ...l, machine: 'locale' }));
      Object.assign(v.complement, { lu: '', donnees: null });
      v.regarder = []; v.journee = [];
    }));
    expect(await p.lire(() => [...document.querySelectorAll('[data-testid="machine"] h3')].map((e) => e.textContent!.trim()))).toEqual(['locale']);
    expect((await riviere(p, 'locale'))!.texte).toContain('4 lots');
    expect(presents((await riviere(p, 'locale'))!.texte, ['3 places', '0 place', 'place libre'])).toEqual([]);
    for (const zone of ['etat', 'regarder', 'afaire', 'evenements', 'relecture', 'correction', 'entree', 'legende']) expect(await p.texte(z(zone)), zone).not.toBe('');
  }, 60_000);

  it('critère 10a, Rien de lisible : le panneau « La salle ne peut rien lire » et sa raison, à la place de [parcours]', async () => {
    // la forme que le serveur envoie pour une configuration fausse (test/salle-maquette-l1126.test.ts)
    const erreur = 'cadence.yaml : salle.machines[1] : « lire » doit valoir local, ssh, fichier, commande (lu : « sshh »)';
    const p = await ouvrirSalle(vue((v) => { v.erreur = erreur; }));
    const ecran = await p.texte('body');
    expect(presents(ecran, ['La salle ne peut rien lire', erreur])).toEqual(['La salle ne peut rien lire', erreur]);
    expect(await p.texte(z('parcours'))).toBe('');
    await p.pousser(vue());
    expect(presents(await p.texte('body'), ['La salle ne peut rien lire'])).toEqual([]);
    expect(await p.texte(z('parcours'))).not.toBe('');
  }, 60_000);

  it('critère 10b, Minuit : les totaux du jour de [resultats] passent à 0 sans recharger', async () => {
    const p = await ouvrirSalle(vue());
    await p.lire(() => { (window as unknown as { temoin: number }).temoin = 1; });
    await p.pousser(vue((v) => {
      v.maintenant = a('00:01', 1);
      for (const m of v.machines) m.lu = v.maintenant;
      v.performance.jours = [...v.performance.jours.slice(1), { jour: '2026-03-18', integres: 0, premierCoup: null, duree: null }];
      v.lots = v.lots.filter((l) => l.colonne !== 'integres');
      Object.assign(v.chiffres.integres, { n: 0 });
      Object.assign(v.chiffres.premierCoup, { n: 0, sur: 0, pourcent: null });
      Object.assign(v.chiffres.delai, { minutes: null, lots: 0 });
      v.chiffres.livraisons = { n: 0, hier: 4, liste: [] };
      v.chiffres.enLigne = [];
      v.evenements = [{ ...evenement('23:58', 'INTÉGRÉ', 'alpha:N211', 'sur la principale'), phrase: { texte: 'N211 intégré', niveau: 'vert' } }];
    }));
    expect(await p.manque('etat', ['0 h 01'])).toEqual([]);
    expect(await p.manque('connexion', ['En direct, 18 mars'])).toEqual([]);
    expect(await p.manque('resultats', ['Intégrés aujourd’hui 0', '11 hier', 'En ligne aujourd’hui 0', '4 hier'])).toEqual([]);
    expect(await p.lire(() => (window as unknown as { temoin?: number }).temoin), 'la page n’a pas été rechargée').toBe(1);
  }, 60_000);
});

/** `sources` vide (§ 8) : ni journal, ni chiffre ; il reste les runs des machines. */
function sansSource(): Vue {
  return vue((v) => {
    v.sources = []; v.evenements = []; v.regarder = []; v.moyennes = null;
    v.lots = v.lots.filter((l) => l.machine);
    const vide = premierChargement();
    Object.assign(v, { performance: vide.performance, temps: vide.temps, chiffres: vide.chiffres });
  });
}
