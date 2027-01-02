// L1348 : les aides des tests d'acceptation de la salle v3 (fiche v11, § 12, critères 5 à 17 et 21), écrits depuis la fiche, avant la page. Jeu figé :
// test/fixtures/salle-acceptation/ (noms inventés, formes de src/salle/salle-types.ts et du § 6 de la fiche). Une fonction passée à `lire` est jouée dans la
// page : elle ne voit que ses arguments.
import { readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { estMuette } from '../src/salle/salle-lots.js';
import { compte } from '../src/salle/salle-textes.js';
import type {
  AFaire, ChiffresSalle, DonneesComplement, Evenement, MachineSalle, Moyennes, PlaceLot as LotServi, RiviereSalle, RunSalle, TotauxLots, VueSalle,
} from '../src/salle/salle-types.js';
import { navigateur, serveurDeVues } from './salle-navigateur.js';

/** L'adresse de la page éprouvée : L1349a la sert sous `/neuve/`, L1349b la passe à la racine (`/`). Le seul endroit à changer. */
const ADRESSE = '/neuve/';

// ---------------------------------------------------------------- le jeu figé

type Colonne = 'code' | 'tests' | 'relecture' | 'correction' | 'entree' | 'integres' | 'afaire';
type Signe = 'lu' | 'bloque' | 'question' | 'attente' | 'ratee' | 'lent' | 'entrop' | 'horslot';
/** P1, § 6.2. Les valeurs de `colonne` et de `signe` ne sont pas dans la fiche : celles-ci sont une hypothèse de L1348, dite à son rapport. */
export interface PlaceLot {
  cle: string; projet: string; lot: string; titre: string; titreCourt: string; colonne: Colonne; actif: boolean; machine?: string; depuis: string;
  jusqua?: string; rang?: number; enTrop?: true; signe?: Signe; note?: string; lots?: string[]; refus?: number; defauts?: number; regle?: LotServi['regle'];
}
export interface Entree { niveau: 'rouge' | 'jaune'; sujet: string; projet?: string; texte: string; depuis?: string }
interface Groupe { nom: string; lots: number; attente: number; code: number; tests: number; relecture: number; correction: number }
interface Travail { nom: string; detail: string; machine: string; debut: string; colonne: Colonne; places: number }
interface Cout { total: number; lots: number; sans: number }
interface Calculs {
  passes: unknown[];
  moyennes: Moyennes;
  performance: { jours: { jour: string; integres: number | null; premierCoup: { n: number; sur: number } | null; duree: number | null }[]; record: { n: number; jour: string } | null };
  temps: { fenetre: number; groupes: Groupe[] };
  livraisons: { n: number; hier: number; liste: { projet: string; heure: string; sha?: string }[] };
  couts: Partial<Record<Colonne, Cout>>;
  journee: { machine: string; barres: { libelle: string; debut: string; fin: string | null; genre: 'cours' | 'fini' | 'horslot' | 'inconnu' }[] }[];
  histoires: Record<string, unknown>;
}
/** Une vue de la page neuve : celle d'aujourd'hui et les champs P1 à P18 du § 6.2. */
export interface Vue extends Omit<VueSalle, 'complement' | 'chiffres'>, Omit<Calculs, 'passes' | 'livraisons' | 'couts' | 'histoires'> {
  lots: PlaceLot[];
  totaux: TotauxLots;
  rivieres: RiviereSalle[];
  afaire: AFaire;
  phrase: { etat: 'lecture' | 'arrete' | 'coince' | 'avance' | 'arret'; titre: string; detail: string };
  regarder: Entree[];
  complement: { lu: string; echec?: string; donnees: DonneesComplement & {
    file?: { n: number; lots: { lot: string; projet: string; titre: string }[]; lue?: string }; travaux?: Travail[]; moteur?: { etat: 'marche' | 'arrete'; depuis?: string; raison?: string } } };
  chiffres: ChiffresSalle & { livraisons: Calculs['livraisons'] | null; couts: Calculs['couts'] };
}

const jeu = <T>(nom: string) => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'salle-acceptation', `${nom}.json`), 'utf8')) as T;
/** L'instant d'une heure de Paris du jour figé (17 mars 2026), `jours` après. */
export const a = (heure: string, jours = 0) => new Date(Date.parse(`2026-03-17T${heure}:00.000+01:00`) + jours * 86_400_000).toISOString();

const statutDe = (l: PlaceLot) => (l.signe === 'bloque' ? 'bloque' : l.signe === 'question' || l.signe === 'attente' ? 'attend' : 'vol');

/** Le run d'un lot posé sur une machine : la page peut le lire pour la bulle ; il dit la même chose que le lot. */
function runDe(l: PlaceLot): RunSalle {
  const statut = statutDe(l), arret = l.jusqua ?? l.depuis;
  const etape = l.colonne === 'tests' ? 'Porte' : 'Session';
  return { id: `${l.projet}-${l.lot}`.replaceAll('/', '-'), projet: l.projet, lot: l.lot, demande: l.titre, machine: l.machine!, statut, raison: l.note ?? '', etape,
    etapes: [{ nom: etape, etat: 'actif', debut: l.depuis }], passages: [{ nom: etape, debut: l.depuis }], debut: l.depuis, dernier: arret,
    ...(statut === 'vol' ? {} : { posee: arret }) };
}

