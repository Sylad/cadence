// L1297 : les cinq affichages faux de la salle, vus par Sylvain le 30-12 à 13 h 16. Les faits (lots, heures, nombres) viennent de la fiche du lot ;
// les états de run sont de vrais états figés du dépôt : test/fixtures/salle-11-12/etats.json (la question Q4/admin-5 du 10-12, les runs reportés
// sur la branche de leur lot) et test/fixtures/run-etats-l795 (des runs dont la cible est « main », un run clos en porte rouge).
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clore } from '../v2/src/run/clore.js';
import { occupantRun } from '../v2/src/run/run.js';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { compteursDuJour } from '../src/salle/salle-evenements.js';
import { cmdSalle } from '../src/salle/salle-commande.js';
import { runsLocaux } from '../src/salle/salle-local.js';
import { lecteurDesPlaces, placesDe, placesDesReleves, placesDuMoteur, suiviDesPlaces } from '../src/salle/salle-places.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import { lecteurDePlans, runsTranches } from '../src/salle/salle-tranche.js';
import type { Evenement, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { entreeDuLot } from './changelog-section.js';
import { tempDir } from './helpers.js';
import { etatRun, premiereVue, projet, runDistant } from './salle-helpers.js';
import { AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const PAGE = '../templates/salle/';
const { etatsDeLaVue, ligneRepliee } = await import(`${PAGE}bord.mjs`);
const { boitesAppareils, boitesEtiquettes, disposerCarte, ecartEtiquette, etiquetteRun, recouvre } = await import(`${PAGE}disposition.mjs`);

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

/** L'instant mesuré par la fiche : le 30-12 à 13 h 17. */
const T = new Date(2026, 11, 30, 13, 17);
const le = (jour: number, h: number, m = 0) => new Date(2026, 11, jour, h, m).toISOString();
type Etat = Record<string, unknown> & { id: string; repo: string };
const REELS = join(import.meta.dirname, 'fixtures', 'run-etats-l795');
const reel = (nom: string, repo: string): Etat => ({ ...JSON.parse(readFileSync(join(REELS, `alpha-${nom}.json`), 'utf8')) as Etat, repo, journal: undefined, session: undefined });
const Q4 = (JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'salle-11-12', 'etats.json'), 'utf8')) as { etats: { etat: Etat }[] })
  .etats.map((x) => x.etat).find((e) => e.etat === 'attente')!;
const dossier = () => realpathSync(tempDir());
/** Écrit un état dont le dernier signe de vie est `quand`. */
function poser(parent: string, e: Etat, quand: string, o: { vivant?: boolean } = {}): void {
  const f = etatRun(parent, e, o), d = new Date(quand);
  utimesSync(f, d, d);
}
const lire = (parent: string, maintenant = T): RunSalle[] => runsLocaux({ dossiers: [parent], machine: 'dark-blue', maintenant, bloqueApresMin: 20, env: {} });
const vueDe = (runs: RunSalle[]): VueSalle => ({ maintenant: T.toISOString(), bloqueApresMin: 20, projets: [], evenements: [], sources: [], prod: false,
  machines: [{ nom: 'dark-blue', libelle: '', lire: 'local', runs }], compteurs: { lances: 0, integresSeuls: 0, revues: 0 } });
const etats = (runs: RunSalle[], t = T) => etatsDeLaVue(vueDe(runs), t.getTime()) as { question: RunSalle[]; abandonnes: { run: RunSalle }[] };
const surLaCarte = (runs: RunSalle[], t = T): string[] =>
  disposerCarte(vueDe(runs).machines, 1440, (x: string, n = 13) => x.length * n * 0.6, t.getTime()).appareils.map((a: { run: RunSalle }) => a.run.lot);
const replies = (runs: RunSalle[], t = T): string[] => etats(runs, t).abandonnes.map((x) => ligneRepliee(x, t.getTime()).texte);

describe('L1297 (1) : un run mort depuis plus de 12 h est un run arrêté, plus un bloqué de la carte', () => {
  /** Un des quatre runs de la fiche : arrêté le 29-12 à 22 h 56, l'état et les champs du vrai run L765 rouge en porte. */
  const mort = (repo: string, lot: string, fin: string): Etat => ({ ...reel('20261117115936-2839035', repo), clos: undefined, id: `r-${lot}`, lot, debut: le(29, 20),
    etapes: [{ nom: 'session', depuis: le(29, 20) }, { nom: 'porte', depuis: le(29, 21) }, { nom: 'fin', depuis: fin }] });

  it('L1274, L1251, L1252, L1250, morts à 22 h 56 : hors de la carte, dans « runs arrêtés »', () => {
    const d = dossier(), repo = projet(d, 'cadence');
    for (const lot of ['L1274', 'L1251', 'L1252', 'L1250']) poser(d, mort(repo, lot, le(29, 22, 56)), le(29, 22, 56));
    const runs = lire(d);
    expect(runs.map((r) => [r.statut, r.arrete])).toEqual(Array(4).fill(['bloque', true]));
    expect(surLaCarte(runs)).toEqual([]);
    expect(replies(runs).every((t) => t.includes('arrêté hier vers 22:56')) && replies(runs).length === 4, replies(runs).join('\n')).toBe(true);
  });

  it('à 12 h juste il attend encore le lead, rouge ; une minute de plus, il est arrêté ; tenu par un processus vivant, jamais', () => {
    const d = dossier(), repo = projet(d, 'cadence');
    poser(d, mort(repo, 'L1', le(30, 1, 17)), le(30, 1, 17));
    poser(d, mort(repo, 'L2', le(30, 1, 16)), le(30, 1, 16));
    poser(d, mort(repo, 'L3', le(29, 22, 56)), le(29, 22, 56), { vivant: true });
    expect(surLaCarte(lire(d)).sort()).toEqual(['L1', 'L3']);
  });

  it('l’âge est celui de la fin du run, pas du dernier fichier touché : un journal réécrit ce matin ne le ramène pas dans la carte', () => {
    const d = dossier(), repo = projet(d, 'cadence');
    poser(d, mort(repo, 'L1274', le(29, 22, 56)), le(30, 12));
    expect(surLaCarte(lire(d))).toEqual([]);
  });

  it('sans étape « fin », l’âge est celui du dernier signe de vie', () => {
    const d = dossier(), repo = projet(d, 'cadence');
    for (const [lot, h] of [['L1', 0], ['L2', 6]] as const) poser(d, { ...mort(repo, lot, ''), etapes: undefined, travail: undefined }, le(30, h));
    expect(surLaCarte(lire(d))).toEqual(['L2']);
  });
});

