// L1254 (D-108) : `cadence run --lot` écrit le contrat du lot avant toute session (deux lectures indépendantes, appariées), le donne au brief, à chaque
// passe de correction, et refuse de finir un run dont un point n'a pas de rendu valable : « contrat-incomplet », ni intégré, ni fini.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import type { Executeur } from '../src/session/claude.js';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';

type Pt = { texte: string; source: string; ou?: string; citation: string };
const CONTRAT = '.cadence/contrats/L1.json';
/** Le faux lecteur : chaque appel rend la lecture suivante (une lecture : ses points et ses pièces absentes) ; `appels` garde args, dossier et env. */
const fauxLecteur = (lectures: ({ points: Pt[]; pieces_absentes?: unknown[] } | 'echec')[], appels: { args: string[]; cwd: string; env: NodeJS.ProcessEnv }[] = []): Executeur =>
  (args, o) => {
    appels.push({ args, cwd: o.cwd, env: o.env });
    const l = lectures[Math.min(appels.length - 1, lectures.length - 1)];
    if (l === 'echec') return { stdout: JSON.stringify({ session_id: 'l', total_cost_usd: 0, result: 'surcharge', is_error: true, subtype: 'error_during_execution' }), code: 1 };
    return { stdout: JSON.stringify({ session_id: 'l', total_cost_usd: 0.25, result: `Voici le découpage :\n${JSON.stringify(l)}`, subtype: 'success' }), code: 0 };
  };
const exigences = (n: number) => Array.from({ length: n }, (_, i) => `Exigence numéro ${i + 1} du lot.`);
const pts = (phrases: string[]): Pt[] => phrases.map((c) => ({ texte: c, source: 'demande', ou: '', citation: c }));
/** Une session qui commite fait.txt (la porte le demande) et rend les points donnés, chacun prouvé par fait.txt ; `raison` : rendus « non fait ». */
const travaille = (faits: number[], o: { raison?: number[]; fichier?: string } = {}) => (cwd: string) => {
  writeFileSync(join(cwd, o.fichier ?? 'fait.txt'), 'ok\n');
  const f = join(cwd, CONTRAT), c = JSON.parse(readFileSync(f, 'utf8'));
  for (const p of c.points) if (faits.includes(p.n)) p.rendu = { fait: true, preuve: `${o.fichier ?? 'fait.txt'}:1` };
  for (const p of c.points) if (o.raison?.includes(p.n)) p.rendu = { fait: false, raison: 'hors du lot, dit au lead' };
  writeFileSync(f, JSON.stringify(c, null, 2));
  git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'travail (L1)');
};
const rien = () => {};
const prompt = (a: { args: string[] }) => a.args.join('\n');
function lancer(repo: string, demande: string, sessions: ((cwd: string) => void)[], lecteur: Executeur, o: { pieces?: string[]; sorties?: string[] } = {}) {
  const appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const e = executerRun({ repo, demande, lot: 'L1', pieces: o.pieces, exec: fauxClaude(sessions, appels), lecteur, out: (l) => o.sorties?.push(l), attendre: null });
  return { e, appels };
}
const contrat = (repo: string, rev = 'main') => JSON.parse(git(repo, 'show', `${rev}:${CONTRAT}`));