/** Les chiffres du jour tels que `salle.seuils` les borne par défaut : 10 % du record dès 14 h, 40 % dès 5 lots jugés, 8 h. */
function chiffresDe(c: Calculs): Vue['chiffres'] {
  const jour = c.performance.jours.at(-1)!, p = jour.premierCoup;
  return { depuis: a('00:00', -29), integres: { n: jour.integres, record: c.performance.record, rouge: false, borne: { sousPourcentDuRecord: 10, desHeure: 14 } },
    premierCoup: { n: p?.n ?? null, sur: p?.sur ?? null, pourcent: p ? Math.round((100 * p.n) / p.sur) : null, rouge: false, borne: { sousPourcent: 40, desLots: 5 } },
    delai: { minutes: jour.duree, lots: jour.integres, rouge: false, borne: { desMinutes: 480 } },
    attenteRelecture: { minutes: null, relectures: 0, rouge: false, borne: { desMinutes: 60 } },
    etapes: { lances: 13, relus: 12, conformes: 7, integres: jour.integres, misEnLigne: c.livraisons.n, renvois: 1 },
    parJour: c.performance.jours.slice(-14).map(({ jour: j, integres: n }) => ({ jour: j, n })), parProjet: { depuis: null, projets: null },
    enLigne: c.livraisons.liste.map((l) => ({ projet: l.projet, heure: l.heure, sha: l.sha ?? null })), livraisons: c.livraisons, couts: c.couts };
}

/** Les histoires figées (P15), par clé de lot. */
const histoires = (): Record<string, unknown> => jeu<Calculs>('calculs').histoires;

/** L'état normal du § 8 (3 machines, 9 cartes, 6 entrées, 42 lots à faire), que `retouche` change ; les runs et les totaux suivent ses lots. */
export function vue(retouche: (v: Vue) => void = () => {}): Vue {
  const { passes: _p, livraisons: _l, couts: _c, histoires: _h, ...calculs } = jeu<Calculs>('calculs');
  const v = { ...jeu<Vue>('parcours'), ...calculs, projets: [], bloqueApresMin: 20, sources: ['moteur'], chiffres: chiffresDe(jeu<Calculs>('calculs')) } as Vue;
  for (const m of v.machines) { m.lu = v.maintenant; m.runs = []; }
  retouche(v);
  // salle-lots.ts : au-delà des places, `enTrop` ; la durée d’une carte s’arrête à `jusqua`, dernière lecture d’une machine muette ou figée, sinon
  // l’attente ou le blocage de son run
  for (const l of v.lots) {
    if (l.signe === 'entrop') l.enTrop = true;
    const m = v.machines.find((x) => x.nom === l.machine);
    if (!m) continue;
    if (m.figeDepuis || estMuette(m, new Date(v.maintenant))) l.jusqua = m.lu;
    else if (statutDe(l) !== 'vol') l.jusqua ??= v.maintenant;
  }
  for (const m of v.machines) m.runs = v.lots.filter((l) => l.machine === m.nom).map(runDe);
  return Object.assign(v, composer(v as unknown as VueSalle));
}

const somme = (lots: readonly LotServi[]) => lots.reduce((n, l) => n + (l.signe === 'horslot' ? 0 : l.lots?.length ?? 1), 0);