describe('L1297 (2) : « ? N » ne compte que des questions vivantes', () => {
  /** La vraie question figée du 10-12 (Q4/admin-5), posée à `quand`. */
  const question = (repo: string, lot: string, quand: string): Etat => ({ ...Q4, id: `q-${lot}-${quand}`, repo, lot, debut: quand, travail: [{ debut: quand, fin: quand }] });

  it('les questions du 4 au 8-12 et celle d’un lot relancé ne comptent plus ; celle de ce matin compte', () => {
    const d = dossier(), repo = projet(d, 'atlas-web');
    for (const j of [4, 5, 6, 7, 8]) poser(d, question(repo, `L${j}`, le(j, 10)), le(j, 10));
    poser(d, question(repo, 'L144', le(29, 9)), le(29, 9));
    poser(d, { ...reel('20261120124739-1613704', repo), id: 'suite', lot: 'L144', debut: le(30, 13) }, le(30, 13, 5));
    poser(d, question(repo, 'L200', le(30, 9)), le(30, 9));
    const runs = lire(d);
    expect(etats(runs).question.map((r) => r.lot)).toEqual(['L200']);
    expect(replies(runs).filter((t) => t.includes('question sans réponse depuis le ')).length).toBe(5); // repliées, pas perdues
    expect(replies(runs).find((t) => t.includes('L144'))).toContain('relancé à 13:00');
  });

  it('14 jours justes : elle compte ; une minute de plus : non', () => {
    const d = dossier(), repo = projet(d, 'atlas-web');
    poser(d, question(repo, 'L1', le(16, 13, 17)), le(16, 13, 17));
    poser(d, question(repo, 'L2', le(16, 13, 16)), le(16, 13, 16));
    expect(etats(lire(d)).question.map((r) => r.lot)).toEqual(['L1']);
  });

  it('le run qui a relancé le lot n’est plus dans la vue (intégré il y a plus de 24 h, ou clos) : la question ne compte pas ; un autre projet ou un run plus ancien ne relance rien', () => {
    const d = dossier(), a = projet(d, 'atlas-web'), b = projet(d, 'blue-fleet');
    for (const lot of ['L1', 'L2', 'L3', 'L4']) poser(d, question(a, lot, le(25, 9)), le(25, 9));
    const autre = (id: string, repo: string, lot: string, debut: string, plus = {}): Etat => ({ ...reel('20261120124739-1613704', repo), id, lot, debut, ...plus });
    poser(d, autre('fini', a, 'L1', le(26, 9)), le(26, 10));
    poser(d, autre('clos', a, 'L2', le(26, 9), { etat: 'porte-rouge', clos: { date: le(26, 11), cible: 'x', tete: 'y' } }), le(26, 10));
    poser(d, autre('ailleurs', b, 'L3', le(26, 9)), le(26, 10));
    poser(d, autre('avant', a, 'L4', le(24, 9)), le(24, 10));
    const runs = lire(d);
    expect(runs.map((r) => r.id).filter((i) => !i.startsWith('q-'))).toEqual([]);
    expect(etats(runs).question.map((r) => r.lot).sort()).toEqual(['L3', 'L4']);
  });

  it('l’âge d’une question est celui où elle a été posée, écrit dans l’état : son journal réécrit ce matin n’en fait pas une question neuve', () => {
    const d = dossier(), repo = projet(d, 'atlas-web');
    poser(d, question(repo, 'L1', le(4, 9)), le(30, 12));
    poser(d, question(repo, 'L2', le(20, 9)), le(30, 12));
    // reposée depuis : la date est celle du dernier tronçon de travail, pas d'une fin d'avant
    poser(d, { ...question(repo, 'L3', le(4, 9)), etapes: [{ nom: 'fin', depuis: le(4, 9) }], travail: [{ debut: le(4, 9), fin: le(4, 9) }, { debut: le(29, 9), fin: le(29, 10) }] }, le(30, 12));
    const runs = lire(d);
    expect(etats(runs).question.map((r) => r.lot)).toEqual(['L2', 'L3']);
    expect(replies(runs)).toEqual([expect.stringContaining('question sans réponse depuis le 04/12 à 09 h 00')]);
  });

  it('un doublon interrompu puis clos sans intégration n’a pas repris le lot : la question compte ; clos intégré, ou allé jusqu’à sa porte, il l’a repris', () => {
    const d = dossier(), repo = projet(d, 'atlas-web');
    const suite = (lot: string, etat: string, integre: boolean) => poser(d, { ...reel('20261117115936-2839035', repo), id: `s-${lot}`, lot, etat, debut: le(30, 12, 5),
      clos: { date: le(30, 12, 6), cible: 'x', tete: 'y', integre } }, le(30, 12, 6));
    for (const lot of ['L1', 'L2', 'L3']) poser(d, question(repo, lot, le(30, 12)), le(30, 12));
    suite('L1', 'interrompu', false); suite('L2', 'interrompu', true); suite('L3', 'porte-rouge', false);
    expect(etats(lire(d)).question.map((r) => r.lot)).toEqual(['L1']);
  });

  it('le même run dans deux dossiers, une vieille copie finie ou close lue d’abord : la question reste comptée, une fois', () => {
    const a = dossier(), b = dossier(), repo = projet(a, 'atlas-web'), q = question(repo, 'L1', le(30, 9));
    for (const vieille of [{ etat: 'porte-rouge' }, { clos: { integre: false } }]) {
      poser(a, { ...q, ...vieille }, le(20, 10)); poser(b, q, le(30, 9));
      for (const dossiers of [[a, b], [b, a], [b, b]]) {
        const runs = runsLocaux({ dossiers, machine: 'dark-blue', maintenant: T, bloqueApresMin: 20, env: {} });
        expect(runs.map((r) => [r.lot, r.statut])).toEqual([['L1', 'attend']]);
      }
    }
    // deux copies encore dans la vue : la première lue, une seule fois
    poser(a, { ...q, etat: 'porte-rouge' }, le(30, 9));
    const deux = (dossiers: string[]) => runsLocaux({ dossiers, machine: 'dark-blue', maintenant: T, bloqueApresMin: 20, env: {} }).map((r) => r.statut);
    expect([deux([a, b]), deux([b, a])]).toEqual([['bloque'], ['attend']]);
  });

  it('« relancé », « arrêté » : un autre jour que celui de la page est dit', () => {
    const texte = (plus: object) => ligneRepliee({ run: { lot: 'L1', projet: 'p', machine: 'm' }, nettoyer: 'x', ...plus }, T.getTime()).texte as string;
    expect([le(30, 9), le(29, 9), le(26, 9)].map((relance) => texte({ relance }).split(', ')[1]))
      .toEqual(['relancé à 09:00 — nettoyer :', 'relancé hier à 09:00 — nettoyer :', 'relancé le 26/12 à 09:00 — nettoyer :']);
    expect([le(30, 9), le(29, 9), le(26, 9)].map((arrete) => texte({ arrete }).split(', ')[1]))
      .toEqual(['arrêté vers 09:00 — nettoyer :', 'arrêté hier vers 09:00 — nettoyer :', 'arrêté le 26/12 vers 09:00 — nettoyer :']);
  });

  const config = (machines: MachineConfig[]): ConfigSalle => ({ port: 0, machines, sources: [], bloqueApresMin: 20 } as unknown as ConfigSalle);
  it('un run répondu sur une machine, dont une autre garde la copie en question : la copie ne compte pas ; seule, elle compte', async () => {
    const q = runDistant('r144', 'atlas-web', 'L144', 'Session', 'attend', T, { raison: 'question posée', debut: le(30, 9), dernier: le(30, 10) });
    const repris: RunSalle = { ...q, statut: 'vol', raison: '', dernier: le(30, 13) };
    const vue = async (autre: RunSalle[], ici = q) => {
      const s = serveurSalle({ config: config([{ nom: 'a', libelle: '', lire: 'fichier', fichier: 'a' }, { nom: 'b', libelle: '', lire: 'fichier', fichier: 'b' }]), dossiers: [], projets: [], env: {},
        maintenant: () => T, lireDistante: async (m) => ({ lu: T.toISOString(), runs: m.nom === 'a' ? [ici] : autre }) });
      fermer.push(s.fermer);
      await s.relireDistantes();
      return s.relire().machines.map((m) => m.runs.map((r) => r.statut));
    };
    expect(await vue([repris])).toEqual([[], ['vol']]);
    expect(await vue([])).toEqual([['attend'], []]);
    expect(await vue([q])).toEqual([['attend'], ['attend']]); // la même lecture des deux côtés : aucune n'est en retard
    // une vieille copie recopiée sans ses dates (fichier plus neuf que le vrai état) : les dates écrites dans l'état départagent, pas celle du fichier
    const rouge: RunSalle = { ...q, statut: 'bloque', raison: 'porte rouge', dernier: le(30, 12), fin: le(30, 12, 50) }, copie = { ...q, posee: le(30, 10), dernier: le(30, 13) };
    expect(await vue([copie], rouge)).toEqual([['bloque'], []]);
    expect(await vue([rouge], copie)).toEqual([[], ['bloque']]);
    expect(await vue([{ ...q, posee: le(30, 13), dernier: le(30, 11) }], rouge)).toEqual([[], ['attend']]); // reprise puis une nouvelle question
  });

  it('seconde revue de L1297 : deux runs distincts de même identifiant sur deux machines restent deux, aucun n’est la copie de l’autre', async () => {
    // l'identifiant est la seconde du lancement et le PID : ni la machine ni le projet n'y sont
    const q = runDistant('20261230100000-42', 'atlas-web', 'L1', 'Session', 'attend', T, { raison: 'question posée', etapes: [], debut: le(30, 10), posee: le(30, 10, 20), dernier: le(30, 11) });
    for (const autre of [{ projet: 'atlas-api' }, { lot: 'L2' }, { debut: le(30, 10, 5) }]) {
      const s = serveurSalle({ config: config([{ nom: 'a', libelle: '', lire: 'fichier', fichier: 'a' }, { nom: 'b', libelle: '', lire: 'fichier', fichier: 'b' }]), dossiers: [], projets: [], env: {},
        maintenant: () => T, lireDistante: async (m) => ({ lu: T.toISOString(), runs: [m.nom === 'a' ? q : { ...q, ...autre, posee: le(30, 11) }] }) });
      fermer.push(s.fermer);
      await s.relireDistantes();
      const v = s.relire();
      expect([v.compteurs?.lances, v.machines.map((m) => m.runs.length)], JSON.stringify(autre)).toEqual([2, [1, 1]]);
    }
  });

  it('une question dont le lot est clos au plan un jour d’après ne compte plus ; clos avant elle, mis de côté ou ouvert, elle compte', async () => {
    const d = dossier(), repo = projet(d, 'atlas-web');
    const lot = (id: string, plus: string) => `  - id: ${id}\n    title: "Lot ${id}"\n    estimate: 1\n    created: 2026-12-08\n${plus}`;
    writeFileSync(join(repo, '.cadence', 'raf.yaml'), `lots:\n${lot('L1', '    status: done\n    finished: 2026-12-29\n')}${lot('L2', '    status: done\n    finished: 2026-12-27\n')}${
      lot('L3', '    status: todo\n    apres: 2027-01-15\n')}${lot('L4', '    status: todo\n')}`);
    for (const l of ['L1', 'L2', 'L3', 'L4']) poser(d, question(repo, l, le(28, 9)), le(28, 9));
    const s = serveurSalle({ config: config([{ nom: 'dark-blue', libelle: '', lire: 'local' }]), dossiers: [d], projets: [repo], env: {}, maintenant: () => T });
    fermer.push(s.fermer);
    const runs = s.relire().machines[0]!.runs;
    expect(etats(runs).question.map((r) => r.lot).sort()).toEqual(['L2', 'L3', 'L4']);
    expect(replies(runs)).toEqual([expect.stringContaining('lot clos le 29-12')]);
  });

  it('voisin L1154 : un run clos dont l’état dit encore « attente » n’est ni une question ni un run de la salle', () => {
    const d = dossier(), repo = projet(d, 'cadence');
    poser(d, { ...question(repo, 'L1126', le(30, 9)), clos: { integre: true } }, le(30, 9));
    expect(lire(d)).toEqual([]);
  });
});

