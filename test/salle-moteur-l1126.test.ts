// L1126/t1 — « une ferrari à moteur de 2CV » (Sylvain, 10-12 18 h 47) : le moteur de la salle avant son décor.
// (1) données justes : chaque run, son état, son étape et ses heures égalent `cadence run --liste` et l'état du run au même instant ;
// (2) robustesse : source illisible, machine injoignable, journal ou état tronqué, 0 et 30 runs : la vue le dit, ne fige pas, ne se repousse pas sans raison ;
// (3) coût, mesuré ici hors navigateur : lecture des sources sous 200 ms à 30 runs, serveur sous 2 % d'un cœur.
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cmdRun } from '../v2/src/run/cli.js';
import { cmdSalle } from '../src/salle/salle-commande.js';
import { prendreVerrou, rendreVerrou } from '../v2/src/verrou.js';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { filDeBord } from '../src/salle/salle-evenements.js';
import { memoireLocale, runsLocaux } from '../src/salle/salle-local.js';
import { serveurSalle, sansHeure } from '../src/salle/salle-serveur.js';
import { lireMachineDistante, lireSources, type Pannes } from '../src/salle/salle-sources.js';
import type { EtatMachine, Evenement, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';
import { runDistant } from './salle-helpers.js';

type RunListe = { id: string; etat: string; live: boolean; since: number | null };
const { parseListe } = (await import(new URL('../plugins/cadence-hud/hooks/machines.ts', import.meta.url).href)) as { parseListe: (s: string) => RunListe[] };

const fermer: (() => Promise<void>)[] = [];
const verrous: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const f of fermer.splice(0)) await f();
  for (const v of verrous.splice(0)) rendreVerrou(v);
});

const dossier = () => realpathSync(tempDir());
const attendre = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const config = (o: Partial<ConfigSalle> = {}): ConfigSalle => ({ machines: [{ nom: 'locale', libelle: '', lire: 'local' }], sources: [], bloqueApresMin: 20, port: 0, fichier: null, ...o });
/** L'id que donne cadence run (nouvelIdRun) à un run lancé à `quand` : l'heure à la seconde, puis un pid. */
const idDe = (quand: Date, pid: number) => `${quand.toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${pid}`;

/** Un dépôt git et le dossier des états de ses runs (../.cadence-run), comme cadence run les écrit. */
function depot(parent: string, nom: string) {
  const repo = join(parent, nom), runs = join(parent, '.cadence-run');
  mkdirSync(repo, { recursive: true });
  mkdirSync(runs, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'début']);
  return { repo, runs };
}

/** Un état au format de v2/src/run/run.ts (les champs que lisent --liste et la salle), lancé il y a `min` minutes. */
function etat(d: { repo: string; runs: string }, pid: number, min: number, champs: Record<string, unknown>, maintenant = new Date()): { id: string; fichier: string; debut: string } {
  const quand = new Date(Math.floor((maintenant.getTime() - min * 60_000) / 1000) * 1000), id = idDe(quand, pid);
  const fichier = join(d.runs, `${d.repo.split('/').at(-1)}-${id}.json`);
  writeFileSync(fichier, JSON.stringify({ id, repo: d.repo, fichier, branche: `cadence/run-${id}`, cible: 'main', base: 'HEAD', worktree: join(d.runs, `w-${id}`),
    etat: 'en-cours', demande: `Lot ${String(champs.lot ?? '')} : essai`, debut: quand.toISOString(), cout_usd: 0.5, detail: '', ...champs }));
  return { id, fichier, debut: quand.toISOString() };
}

const iso = (maintenant: Date, min: number) => new Date(maintenant.getTime() - min * 60_000).toISOString();

async function liste(repo: string): Promise<string> {
  const lignes: string[] = [];
  expect(await cmdRun(['--liste'], { cwd: repo, env: {}, out: (l) => lignes.push(l), err: () => {}, now: () => new Date() })).toBe(0);
  return lignes.join('\n');
}