/** La rivière d'une machine, de ses cartes et de ce que le complément en dit. */
function riviereDe(m: MachineSalle, cartes: readonly LotServi[], c: DonneesComplement | null | undefined, t: Date): RiviereSalle {
  const muette = estMuette(m, t), { places: dites, prises, temperature, ecartee } = c?.machines?.[m.nom] ?? {};
  const places = muette ? null : dites ?? m.creneaux ?? null, lots = somme(cartes);
  const vols = new Set(m.runs.filter((r) => r.statut === 'vol').map((r) => `${r.projet}:${r.lot ?? `#${r.id}`}`));
  const tenues = cartes.filter((l) => vols.has(l.cle)).length + (c?.travaux ?? []).reduce((n, x) => n + (x.machine === m.nom ? x.places ?? 0 : 0), 0);
  const prisesOuTenues = Math.max(tenues, prises ?? 0), libres = places && !muette && !m.figeDepuis && !m.enLecture ? Math.max(0, places - prisesOuTenues) : null;
  const connue = places === null ? compte(lots, 'lot') : `${compte(lots, 'lot')}, ${places ? compte(places, 'place') : 'fermée'}`;
  return { machine: m.nom, lots, places, tenues, libres, texte: !lots && (muette || !m.lu) ? 'lots inconnus' : connue, depasse: !!places && prisesOuTenues > places,
    ...(muette ? { muette: m.erreurDepuis! } : m.figeDepuis ? { figee: m.figeDepuis } : {}), ...(prises === undefined ? {} : { prises }),
    ...(temperature === undefined ? {} : { temperature }), ...(ecartee ? { ecartee } : {}) };
}

/**
 * Ce que le serveur compte des lots posés : totaux, rivières et « À faire » (src/salle/salle-lots.ts, qui ne les exporte pas). Refait ici pour que le
 * jeu suive chaque retouche ; salle-acceptation-etats.test.ts le compare à la vue du vrai serveur.
 */
export function composer({ maintenant, machines, lots = [], complement }: Pick<VueSalle, 'maintenant' | 'machines' | 'lots' | 'complement'>) {
  const c = complement?.donnees, t = new Date(maintenant);
  const rivieres = machines.map((m) => riviereDe(m, lots.filter((l) => l.machine === m.nom), c, t));
  const de = (colonne: Colonne, regle?: LotServi['regle']) => somme(lots.filter((l) => l.colonne === colonne && (!regle || l.regle === regle)));
  const connues = rivieres.flatMap((r) => (r.places === null ? [] : [r.places])), places = connues.length ? connues.reduce((n, p) => n + p, 0) : null;
  const surMachines = rivieres.reduce((n, r) => n + r.lots, 0), enFile = de('correction', '8b');
  const totaux: TotauxLots = { code: de('code'), tests: de('tests'), relecture: de('relecture'),
    correction: { n: de('correction'), enCours: de('correction') - enFile, enFile }, entree: { n: de('entree'), ratees: de('entree', '7a') }, integres: de('integres'),
    machines: { lots: surMachines, places, texte: compte(surMachines, 'lot') + (places === null ? '' : `, ${compte(places, 'place')}`) } };
  // « À faire » : la file sans les lots déjà dessinés
  const dessines = new Set(lots.flatMap((l) => (l.lots ? l.lots.map((x) => `${l.projet}:${x}`) : [l.cle])));
  const file = (c?.file?.lots ?? []).map((l) => ({ cle: `${l.projet}:${l.lot}`, projet: l.projet!, lot: l.lot!, titre: l.titre! }));
  const restants = file.filter((l) => !dessines.has(l.cle));
  const n = c?.file?.n === undefined ? null : Math.max(0, c.file.n - (file.length - restants.length));
  const afaire: AFaire = { n, lots: restants, entiere: !!c?.file, ...(c && complement?.lu ? { lue: complement.lu } : {}) };
  return { totaux, rivieres, afaire };
}

/** `n` lots inventés sur une machine, du plus long au plus court, à la suite de ce qu'elle a. */
export const lots = (n: number, machine: string, debut: number, plus: Partial<PlaceLot> = {}): PlaceLot[] => Array.from({ length: n }, (_, i) => {
  const lot = `N${debut + i}`, projet = ['alpha', 'beta', 'gamma'][i % 3]!, titre = `Le chapitre ${i + 1} garde ses notes et ses renvois`;
  return { cle: `${projet}:${lot}`, projet, lot, titre, titreCourt: titre, regle: '1', colonne: 'code', actif: true, machine, depuis: a(`15:${String(10 + i).padStart(2, '0')}`), rang: i + 1, ...plus };
});
/** La carte d'un lot du jeu, pour la retoucher. */
export const lotDe = (v: Vue, lot: string) => v.lots.find((l) => l.lot === lot)!;
export const machineDe = (v: Vue, nom: string) => v.machines.find((m) => m.nom === nom)!;
export const evenement = (heure: string, type: string, lot: string, texte = '', machine = ''): Evenement => ({ heure: a(heure), type: type.toLowerCase(), lot, texte, machine, source: 'moteur' });

/** Le jeu chargé des critères 7 et 8 : des cartes dans Tests et 12 lots sur une machine de 3 places. */
export const vueChargee = () => vue((v) => {
  v.lots = [...v.lots.filter((l) => l.machine !== 'nord'), ...lots(12, 'nord', 401)];
  const nord = v.lots.filter((l) => l.machine === 'nord');
  for (const l of nord.slice(3)) Object.assign(l, { signe: 'entrop', note: 'en trop' });
  Object.assign(nord[0]!, { signe: 'lent', note: '2 fois plus', depuis: a('14:31') });
  Object.assign(nord[1]!, { colonne: 'tests' });
  Object.assign(lotDe(v, 'N106'), { colonne: 'tests', lot: 'N106/relais-de-nuit', cle: 'gamma:N106/relais-de-nuit' });
  v.complement.donnees.machines!.nord = { places: 3, prises: 12, temperature: 71 };
  v.regarder.find((r) => r.sujet === 'nord')!.texte = '12 lots pour 3 places';
});

/** Le jeu chargé, avec vingt entrées à regarder : [regarder-autres] et [machine-autres] sont à l'écran à 1920 × 900. */
export const vingtARegarder = () => {
  const v = vueChargee();
  v.regarder = Array.from({ length: 20 }, (_, i) => ({ niveau: i < 2 ? 'rouge' : 'jaune', sujet: `N${501 + i}`, projet: 'alpha', texte: i < 2 ? 'bloqué : push refusé' : `1 h ${10 + i} de code`, depuis: a('12:10') }));
  return v;
};

// ---------------------------------------------------------------- le serveur et la page

/**
 * Les fichiers de la page viennent de `serveurDeVues()` ; `/flux` (avec `vie` toutes les 5 s, P17), `/vue` et `/histoire` d'ici, à la racine, pour
 * ne pas dépendre de ce que L1347 y ajoute. Un lot sans histoire figée répond 404 : « Rien de lu sur ce lot ».
 */
async function serveur(premiere: Vue) {
  const fichiers = await serveurDeVues();
  const clients = new Set<ServerResponse>(), recits = histoires();
  let derniere = premiere, coupe = false, muet = false;
  const json = (res: ServerResponse, code: number, corps: unknown) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(corps)); };
  const repondre = async (url: URL, res: ServerResponse) => {
    if (url.pathname === '/flux') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(`data: ${JSON.stringify(derniere)}\n\n`);
      clients.add(res);
      res.on('close', () => clients.delete(res));
    } else if (url.pathname === '/vue') json(res, 200, derniere);
    else if (url.pathname === '/histoire') { const h = recits[url.searchParams.get('lot') ?? '']; json(res, h ? 200 : 404, h ?? { erreur: 'lot inconnu' }); }
    else {
      const r = await fetch(new URL(url.pathname, fichiers.url));
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'application/octet-stream' });
      res.end(Buffer.from(await r.arrayBuffer()));
    }
  };
  const server = createServer((req, res) => {
    if (coupe) { req.socket.destroy(); return; }
    repondre(new URL(req.url ?? '/', 'http://127.0.0.1'), res).catch(() => res.destroy());
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const vie = setInterval(() => { if (!muet) for (const c of clients) c.write('event: vie\ndata: {}\n\n'); }, 5000);
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    pousser: (v: Vue) => { derniere = v; for (const c of clients) c.write(`data: ${JSON.stringify(v)}\n\n`); },
    /** Le serveur s'arrête : flux coupé, connexions refusées ; `retablir` le relève à la même adresse. */
    couper: () => { coupe = true; server.closeAllConnections(); },
    /** Le flux reste ouvert et ne dit plus rien : ni vue, ni `vie`. */
    taire: () => { muet = true; },
    retablir: () => { coupe = false; muet = false; },
    fermer: async () => { clearInterval(vie); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); await fichiers.fermer(); },
  };
}

