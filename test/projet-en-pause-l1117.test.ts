import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { isPaused, lirePauses, PAUSE_RAISON, projetEnPause, raisonPause, readPriority, readPriorityEntries } from '../src/lead/tirage.js';
import { movePriority, setPause, writeList } from '../src/lead/priority.js';
import { leadTourEntries, tourLine, tourProjects } from '../src/lead/lead.js';
import { leadPanelRows } from '../src/lead/tour-panneau.js';
import { reap } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1117 (D-59) : un projet en pause dans la liste priority: du cadence.yaml du dossier (`- projet: pause`). Vécu 09-12 : Sylvain croyait discotheque
// désactivé (seul un repli au panneau), le moteur y a lancé L8 et L11. Mesure : aucun run lancé sur un projet en pause — ni par cadence suivant,
// ni par le moteur (lot ou correction) ; le tour et le panneau le disent.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2026-12-07T10:00:00Z');
const plus = (min: number): Date => new Date(T0.getTime() + min * 60_000);

async function cad(dir: string, now: Date, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-07', HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '3' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un projet git `name` sous `parent` avec ses lots (`doing` : démarré) ; rend son dossier. */
async function project(parent: string, name: string, lots: { title: string; doing?: true }[] = [{ title: `${name} un` }]): Promise<string> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, T0, 'init', '--project', name, '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const l of lots) {
    const id = plan.add(l.title, '2026-12-07', { estimate: 1 });
    if (l.doing) plan.setStatus(id, 'doing', '2026-12-07');
  }
  plan.save();
  return dir;
}

const yamlIn = (p: string, text: string): void => writeFileSync(join(p, 'cadence.yaml'), text);
const yamlOf = (p: string): string => readFileSync(join(p, 'cadence.yaml'), 'utf8');

type S = { next: { project: string; lot: string; kind: string } | null; reason?: string; skipped: { project: string; reason: string; pause?: true }[]; order: { project: string; pause?: true }[]; pauseIllisible?: string };
const suivant = async (p: string): Promise<{ code: number; s: S }> => {
  const r = await cad(p, T0, 'suivant', '--json');
  return { code: r.code, s: JSON.parse(r.out) as S };
};

describe('L1117 — la liste priority: lue', () => {
  it('« - projet: pause » garde le nom et son rang ; readPriority rend les noms', () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha\n  - beta: pause\n  - gamma\n');
    expect(readPriority(p)).toEqual(['alpha', 'beta', 'gamma']);
    expect(readPriorityEntries(p)).toEqual([{ name: 'alpha', paused: false }, { name: 'beta', paused: true }, { name: 'gamma', paused: false }]);
  });

  it('toute autre forme refuse la liste entière (une pause mal écrite ne tire pas en silence) : Pause, pasue, true, vide, deux clés', () => {
    const p = tempDir();
    for (const bad of ['beta: Pause', 'beta: pasue', 'beta: true', 'beta:', '{ beta: pause, gamma: pause }', '[beta]']) {
      yamlIn(p, `priority:\n  - alpha\n  - ${bad}\n`);
      expect(() => readPriorityEntries(p), bad).toThrow(/priority doit être une liste de noms de projets \(« - projet », ou « - projet: pause »/);
      expect(lirePauses(p), bad).toHaveProperty('erreur');
      expect(projetEnPause('alpha', lirePauses(p)), bad).toBe(true); // illisible : tout projet est tenu pour en pause
    }
  });

  it('l\'entrée au nom du projet décide ; sans elle, un préfixe en pause le met en pause (deux écritures différentes ne se confondent pas)', () => {
    const e = (...xs: [string, boolean][]) => xs.map(([name, paused]) => ({ name, paused }));
    expect(isPaused('maritime-atlas', e(['maritime', true]))).toBe(true);
    expect(isPaused('maritime-atlas', e(['maritime-atlas', false], ['maritime', true]))).toBe(false);
    expect(isPaused('maritime-atlas', e(['maritime', true], ['maritime-atlas', false]))).toBe(false);
    expect(isPaused('shop-web', e(['shop', true], ['shop-web', false]))).toBe(false);
    expect(isPaused('shop', e(['shop', true], ['shop-web', false]))).toBe(true);
    expect(isPaused('shopping', e(['shop', true]))).toBe(false); // « shop- » seulement, pas « shop » collé
    expect(isPaused('alpha', e(['alpha', false], ['alpha', true]))).toBe(true); // deux entrées au même nom : en pause si l'une l'est
    expect(isPaused('autre', e(['alpha', true]))).toBe(false);
    expect(projetEnPause('g1/alpha', { entries: e(['alpha', true]), noms: [] })).toBe(true); // le tour nomme par chemin, la liste par dossier
  });
});

