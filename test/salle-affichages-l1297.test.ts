// L1297 : les cinq affichages faux de la salle, vus par Sylvain le 30-12 à 13 h 16. Les faits (lots, heures, nombres) viennent de la fiche du lot ;
// les états de run sont de vrais états figés du dépôt : test/fixtures/salle-11-12/etats.json (la question Q4/admin-5 du 10-12, les runs reportés
// sur la branche de leur lot) et test/fixtures/run-etats-l795 (des runs dont la cible est « main », un run clos en porte rouge).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { compteursDuJour } from '../src/salle/salle-evenements.js';
import { cmdSalle } from '../src/salle/salle-commande.js';
import { runsLocaux } from '../src/salle/salle-local.js';
import { placesDuMoteur } from '../src/salle/salle-places.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { Evenement, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';
import { etatRun, projet, runDistant } from './salle-helpers.js';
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

  it('une question dont le lot est clos au plan un jour d’après ne compte plus ; clos le jour même, mis de côté ou ouvert, elle compte', async () => {
    const d = dossier(), repo = projet(d, 'atlas-web');
    const lot = (id: string, plus: string) => `  - id: ${id}\n    title: "Lot ${id}"\n    estimate: 1\n    created: 2026-12-08\n${plus}`;
    writeFileSync(join(repo, '.cadence', 'raf.yaml'), `lots:\n${lot('L1', '    status: done\n    finished: 2026-12-29\n')}${lot('L2', '    status: done\n    finished: 2026-12-28\n')}${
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
      const page = await fetch(`${/http:\/\/127\.0\.0\.1:\d+\//.exec(dit.join('\n'))![0]}flux`), lecteur = page.body!.getReader();
      const vue = JSON.parse(new TextDecoder().decode((await lecteur.read()).value).replace(/^data: /, '')) as VueSalle;
      await lecteur.cancel();
      expect(vue.machines.map((m) => [m.nom, m.creneaux])).toEqual([['dark-blue', 4]]);
    } finally { process.emit('SIGTERM'); await fin; }
  }, 30_000);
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
