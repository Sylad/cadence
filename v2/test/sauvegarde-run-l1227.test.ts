import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { coutEstime, tarifDe } from '../../scripts/cout-session.mjs';
import { apresArret, fragmentsEnveloppe, refSauvegarde, sauverTravail } from '../../scripts/sauvegarde-run.mjs';
import { lire } from '../src/session/claude.js';
import { dossierTemp } from './temp.js';

// L1227 (issue #89 du compte pro) : un run (Fable, L284, correction 6) tué au délai de 4 h sans commit, 196 lignes de correctif laissées non
// commitées, coût noté 0,00 $. Le travail est commité (wip, citant le lot) à T-15 min et avant SIGTERM, la ligne va au journal ; le coût
// d'une session tuée est estimé d'après les jetons de ses messages.

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
function depot(): string {
  const repo = join(dossierTemp('sauvegarde-'), 'projet');
  mkdirSync(repo);
  writeFileSync(join(repo, '.gitignore'), 'node_modules\n');
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'base');
  return repo;
}
const assistant = (id: string | undefined, model: string, u: Record<string, number>) =>
  JSON.stringify({ type: 'assistant', message: { ...(id ? { id } : {}), model, content: [{ type: 'text', text: 'x' }], usage: u } });
const M = 1_000_000;

describe('le coût d\'une session tuée, d\'après ses jetons (L1227)', () => {
  it('un modèle est reconnu exactement, avec date ou [1m], jamais par préfixe', () => {
    expect(tarifDe('claude-opus-5-5')).toEqual([4, 20, 0.2]);
    expect(tarifDe('claude-opus-5')).toEqual([5, 25, 0.5]); // pas le tarif d'opus-5-5
    expect(tarifDe('claude-fable-5-2[1m]')).toEqual([8, 40, 0.2]);
    expect(tarifDe('claude-haiku-4-5-20251001')).toEqual([1, 5, 0.1]);
    expect(tarifDe('claude-opus-5-5x')).toBeUndefined();
    expect(tarifDe('claude-opus')).toBeUndefined();
    expect(tarifDe(undefined)).toBeUndefined();
  });

  it('chaque message compte une fois (le dernier événement de son id), sous-agents compris ; entrée, cache et sortie au tarif', () => {
    const flux = [
      assistant('m1', 'claude-fable-5-2', { input_tokens: M, output_tokens: 10 }), // premier bloc : jetons partiels
      assistant('m1', 'claude-fable-5-2', { input_tokens: M, output_tokens: M, cache_read_input_tokens: M, cache_creation_input_tokens: M }),
      JSON.stringify({ type: 'assistant', parent_tool_use_id: 't', message: { id: 'm2', model: 'claude-haiku-4-5', usage: { output_tokens: M } } }),
    ].join('\n');
    const c = coutEstime(flux);
    expect(c.messages).toBe(2);
    expect(c.usd).toBeCloseTo(8 + 40 + 0.2 + 16 + 5, 6);
    expect(c.inconnus).toEqual([]);
  });

  it('deux messages sans id ne se confondent pas ; un modèle sans tarif est nommé, jamais compté comme un autre', () => {
    const flux = [assistant(undefined, 'claude-opus-5-5', { output_tokens: M }), assistant(undefined, 'claude-opus-5-5', { output_tokens: M }),
      assistant('z', 'claude-inconnu-9', { output_tokens: M })].join('\n');
    const c = coutEstime(flux);
    expect(c.usd).toBeCloseTo(40, 6);
    expect(c.inconnus).toEqual(['claude-inconnu-9']);
  });

  it('une session tuée avant son result n\'a plus un coût de 0 $ ; lire() dit que le coût est estimé', () => {
    const flux = [JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
      assistant('m1', 'claude-fable-5-2', { input_tokens: 1000, cache_read_input_tokens: 2 * M, output_tokens: 50_000 })].join('\n');
    const r = lire({ stdout: flux, code: 143, erreur: 'SIGTERM' });
    expect(r.cout).toBeCloseTo((1000 * 8 + 2 * M * 0.2 + 50_000 * 40) / M, 6);
    expect(r.cout).toBeGreaterThan(0);
    expect(r.estime).toEqual({ inconnus: [] });
    expect(r.diagnostic).toMatch(/^session arrêtée avant son result/);
  });

  it('un tour coupé après un result : son total, plus les messages venus après (jamais ceux d\'avant, déjà comptés)', () => {
    const flux = [assistant('m1', 'claude-opus-5-5', { output_tokens: M }),
      JSON.stringify({ type: 'result', subtype: 'success', session_id: 's1', result: 'fini', total_cost_usd: 20 }),
      assistant('m2', 'claude-opus-5-5', { output_tokens: M / 2 })].join('\n');
    const r = lire({ stdout: flux, code: 143, erreur: 'SIGTERM' });
    expect(r.cout).toBeCloseTo(20 + 10, 6);
    expect(r.estime).toEqual({ inconnus: [] });
    const fini = lire({ stdout: flux.split('\n').slice(0, 2).join('\n'), code: 0 });
    expect(fini.cout).toBe(20);
    expect(fini.estime).toBeUndefined(); // une session finie : le coût du result, rien d'estimé
  });
});