describe('L1117 — cadence suivant', () => {
  it('le premier projet de priority: en pause est sauté (raison « en pause »), le suivant est rendu ; l\'ordre le marque', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha: pause\n  - beta\n');
    await project(p, 'alpha');
    await project(p, 'beta');
    const { code, s } = await suivant(p);
    expect(code).toBe(0);
    expect(s.next).toMatchObject({ project: 'beta', lot: 'L1' });
    expect(s.skipped).toEqual([{ project: 'alpha', reason: 'en pause (priority: ou pause: du cadence.yaml du dossier)', pause: true }]);
    expect(s.order).toEqual([expect.objectContaining({ project: 'alpha', pause: true }), expect.not.objectContaining({ pause: true })]);
  });

  it('un lot en cours sans run ni commit d\'un projet en pause n\'est pas « à reprendre » ; seul projet : rien, la raison nomme la pause', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha: pause\n');
    await project(p, 'alpha', [{ title: 'commencé', doing: true }, { title: 'neuf' }]);
    const { code, s } = await suivant(p);
    expect(code).toBe(1);
    expect(s.next).toBeNull();
    expect(s.reason).toBe('aucun lot tirable aux ressources libres ; en pause : alpha');
  });

  it('liste priority: illisible : rien n\'est tiré (la pause y est peut-être), la raison le dit ; avant L1117 l\'ordre alphabétique tirait tout', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha: pasue\n');
    await project(p, 'alpha');
    const { code, s } = await suivant(p);
    expect(code).toBe(1);
    expect(s.next).toBeNull();
    expect(s.reason).toMatch(/^priority: ou pause: illisible, pauses inconnues : rien n'est lancé tant qu'elles ne se lisent pas \(/);
    expect(s.pauseIllisible).toMatch(/priority doit être une liste/);
  });

  it('donnée périmée : le tour déjà calculé (sans pause) ne fait pas tirer un projet mis en pause depuis — les pauses sont relues au tirage', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha\n');
    await project(p, 'alpha');
    const entries = leadTourEntries(p, '2026-12-07');
    expect(entries[0]!.row.paused).toBeUndefined();
    yamlIn(p, 'priority:\n  - alpha: pause\n');
    const { prochainLot } = await import('../src/lead/suivant.js');
    const s = prochainLot(p, '2026-12-07', { cap: 3, env: { CADENCE_HOME: home, HOME: home }, now: T0, entries });
    expect(s.next).toBeNull();
    expect(s.skipped.map((k) => k.reason)).toEqual(['en pause (priority: ou pause: du cadence.yaml du dossier)']);
  });
});

/**
 * Un dossier parent dont la machine m1 (2 places) est un script : son état est `etat-m1.json`, le lancement ajoute `<projet>:<lot>` à `lances.log`.
 * `apres` : une commande jouée par le lancement, après l'avoir noté (un autre geste qui écrit le cadence.yaml pendant le passage).
 */
