// L1090 : A/B au banc d'une consigne courte de périmètre (« le changement minimal qui satisfait la demande, rien de non demandé »). Un bras
// `perimetre: true` de bras.yaml la reçoit après la demande et les connaissances, aiguillé ou non ; cadence run ne la donne pas. La taille du diff
// de chaque bras est mesurée après l'arrêt de ses processus et donnée par les rapports avec un total sur les seuls bancs où les deux bras sont mesurés
// sans échec. Revue de la passe précédente (non conforme) : bras en échec compté au total, bras.yaml relu à chaque banc, script hors de l'empreinte,
// diff faussé par un .gitattributes non commité, diff lu avant l'arrêt des processus, dossier sans .git lu dans le dépôt parent, erreur de bras.yaml avalée.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { chargerBras, lancerBras, type Mesure } from '../src/bench/bras.js';
import { bench, empreinte, empreinteArbres, passage } from '../src/bench/cli.js';
import { depotGit } from '../src/bench/bilan.js';
import { complet } from '../src/bench/complet.js';
import { nonCommite } from '../src/bench/refus-complet.js';
import { rapport, verdictSansJuge, BARRE_SPEC, type ResultatBanc } from '../src/bench/verdict.js';
import type { DefBras, Executeur } from '../src/session/claude.js';
import type { MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { rapportSequence, verdictSequence } from '../src/sequence/verdict.js';
import { executerRun } from '../src/run/run.js';
import { CONSIGNE_PERIMETRE, defPerimetre, lignesTailleDiff, tailleDiff, teteDe } from '../scripts/perimetre.mjs';
import { FICHIER_CONNAISSANCES } from '../../scripts/connaissances-run.mjs';
import { ioTest } from './cli.test.js';
import { commite, depot, fauxClaude, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const BRIEFS = join(import.meta.dirname, '..', 'briefs');
const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const g = (cwd: string, ...a: string[]) => execFileSync('git', [...ID, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ecrire = (d: string, f: string, x: string) => { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), x); };
const sortie = JSON.stringify({ type: 'result', subtype: 'success', session_id: 's1', total_cost_usd: 0, result: 'fait', modelUsage: {} });

describe('bras.yaml : la clé perimetre', () => {
  const bras = (entree: string) => { const r = dossierTemp('l1090-bras-'); writeFileSync(join(r, 'bras.yaml'), `a:\n  modele: opus\n  brief: b.md\n${entree}`); return r; };
  it('true pose la consigne ; absente, rien', () => {
    expect(chargerBras(bras('  perimetre: true\n')).a.perimetre).toBe(true);
    expect(chargerBras(bras('')).a.perimetre).toBeUndefined();
    expect('perimetre' in chargerBras(bras('')).a).toBe(false);
  });
  it.each([['oui', '"oui"'], ['false', 'false'], ['', 'null'], ['1', '1'], ['"true"', '"true"']])('perimetre: %s fait refuser bras.yaml, en nommant le bras et la valeur', (v, dit) => {
    expect(() => chargerBras(bras(`  perimetre: ${v}\n`))).toThrow(`bras « a » : perimetre: ${dit} refusé`);
  });
  it('defPerimetre seul : la clé présente à undefined est refusée aussi', () => {
    expect(() => defPerimetre('x', { perimetre: undefined })).toThrow('bras « x » : perimetre: null refusé');
    expect(defPerimetre('x', {})).toEqual({});
  });
});

/** Un banc d'une étape, avec ou sans connaissances dans le clone ; `clone` est un dépôt git à un commit. */
function bancTest(connaissances?: string): { b: Banc; clone: string } {
  const r = dossierTemp('l1090-banc-'), dir = join(r, 'bancs', '1-t'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'demande.md'), 'Corrige le classement.');
  const clone = join(r, 'runs', 'x', '1-t', 'c1'); mkdirSync(clone, { recursive: true });
  g(clone, 'init', '-q'); ecrire(clone, 'a.txt', 'a\nb\n');
  if (connaissances) ecrire(clone, FICHIER_CONNAISSANCES, connaissances);
  g(clone, 'add', '-A'); g(clone, 'commit', '-qm', 'base');
  const b: Banc = { id: '1-t', dir, secrets: join(r, 's'), projet: 't', source: '/s', base: 'abc1234', install: 'true', tests: 'true', visible: false, taille: 'fonction', frais: false, reponses: false };
  return { b, clone };
}
function lancer(d: DefBras, connaissances?: string, travail?: (cwd: string, env: NodeJS.ProcessEnv) => void): { prompt: string; m: Mesure; clone: string } {
  const { b, clone } = bancTest(connaissances), p: string[] = [];
  const exec: Executeur = (args, o) => { p.push(args[args.indexOf('-p') + 1]); travail?.(o.cwd, o.env); return { stdout: sortie, code: 0 }; };
  const m = lancerBras(b, d, clone, exec, () => new Date(), { pieces: [], racine: '' });
  return { prompt: p[0], m, clone };
}

describe('la consigne au brief du bras', () => {
  const A: DefBras = { nom: 'A', modele: 'opus', brief: join(BRIEFS, 'bras-A.md') };
  const aiguille: DefBras = { nom: 'cadence-run', modele: 'opus', brief: join(BRIEFS, 'bras-A.md'), aiguillage: true };
  it('perimetre: true la donne, juste après la demande ; sans la clé, rien ; l\'empreinte du bras change', () => {
    const avec = lancer({ ...A, perimetre: true }), sans = lancer(A);
    expect(avec.prompt).toContain(`Corrige le classement.\n\n${CONSIGNE_PERIMETRE}\n`);
    expect(sans.prompt).not.toContain(CONSIGNE_PERIMETRE);
    expect(sans.prompt).not.toContain('Périmètre');
    expect(avec.m.empreinte_bras).not.toBe(sans.m.empreinte_bras);
  });
  it('après les connaissances du projet, pas avant ; un bras aiguillé la garde (l\'aiguillage rend un autre bras)', () => {
    const piege = '- Les tests veulent TZ=UTC.';
    const { prompt } = lancer({ ...aiguille, connaissances: true, perimetre: true }, piege);
    const iDemande = prompt.indexOf('Corrige le classement.'), iSavoir = prompt.indexOf(piege), iConsigne = prompt.indexOf(CONSIGNE_PERIMETRE);
    expect(iDemande).toBeGreaterThanOrEqual(0);
    expect(iSavoir).toBeGreaterThan(iDemande);
    expect(iConsigne).toBeGreaterThan(iSavoir);
    expect(lancer(aiguille, piege).prompt).not.toContain(CONSIGNE_PERIMETRE);
  });
  it('cadence run ne la donne jamais ; v2/src/run n\'importe pas perimetre.mjs', () => {
    const repo = depot(), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [], o = io();
    executerRun({ repo, demande: 'Crée fait.txt', registre: 'humaine', exec: fauxClaude([commite('fait.txt')], appels), out: o.out });
    expect(appels.length).toBeGreaterThan(0);
    for (const a of appels) expect(a.args.join('\n')).not.toContain(CONSIGNE_PERIMETRE);
    const run = join(import.meta.dirname, '..', 'src', 'run');
    for (const f of readdirSync(run)) expect(readFileSync(join(run, f), 'utf8'), f).not.toMatch(/perimetre/);
  });
});

describe('tailleDiff : commits du bras, base..HEAD', () => {
  const clone = () => { const d = dossierTemp('l1090-diff-'); g(d, 'init', '-q'); ecrire(d, 'f.txt', 'a\nb\n'); ecrire(d, 'b.bin', 'x\0y'); g(d, 'add', '-A'); g(d, 'commit', '-qm', 'base'); return { d, base: g(d, 'rev-parse', 'HEAD') }; };
  const modifier = (d: string) => { ecrire(d, 'f.txt', 'a\nc\n'); g(d, 'commit', '-qam', 'bras'); };

  it('une ligne changée : +1 −1, un fichier ; head = HEAD du clone ; le travail non commité ne compte pas', () => {
    const { d, base } = clone(); modifier(d); ecrire(d, 'brouillon.txt', '1\n2\n3\n');
    expect(tailleDiff(d, base)).toEqual({ head: g(d, 'rev-parse', 'HEAD'), fichiers: 1, ajoutees: 1, retirees: 0 + 1, binaires: 0 });
  });
  it('rien commité : zéro partout (pas une erreur)', () => {
    const { d, base } = clone();
    expect(tailleDiff(d, base)).toEqual({ head: base, fichiers: 0, ajoutees: 0, retirees: 0, binaires: 0 });
  });
  it('un vrai binaire compte un fichier binaire, sans ligne', () => {
    const { d, base } = clone(); ecrire(d, 'b.bin', 'x\0z\0w'); g(d, 'commit', '-qam', 'bin');
    expect(tailleDiff(d, base)).toMatchObject({ fichiers: 1, ajoutees: 0, retirees: 0, binaires: 1 });
  });
  it.each([
    ['.gitattributes non commité', (d: string) => ecrire(d, '.gitattributes', '*.txt -diff\n')],
    ['.git/info/attributes', (d: string) => ecrire(d, '.git/info/attributes', '*.txt -diff\n')],
    ['diff externe et textconv de la config du clone', (d: string) => { g(d, 'config', 'diff.external', 'false'); ecrire(d, '.git/info/attributes', '*.txt diff=x\n'); g(d, 'config', 'diff.x.textconv', 'wc -c'); }],
  ])('%s ne change pas le compte : la même modification reste +1 −1, texte', (_n, poser) => {
    const { d, base } = clone(); modifier(d); poser(d);
    expect(tailleDiff(d, base)).toMatchObject({ fichiers: 1, ajoutees: 1, retirees: 1, binaires: 0 });
  });
  it('un .gitattributes commité par le bras compte comme un fichier, et ne cache pas le reste', () => {
    const { d, base } = clone(); ecrire(d, 'f.txt', 'a\nc\n'); ecrire(d, '.gitattributes', '*.txt -diff\n'); g(d, 'add', '-A'); g(d, 'commit', '-qm', 'bras');
    expect(tailleDiff(d, base)).toMatchObject({ fichiers: 2, ajoutees: 2, retirees: 1, binaires: 0 });
  });
  it('objets empaquetés (gc) : même compte', () => {
    const { d, base } = clone(); modifier(d); g(d, 'gc', '-q');
    expect(tailleDiff(d, base)).toMatchObject({ fichiers: 1, ajoutees: 1, retirees: 1 });
  });
  it('un renommage avec une ligne changée compte une ligne, pas le fichier entier ; une réécriture complète compte tout', () => {
    const lignes = Array.from({ length: 40 }, (_, i) => `ligne ${i}`).join('\n') + '\n';
    const { d } = clone(); ecrire(d, 'long.txt', lignes); g(d, 'add', '-A'); g(d, 'commit', '-qm', 'long'); const base = g(d, 'rev-parse', 'HEAD');
    g(d, 'mv', 'long.txt', 'neuf.txt'); ecrire(d, 'neuf.txt', lignes.replace('ligne 3\n', 'ligne trois\n')); g(d, 'add', '-A'); g(d, 'commit', '-qm', 'renomme');
    expect(tailleDiff(d, base)).toMatchObject({ fichiers: 1, ajoutees: 1, retirees: 1 });
    ecrire(d, 'neuf.txt', lignes.replaceAll('ligne', 'LIGNE')); g(d, 'commit', '-qam', 'réécrit');
    expect(tailleDiff(d, base)).toMatchObject({ ajoutees: 40, retirees: 40 });
  });
  it('un dossier sans .git sous un dépôt parent est illisible, jamais un diff vide du parent', () => {
    const { d } = clone(); const sous = join(d, 'sous'); mkdirSync(sous);
    const t = tailleDiff(sous, g(d, 'rev-parse', 'HEAD'));
    expect(t).toEqual({ erreur: expect.stringContaining(`diff illisible dans ${sous} : pas la racine d'un dépôt git`) });
    expect(teteDe(join(d, 'absent'))).toBe('');
    expect(tailleDiff(join(d, 'absent'), 'HEAD')).toEqual({ erreur: expect.stringContaining('diff illisible') });
  });
  it('base inconnue ou absente : illisible', () => {
    const { d } = clone();
    expect(tailleDiff(d, '')).toEqual({ erreur: expect.stringContaining('base inconnue') });
    expect(tailleDiff(d, '0'.repeat(40))).toEqual({ erreur: expect.stringContaining('diff illisible') });
  });
  it('un modèle de dépôt de l\'utilisateur (init.templateDir, avec info/attributes) ne change pas le compte', () => { // revue du 11-12 (Codex)
    const { d, base } = clone(); modifier(d);
    const home = dossierTemp('l1090-home-'); ecrire(home, 'modele/info/attributes', '*.txt -diff\n'); ecrire(home, '.gitconfig', `[init]\n\ttemplateDir = ${join(home, 'modele')}\n`);
    const avant = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL };
    // GIT_CONFIG_GLOBAL l'emporte sur le ~/.gitconfig du test : la release le pose pour rejouer la CI (L1264)
    process.env.HOME = home; delete process.env.XDG_CONFIG_HOME; delete process.env.GIT_CONFIG_GLOBAL;
    try {
      const temoin = join(dossierTemp('l1090-temoin-'), 'nu'); execFileSync('git', ['init', '-q', '--bare', temoin]);
      expect(existsSync(join(temoin, 'info', 'attributes'))).toBe(true); // le modèle est bien pris par un `git init` ordinaire
      expect(tailleDiff(d, base)).toMatchObject({ fichiers: 1, ajoutees: 1, retirees: 1, binaires: 0 });
    } finally { for (const [k, v] of Object.entries(avant)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });
  it('GIT_DIR hérité (hook de commit) ne fait pas lire un autre dépôt', () => {
    const { d, base } = clone(); modifier(d); const autre = clone().d, head = g(d, 'rev-parse', 'HEAD');
    const avant = process.env.GIT_DIR; process.env.GIT_DIR = join(autre, '.git');
    try { expect(tailleDiff(d, base)).toEqual({ head, fichiers: 1, ajoutees: 1, retirees: 1, binaires: 0 }); }
    finally { if (avant === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = avant; }
  });
});

describe('lancerBras mesure le diff après l\'arrêt des processus du bras', { timeout: 30_000 }, () => {
  const pids: number[] = [];
  afterEach(() => { for (const p of pids.splice(0)) try { process.kill(p, 'SIGKILL'); } catch { /* fini */ } });
  const A: DefBras = { nom: 'A', modele: 'opus', brief: join(BRIEFS, 'bras-A.md') };

  it('un commit fait par un processus détaché pendant son arrêt est dans la mesure : head = le HEAD que liront les juges', () => {
    const { m, clone } = lancer(A, undefined, (cwd, env) => {
      ecrire(cwd, 'a.txt', 'a\nB\n'); g(cwd, 'commit', '-qam', 'bras');
      // Le trap posé, le processus le dit (PRET, hors du clone) : un SIGTERM reçu avant le trap le tuerait sans commit, sous charge (porte du 17-12).
      const pret = join(dossierTemp('l1090-pret-'), 'pret');
      const tard = `trap 'printf "1\\n2\\n" > tard.txt; git -c user.email=t@t -c user.name=t add tard.txt; git -c user.email=t@t -c user.name=t commit -qm tard; exit 0' TERM; : > "$PRET"; while :; do sleep 0.1; done`;
      pids.push(Number(execFileSync('bash', ['-c', `setsid bash -c '${tard.replaceAll("'", "'\\''")}' >/dev/null 2>&1 </dev/null & echo $!`], { cwd, env: { ...env, PRET: pret }, encoding: 'utf8' }).trim()));
      for (const fin = Date.now() + 20_000; !existsSync(pret) && Date.now() < fin;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      expect(existsSync(pret)).toBe(true);
    });
    expect(m.processus?.[0]).toMatch(/arrêtés/);
    expect(g(clone, 'log', '-1', '--format=%s')).toBe('tard');
    expect(m.diff).toEqual({ head: g(clone, 'rev-parse', 'HEAD'), fichiers: 2, ajoutees: 3, retirees: 1, binaires: 0 });
  });
  it('un bras en échec garde son diff mesuré ; un clone qui n\'est pas un dépôt rend une erreur, pas un zéro', () => {
    const { b, clone } = bancTest();
    const m = lancerBras(b, A, clone, (_a, o) => { ecrire(o.cwd, 'x.txt', 'x\n'); g(o.cwd, 'add', '-A'); g(o.cwd, 'commit', '-qm', 'x'); return { stdout: 'pas du json', code: 1 }; });
    expect(m.echec).not.toBeNull();
    expect(m.diff).toMatchObject({ fichiers: 1, ajoutees: 1, retirees: 0 });
    const nu = join(dossierTemp('l1090-nu-'), 'c1'); mkdirSync(nu); // réglages du bras écrits à côté du clone
    expect(lancerBras(b, A, nu, () => ({ stdout: sortie, code: 0 })).diff).toEqual({ erreur: expect.stringContaining('diff illisible') });
  });
});

const ok = (ajoutees: number, retirees: number, fichiers = 1) => ({ echec: null, diff: { head: 'h', fichiers, ajoutees, retirees, binaires: 0 } });
describe('lignesTailleDiff : le total ne compte que les bancs où les deux bras sont mesurés sans échec', () => {
  it('deux bancs sains : sommes et rapport des lignes', () => {
    const l = lignesTailleDiff([{ libelle: '1-t', ref: ok(10, 2), cand: ok(4, 2) }, { libelle: '3-t', ref: ok(20, 8, 2), cand: ok(5, 1) }], 'A', 'P');
    expect(l).toContain('| 1-t | +10 −2 (1 fichier) | +4 −2 (1 fichier) |');
    expect(l).toContain('Total sur 2 bancs où les deux bras sont mesurés sans échec (1-t, 3-t) : A +30 −10 (3 fichiers) · P +9 −3 (2 fichiers) ; lignes P/A : 0,30×');
    expect(l.join('\n')).not.toContain('Hors total');
  });
  it.each([['candidat', 'P'], ['référence', 'A']])('le %s en échec : son diff reste dans sa ligne, le banc sort du total des DEUX bras, cause nommée', (_n, qui) => {
    const echoue = { echec: 'délai dépassé', diff: ok(0, 0).diff };
    const l = lignesTailleDiff([{ libelle: '1-t', ref: ok(10, 2), cand: ok(4, 2) },
      { libelle: '2-t', ref: qui === 'A' ? echoue : ok(300, 0), cand: qui === 'P' ? echoue : ok(300, 0) }], 'A', 'P');
    expect(l).toContain('Total sur 1 banc où les deux bras sont mesurés sans échec (1-t) : A +10 −2 (1 fichier) · P +4 −2 (1 fichier) ; lignes P/A : 0,50×');
    expect(l).toContain(`- 2-t : ${qui} en échec (délai dépassé)`);
    expect(l.find((x) => x.startsWith('| 2-t |'))).toContain('+0 −0 (1 fichier), hors total : en échec (délai dépassé)');
  });
  it('diff illisible ou absent, bras non joué : hors total aussi', () => {
    const l = lignesTailleDiff([{ libelle: '1-t', ref: ok(1, 1), cand: { echec: null, diff: { erreur: 'diff illisible dans /c : x' } } },
      { libelle: '3-t', ref: ok(1, 1), cand: { echec: null } }, { libelle: '7-t', ref: ok(1, 1) }], 'A', 'P');
    expect(l).toContain('Total : aucun banc où les deux bras sont mesurés sans échec');
    expect(l).toEqual(expect.arrayContaining(['- 1-t : P diff illisible dans /c : x', '- 3-t : P diff non mesuré', '- 7-t : P non joué']));
  });
  it('aucune mesure de diff (rapport d\'avant L1090) : aucune section ; référence à zéro ligne : rapport « – »', () => {
    expect(lignesTailleDiff([{ libelle: '1-t', ref: { echec: null }, cand: { echec: null } }], 'A', 'P')).toEqual([]);
    expect(lignesTailleDiff([{ libelle: '1-t', ref: ok(0, 0, 0), cand: ok(3, 0) }], 'A', 'P').join('\n')).toContain('lignes P/A : –');
  });
});

describe('rapports : la section Taille du diff', () => {
  const mesure = (bras: string, banc: string, d: ReturnType<typeof ok>): Mesure => ({ bras, banc, debut: '', fin: '', duree_s: 10, tokens: 1, cout_usd: 0, questions: 0, questions_texte: [], sessions: [], ...d });
  it('rapport de banc', () => {
    const res: ResultatBanc[] = [{ banc: '1-t', taille: 'fonction', visible: false, reponses: false, frais: false, jugement: null, fuites: { A: [], P: [] },
      mesures: { A: mesure('A', '1-t', ok(8, 2)), P: mesure('P', '1-t', ok(3, 1)) } }];
    const md = rapport(res, 'A', 'P', verdictSansJuge(res, 'A', 'P', BARRE_SPEC), { date: 'd', empreinte: 'e' });
    expect(md).toContain('## Taille du diff (L1090)');
    expect(md).toContain('Total sur 1 banc où les deux bras sont mesurés sans échec (1-t) : A +8 −2 (1 fichier) · P +3 −1 (1 fichier) ; lignes P/A : 0,40×');
  });
  const etape = (k: number, d: ReturnType<typeof ok> | { echec: string; diff: ReturnType<typeof ok>['diff'] }, erreurs: Partial<MesureEtape> = {}): MesureEtape => ({ k, portee_suite: 'tout', fuites: [], fuites_a_verifier: [],
    suite_en_erreur: null, mesure_en_erreur: null, mesure: mesure('x', 's', d as ReturnType<typeof ok>), ...erreurs });
  const sequence = (A: MesureEtape[], P: MesureEtape[]): string => {
    const r: ResultatSequence = { run: 'r1', sequence: 's', clones: {}, base: {}, jugement: null, etapes: { A, P } };
    return rapportSequence(r, 'A', 'P', verdictSequence(r, 'A', 'P'), { date: 'd', empreinte: 'e' });
  };
  it('rapport de séquence : une ligne par étape, l\'étape où un bras a échoué hors total', () => {
    const md = sequence([etape(1, ok(5, 1)), etape(2, ok(7, 0))], [etape(1, ok(2, 1)), etape(2, { echec: 'question ouverte', diff: ok(1, 0).diff })]);
    expect(md).toContain('| étape 1 | +5 −1 (1 fichier) | +2 −1 (1 fichier) |');
    expect(md).toContain('Total sur 1 banc où les deux bras sont mesurés sans échec (étape 1) : A +5 −1 (1 fichier) · P +2 −1 (1 fichier)');
    expect(md).toContain('- étape 2 : P en échec (question ouverte)');
  });
  // Revue du 11-12 (majeur) : la séquence continue avec le code tel quel ; le travail de l'étape en échec passe dans la suivante.
  it.each([['candidat', 'P'], ['référence', 'A']])('le %s échoue à l\'étape 2 : les étapes 3 et 4 sortent du total des DEUX bras, l\'étape 1 reste', (_n, qui) => {
    const sain = [etape(1, ok(5, 1)), etape(2, ok(7, 0)), etape(3, ok(9, 0)), etape(4, ok(1, 1))];
    const rate = [etape(1, ok(2, 1)), etape(2, { echec: 'travail non commité', diff: ok(0, 0, 0).diff }), etape(3, ok(40, 0)), etape(4, ok(3, 0))];
    const md = qui === 'P' ? sequence(sain, rate) : sequence(rate, sain), autre = qui === 'P' ? 'A' : 'P';
    expect(md).toMatch(new RegExp(`Total sur 1 banc où les deux bras sont mesurés sans échec \\(étape 1\\) : A \\+${qui === 'P' ? '5 −1' : '2 −1'} `));
    expect(md).toContain(`- étape 2 : ${qui} en échec (travail non commité)`);
    for (const k of [3, 4]) expect(md).toContain(`- étape ${k} : ${qui} suit son échec de l'étape 2 (le travail de cette étape a pu passer dans celle-ci)`);
    expect(md).not.toContain(`${autre} suit son échec`);
    expect(md.split('\n').find((l) => l.startsWith('| étape 3 |'))).toContain('+40 −0 (1 fichier), hors total : suit son échec de l\'étape 2');
    expect(md).toContain('Hors total (3 bancs, pour les deux bras) :');
  });
  it('un échec à la dernière étape ne sort que cette étape ; deux échecs : la cause nomme le premier', () => {
    const md = sequence([etape(1, ok(5, 1)), etape(2, ok(7, 0))], [etape(1, ok(2, 1)), etape(2, { echec: 'délai dépassé', diff: ok(1, 0).diff })]);
    expect(md).toContain('(étape 1) : A +5 −1');
    expect(md).not.toContain('suit son échec');
    const e = { echec: 'délai dépassé', diff: ok(1, 0).diff };
    const deux = sequence([etape(1, ok(5, 1)), etape(2, ok(7, 0)), etape(3, ok(7, 0)), etape(4, ok(7, 0))], [etape(1, ok(2, 1)), etape(2, e), etape(3, e), etape(4, ok(1, 0))]);
    expect(deux).toContain('- étape 3 : P en échec (délai dépassé)');
    expect(deux).toContain('- étape 4 : P suit son échec de l\'étape 2 ');
  });
  // Revue du 11-12 (Codex) : une suite ou une mesure en erreur n'est pas « sans échec ».
  it.each([['suite_en_erreur', 'suite en erreur (délai de la suite dépassé)', { suite_en_erreur: 'délai de la suite dépassé' }],
    ['mesure_en_erreur', 'mesure en erreur (build : npm introuvable)', { mesure_en_erreur: 'build : npm introuvable' }]] as const)('%s à l\'étape 2 : elle sort du total, pas l\'étape 3', (_n, cause, erreurs) => {
    const md = sequence([etape(1, ok(100, 0)), etape(2, ok(100, 0)), etape(3, ok(10, 0))], [etape(1, ok(5, 0)), etape(2, ok(5, 0), erreurs), etape(3, ok(4, 0))]);
    expect(md).toContain('Total sur 2 bancs où les deux bras sont mesurés sans échec (étape 1, étape 3) : A +110 −0 (2 fichiers) · P +9 −0 (2 fichiers) ; lignes P/A : 0,08×');
    expect(md).toContain(`- étape 2 : P ${cause}`);
    expect(md.split('\n').find((l) => l.startsWith('| étape 2 |'))).toContain(`+5 −0 (1 fichier), hors total : ${cause}`);
  });
  it('sans erreur de suite ni de mesure (null ou champ absent, rapport ancien), l\'étape compte', () => {
    const vieux = etape(2, ok(5, 0)); delete (vieux as Partial<MesureEtape>).suite_en_erreur; delete (vieux as Partial<MesureEtape>).mesure_en_erreur;
    expect(sequence([etape(1, ok(1, 0)), etape(2, ok(1, 0))], [etape(1, ok(5, 0)), vieux])).toContain('Total sur 2 bancs');
  });
});

describe('passage : bras.yaml lu une fois ; un bras en échec hors du total', { timeout: 60_000 }, () => {
  const racine = () => {
    const r = dossierTemp('l1090-passage-');
    mkdirSync(join(r, 'bancs', '1-t'), { recursive: true }); mkdirSync(join(r, 'secrets', '1-t'), { recursive: true });
    writeFileSync(join(r, 'bancs', '1-t', 'banc.yaml'), 'projet: p\nsource: /s\nbase: HEAD\ninstall: "true"\ntests: "true"\ntaille: fonction\n');
    writeFileSync(join(r, 'bancs', '1-t', 'demande.md'), 'Corrige le classement.');
    writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${join(BRIEFS, 'bras-A.md')}\nP:\n  modele: sonnet\n  brief: ${join(BRIEFS, 'bras-A.md')}\n  perimetre: true\n`);
    return r;
  };
  const prep = (_b: unknown, cible: string) => { mkdirSync(cible, { recursive: true }); g(cible, 'init', '-q', '-b', 'main'); g(cible, 'commit', '-q', '--allow-empty', '-m', 'base'); return { testsBase: 0 }; };
  type Appel = { modele: string; prompt: string };
  const faux = (r: string, appels: Appel[], echecCandidat = (_n: number) => false): Executeur => (args, o) => {
    if (!existsSync(join(o.cwd, '.git'))) return { stdout: sortie, code: 0 };
    const modele = args[args.indexOf('--model') + 1], n = appels.filter((a) => a.modele === modele).length + 1;
    appels.push({ modele, prompt: args[args.indexOf('-p') + 1] });
    if (modele === 'sonnet' && n === 1) writeFileSync(join(r, 'bras.yaml'), readFileSync(join(r, 'bras.yaml'), 'utf8').replace('  perimetre: true\n', '')); // changé pendant le passage
    ecrire(o.cwd, 'src/x.ts', modele === 'opus' ? '1\n2\n3\n4\n' : '1\n'); g(o.cwd, 'add', '-A'); g(o.cwd, 'commit', '-qm', 'bras');
    return modele === 'sonnet' && echecCandidat(n) ? { stdout: 'coupé', code: 1 } : { stdout: sortie, code: 0 };
  };
  const jouer = async (r: string, exec: Executeur) => passage({ racine: r, ref: 'A', cand: 'P', hebdo: false, juge: 'opus', niveau: 'mecanique', repetitions: 2, exec, prep: prep as never,
    maintenant: new Date('2026-12-11T10:00:00Z'), empreinte: 'e1', home: r, out: () => {} });
  const rapportMd = (r: string) => readFileSync(join(r, 'rapports', readdirSync(join(r, 'rapports')).find((f) => f.endsWith('.md'))!), 'utf8');

  it('bras.yaml changé après le premier banc : la seconde répétition joue le bras lu au départ (consigne gardée)', async () => {
    const r = racine(), appels: Appel[] = [];
    await jouer(r, faux(r, appels));
    const cand = appels.filter((a) => a.modele === 'sonnet');
    expect(cand).toHaveLength(2);
    for (const a of cand) expect(a.prompt).toContain(CONSIGNE_PERIMETRE);
    for (const a of appels.filter((x) => x.modele === 'opus')) expect(a.prompt).not.toContain(CONSIGNE_PERIMETRE);
    expect(chargerBras(r).P.perimetre).toBeUndefined(); // le fichier a bien changé
    expect(rapportMd(r)).toContain('Total sur 2 bancs où les deux bras sont mesurés sans échec (1-t#1, 1-t#2) : A +8 −0 (2 fichiers) · P +2 −0 (2 fichiers) ; lignes P/A : 0,25×');
  });
  it('le candidat en échec à la 2e répétition : son banc sort du total des deux bras et le rapport le dit', async () => {
    const r = racine(), appels: Appel[] = [];
    await jouer(r, faux(r, appels, (n) => n === 2));
    const md = rapportMd(r), json = JSON.parse(readFileSync(join(r, 'rapports', readdirSync(join(r, 'rapports')).find((f) => f.endsWith('.json'))!), 'utf8')) as { resultats: ResultatBanc[] };
    expect(json.resultats[1].mesures.P.echec).not.toBeNull();
    expect(json.resultats[1].mesures.P.diff).toMatchObject({ fichiers: 1, ajoutees: 1 }); // mesuré, gardé au rapport JSON
    expect(md).toContain('Total sur 1 banc où les deux bras sont mesurés sans échec (1-t#1) : A +4 −0 (1 fichier) · P +1 −0 (1 fichier)');
    expect(md).toMatch(/- 1-t#2 : P en échec \(/);
  });
});

describe('bras.yaml refusé : nommé par verifier-publication, statut et le banc complet', () => {
  const racine = () => { const r = dossierTemp('l1090-garde-'); writeFileSync(join(r, 'bras.yaml'), 'essai:\n  modele: opus\n  brief: b.md\n  perimetre: oui\n'); return r; };
  it('verifier-publication et statut disent le bras et la valeur ; sans bras.yaml, aucune ligne de plus', async () => {
    const r = racine(), io1 = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await bench(['verifier-publication'], io1, '/depot')).toBe(1);
    expect(io1.sortie).toContain(`⚠ ${join(r, 'bras.yaml')} illisible : bras « essai » : perimetre: "oui" refusé ; seul true pose la consigne de périmètre (retirer la clé pour un bras sans elle)`);
    const io2 = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await bench(['statut'], io2, '/depot')).toBe(0);
    expect(io2.sortie.join('\n')).toContain('bras « essai » : perimetre: "oui" refusé');
    const lignes = (io: { sortie: string[] }) => io.sortie.filter((l) => l.includes('bras.yaml'));
    expect(lignes(io1)).toHaveLength(1); expect(lignes(io2)).toHaveLength(1);
    const vide = dossierTemp('l1090-garde-vide-'), io3 = ioTest({ BENCH_ROOT: vide, HOME: vide });
    await bench(['verifier-publication'], io3, '/depot');
    expect(io3.sortie.join('\n')).not.toContain('illisible');
  });
  // Revue du 11-12 (Codex) : statut lisait bras.yaml deux fois ; changé entre les deux, il disait « permise » puis « illisible », ou l'inverse.
  it.each([['statut'], ['verifier-publication']])('%s lit bras.yaml une seule fois : un fichier changé pendant la commande ne mêle pas deux lectures', async (sous) => {
    const bon = 'essai:\n  modele: opus\n  brief: b.md\n', mauvais = `${bon}  perimetre: oui\n`;
    const jouer = async (avant: string, apres: string) => {
      const r = dossierTemp('l1090-statut-'), f = join(r, 'bras.yaml'), io = ioTest({ BENCH_ROOT: r, HOME: r }), out = io.out;
      writeFileSync(f, avant); io.out = (l) => { writeFileSync(f, apres); out(l); }; // changé dès la première ligne écrite
      await bench([sous], io, '/depot');
      return io.sortie.join('\n');
    };
    expect(await jouer(bon, mauvais)).not.toContain('illisible'); // lu valide : aucune ligne de refus, même devenu invalide
    expect(await jouer(mauvais, bon)).toContain('bras « essai » : perimetre: "oui" refusé'); // lu refusé : la ligne reste, même réparé depuis
  });
  it('le banc complet ne reprend rien et son banc court refuse en nommant le bras (code 2), avant toute session', async () => {
    const r = racine(); mkdirSync(join(r, 'sequences', 's1'), { recursive: true });
    const appels: string[][] = [], io = ioTest({ BENCH_ROOT: r, HOME: '/x' });
    await complet([], io, { bench: async (a: string[]) => { appels.push(a); return 0; }, sequence: async () => 0, empreinte: () => 'e1' });
    expect(appels[0]?.[0]).toBe('court'); // rien n'est repris : modèles inconnus, tout se rejoue
    const court = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await bench(['court'], court, join(import.meta.dirname, '..', '..'))).toBe(2);
    expect(court.erreurs).toEqual(['bench refusé : bras « essai » : perimetre: "oui" refusé ; seul true pose la consigne de périmètre (retirer la clé pour un bras sans elle)']);
  });
});

describe('perimetre.mjs est dans l\'empreinte du banc et dans le contrôle du non commité', () => {
  const depotV2 = () => {
    const d = dossierTemp('l1090-empreinte-');
    g(d, 'init', '-q'); ecrire(d, 'v2/src/a.ts', 'a'); ecrire(d, 'v2/briefs/b.md', 'b'); ecrire(d, 'v2/scripts/ecran.mjs', 'r'); g(d, 'add', '.'); g(d, 'commit', '-qm', 'avant');
    return d;
  };
  it('un commit qui ne change que perimetre.mjs change l\'empreinte ; le bilan retrouve chaque commit, et l\'empreinte d\'avant L1090 garde le sien', () => {
    const d = depotV2(); const [c0, e0] = [g(d, 'rev-parse', 'HEAD'), empreinte(d)];
    ecrire(d, 'v2/scripts/perimetre.mjs', 'p1'); g(d, 'add', '.'); g(d, 'commit', '-qm', 'perimetre');
    const [c1, e1] = [g(d, 'rev-parse', 'HEAD'), empreinte(d)];
    ecrire(d, 'v2/scripts/perimetre.mjs', 'p2'); g(d, 'commit', '-qam', 'fix(L1090): phrase');
    const [c2, e2] = [g(d, 'rev-parse', 'HEAD'), empreinte(d)];
    expect(new Set([e0, e1, e2]).size).toBe(3);
    const dep = depotGit(d);
    expect([dep.commitDe(e0), dep.commitDe(e1), dep.commitDe(e2)]).toEqual([c0, c1, c2]);
    expect(dep.commitsEntre(c1, c2)).toEqual([{ commit: `${c2.slice(0, 7)} fix(L1090): phrase`, fichiers: ['v2/scripts/perimetre.mjs'] }]);
  });
  it('empreinteArbres : la ligne de perimetre.mjs porte son chemin, elle ne se confond pas avec la recette', () => {
    const a = ['1'.repeat(40), '2'.repeat(40)], sha = '3'.repeat(40), h = `040000 tree ${sha}\tv2/hooks`;
    const r = `100644 blob ${sha}\tv2/scripts/ecran.mjs`, p = `100644 blob ${sha}\tv2/scripts/perimetre.mjs`;
    expect(empreinteArbres(a, h, r, p)).not.toBe(empreinteArbres(a, h, r));
    expect(empreinteArbres(a, h, r, undefined)).toBe(empreinteArbres(a, h, r));
    expect(empreinteArbres(a, h, undefined, p)).not.toBe(empreinteArbres(a, h, r, undefined));
  });
  it('perimetre.mjs non commité fait refuser le passage ; commité, plus', () => {
    const d = depotV2(); ecrire(d, 'v2/scripts/perimetre.mjs', 'p');
    expect(nonCommite(d)).toContain('v2/scripts/perimetre.mjs');
    g(d, 'add', '.'); g(d, 'commit', '-qm', 'p');
    expect(nonCommite(d)).toBeNull();
    ecrire(d, 'v2/scripts/autre.sh', 'x'); // un autre script du dossier (banc-mini-blue…) n'est pas lu par les bras
    expect(nonCommite(d)).toBeNull();
  });
});