const aFermer: (() => Promise<void>)[] = [];
/** À jouer dans l'`afterEach` de chaque fichier. */
export const fermerTout = async () => { for (const f of aFermer.splice(0).reverse()) await f(); };

/** Espaces insécables et apostrophes ramenées à une seule forme : la fiche impose les mots, pas l'apostrophe. */
const simple = (t: string) => t.replace(/[\s\u00a0\u202f\u2009]+/g, ' ').replaceAll('’', "'").trim();
/** Le motif d'un texte de la fiche : mots entiers (« 8 lots » n'est pas dans « 18 lots »), l'espace entre deux balises pouvant manquer. */
function motif(attendu: string): RegExp {
  const corps = simple(attendu).split(' ').map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
  return new RegExp(`(?<![\\p{L}\\p{N}])${corps}(?![\\p{L}\\p{N}])`, 'u');
}
/** Ceux des textes attendus que `texte` ne porte pas. */
export const manquants = (texte: string, attendus: string[]) => { const t = simple(texte); return attendus.filter((x) => !motif(x).test(t)); };
/** Ceux des textes interdits que `texte` porte. */
export const presents = (texte: string, interdits: string[]) => { const t = simple(texte); return interdits.filter((x) => motif(x).test(t)); };

/** Le sélecteur d'une zone de la fiche, par son `data-testid`. */
export const z = (testid: string) => `[data-testid="${testid}"]`;

const TOUCHES: Record<string, { code: number; text?: string }> = { Tab: { code: 9 }, Enter: { code: 13, text: '\r' }, Escape: { code: 27 }, ' ': { code: 32, text: ' ' },
  End: { code: 35 }, Home: { code: 36 }, ArrowLeft: { code: 37 }, ArrowRight: { code: 39 } };

