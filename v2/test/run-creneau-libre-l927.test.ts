import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { CADENCE, ligneCreneau, type Suivant } from '../src/run/creneau.js';
import { commite, depot, fauxClaude } from './run-outils.js';

// L927 : un run intégré libère son créneau ; avec lead.chain: on (cadence.yaml du dossier parent), sa sortie (le journal d'un --fond) dit le prochain lot à
// y lancer, tel que `cadence suivant <parent> --json` le rend. Rien n'est lancé par le run.
const reponse = (next: object | null, reason?: string): Suivant => () => ({ code: next ? 0 : 1, sortie: JSON.stringify({ next, reason, slots: { free: 1, cap: 3 } }) });
const lancer = async (repo: string, suivant: Suivant, exec = fauxClaude([commite('fait.txt')])) => {
  const l: string[] = [];
  const code = await cmdRun(['Crée fait.txt', '--lot', 'L1'], { cwd: repo, env: {}, out: (x) => l.push(x), err: (x) => l.push(x), now: () => new Date() }, exec, suivant);
  return { code, l, creneau: l.filter((x) => x.startsWith('créneau libre')) };
};

describe('créneau libre à la fin d\'un run intégré (L927)', () => {
  it('lead.chain absent (on par défaut) : la dernière ligne nomme le prochain tirable du même dépôt, cherché dans le dossier parent', async () => {
    const repo = depot(), parent = dirname(repo);
    writeFileSync(join(parent, 'cadence.yaml'), 'priority:\n  - projet\n');
    const vus: string[] = [];
    const { code, l, creneau } = await lancer(repo, (p) => { vus.push(p); return reponse({ project: 'projet', lot: 'L2', title: 'Suite', kind: 'neuf', dir: repo })(p); });
    expect(code).toBe(0);
    expect(vus).toEqual([parent, parent]); // L930 : la garde d'ordre le lit au lancement (priority: déclarée), la ligne de fin à l'intégration
    expect(creneau).toHaveLength(1);
    expect(creneau[0]).toMatch(/^créneau libre à \d\d:\d\d \(lead\.chain: on, L927\) : prochain tirable projet:L2 « Suite » — à lancer par le lead : cadence run --fond --lot L2 "<brief>"$/);
    expect(l.at(-1)).toBe(creneau[0]);
  });

  it('un lot d\'un autre dépôt (ordre priority:) nomme son dépôt ; un lot en cours dit qu\'il est à reprendre', async () => {
    const repo = depot();
    writeFileSync(join(dirname(repo), 'cadence.yaml'), 'lead:\n  chain: on\n');
    const { creneau } = await lancer(repo, reponse({ project: 'autre', lot: 'L9', title: 'Ailleurs', kind: 'en cours', dir: '/x/autre' }));
    expect(creneau[0]).toContain('prochain tirable autre:L9 « Ailleurs » (dépôt /x/autre), en cours sans run ni commit : à reprendre');
  });

  it('rien à tirer : la raison de cadence suivant', async () => {
    const repo = depot();
    writeFileSync(join(dirname(repo), 'cadence.yaml'), 'lead:\n  chain: true\n');
    const { code, creneau } = await lancer(repo, reponse(null, 'créneaux pleins, 0 libre sur 3'));
    expect(code).toBe(0);
    expect(creneau[0]).toMatch(/: rien à tirer \(créneaux pleins, 0 libre sur 3\)$/);
  });

  it('cadence suivant en erreur : la ligne le dit, le run reste intégré (code 0)', async () => {
    const repo = depot();
    writeFileSync(join(dirname(repo), 'cadence.yaml'), 'priority: [projet]\n');
    const { code, creneau } = await lancer(repo, () => ({ code: 2, sortie: 'suivant : dossier introuvable' }));
    expect(code).toBe(0);
    expect(creneau[0]).toMatch(/: prochain tirable illisible \(suivant : dossier introuvable\) — à lire : cadence suivant /);
  });

  it('lead.chain: off, ou dossier parent sans cadence.yaml : aucune ligne, cadence suivant n\'est pas appelé', async () => {
    const appel: Suivant = () => { throw new Error('ne doit pas être appelé'); };
    const sans = depot();
    expect((await lancer(sans, appel)).creneau).toEqual([]);
    const off = depot();
    writeFileSync(join(dirname(off), 'cadence.yaml'), 'lead:\n  chain: off\n');
    const r = await lancer(off, appel);
    expect(r.code).toBe(0);
    expect(r.creneau).toEqual([]);
  });

  it('un run non intégré (sans commit) ne dit pas de créneau libre', async () => {
    const repo = depot();
    writeFileSync(join(dirname(repo), 'cadence.yaml'), 'priority: [projet]\n');
    const { code, creneau } = await lancer(repo, () => { throw new Error('ne doit pas être appelé'); }, fauxClaude([() => {}]));
    expect(code).toBe(1);
    expect(creneau).toEqual([]);
  });

  it('le vrai cadence suivant est lancé par le binaire du paquet, qui aiguille « suivant » vers src', () => {
    expect(existsSync(CADENCE)).toBe(true);
    expect(readFileSync(CADENCE, 'utf8')).toMatch(/'suivant'/);
  });

  it('ligneCreneau : heure donnée', () => {
    const repo = depot();
    writeFileSync(join(dirname(repo), 'cadence.yaml'), 'priority: [projet]\n');
    expect(ligneCreneau(repo, { suivant: reponse(null, 'x'), maintenant: new Date(2026, 10, 29, 15, 52) })).toBe('créneau libre à 15:52 (lead.chain: on, L927) : rien à tirer (x)');
  });

  it('L1121 : un lot réservé à une autre machine (next.reserve) n\'est pas conseillé ici', () => {
    const repo = depot();
    writeFileSync(join(dirname(repo), 'cadence.yaml'), 'priority: [projet]\n');
    const l = ligneCreneau(repo, { suivant: reponse({ project: 'projet', lot: 'L2', title: 'Suite', kind: 'neuf', dir: repo, machine: 'big', reserve: ['dark', 'mini'] }) });
    expect(l).toMatch(/: prochain tirable projet:L2 « Suite » — à lancer sur dark ou mini seulement \(moteur\.affinite\)$/);
  });

  it('L1022 : la machine retenue par cadence suivant (next.machine) est nommée ; sans elle, la ligne d\'avant', () => {
    const repo = depot();
    writeFileSync(join(dirname(repo), 'cadence.yaml'), 'priority: [projet]\n');
    const avec = ligneCreneau(repo, { suivant: reponse({ project: 'projet', lot: 'L2', title: 'Suite', kind: 'neuf', dir: repo, machine: 'petite' }) });
    expect(avec).toMatch(/: prochain tirable projet:L2 « Suite » · sur petite — à lancer par le lead : cadence run --fond --lot L2 "<brief>"$/);
    const sans = ligneCreneau(repo, { suivant: reponse({ project: 'projet', lot: 'L2', title: 'Suite', kind: 'neuf', dir: repo }) });
    expect(sans).toMatch(/: prochain tirable projet:L2 « Suite » — à lancer/);
    expect(sans).not.toContain(' sur ');
  });
});