describe('le commit de sauvegarde (L1227)', () => {
  it('arbre propre : rien n\'est commité, et la ligne le dit', () => {
    const repo = depot(), head = git(repo, 'rev-parse', 'HEAD');
    const r = sauverTravail(repo, { lot: 'L284', moment: 'avant SIGTERM' });
    expect(r.etat).toBe('propre');
    expect(r.ligne).toBe('sauvegarde du travail (avant SIGTERM) : rien à sauver, l\'arbre est celui de HEAD');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('modifié, indexé, non suivi : tout va dans un commit wip(L284) sur HEAD, hors .gitignore ; l\'index est remis dessus', () => {
    const repo = depot(), avant = git(repo, 'rev-parse', 'HEAD');
    writeFileSync(join(repo, 'a.txt'), 'a modifié\n');
    writeFileSync(join(repo, 'indexe.txt'), 'i\n'); git(repo, 'add', 'indexe.txt');
    writeFileSync(join(repo, 'neuf.txt'), 'n\n');
    mkdirSync(join(repo, 'node_modules')); writeFileSync(join(repo, 'node_modules', 'x.js'), 'x');
    const r = sauverTravail(repo, { lot: 'L284', moment: 'avant SIGTERM' });
    expect(r.etat).toBe('commit');
    expect(r.ligne).toMatch(/^sauvegarde du travail \(avant SIGTERM\) : commit [0-9a-f]{12} sur HEAD \(3 fichier\(s\)\)$/);
    expect(git(repo, 'rev-parse', 'HEAD^')).toBe(avant);
    expect(git(repo, 'log', '-1', '--format=%s')).toBe('wip(L284): sauvegarde du travail non commité (avant SIGTERM, cadence run)');
    expect(git(repo, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(['a.txt', 'indexe.txt', 'neuf.txt']);
    expect(git(repo, 'status', '--porcelain')).toBe(''); // index et arbre égaux au commit : la suite du run voit un arbre propre
  });

  it('à T-15 min (branche: false) : le commit va sur la ref de sauvegarde ; HEAD et l\'index de la session ne bougent pas', () => {
    const repo = depot(), head = git(repo, 'rev-parse', 'HEAD');
    writeFileSync(join(repo, 'indexe.txt'), 'i\n'); git(repo, 'add', 'indexe.txt');
    writeFileSync(join(repo, 'neuf.txt'), 'n\n');
    const statut = git(repo, 'status', '--porcelain');
    const r = sauverTravail(repo, { lot: 'L284', moment: 'T-15 min', branche: false });
    expect(r.etat).toBe('commit');
    expect(r.ligne).toContain(`sur ${refSauvegarde('L284')} (2 fichier(s)), la branche de la session ne bouge pas`);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(repo, 'status', '--porcelain')).toBe(statut);
    expect(git(repo, 'rev-parse', `${refSauvegarde('L284')}^`)).toBe(head);
  });

  it('un rebase en cours : rien n\'est commité, la ligne dit pourquoi', () => {
    const repo = depot(), head = git(repo, 'rev-parse', 'HEAD');
    mkdirSync(join(git(repo, 'rev-parse', '--absolute-git-dir'), 'rebase-merge'));
    writeFileSync(join(repo, 'neuf.txt'), 'n\n');
    const r = sauverTravail(repo, { lot: 'L284', moment: 'avant SIGTERM' });
    expect(r.etat).toBe('refus');
    expect(r.ligne).toContain('un rebase est en cours');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('l\'index de la session pris (index.lock) : le commit est fait quand même, et la ligne dit que l\'index n\'est pas remis', () => {
    const repo = depot();
    writeFileSync(join(repo, 'neuf.txt'), 'n\n');
    const verrou = join(git(repo, 'rev-parse', '--absolute-git-dir'), 'index.lock');
    writeFileSync(verrou, '');
    const r = sauverTravail(repo, { lot: 'L284', moment: 'avant SIGTERM' });
    expect(r.etat).toBe('commit');
    expect(r.ligne).toMatch(/l'index n'est pas remis sur lui .* : git reset le fera$/);
    expect(git(repo, 'show', '--name-only', '--format=', 'HEAD')).toBe('neuf.txt');
    expect(existsSync(verrou)).toBe(true); // le verrou de la session n'est pas touché
  });

  it('un dépôt sans commit : la sauvegarde est le premier commit', () => {
    const repo = join(dossierTemp('sauvegarde-vide-'), 'p'); mkdirSync(repo); git(repo, 'init', '-q');
    writeFileSync(join(repo, 'f.txt'), 'f\n');
    const r = sauverTravail(repo, { lot: 'L1', moment: 'après l\'arrêt de la session' });
    expect(r.etat).toBe('commit');
    expect(git(repo, 'log', '--format=%s')).toBe('wip(L1): sauvegarde du travail non commité (après l\'arrêt de la session, cadence run)');
  });

  describe('la session commite pendant la sauvegarde (HEAD bouge entre la lecture et l\'écriture)', () => {
    // Un faux git, devant le vrai dans PATH : au premier commit-tree, il commite d'abord un autre fichier dans le dépôt, comme la session.
    function avecSessionConcurrente(repo: string, essais: number) {
      const bin = dossierTemp('faux-git-'), vrai = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim(), marque = join(bin, 'fait');
      writeFileSync(join(bin, 'git'), `#!/bin/bash\nif [ "$1" = commit-tree ] && [ ! -e ${marque} ]; then touch ${marque}; (cd ${repo} && echo s > session.txt && env -u GIT_INDEX_FILE ${vrai} add session.txt && env -u GIT_INDEX_FILE ${vrai} -c user.email=s@s -c user.name=s commit -qm 'commit de la session'); fi\nexec ${vrai} "$@"\n`);
      chmodSync(join(bin, 'git'), 0o755);
      const path = process.env.PATH;
      process.env.PATH = `${bin}:${path}`;
      try { return sauverTravail(repo, { lot: 'L284', moment: 'avant SIGTERM', essais }); } finally { process.env.PATH = path; }
    }

    it('le commit de la session n\'est pas écrasé : la sauvegarde est refaite par-dessus', () => {
      const repo = depot();
      writeFileSync(join(repo, 'a.txt'), 'travail\n');
      const r = avecSessionConcurrente(repo, 3);
      expect(r.etat).toBe('commit');
      expect(git(repo, 'log', '--format=%s').split('\n')).toEqual(['wip(L284): sauvegarde du travail non commité (avant SIGTERM, cadence run)', 'commit de la session', 'base']);
      expect(git(repo, 'show', 'HEAD:a.txt')).toBe('travail');
    });

    it('sans nouvel essai : rien n\'est écrit, la ligne le dit, et HEAD reste le commit de la session', () => {
      const repo = depot();
      writeFileSync(join(repo, 'a.txt'), 'travail\n');
      const r = avecSessionConcurrente(repo, 1);
      expect(r.etat).toBe('refus');
      expect(r.ligne).toContain('HEAD a bougé pendant la sauvegarde (1 essais), rien n\'est commité');
      expect(git(repo, 'log', '-1', '--format=%s')).toBe('commit de la session');
      expect(git(repo, 'status', '--porcelain', 'a.txt')).toBe('M a.txt');
    });
  });
});

describe('l\'enveloppe de la session commite à T-avantMs et avant SIGTERM, et le dit au journal (L1227)', { timeout: 60_000 }, () => {
  // L'exécuteur dans un vrai processus : sa sortie d'erreur est le journal (fd 3 de l'enveloppe).
  const TS = join(import.meta.dirname, 'fond', 'ts.mjs'), CLAUDE = pathToFileURL(join(import.meta.dirname, '..', 'src', 'session', 'claude.ts')).href;
  function lancer(repo: string, fauxClaude: string, delaiMs: number, avantMs: number) {
    const bin = join(dossierTemp('faux-claude-'), 'claude');
    writeFileSync(bin, `#!/bin/bash\n${fauxClaude}\n`); chmodSync(bin, 0o755);
    const code = `const { creerExecuteur } = await import(${JSON.stringify(CLAUDE)});
const r = creerExecuteur(${JSON.stringify(bin)}, ${delaiMs})([], { cwd: ${JSON.stringify(repo)}, env: process.env, sauvegarde: { lot: 'L284', avantMs: ${avantMs} } });
process.stdout.write(JSON.stringify(r));`;
    const debut = Date.now();
    const p = spawnSync(process.execPath, ['--import', TS, '--input-type=module', '-e', code], { cwd: repo, encoding: 'utf8', timeout: 50_000 });
    return { r: JSON.parse(p.stdout || '{}'), journal: p.stderr, duree: Date.now() - debut };
  }

  it('une session tuée au délai : wip sur la ref à T-avantMs, wip sur HEAD avant SIGTERM, deux lignes au journal', () => {
    const repo = depot(), base = git(repo, 'rev-parse', 'HEAD');
    // Le faux claude écrit avant T-avantMs, puis encore après, et ne finit jamais.
    const { r, journal } = lancer(repo, 'echo un > un.txt; sleep 2.5; echo deux > deux.txt; sleep 300', 4000, 2000);
    expect(r.delaiMs).toBe(4000);
    expect(journal).toMatch(/sauvegarde du travail \(T-2 s\) : commit [0-9a-f]{12} sur refs\/cadence\/sauvegardes\/L284 \(1 fichier\(s\)\)/);
    expect(journal).toMatch(/sauvegarde du travail \(avant SIGTERM\) : commit [0-9a-f]{12} sur HEAD \(2 fichier\(s\)\)/);
    expect(journal.indexOf('a reçu SIGTERM')).toBeLessThan(journal.indexOf('(avant SIGTERM) : commit'));
    expect(journal).toContain('sauvegarde du travail (après l\'arrêt de la session) : rien à sauver'); // la sauvegarde node, après celle du piège
    expect(git(repo, 'show', '--name-only', '--format=', refSauvegarde('L284'))).toBe('un.txt');
    expect(git(repo, 'log', '-1', '--format=%s')).toBe('wip(L284): sauvegarde du travail non commité (avant SIGTERM, cadence run)');
    expect(git(repo, 'rev-parse', 'HEAD^')).toBe(base);
    expect(git(repo, 'status', '--porcelain')).toBe('');
  });

  it('une session finie avant T-avantMs : aucun commit, ni pendant ni après (le minuteur meurt avec elle)', async () => {
    const repo = depot(), base = git(repo, 'rev-parse', 'HEAD');
    const { r, journal, duree } = lancer(repo, 'echo fait > fait.txt; echo \'{"type":"result"}\'', 4000, 2000);
    expect(r.code).toBe(0);
    expect(r.delaiMs).toBeUndefined();
    expect(duree).toBeLessThan(3500); // spawnSync n'attend pas le minuteur
    await new Promise((f) => setTimeout(f, 2500)); // au-delà de T-avantMs : un minuteur survivant aurait commité
    expect(journal).not.toContain('sauvegarde du travail');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(base);
    expect(spawnSync('git', ['rev-parse', '--verify', '-q', refSauvegarde('L284')], { cwd: repo }).status).not.toBe(0);
    expect(git(repo, 'status', '--porcelain')).toBe('?? fait.txt'); // le run, pas l'enveloppe, décide d'une session finie
  });
});

describe('après l\'arrêt, côté node : la sauvegarde de secours et le coût estimé (L1227)', () => {
  const flux = assistant('m1', 'claude-fable-5-2', { input_tokens: M });
  it('une session arrêtée au délai : commit sur HEAD et coût estimé, au journal', () => {
    const repo = depot();
    writeFileSync(join(repo, 'reste.txt'), 'x');
    const j = apresArret(repo, { lot: 'L284' }, { error: Object.assign(new Error('t'), { code: 'ETIMEDOUT' }), status: null, stdout: flux });
    expect(j).toMatch(/^sauvegarde du travail \(après l'arrêt de la session\) : commit [0-9a-f]{12} sur HEAD \(1 fichier\(s\)\)\n/);
    expect(j).toMatch(/coût de la session arrêtée, estimé d'après les jetons de 1 message\(s\) : 8(\.0+)? \$\n$/);
    expect(git(repo, 'log', '-1', '--format=%s')).toContain('wip(L284)');
  });
  it('une session tuée par SIGTERM (143) ou SIGINT (130) compte comme arrêtée ; une session finie, non', () => {
    const repo = depot();
    expect(apresArret(repo, { lot: 'L1' }, { status: 143 })).toContain('rien à sauver');
    expect(apresArret(repo, { lot: 'L1' }, { status: 130 })).toContain('rien à sauver');
    writeFileSync(join(repo, 'fini.txt'), 'x');
    expect(apresArret(repo, { lot: 'L1' }, { status: 0, stdout: flux })).toBe('');
    expect(apresArret(repo, { lot: 'L1' }, { status: 1 })).toBe('');
    expect(git(repo, 'status', '--porcelain')).toBe('?? fini.txt');
  });
  it('sans `sauvegarde` (le banc), ni morceau d\'enveloppe ni sauvegarde', () => {
    expect(fragmentsEnveloppe('/x', undefined, 4 * 3600_000)).toEqual({ sauver: '', minuteur: '' });
    expect(apresArret('/x', undefined, { status: 143 })).toBe('');
  });
  it('un délai plus court que avantMs : pas de minuteur, la sauvegarde avant SIGTERM reste', () => {
    const f = fragmentsEnveloppe('/x', { lot: 'L1', avantMs: 60_000 }, 30_000);
    expect(f.minuteur).toBe('');
    expect(f.sauver).toContain('avant SIGTERM');
  });
});