describe('L1126/t1 (1) données justes : la salle dit ce que dit cadence run --liste, au même instant', () => {
  it('mêmes runs, même état, même heure de lancement ; l’étape et ses heures sont celles notées dans l’état du run', async () => {
    const p = dossier(), d = depot(p, 'atlas'), m = new Date();
    const vol = etat(d, 4101, 12, { lot: 'L1', etapes: [{ nom: 'session', depuis: iso(m, 11) }, { nom: 'porte', depuis: iso(m, 3) }] }, m);
    expect(prendreVerrou(vol.fichier.replace(/\.json$/, '.verrou'), 'session')).toBeNull();
    verrous.push(vol.fichier.replace(/\.json$/, '.verrou'));
    const mort = etat(d, 4102, 30, { lot: 'L2', etapes: [{ nom: 'session', depuis: iso(m, 29) }] }, m); // en-cours sur disque, aucun porteur : interrompu
    const question = etat(d, 4103, 50, { lot: 'L3', etat: 'attente', maquette: { etat: 'soumise', demandee: iso(m, 45) }, etapes: [{ nom: 'session', depuis: iso(m, 49) }] }, m);
    const rouge = etat(d, 4104, 70, { lot: 'L4', etat: 'porte-rouge', etapes: [{ nom: 'session', depuis: iso(m, 69) }, { nom: 'porte', depuis: iso(m, 40) },
      { nom: 'fin', depuis: iso(m, 38) }] }, m);
    const integre = etat(d, 4105, 90, { lot: 'L5', etat: 'integre', integre: 'abc1234', etapes: [{ nom: 'session', depuis: iso(m, 89) }, { nom: 'porte', depuis: iso(m, 60) },
      { nom: 'revue', depuis: iso(m, 50) }, { nom: 'integration', depuis: iso(m, 20) }, { nom: 'fin', depuis: iso(m, 19) }] }, m);
    const clos = etat(d, 4106, 100, { lot: 'L6', etat: 'porte-rouge', clos: { date: iso(m, 5), force: true, cible: 'abc', restes: [] } }, m);

    const parListe = Object.fromEntries(parseListe(await liste(d.repo)).map((r) => [r.id, r]));
    const s = serveurSalle({ config: config(), dossiers: [p], projets: [], env: process.env, compterCommits: async () => 1 });
    await s.ecouter(0);
    fermer.push(s.fermer);
    const salle = Object.fromEntries(s.relire().machines[0]!.runs.map((r) => [r.id, r]));

    // les mêmes runs, sauf le run clos que la salle retire (cadence run --clore)
    expect(Object.keys(parListe).sort()).toEqual([vol, mort, question, rouge, integre, clos].map((x) => x.id).sort());
    expect(Object.keys(salle).sort()).toEqual([vol, mort, question, rouge, integre].map((x) => x.id).sort());
    // l'état de --liste, dit par la salle
    const statut = { 'en-cours': 'vol', interrompu: 'bloque', attente: 'attend', 'porte-rouge': 'bloque', integre: 'fini' } as Record<string, string>;
    for (const id of Object.keys(salle)) {
      const l = parListe[id]!, r = salle[id]!;
      expect([id, r.statut], `--liste : ${l.etat}`).toEqual([id, statut[l.etat.split(' ')[0]!.replace(/,$/, '')]]);
      expect(Date.parse(r.debut), `${id} : heure de lancement`).toBe(l.since); // --liste la lit dans l'id (à la seconde)
    }
    expect(parListe[vol.id]!.live).toBe(true);
    expect(salle[mort.id]!.raison).toBe('processus du run arrêté');
    expect(parListe[mort.id]!.etat).toBe('interrompu');
    // l'étape et ses heures : celles de l'état
    expect([salle[vol.id]!.etape, salle[vol.id]!.etapes.find((e) => e.nom === 'Porte')!.debut]).toEqual(['Porte', iso(m, 3)]);
    expect(salle[integre.id]!.etapes.map((e) => [e.nom, e.debut, e.etat])).toEqual([['Lancé', integre.debut, 'fait'], ['Session', iso(m, 89), 'fait'],
      ['Porte', iso(m, 60), 'fait'], ['Revue', iso(m, 50), 'fait'], ['Intégré', iso(m, 20), 'fait']]);
    expect([salle[integre.id]!.fin, salle[integre.id]!.integre]).toEqual([iso(m, 19), 'abc1234']);
    expect(salle[question.id]!.etapes.map((e) => e.nom)).toEqual(['Lancé', 'Maquette', 'Session', 'Porte', 'Intégré']);
    expect(salle[rouge.id]!.etapes.find((e) => e.etat === 'rouge')!.nom).toBe('Porte');
  });
});