function parentMoteur(priority: string, apres = ''): string {
  const p = tempDir();
  writeFileSync(join(p, 'etat-m1.json'), '[]');
  const lancer = `echo "{projet}:{lot}" >> ${p}/lances.log${apres ? `; ${apres}` : ''}`;
  yamlIn(p, [`priority:${priority}`, 'moteur:', '  machines:', '    - id: m1', '      places: 2', `      lancer: '${lancer}'`, "      etat: 'cat etat-m1.json'", ''].join('\n'));
  return p;
}
const lances = (p: string): string[] => (existsSync(join(p, 'lances.log')) ? readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n') : []);

describe('L1117 — moteur de lots : aucun run lancé sur un projet en pause', () => {
  it('le projet en pause n\'est pas lancé, l\'autre l\'est ; la place libre a une raison valable (la pause n\'est pas un trou)', async () => {
    const p = parentMoteur('\n  - alpha: pause\n  - beta');
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    await project(p, 'beta');
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(r.code, r.err).toBe(0);
    expect(lances(p)).toEqual(['beta:L1']);
    expect(r.out).toMatch(/libre, plan sans lot tirable \(aucun lot tirable aux ressources libres ; en pause : alpha/);
    expect(r.out).not.toContain('trou');
    const b = await cad(p, plus(1), 'moteur', 'bilan', '--json');
    expect(JSON.parse(b.out)).toMatchObject({ lances: 1, trous: 0 });
  });

  it('pause écrite pendant le passage (par le 1er lancement) : le 2e lancement du même passage ne part pas dans ce projet', async () => {
    const p = parentMoteur('\n  - alpha', `sed -i "s/^  - alpha$/  - alpha: pause/" ${'$PWD'}/../cadence.yaml`);
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(r.code, r.err).toBe(0);
    expect(yamlOf(p)).toContain('  - alpha: pause');
    expect(lances(p)).toEqual(['alpha:L1']);
    // passage suivant : toujours rien de neuf
    await cad(p, plus(1), 'moteur', 'passe');
    expect(lances(p)).toEqual(['alpha:L1']);
  });

  it('reprise : le projet est de nouveau tiré au passage suivant', async () => {
    const p = parentMoteur('\n  - alpha: pause');
    await project(p, 'alpha');
    await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual([]);
    const r = await cad(p, T0, 'lead', 'reprendre', 'alpha');
    expect(r.code, r.err).toBe(0);
    await cad(p, plus(1), 'moteur', 'passe');
    expect(lances(p)).toEqual(['alpha:L1']);
  });

  it('priority: illisible : le moteur ne lance rien, et la place libre est un trou signalé (pas une pause choisie)', async () => {
    const p = parentMoteur('\n  - alpha: off');
    await project(p, 'alpha');
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(lances(p)).toEqual([]);
    // revue L1117 : une liste illisible n'est pas une pause choisie — la place libre est un trou, signalé, avec la raison des pauses illisibles
    expect(r.out).toMatch(/2 libre, trou : priority: ou pause: illisible, pauses inconnues : rien n'est lancé tant qu'elles ne se lisent pas \(/);
    expect(r.out).not.toMatch(/en pause \(priority:/);
    const b = await cad(p, plus(1), 'moteur', 'bilan', '--json');
    expect(JSON.parse(b.out)).toMatchObject({ lances: 0, trous: 1 });
  });
});

describe('L1117 — cadence lead pause|reprendre', () => {
  it('pause puis reprise d\'un projet nommé : l\'ordre, les commentaires et le reste du fichier gardés ; une 2e fois : rien à changer', async () => {
    const p = tempDir();
    const avant = '# le lead\npriority:\n  - alpha # en tête\n  - beta\nlead:\n  chain: off\n';
    yamlIn(p, avant);
    await project(p, 'alpha');
    await project(p, 'beta');
    const r = await cad(p, T0, 'lead', 'pause', 'alpha');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/^alpha en pause dans priority: de .*cadence\.yaml \(« - alpha: pause »\) : cadence suivant et le moteur n'y lancent plus rien/);
    expect(yamlOf(p)).toBe('# le lead\npriority:\n  - alpha: pause # en tête\n  - beta\nlead:\n  chain: off\n');
    expect((await cad(p, T0, 'lead', 'pause', 'alpha')).out).toMatch(/^alpha est déjà en pause .* rien à changer$/);
    expect((await cad(p, T0, 'lead', 'reprendre', 'alpha')).code).toBe(0);
    expect(yamlOf(p)).toBe(avant);
    expect((await cad(p, T0, 'lead', 'reprendre', 'alpha')).out).toMatch(/^alpha est déjà actif .* rien à changer$/);
  });

  // revue L1117 (majeur) : la passe précédente plaçait maritime-web à la place du préfixe, donc avant maritime-atlas — l'ordre changeait ; ce test
  // fixait cet ordre faux, il fixe maintenant l'ordre d'avant le geste
  it('projet couvert par un préfixe (maritime) : une entrée à lui, juste après le préfixe ; l\'ordre ne change pas (maritime-atlas, maritime-web, alpha)', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - maritime\n  - alpha\n');
    for (const n of ['alpha', 'maritime-atlas', 'maritime-web']) await project(p, n);
    const ordre = (): [string, boolean][] => leadTourEntries(p, '2026-12-07').map((e) => [e.row.project, e.row.paused ?? false]);
    expect(ordre()).toEqual([['maritime-atlas', false], ['maritime-web', false], ['alpha', false]]);
    setPause(p, 'maritime-web', true);
    expect(readPriorityEntries(p)).toEqual([{ name: 'maritime', paused: false }, { name: 'maritime-web', paused: true }, { name: 'alpha', paused: false }]);
    expect(ordre()).toEqual([['maritime-atlas', false], ['maritime-web', true], ['alpha', false]]);
    setPause(p, 'maritime-web', false);
    expect(ordre()).toEqual([['maritime-atlas', false], ['maritime-web', false], ['alpha', false]]);
    // l'autre bout du préfixe : maritime-atlas, premier par son nom, reçoit son entrée juste avant le préfixe
    yamlIn(p, 'priority:\n  - maritime\n  - alpha\n');
    setPause(p, 'maritime-atlas', true);
    expect(readPriorityEntries(p).map((e) => e.name)).toEqual(['maritime-atlas', 'maritime', 'alpha']);
    expect(ordre()).toEqual([['maritime-atlas', true], ['maritime-web', false], ['alpha', false]]);
  });

  it('reprendre un projet mis en pause par un préfixe : une entrée active à lui ; le préfixe garde la pause des autres', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - maritime: pause\n');
    for (const n of ['maritime-atlas', 'maritime-web']) await project(p, n);
    setPause(p, 'maritime-atlas', false);
    const e = readPriorityEntries(p);
    expect(isPaused('maritime-atlas', e)).toBe(false);
    expect(isPaused('maritime-web', e)).toBe(true);
  });

  it('pause de « shop » quand « shop-web » existe sans entrée : shop-web reçoit la sienne, active (la pause ne s\'étend pas en silence)', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha\n');
    for (const n of ['alpha', 'shop', 'shop-web']) await project(p, n);
    setPause(p, 'shop', true);
    const e = readPriorityEntries(p);
    expect(e).toEqual([{ name: 'alpha', paused: false }, { name: 'shop', paused: true }, { name: 'shop-web', paused: false }]);
    expect(isPaused('shop-web', e)).toBe(false);
  });

  it('liste en ligne : reste en ligne ; cadence.yaml absent : créé ; projet inconnu et liste illisible : refus, rien écrit', async () => {
    const p = tempDir();
    yamlIn(p, 'priority: [alpha, beta]\n');
    await project(p, 'alpha');
    await project(p, 'beta');
    setPause(p, 'beta', true);
    expect(yamlOf(p)).toBe('priority: [ alpha, { beta: pause } ]\n');
    expect(readPriorityEntries(p)).toEqual([{ name: 'alpha', paused: false }, { name: 'beta', paused: true }]);
    const q = tempDir();
    await project(q, 'alpha');
    setPause(q, 'alpha', true);
    expect(yamlOf(q)).toBe('priority:\n  - alpha: pause\n');
    expect(() => setPause(q, 'zeta', true)).toThrow(/projet inconnu : zeta/);
    yamlIn(q, 'priority:\n  - alpha: pasue\n');
    expect(() => setPause(q, 'alpha', false)).toThrow(/priority doit être une liste/);
    expect(yamlOf(q)).toBe('priority:\n  - alpha: pasue\n');
  });

  it('écriture concurrente : un fichier changé depuis sa lecture n\'est pas écrasé (la pause d\'un autre geste resterait perdue)', () => {
    const p = tempDir();
    const file = join(p, 'cadence.yaml');
    yamlIn(p, 'priority:\n  - alpha\n');
    const lu = yamlOf(p);
    yamlIn(p, 'priority:\n  - alpha: pause\n'); // un autre geste écrit entre la lecture et l'écriture
    expect(() => writeList(file, lu, 'priority:\n  - beta\n  - alpha\n')).toThrow(/a changé pendant le geste .* rien n'est écrit/);
    expect(yamlOf(p)).toBe('priority:\n  - alpha: pause\n');
    writeList(file, yamlOf(p), 'priority:\n  - beta\n  - alpha: pause\n');
    expect(yamlOf(p)).toBe('priority:\n  - beta\n  - alpha: pause\n');
    expect(readdirSync(p).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });
});

describe('L1117 — cadence lead priority garde les pauses', () => {
  it('déplacer un projet en pause, ou un autre autour de lui : la pause et son commentaire restent', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha\n  - beta: pause # en vacances\n  - gamma\n');
    for (const n of ['alpha', 'beta', 'gamma']) await project(p, n);
    movePriority(p, 'beta', 'before', 'alpha');
    expect(yamlOf(p)).toBe('priority:\n  - beta: pause # en vacances\n  - alpha\n  - gamma\n');
    movePriority(p, 'gamma', 'before', 'beta');
    expect(readPriorityEntries(p)).toEqual([{ name: 'gamma', paused: false }, { name: 'beta', paused: true }, { name: 'alpha', paused: false }]);
  });

  it('un préfixe en pause rendu explicite par un déplacement : chaque projet qu\'il couvrait reste en pause, une entrée à son nom', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - maritime: pause\n  - alpha\n');
    for (const n of ['alpha', 'maritime-atlas', 'maritime-web']) await project(p, n);
    movePriority(p, 'alpha', 'before', 'maritime-atlas');
    const e = readPriorityEntries(p);
    expect(e.map((x) => x.name)).toEqual(['alpha', 'maritime-atlas', 'maritime-web']);
    expect(isPaused('maritime-atlas', e)).toBe(true);
    expect(isPaused('maritime-web', e)).toBe(true);
    expect(isPaused('alpha', e)).toBe(false);
  });

  it('liste chargée avant la pause (le panneau range un projet après qu\'une pause a été posée) : le déplacement relit le fichier, la pause reste', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha\n  - beta\n');
    for (const n of ['alpha', 'beta']) await project(p, n);
    const vu = leadPanelRows(p, '2026-12-07').map((r) => r.project); // ce que le panneau a lu
    await cad(p, T0, 'lead', 'pause', 'alpha');
    expect(vu).toEqual(['alpha', 'beta']);
    const r = await cad(p, T0, 'lead', 'priority', 'beta', '--before', 'alpha');
    expect(r.code, r.err).toBe(0);
    expect(yamlOf(p)).toBe('priority:\n  - beta\n  - alpha: pause\n');
  });
});

