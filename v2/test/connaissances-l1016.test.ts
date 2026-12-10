// L1016 (essai, docs/v2/connaissances.md) : le run donne à sa session les pièges vécus du projet (.cadence/connaissances.md), bornés à 2 000 jetons
// estimés ; le banc les donne à un bras `connaissances: true`, pour mesurer avec contre sans.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { chargerBras, lancerBras } from '../src/bench/bras.js';
import type { DefBras, Executeur } from '../src/session/claude.js';
import { connaissancesDuDepot, FICHIER_CONNAISSANCES, JETONS_MAX_CONNAISSANCES } from '../../scripts/connaissances-run.mjs';
import { executerRun } from '../src/run/run.js';
import { commite, depot, etats, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const PIEGE = '- Les tests du front veulent TZ=UTC ; la CI la pose, pas npm test.';
const PIEGE_SHELL = "- Un saut de ligne en bash : `$'\\n'` ; `$&` et `$$` restent tels quels.";
const ecrire = (dossier: string, texte: string) => { mkdirSync(join(dossier, '.cadence'), { recursive: true }); writeFileSync(join(dossier, FICHIER_CONNAISSANCES), texte); };
const commiter = (repo: string) => { git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'connaissances'); };
const promptDe = (appels: { args: string[] }[]) => appels[0].args[appels[0].args.indexOf('-p') + 1];

describe('L1016 — connaissancesDuDepot', () => {
  it('absent ou vide : ni bloc ni ligne', () => {
    const d = dossierTemp('l1016-');
    expect(connaissancesDuDepot(d)).toEqual({ bloc: '', ligne: '', jetons: 0 });
    ecrire(d, '  \n\n');
    expect(connaissancesDuDepot(d)).toEqual({ bloc: '', ligne: '', jetons: 0 });
  });

  it('dans la borne : le texte dans le bloc, la consigne de ne pas le modifier, le compte de jetons dans la ligne', () => {
    const d = dossierTemp('l1016-'); ecrire(d, `# Connaissances du projet\n\n${PIEGE}\n`);
    const c = connaissancesDuDepot(d);
    expect(c.bloc).toContain(PIEGE);
    expect(c.bloc).toContain('ne modifie pas ce fichier');
    expect(c.jetons).toBe(Math.ceil(`# Connaissances du projet\n\n${PIEGE}`.length / 4));
    expect(c.ligne).toBe(`connaissances du projet : ${FICHIER_CONNAISSANCES} donné à la session (~${c.jetons} jetons)`);
  });

  it('à la borne exacte : donné ; un caractère de plus : pas donné, et la ligne le dit', () => {
    const d = dossierTemp('l1016-');
    ecrire(d, 'x'.repeat(JETONS_MAX_CONNAISSANCES * 4));
    expect(connaissancesDuDepot(d).bloc).not.toBe('');
    ecrire(d, 'x'.repeat(JETONS_MAX_CONNAISSANCES * 4 + 1));
    const c = connaissancesDuDepot(d);
    expect(c.bloc).toBe('');
    expect(c.jetons).toBe(0);
    expect(c.ligne).toContain('non donné à la session, ~2001 jetons au-delà de la borne de 2000');
  });
});

describe('L1016 — cadence run', () => {
  it('le fichier commité est donné à la session, à la suite de la demande ; le run le dit et note ses jetons', () => {
    const repo = depot(); ecrire(repo, `# Connaissances du projet\n\n${PIEGE}\n`); commiter(repo);
    const appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [], o = io();
    executerRun({ repo, demande: 'Crée fait.txt', registre: 'humaine', exec: fauxClaude([commite('fait.txt')], appels), out: o.out });
    const p = promptDe(appels);
    expect(p).toContain(PIEGE);
    expect(p.indexOf('Crée fait.txt')).toBeLessThan(p.indexOf(PIEGE));
    expect(o.l.some((l) => l.endsWith(`connaissances du projet : ${FICHIER_CONNAISSANCES} donné à la session (~${connaissancesDuDepot(repo).jetons} jetons)`))).toBe(true);
    expect(etats(repo)[0].connaissances_jetons).toBe(connaissancesDuDepot(repo).jetons);
  });

  it('sans fichier : rien dans le brief, aucune ligne, aucun compte', () => {
    const repo = depot(), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [], o = io();
    executerRun({ repo, demande: 'Crée fait.txt', registre: 'humaine', exec: fauxClaude([commite('fait.txt')], appels), out: o.out });
    expect(promptDe(appels)).not.toContain('Connaissances du projet');
    expect(o.l.some((l) => l.includes('connaissances du projet'))).toBe(false);
    expect(etats(repo)[0].connaissances_jetons).toBeUndefined();
  });

  it('au-delà de la borne : pas donné à la session, le run le dit', () => {
    const repo = depot(); ecrire(repo, `${PIEGE}\n${'y'.repeat(JETONS_MAX_CONNAISSANCES * 4)}`); commiter(repo);
    const appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [], o = io();
    executerRun({ repo, demande: 'Crée fait.txt', registre: 'humaine', exec: fauxClaude([commite('fait.txt')], appels), out: o.out });
    expect(promptDe(appels)).not.toContain(PIEGE);
    expect(o.l.some((l) => l.includes('non donné à la session') && l.includes('à raccourcir'))).toBe(true);
  });

  it('revue 5cb96bf0 : un piège shell ($\' $& $$) arrive tel quel, la demande aussi, sans motif de remplacement interprété', () => {
    const repo = depot(); ecrire(repo, `# Connaissances du projet\n\n${PIEGE_SHELL}\n`); commiter(repo);
    const appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    executerRun({ repo, demande: 'Crée fait.txt avec $& et $$', registre: 'humaine', exec: fauxClaude([commite('fait.txt')], appels), out: () => {} });
    const p = promptDe(appels);
    expect(p).toContain(PIEGE_SHELL);
    expect(p).toContain('Crée fait.txt avec $& et $$');
    expect(p).not.toContain('{{DEMANDE}}');
  });

  it('revue 5cb96bf0, même motif : la correction en session neuve garde tels quels les $& et $$ de la sortie de la porte', () => {
    const repo = depot(), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: "echo \'piege $& $$ fin\' && test -f fait.txt"\n');
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', 'porte');
    executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([commite('autre.txt'), commite('fait.txt')], appels), out: () => {} });
    const p = promptDe([appels[1]]);
    expect(p).toMatch(/^Passe de correction \(session neuve\)/);
    expect(p).toContain('piege $& $$ fin');
    expect(p).not.toContain('{{DEMANDE}}');
  });

  it('non commité dans l\'arbre principal : le worktree part du commit, le fichier n\'est pas donné', () => {
    const repo = depot(); ecrire(repo, PIEGE);
    const appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    executerRun({ repo, demande: 'Crée fait.txt', registre: 'humaine', exec: fauxClaude([commite('fait.txt')], appels), out: () => {} });
    expect(promptDe(appels)).not.toContain(PIEGE);
  });
});