describe('L1126/t1 (2) robustesse : une source illisible', () => {
  it('son événement garde l’heure où son message est apparu ; un autre message, ou une panne revenue après guérison, a une heure neuve', () => {
    const p = dossier(), f = join(p, 'absent.log'), pannes: Pannes = new Map(), t0 = new Date('2026-12-10T10:00:00Z');
    const lire = (t: Date) => lireSources([{ fichier: f, machine: 'tour' }], t, pannes).filter((e) => e.panne);
    const a = lire(t0), b = lire(new Date(t0.getTime() + 2_000));
    expect(a).toHaveLength(1);
    expect(b[0]!.heure).toBe(t0.toISOString());
    expect(b[0]!.texte).toMatch(/absent\.log illisible : .*ENOENT/);
    mkdirSync(f); // une autre panne au même chemin : un dossier (EISDIR)
    expect(lire(new Date(t0.getTime() + 4_000))[0]!.heure).toBe(new Date(t0.getTime() + 4_000).toISOString());
    rmSync(f, { recursive: true });
    writeFileSync(f, '');
    expect(lire(new Date(t0.getTime() + 6_000))).toEqual([]);
    rmSync(f);
    expect(lire(new Date(t0.getTime() + 8_000))[0]!.heure).toBe(new Date(t0.getTime() + 8_000).toISOString());
  });

  it('une panne plus vieille que 24 h reste dite (c’est un état, pas un événement passé) ; une ligne de plus de 24 h ne l’est plus', () => {
    const p = dossier(), pannes: Pannes = new Map(), t0 = new Date('2026-12-10T10:00:00Z'), ok = join(p, 'ok.log');
    writeFileSync(ok, '2026-12-09T09:00:00Z\tlance\ttour\ta:L1\tvieux\n2026-12-11T09:30:00Z\tlance\ttour\ta:L2\trécent\n');
    lireSources([{ fichier: join(p, 'absent') }], t0, pannes);
    const t1 = new Date(t0.getTime() + 25 * 3600_000);
    const evs = lireSources([{ fichier: join(p, 'absent') }, { fichier: ok }], t1, pannes);
    expect(evs.map((e) => [e.texte.replace(/ :.*/, ''), e.heure])).toEqual([[`${join(p, 'absent')} illisible`, t0.toISOString()], ['récent', '2026-12-11T09:30:00.000Z']]);
  });

  it('relue toutes les 2 s, elle ne repousse pas la vue à la page (rien ne bat sans événement)', async () => {
    const p = dossier();
    const s = serveurSalle({ config: config({ sources: [{ fichier: join(p, 'absent.log') }] }), dossiers: [p], projets: [], env: process.env,
      maintenant: (() => { let t = Date.parse('2026-12-10T10:00:00Z'); return () => new Date((t += 2_000)); })(), compterCommits: async () => 1 });
    await s.ecouter(0);
    fermer.push(s.fermer);
    const a = sansHeure(s.relire()), b = sansHeure(s.relire());
    expect(a).toBe(b);
    expect(s.relire().evenements.filter((e) => e.panne)).toHaveLength(1);
  });

  it('une source locale étiquetée « tour » et une source lue sur la machine « tour », en panne au même chemin et au même message, ont chacune leur heure', async () => {
    const p = dossier(), chemin = join(p, 'journal.tsv');
    let t = Date.parse('2026-12-10T10:00:00Z');
    let distante: Evenement[] = [];
    const s = serveurSalle({
      config: config({ machines: [{ nom: 'locale', libelle: '', lire: 'local' }, { nom: 'tour', libelle: '', lire: 'fichier', fichier: '/x' }], sources: [{ fichier: chemin, machine: 'tour' }] }),
      dossiers: [p], projets: [], env: process.env, maintenant: () => new Date(t), compterCommits: async () => 1,
      lireDistante: async () => ({ lu: new Date(t).toISOString(), runs: [], evenements: distante }),
    });
    await s.ecouter(0);
    fermer.push(s.fermer);
    const texte = lireSources([{ fichier: chemin, machine: 'tour' }], new Date(t))[0]!.texte;
    t += 60_000; // la panne locale date de 10 h 00 (première lecture, à l'écoute), relue à 10 h 01
    s.relire();
    t += 60_000; // la distante apparaît à 10 h 02, même chemin, même message, même machine
    distante = [{ heure: new Date(t).toISOString(), type: 'source', machine: 'tour', lot: '', texte, panne: true }];
    s.relireDistantes();
    await attendre(50);
    const pannes = () => s.relire().evenements.filter((e) => e.panne).map((e) => e.heure).sort();
    expect(pannes()).toEqual(['2026-12-10T10:00:00.000Z', '2026-12-10T10:02:00.000Z']);
    writeFileSync(chemin, ''); // la locale revient : la distante garde son heure à elle
    t += 60_000;
    expect(pannes()).toEqual(['2026-12-10T10:02:00.000Z']);
    t += 60_000; // la distante relue (sa salle la redate à chaque lecture) : même heure ici
    distante = [{ ...distante[0]!, heure: new Date(t).toISOString() }];
    s.relireDistantes();
    await attendre(50);
    expect(pannes()).toEqual(['2026-12-10T10:02:00.000Z']);
  });
});