describe('L1297 (3) : « intégrés seuls » compte les intégrations sur la branche principale', () => {
  const integre = (repo: string, lot: string, cible: string | undefined): Etat => ({ ...reel('20261120124739-1613704', repo), id: `i-${lot}`, lot, cible, debut: le(30, 9),
    etapes: [{ nom: 'session', depuis: le(30, 9) }, { nom: 'fin', depuis: le(30, 10) }] });
  const compte = (runs: RunSalle[], lignes: Evenement[] = []) => compteursDuJour(runs, lignes, T).integresSeuls;

  it('un run intégré sur main compte ; reporté sur la branche de son lot, ou de branche inconnue, non ; sa ligne INTÉGRÉ-AUTO compte, une fois', () => {
    const d = dossier(), repo = projet(d, 'cadence');
    poser(d, integre(repo, 'L1', 'main'), le(30, 10));
    poser(d, integre(repo, 'L2', 'portable/L2'), le(30, 10));
    poser(d, integre(repo, 'L3', undefined), le(30, 10));
    const runs = lire(d);
    expect(Object.fromEntries(runs.map((r) => [r.lot, r.principale]))).toEqual({ L1: true, L2: false, L3: undefined });
    expect(compte(runs)).toBe(1);
    const ligne = (lot: string): Evenement => ({ heure: le(30, 10, 5), type: 'intégré-auto', machine: '', lot: `cadence:${lot}`, texte: 'conforme, sur main, clos (testé)', source: 'moteur' });
    expect(compte(runs, [ligne('L1')])).toBe(1);
    expect(compte(runs, [ligne('L1'), ligne('L2')])).toBe(2);
  });

  it('la branche principale est celle d’origin/HEAD, aussi vue d’un worktree : « tronc » compte, « main » non', () => {
    const d = dossier(), repo = projet(d, 'cadence'), wt = join(d, '.po-cadence-L1');
    execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '-b', 'portable/L1', wt]);
    execFileSync('git', ['-C', repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/tronc']);
    poser(d, integre(repo, 'L1', 'tronc'), le(30, 10));
    poser(d, integre(wt, 'L2', 'tronc'), le(30, 10));
    poser(d, integre(repo, 'L3', 'main'), le(30, 10));
    expect(Object.fromEntries(lire(d).map((r) => [r.lot, r.principale]))).toEqual({ L1: true, L2: true, L3: false });
  });

  it('l’échelle des projets compte de même', async () => {
    const d = dossier(), repo = projet(d, 'cadence');
    poser(d, integre(repo, 'L1', 'main'), le(30, 10));
    poser(d, integre(repo, 'L2', 'portable/L2'), le(30, 10));
    poser(d, { ...integre(repo, 'L3', 'main'), cible: undefined }, le(30, 10));
    const s = serveurSalle({ config: { port: 0, machines: [{ nom: 'x', libelle: '', lire: 'local' }], sources: [], bloqueApresMin: 20 } as unknown as ConfigSalle,
      dossiers: [d], projets: [repo], env: {}, maintenant: () => T });
    fermer.push(s.fermer);
    expect(s.relire().projets.map((p) => p.integresAujourdhui)).toEqual([1]);
  });
});

describe('L1297 (4) : les places sont celles du moteur', () => {
  const MACHINE = (id: string, places: number) => `    - { id: ${id}, places: ${places}, lancer: "true", etat: "true" }\n`;
  const salle = async (moteur: string, machines: MachineConfig[]) => {
    const d = dossier(), f = join(d, 'cadence.yaml');
    writeFileSync(f, moteur);
    const s = serveurSalle({ config: { port: 0, machines, sources: [], bloqueApresMin: 20 } as unknown as ConfigSalle, dossiers: [], projets: [], env: {}, maintenant: () => T,
      lireProjets: () => [], lirePlaces: () => placesDuMoteur(d) });
    fermer.push(s.fermer);
    return { f, s, places: () => s.relire().machines.map((m) => m.creneaux) };
  };
  const DEUX: MachineConfig[] = [{ nom: 'Dark-Blue', libelle: '', lire: 'fichier', fichier: 'x', creneaux: 2 }, { nom: 'petite', libelle: '', lire: 'ssh', hote: 'mini-blue', creneaux: 1 }];

  it('dark-blue 4, mini-blue 2 au moteur, 2 et 1 dans la clé salle: : la page reçoit 4 et 2 ; sans clé moteur:, 2 et 1', async () => {
    const moteur = `moteur:\n  machines:\n${MACHINE('dark-blue', 4)}${MACHINE('mini-blue', 2)}`;
    expect((await salle(moteur, DEUX)).places()).toEqual([4, 2]);
    expect((await salle('salle: {}\n', DEUX)).places()).toEqual([2, 1]);
    expect((await salle(`moteur:\n  machines:\n${MACHINE('autre', 9)}`, DEUX)).places()).toEqual([2, 1]);
  });

  it('zéro config : la machine locale prend les places de la machine du moteur qui porte le nom de cet ordinateur', async () => {
    const m: MachineConfig[] = [{ nom: 'locale', libelle: '', lire: 'local' }];
    expect((await salle(`moteur:\n  machines:\n${MACHINE(JSON.stringify(hostname()), 3)}`, m)).places()).toEqual([3]);
  });

  it('cadence.yaml change pendant que la salle tourne : suivi à la relecture confirmée ; tronqué ou illisible un instant, les places restent', async () => {
    const texte = (n: number) => `moteur:\n  machines:\n${MACHINE('dark-blue', n)}${MACHINE('mini-blue', 2)}`;
    const { f, s, places } = await salle(texte(4), DEUX);
    for (const casse of ['', 'moteur: 3\n', 'moteur: [\n']) {
      writeFileSync(f, casse); await s.relireProjets();
      expect(places()).toEqual([4, 2]);
      writeFileSync(f, texte(4)); await s.relireProjets();
      expect(places()).toEqual([4, 2]);
    }
    writeFileSync(f, 'moteur: [\n'); // resté illisible : une lecture en échec, même répétée, ne change rien
    for (let i = 0; i < 3; i++) await s.relireProjets();
    expect(places()).toEqual([4, 2]);
    writeFileSync(f, texte(6)); await s.relireProjets(); await s.relireProjets();
    expect(places()).toEqual([6, 2]);
  });
});

