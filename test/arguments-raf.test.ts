import { beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OPTIONS_RAF } from '../scripts/options-raf.mjs';
import { COMMAND_TABLES, run } from '../src/cli.js';
import { ARGUMENTS, type Forme } from '../src/plan/arguments-raf.js';
import { planLoader } from '../src/plan/plan-config.js';
import { startedElsewhere } from '../src/plan/started-elsewhere.js';
import { holdRepo, readPending } from '../src/repo/repo-held.js';
import { gitRepo, tempDir } from './helpers.js';
import { lotsDuPlanReel } from './plan-reel.js';

// Les mots qu'attend chaque commande (src/plan/arguments-raf.ts). Vécu le 31-12 : `raf drop L1131 "raison"`, sans --reason, a abandonné six lots et jeté
// leurs raisons sans rien dire. Les lots et les raisons joués ici sont ceux du plan du dépôt (.cadence/raf.yaml) : la raison y a été remise à la main.

async function raf(dir: string, ...argv: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-31' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-31T10:00:00Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const PLAN = '.cadence/raf.yaml';
const planText = (dir: string) => readFileSync(join(dir, PLAN), 'utf8');

/** Les mots que le shell donnerait à raf pour la commande conseillée en fin de message. */
function conseillee(err: string): string[] {
  const commande = err.slice(err.indexOf('— usage : raf ') + '— usage : raf '.length);
  const r = spawnSync('sh', ['-c', `printf '%s\\0' ${commande}`], { encoding: 'utf8' });
  return r.stdout.split('\0').slice(0, -1);
}

const VECUS = ['L1131', 'L1147', 'L1162', 'L1163'] as const;
const PERDUE = "Raison de l'abandon du 31-12, perdue par raf drop (texte donné sans --reason) : ";
/** La raison tapée le 31-12 pour chaque lot, relue dans sa note du plan réel. */
const raisons = (): Map<string, string> => new Map(lotsDuPlanReel().filter((l) => (VECUS as readonly string[]).includes(l.id))
  .map((l) => [l.id, l.notes?.map((n) => n.text).find((t) => t.startsWith(PERDUE))?.slice(PERDUE.length) ?? '']));

/** Un dépôt avec ces quatre lots, à faire, sous leur vrai titre. */
function projet(): string {
  const dir = gitRepo();
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  const lots = lotsDuPlanReel().filter((l) => (VECUS as readonly string[]).includes(l.id));
  writeFileSync(join(dir, PLAN), `project: cadence\nprefix: L\nlots:\n${lots.map((l) => `  - id: ${l.id}\n    title: ${JSON.stringify(l.title)}\n    status: todo\n    estimate: 1\n    created: 2026-12-10\n`).join('')}`);
  spawnSync('git', ['add', '-A'], { cwd: dir });
  spawnSync('git', ['commit', '-qm', 'chore: plan'], { cwd: dir });
  return dir;
}

describe('raf drop : la raison est obligatoire', () => {
  it('drop sans raison refusé (L1131, L1147, L1162, L1163)', async () => {
    const dir = projet(), avant = planText(dir), dites = raisons();
    expect([...dites.keys()].sort()).toEqual([...VECUS]);
    for (const [id, raison] of dites) {
      expect(raison, id).not.toBe('');
      const r = await raf(dir, 'drop', id, raison);
      expect(r.code, id).toBe(2);
      expect(r.err).toContain(`argument en trop « ${raison} », raison absente`);
      expect(planText(dir), id).toBe(avant);
      // La commande donnée reprend la raison tapée : collée telle quelle, elle abandonne le lot et garde la raison.
      expect(conseillee(r.err)).toEqual(['drop', id, '--reason', raison]);
    }
    for (const [id, raison] of dites) {
      expect((await raf(dir, ...conseillee((await raf(dir, 'drop', id, raison)).err))).code, id).toBe(0);
      const vu = planLoader(dir)().lots().find((l) => l.id === id)!;
      expect(vu.status).toBe('dropped');
      expect(vu.notes?.map((n) => n.text)).toEqual([`abandonné : ${raison}`]);
    }
  });

  it.each<[string, string[], string]>([
    ['sans --reason', ['drop', 'L1131'], 'raf drop : raison absente ;'],
    ['--reason sans valeur', ['drop', 'L1131', '--reason'], 'raf drop : raison vide ;'],
    ['raison vide', ['drop', 'L1131', '--reason', ''], 'raf drop : raison vide ;'],
    ['raison blanche', ['drop', 'L1131', '--reason', ' \n '], 'raf drop : raison vide ;'],
    ['plusieurs lots', ['drop', 'L1131', 'L1147', '--reason', 'tri'], 'raf drop : argument en trop « L1147 » ;'],
    ['raison sans guillemets', ['drop', 'L1131', 'fait', 'autrement'], 'raf drop : arguments en trop « fait », « autrement », raison absente ;'],
    ['sans lot', ['drop', '--reason', 'tri'], 'raf drop : lot absent ;'],
  ])('%s : code 2, plan identique, commande correcte donnée', async (_, argv, debut) => {
    const dir = projet(), avant = planText(dir);
    const r = await raf(dir, ...argv);
    expect(r.code).toBe(2);
    expect(r.err).toContain(debut);
    expect(r.err).toMatch(/— usage : raf drop (L1131|<id>) --reason \S/);
    expect(planText(dir)).toBe(avant);
  });

  it('une raison qui porte apostrophe, guillemets et $ ressort intacte de la commande donnée', async () => {
    const raison = `l'écran "salle" n'a plus de $HOME`;
    expect(conseillee((await raf(projet(), 'drop', 'L1131', raison)).err)).toEqual(['drop', 'L1131', '--reason', raison]);
  });

  it.each(['- fait autrement', '--force ne sert plus'])('une raison qui commence par un tiret (%s) : la commande donnée passe telle quelle', async (raison) => {
    const dir = projet();
    expect((await raf(dir, ...conseillee((await raf(dir, 'drop', 'L1131', '--', raison)).err))).code).toBe(0);
    expect(planLoader(dir)().lots().find((l) => l.id === 'L1131')!.notes?.map((n) => n.text)).toEqual([`abandonné : ${raison}`]);
  });

  it.each(['--file', '--config'])('%s : la commande donnée vise le même plan', async (option) => {
    const dir = projet();
    writeFileSync(join(dir, 'cadence.yaml'), `plan:\n  path: ${PLAN}\n`);
    const fichier = option === '--file' ? PLAN : 'cadence.yaml';
    const r = await raf(dir, 'drop', 'L1131', 'fait autrement', option, fichier);
    expect(r.code).toBe(2);
    expect(conseillee(r.err)).toEqual(['drop', 'L1131', '--reason', 'fait autrement', option, fichier]);
  });

  it('une autre erreur de ligne de commande garde son message', async () => {
    expect((await raf(projet(), 'drop', 'L1131', '--raison', 'x')).err).toContain("Unknown option '--raison'");
  });

  it('les messages du code qui conseillent raf drop d\'un lot montrent --reason', () => {
    const src = join(import.meta.dirname, '../src');
    const lignes = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))
      .flatMap((f) => readFileSync(join(src, f), 'utf8').split('\n').filter((l) => /raf drop (\$\{|<id>)/.test(l)).map((l) => `${f} : ${l.trim()}`));
    expect(lignes.length).toBeGreaterThan(5);
    expect(lignes.filter((l) => /raf drop (\$\{[^}]*\}|<id>)(?! --reason)/.test(l))).toEqual([]);
  });
});