/** La page ouverte à l'heure de Paris sur `v`, sa première vue rendue et ses polices chargées. */
export async function ouvrir(v: Vue, largeur: number, hauteur: number, o: { barres?: boolean; texte?: number; reduit?: boolean } = {}) {
  const s = await serveur(v);
  aFermer.push(s.fermer);
  const n = await navigateur(largeur, hauteur, o);
  aFermer.push(n.fermer);
  const requetes: string[] = [];
  n.ecouter((method, p) => { if (method === 'Network.requestWillBeSent') requetes.push((p.request as { url: string }).url); });
  await n.envoyer('Network.enable');
  await n.envoyer('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Paris' });
  await n.envoyer('Emulation.setLocaleOverride', { locale: 'fr-FR' });
  if (o.reduit) await n.media([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const lire = <A extends unknown[], T>(f: (...args: A) => T, ...args: A) => n.eval<Awaited<T>>(`(${String(f)})(...${JSON.stringify(args)})`);
  /** Attend que `f` soit vraie dans la page, `ms` au plus ; sinon l'erreur dit ce qui n'est pas venu. */
  const attendre = async <A extends unknown[]>(quoi: string, ms: number, f: (...args: A) => unknown, ...args: A) => {
    for (const t0 = performance.now(); ;) {
      if (await n.eval<boolean>(`!!(${String(f)})(...${JSON.stringify(args)})`)) return;
      if (performance.now() - t0 > ms) throw new Error(`pas venu en ${ms} ms : ${quoi}`);
      await new Promise((ok) => setTimeout(ok, 50));
    }
  };
  const vues = () => lire(() => (window as unknown as { salleEtat?: () => { vues: number } }).salleEtat?.().vues ?? 0);
  const pose = () => lire(() => new Promise<void>((ok) => { requestAnimationFrame(() => requestAnimationFrame(() => ok())); }));
  await n.aller(s.url + ADRESSE);
  if (await lire(() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).responseStatus === 404)) throw new Error(`page absente (404) : ${ADRESSE}`);
  // 20 s : attente de mise en route, pas un critère ; 8 s ne suffisaient pas sur une machine chargée (28 de charge pour 12 cœurs)
  await attendre(`la première vue de la page ${ADRESSE} (window.salleEtat().vues)`, 20_000,
    () => document.fonts.status === 'loaded' && ((window as unknown as { salleEtat?: () => { vues: number } }).salleEtat?.().vues ?? 0) >= 1);
  await pose();
  const texte = (sel: string) => lire(texteVisible, sel);
  return {
    n, serveur: s, requetes, lire, attendre, texte,
    /** Ce qu'il manque des textes de la fiche dans une zone. */
    manque: async (testid: string, attendus: string[]) => manquants(await texte(z(testid)), attendus),
    /** Une vue de plus, rendue. */
    pousser: async (w: Vue) => { const avant = await vues(); s.pousser(w); await attendre('la vue poussée', 15_000, (x: number) => (window as unknown as { salleEtat: () => { vues: number } }).salleEtat().vues > x, avant); await pose(); },
    taille: async (l: number, h: number) => { await n.largeur(l, h); await pose(); },
    /** Un vrai clic au milieu de l'élément visible dont le texte contient `contenu`. */
    clic: async (sel: string, contenu = '') => {
      const p = await lire((q: string, c: string) => {
        const e = [...document.querySelectorAll(q)].find((x) => x.checkVisibility() && (x.textContent ?? '').includes(c));
        if (!e) return null;
        e.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = e.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }, sel, contenu);
      if (!p) throw new Error(`rien à toucher : ${sel} ${contenu}`);
      await n.clic(p.x, p.y);
      await pose();
    },
    frappe: async (key: string, shift = false) => {
      const t = TOUCHES[key]!, commun = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: t.code, modifiers: shift ? 8 : 0 };
      await n.envoyer('Input.dispatchKeyEvent', { type: t.text ? 'keyDown' : 'rawKeyDown', ...commun, ...(t.text ? { text: t.text } : {}) });
      await n.envoyer('Input.dispatchKeyEvent', { type: 'keyUp', ...commun });
      await pose();
    },
  };
}
export type Page = Awaited<ReturnType<typeof ouvrir>>;

// ---------------------------------------------------------------- les mesures, jouées dans la page

/** Le texte que l'on voit dans `sel` (toutes ses occurrences), nœud après nœud ; vide quand rien ne s'y voit. */
export function texteVisible(sel: string): string {
  const morceaux: string[] = [];
  for (const racine of document.querySelectorAll(sel)) {
    const w = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      const e = t.parentElement!;
      if (!t.textContent!.trim() || e.closest('script,style') || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const r = document.createRange();
      r.selectNodeContents(t);
      const b = r.getBoundingClientRect();
      if (b.width > 1 && b.height > 1) morceaux.push(t.textContent!);
    }
  }
  return morceaux.join(' ');
}

/**
 * Les défauts de mise en page de ce qui est à l'écran (le détail seul quand il est ouvert), mesurés par `Range` comme les dessins l'ont été : texte
 * sous 13 px, textes superposés, textes coupés ailleurs que par « … » ou dans une zone qui défile. 16 % de la hauteur d'un texte, en haut et en
 * bas, ne portent pas de lettre : ils ne comptent pas.
 */