describe('L1297 (4) : par la commande', () => {
  it('`cadence salle` sert les places du moteur du cadence.yaml du dossier des projets', async () => {
    const d = dossier(), repo = projet(d, 'cadence');
    writeFileSync(join(d, 'cadence.yaml'), 'salle:\n  machines:\n    - { nom: dark-blue, lire: fichier, fichier: /absent.json, creneaux: 2 }\n'
      + 'moteur:\n  machines:\n    - { id: dark-blue, places: 4, lancer: "true", etat: "true" }\n');
    const dit: string[] = [], io = { cwd: repo, env: { HOME: d }, now: () => T, out: (t: string) => dit.push(t), err: (t: string) => dit.push(t) };
    const fin = cmdSalle(['--port', '0'], io as never);
    try {
      await expect.poll(() => dit.join('\n'), { timeout: 15_000 }).toMatch(/http:\/\/127/);
      const vue = await premiereVue(/http:\/\/127\.0\.0\.1:\d+\//.exec(dit.join('\n'))![0]);
      expect(vue.machines.map((m) => [m.nom, m.creneaux])).toEqual([['dark-blue', 4]]);
    } finally { process.emit('SIGTERM'); await fin; }
  }, 30_000);
});

// Revue de L1297 (30-12, 15 h 20) : ses défauts majeurs et ses dix cas voisins, chacun rejoué ici sur les faits de sa preuve.
describe('revue de L1297 : les places du moteur réel, lues dans son relevé', () => {
  // Les deux lignes de dark-blue sont celles du vrai relevé du 30-12 (`.cadence/places-releve.tsv` du dossier des projets, citées par la revue :
  // trois places puis quatre) ; celle de mini-blue est faite sur leur forme, avec le nombre que le relevé disait à la revue (2).
  const A_3 = '1798623139\tdark-blue\t3\t3\tpossible\n', A_4 = '1798625483\tdark-blue\t2\t4\tpossible\n', MINI = '1798625483\tmini-blue\t0\t2\tpossible\n';
  const releve = (texte: string, yaml = 'salle: {}\n') => {
    const d = dossier();
    mkdirSync(join(d, '.cadence'));
    writeFileSync(join(d, 'cadence.yaml'), yaml);
    writeFileSync(join(d, '.cadence', 'places-releve.tsv'), texte);
    return d;
  };
  const DARK: MachineConfig = { nom: 'dark-blue', libelle: '', lire: 'local', creneaux: 2 }, PETITE: MachineConfig = { nom: 'mini-blue', libelle: '', lire: 'ssh', hote: 'mini-blue', creneaux: 1 };

  it('défaut 1 : sans clé moteur:, le relevé dit dark-blue 4 et mini-blue 2 (la page disait 2 et 1) ; la dernière ligne de chaque machine vaut', () => {
    const p = placesDuMoteur(releve(A_3 + A_4 + MINI));
    expect([placesDe(DARK, p), placesDe(PETITE, p)]).toEqual([4, 2]);
    expect(placesDuMoteur(dossier())).toEqual({}); // ni clé ni relevé : rien, la page garde creneaux
  });

  it('une ligne pas finie (le moteur l’écrit) ou d’une autre forme est ignorée ; la clé moteur: passe avant le relevé pour ses machines', () => {
    expect(placesDuMoteur(releve(`${A_3}1798625483\tdark-blue\t2\t4`))).toEqual({ 'dark-blue': 3 });
    expect(placesDuMoteur(releve(`${A_3}1798625483\tdark-blue\t2\t4\tpossi`))).toEqual({ 'dark-blue': 3 });
    expect(placesDuMoteur(releve(`${A_3}# relevé\n\ndark-blue\t9\nx\tdark-blue\t2\tbeaucoup\tpossible\n`))).toEqual({ 'dark-blue': 3 });
    const cle = 'moteur:\n  machines:\n    - { id: dark-blue, places: 6, lancer: "true", etat: "true" }\n';
    expect(placesDuMoteur(releve(A_4 + MINI, cle))).toEqual({ 'dark-blue': 6, 'mini-blue': 2 });
  });

  it('relecture 1 : de deux dossiers, le premier passe avant ; lancée d’un dépôt, `cadence salle` lit le relevé du dossier des projets', async () => {
    const depot = releve(A_3), projets = releve(A_4 + MINI);
    expect(placesDuMoteur(depot, projets)).toEqual({ 'dark-blue': 3, 'mini-blue': 2 });
    expect(placesDuMoteur(projets, depot)).toEqual({ 'dark-blue': 4, 'mini-blue': 2 });
    const d = releve(A_3 + A_4, 'salle:\n  machines:\n    - { nom: dark-blue, lire: fichier, fichier: /absent.json, creneaux: 2 }\n'), repo = projet(d, 'cadence');
    const dit: string[] = [], io = { cwd: repo, env: { HOME: d }, now: () => T, out: (t: string) => dit.push(t), err: (t: string) => dit.push(t) };
    const fin = cmdSalle(['--port', '0'], io as never);
    try {
      await expect.poll(() => dit.join('\n'), { timeout: 15_000 }).toMatch(/http:\/\/127/);
      const vue = await premiereVue(/http:\/\/127\.0\.0\.1:\d+\//.exec(dit.join('\n'))![0]);
      expect(vue.machines.map((m) => [m.nom, m.creneaux])).toEqual([['dark-blue', 4]]);
    } finally { process.emit('SIGTERM'); await fin; }
  }, 30_000);

  it('relecture 2 : le relevé nomme la machine avec une autre casse que la clé salle: : c’est la même machine', () => {
    expect(placesDe(DARK, placesDuMoteur(releve(A_4.replace('dark-blue', 'Dark-Blue'))))).toBe(4);
  });

  it('relecture 3 : le relevé ne s’écrit que quand le moteur passe ; moteur arrêté, sa dernière ligne vaut encore, quel que soit son âge', () => {
    // l'instant de la première ligne réelle, un an plus tôt : la limite d'âge est une décision du lead, pas prise ici (docs/salle.md le dit)
    expect(placesDe(DARK, placesDuMoteur(releve(A_4.replace('1798625483', String(1798625483 - 365 * 86400)))))).toBe(4);
  });

  it('relecture 4 : une clé moteur: mal formée dès le lancement n’emporte pas le relevé, et la salle le dit une fois ; réparée, elle est suivie', () => {
    const d = releve(A_4 + MINI, 'moteur: 3\n'), dit: string[] = [];
    const s = suiviDesPlaces(lecteurDesPlaces(() => placesDuMoteur(d), () => placesDesReleves(d), (t) => dit.push(t)));
    expect([placesDe(DARK, s.places()), placesDe(PETITE, s.places())]).toEqual([4, 2]);
    appendFileSync(join(d, '.cadence', 'places-releve.tsv'), A_3); // le relevé reste suivi tant que la clé est mal formée
    expect([s.relire(), s.relire(), placesDe(DARK, s.places())]).toEqual([false, true, 3]);
    expect(dit).toHaveLength(1);
    expect(dit[0]).toMatch(/moteur/);
    expect(dit[0]).toMatch(/relevé/);
    writeFileSync(join(d, 'cadence.yaml'), 'moteur:\n  machines:\n    - { id: dark-blue, places: 6, lancer: "true", etat: "true" }\n');
    expect([s.relire(), s.relire(), placesDe(DARK, s.places())]).toEqual([false, true, 6]);
    writeFileSync(join(d, 'cadence.yaml'), 'moteur: 3\n'); // lue une fois, puis illisible : les places restent (cadence.yaml en cours d'écriture)
    expect([s.relire(), s.relire(), placesDe(DARK, s.places())]).toEqual([false, false, 6]);
    expect(dit).toHaveLength(1);
  });

  it('voisin 1 : le moteur passe de trois places à quatre pendant que la salle tourne : deux relectures la suivent', () => {
    const d = releve(A_3), s = suiviDesPlaces(() => placesDuMoteur(d));
    expect(placesDe(DARK, s.places())).toBe(3);
    appendFileSync(join(d, '.cadence', 'places-releve.tsv'), A_4);
    expect([s.relire(), s.relire(), placesDe(DARK, s.places())]).toEqual([false, true, 4]);
  });

  it('voisin 2 : zéro place au moteur est zéro place sur la page, pas le creneaux de la clé salle:', async () => {
    let max = 3;
    const s = serveurSalle({ config: { port: 0, machines: [{ nom: 'big-blue', libelle: '', lire: 'local', creneaux: 3 }], sources: [], bloqueApresMin: 20 } as unknown as ConfigSalle,
      dossiers: [], projets: [], env: {}, maintenant: () => T, lireProjets: () => [], lirePlaces: () => ({ 'big-blue': max }) });
    fermer.push(s.fermer);
    expect(s.relire().machines[0]!.creneaux).toBe(3);
    max = 0; await s.relireProjets(); await s.relireProjets();
    expect(s.relire().machines[0]!.creneaux).toBe(0);
  });

  it('voisin 3 : l’hôte ssh écrit avec son utilisateur (« sylva@mini-blue ») est la machine mini-blue du moteur', () => {
    expect(placesDe({ nom: 'atelier', libelle: '', lire: 'ssh', hote: 'sylva@mini-blue', creneaux: 1 }, { 'mini-blue': 2 })).toBe(2);
    expect(placesDe({ nom: 'atelier', libelle: '', lire: 'ssh', hote: 'sylva@autre', creneaux: 1 }, { 'mini-blue': 2 })).toBe(1);
  });

  it('voisin 4 : `cadence salle` lancée d’un dépôt qui a son plan et déclare salle: et moteur: sert les places de ce dépôt', async () => {
    const d = dossier();
    mkdirSync(join(d, '.cadence'));
    writeFileSync(join(d, '.cadence', 'raf.yaml'), 'lots: []\n');
    writeFileSync(join(d, 'cadence.yaml'), 'priority: [app]\nsalle: {machines: [{nom: tour, creneaux: 1}]}\nmoteur: {machines: [{id: tour, places: 4, lancer: lancer, etat: registre}]}\n');
    const dit: string[] = [], io = { cwd: d, env: { HOME: d }, now: () => T, out: (t: string) => dit.push(t), err: (t: string) => dit.push(t) };
    const fin = cmdSalle(['--port', '0'], io as never);
    try {
      await expect.poll(() => dit.join('\n'), { timeout: 15_000 }).toMatch(/http:\/\/127/);
      const vue = await premiereVue(/http:\/\/127\.0\.0\.1:\d+\//.exec(dit.join('\n'))![0]);
      expect(vue.machines.map((m) => [m.nom, m.creneaux])).toEqual([['tour', 4]]);
    } finally { process.emit('SIGTERM'); await fin; }
  }, 30_000);

  // revue de L1329 : « voisin 4 » était rouge quand la page se connectait à l'instant où le compteur du jour arrivait (balayage, retards de 100 et 400 ms)
  it('revue de L1329 : la première vue se lit entière, que le flux la rende avec la vue suivante ou en deux morceaux', async () => {
    const s = serveurSalle({ config: { port: 0, machines: [{ nom: 'tour', libelle: '', lire: 'local', creneaux: 1 }], sources: [], bloqueApresMin: 20 } as unknown as ConfigSalle,
      dossiers: [], projets: [], env: {}, maintenant: () => T, lireProjets: () => [], lirePlaces: () => ({ tour: 4 }) });
    fermer.push(s.fermer);
    // les deux vues du vécu : celle de la connexion, puis la même avec la ligne du jour (la vraie ligne d'un dossier sans lot, lue le 31-12)
    const vue = s.relire(), ligne = 'aujourd’hui, en lots : livrés au plan 0 · clos au plan 0 · poussés sur le distant 0';
    const suivante = `data: ${JSON.stringify({ ...vue, jour: { ligne, jour: '2026-12-30', lu: T.toISOString() } })}\n\n`, texte = `data: ${JSON.stringify(vue)}\n\n`;
    const flux = async (ecrire: (res: ServerResponse) => void) => {
      const srv = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); ecrire(res); });
      fermer.push(() => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()); }));
      await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
      return `http://127.0.0.1:${(srv.address() as { port: number }).port}/`;
    };
    const ensemble = await flux((res) => res.write(texte + suivante));
    const coupee = await flux((res) => { res.write(texte.slice(0, 700)); setTimeout(() => res.write(texte.slice(700)), 50); });
    for (const url of [ensemble, coupee]) expect((await premiereVue(url)).machines.map((m) => [m.nom, m.creneaux])).toEqual([['tour', 4]]);
  });
});

