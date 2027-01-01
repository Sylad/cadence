// L1363, critères 2 et 5 et la preuve de la fiche : le juge isolé, dit et rejoué une fois quand il ne répond pas ; sa sentence inscrite, expiée, purgée.
// Le faux juge (test/fixtures/faux-juge.mjs) rend la sortie d'un vrai `claude -p` (test/fixtures/claude-result.sample.json) ; les états de run viennent de
// test/fixtures/run-etats-l795 (runs réels du 17 au 23-11, anonymisés), plus un run synthétique aux étapes datées à la minute.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { lireInquisition } from '../src/inquisition/inquisition-config.js';
import type { Faits } from '../src/inquisition/faits.js';
import { envDuJuge, juger, lirePassages } from '../src/inquisition/juge.js';
import type { LaunchOutcome } from '../src/session-claude/launch.js';
import { commit, tempDir } from './helpers.js';
import { cadence, etatsReels, fauxJuge, git, initGit, MAINTENANT, poserEtat, projet } from './inquisition-helpers.js';

const SENTENCE = {
  titre: 'La porte se rejoue à vide', faute: 'alpha:L900 : 90 min de porte', cause: 'porte', lots: ['alpha:L900'],
  peine: 'écrire la garde dans alpha/garde.txt', controle: 'test -f alpha/garde.txt',
};
const RIEN = { sentences: [], decisions: [] };
const t = (h: string) => `2026-11-24T${h}Z`;
let parent: string;
let home: string;

beforeEach(() => {
  parent = tempDir();
  home = tempDir();
  initGit(parent);
  writeFileSync(join(parent, 'cadence.yaml'), 'inquisition: on\n');
  writeFileSync(join(parent, '.gitignore'), 'alpha/\n.cadence-run/\n');
  git(parent, 'add', '.');
  commit(parent, 'chore: base');
  projet(parent, 'alpha', [{ id: 'L798', status: 'done' }, { id: 'L804', status: 'done' }, { id: 'L805', status: 'done' }, { id: 'L900', status: 'done' }]);
  etatsReels(parent);
  poserEtat(parent, 'alpha-20261124060000-1.json', {
    id: '20261124060000-1', repo: join(parent, 'alpha'), lot: 'L900', etat: 'integre', debut: t('06:00:00'),
    etapes: [{ nom: 'session', depuis: t('06:00:00') }, { nom: 'porte', depuis: t('06:40:00') }, { nom: 'revue', depuis: t('08:10:00') }, { nom: 'integration', depuis: t('08:25:00') }, { nom: 'fin', depuis: t('08:31:00') }],
    travail: [{ debut: t('06:00:00'), fin: t('08:31:00') }],
  }, t('08:31:00'));
});

const registre = () => JSON.parse(readFileSync(join(parent, '.cadence', 'inquisition.json'), 'utf8')) as { sentences: { id: string; etat: string; historique: { etat: string; par: string }[] }[] };

describe('la preuve (L1363) : faits, sentence inscrite, expiée, purgée', () => {
  it('le bilan ferme à la minute près, et la sentence du faux juge suit ses trois états', async () => {
    const env = { CADENCE_HOME: home };
    const faits = await cadence(['inquisition', 'faits'], { cwd: parent, env });
    expect(faits.code).toBe(0);
    expect(faits.out).toContain('alpha:L900 [done] 151 min (2 h 31 min) = porte 90 + session 40 + revue 15 + intégration 6 + non classé 0');
    const { lots } = JSON.parse((await cadence(['inquisition', 'faits', '--json'], { cwd: parent, env })).out) as Faits;
    expect(lots.map((l) => l.lot).sort()).toEqual(['L765', 'L798', 'L804', 'L805', 'L900']);
    for (const l of lots) {
      expect(l.causes.reduce((s, c) => s + c.minutes, 0)).toBe(l.minutes);
      expect(l.minutes).toBe(Math.round((Date.parse(l.fin) - Date.parse(l.debut)) / 60_000));
    }

    const juge = fauxJuge([{ structured: { sentences: [SENTENCE], decisions: [] } }, { structured: { sentences: [], decisions: [{ id: 'I-1', etat: 'purgée', motif: 'la garde est là' }] } }]);
    const avec = { ...env, ...juge.env };
    const j1 = await cadence(['inquisition', 'juger'], { cwd: parent, env: avec });
    expect(j1.err).toBe('');
    expect(j1.code).toBe(0);
    expect(registre().sentences).toMatchObject([{ id: 'I-1', etat: 'ouverte', ...SENTENCE }]);
    expect(git(parent, 'log', '-1', '--format=%s', '--name-only').split('\n').filter(Boolean)).toEqual(['chore(inquisition): jugement (I-1)', '.cadence/inquisition.json']);

    // la peine n'est pas faite : le contrôle rend 1, la sentence reste ouverte
    expect((await cadence(['inquisition', 'expier', 'I-1'], { cwd: parent, env })).out).toContain('I-1 reste ouverte (contrôle code 1)');
    expect(registre().sentences[0]!.etat).toBe('ouverte');

    writeFileSync(join(parent, 'alpha', 'garde.txt'), 'garde\n');
    expect((await cadence(['inquisition', 'expier', 'I-1'], { cwd: parent, env })).out).toContain('I-1 : ouverte → expiée (contrôle code 0)');
    expect(registre().sentences[0]!.etat).toBe('expiée');

    const j2 = await cadence(['inquisition', 'juger'], { cwd: parent, env: avec });
    expect(j2.out).toContain('I-1 : expiée → purgée (la garde est là)');
    expect(registre().sentences[0]!.historique.map((h) => [h.etat, h.par])).toEqual([['ouverte', 'juge'], ['expiée', 'controle'], ['purgée', 'juge']]);
    expect(git(parent, 'status', '--porcelain')).toBe('');
    expect(juge.appels()[0]!.contexte).toContain('alpha:L900 [done] 151 min');
    expect(juge.appels()[1]!.contexte).toContain('I-1 [expiée] La porte se rejoue à vide');
  });
});