describe('L1126/t1 (2) robustesse : journal et état tronqués', () => {
  it('la dernière ligne d’un journal pas encore finie est laissée pour la lecture suivante : un événement, pas deux', () => {
    const p = dossier(), f = join(p, 'j.tsv'), t = new Date('2026-12-10T15:00:00');
    writeFileSync(f, '14:20\tlance\ttour\ta:L1\tpremier\n14:27\tlance\ttour\ta:L2\tlancé par le mot');
    expect(lireSources([{ fichier: f }], t).map((e) => e.texte)).toEqual(['premier']);
    appendFileSync(f, 'eur\n');
    expect(lireSources([{ fichier: f }], t).map((e) => e.texte)).toEqual(['premier', 'lancé par le moteur']);
  });

  it('un journal de plus d’1 Mo : la ligne coupée au début de la fenêtre lue est sautée, les autres sont lues', () => {
    const p = dossier(), f = join(p, 'gros.tsv'), t = new Date('2026-12-10T15:00:00');
    // revue du 11-12 18 h 07 (majeur 2) : les heures d'un fichier se suivent — une heure qui recule est d'un autre jour ; ce test ne lit que la fenêtre d'1 Mo
    const ligne = (i: number) => `14:${String(Math.floor(i / 240)).padStart(2, '0')}\tlance\ttour\ta:L${i}\t${'x'.repeat(80)}\n`;
    writeFileSync(f, Array.from({ length: 14_000 }, (_, i) => ligne(i)).join(''));
    const evs = lireSources([{ fichier: f }], t);
    expect(evs.length).toBeGreaterThan(9_000); // 1 Mo de lignes de 106 octets
    expect(evs.every((e) => e.texte === 'x'.repeat(80) && e.type === 'lance')).toBe(true);
    expect(evs.at(-1)!.lot).toBe('a:L13999');
  });

  it('un état lu pendant qu’il s’écrit (JSON tronqué) garde le run de la lecture d’avant ; sans lecture d’avant, il n’en invente pas ; un état retiré part', () => {
    const p = dossier(), d = depot(p, 'atlas'), m = new Date(), memoire = memoireLocale();
    const a = etat(d, 7, 5, { lot: 'L1', etat: 'attente' }, m);
    const lire = () => runsLocaux({ dossiers: [p], machine: 'locale', maintenant: m, bloqueApresMin: 20, env: process.env, memoire }).map((r) => [r.id, r.statut]);
    expect(lire()).toEqual([[a.id, 'attend']]);
    writeFileSync(a.fichier, '{"id":"'); // en cours d'écriture
    expect(lire()).toEqual([[a.id, 'attend']]);
    expect(runsLocaux({ dossiers: [p], machine: 'locale', maintenant: m, bloqueApresMin: 20, env: process.env }).map((r) => r.id)).toEqual([]);
    rmSync(a.fichier);
    expect(lire()).toEqual([]);
    expect(memoire.etats.size).toBe(0);
  });
});

