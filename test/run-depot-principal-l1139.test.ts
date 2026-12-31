// L1139 : un run lancé dans un worktree se rattache à son dépôt principal (git-common-dir) : la salle, cadence suivant et toute revue le nomment par
// son dépôt, jamais par le dossier. Vécu le 11-12 : deux REVUE-ÉCHEC du moteur (L1126/t2, N0) sur des runs du lead lancés dans `.bb-…-t1` et `.bb-…-lead`.
// Données : les deux états de ce jour-là, tels que la salle les a lus (test/fixtures/salle-11-12/etats.json, tirée de nos machines le 11-12, anonymisée).
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { consigneCompactage } from '../src/gardes/compactage.js';
import { tourGardesLines } from '../src/gardes/tour-gardes.js';
import { etatMachine, vuSur } from '../src/lead/moteur-machines.js';
import { fichierRevue } from '../src/lead/moteur-revues.js';
import { questionsEnAttente } from '../src/lead/salon.js';
import { tourQuotaRunLines } from '../src/lead/quota-tour.js';
import { repoHold } from '../src/lead/suivant-runs.js';
import { tourTenueLines } from '../src/lead/tenue-tour.js';
import { readRunStates } from '../src/perf/perf-runs.js';
import { startedElsewhere } from '../src/plan/started-elsewhere.js';
import { processStart } from '../src/proc.js';
import { slotsLine } from '../src/registre/status.js';
import { noterPublication } from '../src/repo/tenue.js';
import { relire } from '../src/review/second-reviewer.js';
import { runDeEtat, type EtatBrut } from '../src/salle/salle-etapes.js';
import { runsLocaux } from '../src/salle/salle-local.js';
import { cleLot } from '../scripts/causes-v1.mjs';
import { lireRuns } from '../scripts/livraisons-sans-retouche.mjs';
import { mesurer } from '../scripts/passes-porte-rouge.mjs';
import { etatsDesDepots, noterDossierRuns, runsDuDepot } from '../scripts/runs-du-lot.mjs';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

const NOW = new Date('2026-12-11T08:11:30.000Z');
const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'salle-11-12', 'etats.json'), 'utf8')) as { etats: { fichier: string; etat: EtatBrut }[] };
/** L'état réel du 11-12 dont le fichier commence par `debut`. */
const reel = (debut: string): EtatBrut => FIXTURE.etats.find((e) => e.fichier.startsWith(debut))!.etat;
const L1126 = reel('.po-cadence-L1126_t1-20261211064642');
const N0 = reel('.po-atlas-web-N0_taf-echelle-lead-20261211080601');

const hooks = (nom: string) => import(new URL(`../plugins/cadence-hud/hooks/${nom}.ts`, import.meta.url).href);
const { COLLECTOR, parseCollected } = (await hooks('collect')) as { COLLECTOR: string; parseCollected: (s: string) => { runs: { repo: string }[]; shown?: { repo: string }[] } };
const { RUN_STATES, parseRunStates } = (await hooks('cadence')) as { RUN_STATES: string; parseRunStates: (s: string) => { runs: { repo: string }[] } };

let parent: string, home: string, depot: string, worktree: string;
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Un dépôt `nom` sous `parent`, avec un commit et un fichier. */
function projet(nom: string): string {
  const d = join(parent, nom), modele = gitRepo();
  execFileSync('cp', ['-a', modele, d]);
  writeFileSync(join(d, 'cadence.yaml'), 'docs: {}\n');
  git(d, 'add', '-A');
  commit(d, 'base');
  return d;
}

beforeEach(() => {
  parent = realpathSync(tempDir());
  home = join(parent, 'home');
  process.env.CADENCE_HOME = home;
  depot = projet('cadence');
  worktree = join(parent, basename(L1126.repo));
  git(depot, 'worktree', 'add', '-q', '--detach', worktree);
});
afterEach(() => { delete process.env.CADENCE_HOME; cleanupTempDirs(); });

