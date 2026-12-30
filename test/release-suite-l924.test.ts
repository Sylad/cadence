// L924 — cadence release --suite : la commande joue elle-même les étapes du lead (commit de version, tag, porte, éval enveloppée par
// scripts/eval-plugin.mjs, push, suivi du run, npm view, mise à jour du plugin), arrêtée au premier rouge, et reprend là où git la montre.
// git est joué pour de vrai (dépôt et remote nu temporaires) ; la porte, l'éval, gh, npm et claude sont simulés par l'exécutant du test.
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { releaseMarquee } from '../src/release/release.js';
import { run } from '../src/cli.js';
import { publicationEnCours } from '../src/repo/tenue.js';
import { commit, gitRepo, tempDir } from './helpers.js';

function depot(): string {
  const dir = gitRepo();
  const remote = tempDir();
  execFileSync('git', ['init', '-q', '--bare', remote]);
  execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: dir });
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'acme-tool', version: '1.2.3', scripts: { 'eval:plugin': 'claude plugin eval .' } }, null, 2) + '\n',
    'package-lock.json': JSON.stringify({ name: 'acme-tool', version: '1.2.3', lockfileVersion: 3, packages: { '': { name: 'acme-tool', version: '1.2.3' } } }, null, 2) + '\n',
    '.claude-plugin/plugin.json': JSON.stringify({ name: 'acme', version: '1.2.3' }, null, 2) + '\n',
    '.claude-plugin/marketplace.json': JSON.stringify({ name: 'mk', plugins: [{ name: 'acme', version: '1.2.3' }] }, null, 2) + '\n',
    'scripts/eval-plugin.mjs': '// enveloppe\n',
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- A thing (L7).\n\n## [1.2.3] - 2026-10-01\n\n### Fixed\n\n- Old.\n',
    'docs/whats-new.md': '# What\'s new\n\n## In two lines\n\n- **1.2.4**: a.\n- **1.2.3**: old.\n\n## Version by version\n\nIntro.\n\n**1.2.4**: long.\n\n**1.2.3**: old long.\n',
  };
  for (const [f, t] of Object.entries(files)) {
    mkdirSync(join(dir, f, '..'), { recursive: true });
    writeFileSync(join(dir, f), t);
  }
  execFileSync('git', ['add', '.'], { cwd: dir });
  commit(dir, 'chore: initial');
  return dir;
}

/** Le nom d'un appel : `verify --gate …` pour la porte (node bin/cadence.js), la commande entière sinon. */
const nom = (argv: string[]) => (argv[0] === process.execPath && basename(argv[1] ?? '') === 'cadence.js' ? argv.slice(2).join(' ')
  : argv[0] === process.execPath ? `node ${argv.slice(1).join(' ')}` : argv.join(' '));

/** git joué pour de vrai (sauf la commande git qu'une règle simule) ; le reste rend le code (et la sortie) que le test lui donne, 0 et rien par défaut. */
function executant(dir: string, regles: Record<string, { code?: number; sortie?: string }> = {}) {
  const appels: string[] = [];
  return {
    appels,
    attendre: () => undefined,
    lancer(argv: string[]) {
      const n = nom(argv);
      appels.push(n);
      const regle = Object.entries(regles).find(([k]) => n.startsWith(k))?.[1];
      if (argv[0] === 'git' && !regle) {
        const r = spawnSync('git', argv.slice(1), { cwd: dir, encoding: 'utf8' });
        return { code: r.status ?? 1, sortie: r.stdout };
      }
      const r = regle ?? {};
      return { code: r.code ?? 0, sortie: r.sortie ?? '' };
    },
  };
}

const VERT = { 'gh run list': { sortie: '4242\n' }, 'npm view': { sortie: '1.2.4\n' } };

function release(dir: string, rest: string[], x: ReturnType<typeof executant>, home?: string) {
  const out: string[] = [];
  const code = releaseMarquee({ rest, dryRun: false, suite: true, root: dir, today: '2026-10-26' as never, out: (l) => out.push(l), executant: x,
    ...(home ? { marque: { home, now: () => new Date() } } : {}) });
  return { code, out: out.join('\n') };
}

const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();