describe('contrat du lot (L1254)', () => {
  it('cas D-48 : 8 points, la session en rend 2 et dit fini → reprise une fois, puis « contrat-incomplet », rien d\'intégré', () => {
    const repo = depot(), avant = git(repo, 'rev-parse', 'main'), phrases = exigences(8), lectures: { args: string[]; cwd: string }[] = [], sorties: string[] = [];
    const { e, appels } = lancer(repo, phrases.join(' '), [travaille([1, 2]), rien], fauxLecteur([{ points: pts(phrases) }], lectures), { sorties });
    expect(e.etat).toBe('contrat-incomplet');
    expect(git(repo, 'rev-parse', 'main')).toBe(avant); // ni intégré, ni contrat sur main
    expect(e.detail.split('\n')[0]).toBe(`contrat incomplet (L1254) : 6 point(s) sur 8 sans rendu valable dans ${CONTRAT} :`);
    expect(e.detail).toContain('- point 3 (« Exigence numéro 3 du lot. ») : sans rendu');
    expect(lectures).toHaveLength(2); // deux lectures indépendantes
    expect(lectures.every((l) => l.cwd !== repo && !l.cwd.startsWith(e.worktree) && !existsSync(l.cwd))).toBe(true); // dossier vide, retiré
    expect(appels).toHaveLength(2); // la session, puis sa reprise unique sur les points manquants
    expect(prompt(appels[1])).toContain('contrat incomplet (L1254) : 6 point(s) sur 8');
    expect(prompt(appels[1])).toContain('Ne change ni "n"');
    expect(e.cout_usd).toBeCloseTo(0.5 + 0.2); // les deux lectures comptées avec les sessions
    expect(sorties.some((l) => l.startsWith('contrat du lot L1 (.cadence/contrats/L1.json, commit '))).toBe(true); // le lead voit le contrat
    expect(sorties).toContain('  8. [demande] « Exigence numéro 8 du lot. » — Exigence numéro 8 du lot.');
    expect(etats(repo)[0].etat).toBe('contrat-incomplet');
  });

  it('chaque point rendu (fait avec preuve, ou non fait avec raison) : intégré, le contrat et ses rendus sur la cible', () => {
    const repo = depot(), phrases = exigences(3);
    const { e, appels } = lancer(repo, phrases.join(' '), [travaille([1, 2], { raison: [3] })], fauxLecteur([{ points: pts(phrases) }]));
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(1);
    expect(prompt(appels[0])).toContain('Contrat du lot L1 (.cadence/contrats/L1.json, L1254) : 3 point(s)'); // le brief le reçoit
    expect(contrat(repo).points.map((p: { rendu: { fait: boolean } }) => p.rendu.fait)).toEqual([true, true, false]);
    expect(git(repo, 'log', '--format=%s', 'main')).toContain('chore(L1): contrat du lot (L1254)');
  });

  it('cas générique du relevé : un run à moitié fait (4 points, 1 oublié) ; la reprise le rend : intégré', () => {
    const repo = depot(), phrases = exigences(4);
    const { e, appels } = lancer(repo, phrases.join(' '), [travaille([1, 2, 3]), travaille([4], { fichier: 'suite.txt' })], fauxLecteur([{ points: pts(phrases) }]));
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(2);
    expect(prompt(appels[1])).toContain('- point 4 (« Exigence numéro 4 du lot. ») : sans rendu');
  });

  it('un point lu par une seule lecture : gardé, dit au lead, et à rendre comme les autres', () => {
    const repo = depot(), phrases = exigences(2), sorties: string[] = [];
    const { e } = lancer(repo, phrases.join(' '), [travaille([1]), rien], fauxLecteur([{ points: pts(phrases) }, { points: pts(phrases.slice(0, 1)) }]), { sorties });
    expect(e.etat).toBe('contrat-incomplet');
    expect(sorties).toContain('  2. [demande] « Exigence numéro 2 du lot. » — Exigence numéro 2 du lot.  ⚠ une seule lecture (A)');
    expect(JSON.parse(readFileSync(join(e.worktree, CONTRAT), 'utf8')).points[1].lectures).toEqual(['A']);
  });

  it('revue L1254 : une phrase à deux exigences, une lecture en oublie une → les deux sont au contrat, l\'oubliée dite au lead, à rendre', () => {
    const repo = depot(), K = 'La page affiche la carte et sa légende.', sorties: string[] = [];
    const p = (texte: string): Pt => ({ texte, source: 'demande', ou: '', citation: K });
    const { e } = lancer(repo, K, [travaille([1]), rien], fauxLecteur([{ points: [p('afficher la légende')] }, { points: [p('afficher la carte'), p('afficher la légende')] }]), { sorties });
    const pts = JSON.parse(readFileSync(join(e.worktree, CONTRAT), 'utf8')).points;
    expect(pts.map((x: Pt & { n: number; lectures: string[] }) => [x.n, x.texte, x.lectures])).toEqual([[1, 'afficher la légende', ['A', 'B']], [2, 'afficher la carte', ['B']]]);
    expect(sorties).toContain(`  2. [demande] « ${K} » — afficher la carte  ⚠ une seule lecture (B)`);
    expect(e.etat).toBe('contrat-incomplet'); // la carte, non rendue, n'est pas perdue en route
    expect(e.detail).toContain('- point 2 (« afficher la carte ») : sans rendu');
  });

  it('porte rouge : la passe de correction reçoit le contrat entier, pas seulement la sortie de la porte', () => {
    const repo = depot(), phrases = exigences(2);
    const { e, appels } = lancer(repo, phrases.join(' '), [travaille([1, 2], { fichier: 'autre.txt' }), travaille([], { fichier: 'fait.txt' })], fauxLecteur([{ points: pts(phrases) }]));
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(2);
    expect(prompt(appels[1])).toContain('est rouge');
    expect(prompt(appels[1])).toContain('Contrat du lot L1 (.cadence/contrats/L1.json, L1254) : 2 point(s)');
    expect(prompt(appels[1])).toContain('(rendu : fait, autre.txt:1)');
  });

  it('cas générique du relevé : une maquette citée et pas donnée → refus au lancement, rien de créé ; donnée avec --piece : le run part', () => {
    const repo = depot(), avant = git(repo, 'rev-parse', 'main'), demande = 'Refais la page d\'accueil. Suis la maquette accueil-v2.png pour la mise en page.';
    const lecture = { points: pts(['Refais la page d\'accueil.']), pieces_absentes: [{ document: 'accueil-v2.png', citation: 'Suis la maquette accueil-v2.png' }] };
    expect(() => lancer(repo, demande, [travaille([1])], fauxLecteur([lecture]))).toThrow(
      'cadence run : le lot L1 cite un document absent des pièces (L1254) : « accueil-v2.png » (cité : « Suis la maquette accueil-v2.png ») — donne-le avec --piece');
    expect(git(repo, 'rev-parse', 'main')).toBe(avant);
    expect(git(repo, 'branch', '--list', 'cadence/*')).toBe('');
    expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
    expect(etats(repo)).toEqual([]);
    mkdirSync(join(repo, 'maquettes')); writeFileSync(join(repo, 'maquettes', 'accueil-v2.png'), Buffer.from([0x89, 0x50, 0, 1]));
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'maquette');
    const { e } = lancer(repo, demande, [travaille([1])], fauxLecteur([lecture]), { pieces: ['maquettes/accueil-v2.png'] });
    expect(e.etat).not.toBe('contrat-incomplet');
  });

  it('une lecture en échec : refus honnête, rien de créé (ni worktree, ni branche, ni contrat, ni commit)', () => {
    const repo = depot(), avant = git(repo, 'rev-parse', 'main');
    expect(() => lancer(repo, exigences(2).join(' '), [travaille([1])], fauxLecteur([{ points: pts(exigences(2)) }, 'echec']))).toThrow(
      /^cadence run : lecture B du contrat du lot L1 : échec \(.+\) ; rien n'est créé \(ni worktree, ni contrat, ni commit\) : relance la même commande \(L1254\)$/);
    expect(git(repo, 'rev-parse', 'main')).toBe(avant);
    expect(git(repo, 'branch', '--list', 'cadence/*')).toBe('');
    expect(etats(repo)).toEqual([]);
  });

  it('la session réécrit un point pour le rendre facile : « contrat-incomplet » même tout rendu', () => {
    const repo = depot(), phrases = exigences(2);
    const triche = (cwd: string) => {
      const f = join(cwd, CONTRAT), c = JSON.parse(readFileSync(f, 'utf8'));
      c.points[1].texte = 'rien à faire'; for (const p of c.points) p.rendu = { fait: true, preuve: 'fait.txt' };
      writeFileSync(f, JSON.stringify(c)); writeFileSync(join(cwd, 'fait.txt'), 'ok');
      git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'tout fait');
    };
    const { e } = lancer(repo, phrases.join(' '), [triche, rien], fauxLecteur([{ points: pts(phrases) }]));
    expect(e.etat).toBe('contrat-incomplet');
    expect(e.detail).toContain('- point 2 (« Exigence numéro 2 du lot. ») : texte, source, ou ou citation changés depuis le lancement');
  });

  it('relance du lot : le contrat intégré garde ses rendus, un point neuf s\'ajoute, rien n\'est doublé', () => {
    const repo = depot(), phrases = exigences(2);
    expect(lancer(repo, phrases.join(' '), [travaille([1, 2])], fauxLecteur([{ points: pts(phrases) }])).e.etat).toBe('integre');
    const plus = [...phrases, 'Exigence ajoutée à la relance.'];
    const { e, appels } = lancer(repo, plus.join(' '), [travaille([3], { fichier: 'b.txt' })], fauxLecteur([{ points: pts(plus) }]));
    expect(e.etat).toBe('integre');
    expect(prompt(appels[0])).toContain('(rendu : fait, fait.txt:1)');
    expect(contrat(repo).points.map((p: { n: number; rendu: { preuve: string } }) => [p.n, p.rendu.preuve])).toEqual([[1, 'fait.txt:1'], [2, 'fait.txt:1'], [3, 'b.txt:1']]);
  });

  it('sans --lot : ni lecture, ni contrat', () => {
    const repo = depot(), lectures: { args: string[]; cwd: string }[] = [];
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([commite('fait.txt')]), lecteur: fauxLecteur([{ points: [] }], lectures), out: () => {}, attendre: null });
    expect(lectures).toEqual([]);
    expect(e.contrat).toBeUndefined();
  });
});