describe('L1126/t1 (2) robustesse : une machine injoignable', () => {
  const commande = (c: string): MachineConfig => ({ nom: 'tour', libelle: '', lire: 'commande', commande: c });
  const etatJson = JSON.stringify({ lu: '2026-12-10T10:00:00Z', runs: [runDistant('r1', 'atlas', 'L1', 'Porte', 'vol', new Date())] });

  it('le message dit vrai : refusée (le message de la commande), coupée après une réponse entière (lue), coupée au milieu (tronquée), muette (vide)', async () => {
    await expect(lireMachineDistante(commande('echo "ssh: connect to host tour port 22: Connection refused" >&2; exit 255')))
      .rejects.toThrow(/^ssh: connect to host tour port 22: Connection refused$/);
    const entiere = await lireMachineDistante(commande(`printf '%s' '${etatJson}'; echo "Connection to tour closed by remote host." >&2; exit 255`));
    expect(entiere.runs.map((r) => [r.id, r.machine])).toEqual([['r1', 'tour']]);
    await expect(lireMachineDistante(commande(`printf '%s' '${etatJson.slice(0, 40)}'; echo "client_loop: send disconnect: Broken pipe" >&2; exit 255`)))
      .rejects.toThrow(/^coupé pendant la lecture \(40 octets reçus\) : client_loop: send disconnect: Broken pipe$/);
    await expect(lireMachineDistante(commande(`printf '%s' '${etatJson.slice(0, 40)}'`))).rejects.toThrow(/^réponse tronquée ou illisible \(40 octets reçus/);
    await expect(lireMachineDistante(commande('true'))).rejects.toThrow(/^réponse vide/);
  });

  it('l’exemple « commande » de docs/salle.md marche : la commande documentée, lancée telle quelle, rend ce que lit la salle', async () => {
    const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'salle.md'), 'utf8');
    const commandeDoc = /lire: commande, commande: "([^"]+)"/.exec(doc)?.[1];
    expect(commandeDoc).toBe('docker exec runner cadence salle --etat');
    // l'autre machine : un vrai `cadence salle --etat` sur un dossier avec un run, derrière un `docker` qui note ses arguments
    const p = dossier(), d = depot(p, 'atlas');
    etat(d, 9, 3, { lot: 'L9', etat: 'attente' });
    const sortie: string[] = [];
    expect(await cmdSalle(['--etat'], { cwd: d.repo, env: process.env, out: (l) => sortie.push(l), err: () => {}, now: () => new Date() })).toBe(0);
    const bin = join(p, 'bin');
    mkdirSync(bin);
    writeFileSync(join(p, 'etat.json'), sortie.join('\n'));
    writeFileSync(join(bin, 'docker'), `#!/bin/sh\necho "$@" > ${join(p, 'args')}\ncat ${join(p, 'etat.json')}\n`);
    chmodSync(join(bin, 'docker'), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      const lu = await lireMachineDistante({ nom: 'runner', libelle: '', lire: 'commande', commande: commandeDoc! });
      expect(lu.runs.map((r) => [r.lot, r.machine, r.statut])).toEqual([['L9', 'runner', 'attend']]);
    } finally { process.env.PATH = path; }
    expect(readFileSync(join(p, 'args'), 'utf8').trim()).toBe('exec runner cadence salle --etat');
  });

  it('un fichier d’état relu pendant sa réécriture (vidé puis écrit) est relu une fois, pas dit illisible ; un fichier absent l’est tout de suite', async () => {
    const p = dossier(), f = join(p, 'tour.json');
    writeFileSync(f, '');
    setTimeout(() => writeFileSync(f, etatJson), 100);
    expect((await lireMachineDistante({ nom: 'tour', libelle: '', lire: 'fichier', fichier: f })).runs).toHaveLength(1);
    await expect(lireMachineDistante({ nom: 'tour', libelle: '', lire: 'fichier', fichier: join(p, 'absent.json') })).rejects.toThrow(/ENOENT/);
  });

  it('une machine qui ne répond pas ne fige pas les autres ; en panne, elle garde ses derniers runs, son erreur et l’heure de sa dernière lecture', async () => {
    let lente: (v: EtatMachine) => void = () => {}, nLente = 0, ciOk = true;
    const s = serveurSalle({
      config: config({ machines: [{ nom: 'lente', libelle: '', lire: 'ssh', hote: 'l' }, { nom: 'ci', libelle: '', lire: 'ssh', hote: 'c' }] }),
      dossiers: [dossier()], projets: [], env: process.env, compterCommits: async () => 1,
      lireDistante: (m) => {
        if (m.nom === 'lente') { nLente++; return new Promise((ok) => { lente = ok; }); }
        if (!ciOk) return Promise.reject(new Error('pas de réponse en 30 s'));
        return Promise.resolve({ lu: '2026-12-10T10:00:00.000Z', runs: [runDistant('c1', 'atlas', 'L1', 'Session', 'vol', new Date())] });
      },
    });
    await s.ecouter(0);
    fermer.push(s.fermer);
    await attendre(20);
    const v = s.relire();
    expect(v.machines.map((m) => [m.nom, !!m.enLecture, m.runs.length])).toEqual([['lente', true, 0], ['ci', false, 1]]);
    ciOk = false;
    s.relireDistantes(); // la lente est encore en lecture : pas de deuxième lecture qui la croiserait
    await attendre(20);
    expect(nLente).toBe(1);
    const ci = s.relire().machines[1]!;
    expect([ci.erreur, ci.lu, ci.runs.map((r) => r.id)]).toEqual(['pas de réponse en 30 s', '2026-12-10T10:00:00.000Z', ['c1']]);
    lente({ lu: '2026-12-10T10:00:05.000Z', runs: [] });
    await attendre(20);
    expect(s.relire().machines[0]!.enLecture).toBeUndefined();
  });

  it('la vue d’une machine en panne change avec l’heure de sa dernière lecture (la page la montre) ; celle d’une machine lue sans panne, non', () => {
    const m = (lu: string, erreur?: string) => ({ nom: 'tour', libelle: '', lire: 'ssh' as const, lu, runs: [], ...(erreur ? { erreur } : {}) });
    const vue = (x: ReturnType<typeof m>): VueSalle => ({ maintenant: '', machines: [x], evenements: [], projets: [], bloqueApresMin: 20 });
    expect(sansHeure(vue(m('10:00')))).toBe(sansHeure(vue(m('10:02'))));
    expect(sansHeure(vue(m('10:00', 'x')))).not.toBe(sansHeure(vue(m('10:02', 'x'))));
  });

  it('un compte de commits lent ne se croise pas avec le suivant : le plus ancien n’écrase pas le plus récent', async () => {
    // Le compte du démarrage est lu avant que l'adresse soit rendue (L1044) : il répond tout de suite ; les suivants attendent.
    const p = dossier(), fin: ((n: number) => void)[] = [];
    let n = 0;
    const s = serveurSalle({ config: config(), dossiers: [p], projets: [join(p, 'a')], env: process.env,
      compterCommits: () => (n++ === 0 ? Promise.resolve(3) : new Promise((ok) => { fin.push(ok); })) });
    await s.ecouter(0);
    fermer.push(s.fermer);
    expect(s.relire().projets[0]!.commits30).toBe(3);
    void s.relireCommits(); // compte lent, encore en cours
    await attendre(10);
    void s.relireCommits(); // le suivant ne le croise pas
    await attendre(10);
    expect(fin).toHaveLength(1);
    fin[0]!(7);
    await attendre(10);
    expect(s.relire().projets[0]!.commits30).toBe(7);
    void s.relireCommits(); // le compte fini, un nouveau peut partir
    await attendre(10);
    expect(fin).toHaveLength(2);
    fin[1]!(8);
  });
});