export function miseEnPage() {
  interface Boite { t: string; n: Node; x1: number; y1: number; x2: number; y2: number }
  const boites: Boite[] = [], petits: string[] = [], coupes: string[] = [], superposes: string[] = [];
  const w = document.createTreeWalker(document.querySelector('dialog[open]') ?? document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const e = n.parentElement!, t = n.textContent!.trim().slice(0, 40);
    if (!t || e.closest('script,style,noscript') || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    const rects = [...r.getClientRects()].filter((b) => b.width > 1 && b.height > 1).map((b) => ({ t, n: n!, x1: b.left, y1: b.top + b.height * 0.16, x2: b.right, y2: b.bottom - b.height * 0.16 }));
    let masque = false;
    const fautes: string[] = [];
    for (let p: Element | null = e; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p), c = p.getBoundingClientRect();
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      if (c.width <= 2 || c.height <= 2) { masque = true; break; }
      const defile = (o: string) => o === 'auto' || o === 'scroll';
      const ellipse = cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none';
      for (const b of rects) {
        if (b.x2 <= b.x1 || b.y2 <= b.y1) continue;
        if ((b.x1 < c.left - 1.5 || b.x2 > c.right + 1.5) && !ellipse && !defile(cs.overflowX)) fautes.push(`coupé en largeur : ${t}`);
        if ((b.y1 < c.top - 1.5 || b.y2 > c.bottom + 1.5) && !ellipse && !defile(cs.overflowY)) fautes.push(`coupé en hauteur : ${t}`);
        b.x1 = Math.max(b.x1, c.left); b.x2 = Math.min(b.x2, c.right); b.y1 = Math.max(b.y1, c.top); b.y2 = Math.min(b.y2, c.bottom);
      }
    }
    if (masque) continue; // un titre pour la seule lecture d'écran
    coupes.push(...fautes);
    const px = parseFloat(getComputedStyle(e).fontSize);
    if (px < 12.99) petits.push(`${px} px : ${t}`);
    for (const b of rects) {
      if (b.x2 - b.x1 <= 1 || b.y2 - b.y1 <= 1) continue;
      if (b.x1 < -1 || b.x2 > innerWidth + 1) coupes.push(`hors de la fenêtre : ${t}`);
      boites.push(b);
    }
  }
  for (let i = 0; i < boites.length; i++) for (let j = i + 1; j < boites.length; j++) {
    const p = boites[i]!, q = boites[j]!;
    if (p.n !== q.n && Math.min(p.x2, q.x2) - Math.max(p.x1, q.x1) > 1 && Math.min(p.y2, q.y2) - Math.max(p.y1, q.y1) > 1) superposes.push(`${p.t} / ${q.t}`);
  }
  return { textes: boites.length, petits: [...new Set(petits)], coupes: [...new Set(coupes)], superposes: [...new Set(superposes)] };
}

/** Ce que les cartes montrées coupent ou taisent de ce qui ne se coupe jamais (§ 4.6) : le lot (sauf après « / »), la durée, la note. */
export function cartesCoupees(attendus: { lot: string; note?: string }[]) {
  const fautes: string[] = [];
  let vues = 0;
  for (const carte of document.querySelectorAll('[data-testid="lot"]')) {
    if (!carte.checkVisibility()) continue;
    vues++;
    const serre = (t: string) => t.replace(/[\s\u00a0\u202f]+/g, ' ').trim(), texte = serre(carte.textContent ?? '');
    const l = attendus.filter((x) => texte.replaceAll(' ', '').includes(x.lot)).sort((p, q) => q.lot.length - p.lot.length)[0];
    if (!l) { fautes.push(`carte sans lot du jeu : ${texte}`); continue; }
    const entier = l.lot.split('/')[0]!, vus = { lot: false, duree: false, note: !l.note };
    const w = document.createTreeWalker(carte, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const t = serre(n.textContent!), quoi = t === l.lot || t === entier ? 'lot' : /^(\d+ min|\d+ h( \d\d)?|\d+ j( \d+ h)?)$/.test(t) ? 'duree' : l.note && t === l.note ? 'note' : null;
      if (!quoi) continue;
      const r = document.createRange(), debut = n.textContent!.indexOf(t[0]!);
      r.setStart(n, debut);
      r.setEnd(n, quoi === 'lot' ? debut + entier.length : n.textContent!.trimEnd().length);
      const b = r.getBoundingClientRect();
      if (b.width <= 1) continue;
      vus[quoi] = true;
      for (let p: Element | null = n.parentElement; p; p = p.parentElement) {
        const c = p.getBoundingClientRect();
        if ((p === carte || getComputedStyle(p).overflowX !== 'visible') && (b.left < c.left - 1 || b.right > c.right + 1)) { fautes.push(`${l.lot} : ${quoi} coupé (${t})`); break; }
        if (p === carte) break;
      }
    }
    for (const [quoi, vu] of Object.entries(vus)) if (!vu) fautes.push(`${l.lot} : ${quoi} absent de sa carte`);
  }
  return { vues, fautes };
}