/** Le fichier d'état comme v2/src/run/run.ts l'écrit : dans le `.cadence-run` voisin du dossier de lancement, nommé par ce dossier. */
function ecrire(repo: string, e: Partial<EtatBrut> & Record<string, unknown>, vivant = false): string {
  const etat = { ...L1126, ...e, repo }, d = join(dirname(repo), '.cadence-run'), f = join(d, `${basename(repo)}-${etat.id}.json`);
  mkdirSync(d, { recursive: true });
  writeFileSync(f, JSON.stringify(etat));
  if (vivant) {
    writeFileSync(f.replace(/\.json$/, '.verrou'), JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? undefined, role: 'session', depuis: L1126.debut }));
    mkdirSync(join(home, 'runs'), { recursive: true });
    writeFileSync(join(home, 'runs', `${etat.id}.json`), JSON.stringify({ id: etat.id, repo, fichier: f }));
  }
  return f;
}

// Un état d'avant L1140 n'a pas de champ `depot` : git dit le dépôt tant que le worktree existe. Depuis, `depot` le dit, worktree retiré compris.
const FORMES: [string, () => { depot?: string }][] = [['état sans depot, worktree présent', () => ({})], ['état avec depot, worktree retiré', () => {
  git(depot, 'worktree', 'remove', '--force', worktree);
  return { depot };
}]];

describe.each(FORMES)('L1139 — un run lancé dans un worktree est un run de son dépôt (%s)', (_nom, champs) => {
  it('cadence suivant : le run vivant compte au dépôt', () => {
    ecrire(worktree, { etat: 'en-cours', ...champs() }, true);
    const r = repoHold(depot, {}, NOW, home);
    expect('runs' in r && r.runs.map((x) => [x.id, x.lot])).toEqual([[L1126.id, 'L1126/t2']]);
  });

  it('raf next et le tour : le lot du run vivant est déjà démarré', () => {
    ecrire(worktree, { etat: 'en-cours', ...champs() }, true);
    expect([...startedElsewhere(depot, home)]).toEqual([['L1126/t2', `cadence run ${L1126.id}`]]);
  });

  it('le dépôt tenu : le tour nomme le run parmi ce qui y tourne', () => {
    ecrire(worktree, { etat: 'en-cours', ...champs() }, true);
    noterPublication(home, depot, '3.4.0', 'cadence release', NOW);
    const [l] = tourTenueLines([{ dir: depot, row: { project: 'cadence' } }] as never, {}, NOW, home);
    expect(l).toContain(`en cours : run ${L1126.id} (L1126/t2)`);
  });

  it('les créneaux : « cadence », pas le dossier', () => {
    ecrire(worktree, { etat: 'en-cours', ...champs() }, true);
    expect(slotsLine(3, NOW).line).toContain(`runs cadence run : 1 (cadence ${L1126.id})`);
  });

  it('le moteur : le lot lancé est vu en cours sur sa machine — pas de revue lancée trop tôt (les deux REVUE-ÉCHEC du 11-12)', () => {
    ecrire(worktree, { etat: 'en-cours', ...champs() }, true);
    const m = etatMachine({ id: 'portable', etat: 'registre' } as never, { cwd: parent, env: {}, home, projets: new Map([[depot, 'cadence']]) });
    if ('erreur' in m) throw new Error(m.erreur);
    expect(m.runs).toEqual([{ id: L1126.id, projet: 'cadence', depot, lot: 'L1126/t2' }]);
    expect(vuSur({ projet: 'cadence', lot: 'L1126/t2' }, m.runs)).toBe(true);
    expect(vuSur({ projet: 'atlas-web', lot: 'L1126/t2' }, m.runs)).toBe(false);
  });

  it('le compactage : « run cadence … »', () => {
    writeFileSync(join(parent, 'cadence.yaml'), 'lead: {}\n');
    ecrire(worktree, { etat: 'porte-rouge', ...champs() });
    mkdirSync(join(depot, '.cadence'), { recursive: true });
    writeFileSync(join(depot, '.cadence', 'raf.yaml'), 'version: 1\nproject: cadence\nprefix: L\nlots: []\n');
    expect(consigneCompactage(depot, NOW)).toContain(`- run cadence ${L1126.id} (L1126/t2) : porte-rouge — Lot L1126/t2`);
  });

  it('cadence perf, corrections, inspect : le run est lu, au projet du dépôt', () => {
    ecrire(worktree, champs());
    expect(readRunStates(parent, ['cadence', 'atlas-web']).map((r) => [r.id, r.project])).toEqual([[L1126.id, 'cadence']]);
    expect(readRunStates(parent, ['atlas-web'])).toEqual([]);
  });

  it('livraisons sans retouche : le run compte au dépôt', () => {
    ecrire(worktree, champs());
    expect(lireRuns(join(parent, '.cadence-run'), depot).map((r) => r.lot)).toEqual(['L1126/t2']);
    expect(lireRuns(join(parent, '.cadence-run'), projet('atlas-web'))).toEqual([]);
  });

  it('la bande cadence-hud : ses deux collecteurs rendent le dépôt', () => {
    const c = champs();
    ecrire(worktree, { etat: 'en-cours', ...c }, true);
    const joue = (code: string, ...a: string[]) => {
      const r = spawnSync('python3', ['-I', '-c', code, ...a], { cwd: depot, encoding: 'utf8', env: { ...process.env, CADENCE_HOME: home } });
      expect(r.stderr).toBe('');
      return r.stdout;
    };
    // sans depot, la bande n'interroge pas git : elle garde le dossier (son nom se lit au lot)
    const attendu = c.depot ?? worktree;
    expect(parseCollected(joue(COLLECTOR)).runs.map((r) => r.repo)).toEqual([attendu]);
    expect(parseRunStates(joue(RUN_STATES, parent)).runs.map((r) => r.repo)).toEqual([attendu]);
  });
});