describe('aucune commande n\'ignore un mot en trop', () => {
  const EN_TROP = 'mot-en-trop';
  const formes = Object.entries(ARGUMENTS).flatMap(([c, fs]) => fs.map((f): [string, string, Forme] => [f.usage, c, f]));
  /** L'appel de cette forme, rempli jusqu'à son dernier mot lu, puis `suite`. */
  function appel(c: string, f: Forme, n: number, ...suite: string[]): string[] {
    const mots = Array.from({ length: n }, (_, i) => f.mots?.[i] ?? 'L1131');
    const type = f.option === undefined ? null : OPTIONS_RAF[f.option as keyof typeof OPTIONS_RAF].type;
    return [c, ...mots, ...suite, ...(type === null ? [] : type === 'boolean' ? [`--${f.option}`] : [`--${f.option}`, 'L1131'])];
  }
  let dir = '';
  beforeAll(() => { dir = projet(); });

  it('chaque commande de la table a sa ligne : une commande neuve dit les mots qu\'elle lit', () => {
    expect(Object.keys(ARGUMENTS).sort(), 'commande à déclarer dans src/plan/arguments-raf.ts').toEqual([...COMMAND_TABLES].sort());
  });

  it.each(formes.filter(([, c, f]) => f.max !== null && c !== 'drop'))('%s : un mot de plus est refusé et nommé, le plan ne bouge pas', async (usage, c, f) => {
    const avant = planText(dir);
    const r = await raf(dir, ...appel(c, f, f.max!, EN_TROP));
    expect(r.code).toBe(2);
    expect(r.err).toContain(`argument en trop « ${EN_TROP} » — usage : ${usage}`);
    expect(planText(dir)).toBe(avant);
  });

  it('les seules commandes qui lisent toute la suite : un texte, une liste, ou les arguments d\'un script', () => {
    expect(formes.filter(([, , f]) => f.max === null).map(([, c, f]) => [c, ...(f.mots ?? []).filter((m) => m !== null)].join(' '))).toEqual([
      'add', 'status', 'note', 'title', 'uses', 'public', 'spec reseal', 'ux', 'review', 'session next', 'deliver', 'news new',
      'demande new', 'demande precision', 'demande précision', 'demande etat', 'demande état',
    ]);
  });

  it.each([
    ['add', ['add', 'un', 'titre', EN_TROP]], ['note', ['note', 'L1131', 'une', EN_TROP]], ['title', ['title', 'L1131', 'un', EN_TROP]],
    ['public', ['public', 'L1131', 'un', EN_TROP]], ['review', ['review', 'L1131', 'conforme', EN_TROP]], ['ux', ['ux', 'L1131', 'lisible', EN_TROP]],
  ])('%s lit son texte jusqu\'au dernier mot, même sans guillemets', async (_, argv) => {
    const d = projet();
    const r = await raf(d, ...argv);
    expect(r.code, r.err).toBe(0);
    expect(planText(d)).toContain(EN_TROP);
  });

  it('deliver sans script de projet nomme le mot en trop', async () => {
    const d = projet();
    writeFileSync(join(d, 'cadence.yaml'), 'deliver:\n  ci: none\n  deploy:\n    - echo a\n  verify:\n    - command: "true"\n');
    const r = await raf(d, 'deliver', EN_TROP);
    expect(r.code).toBe(2);
    expect(r.err).toContain(`argument en trop « ${EN_TROP} »`);
  });
});