describe('le juge est isolé (critère 2)', () => {
  /** Un compte claude d'essai dont le crochet de démarrage écrit un texte témoin. */
  function compteTemoin(): string {
    const compte = join(tempDir(), 'compte');
    mkdirSync(compte);
    writeFileSync(join(compte, 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo TEMOIN-DU-CROCHET' }] }] } }));
    return compte;
  }

  it('un crochet qui écrit un texte témoin : absent de la session du juge, présent dans la même session sans l\'isolement', async () => {
    const compte = compteTemoin(), juge = fauxJuge([{ structured: RIEN }, { structured: RIEN }]);
    expect((await cadence(['inquisition', 'juger'], { cwd: parent, env: { CADENCE_HOME: home, ...juge.env, CLAUDE_CONFIG_DIR: compte } })).code).toBe(0);
    const [appel] = juge.appels();
    expect(appel!.env.CLAUDE_CONFIG_DIR).toBe(compte);
    expect(appel!.contexte).toContain('<faits>');
    expect(appel!.contexte).not.toContain('TEMOIN-DU-CROCHET');
    // contre-épreuve : le même faux juge, sans les options d'isolement, reçoit le témoin ; l'essai du dessus verrait donc une fuite
    spawnSync(juge.env.CADENCE_CLAUDE_BIN!, ['-p'], { input: 'brief', env: { PATH: process.env.PATH, ...juge.env, CLAUDE_CONFIG_DIR: compte } });
    expect(juge.appels()[1]!.contexte).toContain('TEMOIN-DU-CROCHET');
  });

  it('session neuve, lecture seule, sans rien de la session qui lance', async () => {
    const juge = fauxJuge([{ structured: RIEN }, { structured: RIEN }]);
    const env = { CADENCE_HOME: home, ...juge.env, CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SESSION_ID: 'lead', CLAUDE_CODE_SSE_PORT: '1234' };
    await cadence(['inquisition', 'juger'], { cwd: parent, env });
    await cadence(['inquisition', 'juger'], { cwd: parent, env });
    const [a, b] = juge.appels(), valeur = (args: string[], nom: string) => args[args.indexOf(nom) + 1];
    expect(Object.keys(a!.env).filter((k) => k.startsWith('CLAUDE')).sort()).toEqual(['CLAUDE_CODE_DISABLE_AUTO_MEMORY']);
    expect(valeur(a!.args, '--session-id')).not.toBe(valeur(b!.args, '--session-id'));
    for (const non of ['--resume', '--continue', '--fork-session']) expect(a!.args).not.toContain(non);
    expect(valeur(a!.args, '--tools')).toBe('Read,Grep,Glob');
    expect(valeur(a!.args, '--setting-sources')).toBe('');
    expect(JSON.parse(valeur(a!.args, '--settings')!)).toMatchObject({ disableAllHooks: true, autoMemoryEnabled: false });
    for (const oui of ['--safe-mode', '--strict-mcp-config', '--no-session-persistence']) expect(a!.args).toContain(oui);
    expect(a!.cwd).toBe(parent);
  });

  it('garde le compte et le fournisseur, retire les accès à la production', () => {
    const e = envDuJuge({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/c', CLAUDE_CODE_OAUTH_TOKEN: 'x', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_MESSAGING_SOCKET: '/s', CLAUDECODE: '1', KUBECONFIG: '/prod' });
    expect(e).toMatchObject({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/c', CLAUDE_CODE_OAUTH_TOKEN: 'x', CLAUDE_CODE_USE_BEDROCK: '1' });
    expect(e).not.toHaveProperty('CLAUDE_CODE_MESSAGING_SOCKET');
    expect(e).not.toHaveProperty('CLAUDECODE');
    expect(e.KUBECONFIG).not.toBe('/prod');
  });

  it('revue (5) : le fournisseur gardé garde ses identifiants, ceux d\'un fournisseur non choisi sont retirés', () => {
    const cles = { AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b', AWS_SESSION_TOKEN: 'c', GOOGLE_APPLICATION_CREDENTIALS: '/g.json', GH_TOKEN: 'g' };
    expect(envDuJuge({ ...cles, CLAUDE_CODE_USE_BEDROCK: '1' })).toMatchObject({ AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b', AWS_SESSION_TOKEN: 'c' });
    expect(envDuJuge({ ...cles, CLAUDE_CODE_USE_BEDROCK: '1' })).not.toHaveProperty('GOOGLE_APPLICATION_CREDENTIALS');
    expect(envDuJuge({ ...cles, CLAUDE_CODE_USE_VERTEX: '1' })).toMatchObject({ GOOGLE_APPLICATION_CREDENTIALS: '/g.json' });
    expect(envDuJuge({ ...cles, CLAUDE_CODE_USE_VERTEX: '1' })).not.toHaveProperty('AWS_ACCESS_KEY_ID');
    for (const e of [envDuJuge(cles), envDuJuge({ ...cles, CLAUDE_CODE_USE_BEDROCK: '1' })]) expect(e).not.toHaveProperty('GH_TOKEN');
    expect(Object.keys(envDuJuge(cles)).filter((k) => k in cles)).toEqual([]);
  });
});

describe('un juge qui ne répond pas (critère 5)', () => {
  const lancer = async (reponses: object[]) => {
    const juge = fauxJuge(reponses), r = await cadence(['inquisition', 'juger'], { cwd: parent, env: { CADENCE_HOME: home, ...juge.env } });
    return { ...r, appels: juge.appels().length };
  };

  it.each([
    ['muet', { muet: true }, 'juge muet (code 0, sortie vide) ; rejoué une fois'],
    ['tué', { signal: 'SIGKILL' }, /juge tué \(code 137\).* ; rejoué une fois/],
    ['bavard sans format', { texte: 'Je ne sais pas.' }, /juge sans réponse exploitable \(code 0\).* ; rejoué une fois/],
    ['hors format', { structured: { sentences: [{ titre: 'x' }], decisions: [] } }, 'juge sans réponse exploitable : le format demandé n\'est pas suivi ; rejoué une fois'],
    ['en échec au démarrage', { code: 1, erreur: 'Not logged in' }, 'juge muet (code 1, sortie vide) : Not logged in ; rejoué une fois'],
  ])('%s : dit, rejoué une fois, et son second essai compte', async (_, faute, dit) => {
    const r = await lancer([faute, { structured: { sentences: [SENTENCE], decisions: [] } }]);
    expect(r.out).toMatch(dit instanceof RegExp ? dit : new RegExp(dit.replace(/[()]/g, '\\$&')));
    expect(r).toMatchObject({ code: 0, appels: 2 });
    expect(registre().sentences).toHaveLength(1);
    const [p] = lirePassages(home, parent);
    expect(p!.essais.map((e) => !!e.faute)).toEqual([true, false]);
  });

  it('deux fois muet : dit, code 1, rien d\'inscrit, pas de troisième essai, passage noté au coût inconnu', async () => {
    const r = await lancer([{ muet: true }, { muet: true }, { structured: { sentences: [SENTENCE], decisions: [] } }]);
    expect(r).toMatchObject({ code: 1, appels: 2 });
    expect(r.out).toContain('deux essais sans jugement, rien n\'est inscrit');
    expect(r.out).toContain('coût inconnu');
    expect(existsSync(join(parent, '.cadence', 'inquisition.json'))).toBe(false);
    expect(lirePassages(home, parent)).toMatchObject([{ rendu: false, essais: [{ cout: null }, { cout: null }] }]);
  });

  it('un exécutable absent est dit non lancé', async () => {
    const r = await cadence(['inquisition', 'juger'], { cwd: parent, env: { CADENCE_HOME: home, CADENCE_CLAUDE_BIN: join(parent, 'absent') } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/juge non lancé \(code 127\) : .*ENOENT.* ; rejoué une fois/);
  });

  it('un juge coupé au délai est dit coupé, pas tué ni muet', async () => {
    const dits: string[] = [], c = lireInquisition({ juge: { delaiMin: 7 } }, parent)!;
    const faits: Faits = { a: '', dossier: parent, depuis: '', lots: [], refus: [], repetes: [], demandes: [], code: [], erreurs: [] };
    const claude = (_: string[], o: { timeoutMs?: number }): Promise<LaunchOutcome> => { expect(o.timeoutMs).toBe(420_000); return Promise.resolve({ code: 143, stdout: '', stderr: '', timedOut: true }); };
    expect(await juger(c, faits, { claude: claude as never, home, env: {}, now: () => MAINTENANT, origine: 'main', declencheurs: [], dire: (l) => dits.push(l) })).toBe(false);
    expect(dits[0]).toBe('juge sans réponse après 7 min, coupé ; rejoué une fois');
  });

  it('le coût noté est celui que dit la session', async () => {
    expect((await lancer([{ structured: RIEN }])).out).toContain('coût 0.0630 $');
    expect(lirePassages(home, parent)).toMatchObject([{ rendu: true, origine: 'main', essais: [{ cout: 0.062957 }] }]);
  });
});