describe('L1139 — les commandes conseillées partent du dossier où cadence run trouve l\'état du run', () => {
  const quota: Record<string, unknown> = { etat: 'quota', quota: { limite: 'session', raison: 'heure illisible' } };

  it('quota et connexion : `cd` vers le worktree quand il existe', () => {
    ecrire(worktree, { ...quota, id: 'q1' });
    ecrire(worktree, { etat: 'connexion', id: 'c1' });
    expect(tourQuotaRunLines([depot])).toEqual([expect.stringMatching(new RegExp(`^run en quota : cadence q1 .* reprendre : cd ${worktree} && cadence run --reponse q1 "reprends"$`))]);
    const [l] = tourGardesLines(parent, {}, [depot], NOW).filter((x) => x.includes('connexion :'));
    expect(l).toContain('run cadence c1 ');
    expect(l).toMatch(new RegExp(`cd ${worktree} && cadence run --clore c1$`));
  });

  it('worktree retiré : la commande le recrée d\'abord ; jouée telle quelle, elle mène au dossier du run', () => {
    git(depot, 'worktree', 'remove', '--force', worktree);
    ecrire(worktree, { ...quota, id: 'q1', depot });
    const [l] = tourQuotaRunLines([depot]);
    const avant = /reprendre : (.*) && cadence run --reponse q1 "reprends"$/.exec(l!)![1]!;
    expect(execFileSync('sh', ['-c', `${avant} && git rev-parse --show-toplevel`], { cwd: parent, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').at(-1)).toBe(worktree);
  });

  // Trouvé par la relecture : la question du tour court disait `cd <worktree>` vers un dossier retiré.
  it.each([['présent', false], ['retiré', true]])('la question d\'un run, worktree %s : la commande jouée telle quelle mène au dossier du run', (_, retire) => {
    if (retire) git(depot, 'worktree', 'remove', '--force', worktree);
    const run = runDeEtat({ ...L1126, repo: worktree, depot, etat: 'attente', detail: 'Quelle couleur ?' }, { vivant: true, processus: true, dernier: L1126.debut, maintenant: NOW, bloqueApresMin: 1e9, machine: 'portable' });
    const [l] = questionsEnAttente([run!], null, parent, [depot]).ouvertes;
    expect(l).toMatch(/^question cadence:L1126\/t2 /);
    const avant = / — (.*) && cadence run --reponse \S+ "…"$/.exec(l!)![1]!;
    expect(execFileSync('sh', ['-c', `${avant} && git rev-parse --show-toplevel`], { cwd: parent, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').at(-1)).toBe(worktree);
  });

  it('run lancé du dépôt : la commande reste nue', () => {
    ecrire(depot, { ...quota, id: 'q2' });
    ecrire(depot, { etat: 'connexion', id: 'c2' });
    expect(tourQuotaRunLines([depot])[0]).toMatch(/reprendre : cadence run --reponse q2 "reprends"$/);
    expect(tourGardesLines(parent, {}, [depot], NOW).join('\n')).toMatch(/puis cadence run --clore c2$/m);
  });
});

describe('L1139 — la salle nomme le run par son dépôt', () => {
  const signaux = { vivant: true, processus: false, dernier: L1126.debut, maintenant: NOW, bloqueApresMin: 10, machine: 'portable' };

  it('le champ depot de l\'état passe avant le nom du dossier, worktree retiré et nom qui ne dit pas le projet', () => {
    expect(runDeEtat({ ...N0, repo: '/srv/projets/essai-du-lead', depot: '/srv/projets/atlas-web' } as EtatBrut, signaux)!.projet).toBe('atlas-web');
    expect(runDeEtat({ ...N0, repo: '/srv/projets/essai-du-lead' }, signaux)!.projet).toBe('essai-du-lead');
  });

  it('un champ depot vide ne nomme rien : le dossier de lancement sert', () => {
    expect(runDeEtat({ ...N0, repo: '/srv/projets/atlas-web', depot: '' } as EtatBrut, signaux)!.projet).toBe('atlas-web');
  });

  it('la relance d\'un lot se reconnaît d\'un dossier de travail à l\'autre du même dépôt, pas d\'un autre dépôt', () => {
    const debut = '2026-12-11T07:00:00.000Z', plus = '2026-12-11T07:30:00.000Z';
    ecrire(join(parent, 'essai-1'), { id: 'a', etat: 'porte-rouge', debut, depot });
    const f = ecrire(join(parent, 'essai-2'), { id: 'b', etat: 'integre', debut: plus, depot });
    const lire = () => runsLocaux({ dossiers: [parent], env: { CLAUDE_CONFIG_DIR: join(parent, 'claude') }, maintenant: new Date(), bloqueApresMin: 10, machine: 'portable' } as never)
      .find((r) => r.id === 'a')!.relance;
    expect(lire()).toBe(plus);
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), depot: join(parent, 'atlas-web') }));
    expect(lire()).toBeUndefined();
  });
});

describe('L1139 — les revues d\'un lot vont au dépôt, d\'où qu\'elles partent', () => {
  it('le fichier de la revue automatique est le même vu du worktree et du dépôt (celui que lit scripts/revue-auto.mjs)', () => {
    const attendu = join(parent, '.cadence', 'revues', 'cadence-L1126_t2.md');
    expect(fichierRevue(depot, 'L1126/t2')).toBe(attendu);
    expect(fichierRevue(worktree, 'L1126/t2')).toBe(attendu);
  });

  it('second relecteur : les passes se comptent au dépôt, anciennes lignes écrites au nom du worktree comprises', async () => {
    const reglage = { command: 'cat >/dev/null', statePaths: [], cap: 10, windowHours: 24, timeoutMinutes: 1 };
    const brief = join(parent, 'brief.md');
    writeFileSync(brief, 'brief\n');
    const fichier = join(home, 'relectures-secondes.jsonl');
    const joue = (root: string) => relire(reglage, { visible: false, fichiers: ['docs/a.md'] }, { root, lot: 'L1126/t2', brief, rapport: join(parent, 'r.md'), env: { CADENCE_HOME: home }, now: NOW });
    const lignes = () => readFileSync(fichier, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { repo?: string; passe?: number }).filter((l) => l.repo);
    mkdirSync(home, { recursive: true });
    writeFileSync(fichier, `${JSON.stringify({ id: 'v', date: NOW.toISOString(), repo: worktree, lot: 'L1126/t2', passe: 1, appel: false, raison: 'x' })}\n`);
    await joue(worktree);
    await joue(depot);
    await joue(projet('atlas-web'));
    expect(lignes().slice(1).map((l) => [l.repo, l.passe])).toEqual([[depot, 2], [depot, 3], [join(parent, 'atlas-web'), 1]]);
  });
});

describe('L1139 — les mesures comptent par dépôt', () => {
  it('causes et passes rouges : le nom du dépôt, le dossier seulement sans depot', () => {
    expect(cleLot({ ...L1126, depot: '/srv/projets/cadence' } as never)).toBe('cadence L1126/t2');
    expect(cleLot(L1126 as never)).toBe('.po-cadence-L1126_t1 L1126/t2');
    expect(Object.keys(mesurer([{ ...L1126, depot: '/srv/projets/cadence' }, { ...L1126, repo: '/srv/projets/cadence' }]).parProjet)).toEqual(['cadence']);
  });
});

describe('L1139 — etatsDesDepots, la lecture commune', () => {
  const ids = (...depots: string[]) => etatsDesDepots(depots).map((x) => [x.depot, (x.etat as { id?: string }).id]);

  it('un clone, un autre dépôt et un état illisible ne comptent pas', () => {
    const clone = join(parent, '.po-cadence-L1206');
    execFileSync('git', ['clone', '-q', depot, clone]);
    ecrire(clone, { id: 'clone' });
    ecrire(projet('atlas-web'), { id: 'autre' });
    ecrire(depot, { id: 'ici' });
    writeFileSync(join(parent, '.cadence-run', 'casse.json'), '{');
    expect(ids(depot)).toEqual([[depot, 'ici']]);
    expect(ids(depot, join(parent, 'atlas-web')).map((x) => x[1]).sort()).toEqual(['autre', 'ici']);
  });

  it('worktree sous un autre parent, puis retiré : l\'état se retrouve par git, puis par le registre du dépôt', () => {
    const loin = join(parent, 'ailleurs', 'wt');
    mkdirSync(dirname(loin));
    git(depot, 'worktree', 'add', '-q', '--detach', loin);
    ecrire(loin, { id: 'loin', depot });
    expect(ids(depot)).toEqual([[depot, 'loin']]);
    noterDossierRuns(loin, join(dirname(loin), '.cadence-run'));
    git(depot, 'worktree', 'remove', '--force', loin);
    git(depot, 'worktree', 'remove', '--force', worktree);
    expect(ids(depot)).toEqual([[depot, 'loin']]);
  });

  it('le dépôt demandé par un lien ou par son worktree : nommé tel que demandé, ou par le dépôt principal', () => {
    ecrire(depot, { id: 'ici' });
    const lien = join(parent, 'lien');
    symlinkSync(depot, lien);
    expect(ids(lien)).toEqual([[lien, 'ici']]);
    expect(ids(worktree)).toEqual([[depot, 'ici']]);
  });

  it('un run lu dans deux fichiers compte une fois, par le fichier écrit en dernier', () => {
    const f = ecrire(depot, { id: 'x', etat: 'integre' }), copie = join(dirname(f), 'a-copie.json');
    writeFileSync(copie, readFileSync(f, 'utf8').replace('integre', 'en-cours'));
    utimesSync(copie, NOW, NOW);
    utimesSync(f, new Date(NOW.getTime() + 1000), new Date(NOW.getTime() + 1000));
    expect(etatsDesDepots([depot]).map((x) => x.etat.etat)).toEqual(['integre']);
    utimesSync(copie, new Date(NOW.getTime() + 2000), new Date(NOW.getTime() + 2000));
    expect(etatsDesDepots([depot]).map((x) => x.etat.etat)).toEqual(['en-cours']);
    expect(runsDuDepot(join(parent, '.cadence-run'), depot).map((r) => r.id)).toEqual(['x']);
  });

  it('un dépôt supprimé, ou aucun dossier de runs : rien, sans erreur', () => {
    expect(ids(depot)).toEqual([]);
    rmSync(depot, { recursive: true });
    expect(ids(depot)).toEqual([]);
  });
});