describe('revue de L1297 : une question se date de l’heure où elle a été posée, sur toute machine', () => {
  type Machine = Omit<Partial<VueSalle['machines'][number]>, 'runs'> & { runs: Partial<RunSalle>[] };
  const questions = (machines: Machine[], t: string | number): number => (etatsDeLaVue({ machines }, typeof t === 'number' ? t : Date.parse(t)) as { question: unknown[] }).question.length;
  const Q = { statut: 'attend', raison: 'question posée' } as const;

  it('Codex 1 : le lot clos le 29, la question du 28 : le fichier recopié le 30 ne la ramène pas', () => {
    const compte = (dernier: string) => questions([{ runs: runsTranches([{ ...Q, projet: 'p', lot: 'L1', posee: '2026-12-28', dernier } as RunSalle], ['/p'],
      () => new Map([['L1', { status: 'done', finished: '2026-12-29' }]]) as never, new Date('2026-12-30')) }], '2026-12-30');
    expect(['2026-12-28', '2026-12-30'].map(compte)).toEqual([0, 0]);
  });

  it('sans heure de pose (état d’une version plus ancienne) : comptée le jour de la clôture, plus le lendemain (L1329 : elle l’était à jamais)', () => {
    const tranche = (maintenant: string) => runsTranches([{ ...Q, projet: 'p', lot: 'L1', dernier: '2026-12-28' } as RunSalle], ['/p'],
      () => new Map([['L1', { status: 'done', finished: '2026-12-29' }]]) as never, new Date(maintenant))[0]!.tranche;
    expect(tranche('2026-12-29T12:00')).toBeUndefined();
    expect(tranche('2026-12-30T12:00')).toBe('lot clos le 29-12');
  });

  it('voisin 5 : L1126/t1 posée le 10-12, dernier signe le 11, jour où le vrai plan du dépôt clôt L1126 : elle ne compte plus', () => {
    const d = join(import.meta.dirname, '..'), lire = lecteurDePlans(), t = new Date('2026-12-12');
    expect(lire(d)!.get('L1126')!.finished).toBe('2026-12-11'); // le vrai plan (.cadence/raf.yaml et son archive)
    const q = { ...Q, projet: 'cadence', lot: 'L1126/t1', posee: '2026-12-10T18:12Z', dernier: '2026-12-11T08:30Z' } as RunSalle;
    expect(questions([{ runs: runsTranches([q], [join(dossier(), 'cadence')], () => lire(d), t) }], +t)).toBe(0);
  });

  it('voisin 6 : la maquette attend depuis le 27, le lot est abandonné le 28, le journal réécrit le 29 : plus de demande de validation', () => {
    const d = dossier(), repo = projet(d, 'app'), journal = join(d, 'journal'), t = new Date('2026-12-30');
    writeFileSync(journal, '');
    const f = etatRun(d, { id: 'r', repo, lot: 'L9', etat: 'attente', debut: '2026-12-27', maquette: { etat: 'soumise' }, travail: [{ debut: '2026-12-27', fin: '2026-12-27T12:00Z' }], journal });
    utimesSync(f, new Date(2026, 11, 27, 14), new Date(2026, 11, 27, 14)); utimesSync(journal, new Date(2026, 11, 29, 14), new Date(2026, 11, 29, 14));
    const lus = lire(d, t);
    expect(lus.map((r) => [r.statut, r.posee, r.dernier.slice(0, 10)])).toEqual([['attend', '2026-12-27T12:00Z', '2026-12-29']]);
    expect(questions([{ runs: lus }], +t)).toBe(1); // lot ouvert : elle compte
    expect(questions([{ runs: runsTranches(lus, [repo], () => new Map([['L9', { status: 'dropped', finished: '2026-12-28' }]]) as never, t) }], +t)).toBe(0);
  });

  it('voisin 7 : fini à midi sur A, la copie de B en question depuis 9 h porte un fichier de 13 h : la question ne compte pas', async () => {
    const t = new Date('2026-12-30T14:00Z'), r = { id: 'r', projet: 'p', lot: 'L1', debut: '2026-12-30T08:00Z', etapes: [] };
    const vue = async (b: Partial<RunSalle>) => {
      const s = serveurSalle({ config: { port: 0, machines: ['a', 'b'].map((nom) => ({ nom, libelle: '', lire: 'fichier', fichier: nom })), sources: [], bloqueApresMin: 20 } as unknown as ConfigSalle,
        dossiers: [], projets: [], env: {}, maintenant: () => t, lireDistante: async (m) => ({ lu: t.toISOString(), runs: [{ ...r, machine: m.nom,
          ...(m.nom === 'a' ? { statut: 'fini', raison: 'intégré', fin: '2026-12-30T12:00Z', dernier: '2026-12-30T12:00Z' } : { ...Q, ...b }) } as RunSalle] }) });
      fermer.push(s.fermer);
      await s.relireDistantes();
      return questions(s.relire().machines, +t);
    };
    expect(await vue({ posee: '2026-12-30T09:00Z', dernier: '2026-12-30T13:00Z' })).toBe(0);
    expect(await vue({ posee: '2026-12-30T12:30Z', dernier: '2026-12-30T11:00Z' })).toBe(1); // posée après la fin que A note : c'est A qui est en retard
  });

  it('Codex 2 : la question du 4-12, périmée, ne revient pas quand sa machine est figée, ni quand elle est relue', () => {
    const q = { ...Q, posee: '2026-12-04', dernier: '2026-12-04' };
    expect([undefined, '2026-12-30T12:00Z', undefined].map((figeDepuis) => questions([{ ...(figeDepuis ? { figeDepuis } : {}), runs: [q] }], '2026-12-30T12:10Z'))).toEqual([0, 0, 0]);
  });

  it('voisin 8 : une machine ssh hors ligne depuis une minute ne ramène pas sa question de vingt jours ; celle d’hier reste', () => {
    const portable = (posee: string): Machine => ({ nom: 'portable', lire: 'ssh', lu: '2026-12-30T09:00Z', erreur: 'hors ligne', runs: [{ ...Q, posee, dernier: posee }] });
    expect(['2026-12-10', '2026-12-29'].map((posee) => questions([portable(posee)], '2026-12-30T09:01Z'))).toEqual([0, 1]);
  });

  it('voisin 9 : une maquette passe 14 jours sur une machine déjà figée : elle sort du compteur', () => {
    const v: Machine[] = [{ figeDepuis: '2026-12-30T10:00Z', runs: [{ statut: 'attend', raison: 'maquette à valider', posee: '2026-12-16T12:00Z', dernier: '2026-12-16T12:00Z' }] }];
    expect([11, 13].map((h) => questions(v, Date.UTC(2026, 11, 30, h)))).toEqual([1, 0]);
  });

  it('voisin 10 : la question périmée d’une machine figée ne revient pas quand le run qui a relancé son lot sort de la vue', () => {
    const q = { ...Q, id: 'a', projet: 'p', lot: 'L5', debut: '2026-12-09', posee: '2026-12-10', dernier: '2026-12-10' };
    const b = { id: 'b', projet: 'p', lot: 'L5', statut: 'fini', debut: '2026-12-28', fin: '2026-12-28T12:00Z' } as const;
    expect([[b], []].map((runs, i) => questions([{ nom: 'A', figeDepuis: '2026-12-26', runs: [q] }, { nom: 'B', runs }], Date.UTC(2026, 11, 28 + i, 13)))).toEqual([0, 0]);
  });
});

