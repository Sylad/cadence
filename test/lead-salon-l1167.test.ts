import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { readLeadSalon, tourSettingsLines } from '../src/lead/lead.js';
import { TOUR_COURT_MAX, tourCourt } from '../src/lead/salon.js';
import { passage } from '../src/lead/moteur.js';
import { lireEtat, lireJournal } from '../src/lead/moteur-etat.js';
import { validateConfig } from '../src/config/config-set.js';
import { tempDir } from './helpers.js';

// L1167/t1 (D-66) : le salon, étape 1. Le réglage lead.salon (on|off, défaut off) ; avec on, `cadence lead tour --court` en 30 lignes au plus :
// les ⚠ perf, les questions des runs en attente, les lignes « au lead » du moteur depuis le tour court précédent, les créneaux, rien d'autre.

const NOW = new Date('2026-12-12T20:00:00Z');

async function cad(dir: string, home: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const env = { RAF_TODAY: '2026-12-12', CADENCE_HOME: home };
  const code = await run(argv, { cwd: dir, env, out: (l) => out.push(l), err: (l) => err.push(l), now: () => NOW });
  return { code, out, err: err.join('\n') };
}

/** Un dossier du lead avec son cadence.yaml, et un CADENCE_HOME à lui. */
const MOTEUR = 'moteur:\n  machines:\n    - id: dark\n      lancer: \'true\'\n      etat: \'true\'\n';

function salon(yaml = `lead:\n  salon: on\n${MOTEUR}`): { dir: string; home: string } {
  const dir = tempDir();
  writeFileSync(join(dir, 'cadence.yaml'), yaml);
  const home = join(tempDir(), 'home');
  mkdirSync(home, { recursive: true });
  return { dir, home };
}

const ev = (i: number, type: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ a: `2026-12-12T${String(10 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00Z`, type, ...extra });

/** Le journal et l'état du moteur sous `home`. */
function moteur(home: string, lignes: string[], questions: string[] = [], demandeurs?: Record<string, { machine: string; run?: string; cause: string }[]>): void {
  mkdirSync(join(home, 'moteur'), { recursive: true });
  writeFileSync(join(home, 'moteur', 'journal.jsonl'), `${lignes.join('\n')}\n`);
  writeFileSync(join(home, 'moteur', 'etat.json'), JSON.stringify({ lances: [], refus: {}, trous: {}, questions, oublies: [], runsIgnores: [], ...(demandeurs ? { demandeurs } : {}) }));
}

describe('lead.salon (L1167/t1)', () => {
  it('défaut off ; on/true lus on ; off/false lus off ; une autre valeur refusée en nommant la clé', () => {
    expect(readLeadSalon(salon('priority: [a]\n').dir)).toBe('off');
    expect(readLeadSalon(salon().dir)).toBe('on');
    expect(readLeadSalon(salon('lead:\n  salon: true\n').dir)).toBe('on');
    expect(readLeadSalon(salon('lead:\n  salon: off\n').dir)).toBe('off');
    expect(() => readLeadSalon(salon('lead:\n  salon: parfois\n').dir)).toThrow(/lead\.salon doit être « on » ou « off », pas "parfois"/);
  });

  it('cadence config set relit lead.salon : une valeur invalide arrête la pose (validateConfig)', () => {
    const { dir } = salon('lead:\n  salon: parfois\n');
    expect(() => validateConfig(join(dir, 'cadence.yaml'), dir)).toThrow(/lead\.salon doit être « on » ou « off »/);
    writeFileSync(join(dir, 'cadence.yaml'), 'lead:\n  salon: on\n');
    expect(() => validateConfig(join(dir, 'cadence.yaml'), dir)).not.toThrow();
  });

  it('le tour complet dit « salon : on » parmi les réglages, rien avec off ; une valeur refusée y a sa ligne d’erreur', () => {
    expect(tourSettingsLines(salon().dir).some((l) => l.startsWith('salon : on (lead.salon'))).toBe(true);
    expect(tourSettingsLines(salon('lead:\n  salon: off\n').dir).some((l) => l.startsWith('salon'))).toBe(false);
    expect(tourSettingsLines(salon('lead:\n  salon: 3\n').dir)).toContain('cadence.yaml · ✗ erreur : lead.salon doit être « on » ou « off », pas 3');
  });
});

