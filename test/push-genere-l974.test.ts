// L974 : un commit qui ne touche que des fichiers générés après le verdict de revue (Nouveautés et plan régénérés, déclarés dans `plan.generated`) n'est pas
// un commit de lot sans revue. Vécu deux fois le 30-11 sur finance-tracker : L203 (f880ddb) et L204 (87cfa8b), push refusé « emporte des commits de lots
// sans verdict de revue postérieur » pour frontend/public/nouveautes-data et frontend/public/plan-data seuls, verdict reposé à la main.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { readPlanConfig } from '../src/plan/plan-config.js';
import { recordVerdict } from '../src/porte/gate-verdict.js';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD');
const push = (local: string, remote: string) => `refs/heads/main ${local} refs/heads/main ${remote}\n`;

async function cli(dir: string, stdin: string, ...argv: string[]) {
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-30' }, out: () => {}, err: (l) => err.push(l), now: () => new Date('2026-11-30T10:00:00'), stdin: () => stdin });
  return { code, err: err.join('\n') };
}
const prePush = (dir: string, stdin: string) => cli(dir, stdin, 'hook', 'pre-push', 'origin');

/** Écrit chaque fichier (chemin → texte) et commite le tout sous `message`. */
function change(dir: string, files: Record<string, string>, message: string): string {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), text);
    git(dir, 'add', file);
  }
  commit(dir, message, '2026-11-30T10:00:00');
  return head(dir);
}

const GENERATED = 'plan:\n  path: .cadence/raf.yaml\n  generated: [frontend/public/nouveautes-data, frontend/public/plan-data/]\n';
/** Les fichiers du commit vécu : les Nouveautés et la copie publiée du plan, régénérées après le verdict. */
const REGENERATED = {
  'frontend/public/nouveautes-data/nouveautes.json': '{"entries":[1]}\n',
  'frontend/public/nouveautes-data/captures/L1.png': 'png\n',
  'frontend/public/plan-data/plan.json': '{"lots":[1]}\n',
};

/**
 * Plan natif, revue exigée, `plan.generated` déclaré (ou pas) ; L1 démarré, son code commité puis relu (`raf review`, verdict commité) : la base poussée
 * est le commit d'init, la plage emporte le code relu et ce qui suit.
 */
async function reviewedLot(config = GENERATED) {
  const dir = gitRepo();
  await cli(dir, '', 'init', '--no-hook');
  appendFileSync(join(dir, 'cadence.yaml'), `\n${config}`);
  await cli(dir, '', 'review', 'enable');
  await cli(dir, '', 'add', 'Bilan');
  await cli(dir, '', 'start', 'L1');
  git(dir, 'add', '-A');
  commit(dir, 'init', '2026-11-30T09:00:00');
  const base = head(dir);
  change(dir, { 'src/bilan.ts': 'export const x = 1;\n' }, 'feat(L1): bilan');
  expect((await cli(dir, '', 'review', 'L1', 'conforme')).code).toBe(0);
  git(dir, 'add', '-A');
  commit(dir, 'plan: L1 relu', '2026-11-30T10:00:00');
  return { dir, base };
}

