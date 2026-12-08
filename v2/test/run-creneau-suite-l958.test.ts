// L958 (suite de la revue de L927) : la reprise --reponse qui intègre écrit la ligne « créneau libre » ; le vrai appel de `cadence suivant` (suivantCadence) ;
// un lead.chain que le tour refuse n'est plus lu comme « on » ; le titre du prochain lot est coupé.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { ligneCreneau, suivantCadence, type Suivant } from '../src/run/creneau.js';
import { enchainement, TITRE_MAX } from '../../scripts/creneau-run.mjs';
import { commite, depot, etats, fauxClaude } from './run-outils.js';
import { dossierTemp } from './temp.js';

const reponse = (next: object | null, reason?: string): Suivant => () => ({ code: next ? 0 : 1, sortie: JSON.stringify({ next, reason, slots: { free: 1, cap: 3 } }) });
const ioTest = (cwd: string) => { const l: string[] = []; return { l, io: { cwd, env: {}, out: (x: string) => l.push(x), err: (x: string) => l.push(x), now: () => new Date() } }; };
const creneau = (l: string[]) => l.filter((x) => x.startsWith('créneau libre'));
/** Un parent de lead avec ce cadence.yaml, et le chemin (non créé) de son dépôt `projet`. */
const parentAvec = (yaml: string) => { const parent = dossierTemp('lead-'); writeFileSync(join(parent, 'cadence.yaml'), yaml); return join(parent, 'projet'); };
/** Un faux binaire cadence : un script node lancé à la place de bin/cadence.js. */
const binaire = (code: string) => { const f = join(dossierTemp('bin-'), 'cadence.mjs'); writeFileSync(f, code); return f; };