describe('cadence lead tour --court (L1167/t1)', () => {
  it('refusé sans lead.salon: on, et avec --json', async () => {
    const off = salon('lead:\n  salon: off\n');
    const r = await cad(off.dir, off.home, 'lead', 'tour', '--court');
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/--court demande lead\.salon: on/);
    const on = salon();
    expect((await cad(on.dir, on.home, 'lead', 'tour', '--court', '--json')).err).toMatch(/--court ne va pas avec --json/);
  });

  it('sans rien à dire : la seule ligne des créneaux', async () => {
    const { dir, home } = salon();
    const r = await cad(dir, home, 'lead', 'tour', '--court');
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    expect(r.out[0]).toMatch(/créneaux libres : \d+ sur \d+/);
  });

  it('sans moteur déclaré : une ligne le dit, les runs locaux en attente sont montrés, le journal du moteur n’est pas lu', async () => {
    const { dir, home } = salon('lead:\n  salon: on\n');
    moteur(home, [ev(0, 'fini', { machine: 'm', projet: 'p', lot: 'L1' })], ['question:p:L2']);
    const vide = await cad(dir, home, 'lead', 'tour', '--court');
    expect(vide.out[0]).toBe(`moteur : non déclaré (aucune clé moteur: dans ${join(dir, 'cadence.yaml')} ni au-dessus) — seuls les runs de cette machine sont lus : aucun n'attend de réponse`);
    expect(vide.out).toHaveLength(2);
    mkdirSync(join(dir, '.cadence-run'));
    writeFileSync(join(dir, '.cadence-run', 'alpha-r1.json'), JSON.stringify({ repo: join(dir, 'alpha'), lot: 'L7', debut: '2026-12-12T09:00:00Z', id: 'r1', etat: 'attente', detail: 'Quel port ?' }));
    const r = await cad(dir, home, 'lead', 'tour', '--court');
    expect(r.out[0]).toMatch(/seuls les runs de cette machine sont lus : 1 en attente d'une réponse$/);
    expect(r.out[1]).toBe('question alpha:L7 (run r1, question posée) : Quel port ? — cd alpha && cadence run --reponse r1 "…"');
    expect(r.out.some((l) => l.includes('p:L'))).toBe(false);
  });

  it('la question d’une maquette garde sa 1re ligne de texte ; la commande de réponse entre dans le dépôt d’un projet enfant', async () => {
    const { dir, home } = salon();
    const projets = join(dir, 'clients');
    mkdirSync(join(projets, '.cadence-run'), { recursive: true });
    const etat = { repo: join(projets, 'mon app'), lot: 'L3', debut: '2026-12-12T09:00:00Z', id: 'r5', etat: 'attente',
      maquette: { etat: 'soumise', dossier: 'docs/specs/x' }, detail: '# \n![maquette](docs/specs/x/maquette.png)\nValider l’écran X ?\n' };
    writeFileSync(join(projets, '.cadence-run', 'mon app-r5.json'), JSON.stringify(etat));
    mkdirSync(join(projets, 'mon app', '.cadence'), { recursive: true });
    writeFileSync(join(projets, 'mon app', '.cadence', 'raf.yaml'), 'lots: []\n');
    const r = await cad(dir, home, 'lead', 'tour', '--court', '--depth', '2');
    const q = r.out.find((l) => l.startsWith('question '));
    expect(q).toContain('(run r5, maquette à valider) : Valider l’écran X ? (question entière : ');
    expect(q).toMatch(/ — cd 'clients\/mon app' && cadence run --reponse r5 "…"$/);
  });

  it('L1242 — lot clos au plan (ou sous-tâche close) : « question périmée », pas une question ouverte ; lot ouvert, abandonné, absent, plan illisible : la question reste', async () => {
    const { dir, home } = salon('lead:\n  salon: on\n');
    mkdirSync(join(dir, '.cadence-run'));
    const projet = (nom: string, plan: string, lot: string) => {
      mkdirSync(join(dir, nom, '.cadence'), { recursive: true });
      writeFileSync(join(dir, nom, '.cadence', 'raf.yaml'), plan);
      writeFileSync(join(dir, '.cadence-run', `${nom}-r-${nom}.json`), JSON.stringify({ repo: join(dir, nom), lot, debut: '2026-12-12T09:00:00Z', id: `r-${nom}`, etat: 'attente', detail: 'Quel port ?' }));
    };
    // la forme du run de L1126 (relevé du 30-12 : état attente, lot done au plan)
    const plan = (statut: string, tache = 'todo') => `lots:\n  - id: L1126\n    title: x\n    status: ${statut}\n    tasks:\n      - { id: t1, title: y, status: ${tache} }\n`;
    projet('clos', plan('done', 'done').replace('status: done\n', 'status: done\n    finished: 2026-12-11\n'), 'L1126');
    projet('tache', plan('doing', 'done'), 'L1126/t1');
    projet('ouvert', plan('doing'), 'L1126');
    projet('abandonne', plan('dropped'), 'L1126');
    projet('absent', plan('doing'), 'L99');
    projet('illisible', 'lots: [', 'L1126');
    const r = await cad(dir, home, 'lead', 'tour', '--court');
    expect(r.out[0]).toMatch(/seuls les runs de cette machine sont lus : 4 en attente d'une réponse$/);
    expect(r.out.filter((l) => l.startsWith('question périmée'))).toEqual([
      'question périmée : lot clos, clos:L1126 (run r-clos) — cd clos && cadence run --clore r-clos',
      'question périmée : tâche close, tache:L1126/t1 (run r-tache) — cd tache && cadence run --clore r-tache',
    ]);
    expect(r.out.filter((l) => /^question (?!périmée)/.test(l)).map((l) => l.split(' ')[1]).sort()).toEqual(['abandonne:L1126', 'absent:L99', 'illisible:L1126', 'ouvert:L1126']);
  });

  it('L1242 — question relevée par le moteur sur une autre machine : périmée si le plan local clôt le lot, avec la machine où clore ; un refus de lancement reste', async () => {
    const { dir, home } = salon();
    mkdirSync(join(dir, 'beta', '.cadence'), { recursive: true });
    const lot = (id: string, statut: string) => `  - { id: ${id}, title: x, status: ${statut}${statut === 'done' ? ', finished: 2026-12-11' : ''} }\n`;
    writeFileSync(join(dir, 'beta', '.cadence', 'raf.yaml'), `lots:\n${lot('B1', 'done')}${lot('B2', 'doing')}${lot('B3', 'done')}`);
    const q = (l: string, cause: string) => ev(1, 'question', { machine: 'dark', projet: 'beta', lot: l, cause });
    // l'état tel qu'un passage l'écrit depuis L1138 : les runs qui posent la question, avec leur machine
    const qui = { 'question:beta:B1': [{ machine: 'dark', run: 'r1', cause: 'quel port ?' }], 'question:beta:B2': [{ machine: 'dark', run: 'r2', cause: 'quel nom ?' }] };
    moteur(home, [q('B1', 'quel port ?'), q('B2', 'quel nom ?'), q('B3', 'lancement refusé 2 fois : lot sauté')], ['question:beta:B1', 'question:beta:B2', 'refus:beta:B3'], qui);
    expect((await cad(dir, home, 'lead', 'tour', '--court')).out.filter((l) => l.startsWith('question'))).toEqual([
      'question beta:B2 (moteur) : quel nom ?',
      'question beta:B3 (moteur) : lancement refusé 2 fois : lot sauté',
      'question périmée : lot clos, beta:B1 (moteur) — run à clore sur dark (cadence run --liste, puis --clore <id>)',
    ]);
  });

  // L1138 (revue du 31-12, cas voisin) : la forme des runs est celle du relevé du 30-12 de la fiche du lot (run cadence-20261211191457-1096015,
  // lot L1126, en attente alors que le lot est done au plan), vus par la commande `etat` de deux machines (sortie JSON de docs/moteur.md).
  describe('L1138 — la machine où clore le run d’une question du moteur est celle du run qui la pose maintenant', () => {
    const PLAN_CLOS = 'lots:\n  - { id: L1126, title: x, status: done, finished: 2026-12-11 }\n';
    const PLAN_OUVERT = 'lots:\n  - { id: L1126, title: x, status: doing }\n';
    const run1126 = (id: string, question: string) => ({ id, projet: 'cadence', lot: 'L1126', question });

    /** Un salon à deux machines `a` et `b` dont `etat` lit un fichier ; `passe` écrit ce que chacune montre puis joue un vrai passage du moteur. */
    function deuxMachines(plan: string) {
      const machines = ['a', 'b'].map((id) => `    - { id: ${id}, lancer: 'true', etat: 'cat ${id}.json' }\n`).join('');
      const { dir, home } = salon(`lead:\n  salon: on\nmoteur:\n  revues: 0\n  machines:\n${machines}`);
      mkdirSync(join(dir, 'cadence', '.cadence'), { recursive: true });
      writeFileSync(join(dir, 'cadence', '.cadence', 'raf.yaml'), plan);
      // null : la machine est illisible à ce passage (sa commande `etat` échoue)
      const passe = (a: unknown[] | null, b: unknown[] | null): string[] => {
        for (const [id, runs] of [['a', a], ['b', b]] as const) {
          if (runs) writeFileSync(join(dir, `${id}.json`), JSON.stringify({ runs }));
          else rmSync(join(dir, `${id}.json`), { force: true });
        }
        return passage(dir, '2026-12-12', { env: {}, home, now: NOW, horloge: () => NOW }).filter((l) => l.startsWith('? '));
      };
      const tour = async () => (await cad(dir, home, 'lead', 'tour', '--court')).out.filter((l) => l.startsWith('question'));
      return { dir, home, passe, tour };
    }
    const PERIMEE = (ou: string) => `question périmée : lot clos, cadence:L1126 (moteur) — run à clore sur ${ou} (cadence run --liste, puis --clore <id>)`;

    it('le run en question sur a est remplacé entre deux passages par un autre du même lot sur b : le tour dit b, et la question du 2e run est signalée', async () => {
      const { home, passe, tour } = deuxMachines(PLAN_CLOS);
      expect(passe([run1126('cadence-20261211191457-1096015', 'Quel port ?')], [])).toEqual(['? cadence:L1126 sur a : Quel port ?']);
      expect(await tour()).toEqual([PERIMEE('a')]);
      // le lead a clos le run sur a ; un autre run du même lot pose sa question sur b avant le passage suivant
      expect(passe([], [run1126('cadence-20261212101500-22', 'Quel nom ?')])).toEqual(['? cadence:L1126 sur b : Quel nom ?']);
      expect(await tour()).toEqual([PERIMEE('b')]);
      expect(lireEtat(home).demandeurs).toEqual({ 'question:cadence:L1126': [{ machine: 'b', run: 'cadence-20261212101500-22', cause: 'Quel nom ?' }] });
      // le même run revu au passage suivant : rien n'est signalé de nouveau
      expect(passe([], [run1126('cadence-20261212101500-22', 'Quel nom ?')])).toEqual([]);
      expect(lireJournal(home).filter((e) => e.type === 'question').map((e) => e.machine)).toEqual(['a', 'b']);
      // le run de b clos à son tour : la question quitte le tour et l'état
      expect(passe([], [])).toEqual([]);
      expect(await tour()).toEqual([]);
      expect(lireEtat(home).demandeurs).toBeUndefined();
    });

    it('deux runs du lot en question en même temps sur a et b : les deux machines sont dites ; l’un clos, il ne reste que l’autre', async () => {
      const { passe, tour } = deuxMachines(PLAN_CLOS);
      expect(passe([run1126('ra', 'Quel port ?')], [run1126('rb', 'Quel nom ?')])).toEqual(['? cadence:L1126 sur a : Quel port ?']);
      expect(await tour()).toEqual([PERIMEE('a, b')]);
      expect(passe([], [run1126('rb', 'Quel nom ?')])).toEqual([]);
      expect(await tour()).toEqual([PERIMEE('b')]);
    });

    it('lot ouvert : la question montrée est celle du run qui la pose maintenant, pas celle du premier run du journal', async () => {
      const { passe, tour } = deuxMachines(PLAN_OUVERT);
      passe([run1126('ra', 'Quel port ?')], []);
      passe([], [run1126('rb', 'Quel nom ?')]);
      expect(await tour()).toEqual(['question cadence:L1126 (moteur) : Quel nom ?']);
    });

    // relecture du 31-12 : une machine illisible à un passage ne dit pas que ses runs ont répondu
    it('machine illisible un passage : ses runs en question restent dits, et ne sont pas signalés une 2e fois quand elle est relue', async () => {
      const { home, passe, tour } = deuxMachines(PLAN_CLOS);
      expect(passe([run1126('ra', 'Quel port ?')], [run1126('rb', 'Quel nom ?')])).toEqual(['? cadence:L1126 sur a : Quel port ?']);
      expect(passe(null, [run1126('rb', 'Quel nom ?')])).toEqual([]);
      expect(await tour()).toEqual([PERIMEE('a, b')]);
      expect(passe([run1126('ra', 'Quel port ?')], [run1126('rb', 'Quel nom ?')])).toEqual([]);
      // seule machine à poser la question, illisible : la question ne quitte pas le tour, elle n'est pas redite au retour
      expect(passe([run1126('ra', 'Quel port ?')], [])).toEqual([]);
      expect(passe(null, [])).toEqual([]);
      expect(await tour()).toEqual([PERIMEE('a')]);
      expect(passe([run1126('ra', 'Quel port ?')], [])).toEqual([]);
      expect(lireJournal(home).filter((e) => e.type === 'question')).toHaveLength(1);
    });

    it('demandeurs mal formé dans l’état (abîmé, autre version) : ni le tour ni le passage ne jettent, la machine est dite inconnue', async () => {
      const { home, passe, tour } = deuxMachines(PLAN_CLOS);
      const journal = [ev(1, 'question', { machine: 'a', projet: 'cadence', lot: 'L1126', cause: 'Quel port ?' })];
      for (const abime of ['a', [{ machine: 7 }], [null], { machine: 'a' }]) {
        moteur(home, journal, ['question:cadence:L1126'], { 'question:cadence:L1126': abime } as never);
        expect(await tour()).toEqual([PERIMEE('sa machine')]);
      }
      expect(passe([], [run1126('rb', 'Quel nom ?')])).toEqual([]);
      expect(await tour()).toEqual([PERIMEE('b')]);
    });

    it('état écrit avant L1138 (sans demandeurs) : la machine n’est pas devinée d’après le journal ; le passage suivant l’écrit sans re-signaler la question', async () => {
      const { home, passe, tour } = deuxMachines(PLAN_CLOS);
      moteur(home, [ev(1, 'question', { machine: 'a', projet: 'cadence', lot: 'L1126', cause: 'Quel port ?' })], ['question:cadence:L1126']);
      expect(await tour()).toEqual([PERIMEE('sa machine')]);
      expect(passe([], [run1126('rb', 'Quel nom ?')])).toEqual([]);
      expect(await tour()).toEqual([PERIMEE('b')]);
    });
  });

  it('questions des runs (machine et moteur, une fois chacune), lignes « au lead » du moteur non dites lues, 30 lignes au plus ; seul --lu avance', async () => {
    const { dir, home } = salon();
    // un run local qui attend une réponse, un autre en quota (pas une question)
    mkdirSync(join(dir, '.cadence-run'));
    const etat = { repo: join(dir, 'alpha'), lot: 'L7', debut: '2026-12-12T09:00:00Z' };
    writeFileSync(join(dir, '.cadence-run', 'alpha-r1.json'), JSON.stringify({ ...etat, id: 'r1', etat: 'attente', detail: '\nGarder l’ancien format ?\nDétail…' }));
    writeFileSync(join(dir, '.cadence-run', 'alpha-r2.json'), JSON.stringify({ ...etat, id: 'r2', lot: 'L8', etat: 'quota' }));
    // le moteur : 40 FINI, des lancements (pas « au lead »), une question distante, la même question que le run local (dite une fois)
    const journal = [
      ev(0, 'lance', { machine: 'dark', projet: 'beta', lot: 'B1' }),
      ev(1, 'question', { machine: 'dark', projet: 'beta', lot: 'B2', cause: 'quel port ?' }),
      ev(2, 'signal', { machine: 'dark', cause: 'aucun lot tirable', minutes: 25 }),
      ...Array.from({ length: 40 }, (_, i) => ev(3 + i, 'fini', { machine: 'dark', projet: 'beta', lot: `F${i}`, run: `x${i}` })),
    ];
    moteur(home, journal, ['question:beta:B2', 'question:alpha:L7']);

    const r1 = await cad(dir, home, 'lead', 'tour', '--court');
    expect(r1.code).toBe(0);
    expect(r1.out.length).toBe(TOUR_COURT_MAX);
    expect(r1.out[0]).toBe(`question alpha:L7 (run r1, question posée) : Garder l’ancien format ? (question entière : ${join(dir, '.cadence-run', 'alpha-r1.json')}) — cd alpha && cadence run --reponse r1 "…"`);
    expect(r1.out[1]).toBe('question beta:B2 (moteur) : quel port ?');
    expect(r1.out.filter((l) => l.includes('alpha:L7'))).toHaveLength(1);
    expect(r1.out.some((l) => l.includes('L8'))).toBe(false);
    expect(r1.out[2]).toBe('moteur 10:02 UTC : ⚠ trou de 25 min sur dark : aucun lot tirable');
    expect(r1.out.some((l) => l.includes('B1'))).toBe(false);
    expect(r1.out.at(-3)).toBe('moteur : lu → cadence lead tour --court --lu 27');
    expect(r1.out.at(-2)).toMatch(/^… 16 lignes de plus : les lignes du moteur non dites lues reviennent/);
    expect(r1.out.at(-1)).toMatch(/créneaux libres/);
    const montres = r1.out.filter((l) => / : FINI /.test(l));
    expect(montres).toHaveLength(24);
    expect(montres.at(-1)).toBe('moteur 10:26 UTC : FINI beta:F23 sur dark (run x23)');

    // une lecture ne consomme rien : relu sans --lu, le même tour, rien d'écrit
    expect((await cad(dir, home, 'lead', 'tour', '--court')).out).toEqual(r1.out);
    expect(existsSync(join(home, 'salon.json'))).toBe(false);

    // --lu 27 : les FINI suivants, puis plus rien de ce qui a été dit lu
    const r2 = await cad(dir, home, 'lead', 'tour', '--court', '--lu', '27');
    const suite = r2.out.filter((l) => / : FINI /.test(l));
    expect(suite).toHaveLength(16);
    expect(suite[0]).toContain('beta:F24');
    expect(r2.out.some((l) => l.includes('trou de 25 min'))).toBe(false);
    expect(r2.out).toContain(`moteur : lu → cadence lead tour --court --lu ${journal.length}`);
    const r3 = await cad(dir, home, 'lead', 'tour', '--court', '--lu', String(journal.length));
    expect(r3.out.filter((l) => l.startsWith('moteur '))).toEqual([]);
    expect(r3.out.slice(0, 2)).toEqual(r1.out.slice(0, 2)); // les questions restent tant qu'elles attendent
    expect(JSON.parse(readFileSync(join(home, 'salon.json'), 'utf8')).journalVu).toBe(journal.length);
    expect((await cad(dir, home, 'lead', 'tour', '--court', '--lu', 'x')).err).toMatch(/--lu invalide : x/);
    expect((await cad(dir, home, 'lead', 'tour', '--lu', '3')).err).toMatch(/--lu ne va qu'avec lead tour --court/);
  });

  it('un journal remplacé par un plus court se relit depuis le début', async () => {
    const { dir, home } = salon();
    moteur(home, Array.from({ length: 5 }, (_, i) => ev(i, 'fini', { machine: 'm', projet: 'p', lot: `L${i}` })));
    await cad(dir, home, 'lead', 'tour', '--court', '--lu', '5');
    moteur(home, [ev(0, 'refus', { machine: 'm', projet: 'p', lot: 'L9', cause: 'ssh coupé' })]);
    const r = await cad(dir, home, 'lead', 'tour', '--court');
    expect(r.out[0]).toBe('moteur 10:00 UTC : lancement refusé p:L9 sur m : ssh coupé');
  });
});

describe('tourCourt, l’assemblage', () => {
  const m = (n: number) => Array.from({ length: n }, (_, i) => ({ ligne: `m${i}`, rang: 10 + i }));

  it('sans dépassement : tout, dans l’ordre perf, questions, moteur et sa ligne --lu, créneaux ; le rang de la dernière ligne du moteur', () => {
    expect(tourCourt({ perf: ['⚠ p'], questions: ['q'], moteur: m(2), creneaux: ['c'] }, 3))
      .toEqual({ lignes: ['⚠ p', 'q', 'm0', 'm1', 'moteur : lu → cadence lead tour --court --lu 11', 'c'], vues: 11 });
    expect(tourCourt({ perf: [], questions: [], moteur: [], creneaux: ['c'] }, 3)).toEqual({ lignes: ['c'], vues: 3 });
  });

  it('les questions remplissent le tour : aucune ligne du moteur montrée, rien de retenu ; créneaux toujours dits', () => {
    const r = tourCourt({ perf: [], questions: Array.from({ length: 40 }, (_, i) => `q${i}`), moteur: m(3), creneaux: ['c', 'arret ✗'] }, 7);
    expect(r.lignes).toHaveLength(TOUR_COURT_MAX);
    expect(r.lignes.slice(-2)).toEqual(['c', 'arret ✗']);
    expect(r.lignes.at(-3)).toMatch(/^… 16 lignes de plus/);
    expect(r.vues).toBe(7);
  });

  it('le plafond compte les lignes à l’écran, pas les entrées', () => {
    const longues = Array.from({ length: 10 }, (_, i) => `q${i}\nsuite${i}\nfin${i}`);
    const r = tourCourt({ perf: [], questions: longues, moteur: [{ ligne: 'a\nb', rang: 4 }], creneaux: ['c'] }, 0);
    expect(r.lignes.join('\n').split('\n')).toHaveLength(TOUR_COURT_MAX);
    expect(r.lignes.at(-2)).toMatch(/^… 4 lignes de plus/);
    expect(r.vues).toBe(0);
  });
});
