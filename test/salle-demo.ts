// L1126/t2 : les données de démonstration de la salle, celles de la maquette (docs/maquettes/salle/demo-v2.html : ses machines, ses runs à leur
// étape, son fil, ses projets, ses compteurs), rendues comme le serveur les rendrait : le fil passe par filDeBord, chaque run a donc ses lignes
// (lancé, étapes) et « À bord » son journal, comme la maquette. `anonyme` remplace chaque nom de machine et de projet par un nom inventé (le GIF
// du README ne montre ni nos machines ni nos projets).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { filDeBord } from '../src/salle/salle-evenements.js';
import type { EtapeRun, Evenement, MachineSalle, RunSalle, VueSalle } from '../src/salle/salle-types.js';

const MAQUETTE = readFileSync(join(import.meta.dirname, '..', 'docs', 'maquettes', 'salle', 'demo-v2.html'), 'utf8');

/** Une constante de la maquette (`const NOM=[…];`), lue dans son script. */
export const constanteMaquette = <T>(nom: string): T =>
  JSON.parse(new RegExp(`const ${nom}=(\\[.*?\\]);\\n`, 's').exec(MAQUETTE)![1]!.replace(/,\s*\]/g, ']')) as T;

/** Les noms inventés du GIF : aucune machine ni aucun projet réels. */
const ANONYMES: Record<string, string> = {
  portable: 'poste', tour: 'atelier', 'ci-runner': 'runner', 'poste principal': 'portable de travail', serveur: 'bureau', 'i9 · 32 Go': 'runner partagé',
  cadence: 'orbite', 'atlas-web': 'carto-web', 'claude-code-codex': 'atelier-code', warhammer40k: 'figurines', 'avatar-pandora': 'jardin', 'ol-companion': 'compagnon',
  'finance-tracker': 'budget', 'developpeur-gitops': 'infra-gitops', 'blue-fleet': 'flotte', 'fonds-ecran': 'fonds', 'aetherwx-gitops': 'meteo-gitops',
  'cluster-sante': 'sante', evatosorus: 'fossiles', 'jobmail-assistant': 'courrier', majordome: 'concierge', 'expertise-gis': 'sig-expert', 'veille-web': 'vigie',
};
/** Un texte de la maquette, ses noms remplacés quand `anonyme` (les plus longs d'abord : « atlas-web » avant « atlas »). */
export function nommer(texte: string, anonyme: boolean): string {
  if (!anonyme) return texte;
  // « cadence suivant » est la commande de l'outil, pas le projet du même nom
  let t = texte.replace(/cadence suivant/g, '\u0000');
  for (const [vrai, faux] of Object.entries(ANONYMES).sort((a, b) => b[0].length - a[0].length)) {
    t = t.replace(new RegExp(`(?<![\\p{L}\\d-])${vrai.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d-])`, 'gu'), faux);
  }
  return t.replace(/\u0000/g, 'cadence suivant');
}

/** L'heure de la maquette (« 11:43 ») ramenée à `maintenant` : sa dernière ligne (11:50) est d'il y a une minute. */
const horloge = (maintenant: number) => (hm: string) => new Date(maintenant - ((11 * 60 + 50 - (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)))) + 1) * 60_000).toISOString();

const COMPLET = ['Lancé', 'Session', 'Tests', 'Porte', 'Revue', 'Intégré'];

/** Un run de la démo : ses étapes jusqu'à `etape`, chacune à l'heure donnée (heures de la maquette). */
function runDemo(id: string, machine: string, cle: string, demande: string, heures: string[], h: (hm: string) => string, plus: Partial<RunSalle> = {}): RunSalle {
  const [projet, lot] = cle.split(':') as [string, string], ici = heures.length - 1, statut = plus.statut ?? 'vol';
  const etapes = COMPLET.map((nom, i): EtapeRun => ({ nom, etat: statut === 'fini' || i < ici ? 'fait' : i === ici ? 'actif' : 'avenir', ...(i <= ici ? { debut: h(heures[i]!) } : {}) }));
  return { id, projet, lot, demande, machine, statut, raison: '', etape: COMPLET[ici]!, etapes, debut: h(heures[0]!), dernier: new Date(Date.parse(h('11:50')) + 60_000).toISOString(),
    modele: 'opus', ...plus };
}

/**
 * La vue de la démo à `maintenant` : les trois machines de la maquette et leurs cinq runs (majordome:L10 en session depuis 11 h 17, comme « À bord »
 * de la maquette ; cadence:L924 en porte après sa correction de 11 h 43…), les 30 lignes du moteur, les 16 projets, les compteurs de la maquette.
 * `etapes` avance un run (sa clé « projet:lot » de la maquette → les heures de ses étapes) : le GIF fait avancer la démo ainsi.
 */