describe('L924 — cadence release --suite joue les étapes du lead', () => {
  it('prépare puis joue tout, dans l’ordre : l’éval passe par son enveloppe de rejeu, le run suivi est celui du tag', () => {
    const dir = depot();
    const home = tempDir();
    const x = executant(dir, VERT);
    const r = release(dir, ['patch'], x, home);
    expect(r.code, r.out).toBe(0);
    expect(x.appels.filter((a) => !a.startsWith('git add'))).toEqual([
      'git commit -m release: 1.2.4',
      'git tag v1.2.4',
      'verify --gate --sha HEAD',
      'node scripts/eval-plugin.mjs npm run eval:plugin -- --trust-plugin',
      'git push origin main v1.2.4',
      'gh run list --branch v1.2.4 --limit 1 --json databaseId --jq .[0].databaseId // empty',
      'gh run watch 4242 --exit-status',
      'npm view acme-tool version',
      'claude plugin marketplace update mk',
      'claude plugin update acme@mk',
    ]);
    expect(git(dir, 'log', '-1', '--format=%s')).toBe('release: 1.2.4');
    expect(git(dir, 'status', '--porcelain', '--untracked-files=no')).toBe('');
    expect(git(dir, 'ls-remote', '--tags', 'origin')).toContain('refs/tags/v1.2.4');
    expect(r.out).toContain('✓ publication 1.2.4 jouée ; reste à la main :');
    expect(r.out).toContain('/reload-plugins');
    expect(r.out).not.toContain('la commande n\'en joue aucune');
    // tag poussé : la publication ne tient plus le dépôt
    expect(publicationEnCours(home, dir, new Date())).toBeNull();
  });

  it('éval rouge : tag retiré, rien poussé, le commit reste ; --suite seul reprend au tag sans recopier aucune étape', () => {
    const dir = depot();
    const home = tempDir();
    const rouge = executant(dir, { ...VERT, 'node scripts/eval-plugin.mjs': { code: 1 } });
    const r = release(dir, ['patch'], rouge, home);
    expect(r.code).toBe(1);
    expect(r.out).toContain('✗ étape 4 rouge');
    expect(r.out).toContain('cadence release --suite reprend au tag');
    expect(rouge.appels.some((a) => a.startsWith('git push') || a.startsWith('gh '))).toBe(false);
    expect(git(dir, 'tag', '--list')).toBe('');
    expect(git(dir, 'log', '-1', '--format=%s')).toBe('release: 1.2.4');
    expect(publicationEnCours(home, dir, new Date())?.etape).toBe('suite arrêtée à l\'étape 4 (rouge)');

    const vert = executant(dir, VERT);
    const repris = release(dir, [], vert, home);
    expect(repris.code, repris.out).toBe(0);
    expect(repris.out).toContain('reprise de 1.2.4 au tag provisoire');
    expect(vert.appels.slice(0, 3)).toEqual(['git tag v1.2.4', 'verify --gate --sha HEAD', 'node scripts/eval-plugin.mjs npm run eval:plugin -- --trust-plugin']);
    expect(vert.appels.some((a) => a.startsWith('git commit'))).toBe(false);
  });

  it('porte rouge : tag retiré, pas d’éval (facturée)', () => {
    const dir = depot();
    const x = executant(dir, { verify: { code: 1 } });
    const r = release(dir, ['patch'], x);
    expect(r.code).toBe(1);
    expect(r.out).toContain('✗ étape 3 rouge : cadence verify --gate --sha HEAD : code 1');
    expect(x.appels.some((a) => a.includes('eval:plugin'))).toBe(false);
    expect(git(dir, 'tag', '--list')).toBe('');
  });

  it('run de publication rouge : le tag poussé reste ; la reprise repart du suivi du run', () => {
    const dir = depot();
    const r = release(dir, ['patch'], executant(dir, { ...VERT, 'gh run watch': { code: 1 } }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('le tag est poussé : ne pas le retirer');
    expect(git(dir, 'tag', '--list')).toBe('v1.2.4');

    const x = executant(dir, VERT);
    const repris = release(dir, [], x);
    expect(repris.code, repris.out).toBe(0);
    expect(repris.out).toContain('au suivi du run (tag poussé)');
    expect(x.appels[0]).toBe('gh run list --branch v1.2.4 --limit 1 --json databaseId --jq .[0].databaseId // empty');
    expect(x.appels.some((a) => a.includes('eval:plugin') || a.startsWith('verify'))).toBe(false);
  });

  it('release préparée sans --suite (formes à corriger à la main) : --suite seul commite exactement les fichiers de version', () => {
    const dir = depot();
    const out: string[] = [];
    expect(run(['release', 'patch'], { cwd: dir, env: { RAF_TODAY: '2026-10-26' }, out: (l) => out.push(l), err: () => undefined, now: () => new Date() })).toBe(0);
    expect(out.join('\n')).toContain('cadence release --suite les joue');
    const x = executant(dir, VERT);
    const r = release(dir, [], x);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('reprise de 1.2.4 au commit de version');
    expect(x.appels[0]).toBe('git add -- .claude-plugin/marketplace.json .claude-plugin/plugin.json CHANGELOG.md package-lock.json package.json');
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(
      ['.claude-plugin/marketplace.json', '.claude-plugin/plugin.json', 'CHANGELOG.md', 'package-lock.json', 'package.json']);
  });

  it('reprise refusée quand whats-new n’est pas prêt : rien n’est joué', () => {
    const dir = depot();
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'x'], { cwd: dir });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'acme-tool', version: '1.2.5' }, null, 2) + '\n');
    const x = executant(dir, VERT);
    const r = release(dir, [], x);
    expect(r.code).toBe(1);
    expect(r.out).toContain('suite non jouée');
    expect(x.appels).toEqual([]);
  });

  it('rien de préparé, ou --suite avec --dry-run : refus', () => {
    const dir = depot();
    expect(() => release(dir, [], executant(dir))).toThrow(/aucune release préparée à reprendre/);
    expect(() => releaseMarquee({ rest: ['patch'], dryRun: true, suite: true, root: dir, today: '2026-10-26' as never, out: () => undefined }))
      .toThrow(/--suite joue les étapes, --dry-run n'écrit rien/);
  });

  // Revue L924, point 1 : le conseil « un commit par-dessus » après une porte rouge doit mener à une reprise, pas à « aucune release préparée ».
  it('porte rouge puis correction commitée par-dessus : --suite reprend au tag, posé sur la correction', () => {
    const dir = depot();
    expect(release(dir, ['patch'], executant(dir, { verify: { code: 1 } })).out).toContain('un commit par-dessus');
    writeFileSync(join(dir, 'scripts/eval-plugin.mjs'), '// enveloppe corrigée\n');
    execFileSync('git', ['commit', '-q', '-am', 'fix: la porte'], { cwd: dir });
    const x = executant(dir, VERT);
    const r = release(dir, [], x);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('reprise de 1.2.4 au tag provisoire');
    expect(x.appels.slice(0, 2)).toEqual(['git tag v1.2.4', 'verify --gate --sha HEAD']);
    expect(x.appels.some((a) => a.startsWith('git commit'))).toBe(false);
    expect(git(dir, 'rev-list', '-n', '1', 'v1.2.4')).toBe(git(dir, 'rev-parse', 'HEAD'));
  });

  it('package.json à la version sans commit « release: » dans l’historique : toujours refusé', () => {
    const dir = depot();
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'acme-tool', version: '1.2.4' }, null, 2) + '\n');
    execFileSync('git', ['commit', '-q', '-am', 'chore: 1.2.4 à la main'], { cwd: dir });
    expect(() => release(dir, [], executant(dir, VERT))).toThrow(/aucune release préparée à reprendre/);
  });

  // Revue L924, point 2 : un push rouge ne rejoue ni la porte ni l'éval (facturée) à la reprise.
  it('push rouge : le tag reste sur HEAD, la reprise repart du push sans rejouer porte ni éval', () => {
    const dir = depot();
    const r = release(dir, ['patch'], executant(dir, { ...VERT, 'git push': { code: 1 } }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('✗ étape 5 rouge');
    expect(r.out).toContain('reprend au push sans les rejouer');
    expect(r.out).not.toContain('reprend où elle s\'est arrêtée');
    expect(git(dir, 'tag', '--list')).toBe('v1.2.4');
    expect(git(dir, 'ls-remote', '--tags', 'origin')).toBe('');

    const x = executant(dir, VERT);
    const repris = release(dir, [], x);
    expect(repris.code, repris.out).toBe(0);
    expect(repris.out).toContain('reprise de 1.2.4 au push (porte et éval vertes sur HEAD)');
    expect(x.appels[0]).toBe('git push origin main v1.2.4');
    expect(x.appels.some((a) => a.includes('eval:plugin') || a.startsWith('verify'))).toBe(false);
    expect(git(dir, 'ls-remote', '--tags', 'origin')).toContain('refs/tags/v1.2.4');
  });

  // Relecture L1305 : corrigée mais pas poussée, la release était refusée à la reprise par « CI de main absente ».
  it('porte rouge : le conseil fait pousser la correction et attendre sa CI avant la reprise, dans cet ordre', () => {
    const dir = depot();
    const r = release(dir, ['patch'], executant(dir, { ...VERT, 'verify': { code: 1 } }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/tag v1\.2\.4 retiré.*corriger \(un commit par-dessus.*pousser la branche sans le tag \(git push origin main\).*CI verte.*puis cadence release --suite reprend au tag/);
    writeFileSync(join(dir, 'scripts/eval-plugin.mjs'), '// corrigé\n');
    execFileSync('git', ['commit', '-qam', 'fix: x'], { cwd: dir });
    execFileSync('git', ['push', '-q', 'origin', 'main'], { cwd: dir });
    expect(git(dir, 'ls-remote', '--tags', 'origin')).toBe('');
    const repris = release(dir, [], executant(dir, VERT));
    expect(repris.code, repris.out).toBe(0);
    expect(repris.out).toContain('au tag provisoire');
  });

  it('tag posé sur HEAD sans porte ni éval vertes notées pour ce commit : la reprise rejoue la porte', () => {
    const dir = depot();
    release(dir, ['patch'], executant(dir, { ...VERT, 'git push': { code: 1 } }));
    // le commit vert est réécrit (amend) et le tag reposé dessus : la note verte ne vaut plus pour HEAD
    execFileSync('git', ['tag', '-d', 'v1.2.4'], { cwd: dir });
    execFileSync('git', ['commit', '-q', '--amend', '--allow-empty', '-m', 'release: 1.2.4 (réécrit)'], { cwd: dir });
    execFileSync('git', ['tag', 'v1.2.4'], { cwd: dir });
    const x = executant(dir, VERT);
    const r = release(dir, [], x);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('à la porte (tag posé sur HEAD)');
    expect(x.appels[0]).toBe('verify --gate --sha HEAD');
  });

  // Revue L924, point 3 : le commit de version de la reprise ne prend que les fichiers que la release écrit.
  it('reprise au commit : un fichier suivi sans rapport avec la release modifié est refusé, rien n’est joué', () => {
    const dir = depot();
    run(['release', 'patch'], { cwd: dir, env: { RAF_TODAY: '2026-10-26' }, out: () => undefined, err: () => undefined, now: () => new Date() });
    writeFileSync(join(dir, 'scripts/eval-plugin.mjs'), '// sans rapport\n');
    const x = executant(dir, VERT);
    expect(() => release(dir, [], x)).toThrow(/sans rapport avec la release : scripts\/eval-plugin\.mjs/);
    expect(x.appels).toEqual([]);
  });

  it('reprise au commit : un fragment au nom accentué retiré par la release entre dans le commit, chemin intact', () => {
    const dir = depot();
    mkdirSync(join(dir, 'changelog.d'));
    writeFileSync(join(dir, 'changelog.d', 'L8 é.md'), '### Fixed\n\n- Accent (L8).\n');
    execFileSync('git', ['add', '.'], { cwd: dir });
    commit(dir, 'chore: fragment');
    run(['release', 'patch'], { cwd: dir, env: { RAF_TODAY: '2026-10-26' }, out: () => undefined, err: () => undefined, now: () => new Date() });
    const x = executant(dir, VERT);
    const r = release(dir, [], x);
    expect(r.code, r.out).toBe(0);
    expect(x.appels[0]).toContain('changelog.d/L8 é.md');
    expect(git(dir, '-c', 'core.quotePath=false', 'show', '--name-only', '--format=', 'HEAD')).toContain('changelog.d/L8 é.md');
    expect(git(dir, 'status', '--porcelain', '--untracked-files=no')).toBe('');
  });

  it('reprise au commit sans aucun fichier de version modifié : refus clair, pas de git commit', () => {
    const dir = gitRepo();
    commit(dir, 'chore: vide');
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'acme-tool', version: '1.0.0' }) + '\n');
    const x = executant(dir, VERT);
    expect(() => release(dir, [], x)).toThrow(/aucun fichier de version à commiter/);
    expect(x.appels).toEqual([]);
  });

  // Revue L924, point 4 : un refus de la reprise est noté dans la marque de la publication ouverte.
  it('reprise refusée pendant une publication ouverte : le refus est sa dernière étape ; sans publication ouverte, aucune marque', () => {
    const dir = depot();
    const home = tempDir();
    release(dir, ['patch'], executant(dir, { ...VERT, 'git push': { code: 1 } }), home);
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'autre'], { cwd: dir });
    expect(() => release(dir, [], executant(dir, VERT), home)).toThrow(/n'est pas sur HEAD/);
    expect(publicationEnCours(home, dir, new Date())?.etape).toMatch(/^cadence release --suite refusé : .*n'est pas sur HEAD/);

    const autre = depot();
    const vide = tempDir();
    expect(() => release(autre, [], executant(autre), vide)).toThrow(/aucune release préparée/);
    expect(publicationEnCours(vide, autre, new Date())).toBeNull();
  });
});