/** Ce qui manque à l'écran des zones demandées : absente, hors de la fenêtre, ou avec un bouton, un dessin coupé par un cadre qui ne défile pas. */
export function zonesCoupees(testids: string[], dansLaFenetre: boolean): string[] {
  // une zone en display:contents (six bandes) n'a pas de boîte à elle : ses enfants la portent
  const rendue = (e: Element): boolean => e.checkVisibility() || (getComputedStyle(e).display === 'contents' && [...e.children].some((c) => c.checkVisibility()));
  const fautes: string[] = [];
  const haut = document.documentElement.clientHeight, large = document.documentElement.clientWidth;
  for (const id of testids) {
    const zones = [...document.querySelectorAll(`[data-testid="${id}"]`)].filter(rendue);
    if (!zones.length) fautes.push(`${id} : absente`);
    for (const zone of zones) {
      const contenu = document.createRange();
      contenu.selectNodeContents(zone);
      const b = (zone.checkVisibility() ? zone : contenu).getBoundingClientRect();
      if (b.width < 20 || b.height < 14) fautes.push(`${id} : ${Math.round(b.width)} × ${Math.round(b.height)} px`);
      if (b.left < -1 || b.right > large + 1 || (dansLaFenetre && (b.top < -1 || b.bottom > haut + 1))) fautes.push(`${id} : hors de la fenêtre (${Math.round(b.left)} à ${Math.round(b.right)}, ${Math.round(b.top)} à ${Math.round(b.bottom)})`);
      for (const e of zone.querySelectorAll('button, [role="img"], [data-testid]')) {
        if (!e.checkVisibility()) continue;
        const r = e.getBoundingClientRect();
        for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) {
          const cs = getComputedStyle(p), c = p.getBoundingClientRect();
          if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') break;
          if (cs.overflowY !== 'visible' && (r.top < c.top - 1.5 || r.bottom > c.bottom + 1.5)) { fautes.push(`${id} : coupé en hauteur : ${(e.textContent ?? '').trim().slice(0, 40)}`); break; }
        }
      }
    }
  }
  return fautes;
}

/**
 * Critère 6 : les couples marqués `aria-labelledby` des zones demandées (sur la zone, dedans, ou autour dans [parcours]), et ceux dont le titre n'est
 * ni au-dessus ni à gauche de tout le contenu. Les segments de la frise de [histoire], seule exception de la fiche, sont laissés.
 */
export function titresMalPlaces(testids: string[]) {
  // une zone en display:contents (six bandes) n'a pas de boîte à elle : ses enfants la portent
  const rendue = (e: Element): boolean => e.checkVisibility() || (getComputedStyle(e).display === 'contents' && [...e.children].some((c) => c.checkVisibility()));
  const sans: string[] = [], fautes: string[] = [];
  const boite = (n: Node) => {
    const r = document.createRange();
    r.selectNodeContents(n);
    const l = [...r.getClientRects()].filter((b) => b.width > 1 && b.height > 1);
    return l.length ? { x1: Math.min(...l.map((b) => b.left)), x2: Math.max(...l.map((b) => b.right)), y1: Math.min(...l.map((b) => b.top + b.height * 0.16)), y2: Math.max(...l.map((b) => b.bottom - b.height * 0.16)) } : null;
  };
  const vus = new Set<Element>();
  for (const id of testids) {
    const zones = [...document.querySelectorAll(`[data-testid="${id}"]`)].filter(rendue);
    let couples = 0;
    for (const zone of zones) {
      const autour = zone.parentElement?.closest('[aria-labelledby]');
      const ici = [...(zone.matches('[aria-labelledby]') ? [zone] : []), ...zone.querySelectorAll('[aria-labelledby]'),
        ...(autour?.closest('[data-testid="parcours"]') ? [autour] : [])];
      for (const e of ici) {
        if (!e.checkVisibility()) continue;
        if (e !== zone && e.closest('[data-testid="histoire"]')) continue;
        const titres = e.getAttribute('aria-labelledby')!.split(/\s+/).map((i) => document.getElementById(i));
        if (titres.some((t) => !t)) { fautes.push(`${id} : aria-labelledby « ${e.getAttribute('aria-labelledby')} » ne mène à rien`); continue; }
        const bt = titres.map((t) => boite(t!)).filter((b) => b !== null);
        if (!bt.length || bt.every((b) => b.x2 - b.x1 <= 2)) continue; // titre pour la seule lecture d'écran
        couples++;
        if (vus.has(e)) continue;
        vus.add(e);
        const t = { x2: Math.max(...bt.map((b) => b.x2)), y2: Math.max(...bt.map((b) => b.y2)) }, nom = titres.map((x) => x!.textContent!.trim()).join(' ');
        const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const el = n instanceof Element ? n : n.parentElement!;
          if (titres.some((x) => x!.contains(el)) || el.closest('[aria-hidden="true"]') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
          if (n instanceof Element && !n.matches('button,[role="img"],svg')) continue;
          if (n instanceof Text && !n.textContent!.trim()) continue;
          const c = n instanceof Element ? (({ left, right, top, bottom }) => ({ x1: left, x2: right, y1: top, y2: bottom }))(n.getBoundingClientRect()) : boite(n);
          if (!c || c.x2 - c.x1 <= 2 || t.y2 <= c.y1 + 1 || t.x2 <= c.x1 + 1) continue;
          fautes.push(`${id} : « ${nom} » n'est ni au-dessus ni à gauche de « ${(n.textContent ?? '').trim().slice(0, 40) || (n as Element).tagName} »`);
        }
      }
    }
    if (!couples) sans.push(id);
  }
  return { sans, fautes };
}

// ---------------------------------------------------------------- l'écran, pixel par pixel