describe('hook pre-push, revue : un commit de fichiers générés après le verdict n\'est pas un commit de lot sans revue (L974)', () => {
  it('le code relu seul, verdict posé après : le push passe (témoin)', async () => {
    const { dir, base } = await reviewedLot();
    const r = await prePush(dir, push(head(dir), base));
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
  });

  it('cas vécu (f880ddb, 87cfa8b) — nouveautes-data + plan-data seuls après le verdict, sujet qui cite le lot : le push passe', async () => {
    const { dir, base } = await reviewedLot();
    const a = change(dir, REGENERATED, 'docs(L1): Nouveautés et plan régénérés');
    const r = await prePush(dir, push(a, base));
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
  });

  it('commit mixte — les mêmes fichiers générés plus un fichier de code : refusé, le lot et le commit sont nommés', async () => {
    const { dir, base } = await reviewedLot();
    const a = change(dir, { ...REGENERATED, 'src/bilan.ts': 'export const x = 2;\n' }, 'docs(L1): Nouveautés et retouche');
    const r = await prePush(dir, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`L1 (${a.slice(0, 7)})`);
  });

  it('un seul fichier non généré suffit : une page à côté des dossiers générés (frontend/public/index.html) est refusée', async () => {
    const { dir, base } = await reviewedLot();
    const a = change(dir, { ...REGENERATED, 'frontend/public/index.html': '<p>\n' }, 'docs(L1): Nouveautés');
    const r = await prePush(dir, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`L1 (${a.slice(0, 7)})`);
  });

  it('un nom qui commence comme un dossier généré sans en être (frontend/public/plan-data-v2/) est refusé', async () => {
    const { dir, base } = await reviewedLot();
    const a = change(dir, { 'frontend/public/plan-data-v2/plan.json': '{}\n' }, 'docs(L1): plan');
    expect((await prePush(dir, push(a, base))).code).toBe(3);
  });

  it('commit de code seul après le verdict : refusé', async () => {
    const { dir, base } = await reviewedLot();
    const a = change(dir, { 'src/bilan.ts': 'export const x = 3;\n' }, 'fix(L1): bilan');
    const r = await prePush(dir, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`L1 (${a.slice(0, 7)})`);
  });

  it('sans plan.generated, le commit vécu reste refusé : la clé décide, pas le nom des dossiers', async () => {
    const { dir, base } = await reviewedLot('plan:\n  path: .cadence/raf.yaml\n');
    const a = change(dir, REGENERATED, 'docs(L1): Nouveautés et plan régénérés');
    expect((await prePush(dir, push(a, base))).code).toBe(3);
  });

  it('plan.generated lu au commit jugé : déclarer src/ dans l\'arbre courant seulement ne fait pas passer du code', async () => {
    const { dir, base } = await reviewedLot();
    const a = change(dir, { 'src/bilan.ts': 'export const x = 4;\n' }, 'fix(L1): bilan');
    appendFileSync(join(dir, 'cadence.yaml'), '');
    writeFileSync(join(dir, 'cadence.yaml'), git(dir, 'show', 'HEAD:cadence.yaml').replace('generated: [', 'generated: [src, '));
    expect((await prePush(dir, push(a, base))).code).toBe(3);
  });
});

describe('clé plan.generated de cadence.yaml (L974)', () => {
  const read = (yaml: string) => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cadence.yaml'), yaml);
    return () => readPlanConfig(join(dir, 'cadence.yaml'), dir);
  };

  it('accepte une liste de chemins (« / » final, « ./ » initial) ou un chemin seul', () => {
    expect(read('plan:\n  generated: [frontend/public/nouveautes-data/, ./frontend/public/plan-data]\n')).not.toThrow();
    expect(read('plan:\n  generated: public/news\n')).not.toThrow();
  });

  it('refuse un chemin hors du dépôt, la racine ou une valeur qui n\'est pas un chemin', () => {
    expect(read('plan:\n  generated: [../ailleurs]\n')).toThrow(/generated « \.\.\/ailleurs » est hors du dépôt/);
    expect(read('plan:\n  generated: [/abs]\n')).toThrow(/hors du dépôt/);
    expect(read('plan:\n  generated: [.]\n')).toThrow(/en est la racine/);
    expect(read('plan:\n  generated: [1]\n')).toThrow(/generated doit être une liste de chemins/);
  });
});

describe('hook pre-push, porte : la même définition (planSideAt) vaut pour l\'héritage du verdict de porte (L974)', () => {
  it('un commit de fichiers générés au-dessus d\'un sha à porte verte reprend son verdict ; plus un fichier de code, la porte est due', async () => {
    const dir = gitRepo();
    const base = change(dir, { 'cadence.yaml': `orchestrate:\n  test: "true"\n${GENERATED}`, 'src/a.ts': '0\n' }, 'init');
    const vert = change(dir, { 'src/a.ts': '1\n' }, 'feat: travail intégré');
    recordVerdict(dir, vert, 0, new Date('2026-11-30T10:00:00'));
    const genere = change(dir, REGENERATED, 'docs: Nouveautés régénérées');
    expect((await prePush(dir, push(genere, base))).code).toBe(0);
    const mixte = change(dir, { 'frontend/public/plan-data/plan.json': '{}\n', 'src/a.ts': '2\n' }, 'docs: plan et code');
    const r = await prePush(dir, push(mixte, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain('aucun verdict de la porte pour ce sha');
  });
});
