// L1126/t4 : la revue de la passe t3 (.cadence/revues/cadence-L1126_t3.md, 11-12 09 h 59). Un test par défaut : les 4 majeurs (projets fusionnés par
// préfixe, « lancés aujourd'hui » qui perdait des lancements, run du journal resté « en vol » sans fin, doc en retard) et les mineurs 5 à 8.
// Chacun a été vu rouge sur le code de la passe t3.
process.env.TZ = 'Europe/Paris';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { compteursDuJour, lotConnu, projetConnu, runsDuMoteur } from '../src/salle/salle-evenements.js';
import { dossierGitCommun, journalDeLivraisons, worktreesDesProjets } from '../src/salle/salle-projets.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { EtatMachine, Evenement, MachineSalle, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';
import { MAINTENANT, vueFigee } from './salle-fixture-11-12.js';

const PAGE = '../templates/salle/';
const { etatsDeLaVue } = await import(`${PAGE}bord.mjs`);
const { abandonne, disposerCarte, glisse, horsDuCiel } = await import(`${PAGE}disposition.mjs`);

const racine = join(import.meta.dirname, '..');
const a = (hm: string, jour = 11) => new Date(`2026-12-${jour}T${hm}+01:00`);
const cle = (r: RunSalle) => `${r.projet}:${r.lot}`;
const machine = (v: VueSalle, nom: string) => v.machines.find((m) => m.nom === nom)!;
const run = (plus: Partial<RunSalle>): RunSalle => ({ id: 'r', projet: 'p', lot: 'L1', demande: '', machine: 'tour', statut: 'vol', raison: '', etape: 'Session',
  etapes: [], debut: a('08:00').toISOString(), dernier: a('08:00').toISOString(), ...plus });
const ligne = (hm: string, type: string, m: string, lot: string, source = 'moteur'): Evenement => ({ heure: a(hm).toISOString(), type, machine: m, lot, texte: '', source });
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

/** Un serveur de salle sur une machine distante `tour` dont chaque lecture rend (ou lève) ce que `lire` donne à l'instant `t`. */
function salleDistante(lire: (t: Date) => EtatMachine, projets: string[] = []) {
  let t = a('09:00');
  const config: ConfigSalle = { machines: [{ nom: 'tour', libelle: '', lire: 'ssh', hote: 'tour' } as MachineConfig], sources: [], bloqueApresMin: 20, port: 0, fichier: null };
  const s = serveurSalle({ config, dossiers: [], projets, env: {}, maintenant: () => t, lireDistante: async () => lire(t), compterCommits: async () => 0 });
  fermer.push(s.fermer);
  return { a: async (quand: Date) => { t = quand; await s.relireDistantes(); return s.relire(); } };
}