describe('seconde revue de L1297 : la question d’un lot clos le jour même', () => {
  /** Le plan n'a que le jour de la clôture : on juge à midi, heure locale, comme le lead le lit. */
  const comptees = (lot: { status: string; finished?: string }, posee: string, vue: Date, raison = 'question posée'): number => {
    const q = { statut: 'attend', raison, projet: 'p', lot: 'L1', posee, dernier: posee } as RunSalle;
    const runs = runsTranches([q], ['/p'], () => new Map([['L1', lot]]) as never, vue);
    return (etatsDeLaVue({ machines: [{ runs }] }, vue.getTime()) as { question: unknown[] }).question.length;
  };

  it('posée à 9 h, lot clos le jour même : elle compte ce jour-là (on ne sait pas qui précède), plus ensuite', () => {
    for (const status of ['done', 'dropped']) {
      expect([20, 21, 30].map((j) => comptees({ status, finished: '2026-12-20' }, le(20, 9), new Date(2026, 11, j, 12))), status).toEqual([1, 0, 0]);
    }
    expect(comptees({ status: 'done', finished: '2026-12-20' }, le(20, 9), new Date(2026, 11, 30, 12), 'maquette à valider')).toBe(0);
  });

  it('clos avant la question, sans date de clôture, ou encore ouvert : elle compte toujours', () => {
    const vue = new Date(2026, 11, 30, 12);
    expect([{ status: 'done', finished: '2026-12-19' }, { status: 'done' }, { status: 'doing' }].map((lot) => comptees(lot, le(20, 9), vue))).toEqual([1, 1, 1]);
  });

  it('le jour est le jour local : posée à 23 h 59, lot clos à minuit passé : elle ne compte plus', () => {
    expect(comptees({ status: 'done', finished: '2026-12-21' }, new Date(2026, 11, 20, 23, 59).toISOString(), new Date(2026, 11, 21, 0, 5))).toBe(0);
  });

  it('le vrai plan du dépôt clôt L1126 le 11-12 : sa question du 11-12 ne compte plus le 12', () => {
    const lire = lecteurDePlans(), d = join(import.meta.dirname, '..');
    expect(lire(d)!.get('L1126')!.finished).toBe('2026-12-11');
    const q = { statut: 'attend', raison: 'question posée', projet: 'cadence', lot: 'L1126/t1', posee: new Date(2026, 11, 11, 9).toISOString() } as RunSalle;
    const tranchees = [11, 12].map((j) => runsTranches([{ ...q, dernier: q.posee! }], [join(dossier(), 'cadence')], () => lire(d), new Date(2026, 11, j, 18))[0]!.tranche);
    expect(tranchees).toEqual([undefined, 'lot clos le 11-12']);
  });
});

describe('seconde revue de L1297 : la doc ne prête pas aux barres des projets les intégrations', () => {
  const racine = join(import.meta.dirname, '..'), texte = (f: string) => readFileSync(join(racine, f), 'utf8').replace(/\s+/g, ' ');
  it('les barres dessinent les commits de 30 jours ; ni la doc ni le journal des changements ne leur font compter des intégrations', () => {
    expect(texte('templates/salle/salle.js')).toContain('(p.commits30 ?? 0) / max');
    expect(texte('templates/salle/salle.js')).not.toMatch(/p\.integresAujourdhui[^;]*class="bar"/);
    for (const t of [texte('docs/salle.md'), entreeDuLot(racine, 'L1297').replace(/\s+/g, ' ')]) expect(t).not.toMatch(/bars of the projects count/);
    expect(texte('docs/salle.md')).toContain('the `integresAujourdhui` of each project in the view counts the runs the same way');
  });
});

