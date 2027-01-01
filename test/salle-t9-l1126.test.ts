// L1126/t9 : périmètre fermé (D-92) — les sept points de la revue de t8, un test (ou plus) pour chacun, et la décision du lead écrite dans la doc.
// 1. Le fil ne garde que 24 h, lignes d'une machine distante non lue ou figée comprises (docs/salle.md, « Lines older than 24 h are left out »).
// 2. Le vrai message de cadence 3.1.1 (« cadence : outil inconnu : salle ») est reconnu : « version de cadence sans salle (à mettre à jour) ».
// 3. Une machine en première lecture compte comme non lue : ni « Aucun run en vol » tout court, ni libellé sans « (machines lues) ».
// 4. « non lue depuis » dit le jour quand ce n'est pas aujourd'hui, comme l'avion (« lue hier à », « lue le 11/12 à »), clé de groupe comprise.
// 5. docs/salle.md dit le repli réel de disposition.mjs. 6. Un répertoire d'états local illisible est une machine non lue. 7. Le changelog est aligné.
process.env.TZ = 'Europe/Paris';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cmdSalle, etatDeCetteMachine } from '../src/salle/salle-commande.js';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { runsLocaux } from '../src/salle/salle-local.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { EtatMachine, Evenement, MachineSalle, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { entreeDuLot } from './changelog-section.js';
import { tempDir } from './helpers.js';
import { etatRun, runDistant } from './salle-helpers.js';
import { auRepos, AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const PAGE = '../templates/salle/';
const { bandeauNonLues, etatsDeLaVue, libelleEnVol, panneDe, raisonNonLue } = await import(`${PAGE}bord.mjs`);
const { horsDuCiel, lueA, remplacant, surLaCarte, texteLueA } = await import(`${PAGE}disposition.mjs`);

const RACINE = join(import.meta.dirname, '..');
const a = (hm: string, jour = 11) => new Date(`2026-12-${String(jour).padStart(2, '0')}T${hm}:00+01:00`);
const lu = (id: string, lot: string, hm: string, plus: Partial<RunSalle> = {}): RunSalle =>
  runDistant(id, lot.split(':')[0]!, lot.split(':')[1]!, 'Session', 'vol', a(hm), { debut: a(hm).toISOString(), dernier: new Date(a(hm).getTime() + 60_000).toISOString(), ...plus });
const SSH = new Error('ssh: connect to host tour port 22: Connection refused');
const tour = (v: VueSalle) => v.machines.find((m) => m.nom === 'tour')!;

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

type Rendu = EtatMachine | Error | Promise<EtatMachine>;
/** Une salle de deux machines distantes, `big` et `tour` ; `etat[machine]` est ce que rend sa lecture (un état, une erreur, ou une lecture qui dure). */
function salle(etat: Record<string, (t: Date) => Rendu>) {
  const machines = [{ nom: 'big', libelle: '', lire: 'ssh', hote: 'big' }, { nom: 'tour', libelle: '', lire: 'ssh', hote: 'tour' }] as MachineConfig[];
  const config: ConfigSalle = { machines, sources: [], bloqueApresMin: 20, port: 0, fichier: null };
  let t = a('07:00');
  const s = serveurSalle({ config, dossiers: [], projets: [], env: {}, maintenant: () => t, compterCommits: async () => 0,
    lireDistante: (m): Promise<EtatMachine> => { const e = etat[m.nom]!(t); return e instanceof Error ? Promise.reject(e) : Promise.resolve(e); } });
  fermer.push(s.fermer);
  return { etat, s, a: (hm: string, jour = 11) => { t = a(hm, jour); },
    voir: async (hm: string, jour = 11): Promise<{ v: VueSalle; ms: number }> => { t = a(hm, jour); await s.relireDistantes(); return { v: s.relire(), ms: t.getTime() }; } };
}
const rien = (t: Date): EtatMachine => ({ lu: t.toISOString(), runs: [] });
const ligne = (hm: string, type: string, texte: string, jour = 11): Evenement => ({ heure: a(hm, jour).toISOString(), type, machine: 'tour', lot: 'p:L1', texte, source: 'moteur' });

describe('L1126/t9 (1) le fil ne garde que 24 h, lignes d’une machine non lue ou figée comprises', () => {
  const LIGNES = [ligne('17:30', 'etape', 'Pré-lecture'), ligne('17:40', 'revue', 'conforme')];
  const fil = (v: VueSalle) => v.evenements.filter((e) => e.source).map((e) => `${e.heure.slice(8, 16)} ${e.type}`);
  const etapes = (v: VueSalle) => tour(v).runs[0]!.etapes.filter((e) => e.source).map((e) => e.nom);

  it('machine lue vendredi à 18 h puis ssh en échec : à 23 h 59 d’âge la ligne est au fil et porte son étape ; à 24 h 01 elle en sort et n’ajoute plus d’étape', async () => {
    const s = salle({ big: rien, tour: (t) => ({ lu: t.toISOString(), runs: [{ ...lu('t1', 'p:L1', '17:00'), machine: 'tour' }], evenements: LIGNES }) });
    const lue = await s.voir('18:00');
    expect([fil(lue.v), etapes(lue.v)]).toEqual([['11T16:40 revue', '11T16:30 etape'], ['Pré-lecture']]);
    s.etat.tour = () => SSH;
    // samedi 17 h 29 : la ligne de 17 h 30 a 23 h 59, celle de 17 h 40 aussi moins de 24 h
    const avant = await s.voir('17:29', 12);
    expect([fil(avant.v), etapes(avant.v), tour(avant.v).erreur]).toEqual([['11T16:40 revue', '11T16:30 etape'], ['Pré-lecture'], SSH.message]);
    // samedi 17 h 31 : la ligne de 17 h 30 a 24 h 01 — elle sort, son étape aussi ; celle de 17 h 40 reste
    const apres = await s.voir('17:31', 12);
    expect([fil(apres.v), etapes(apres.v)]).toEqual([['11T16:40 revue'], []]);
    // samedi 19 h (le scénario de la revue) : plus aucune ligne de vendredi ; le run de la dernière lecture, lui, reste (en contour)
    const tard = await s.voir('19:00', 12);
    expect([fil(tard.v), etapes(tard.v), tour(tard.v).runs.map((r) => r.id)]).toEqual([[], [], ['t1']]);
  });

  it('la borne : une ligne de 24 h pile reste, une ligne de 24 h et une minute sort', async () => {
    const s = salle({ big: rien, tour: (t) => ({ lu: t.toISOString(), runs: [], evenements: [ligne('09:00', 'revue', 'pile', 10), ligne('08:59', 'revue', 'vieille', 10)] }) });
    expect((await s.voir('09:00')).v.evenements.map((e) => e.texte)).toEqual(['pile']);
  });

  it('machine figée (son instantané n’est plus réécrit) : ses lignes sortent du fil à 24 h, comme celles d’une machine non lue', async () => {
    const fige = a('18:00').toISOString();
    const s = salle({ big: rien, tour: () => ({ lu: fige, runs: [], evenements: LIGNES }) });
    const lue = await s.voir('18:10');
    expect([fil(lue.v), !!tour(lue.v).figeDepuis]).toEqual([['11T16:40 revue', '11T16:30 etape'], true]);
    const tard = await s.voir('19:00', 12);
    expect([fil(tard.v), !!tour(tard.v).figeDepuis]).toEqual([[], true]);
  });

  it('une panne de source exportée par une machine reste au fil au-delà de 24 h (elle dure, docs/salle.md)', async () => {
    const panne: Evenement = { heure: a('08:00').toISOString(), type: 'source', machine: 'tour', lot: '', texte: 'moteur.log illisible : ENOENT', panne: true };
    const s = salle({ big: rien, tour: (t) => ({ lu: t.toISOString(), runs: [], evenements: [panne] }) });
    await s.voir('08:00');
    expect((await s.voir('09:00', 13)).v.evenements.map((e) => [e.type, e.heure])).toEqual([['source', a('08:00').toISOString()]]);
  });
});

describe('L1126/t9 (2) le vrai message de cadence 3.1.1 est reconnu', () => {
  const m = (erreur: string, lire = 'ssh') => ({ nom: 'tour', lire, erreur, runs: [] });
  it('le message est celui qu’écrit bin/cadence.js pour un outil inconnu : « cadence : outil inconnu : salle (cadence --help) » → « version de cadence sans salle (à mettre à jour) »', () => {
    const bin = readFileSync(join(RACINE, 'bin', 'cadence.js'), 'utf8');
    const gabarit = /io\.err\(`(cadence : outil inconnu : \$\{tool\}[^`]*)`\)/.exec(bin)?.[1];
    expect(gabarit).toBe('cadence : outil inconnu : ${tool} (cadence --help)');
    expect(raisonNonLue(m(gabarit!.replace('${tool}', 'salle')))).toBe('ssh : version de cadence sans salle (à mettre à jour)');
    expect(raisonNonLue(m(gabarit!.replace('${tool}', 'salle'), 'commande'))).toBe('commande : version de cadence sans salle (à mettre à jour)');
  });
  it('les autres formes gardent le même texte ; un autre outil inconnu, ou « sallex », garde son message', () => {
    expect([raisonNonLue(m('commande inconnue : salle (cadence --help)')), raisonNonLue(m('error: unknown command \'salle\''))])
      .toEqual(['ssh : version de cadence sans salle (à mettre à jour)', 'ssh : version de cadence sans salle (à mettre à jour)']);
    expect([raisonNonLue(m('cadence : outil inconnu : sallex (cadence --help)')), raisonNonLue(m('cadence : outil inconnu : orchestrate (cadence --help)'))])
      .toEqual(['ssh : cadence : outil inconnu : sallex (cadence --help)', 'ssh : cadence : outil inconnu : orchestrate (cadence --help)']);
  });
});

describe('L1126/t9 (3) une machine en première lecture compte comme non lue', () => {
  it('tant que tour n’a pas répondu : pas « Aucun run en vol » tout court, libellé « runs en vol (machines lues) » ; dès qu’elle répond : « Aucun run en vol », « runs en vol »', async () => {
    let repondre: (e: EtatMachine) => void = () => {};
    const s = salle({ big: rien, tour: () => new Promise<EtatMachine>((ok) => { repondre = ok; }) });
    const lecture = s.s.relireDistantes();
    await new Promise((ok) => setTimeout(ok, 20)); // big a répondu, tour pas encore
    const v = s.s.relire(), e = etatsDeLaVue(v, a('07:00').getTime());
    expect(v.machines.map((x) => [x.nom, !!x.enLecture])).toEqual([['big', false], ['tour', true]]);
    expect([e.nonLues, e.aucun, e.vide, libelleEnVol(e)]).toEqual([['tour'], true, 'Aucun run en vol sur les machines lues · runs inconnus sur tour', 'runs en vol (machines lues)']);
    expect(bandeauNonLues(v, a('07:00').getTime())).toEqual([]); // pas une panne : la marge dit « lecture… »
    repondre({ lu: a('07:00').toISOString(), runs: [] });
    await lecture;
    const e2 = etatsDeLaVue(s.s.relire(), a('07:00').getTime());
    expect([e2.nonLues, e2.vide, libelleEnVol(e2)]).toEqual([[], 'Aucun run en vol', 'runs en vol']);
  });

  it('aucune machine n’a encore répondu (la première vue) : « Runs inconnus : aucune machine lue »', () => {
    const s = salle({ big: () => new Promise<EtatMachine>(() => {}), tour: () => new Promise<EtatMachine>(() => {}) });
    const e = etatsDeLaVue(s.s.relire(), a('07:00').getTime());
    expect([e.nonLues, e.vide, libelleEnVol(e)]).toEqual([['big', 'tour'], 'Runs inconnus : aucune machine lue', 'runs en vol (machines lues)']);
  });
});

describe('L1126/t9 (4) « non lue depuis » dit le jour quand ce n’est pas aujourd’hui, comme l’avion', () => {
  const h = (hm: string, jour = 11) => a(hm, jour).toISOString();
  const m = (nom: string, depuis: string, plus: Partial<MachineSalle> = {}) => ({ nom, libelle: '', lire: 'ssh', erreur: 'x', lu: depuis, erreurDepuis: depuis, runs: [], ...plus }) as MachineSalle;
  const textes = (machines: MachineSalle[], ms: number) => bandeauNonLues({ machines }, ms).map((g: { noms: string[]; texte: string }) => `${g.noms.join('+')} ${g.texte.split(' — ')[0]}`);

  it('le bandeau et la marge : aujourd’hui « depuis 08:05 », hier « depuis hier à 08:05 », avant « depuis le 11/12 à 08:05 » — les mots de « lue … » de l’avion', () => {
    for (const [ms, dit] of [[a('23:59').getTime(), '08:05'], [a('00:01', 12).getTime(), 'hier à 08:05'], [a('08:25', 14).getTime(), 'le 11/12 à 08:05']] as const) {
      expect(textes([m('tour', h('08:05'))], ms)).toEqual([`tour non lue depuis ${dit}`]);
      expect(panneDe(m('tour', h('08:05')), ms)).toBe(`non lue depuis ${dit}`);
      expect(texteLueA(h('08:05'), ms)).toBe(/^\d/.test(dit) ? `lue à ${dit}` : `lue ${dit}`); // même format que l'avion
    }
  });

  it('une machine figée dit le jour de la même façon ; une machine lue ne dit rien', () => {
    const figee = { nom: 'tour', libelle: '', lire: 'fichier', lu: h('08:40'), figeDepuis: h('08:40'), runs: [] } as MachineSalle;
    expect([panneDe(figee, a('09:00').getTime()), panneDe(figee, a('09:00', 12).getTime()), panneDe(figee, a('09:00', 14).getTime()), panneDe({ nom: 'x', runs: [] }, a('09:00').getTime())])
      .toEqual(['figée depuis 08:40', 'figée depuis hier à 08:40', 'figée depuis le 11/12 à 08:40', '']);
    expect(textes([figee], a('09:00', 14).getTime())).toEqual(['tour figée depuis le 11/12 à 08:40']);
  });

  it('la clé de groupe porte le jour : deux machines non lues depuis 09:00 de jours différents ont chacune leur ligne ; du même jour, une seule', () => {
    const ms = a('10:00', 14).getTime();
    expect(textes([m('a', h('09:00', 11)), m('b', h('09:00', 12))], ms)).toEqual(['a non lue depuis le 11/12 à 09:00', 'b non lue depuis le 12/12 à 09:00']);
    expect(textes([m('a', h('09:00', 12)), m('b', h('09:00', 12))], ms)).toEqual(['a+b non lues depuis le 12/12 à 09:00']);
    // hier et aujourd'hui, même heure : deux lignes aussi
    expect(textes([m('a', h('09:00', 13)), m('b', h('09:00', 14))], ms)).toEqual(['a non lue depuis hier à 09:00', 'b non lue depuis 09:00']);
  });
});

describe('L1126/t9 (5) et la décision du lead : docs/salle.md dit le repli réel et ce que font les lignes du journal', () => {
  const doc = readFileSync(join(RACINE, 'docs', 'salle.md'), 'utf8').replace(/\s+/g, ' ');

  it('le repli réel de disposition.mjs, que la doc décrit : un run de la dernière lecture n’est jamais replié par l’âge ; lu bloqué ou en attente, il l’est dès qu’un run plus récent de son lot existe ailleurs ; lu en vol, jamais', () => {
    const perdue = { nom: 'tour', libelle: '', lire: 'ssh', erreur: 'x', lu: a('08:05').toISOString(), runs: [] } as MachineSalle;
    const vieux = (statut: RunSalle['statut']) => ({ ...lu('t1', 'p:L1', '08:00', { statut, raison: statut === 'attend' ? 'question posée' : '' }), machine: 'tour' });
    const neuf = { ...lu('b1', 'p:L1', '10:00'), machine: 'big' }, ms = a('10:01', 14).getTime();
    const hors = (r: RunSalle, tous: RunSalle[]) => horsDuCiel(r, ms, tous, lueA(perdue, r));
    expect((['bloque', 'attend', 'vol'] as const).map((st) => [hors(vieux(st), [vieux(st)]), hors(vieux(st), [vieux(st), neuf]), remplacant(vieux(st), [neuf])?.id]))
      .toEqual([[false, true, 'b1'], [false, true, 'b1'], [false, false, undefined]]);
    expect(surLaCarte({ ...perdue, runs: [vieux('bloque')] }, ms, [vieux('bloque')]).length).toBe(1); // 3 jours après, seul : toujours dans le ciel
  });

  it('la doc ne dit plus « never fold » sans réserve : jamais par l’âge, repliés « relancé à HH:MM » quand le lot est relancé ailleurs, et `--clore` se lance sur la machine du run', () => {
    expect(doc).not.toMatch(/never turn « bloqué », never fold, never leave/);
    expect(doc).toMatch(/never fold for their age/i);
    expect(doc).toMatch(/read « bloqué » or waiting[^.]*newer run of (its|the same) lot[^.]*« relancé à HH:MM »/i);
    expect(doc).toMatch(/read in flight is never replaced/i);
    expect(doc).toMatch(/`cadence run --clore <id>`, to run on the machine of the run/i);
  });

  it('décision du lead : REVUE, LIVRÉ et etape peuvent faire avancer les étapes d’après la fin du run (Revue, Intégré, En prod) ; elles ne créent, ne retirent, ne bloquent ni ne remplacent un run', () => {
    expect(doc).toMatch(/`REVUE`, `LIVRÉ` and `etape` lines[^.]*steps that come after the end of the run \(`Revue`, `Intégré`, `En prod`\)[^.]*state of the machine does not know/i);
    expect(doc).toMatch(/they never create, remove, block or replace a run/i);
    expect(doc).toMatch(/version de cadence sans salle \(à mettre à jour\)/);
  });
});

describe('L1126/t9 (6) un répertoire d’états local illisible est une machine non lue, pas une liste vide fraîche', () => {
  const locale = (d: string) => {
    let t = a('08:00');
    const config: ConfigSalle = { machines: [{ nom: 'ici', libelle: '', lire: 'local' }] as MachineConfig[], sources: [], bloqueApresMin: 20, port: 0, fichier: null };
    const s = serveurSalle({ config, dossiers: [d], projets: [], env: {}, maintenant: () => t, compterCommits: async () => 0 });
    fermer.push(s.fermer);
    return (hm: string) => { t = a(hm); const v = s.relire(); return { m: v.machines[0]!, e: etatsDeLaVue(v, t.getTime()), ms: t.getTime(), v }; };
  };
  const unRun = (d: string) => etatRun(d, { id: '1', repo: join(d, 'p'), lot: 'L1', etat: 'en-cours', debut: a('07:50').toISOString(), etapes: [{ nom: 'session', depuis: a('07:50').toISOString() }] }, { vivant: true });

  it.skipIf(process.getuid?.() === 0)('lu à 08:00 puis le dossier perd ses droits : la machine porte l’erreur et l’heure de sa dernière lecture, son run reste (en contour, hors « en vol »), jamais « Aucun run en vol » ; droits rendus : lue de nouveau', () => {
    const d = tempDir(), etats = join(d, '.cadence-run'), voir = locale(d);
    unRun(d);
    const lue = voir('08:00');
    expect([lue.m.erreur, lue.m.runs.length, lue.e.enVol, lue.e.nonLues]).toEqual([undefined, 1, 1, []]);
    chmodSync(etats, 0o000);
    try {
      const perdue = voir('08:30');
      expect(perdue.m.erreur).toMatch(/\.cadence-run illisible : EACCES/);
      expect([perdue.m.lu, perdue.m.erreurDepuis, perdue.m.runs.map((r) => r.id)]).toEqual([a('08:00').toISOString(), a('08:30').toISOString(), ['1']]);
      expect([perdue.e.enVol, perdue.e.nonLues, lueA(perdue.m, perdue.m.runs[0]!)]).toEqual([0, ['ici'], a('08:00').toISOString()]);
      expect(raisonNonLue(perdue.m)).toMatch(/^lecture : .*\.cadence-run illisible : EACCES/);
      expect(bandeauNonLues(perdue.v, perdue.ms)[0].texte).toMatch(/^non lue depuis 08:00 — lecture : /);
      // la suite d'échecs garde l'heure du premier
      expect(voir('08:40').m.erreurDepuis).toBe(a('08:30').toISOString());
    } finally { chmodSync(etats, 0o755); }
    const relue = voir('08:50');
    expect([relue.m.erreur, relue.m.lu, relue.m.runs.length, relue.e.enVol, relue.e.nonLues]).toEqual([undefined, a('08:50').toISOString(), 1, 1, []]);
  });

  it('jamais lue et illisible (« .cadence-run » est un fichier) : erreur, aucun run, « Runs inconnus : aucune machine lue »', () => {
    const d = tempDir();
    writeFileSync(join(d, '.cadence-run'), 'pas un dossier');
    const vu = locale(d)('08:00');
    expect(vu.m.erreur).toMatch(/\.cadence-run illisible : ENOTDIR/);
    expect([vu.m.lu, vu.m.runs, vu.e.nonLues, vu.e.vide]).toEqual([undefined, [], ['ici'], 'Runs inconnus : aucune machine lue']);
  });

  it('l’autre côté : un dossier d’états absent (aucun run jamais lancé) ou vide n’est pas une erreur — machine lue, « Aucun run en vol »', () => {
    const absent = tempDir(), vide = tempDir();
    mkdirSync(join(vide, '.cadence-run'));
    for (const d of [absent, vide]) {
      const vu = locale(d)('08:00');
      expect([vu.m.erreur, vu.m.lu, vu.m.runs, vu.e.nonLues, vu.e.vide]).toEqual([undefined, a('08:00').toISOString(), [], [], 'Aucun run en vol']);
    }
    expect(runsLocaux({ dossiers: [absent], machine: 'ici', maintenant: a('08:00'), bloqueApresMin: 20, env: {} })).toEqual([]);
  });

  it('`cadence salle --etat` sur un dossier illisible échoue (code 1) et dit pourquoi sur sa dernière ligne d’erreur, au lieu de rendre « runs: [] » à la salle qui le lit', async () => {
    const d = tempDir(), repo = join(d, 'p');
    mkdirSync(repo);
    writeFileSync(join(d, '.cadence-run'), 'pas un dossier');
    const config: ConfigSalle = { machines: [], sources: [], bloqueApresMin: 20, port: 0, fichier: null };
    expect(() => etatDeCetteMachine(config, [d], {}, a('08:00'))).toThrow(/\.cadence-run illisible : ENOTDIR/);
    const out: string[] = [], err: string[] = [];
    const io = { cwd: repo, env: {}, out: (l: string) => out.push(l), err: (l: string) => err.push(l), now: () => a('08:00') };
    expect(await cmdSalle(['--etat'], io as never)).toBe(1);
    expect([out, err.length]).toEqual([[], 1]);
    expect(err[0]).toMatch(/^cadence salle : .*\.cadence-run illisible : ENOTDIR/);
    // l'autre côté : le dossier redevenu lisible, la commande répond
    rmSync(join(d, '.cadence-run'));
    mkdirSync(join(d, '.cadence-run')); // L1347 : sans dossier d'états du tout, la commande échoue aussi (test/salle-local.test.ts)
    expect(await cmdSalle(['--etat'], io as never)).toBe(0);
    expect(JSON.parse(out[0]!).runs).toEqual([]);
  });
});

it('L1126/t9 (7) le changelog n’annonce plus de run « bloqué » par l’âge sur une machine figée ou injoignable : ses runs restent ceux de sa dernière lecture, « lue à HH:MM »', () => {
  const duLot = entreeDuLot(RACINE, 'L1126'), passe4 = duLot.split('\n').find((l) => /4th pass/.test(l)) ?? '';
  expect(passe4).toMatch(/figée depuis HH:MM/);
  expect(passe4).toMatch(/lue à HH:MM/);
  expect(duLot).not.toMatch(/then turn « bloqué » after|vu à HH:MM/);
  // la règle qui reste vraie : « bloqué » après bloqueApres, compté par la machine qui fait tourner le run
  expect(duLot).toMatch(/`salle\.bloqueApres` minutes without a sign of life/);
  const t9 = duLot.split('\n').find((l) => /L1126[,/ ]+(pass )?t9\b/.test(l)) ?? '';
  expect(t9).toMatch(/version de cadence sans salle \(à mettre à jour\)/);
  expect(t9).toMatch(/24 h/);
});

describe.skipIf(!AVEC_CHROME)('L1126/t9 la page dans un vrai navigateur', () => {
  const lire = (n: { eval: <T>(e: string) => Promise<T> }) => n.eval<{ libelle: string; vide: string; nonlues: string; marges: string[]; cartes: string[]; touches: string[][]; defile: boolean }>(auRepos(`(() => {
    const b = [...document.querySelectorAll('[data-etiquette]')].map((e) => [e.textContent, e.getBoundingClientRect()]).filter(([, r]) => r.width && r.height);
    const touches = []; for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { const [p, r] = b[i], [q, s] = b[j];
      if (r.left < s.right && s.left < r.right && r.top < s.bottom && s.top < r.bottom) touches.push([p, q]); }
    return { libelle: document.getElementById('enVol-lib').textContent, vide: document.getElementById('vide').hidden ? '' : document.getElementById('vide').textContent,
      nonlues: document.getElementById('nonlues').hidden ? '' : document.getElementById('nonlues').textContent,
      marges: [...document.querySelectorAll('.etat-route')].map((e) => [...e.querySelectorAll('tspan')].map((x) => x.textContent).join(' ')),
      cartes: [...document.querySelectorAll('.machine .md')].filter((e) => e.getBoundingClientRect().width).map((e) => e.textContent.trim()), touches, defile: document.documentElement.scrollWidth > innerWidth }; })()`)); // L1301 : au repos, pas en plein glissement d'une vue à l'autre
  const capture = async (n: { capture: () => Promise<string> }, nom: string) => {
    if (!process.env.SALLE_CAPTURES) return;
    mkdirSync(process.env.SALLE_CAPTURES, { recursive: true });
    writeFileSync(join(process.env.SALLE_CAPTURES, nom), Buffer.from(await n.capture(), 'base64'));
  };

  it('1440 px : tour en première lecture → « runs en vol (machines lues) », sous le ciel « … runs inconnus sur tour », marge « lecture… » ; elle répond → « runs en vol », « Aucun run en vol »', async () => {
    let repondre: (e: EtatMachine) => void = () => {};
    const s = salle({ big: rien, tour: () => new Promise<EtatMachine>((ok) => { repondre = ok; }) });
    const lecture = s.s.relireDistantes();
    await new Promise((ok) => setTimeout(ok, 20));
    const { n, pousser } = await pageDeVues(1440, s.s.relire(), fermer);
    expect(await lire(n)).toMatchObject({ libelle: 'runs en vol (machines lues)', vide: 'Aucun run en vol sur les machines lues · runs inconnus sur tour', marges: ['lecture…'], nonlues: '', touches: [] });
    await capture(n, 'salle-t9-premiere-lecture-1440.png');
    repondre({ lu: a('07:00').toISOString(), runs: [] });
    await lecture;
    await pousser(s.s.relire());
    expect(await lire(n)).toMatchObject({ libelle: 'runs en vol', vide: 'Aucun run en vol', marges: [], nonlues: '' });
  }, 90_000);

  it('1440 px et téléphone : trois jours après, la marge, le bandeau et l’avion disent le jour (« non lue depuis le 11/12 à 08:05 », « lue le 11/12 à 08:05 »), en entier, sans rien toucher', async () => {
    for (const largeur of [1440, 390]) {
      const s = salle({ big: rien, tour: (t) => ({ lu: t.toISOString(), runs: [{ ...lu('t1', 'p:L1', '08:00'), machine: 'tour' }] }) });
      const { n, pousser } = await pageDeVues(largeur, (await s.voir('08:05')).v, fermer);
      s.etat.tour = () => SSH;
      await pousser((await s.voir('08:25', 14)).v);
      const vu = await lire(n);
      expect(vu.nonlues).toBe('tour non lue depuis le 11/12 à 08:05 — ssh : ssh: connect to host tour port 22: Connection refused · les runs de sa dernière lecture restent dessinés en contour (« lue à… »)');
      expect([vu.touches, vu.defile]).toEqual([[], false]);
      if (largeur === 1440) {
        expect(vu.marges).toEqual(['non lue depuis le 11/12 à 08:05']);
        expect(await n.eval<string[]>(`[...document.querySelectorAll('#avions .appareil.contour [data-etiquette]')].map((e) => e.textContent)`)).toEqual(['p:L1 · lue le 11/12 à 08:05']);
      } else expect(vu.cartes).toEqual(['', 'non lue depuis le 11/12 à 08:05']);
      await capture(n, `salle-t9-non-lue-jour-${largeur}.png`);
    }
  }, 120_000);
});