describe('L1016 — banc : le bras `connaissances: true`', () => {
  const BRIEFS = join(import.meta.dirname, '..', 'briefs');
  function lancer(d: DefBras, piege = PIEGE): { p: string; empreinte?: string } {
    const r = dossierTemp('l1016-banc-'), dir = join(r, 'bancs', '1-t'); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'demande.md'), 'le classement est faux');
    const clone = join(r, 'runs', 'x', '1-t', 'c1'); mkdirSync(clone, { recursive: true }); ecrire(clone, piege);
    const b: Banc = { id: '1-t', dir, secrets: join(r, 's'), projet: 't', source: '/s', base: 'abc1234', install: 'true', tests: 'true', visible: false, taille: 'fonction', frais: false, reponses: false };
    const p: string[] = [];
    const exec: Executeur = (args) => { p.push(args[args.indexOf('-p') + 1]); return { stdout: JSON.stringify({ session_id: 's', total_cost_usd: 0, modelUsage: {} }), code: 0 }; };
    const m = lancerBras(b, d, clone, exec, () => new Date(), { pieces: [], racine: '' });
    return { p: p[0], empreinte: m.empreinte_bras };
  }
  const base: DefBras = { nom: 'cadence-run', modele: 'opus', brief: join(BRIEFS, 'bras-A.md'), aiguillage: true };

  it('aiguillé avec la clé : le bloc suit la demande ; sans la clé : rien, et les empreintes diffèrent', () => {
    const avec = lancer({ ...base, connaissances: true }), sans = lancer(base);
    expect(avec.p).toContain(PIEGE);
    expect(avec.p.indexOf('le classement est faux')).toBeLessThan(avec.p.indexOf(PIEGE));
    expect(avec.p).not.toContain('{{');
    expect(sans.p).not.toContain(PIEGE);
    expect(avec.empreinte).not.toBe(sans.empreinte);
  });

  it('revue 5cb96bf0 : un piège shell ($\' $& $$) arrive tel quel dans le brief du bras', () => {
    const { p } = lancer({ ...base, connaissances: true }, PIEGE_SHELL);
    expect(p).toContain(PIEGE_SHELL);
    expect(p).not.toContain('{{');
  });

  it('bras.yaml : `connaissances: true` lu, toute autre valeur ignorée', () => {
    const r = dossierTemp('l1016-bras-');
    writeFileSync(join(r, 'bras.yaml'), `avec:\n  modele: opus\n  brief: b.md\n  connaissances: true\nsans:\n  modele: opus\n  brief: b.md\nfaux:\n  modele: opus\n  brief: b.md\n  connaissances: "oui"\n`);
    const bras = chargerBras(r);
    expect(bras.avec.connaissances).toBe(true);
    expect(bras.sans.connaissances).toBeUndefined();
    expect(bras.faux.connaissances).toBeUndefined();
  });

  it('les consignes de la revue et du lead nomment le fichier et la ligne Pitfall', () => {
    const racine = join(import.meta.dirname, '..', '..');
    expect(readFileSync(join(racine, 'agents', 'code-reviewer.md'), 'utf8')).toMatch(/Pitfall: <the line>/);
    expect(readFileSync(join(racine, 'skills', 'lead', 'SKILL.md'), 'utf8')).toContain('.cadence/connaissances.md');
  });
});
