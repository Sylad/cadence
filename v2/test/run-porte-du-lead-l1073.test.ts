// L1073 : la porte de cadence run juge le cadence.yaml du commit qu'elle intègre avec la porte de livraison du lead (cadence verify --gate), après la
// régénération. Vécu 04-12 (evatosorus L57) : porte.testReplay sur une porte composée, accepté par la porte du run, refusé à la livraison (code 2)
// après un run vert. Revue de L1073 (second avis) : un cadence.yaml réécrit par run.regenerate, et porte.test: [] commité par la session, passaient.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verdictPour } from '../../scripts/verdicts-porte.mjs';
import { executerRun, type Etat } from '../src/run/run.js';
import { chargerJuges, jugesAbsents } from '../../scripts/config-du-lead.mjs';
import { arretDuRun, configRefusee, detailArret, rougeAvecConfig } from '../../src/verify/config-du-run.js';
import { commite, depot, fauxClaude, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const prompt = (a: { args: string[] }) => a.args.join(' ');
/** Porte composée (« && ») avec testReplay : la porte du run la joue (verte quand fait.txt existe), celle du lead la refuse. */
const COMPOSEE = 'porte:\n  test: test -f fait.txt && true\n  testReplay: echo {files}\n';
const REFUS = 'porte.testReplay : refusé quand test est une porte composée (&&, ||, sous-shell) : le rejeu seul ne vaut que pour un lanceur unique';
const ecrireConfig = (texte: string, message = 'config') => (cwd: string) => {
  writeFileSync(join(cwd, 'cadence.yaml'), texte); git(cwd, 'add', '-A'); git(cwd, ...ID, 'commit', '-qm', message);
};
/** La session fait le travail (fait.txt) et commite une config que le lead refuse. */
const travailEtConfig = (texte: string) => (cwd: string) => { commite('fait.txt')(cwd); ecrireConfig(texte)(cwd); };

describe('L1073 : la porte du run juge le cadence.yaml avec la porte de livraison du lead', () => {
  it('le vécu : la session commite porte.testReplay sur une porte composée ; la porte du run la jouerait verte, c\'est un rouge rendu à la session, qui corrige', () => {
    const repo = depot(), appels: { args: string[] }[] = [];
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([travailEtConfig(COMPOSEE), ecrireConfig('porte:\n  test: test -f fait.txt && true\n')], appels as never), out: () => {} });
    const etat = relire(e);
    expect(etat.etat).toBe('integre');
    expect(appels).toHaveLength(2);
    expect(prompt(appels[1]!)).toContain(`cadence.yaml du run refusé par la porte de livraison du lead (cadence verify --gate, la même règle) : ${REFUS}`);
    expect(etat.corrections).toHaveLength(1);
    expect(etat.corrections![0]!.verte).toBe(true);
  });

  it('la session ne corrige pas : porte-rouge, jamais intégré, aucun verdict vert noté pour ce commit', () => {
    const repo = depot(), cible = git(repo, 'rev-parse', 'main');
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([travailEtConfig(COMPOSEE), commite('autre.txt')]), out: () => {} });
    const etat = relire(e);
    expect(etat.etat).toBe('porte-rouge');
    expect(etat.detail).toContain(REFUS);
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
    expect(verdictPour(repo, git(e.worktree, 'rev-parse', 'HEAD'))).toBeNull();
  });

  it('revue du 12-12 (majeur 1) : la correction remet la bonne config dans le worktree SANS la commiter — sans-commit (L1236) qui la nomme, porte non rejouée, jamais intégré, aucun verdict vert', () => {
    const repo = depot(), cible = git(repo, 'rev-parse', 'main'), appels: { args: string[] }[] = [];
    const sansCommit = (cwd: string) => writeFileSync(join(cwd, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt && true\n');
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([travailEtConfig(COMPOSEE), sansCommit], appels as never), out: () => {} });
    const etat = relire(e);
    expect(appels).toHaveLength(2);
    expect(etat.etat).toBe('sans-commit');
    expect(etat.detail).toContain('la correction laisse 1 fichier(s) non commité(s) : cadence.yaml');
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
    expect(git(repo, 'show', 'main:cadence.yaml')).not.toContain('testReplay');
    expect(verdictPour(repo, git(e.worktree, 'rev-parse', 'HEAD'))).toBeNull();
  });

  it('revue du 12-12 (majeur 1, l\'autre sens) : la correction commite la bonne config — intégré, la config de main est celle du commit', () => {
    const repo = depot(), appels: { args: string[] }[] = [];
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([travailEtConfig(COMPOSEE), ecrireConfig('porte:\n  test: test -f fait.txt && true\n')], appels as never), out: () => {} });
    expect(relire(e).etat).toBe('integre');
    expect(git(repo, 'show', 'main:cadence.yaml')).not.toContain('testReplay');
  });

  it('second avis (majeur 2) : porte.test: [] commité par la session n\'arrête plus le run en « sans porte » (et --sans-porte n\'est pas proposé) : rouge rendu à la session', () => {
    const repo = depot(), appels: { args: string[] }[] = [];
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([travailEtConfig('porte:\n  test: []\n'), ecrireConfig('porte:\n  test: test -f fait.txt\n')], appels as never), out: () => {} });
    const etat = relire(e);
    expect(etat.etat).toBe('integre');
    expect(prompt(appels[1]!)).toContain('cadence.yaml du run refusé par la porte de livraison du lead');
    expect(prompt(appels[1]!)).toContain('test : au moins une partie attendue');
  });

  it('la même config déjà refusée sur la cible : ce n\'est pas au run de la réparer — sans-porte qui le dit, aucune session de correction, --sans-porte non proposé', () => {
    const repo = depot();
    ecrireConfig(COMPOSEE, 'config refusée sur main')(repo);
    const cible = git(repo, 'rev-parse', 'main'), appels: { args: string[] }[] = [];
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out: () => {} });
    expect(e.etat).toBe('sans-porte');
    expect(e.detail).toBe(`cadence.yaml du run et de main refusé par la porte de livraison du lead (cadence verify --gate) : ${REFUS} — à corriger sur main : le lead refuserait de livrer`);
    expect(appels).toHaveLength(1);
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
  });

  it('sans refus (même porte composée, sans testReplay) : la porte du run joue, rien de changé', () => {
    const repo = depot('test -f fait.txt && true'), appels: { args: string[] }[] = [];
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(1);
  });

  it('second avis (majeur 1) : run.regenerate réécrit et commite un cadence.yaml refusé ; jugé APRÈS la régénération, jamais intégré', () => {
    const repo = depot('test -f fait.txt && true');
    // la commande insère testReplay sous porte: (la porte du run, elle, joue toujours « test -f fait.txt && true »)
    writeFileSync(join(repo, 'gen.mjs'), "import { readFileSync, writeFileSync } from 'node:fs';\nconst t = readFileSync('cadence.yaml', 'utf8');\n"
      + "if (!/^  testReplay:/m.test(t)) writeFileSync('cadence.yaml', t.replace('porte:\\n', 'porte:\\n  testReplay: echo {files}\\n'));\n");
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt && true\nrun:\n  regenerate:\n    - { command: node gen.mjs }\n');
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'regenerate');
    const cible = git(repo, 'rev-parse', 'main');
    const l: string[] = [];
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt'), commite('autre.txt')]), out: (x) => l.push(x) });
    const etat = relire(e);
    expect(l.join('\n')).toContain('fichiers générés régénérés avant la porte (run.regenerate, L781)');
    expect(etat.etat).toBe('porte-rouge');
    expect(etat.detail).toContain(REFUS);
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
  });

  it('revue (mineur 4) : verrou refusé par npm ci ET config refusée — les deux rouges vont à la session, aucun ne remplace l\'autre', () => {
    const repo = depot();
    writeFileSync(join(repo, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'x' } } }));
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'lockfile');
    const bin = join(dossierTemp('npm-'), 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), '#!/bin/sh\nif grep -q casse package-lock.json; then echo "npm error code EUSAGE" >&2; exit 1; fi\n');
    chmodSync(join(bin, 'npm'), 0o755);
    const casse = (cwd: string) => {
      writeFileSync(join(cwd, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'x', casse: true } } }));
      travailEtConfig(COMPOSEE)(cwd);
    };
    const avant = process.env.PATH, appels: { args: string[] }[] = [];
    process.env.PATH = `${bin}:${avant}`;
    try {
      executerRun({ repo, demande: 'x', exec: fauxClaude([casse, commite('autre.txt')], appels as never), out: () => {} });
    } finally {
      process.env.PATH = avant;
    }
    expect(appels).toHaveLength(2);
    expect(prompt(appels[1]!)).toContain('package-lock.json du lot est refusé par npm ci');
    expect(prompt(appels[1]!)).toContain(REFUS);
  });
});

