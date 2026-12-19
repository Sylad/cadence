// L1254 (D-108, réduit par D-112) : `cadence run --lot` écrit le contrat du lot avant toute session (une lecture, qui ne refuse jamais le run), le donne
// au brief, à chaque passe de correction, et refuse de finir un run dont un point n'a pas de rendu valable : « contrat-incomplet », ni intégré, ni fini.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import type { Executeur } from '../src/session/claude.js';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';

type Pt = { texte: string; source: string; ou?: string; citation: string };
const CONTRAT = '.cadence/contrats/L1.json', LIMITE = 'You\'ve hit your Opus limit · resets Fri 10am (Europe/Paris)';
/** Le faux lecteur : chaque appel rend la lecture suivante (une lecture : ses points et ses pièces absentes) ; `appels` garde args, dossier et env. */
const fauxLecteur = (lectures: ({ points: Pt[]; pieces_absentes?: unknown[] } | 'limite')[], appels: { args: string[]; cwd: string; env: NodeJS.ProcessEnv }[] = []): Executeur =>
  (args, o) => {
    appels.push({ args, cwd: o.cwd, env: o.env });
    const l = lectures[Math.min(appels.length - 1, lectures.length - 1)];
    if (l === 'limite') return { stdout: JSON.stringify({ session_id: 'l', total_cost_usd: 0.05, result: LIMITE, is_error: true, subtype: 'success' }), code: 1 };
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
    expect(lectures).toHaveLength(1); // une seule lecture (D-112)
    expect(lectures.every((l) => l.cwd !== repo && !l.cwd.startsWith(e.worktree) && !existsSync(l.cwd))).toBe(true); // dossier vide, retiré
    expect(appels).toHaveLength(2); // la session, puis sa reprise unique sur les points manquants
    expect(prompt(appels[1])).toContain('contrat incomplet (L1254) : 6 point(s) sur 8');
    expect(prompt(appels[1])).toContain('Ne change ni "demande", ni "n"');
    expect(e.cout_usd).toBeCloseTo(0.25 + 0.2); // la lecture comptée avec les sessions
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

  // Second avis (défaut 1) : une phrase, deux exigences de sens contraire ; aucun rapprochement ne les fond, chacune est à rendre.
  it('CSV→JSON et JSON→CSV sur la même citation : deux points au contrat, celui qui n\'est pas rendu rend le run « contrat-incomplet »', () => {
    const repo = depot(), K = 'Convertis le CSV en JSON et le JSON en CSV.';
    const p = (texte: string): Pt => ({ texte, source: 'demande', ou: '', citation: K });
    const { e } = lancer(repo, K, [travaille([1]), rien], fauxLecteur([{ points: [p('convertir le CSV en JSON'), p('convertir le JSON en CSV')] }]));
    expect(JSON.parse(readFileSync(join(e.worktree, CONTRAT), 'utf8')).points.map((x: Pt & { n: number }) => [x.n, x.texte])).toEqual([[1, 'convertir le CSV en JSON'], [2, 'convertir le JSON en CSV']]);
    expect(e.etat).toBe('contrat-incomplet');
    expect(e.detail).toContain('- point 2 (« convertir le JSON en CSV ») : sans rendu');
  });

  // Second avis (défaut 3) : la fin d'une exigence longue (« sauf les mineurs ») arrive entière à la passe de correction.
  it('porte rouge : la passe de correction reçoit le contrat entier (rendus, demande, exigence longue jusqu\'à son dernier mot)', () => {
    const repo = depot(), long = `Le formulaire demande ${'le nom, le prénom, la date de naissance, '.repeat(8)}à tous les visiteurs, sauf les mineurs.`;
    const phrases = [long, 'Exigence numéro 2 du lot.'];
    const { e, appels } = lancer(repo, phrases.join(' '), [travaille([1, 2], { fichier: 'autre.txt' }), travaille([], { fichier: 'fait.txt' })], fauxLecteur([{ points: pts(phrases) }]));
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(2);
    expect(prompt(appels[1])).toContain('est rouge');
    expect(prompt(appels[1])).toContain('Contrat du lot L1 (.cadence/contrats/L1.json, L1254) : 2 point(s)');
    expect(prompt(appels[1])).toContain(`1. [demande] « ${long} » — ${long} (rendu : fait, autre.txt:1)`);
    expect(prompt(appels[1])).toContain(`<demande>\n${phrases.join(' ')}\n</demande>`);
  });

  // Cas générique du relevé et second avis (défaut 2) : un document cité et pas donné, même présent sur le disque hors du dépôt, est dit, sans refus.
  it('une maquette citée et pas donnée (absente, ou hors du dépôt) → une ligne ⚠ au lead et dans le brief, le run part ; donnée avec --piece : aucune ⚠', () => {
    const hors = join(depot(), 'accueil-v2.png'); writeFileSync(hors, Buffer.from([0x89, 0x50, 0, 1]));
    const essai = (doc: string, pieces?: string[]) => {
      const repo = depot(), demande = `Refais la page d'accueil. Suis la maquette ${doc} pour la mise en page.`, sorties: string[] = [];
      const lecture = { points: pts(['Refais la page d\'accueil.']), pieces_absentes: [{ document: doc, citation: `Suis la maquette ${doc}` }] };
      const { e, appels } = lancer(repo, demande, [travaille([1])], fauxLecteur([lecture]), { sorties, pieces });
      expect(e.etat).toBe('integre');
      expect(sorties).toContain(`  ⚠ phrase de la demande citée par aucun point : « Suis la maquette ${doc} pour la mise en page. »`);
      return { sorties, brief: prompt(appels[0]), alerte: `⚠ document cité et pas donné : « ${doc} » (cité : « Suis la maquette ${doc} ») — donne-le avec --piece <chemin>` };
    };
    for (const doc of ['accueil-v2.png', hors]) {
      const r = essai(doc);
      expect(r.sorties).toContain(`  ${r.alerte}`);
      expect(r.brief).toContain(r.alerte);
    }
    const donnee = essai(hors, [hors]);
    expect(donnee.sorties.some((l) => l.includes('document cité'))).toBe(false);
    expect(donnee.brief).not.toContain('document cité');
  });

  // Revue (défaut 1) : la limite Opus au lancement (is_error, subtype success, code 1) ne refuse plus le run.
  it('une lecture en échec (limite du modèle) : le run part avec un contrat réduit à la demande et à la pièce, une ligne ⚠, le coût de la lecture compté', () => {
    const repo = depot(), demande = exigences(2).join(' '), sorties: string[] = [], lectures: { args: string[]; cwd: string }[] = [];
    writeFileSync(join(repo, 'spec.md'), 'Le bouton est vert.\n'); git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'spec');
    const { e, appels } = lancer(repo, demande, [travaille([1, 2])], fauxLecteur(['limite'], lectures), { pieces: ['spec.md'], sorties });
    expect(e.etat).toBe('integre');
    expect(lectures).toHaveLength(1); // pas de seconde tentative
    expect(contrat(repo).points.map((p: Pt) => [p.source, p.citation])).toEqual([['demande', demande], ['spec.md', '']]);
    expect(sorties.find((l) => l.startsWith('  ⚠ contrat réduit'))).toContain(`contrat réduit à la demande et aux pièces, mot pour mot : lecture en échec (session l : erreur (« ${LIMITE} »), code 1)`);
    expect(prompt(appels[0])).toContain('⚠ contrat réduit à la demande et aux pièces, mot pour mot');
    expect(prompt(appels[0])).toContain(`1. [demande] « ${demande} » — Tenir tout ce que demande la demande`);
    expect(e.cout_usd).toBeCloseTo(0.05 + 0.1);
  });

  it('contrat réduit non rendu : « contrat-incomplet » comme un autre', () => {
    const { e } = lancer(depot(), exigences(2).join(' '), [commite('fait.txt'), rien], fauxLecteur(['limite']));
    expect(e.etat).toBe('contrat-incomplet');
    expect(e.detail).toContain('- point 1 (« Tenir tout ce que demande la demande ») : sans rendu');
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

  it('relance du lot : le contrat intégré est gardé tel quel — aucune lecture, aucun commit de contrat, rien d\'ajouté ; une demande changée est dite', () => {
    const repo = depot(), phrases = exigences(2), lectures: { args: string[]; cwd: string }[] = [], sorties: string[] = [];
    expect(lancer(repo, phrases.join(' '), [travaille([1, 2])], fauxLecteur([{ points: pts(phrases) }])).e.etat).toBe('integre');
    const avant = git(repo, 'show', `main:${CONTRAT}`), plus = [...phrases, 'Exigence ajoutée à la relance.'];
    const { e, appels } = lancer(repo, plus.join(' '), [commite('b.txt')], fauxLecteur([{ points: pts(plus) }], lectures), { sorties });
    expect(e.etat).toBe('integre');
    expect(lectures).toEqual([]);
    expect(prompt(appels[0])).toContain('(rendu : fait, fait.txt:1)');
    expect(git(repo, 'show', `main:${CONTRAT}`)).toBe(avant);
    expect(git(repo, 'log', '--format=%s', 'main').split('\n').filter((l) => l === 'chore(L1): contrat du lot (L1254)')).toHaveLength(1);
    expect(sorties.some((l) => l.includes('déjà commité, gardé tel quel) : 2 point(s) ; lecture : 0.00 $'))).toBe(true);
    expect(sorties).toContain('  ⚠ la demande de ce run n\'est pas celle du contrat gardé : ce qu\'elle ajoute n\'est pas un point du contrat');
    const meme: string[] = [];
    lancer(repo, phrases.join(' '), [commite('c.txt')], fauxLecteur([{ points: pts(phrases) }], lectures), { sorties: meme });
    expect(meme.some((l) => l.includes('déjà commité, gardé tel quel'))).toBe(true);
    expect(meme.some((l) => l.includes('contrat gardé'))).toBe(false); // même demande : rien à dire
  });

  it('sans --lot : ni lecture, ni contrat', () => {
    const repo = depot(), lectures: { args: string[]; cwd: string }[] = [];
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([commite('fait.txt')]), lecteur: fauxLecteur([{ points: [] }], lectures), out: () => {}, attendre: null });
    expect(lectures).toEqual([]);
    expect(e.contrat).toBeUndefined();
  });
});