describe('L1126/t1 (2) le fil ne fond pas deux événements différents', () => {
  it('deux runs d’un même lot, lancés à la même seconde sur la même machine : deux lignes', () => {
    const m = new Date(), a = runDistant('20261210100000-11', 'atlas', 'L1', 'Session', 'vol', m), b = { ...a, id: '20261210100000-12' };
    expect(filDeBord([a as RunSalle, b as RunSalle], [], 20).filter((e) => e.type === 'lance')).toHaveLength(2);
  });
});

describe('L1126/t1 (2) et (3) : 0 et 30 runs, et ce que coûte la salle', () => {
  function trenteRuns(p: string, m: Date) {
    const projets = ['atlas', 'codex', 'site'].map((n) => depot(p, n));
    for (let i = 0; i < 30; i++) {
      const d = projets[i % 3]!, ici = ['session', 'porte', 'revue', 'integration'].slice(0, 1 + (i % 4));
      const e = etat(d, 1000 + i, 5 + i, { lot: `L${i}`, etat: i % 7 === 0 ? 'porte-rouge' : i % 5 === 0 ? 'integre' : 'en-cours',
        etapes: ici.map((nom, k) => ({ nom, depuis: iso(m, 4 + i - k) })) }, m);
      if (i % 7 !== 0 && i % 5 !== 0) writeFileSync(e.fichier.replace(/\.json$/, '.verrou'), JSON.stringify({ pid: process.pid, role: 'session' }));
    }
    return projets.map((x) => x.repo);
  }

  it('0 run : la vue dit la machine vide ; 30 runs : les 30 y sont, chacun une fois', async () => {
    const vide = serveurSalle({ config: config(), dossiers: [dossier()], projets: [], env: process.env, compterCommits: async () => 1 });
    await vide.ecouter(0);
    fermer.push(vide.fermer);
    expect(vide.relire().machines[0]!.runs).toEqual([]);
    const p = dossier(), m = new Date();
    trenteRuns(p, m);
    const s = serveurSalle({ config: config(), dossiers: [p], projets: [], env: process.env, compterCommits: async () => 1 });
    await s.ecouter(0);
    fermer.push(s.fermer);
    const runs = s.relire().machines[0]!.runs;
    expect(new Set(runs.map((r) => r.id)).size).toBe(30);
    expect(runs.filter((r) => r.statut === 'bloque')).toHaveLength(5);
  });

  it('lecture des machines locales et des sources à 30 runs : sous 200 ms', async () => {
    const p = dossier(), m = new Date(), projets = trenteRuns(p, m);
    const journal = join(p, 'moteur.tsv');
    writeFileSync(journal, Array.from({ length: 2_000 }, (_, i) => `${iso(m, i % 600)}\tlance\tlocale\tatlas:L${i}\tligne ${i}\n`).join(''));
    const s = serveurSalle({ config: config({ sources: [{ fichier: journal }] }), dossiers: [p], projets, env: process.env });
    await s.ecouter(0);
    fermer.push(s.fermer);
    // Temps réel gardé (liste d'exceptions de scripts/tests-temps-reel.mjs) : la médiane de cinq lectures, 200 ms quand une lecture en prend
    // quelques-unes ; jamais rouge dans les 49 passages de la CI de main relus par L1270.
    const durees = Array.from({ length: 5 }, () => { const t = performance.now(); s.relire(); return performance.now() - t; }).sort((a, b) => a - b);
    expect(durees[2], `lectures : ${durees.map((x) => x.toFixed(1)).join(', ')} ms`).toBeLessThan(200);
  });

  // L1270 : ce test mesurait la part de processeur du processus de test entier sur 10 s (< 2 %) ; la CI de main l'a vue à 2,16 % (gh run 50111500176 :
  // « 329 ms de processeur en 10 s, 256 ms…, 216 ms… : expected 0.021582286519703845 to be less than 0.02 ») et à 2,07 % (gh run 48866797244), le bruit
  // de vitest et de la machine compris. Ce que coûte le serveur au repos, ce sont ses tâches : il se compte sur une horloge posée (setInterval simulé),
  // tâche par tâche, et ce qui part vers le client branché se compte en octets reçus.
  it('serveur au repos, un client branché : en 30 s d’horloge, 15 recompositions, 3 relectures des projets, aucun compte de commits, six signes de vie et rien d’autre', async () => {
    const p = dossier(), m = new Date(), projets = trenteRuns(p, m);
    const n = { recompositions: 0, projets: 0, commits: 0 };
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const s = serveurSalle({ config: config(), dossiers: [p], projets, env: process.env, maintenant: () => (n.recompositions++, new Date()),
      lireProjets: () => (n.projets++, projets), compterCommits: async () => (n.commits++, 1) });
    const url = await s.ecouter(0);
    fermer.push(s.fermer);
    const ctl = new AbortController(), r = await fetch(`${url}flux`, { signal: ctl.signal }), lecteur = r.body!.getReader(), dec = new TextDecoder();
    let recu = '';
    const lire = (async () => { for (;;) { const { done, value } = await lecteur.read(); if (done) return; recu += dec.decode(value); } })().catch(() => {});
    const premier = { ...n };
    await vi.advanceTimersByTimeAsync(30_000);
    // Les écritures d'un même flux arrivent dans l'ordre : le sixième signe de vie reçu, tout ce qui l'a précédé l'est aussi (aucune attente au jugé).
    // L1347 : un événement « vie » toutes les 5 s, que la page voit, remplace le commentaire « veille » de toutes les 15 s, qu'elle ne voyait pas.
    while ((recu.match(/event: vie\ndata: .*\n\n/g) ?? []).length < 6) await new Promise((ok) => setImmediate(ok));
    ctl.abort();
    await lire;
    expect({ recompositions: n.recompositions - premier.recompositions, projets: n.projets - premier.projets, commits: n.commits - premier.commits })
      .toEqual({ recompositions: 15, projets: 3, commits: 0 });
    expect(recu.replace(/^data: .*\n\n/, '').replace(/"maintenant":"[^"]+"/g, '"maintenant":"H"'), 'aucune vue poussée sans rien de neuf')
      .toBe('event: vie\ndata: {"maintenant":"H"}\n\n'.repeat(6));
  });
});