describe('seconde revue de L1297 : la ligne repliée ne conseille que ce que `cadence run` accepte', () => {
  /** Les états d'un run non intégré (EtatRun, v2/src/run/run.ts). */
  const ETATS = ['en-cours', 'interrompu', 'attente', 'quota', 'sans-commit', 'echec', 'conflit', 'porte-rouge', 'environnement-perime', 'sans-porte',
    'refus-integration', 'plafond-cout', 'connexion', 'contrat-incomplet'];
  /**
   * Un état du 10-12 sous un identifiant d'essai (`clore` arrête les processus marqués de cet identifiant : aucun vrai ne le porte). Un run rendu ne
   * reste dans la salle que 24 h après son dernier signe de vie : le sien est d'hier soir ; un run en cours, en question ou en quota y reste toujours.
   */
  const poserEtat = (d: string, repo: string, nom: string, plus: { etat?: string } & Record<string, unknown>, o: { vivant?: boolean } = {}): string => {
    const id = `essai-l1297-${nom}`, etat = plus.etat ?? 'en-cours', quand = new Date(['en-cours', 'attente', 'quota'].includes(etat) ? le(10, 9) : le(29, 20));
    const f = etatRun(d, { id, repo, branche: `run/${id}`, cible: 'main', base: 'main', worktree: join(d, `wt-${id}`), debut: le(10, 8),
      travail: [{ debut: le(10, 8), fin: le(10, 9) }], etapes: [{ nom: 'session', depuis: le(10, 8) }, { nom: 'fin', depuis: le(10, 9) }], ...plus, etat }, o);
    for (const x of [f, ...(o.vivant ? [f.replace(/\.json$/, '.verrou')] : [])]) utimesSync(x, quand, quand);
    return f;
  };
  const lignesRepliees = (d: string) => new Map(etats(lire(d)).abandonnes.map((x) => [x.run.id, ligneRepliee(x, T.getTime()) as { texte: string; commande: string }]));
  /** La vraie commande, jouée sur l'état : vrai quand elle accepte. */
  const clorAccepte = (f: string): boolean => clore(JSON.parse(readFileSync(f, 'utf8')), () => {}, occupantRun(f)) === 0;

  it('pour chaque état : --clore conseillé quand la vraie commande l’accepte, la reprise quand elle le refuse', () => {
    const d = dossier(), repo = projet(d, 'atlas-web');
    const fichiers = [...ETATS.map((etat) => poserEtat(d, repo, etat, { etat })), poserEtat(d, repo, 'lancement', { lancement: true }),
      poserEtat(d, repo, 'npm-ci', { etat: 'interrompu', interrompu_au_lancement: true })];
    const lignes = lignesRepliees(d);
    expect(lignes.size).toBe(fichiers.length);
    const conseils = Object.fromEntries(fichiers.map((f) => {
      const id = (JSON.parse(readFileSync(f, 'utf8')) as { id: string }).id, { commande } = lignes.get(id)!;
      return [id.replace('essai-l1297-', ''), [commande.startsWith(`cadence run --clore ${id}`), commande, clorAccepte(f)] as const];
    }));
    expect(Object.entries(conseils).filter(([, [conseille, , accepte]]) => conseille !== accepte)).toEqual([]);
    const reprises = Object.entries(conseils).filter(([, [conseille]]) => !conseille).map(([n, [, commande]]) => [n, commande.replace(`essai-l1297-${n}`, '<id>')]);
    expect(reprises).toEqual([['en-cours', 'cadence run --reponse <id> "…"'], ['interrompu', 'cadence run --reponse <id> "…"'], ['attente', 'cadence run --reponse <id> "…"'],
      ['quota', 'cadence run --reponse <id> "…"'], ['npm-ci', 'relancer la même commande cadence run']]);
    const texte = (nom: string) => lignes.get(`essai-l1297-${nom}`)!.texte;
    expect([texte('attente'), texte('quota'), texte('en-cours'), texte('porte-rouge')].map((t) => t.slice(t.indexOf(' — '))))
      .toEqual([' — répondre :', ' — reprendre :', ' — reprendre :', ' — nettoyer :']);
  });

  it('un run qu’un processus tient : --clore et --reponse sont refusés, la ligne ne conseille aucune commande', () => {
    const d = dossier(), repo = projet(d, 'atlas-web');
    const muet = poserEtat(d, repo, 'tenu-muet', { lot: 'L1' }, { vivant: true }), quota = poserEtat(d, repo, 'tenu-quota', { etat: 'quota' }, { vivant: true });
    poserEtat(d, repo, 'suite', { lot: 'L1', etat: 'porte-rouge', debut: le(10, 10) });
    const lignes = lignesRepliees(d);
    for (const [nom, f] of [['tenu-muet', muet], ['tenu-quota', quota]] as const) {
      expect([clorAccepte(f), lignes.get(`essai-l1297-${nom}`)!.commande], nom).toEqual([false, '']);
      expect(lignes.get(`essai-l1297-${nom}`)!.texte, nom).toMatch(/ — son processus tourne encore$/);
    }
  });

  it('une machine d’une version plus ancienne ne dit pas le geste : un run qui attend ou arrêté en route se reprend, un muet est tenu', () => {
    const r = { id: '20261210090000-42', projet: 'p', lot: 'L1', machine: 'm', posee: '2026-12-10', dernier: '2026-12-10', debut: '2026-12-10', etapes: [] };
    const commande = (plus: Partial<RunSalle>) => ligneRepliee(etats([{ ...r, ...plus } as RunSalle]).abandonnes[0], T.getTime()).commande as string;
    expect([{ statut: 'attend', raison: 'question posée' }, { statut: 'attend', raison: 'quota' }, { statut: 'bloque', raison: 'processus du run arrêté', arrete: true },
      { statut: 'bloque', raison: 'sans événement depuis 900 min', relance: '2026-12-11' }, { statut: 'bloque', raison: 'porte rouge, corrections épuisées', arrete: true }]
      .map((p) => commande(p as Partial<RunSalle>))).toEqual([...Array(3).fill('cadence run --reponse 20261210090000-42 "…"'), '', 'cadence run --clore 20261210090000-42']);
  });

  it('un run à reprendre dont le lot est relancé ou tranché : aucune commande, la reprise referait un travail reparti', () => {
    const d = dossier(), repo = projet(d, 'atlas-web');
    const cas = (['attente', 'quota', 'interrompu', 'porte-rouge'] as const).map((etat) => {
      const f = poserEtat(d, repo, `remplace-${etat}`, { etat, lot: `L-${etat}` });
      poserEtat(d, repo, `suite-${etat}`, { etat: 'sans-commit', lot: `L-${etat}`, debut: le(10, 10) });
      return [etat, f] as const;
    });
    const lignes = lignesRepliees(d);
    const vus = cas.map(([etat, f]) => {
      const { texte, commande } = lignes.get(`essai-l1297-remplace-${etat}`)!;
      return [etat, /, relancé .*\d\d:\d\d — /.test(texte), texte.slice(texte.indexOf(' — ')), commande, clorAccepte(f)];
    });
    const rien = (etat: string) => [etat, true, ' — rien à lancer', '', false];
    expect(vus).toEqual([rien('attente'), rien('quota'), rien('interrompu'),
      ['porte-rouge', true, ' — nettoyer :', 'cadence run --clore essai-l1297-remplace-porte-rouge', true]]);
    const r = { id: '20261210090000-42', projet: 'p', lot: 'L1', machine: 'm', posee: '2026-12-29', dernier: '2026-12-29', debut: '2026-12-10', etapes: [], tranche: 'lot clos le 18-12' };
    const ligne = (plus: Partial<RunSalle>) => ligneRepliee(etats([{ ...r, ...plus } as RunSalle]).abandonnes[0], T.getTime()).commande as string;
    expect([ligne({ statut: 'attend', raison: 'question posée', nettoyage: 'reprendre' }),
      ligne({ statut: 'bloque', raison: 'processus du run arrêté', arrete: true }),
      ligne({ statut: 'bloque', raison: 'porte rouge', arrete: true, nettoyage: 'clore' })]).toEqual(['', '', 'cadence run --clore 20261210090000-42']);
  });
});