export function vueDemo(o: { anonyme?: boolean; maintenant?: number; etapes?: Record<string, string[]>; plus?: RunSalle[]; integres?: string[] } = {}): VueSalle {
  const anonyme = !!o.anonyme, maintenant = o.maintenant ?? Date.now(), h = horloge(maintenant), n = (t: string) => nommer(t, anonyme);
  const lanes = constanteMaquette<[string, string][]>('LANES'), [m0, m1, m2] = lanes.map(([nom]) => nom) as [string, string, string];
  const heures: Record<string, string[]> = {
    'majordome:L10': ['11:16', '11:17'], 'majordome:L8/t3': ['11:05'], 'cadence:L1026': ['11:43'], 'cadence:L924': ['10:58', '11:00', '11:21', '11:45'],
    'atlas-web:N0/colour-state': ['11:27', '11:28', '11:35'], ...o.etapes,
  };
  const DEMANDES: Record<string, [string, string, string]> = {
    'majordome:L10': ['20261210111600-4210', m0, 'README simple qui explique comment ça marche, avec un schéma des flux (D-2)'],
    'majordome:L8/t3': ['20261210110500-4183', m0, 'Relances du matin : une seule notification par échéance'],
    'cadence:L1026': ['20261210114300-5126', m1, 'Le tour du lead lit la boîte avant le plan'],
    'cadence:L924': ['20261210105800-5924', m1, 'Revue auto : le verdict cite la ligne de la spec'],
    'atlas-web:N0/colour-state': ['20261210112700-6100', m2, 'Couleur des états : noir quand la donnée manque'],
  };
  const integres = new Set(o.integres ?? []);
  const runs = Object.entries(DEMANDES).map(([cle, [id, machine, demande]]) => {
    const r = runDemo(id, machine, cle, demande, heures[cle]!, h);
    if (!integres.has(cle)) return r;
    return { ...r, statut: 'fini' as const, raison: 'intégré', integre: 'b7e41c2', fin: h(heures[cle]!.at(-1)!), etapes: r.etapes.map((e) => ({ ...e, etat: 'fait' as const })) };
  }).concat(o.plus ?? []);
  // les lignes du moteur de la maquette, plus le lancement par le moteur de chaque run en vol (« cadence suivant → … ») ; un nom réel n'en sort pas
  const ev = constanteMaquette<[string, string, string][]>('EV');
  const lignes = ev.map(([hm, mot, x]): Evenement => {
    const mots = x.split(' '), i = mots.findIndex((w) => /^[\w.-]+:\S+$/.test(w));
    return { heure: h(hm), type: mot.toLowerCase(), machine: i === 1 ? mots[0]! : '', lot: mots[i] ?? '', texte: mots.slice(i + 1).join(' ').replace(/^: /, ''), source: 'moteur' };
  });
  // la ligne LANCÉ du moteur de chaque run dit son choix, comme « À bord » de la maquette ; un run sans ligne LANCÉ dans la maquette en reçoit une
  const choix = (r: RunSalle) => `cadence suivant → ${r.projet}:${r.lot}, ${r.machine} froide`;
  for (const r of runs) {
    const l = lignes.find((e) => e.type === 'lancé' && e.lot === `${r.projet}:${r.lot}` && Math.abs(Date.parse(e.heure) - Date.parse(r.debut)) <= 10 * 60_000);
    if (l) { if (!l.texte) l.texte = choix(r); continue; }
    lignes.push({ heure: new Date(Date.parse(r.debut) - 30_000).toISOString(), type: 'lancé', machine: r.machine, lot: `${r.projet}:${r.lot}`, texte: choix(r), source: 'moteur' });
  }
  const sources = lignes;
  const renomme = <T extends { machine: string }>(x: T, champs: (keyof T)[]): T => ({ ...x, ...Object.fromEntries(champs.map((c) => [c, n(String(x[c]))])) });
  const runsVus = runs.map((r) => renomme(r, ['machine', 'projet', 'demande']));
  const sourcesVues = sources.map((e) => renomme(e, ['machine', 'lot', 'texte']));
  const machines = lanes.map(([nom, libelle]): MachineSalle => ({ nom: n(nom), libelle: n(libelle), lire: 'local', lu: new Date(maintenant).toISOString(),
    runs: runsVus.filter((r) => r.machine === n(nom)) }));
  const proj = constanteMaquette<[string, number][]>('PROJ');
  return { maintenant: new Date(maintenant).toISOString(), bloqueApresMin: 20, machines, evenements: filDeBord(runsVus, sourcesVues, 20),
    projets: proj.map(([nom, commits30], i) => ({ nom: n(nom), rang: i + 1, commits30, integresAujourdhui: 0 })),
    compteurs: { lances: 21, integresSeuls: 11, revues: 30 }, sources: ['moteur', 'pré-lecture'], prod: true };
}