describe('branche tenue par un run', () => {
  it('un abandon sans raison ou un mot en trop est refusé tout de suite, jamais mis en attente', async () => {
    const dir = projet(), rendre = holdRepo(dir, 'porte', 'cadence verify --gate');
    try {
      for (const argv of [['drop', 'L1131', 'fait autrement'], ['start', 'L1131', 'L1147']]) expect((await raf(dir, ...argv)).code).toBe(2);
      expect(readPending(dir)).toEqual([]);
      expect((await raf(dir, 'drop', 'L1131', '--reason', 'fait autrement')).out).toContain('mis en attente');
      expect(readPending(dir).map((w) => w.argv)).toEqual([['drop', 'L1131', '--reason', 'fait autrement']]);
    } finally {
      rendre();
    }
  });

  it('un abandon sans raison laissé en attente par une ancienne version est écarté en le disant, la suite passe', async () => {
    const dir = projet();
    const ecrites = [['--json', 'drop', 'L1131', 'fait autrement'], ['drop', 'L1147'], ['drop', 'L1162', '--reason', 'aucun banc prévu']];
    writeFileSync(join(dir, '.cadence/plan-en-attente.yaml'), ecrites.map((a) => `- { date: "2026-12-31T09:00:00.000Z", tenu: porte, argv: ${JSON.stringify(a)} }\n`).join(''));
    const r = await raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("raf drop L1131 --reason 'fait autrement'");
    expect(r.out).toContain('raf drop L1147 --reason "pourquoi"');
    expect(existsSync(join(dir, '.cadence/plan-en-attente.yaml')) ? readPending(dir) : []).toEqual([]);
    const statuts = (JSON.parse((await raf(dir, 'list', '--json')).out) as { id: string; status: string }[]).map((l) => `${l.id} ${l.status}`);
    expect(statuts).toEqual(['L1131 todo', 'L1147 todo', 'L1162 dropped', 'L1163 todo']);
  });

  it('un start à deux lots laissé en attente par une ancienne version ne compte pas comme démarré, et se retape', async () => {
    const dir = projet(), rendre = holdRepo(dir, 'porte', 'cadence verify --gate');
    const attente = (...argvs: string[][]) => writeFileSync(join(dir, '.cadence/plan-en-attente.yaml'), argvs.map((a) => `- { date: "2026-12-31T09:00:00.000Z", tenu: porte, argv: ${JSON.stringify(a)} }\n`).join(''));
    try {
      attente(['start', 'L1131', 'L1147'], ['--json', 'start', 'L1162']);
      expect([...startedElsewhere(dir, tempDir())]).toEqual([['L1162', 'raf start en attente']]);
      expect((await raf(dir, 'start', 'L1162')).err).toContain('L1162 : raf start déjà en attente');
      const r = await raf(dir, 'start', 'L1131');
      expect(r.code, r.err).toBe(0);
      expect(readPending(dir).map((w) => w.argv)).toContainEqual(['start', 'L1131']);
    } finally {
      rendre();
    }
  });
});