describe('créneau libre, suite de L927 (L958)', () => {
  it('cadence run --reponse qui intègre le run écrit la ligne « créneau libre » en dernier ; un --reponse resté en attente n\'en écrit pas', async () => {
    const repo = depot();
    writeFileSync(join(dirname(repo), 'cadence.yaml'), 'lead:\n  chain: on\n');
    const question = (cwd: string) => writeFileSync(`${cwd}.question.md`, 'Rouge ou bleu ?');
    const exec = fauxClaude([question, question, commite('fait.txt')]), vus: string[] = [];
    const suivant: Suivant = (p) => { vus.push(p); return reponse({ project: 'projet', lot: 'L2', title: 'Suite', kind: 'neuf', dir: repo })(p); };
    const a = ioTest(repo);
    expect(await cmdRun(['Crée fait.txt'], a.io, exec, suivant)).toBe(1);
    const [e] = etats(repo);
    expect(e.etat).toBe('attente');
    const b = ioTest(repo); // première réponse : la session repose une question, rien n'est intégré
    expect(await cmdRun(['--reponse', e.id, 'rouge'], b.io, exec, suivant)).toBe(1);
    expect(creneau(b.l)).toEqual([]);
    const c = ioTest(repo);
    expect(await cmdRun(['--reponse', e.id, 'bleu'], c.io, exec, suivant)).toBe(0);
    expect(etats(repo)[0].etat).toBe('integre');
    expect(vus).toEqual([dirname(repo)]); // cadence suivant n'est lu qu'à l'intégration
    expect(creneau(c.l)).toHaveLength(1);
    expect(c.l.at(-1)).toMatch(/^créneau libre à \d\d:\d\d \(lead\.chain: on, L927\) : prochain tirable projet:L2 « Suite » — à lancer par le lead : cadence run --fond --lot L2 "<brief>"$/);
  });

  it('le vrai cadence suivant (binaire du paquet construit depuis src) : un dossier de lead sans projet rend « rien à tirer » et sa raison', () => {
    const pkg = process.env.CADENCE_TEST_PACKAGE;
    expect(pkg, 'paquet jetable de test/global-setup.ts').toBeTruthy();
    const repo = parentAvec('lead:\n  chain: on\n'), parent = dirname(repo);
    const r = suivantCadence(parent, join(pkg!, 'bin', 'cadence.js'));
    expect(r.code).toBe(1);
    expect(JSON.parse(r.sortie)).toMatchObject({ next: null, reason: `aucun projet sous ${parent}` });
    expect(ligneCreneau(repo, { suivant: (p) => suivantCadence(p, join(pkg!, 'bin', 'cadence.js')), maintenant: new Date(2026, 11, 8, 9, 5) }))
      .toBe(`créneau libre à 09:05 (lead.chain: on, L927) : rien à tirer (aucun projet sous ${parent})`);
  });

  it('suivantCadence : les arguments passés, le code 2 rend stderr, un processus tué rend « code null », le délai dépassé rend l\'erreur du spawn', () => {
    const repo = parentAvec('lead:\n  chain: on\n'), parent = dirname(repo);
    const echo = binaire('console.log(JSON.stringify({ next: null, reason: process.argv.slice(2).join(" ") + " depuis " + process.cwd() })); process.exit(1);');
    expect(JSON.parse(suivantCadence(parent, echo).sortie)).toEqual({ next: null, reason: `suivant ${parent} --json depuis ${parent}` });
    const erreur = binaire('console.log("ignoré"); console.error("suivant : plan illisible\\ndétail"); process.exit(2);');
    expect(suivantCadence(parent, erreur)).toEqual({ code: 2, sortie: 'suivant : plan illisible\ndétail' });
    expect(ligneCreneau(repo, { suivant: (p) => suivantCadence(p, erreur) })).toMatch(/: prochain tirable illisible \(suivant : plan illisible\) — à lire : cadence suivant /);
    const tue = binaire('process.kill(process.pid, "SIGKILL");');
    expect(suivantCadence(parent, tue)).toEqual({ code: null, sortie: '' });
    expect(ligneCreneau(repo, { suivant: (p) => suivantCadence(p, tue) })).toMatch(/: prochain tirable illisible \(code null\)/);
    const lent = binaire('setTimeout(() => {}, 10_000);');
    const r = suivantCadence(parent, lent, 200);
    expect(r.code).toBeNull();
    expect(r.sortie).toMatch(/ETIMEDOUT/);
  });

  it('lead.chain que le tour refuse : ni « on » supposé ni silence — la ligne dit le refus, cadence suivant n\'est pas appelé, le run reste intégré', async () => {
    const jamais: Suivant = () => { throw new Error('ne doit pas être appelé'); };
    for (const [yaml, attendu] of [
      ['lead:\n  chain: peut-être\n', 'lead.chain doit être « on » ou « off », pas "peut-être"'],
      ['lead:\n  chain: 1\n', 'lead.chain doit être « on » ou « off », pas 1'],
      ['lead: on\n', 'lead doit être une table, pas "on"'],
      ['lead: [\n', 'illisible'],
    ] as const) {
      const repo = parentAvec(yaml);
      const chain = enchainement(dirname(repo));
      expect(chain).toEqual({ refus: expect.stringContaining(attendu) });
      expect(ligneCreneau(repo, { suivant: jamais, maintenant: new Date(2026, 11, 8, 18, 30) }))
        .toBe(`créneau libre à 18:30 : lead.chain refusé (${(chain as { refus: string }).refus}) — le tour du lead le refuse aussi ; à corriger, puis : cadence suivant ${dirname(repo)}`);
    }
    for (const [yaml, attendu] of [['lead:\n  chain: off\n', 'off'], ['lead:\n  chain: false\n', 'off'], ['lead:\n  chain: true\n', 'on'], ['lead:\n  ux: lead\n', 'on'], ['lead:\n', 'on'], ['priority: [projet]\n', 'on'], ['', 'on']] as const) {
      expect(enchainement(dirname(parentAvec(yaml))), yaml).toBe(attendu);
    }
    const repo = depot();
    writeFileSync(join(dirname(repo), 'cadence.yaml'), 'lead:\n  chain: oui\n');
    const a = ioTest(repo);
    expect(await cmdRun(['Crée fait.txt'], a.io, fauxClaude([commite('fait.txt')]), jamais)).toBe(0);
    expect(a.l.at(-1)).toMatch(/^créneau libre à \d\d:\d\d : lead\.chain refusé \(.*lead\.chain doit être « on » ou « off », pas "oui"\)/);
  });

  it('le titre du prochain lot est coupé à TITRE_MAX caractères au plus (« … »), première ligne seule ; un titre court reste entier', () => {
    const repo = parentAvec('lead:\n  chain: on\n');
    const long = `Suite L927 : ${'test de la reprise et du vrai appel '.repeat(10)}fin`;
    const ligne = ligneCreneau(repo, { suivant: reponse({ project: 'p', lot: 'L9', title: long, kind: 'neuf', dir: repo }) })!;
    const titre = /« (.*) »/.exec(ligne)![1];
    expect([...titre].length).toBeLessThanOrEqual(TITRE_MAX); // l'espace avant la coupe est retiré
    expect([...titre].length).toBeGreaterThan(TITRE_MAX - 3);
    expect(titre).toMatch(/\S…$/);
    expect(long.startsWith(titre.slice(0, -1))).toBe(true);
    expect(ligne).toMatch(/» — à lancer par le lead : cadence run --fond --lot L9 "<brief>"$/);
    const pile = 'é'.repeat(TITRE_MAX); // juste à la borne : entier
    expect(ligneCreneau(repo, { suivant: reponse({ project: 'p', lot: 'L9', title: pile, kind: 'neuf', dir: repo }) })).toContain(`« ${pile} »`);
    expect(ligneCreneau(repo, { suivant: reponse({ project: 'p', lot: 'L9', title: 'Titre\nnote', kind: 'neuf', dir: repo }) })).toContain('« Titre »');
  });
});