describe('L1297 (5) : un nom de lot n’est pas réduit à « … » quand la place existe', () => {
  const mesure = (t: string, taille = 13) => t.length * taille * 0.6;
  const il = (min: number) => new Date(T.getTime() - min * 60_000).toISOString();
  const r = (id: string, projetDuRun: string, lot: string, etape: string, lance: number, plus: Partial<RunSalle> = {}) =>
    runDistant(id, projetDuRun, lot, etape, 'vol', T, { machine: 'tour', debut: il(lance), dernier: il(0), ...plus });
  type Boite = { id: string; x: number; y: number; l: number; h: number };
  type Pose = { run: RunSalle; etiquette: { titre: string; coupee: boolean; debut: number; fin: number }; gauche: boolean };
  /** Deux runs dans la même étape : `a`, lancé le premier (rangée du bas), y est entré `dt` min après `b` : l'avion de `b` est sur la bande de l'étiquette de `a`. */
  const serres = (dt: number) => [r('a', 'warhammer40k', 'L77', 'Session', 60), r('b', 'atlas-web', 'L78', 'Session', 50)]
    .map((x, i) => ({ ...x, etapes: x.etapes.map((e) => (e.etat === 'actif' ? { ...e, debut: il(i ? 3 + dt : 3) } : e)) }));
  const pose = (runs: RunSalle[], largeur: number) => disposerCarte([{ nom: 'tour', runs }], largeur, mesure, T.getTime()) as { appareils: Pose[] };
  const sansContact = (c: { appareils: Pose[] }, largeur: number) => {
    const e = boitesEtiquettes(c) as Boite[], b = boitesAppareils(c) as Boite[];
    for (const x of e) for (const y of b) if (x.id !== y.id) expect(recouvre(x, y), `${x.id} sous ${y.id}`).toBe(false);
    for (const [i, x] of e.entries()) for (const y of e.slice(i + 1)) expect(recouvre(x, y), `${x.id} / ${y.id}`).toBe(false);
    for (const x of e) expect(x.x >= 0 && x.x + x.l <= largeur).toBe(true);
  };

  it.each([1440, 1000, 700])('à %i px, à tout écart entre deux avions voisins : les deux noms entiers, sans contact', (largeur) => {
    for (let dt = -3; dt <= 40; dt++) {
      const c = pose(serres(dt), largeur);
      expect(c.appareils.map((a) => a.etiquette.titre).sort(), `écart ${dt} min`).toEqual(['atlas-web:L78', 'warhammer40k:L77']);
      sansContact(c, largeur);
    }
  });

  it('un nom n’est coupé que si aucune place, à droite ou à gauche, ne le contient : cherché pixel par pixel sur 1 920 cartes', () => {
    const noms = ['L7', 'warhammer40k-L77', 'lot-au-nom-vraiment-long-de-37-lettres'], vus = { coupes: 0, aGauche: 0, cartes: 0 };
    const etats: [string, Partial<RunSalle>][] = [['Session', {}], ['Porte', {}], ['Revue', {}], ['Intégré', { statut: 'fini', integre: 'a1b2c3d', fin: il(1) }]];
    for (const largeur of [700, 1000, 1440]) for (let k = 0; k < 640; k++) {
      const runs = [0, 1, 2, 3].map((i) => { const [etape, plus] = etats[(k >> (2 * i)) & 3]!; return r(`r${i}`, 'atlas', `${noms[(k + i) % 3]!}-${i}`, etape, 90 - i * 10, plus); });
      const c = pose(runs, largeur) as { gauche: number; routes: { y: number }[]; appareils: (Pose & { id: string; x: number; y: number; eclair?: boolean })[] };
      vus.cartes++; sansContact(c, largeur);
      for (const a of c.appareils) {
        if (a.gauche) vus.aGauche++;
        const entier = etiquetteRun(a.run, a.eclair) as string;
        if (a.etiquette.titre === entier) continue;
        vus.coupes++;
        const l = mesure(entier), autres = (boitesAppareils(c) as Boite[]).filter((b) => b.id !== a.id);
        // la marge de la machine (son nom, sa description) n'est pas une place : sur la ligne et les deux rangées dessous
        const ecartLigne = a.y - c.routes[0]!.y, bord = ecartLigne >= 0 && ecartLigne <= 52 ? c.gauche - 10 : 9;
        const libre = (x: number) => !autres.some((b) => recouvre({ x: x - 7, y: a.y - 25, l: l + 14, h: 24 }, b));
        const e = ecartEtiquette(a.run) as number, places: number[] = [];
        for (let x = a.x + e; x + l <= largeur - 9; x++) if (libre(x)) places.push(x);
        for (let x = a.x - e - l; x >= bord; x--) if (libre(x)) places.push(x);
        expect(places, `${entier} à ${a.x} px, carte ${k}, ${largeur} px`).toEqual([]);
      }
    }
    expect(vus.cartes).toBe(1920);
    expect(vus.coupes > 0 && vus.aGauche > 0, JSON.stringify(vus)).toBe(true); // les deux issues sont bien jouées
  });

  it('une étiquette posée à gauche ne passe jamais sur le nom de la machine ni sur sa description, de 610 à 700 px (cartes tirées au hasard, graine fixe)', () => {
    let graine = 7, aGauche = 0;
    const hasard = (n: number) => { graine = (graine * 1103515245 + 12345) % 2147483648; return Math.floor(graine / 2147483648 * n); };
    const sur: string[] = [];
    for (const largeur of [610, 640, 680, 700]) for (let k = 0; k < 5000; k++) {
      const runs = Array.from({ length: 2 + hasard(4) }, (_, i) => {
        const x = r(`r${i}`, ['atlas-web', 'cadence', 'warhammer40k'][hasard(3)]!, `L${1100 + i}`, ['Lancé', 'Session', 'Porte'][hasard(3)]!, 90 - i * 10, hasard(5) ? {} : { statut: 'bloque', fin: il(1) });
        const entree = il(hasard(60));
        return { ...x, etapes: x.etapes.map((e) => (e.nom === x.etape ? { ...e, debut: entree } : e)) };
      });
      const c = disposerCarte([{ nom: 'dark-blue', runs }], largeur, mesure, T.getTime()) as { routes: { y: number }[]; appareils: (Pose & { y: number })[] };
      for (const a of c.appareils) {
        const d = a.y - c.routes[0]!.y;
        if (!a.gauche || !a.etiquette.titre || d < 0 || d > 52) continue;
        aGauche++;
        if (a.etiquette.debut < 14 + mesure('dark-blue', 16)) sur.push(`${a.run.lot}, carte ${k}, ${largeur} px`);
      }
    }
    expect(sur).toEqual([]);
    expect(aGauche).toBeGreaterThan(0);
  });

  it('quand aucune place ne le contient, il reste coupé, et le texte entier est au survol', () => {
    const long = 'x'.repeat(120), c = pose([...serres(3), r('c', 'atlas-web', long, 'Session', 5)], 700);
    const a = c.appareils.find((x) => x.run.id === 'c')!;
    expect([a.etiquette.coupee, a.etiquette.titre.endsWith('…')]).toEqual([true, true]);
    sansContact(c, 700);
  });

  it.skipIf(!AVEC_CHROME)('dans la page, à 1440 px : les noms lus à l’écran sont entiers ; capture (SALLE_CAPTURES)', async () => {
    const runs = [...serres(12), r('c', 'cadence', 'L1274', 'Porte', 20), r('d', 'alfred', 'L17', 'Session', 12)];
    const { n } = await pageDeVues(1440, { ...vueDe([]), maintenant: T.toISOString(), machines: [{ nom: 'tour', libelle: 'grosse machine', lire: 'fichier', creneaux: 4, runs }] }, fermer);
    const noms = await n.eval<string[]>('[...document.querySelectorAll("#avions .appareil .etiquette tspan:first-of-type")].map((e) => e.textContent)');
    expect(noms.filter((x) => x.includes(':')).sort()).toEqual(expect.arrayContaining(['atlas-web:L78', 'warhammer40k:L77']));
    expect(noms.filter((x) => x.includes('…'))).toEqual([]);
    if (process.env.SALLE_CAPTURES) { mkdirSync(process.env.SALLE_CAPTURES, { recursive: true }); writeFileSync(join(process.env.SALLE_CAPTURES, 'l1297-noms.png'), Buffer.from(await n.capture(), 'base64')); }
  }, 60_000);
});