describe('L1117 — le tour et le panneau le disent', () => {
  it('lead tour : « en pause » sur la ligne, aucun tirable libre ; le panneau : paused sur la ligne du projet', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha: pause\n  - beta\n');
    await project(p, 'alpha');
    await project(p, 'beta');
    const rows = leadTourEntries(p, '2026-12-07').map((e) => e.row);
    expect(rows[0]).toMatchObject({ project: 'alpha', paused: true });
    expect(rows[0]!.free).toBeUndefined();
    expect(rows[1]!.paused).toBeUndefined();
    expect(rows[1]!.free?.length).toBe(1);
    expect(tourLine(rows[0]!)).toMatch(/^alpha · en pause \(rien n'y est tiré\) · en cours/);
    const r = await cad(p, T0, 'lead', 'tour');
    expect(r.out).toMatch(/^alpha · en pause/m);
    expect(r.out).toMatch(/prochain dans l'ordre : beta:L1/);
    const panel = leadPanelRows(p, '2026-12-07');
    expect(panel.map((x) => [x.project, x.paused ?? false])).toEqual([['alpha', true], ['beta', false]]);
  });
});

// ——— revue L1117 : les scénarios des défauts, puis D-87 (écritures concurrentes, données périmées, collisions, messages) ———

/** Un projet sans plan rempli (un `.cadence/raf.yaml` suffit à `findProjects`) : pour les cas qui ne lisent que la liste. */
function bare(parent: string, ...names: string[]): void {
  for (const n of names) {
    mkdirSync(join(parent, n, '.cadence'), { recursive: true });
    writeFileSync(join(parent, n, '.cadence/raf.yaml'), 'lots: []\n');
  }
}
/** L'ordre du tour et l'état de chaque projet, tels que tourProjects (tour, panneau, cadence suivant) les donnent. */
const etat = (p: string): [string, boolean][] => tourProjects(p).projects.map((x) => [x.name, x.paused ?? false]);

describe('revue L1117 — le geste ne change que l\'état du projet visé : ni l\'ordre, ni un autre projet', () => {
  it('sans priority: (alpha, beta, zeta) : pause puis reprise de zeta laisse alpha, beta, zeta — avant, zeta passait en tête', () => {
    const p = tempDir();
    bare(p, 'alpha', 'beta', 'zeta');
    setPause(p, 'zeta', true);
    expect(etat(p)).toEqual([['alpha', false], ['beta', false], ['zeta', true]]);
    setPause(p, 'zeta', false);
    expect(etat(p)).toEqual([['alpha', false], ['beta', false], ['zeta', false]]);
  });

  it('sans priority: (alpha, beta) : pause puis reprise de beta laisse alpha, beta (scénario de la seconde revue)', () => {
    const p = tempDir();
    bare(p, 'alpha', 'beta');
    setPause(p, 'beta', true);
    setPause(p, 'beta', false);
    expect(etat(p)).toEqual([['alpha', false], ['beta', false]]);
    // la plus petite retouche quand elle suffit : alpha, premier par son nom, reçoit une entrée en fin de liste, sans nommer beta
    setPause(p, 'alpha', true);
    expect(etat(p)).toEqual([['alpha', true], ['beta', false]]);
  });

  it('liste partielle (priority: [beta]) : gamma, hors de la liste, garde sa place après beta et alpha', () => {
    const p = tempDir();
    bare(p, 'alpha', 'beta', 'gamma', 'zeta');
    yamlIn(p, 'priority:\n  - beta # en tête\n');
    const avant = etat(p);
    expect(avant.map(([n]) => n)).toEqual(['beta', 'alpha', 'gamma', 'zeta']);
    const r = setPause(p, 'gamma', true);
    expect(r.explicite).toBe(true); // aucune retouche ne gardait l'ordre : chaque projet est nommé, dans l'ordre affiché
    expect(etat(p)).toEqual([['beta', false], ['alpha', false], ['gamma', true], ['zeta', false]]);
    expect(yamlOf(p)).toContain('  - beta # en tête\n'); // le commentaire suit son nom
    setPause(p, 'gamma', false);
    expect(etat(p)).toEqual(avant);
  });

  it('reprendre « shop » sous « - shop: pause » ne relance pas shop-web, qu\'il couvrait (scénario de la seconde revue)', () => {
    const p = tempDir();
    bare(p, 'shop', 'shop-web');
    yamlIn(p, 'priority:\n  - shop: pause\n');
    setPause(p, 'shop', false);
    expect(etat(p)).toEqual([['shop', false], ['shop-web', true]]);
    expect(readPriorityEntries(p)).toEqual([{ name: 'shop', paused: false }, { name: 'shop-web', paused: true }]);
    // la plus petite retouche : shop-web reçoit son entrée juste après shop ; zeta, hors de la liste, n'y est pas ajouté
    const q = tempDir();
    bare(q, 'alpha', 'shop', 'shop-web', 'zeta');
    yamlIn(q, 'priority:\n  - shop: pause\n  - alpha\n');
    const r = setPause(q, 'shop', false);
    expect(yamlOf(q)).toBe('priority:\n  - shop\n  - shop-web: pause\n  - alpha\n');
    expect(r.explicite).toBe(false);
    expect(etat(q)).toEqual([['shop', false], ['shop-web', true], ['alpha', false], ['zeta', false]]);
  });

  it('collision de noms : « shop » ne couvre pas « shopping » — sa pause ne lui donne pas d\'entrée, ne l\'arrête pas', () => {
    const p = tempDir();
    bare(p, 'shop', 'shopping');
    yamlIn(p, 'priority:\n  - shopping\n  - shop\n');
    setPause(p, 'shop', true);
    expect(yamlOf(p)).toBe('priority:\n  - shopping\n  - shop: pause\n');
    expect(etat(p)).toEqual([['shopping', false], ['shop', true]]);
  });

  it('deux entrées au même nom (alpha, alpha: pause) : reprendre les rend actives toutes les deux', () => {
    const p = tempDir();
    bare(p, 'alpha', 'beta');
    yamlIn(p, 'priority:\n  - alpha\n  - beta\n  - alpha: pause\n');
    setPause(p, 'alpha', false);
    expect(readPriorityEntries(p)).toEqual([{ name: 'alpha', paused: false }, { name: 'beta', paused: false }, { name: 'alpha', paused: false }]);
    expect(etat(p)).toEqual([['alpha', false], ['beta', false]]);
  });

  // Toutes les listes d'une petite famille, chaque projet mis en pause puis repris : l'ordre reste, seul le projet visé change d'état
  it('pour chaque liste et chaque projet : pause puis reprise gardent l\'ordre et l\'état des autres', () => {
    const projets = ['alpha', 'shop', 'shop-web', 'shopping', 'zeta'];
    const listes = [
      [], ['zeta'], ['shop'], ['shop: pause'], ['shop-web', 'alpha'], ['zeta', 'shop: pause', 'alpha'], ['shop', 'shop-web: pause'],
      ['shopping', 'shop'], ['shop-web', 'shop: pause', 'zeta'], ['ancien: pause', 'alpha'],
    ];
    for (const l of listes) {
      for (const cible of projets) {
        const p = tempDir();
        bare(p, ...projets);
        yamlIn(p, l.length ? `priority:\n${l.map((x) => `  - ${x}\n`).join('')}` : 'lead:\n  chain: off\n');
        const avant = etat(p);
        const cas = `${JSON.stringify(l)} ${cible}`;
        for (const paused of [true, false]) {
          setPause(p, cible, paused);
          expect(etat(p).map(([n]) => n), cas).toEqual(avant.map(([n]) => n));
          expect(etat(p).map(([n, s]) => (n === cible ? paused : s)), cas).toEqual(avant.map(([n, s]) => (n === cible ? paused : s)));
        }
        if (l.includes('ancien: pause')) expect(yamlOf(p), cas).toContain('ancien: pause'); // un nom sans projet garde son entrée
      }
    }
  });
});

describe('revue L1117 — writeList : mode du fichier, voisin retiré, écriture concurrente entre la relecture et le renommage', () => {
  it('un cadence.yaml en 0600 le reste après une pause ; 0640 aussi', () => {
    for (const mode of [0o600, 0o640, 0o666]) { // 0666 : le umask le réduirait sans le chmod
      const p = tempDir();
      bare(p, 'alpha');
      yamlIn(p, 'priority:\n  - alpha\n');
      chmodSync(join(p, 'cadence.yaml'), mode);
      setPause(p, 'alpha', true);
      expect(statSync(join(p, 'cadence.yaml')).mode & 0o777).toBe(mode);
      expect(yamlOf(p)).toBe('priority:\n  - alpha: pause\n');
    }
  });

  it('un autre geste écrit le fichier après le voisin, avant le renommage : refus, son écriture reste, le voisin est retiré', () => {
    const p = tempDir();
    const file = join(p, 'cadence.yaml');
    yamlIn(p, 'priority:\n  - alpha\n');
    const lu = yamlOf(p);
    expect(() => writeList(file, lu, 'priority:\n  - alpha: pause\n', () => yamlIn(p, 'priority:\n  - beta\n  - alpha\n')))
      .toThrow(/a changé pendant le geste .* rien n'est écrit, relancer la commande/);
    expect(yamlOf(p)).toBe('priority:\n  - beta\n  - alpha\n'); // le message dit vrai : rien de ce geste n'est écrit
    expect(readdirSync(p).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('deux gestes à la suite (pause alpha, puis pause beta) : les deux pauses restent, chacun relit ce que l\'autre a écrit', () => {
    const p = tempDir();
    bare(p, 'alpha', 'beta');
    yamlIn(p, 'priority:\n  - alpha\n  - beta\n');
    setPause(p, 'alpha', true);
    setPause(p, 'beta', true);
    expect(readPriorityEntries(p)).toEqual([{ name: 'alpha', paused: true }, { name: 'beta', paused: true }]);
  });
});

describe('revue L1117 — la clé pause: de L1118 et l\'entrée « - projet: pause » arrêtent toutes les deux le tirage', () => {
  it('pause: [alpha] : cadence suivant saute alpha, le tour et le panneau le disent en pause ; pause: [shop] n\'arrête pas shop-web', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha\n  - beta\npause: [alpha]\n');
    await project(p, 'alpha');
    await project(p, 'beta');
    const { s } = await suivant(p);
    expect(s.next).toMatchObject({ project: 'beta' });
    expect(s.skipped).toEqual([{ project: 'alpha', reason: 'en pause (priority: ou pause: du cadence.yaml du dossier)', pause: true }]);
    expect(etat(p)).toEqual([['alpha', true], ['beta', false]]);
    expect(leadPanelRows(p, '2026-12-07').map((x) => [x.project, x.paused ?? false])).toEqual([['alpha', true], ['beta', false]]);
    const q = tempDir();
    bare(q, 'shop', 'shop-web');
    yamlIn(q, 'pause: [shop]\n');
    expect(etat(q)).toEqual([['shop', true], ['shop-web', false]]);
    expect(projetEnPause('shop-web', lirePauses(q))).toBe(false);
  });

  it('le moteur ne lance rien dans un projet que pause: nomme', async () => {
    const p = parentMoteur('\n  - alpha\n  - beta');
    writeFileSync(join(p, 'cadence.yaml'), `${yamlOf(p)}pause:\n  - alpha\n`);
    await project(p, 'alpha');
    await project(p, 'beta');
    const r = await cad(p, T0, 'moteur', 'passe');
    expect(r.code, r.err).toBe(0);
    expect(lances(p)).toEqual(['beta:L1']);
  });

  it('pause: mal formée : rien n\'est tiré (comme une priority: illisible)', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha\npause: alpha\n');
    await project(p, 'alpha');
    const { code, s } = await suivant(p);
    expect(code).toBe(1);
    expect(s.next).toBeNull();
    expect(s.pauseIllisible).toMatch(/pause doit être une liste de noms/);
  });

  it('donnée périmée : pause: écrite après le calcul du tour, avant le tirage — le tirage la relit', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha\n');
    await project(p, 'alpha');
    const entries = leadTourEntries(p, '2026-12-07');
    yamlIn(p, 'priority:\n  - alpha\npause: [alpha]\n');
    const { prochainLot } = await import('../src/lead/suivant.js');
    const s = prochainLot(p, '2026-12-07', { cap: 3, env: { CADENCE_HOME: home, HOME: home }, now: T0, entries });
    expect(s.next).toBeNull();
    expect(s.skipped.map((k) => k.project)).toEqual(['alpha']);
  });

  it('lead reprendre d\'un projet que pause: nomme : refus, rien écrit (sinon « repris » et toujours arrêté) ; lead pause : déjà en pause', async () => {
    const p = tempDir();
    const avant = 'priority:\n  - alpha: pause\npause: [alpha]\n';
    yamlIn(p, avant);
    bare(p, 'alpha');
    const r = await cad(p, T0, 'lead', 'reprendre', 'alpha');
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/alpha est en pause par la clé pause: de .*cadence\.yaml \(alpha\) : l'y retirer à la main .* rien n'est écrit/);
    expect(yamlOf(p)).toBe(avant);
    yamlIn(p, 'priority:\n  - alpha\npause: [alpha]\n');
    const q = await cad(p, T0, 'lead', 'pause', 'alpha');
    expect(q.code, q.err).toBe(0);
    expect(q.out).toMatch(/^alpha est déjà en pause \(la clé pause: de .*cadence\.yaml le nomme\) : rien à changer$/);
    expect(yamlOf(p)).toBe('priority:\n  - alpha\npause: [alpha]\n');
  });

  it('cadence projets dit « en pause » un projet en pause par priority: (celui de lead pause), pas seulement par pause:', async () => {
    const p = tempDir();
    yamlIn(p, 'priority:\n  - alpha: pause\n  - beta\n');
    await project(p, 'alpha');
    await project(p, 'beta');
    const r = await cad(p, T0, 'projets', '--json');
    const j = JSON.parse(r.out) as { projets: { nom: string; etat: string }[] };
    expect(j.projets.map((x) => [x.nom, x.etat])).toEqual([['alpha', 'en pause'], ['beta', 'en cours']]);
  });
});

describe('revue L1117 — une correction attend avec la bonne raison', () => {
  it('pauses illisibles : la raison dit « illisible », jamais « en pause » ; pause : PAUSE_RAISON ; aucune : null', () => {
    expect(raisonPause('alpha', { erreur: 'x : priority doit être une liste' })).toMatch(/^priority: ou pause: illisible, pauses inconnues/);
    expect(raisonPause('alpha', { entries: [{ name: 'alpha', paused: true }], noms: [] })).toBe(PAUSE_RAISON);
    expect(raisonPause('g/alpha', { entries: [], noms: ['g/alpha'] })).toBe(PAUSE_RAISON);
    expect(raisonPause('alpha', { entries: [{ name: 'alpha', paused: false }], noms: ['alphabet'] })).toBeNull();
  });
});