describe('L1073 : configRefusee, deux jugements (pas une comparaison de textes)', () => {
  const juge = (refus: Record<string, string | null>) => (_: string, rev: string) => refus[rev] ?? null;
  const lieu = { worktree: 'w', cible: 'main' };
  it('accepté au commit du run : null, quoi que dise la cible', () => {
    expect(configRefusee(lieu, juge({ HEAD: null, main: 'x' }))).toBeNull();
  });
  it('refusé au run, accepté sur la cible : le run l\'a fait refuser (duRun)', () => {
    expect(configRefusee(lieu, juge({ HEAD: 'r', main: null }))).toEqual({ refus: 'r', duRun: true });
  });
  it('refusé des deux côtés (même un texte reformaté par le run) : pas au run de le réparer', () => {
    expect(configRefusee(lieu, juge({ HEAD: 'r', main: 'r2' }))).toEqual({ refus: 'r', duRun: false });
  });
  it('arretDuRun : --sans-porte n\'arrête jamais ; refus du run → la porte joue (rouge) ; aucune commande → arrêt ; cible refusée → arrêt', () => {
    expect(arretDuRun(0, lieu, true, juge({ HEAD: 'r', main: 'r' }))).toBe(false);
    expect(arretDuRun(0, lieu, false, juge({ HEAD: 'r', main: null }))).toBe(false);
    expect(arretDuRun(0, lieu, false, juge({}))).toBe(true);
    expect(arretDuRun(1, lieu, false, juge({}))).toBe(false);
    expect(arretDuRun(1, lieu, false, juge({ HEAD: 'r', main: 'r' }))).toBe(true);
  });
  it('detailArret : la cible refusée par le lead quand il y a des commandes ; sinon le refus des étapes ou l\'absence de commande, comme avant', () => {
    const j = juge({ HEAD: 'r', main: 'r' });
    expect(detailArret(lieu, { commandes: ['x'] }, j)).toBe('cadence.yaml du run et de main refusé par la porte de livraison du lead (cadence verify --gate) : r — à corriger sur main : le lead refuserait de livrer');
    expect(detailArret(lieu, { commandes: [], refus: 'test : vide' }, j)).toBe('cadence.yaml du run : test : vide : relance avec --sans-porte pour intégrer quand même');
    expect(detailArret(lieu, { commandes: [] }, juge({}))).toContain('ne déclare ni porte.test');
  });
  it('rougeAvecConfig : régénération en échec, la config n\'est pas jugée ; sinon les deux rouges, ou aucun', () => {
    const j = juge({ HEAD: 'r', main: null });
    expect(rougeAvecConfig(lieu, 'npm', { ok: false }, j)).toBe('npm');
    expect(rougeAvecConfig(lieu, null, null, j)).toContain('refusé par la porte de livraison du lead');
    expect(rougeAvecConfig(lieu, 'npm', null, j)).toMatch(/^npm\n\ncadence\.yaml du run refusé/);
    expect(rougeAvecConfig(lieu, null, { ok: true }, juge({}))).toBeUndefined();
  });
  it('porte du lead introuvable (paquet sans dist/) : tout est refusé avec la raison, jamais « accepté » ; --sans-porte reste au lead', () => {
    const a = jugesAbsents(new Error('Cannot find module'), '/p/dist/verify/config-du-run.js');
    const r = 'porte de livraison du lead introuvable (/p/dist/verify/config-du-run.js : Cannot find module) : reconstruire cadence (npm run prepare)';
    expect(a.arretDuRun(3, lieu)).toBe(true);
    expect(a.arretDuRun(3, lieu, true)).toBe(false);
    expect(a.detailArret(lieu, { commandes: ['x'] })).toBe(r);
    expect(a.rougeAvecConfig(lieu, undefined, null)).toBe(r);
    expect(a.rougeAvecConfig(lieu, 'npm', null)).toBe('npm');
  });
  it('chargerJuges : la source si elle se charge ; sinon le code compilé (dist/, celui de verify --gate) ; ni l\'un ni l\'autre : juges qui refusent', async () => {
    const d = dossierTemp('juges-');
    const source = new URL(`file://${d}/src.ts`), compile = new URL(`file://${d}/dist.js`);
    writeFileSync(source, '');
    const vus: string[] = [];
    const ok = (nom: string) => async (u: string) => { vus.push(u); if (!u.endsWith(nom)) throw new Error(`introuvable ${u}`); return { nom } as never; };
    expect(await chargerJuges(ok('src.ts'), source, compile)).toEqual({ nom: 'src.ts' });
    expect(await chargerJuges(ok('dist.js'), source, compile)).toEqual({ nom: 'dist.js' });
    expect(vus.slice(-2)).toEqual([source.href, compile.href]);
    const sans = await chargerJuges(ok('aucun'), new URL(`file://${d}/absent.ts`), compile);
    expect(sans.arretDuRun(1, lieu)).toBe(true);
    expect(sans.detailArret(lieu, { commandes: ['x'] })).toContain(`porte de livraison du lead introuvable (${d}/dist.js : introuvable ${compile.href})`);
  });
});