/** Joue `f` dans la page sur les points de ce qui est à l'écran (4 octets par point, `l` points par ligne, un point par pixel CSS). */
export async function surEcran<A extends unknown[], T>(p: Page, f: (px: Uint8ClampedArray, l: number, ...args: A) => T, ...args: A): Promise<T> {
  const png = ((await p.n.envoyer('Page.captureScreenshot', { format: 'png' })).result as unknown as { data: string }).data;
  return p.n.eval<T>(`(async () => {
    const img = await createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(png)}), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    const c = new OffscreenCanvas(innerWidth, innerHeight), g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return (${String(f)})(g.getImageData(0, 0, c.width, c.height).data, c.width, ...${JSON.stringify(args)});
  })()`);
}

interface TexteMesure { t: string; rgb: number[]; x1: number; y1: number; x2: number; y2: number }
/** Le pire contraste de chaque texte à l'écran de `sel` avec les points qui sont vraiment derrière lui, et la couleur moyenne de ce fond. */
export async function contrastes(p: Page, sel: string) {
  const textes = await p.lire((q: string) => {
    const l: TexteMesure[] = [];
    for (const racine of document.querySelectorAll(q)) {
      const w = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const e = n.parentElement!;
        if (!n.textContent!.trim() || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        for (const b of r.getClientRects()) {
          const m = { t: n.textContent!.trim(), rgb: getComputedStyle(e).color.match(/[\d.]+/g)!.slice(0, 3).map(Number), x1: b.left, y1: b.top + b.height * 0.2, x2: b.right, y2: b.bottom - b.height * 0.2 };
          for (let a: Element | null = e; a && a !== document.body; a = a.parentElement) {
            if (getComputedStyle(a).overflowX === 'visible') continue;
            const c = a.getBoundingClientRect();
            m.x1 = Math.max(m.x1, c.left); m.x2 = Math.min(m.x2, c.right); m.y1 = Math.max(m.y1, c.top); m.y2 = Math.min(m.y2, c.bottom);
          }
          if (m.x2 - m.x1 > 2 && m.y2 - m.y1 > 2 && m.x1 >= 0 && m.y1 >= 0 && m.x2 <= innerWidth && m.y2 <= innerHeight) l.push(m);
        }
      }
    }
    const s = document.createElement('style');
    s.id = 'sans-texte';
    s.textContent = '*{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important;transition:none!important;animation:none!important}';
    document.head.append(s);
    return l;
  }, sel);
  const mesures = await surEcran(p, (px, l, ts: TexteMesure[]) => {
    const lum = (r: number, g: number, b: number) => { const f = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    return ts.map((t) => {
      const lt = lum(t.rgb[0]!, t.rgb[1]!, t.rgb[2]!), s = [0, 0, 0];
      let pire = 21, n = 0;
      for (let y = Math.ceil(t.y1); y < t.y2; y++) for (let x = Math.ceil(t.x1); x < t.x2; x++) {
        const i = (y * l + x) * 4, lf = lum(px[i]!, px[i + 1]!, px[i + 2]!);
        pire = Math.min(pire, (Math.max(lt, lf) + 0.05) / (Math.min(lt, lf) + 0.05));
        for (const k of [0, 1, 2]) s[k]! += px[i + k]!;
        n++;
      }
      return { t: t.t, pire, fond: s.map((v) => Math.round(v / Math.max(1, n))) };
    });
  }, textes);
  await p.lire(() => document.getElementById('sans-texte')!.remove());
  return mesures;
}

/** Le nom d'une couleur de la fiche (§ 9), tel que l'œil la range. */
export function teinte([r = 0, g = 0, b = 0]: number[]): 'rouge' | 'jaune' | 'vert' | 'bleu' | 'gris' {
  const haut = Math.max(r, g, b);
  if (haut - Math.min(r, g, b) < haut * 0.16) return 'gris';
  if (r === haut) return b > g * 0.95 || g - b < (r - b) * 0.45 ? 'rouge' : 'jaune';
  return g === haut ? 'vert' : 'bleu';
}
/** La teinte du texte `contenu` tel qu'il est écrit dans `sel` ; null quand il n'y est pas. */
export async function teinteDe(p: Page, sel: string, contenu: string) {
  const rgb = await p.lire((q: string, c: string) => {
    const simple = (t: string) => t.replace(/[\s\u00a0\u202f]+/g, ' ');
    for (const racine of document.querySelectorAll(q)) {
      const w = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if (simple(n.textContent!).includes(c) && n.parentElement!.checkVisibility()) return getComputedStyle(n.parentElement!).color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    }
    return null;
  }, sel, contenu);
  return rgb && teinte(rgb);
}
/** Le nombre d'animations en cours, comme le critère 14 le compte. */
export const animations = (p: Page) => p.lire(() => document.getAnimations().filter((x) => x.playState === 'running').length);

/** Les zones du § 4 dans l'ordre du DOM, par lot qui les rend : 4.1 à 4.10 (L1349a), puis 4.12 à 4.15 et 4.11 (L1349b). [plus] n'est à l'écran qu'avec la place. */
export const ZONES = {
  a: ['etat', 'regarder', 'afaire', 'evenements', 'parcours', 'relecture', 'correction', 'entree', 'legende'],
  b: ['temps', 'histoire', 'journee', 'resultats'],
};