describe('L1126/t4 majeur 1 : un nom ne se rattache qu’à un projet exact ou au dépôt principal d’un worktree, jamais par préfixe', () => {
  it('« atlas-web-admin » reste atlas-web-admin, « status-page » reste status-page ; un worktree connu mène à son projet', () => {
    const connus = ['atlas-web', 'status', 'cadence'], wt = new Map([['cadence-L1126_t1', 'cadence']]);
    expect(projetConnu('atlas-web-admin', connus, wt)).toBe('atlas-web-admin');
    expect(lotConnu('status-page:L3', connus, wt)).toBe('status-page:L3');
    expect(lotConnu('cadence-L1126_t1:L1126/t2', connus, wt)).toBe('cadence:L1126/t2');
    // L1126/t5 (revue de t4, majeur 2) : « cadence-L1126_t2 » n'est plus un worktree, mais son nom est cadence suivi du lot : un worktree retiré
    // de cadence. Ni worktree ni nom suivi du lot : tel quel.
    expect(lotConnu('cadence-L1126_t2:L1126/t2', connus, wt)).toBe('cadence:L1126/t2');
    expect(lotConnu('cadence-L1126_t2:L1127', connus, wt)).toBe('cadence-L1126_t2:L1127');
    expect(projetConnu('status', connus, wt)).toBe('status');
  });

  it('les runs d’une machine distante gardent leur projet : un atlas-web-admin:L1 plus récent ne cache pas le bloqué atlas-web:L1', async () => {
    const bloque = run({ id: 'b', projet: 'atlas-web', statut: 'bloque', raison: 'porte rouge', debut: a('08:00').toISOString(), dernier: a('08:30').toISOString() });
    const autre = run({ id: 'n', projet: 'atlas-web-admin', debut: a('08:50').toISOString(), dernier: a('08:59').toISOString() });
    const s = salleDistante((t) => ({ lu: t.toISOString(), runs: [bloque, autre], evenements: [ligne('08:55', 'revue', '', 'status-page:L3')] }),
      ['/x/atlas-web', '/x/status']);
    const v = await s.a(a('09:00'));
    expect(machine(v, 'tour').runs.map(cle)).toEqual(['atlas-web:L1', 'atlas-web-admin:L1']);
    expect(v.evenements.find((e) => e.type === 'revue')!.lot).toBe('status-page:L3');
    const tous = v.machines.flatMap((m) => m.runs);
    expect(tous.filter((r) => horsDuCiel(r, a('09:00').getTime(), tous)).map(cle)).toEqual([]);
  });

  it('un vrai worktree git (git worktree add) : son nom, avec ou sans le préfixe caché « .<machine>- », mène au dépôt ; dossier git commun = git rev-parse', () => {
    const d = tempDir(), depot = join(d, 'cadence');
    mkdirSync(depot);
    git(depot, 'init', '-q', '-b', 'main');
    git(depot, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
    git(depot, 'worktree', 'add', '-q', '--detach', join(d, '.bb-cadence-L1126_t1'));
    const wt = worktreesDesProjets([depot, join(d, 'absent')]);
    expect([...wt.entries()].sort()).toEqual([['.bb-cadence-L1126_t1', 'cadence'], ['cadence-L1126_t1', 'cadence']]);
    expect(lotConnu('cadence-L1126_t1:L1126/t2', ['cadence'], wt)).toBe('cadence:L1126/t2');
    for (const x of [depot, join(d, '.bb-cadence-L1126_t1')]) expect(dossierGitCommun(x)).toBe(resolve(x, git(x, 'rev-parse', '--git-common-dir')));
    expect(dossierGitCommun(join(d, 'absent'))).toBeNull();
  });

  it('sur la vraie salle figée : la ligne FINI « cadence-L1126_t1:L1126/t2 » est cadence:L1126/t2 parce que ce dossier est un worktree de cadence', async () => {
    const v = await vueFigee();
    expect(v.evenements.find((e) => e.type === 'fini' && e.lot.endsWith(':L1126/t2'))!.lot).toBe('cadence:L1126/t2');
  });
});

describe('L1126/t4 majeur 2 : « lancés aujourd’hui » compte chaque ligne LANCÉ', () => {
  it('cadence:L1083 lancé à 07:52 puis à 08:47 compte 2, que son run soit tiré du journal ou lu sur la machine', () => {
    const T = a('09:11'), lignes = [ligne('07:52', 'lancé', 'tour', 'cadence:L1083'), ligne('08:47', 'lancé', 'tour', 'cadence:L1083')];
    const duJournal = runsDuMoteur('tour', lignes, [], T, 20);
    expect(duJournal.map(cle)).toEqual(['cadence:L1083']);
    expect(compteursDuJour(duJournal, lignes, T).lances).toBe(2);
    const lu = run({ id: 'l', projet: 'cadence', lot: 'L1083', debut: a('08:47:40').toISOString() });
    expect(compteursDuJour([lu], lignes, T).lances).toBe(2);
    // l'autre côté : un run lu sans ligne compte ; deux runs lus pour une ligne comptent deux ; une ligne et son run, un
    expect(compteursDuJour([lu, { ...lu, id: 'm', debut: a('10:30').toISOString() }], lignes.slice(1), a('11:00')).lances).toBe(2);
    expect(compteursDuJour([lu], lignes.slice(1), T).lances).toBe(1);
    expect(compteursDuJour([lu], [], T).lances).toBe(1);
    expect(compteursDuJour([{ ...lu, debut: a('08:58').toISOString() }], lignes.slice(1), T).lances).toBe(2); // 11 min plus tard : un autre lancement
  });

  it('la vraie salle figée : 15 = les 10 lignes LANCÉ du jour (tour, ci-runner) + les 5 runs lus sur portable qu’aucune d’elles ne nomme', async () => {
    const v = await vueFigee();
    expect(v.compteurs!.lances).toBe(15);
  });
});

// L1126/t5 (revue de t4, majeur 1) : la borne d'un run du journal est MOTEUR_MUET_MIN (90 min) sans ligne de SON lot, plus celle d'un run lu
// (20 min) mesurée sur la dernière ligne de toute la source ; les deux tests ci-dessous sont mis à jour en ce sens (test/salle-t5-l1126.test.ts).
describe('L1126/t4 majeur 3 : un run tiré du journal sans FINI se fige et sort de « en vol » à sa borne', () => {
  it('muet depuis 90 min (sa dernière ligne à lui) : bloqué, « sans événement depuis N min » ; avant, en vol', () => {
    const lignes = [ligne('08:00', 'lancé', 'tour', 'p:L1')];
    const etat = (hm: string, l = lignes) => runsDuMoteur('tour', l, [], a(hm), 20).map((r) => [r.statut, r.raison, r.etapes[1]!.etat]);
    expect(etat('09:29')).toEqual([['vol', '', 'actif']]);
    expect(etat('09:30')).toEqual([['bloque', 'sans événement depuis 90 min', 'rouge']]);
    expect(etat('23:59')).toEqual([['bloque', 'sans événement depuis 959 min', 'rouge']]);
    // une ligne d'une autre machine ou d'un autre lot ne le fait pas vivre (t4 : si) ; une ligne de son lot, si
    const autreLot = [...lignes, ligne('09:15', 'a_revoir', 'ci-runner', 'p:L2')], sienne = [...lignes, ligne('09:15', 'revue', '', 'p:L1')];
    expect(etat('09:30', autreLot)[0]![0]).toBe('bloque');
    expect(etat('10:44', sienne)[0]![0]).toBe('vol');
    expect(etat('10:45', sienne)[0]![0]).toBe('bloque');
  });

  it('la vraie salle figée : à 09:20 les 3 runs du journal volent ; à 10:20 (plus de 90 min après chaque LANCÉ) ils sont bloqués, figés, hors de « en vol »', async () => {
    const duJournal = (v: VueSalle) => v.machines.flatMap((m) => m.runs).filter((r) => r.moteur);
    const tot = await vueFigee(a('09:20')), tard = await vueFigee(a('10:20'));
    expect(duJournal(tot).map((r) => r.statut)).toEqual(['vol', 'vol', 'vol']);
    expect(duJournal(tard).map((r) => [cle(r), r.statut])).toEqual(duJournal(tot).map((r) => [cle(r), 'bloque']));
    // les machines non lues seules (portable, lue, a ses propres runs) : 3 en vol à 09:20, aucun à 10:20
    const nonLues = (v: VueSalle) => ({ ...v, machines: v.machines.filter((m) => m.erreur) });
    expect([etatsDeLaVue(nonLues(tot), a('09:20').getTime()).enVol, etatsDeLaVue(nonLues(tard), a('10:20').getTime()).enVol]).toEqual([3, 0]);
    // figé : l'avion reste où sa dernière ligne l'a laissé
    for (const r of duJournal(tard)) expect(glisse(r, a('10:20').getTime())).toBe(glisse(r, a('15:40').getTime()));
    const x = (v: VueSalle, t: Date) => disposerCarte(v.machines, 1440, (s: string) => s.length * 8, t.getTime(), undefined, { revue: true, prod: true })
      .appareils.filter((p: { run: RunSalle }) => p.run.moteur).map((p: { x: number }) => Math.round(p.x));
    expect(x(tard, a('10:20'))).toEqual(x(tard, a('11:40')));
    // replié 24 h après son dernier signe de vie (ses LANCÉ de 08:33, 08:47, 08:49), comme un run lu
    expect(duJournal(tard).map((r) => abandonne(r, a('08:50', 12).getTime()))).toEqual([true, true, true]);
    expect(duJournal(tard).map((r) => abandonne(r, a('08:32', 12).getTime()))).toEqual([false, false, false]);
  });
});

describe('L1126/t4 majeur 4 : docs/salle.md dit ce que fait le code', () => {
  const doc = readFileSync(join(racine, 'docs', 'salle.md'), 'utf8');
  it('repli à 24 h : bloqué ou attente de quota, jamais une question ; « machine » d’une source ; borne du run du journal ; lancés ; projet par git', () => {
    const ligneEtat = doc.split('\n').find((l) => /more than 24 h/.test(l) && l.startsWith('|'))!;
    expect(ligneEtat).toMatch(/blocked or waiting for quota/);
    expect(ligneEtat).toMatch(/a question never folds/);
    expect(doc).not.toMatch(/\| no sign of life for more than 24 h \|/);
    expect(doc).toMatch(/`sources\[\]\.machine` \(optional\) only names the\s+machine of the source's own failure line/);
    // L1126/t5 : la borne du run du journal est 90 min sans ligne à lui (revue de t4, majeur 1)
    expect(doc).toMatch(/only after 90 min without a line of its own/);
    expect(doc).toMatch(/counts every `LANCÉ` line of the day/);
    expect(doc).toMatch(/never a project whose name it merely starts with/);
  });
});

describe('L1126/t4 mineurs', () => {
  const T = a('12:00').getTime();
  const vue = (runs: RunSalle[]): VueSalle => ({ maintenant: new Date(T).toISOString(), bloqueApresMin: 20, projets: [], evenements: [],
    machines: [{ nom: 'tour', libelle: '', lire: 'local', runs } as MachineSalle] });
  const question = (h: number) => run({ statut: 'attend', raison: 'question posée', dernier: new Date(T - h * 3600_000).toISOString() });
  const quota = (h: number) => run({ statut: 'attend', raison: 'quota hebdo', dernier: new Date(T - h * 3600_000).toISOString() });

  it('5. une question de plus de 2 h, seule : le ciel est vide (« Aucun run en vol »), la question reste au bandeau ; récente : le ciel ne l’est pas', () => {
    expect(etatsDeLaVue(vue([question(3)]), T)).toMatchObject({ aucun: true, enVol: 0 });
    expect(etatsDeLaVue(vue([question(3)]), T).question).toHaveLength(1);
    expect(etatsDeLaVue(vue([question(1)]), T).aucun).toBe(false);
    expect(etatsDeLaVue(vue([quota(3)]), T).aucun).toBe(false); // une attente de quota reste dans le ciel
    expect(etatsDeLaVue(vue([]), T).aucun).toBe(true);
  });

  it('6. une attente de quota muette depuis plus de 24 h est repliée comme un bloqué ; une question jamais', () => {
    expect([abandonne(quota(25), T), abandonne(quota(23), T)]).toEqual([true, false]);
    expect(abandonne(question(48), T)).toBe(false);
    expect(etatsDeLaVue(vue([quota(25)]), T).abandonnes).toHaveLength(1);
  });

  it('7. « En prod » d’un projet dont .git est un fichier (worktree) : le journal de cadence deliver est dans son dossier git commun', () => {
    const d = tempDir(), depot = join(d, 'principal'), projet = join(d, 'projet');
    mkdirSync(depot);
    git(depot, 'init', '-q', '-b', 'main');
    git(depot, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
    git(depot, 'worktree', 'add', '-q', '--detach', projet);
    expect(journalDeLivraisons([projet])).toBe(false);
    mkdirSync(join(depot, '.git', 'cadence'), { recursive: true });
    writeFileSync(join(depot, '.git', 'cadence', 'deliveries.log'), '2026-12-10 1a2b3c4d\n');
    expect(journalDeLivraisons([projet])).toBe(true);
    expect(journalDeLivraisons([join(d, 'rien')])).toBe(false);
  });

  it('8. « non lue depuis » : le premier échec de la suite en cours — une lecture réussie entre deux échecs la remet à zéro', async () => {
    const reussies = new Set([a('09:05').getTime()]);
    const s = salleDistante((t) => { if (reussies.has(t.getTime())) return { lu: t.toISOString(), runs: [] }; throw new Error('ssh: connect refused'); });
    expect(machine(await s.a(a('09:00')), 'tour').erreurDepuis).toBe(a('09:00').toISOString());
    expect(machine(await s.a(a('09:02')), 'tour').erreurDepuis).toBe(a('09:00').toISOString()); // toujours la même suite
    expect(machine(await s.a(a('09:05')), 'tour').erreur).toBeUndefined();
    expect(machine(await s.a(a('09:10')), 'tour').erreurDepuis).toBe(a('09:10').toISOString());
  });
});

it('la vraie salle figée à 09:11:30 reste celle de la maquette v3 : 5 runs en vol', async () => {
  expect(etatsDeLaVue(await vueFigee(), MAINTENANT.getTime()).enVol).toBe(5);
});
