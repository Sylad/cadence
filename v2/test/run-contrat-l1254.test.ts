// L1254 (D-108, réduit par D-112) : `cadence run --lot` écrit le contrat du lot avant toute session (une lecture, qui ne refuse jamais le run), le donne
// au brief, à chaque passe de correction, et refuse de finir un run dont un point n'a pas de rendu valable : « contrat-incomplet », ni intégré, ni fini.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normaliser } from '../../scripts/contrat-prive.mjs';
import { controleContrat } from '../../scripts/contrat-run.mjs';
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

// L1322 : `run.privateContract: true` (dépôt partagé). La demande et les points sont ceux d'un vrai contrat du projet : .cadence/contrats/L1250.json
// (55 points de la demande, 22 du plan, 7 d'une revue), rendu par un vrai run.
describe('contrat du lot sans la demande (run.privateContract, L1322)', () => {
  const VRAI = JSON.parse(readFileSync(new URL('../../.cadence/contrats/L1250.json', import.meta.url), 'utf8')) as { demande: string; points: (Pt & { n: number })[] };
  const deLaDemande = VRAI.points.filter((p) => p.source === 'demande'), tous = VRAI.points.map((p) => p.n);
  /** Le plan du dépôt d'essai porte les citations que les points « plan » du vrai contrat font du sien. */
  const PLAN = `lots:\n  - id: L1\n    title: essai\n    status: todo\n    notes:\n${VRAI.points.filter((p) => p.source === 'plan').map((p) => `      - { date: 2026-12-30, text: ${JSON.stringify(p.citation)} }`).join('\n')}\n`;
  const PORTE = 'porte:\n  test: test -f fait.txt\n', PRIVE = `${PORTE}run:\n  privateContract: true\n`;
  const commiter = (cwd: string, sujet: string) => { git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--allow-empty', '-qm', sujet); };
  const regler = (repo: string, yaml: string) => { writeFileSync(join(repo, 'cadence.yaml'), yaml); commiter(repo, 'réglage'); };
  function depotPrive(yaml = PRIVE): string {
    const repo = depot(); execFileSync('mkdir', ['-p', join(repo, '.cadence')]); writeFileSync(join(repo, '.cadence', 'raf.yaml'), PLAN); regler(repo, yaml); return repo;
  }
  const lecture = () => ({ points: VRAI.points.filter((p) => p.source === 'demande' || p.source === 'plan').map(({ texte, source, ou, citation }) => ({ texte, source, ou, citation })) });
  const N = lecture().points.length, premier = lecture().points.findIndex((p) => p.source === 'demande') + 1;
  /** Tout ce que le dépôt a commité, sur toutes ses branches : contenus et messages. */
  const commites = (repo: string) => normaliser(git(repo, 'log', '--all', '-p', '--format=%B'));
  const extraits = [VRAI.demande, ...deLaDemande.flatMap((p) => [p.citation, p.texte])].map(normaliser);
  const fuites = (repo: string) => { const t = commites(repo); return extraits.filter((x) => x.length >= 25 && t.includes(x)); };
  const copies = (repo: string) => join(repo, '.git', 'cadence', 'contrats');
  /** Une session qui change le contrat commité par `f`, tous ses points rendus d'abord. */
  const change = (f: (c: { demande?: string; points: Record<string, unknown>[] }) => void) => (cwd: string) => {
    travaille(tous)(cwd); const g = join(cwd, CONTRAT), c = JSON.parse(readFileSync(g, 'utf8')); f(c); writeFileSync(g, JSON.stringify(c, null, 2)); commiter(cwd, 'suite (L1)');
  };

  it('critères 1 et 2 : la clé réglée, ni la demande ni ses citations ni la consigne commune dans un commit ; la session a tout ; le run s\'intègre', () => {
    const repo = depotPrive(), sorties: string[] = [];
    const { e, appels } = lancer(repo, VRAI.demande, [travaille(tous)], fauxLecteur([lecture()]), { sorties });
    expect(e.etat).toBe('integre');
    expect(fuites(repo)).toEqual([]);
    const c = contrat(repo);
    expect(Object.keys(c)).toEqual(['lot', 'empreinte', 'points']); // ni demande, ni consigne, ni ⚠ (elles citent la demande)
    expect(c.points).toHaveLength(N);
    expect(c.points[premier - 1]).toEqual({ n: premier, source: 'demande', rendu: { fait: true, preuve: 'fait.txt:1' } });
    expect(c.points.filter((p: Pt) => p.source === 'plan').every((p: Pt) => p.citation && p.texte)).toBe(true); // le plan est déjà commité : ses points restent lisibles
    const brief = prompt(appels[0]);
    expect(brief).toContain(`<demande>\n${VRAI.demande}\n</demande>`);
    for (const p of deLaDemande) expect(brief).toContain(`[demande${p.ou ? `, ${p.ou}` : ''}] « ${p.citation} » — ${p.texte}`);
    expect(brief).toContain('Ce contrat est privé (run.privateContract)');
    expect(sorties.find((l) => l.startsWith('contrat du lot L1 ('))).toContain('sans la demande (run.privateContract), entier dans ');
  });

  it('critère 1 : sans la clé, ou à false, le contrat commité est celui d\'avant (demande, consigne, citations), sans copie locale', () => {
    for (const yaml of [PORTE, `${PORTE}run:\n  privateContract: false\n`]) {
      const repo = depotPrive(yaml);
      expect(lancer(repo, VRAI.demande, [travaille(tous)], fauxLecteur([lecture()])).e.etat).toBe('integre');
      expect(Object.keys(contrat(repo))).toEqual(['lot', 'consigne', 'demande', 'points', 'alertes']);
      expect(contrat(repo).demande).toBe(VRAI.demande);
      expect(contrat(repo).points[premier - 1].citation).toBe(lecture().points[premier - 1].citation);
      expect(existsSync(copies(repo))).toBe(false);
    }
  });

  it('une autre valeur que true ou false : refusée avant le worktree, sans lecture', () => {
    const repo = depotPrive(`${PORTE}run:\n  privateContract: oui\n`), lectures: { args: string[]; cwd: string }[] = [];
    expect(() => lancer(repo, VRAI.demande, [rien], fauxLecteur([lecture()], lectures as never))).toThrow('cadence.yaml : run.privateContract : true ou false attendu (reçu « oui »)');
    expect(lectures).toEqual([]);
    expect(git(repo, 'branch', '--list', 'cadence/*')).toBe('');
  });

  it('critère 3, avant la porte : un point sans rendu → une reprise qui a la demande et le texte du point, puis « contrat-incomplet »', () => {
    const repo = depotPrive(), avant = git(repo, 'rev-parse', 'main'), texte = lecture().points[premier - 1].texte;
    const { e, appels } = lancer(repo, VRAI.demande, [travaille(tous.filter((n) => n !== premier)), rien], fauxLecteur([lecture()]));
    expect(e.etat).toBe('contrat-incomplet');
    expect(git(repo, 'rev-parse', 'main')).toBe(avant);
    expect(e.detail).toBe(`contrat incomplet (L1254) : 1 point(s) sur ${N} sans rendu valable dans ${CONTRAT} :\n- point ${premier} (« ${texte} ») : sans rendu`);
    expect(appels).toHaveLength(2);
    expect(prompt(appels[1])).toContain(`<demande>\n${VRAI.demande}\n</demande>`);
    expect(prompt(appels[1])).toContain('Ne change que les champs "rendu"');
    expect(prompt(appels[1])).not.toContain('Ne change ni "demande"');
  });

  it('critère 3, avant l\'intégration : la correction d\'une porte rouge défait un rendu → « contrat-incomplet », rien d\'intégré', () => {
    const repo = depotPrive(), avant = git(repo, 'rev-parse', 'main');
    const defait = (cwd: string) => { const g = join(cwd, CONTRAT), c = JSON.parse(readFileSync(g, 'utf8')); c.points[premier - 1].rendu = null; writeFileSync(g, JSON.stringify(c)); writeFileSync(join(cwd, 'fait.txt'), 'ok'); commiter(cwd, 'corrige'); };
    const { e, appels } = lancer(repo, VRAI.demande, [travaille(tous, { fichier: 'autre.txt' }), defait], fauxLecteur([lecture()]));
    expect(prompt(appels[1])).toContain('est rouge');
    expect(prompt(appels[1])).toContain(`<demande>\n${VRAI.demande}\n</demande>`);
    expect(e.etat).toBe('contrat-incomplet');
    expect(e.detail).toContain(`- point ${premier} (« ${lecture().points[premier - 1].texte} ») : sans rendu`);
    expect(git(repo, 'rev-parse', 'main')).toBe(avant);
  });

  it('la session remet la demande dans le fichier commité (champ, citation, raison) → « contrat-incomplet », la cause dite', () => {
    const cite = deLaDemande.find((p) => normaliser(p.citation).length >= 40)!.citation, i = premier - 1;
    const e = lancer(depotPrive(), VRAI.demande, [change((c) => { c.demande = VRAI.demande; }), rien], fauxLecteur([lecture()])).e;
    expect(e.etat).toBe('contrat-incomplet');
    const g = join(e.worktree, CONTRAT), bon = JSON.parse(readFileSync(g, 'utf8')); delete bon.demande;
    /** Le contrôle du run, sur le même worktree, avec un autre changement du fichier commité. */
    const essai = (f: Parameters<typeof change>[0]) => {
      const c = structuredClone(bon); f(c); writeFileSync(g, JSON.stringify(c, null, 2)); git(e.worktree, 'reset', '-q', '--soft', 'main'); commiter(e.worktree, 'essai'); return controleContrat(e.worktree, 'L1', e.contrat!, 'main');
    };
    const cas: [Parameters<typeof change>[0], string][] = [
      [(c) => { c.demande = VRAI.demande; }, '- point 0 (« le fichier du contrat ») : « demande » en trop : contrat privé (run.privateContract), à retirer du fichier'],
      [(c) => { c.points[i].citation = cite; }, 'texte, source, ou ou citation changés depuis le lancement (contrat privé : le fichier commité ne les porte pas)'],
      [(c) => { c.points[i].note = cite; }, '« note » en trop : contrat privé'],
      // La même citation reformulée par sa typographie : guillemets et capitales, puis code en ligne.
      [(c) => { c.points[i].rendu = { fait: false, raison: `hors du lot : « ${cite.toUpperCase()} »` }; }, 'son rendu recopie la demande'],
      [(c) => { c.points[i].rendu = { fait: true, preuve: `fait.txt:1 (\`${cite}\`)` }; }, 'son rendu recopie la demande'],
      // Un mot en code ou en gras au milieu, le premier mot retiré : la même suite de mots.
      [(c) => { c.points[i].rendu = { fait: false, raison: cite.replace(/ (\p{L}+) /u, ' `$1` ') }; }, 'son rendu recopie la demande'],
      [(c) => { c.points[i].rendu = { fait: false, raison: cite.replace(/ (\p{L}+) /u, ' **$1** ') }; }, 'son rendu recopie la demande'],
      [(c) => { c.points[i].rendu = { fait: false, raison: cite.split(' ').slice(1).join(' ') }; }, 'son rendu recopie la demande'],
      [(c) => { c.points.push({ n: 999, texte: cite, rendu: { fait: true, preuve: 'fait.txt' } }); }, 'ajouté depuis le lancement : un contrat privé n\'en reçoit pas'],
    ];
    for (const [f, dit] of cas) { const c = essai(f); expect(c.ok, dit).toBe(false); expect(c.detail).toContain(dit); expect(c.detail.split('\n')).toHaveLength(3); expect(c.detail).toContain('les commits du run'); }
    expect(essai((c) => { c.points[i].rendu = { fait: false, raison: 'fait par un autre lot, le lead le sait' }; }).ok).toBe(true); // dit autrement : rien ne sonne
  });

  it('critère 3, relance : le contrat gardé sans lecture, la session retrouve tout de la copie locale ; un point défait rend le run incomplet', () => {
    const repo = depotPrive(), lectures: { args: string[]; cwd: string; env: NodeJS.ProcessEnv }[] = [], sorties: string[] = [];
    expect(lancer(repo, VRAI.demande, [travaille(tous)], fauxLecteur([lecture()])).e.etat).toBe('integre');
    const avant = git(repo, 'show', `main:${CONTRAT}`);
    const { e, appels } = lancer(repo, 'Une autre demande pour ce lot.', [commite('b.txt')], fauxLecteur([lecture()], lectures), { sorties });
    expect(e.etat).toBe('integre');
    expect(lectures).toEqual([]);
    expect(git(repo, 'show', `main:${CONTRAT}`)).toBe(avant);
    expect(prompt(appels[0])).toContain(`<demande>\n${VRAI.demande}\n</demande>`);
    expect(prompt(appels[0])).toContain(`${premier}. [demande`);
    expect(prompt(appels[0])).toContain(`« ${lecture().points[premier - 1].citation} » — ${lecture().points[premier - 1].texte} (rendu : fait, fait.txt:1)`);
    expect(sorties.some((l) => l.includes('la demande de ce run n\'est pas celle du contrat gardé'))).toBe(true);
    const defait = (cwd: string) => { const g = join(cwd, CONTRAT), c = JSON.parse(readFileSync(g, 'utf8')); c.points[0].rendu = null; writeFileSync(g, JSON.stringify(c)); commiter(cwd, 'défait'); };
    expect(lancer(repo, VRAI.demande, [defait, rien], fauxLecteur([lecture()], lectures)).e.etat).toBe('contrat-incomplet');
    expect(fuites(repo)).toEqual([]);
  });

  it('relance sans copie locale valable (autre clone, copie changée) : relu et réécrit, la ⚠ dit pourquoi, les rendus sont à refaire', () => {
    const repo = depotPrive();
    expect(lancer(repo, VRAI.demande, [travaille(tous)], fauxLecteur([lecture()])).e.etat).toBe('integre');
    const casser = [() => rmSync(copies(repo), { recursive: true }), () => { for (const f of readdirSync(copies(repo))) writeFileSync(join(copies(repo), f), readFileSync(join(copies(repo), f), 'utf8').replace('"n": 1', '"n": 7')); }];
    for (const c of casser) {
      c();
      const lectures: { args: string[]; cwd: string; env: NodeJS.ProcessEnv }[] = [], sorties: string[] = [];
      const { e, appels } = lancer(repo, VRAI.demande, [travaille([1]), rien], fauxLecteur([lecture()], lectures), { sorties });
      expect(lectures).toHaveLength(1);
      expect(sorties).toContain('  ⚠ contrat illisible au commit de départ (contrat privé, sans copie locale valable dans ce clone ; ses rendus sont à refaire) : réécrit');
      expect(prompt(appels[0])).toContain(`<demande>\n${VRAI.demande}\n</demande>`);
      expect(e.detail).toContain(`${N - 1} point(s) sur ${N} sans rendu valable`);
    }
    expect(fuites(repo)).toEqual([]);
  });

  it('la clé posée sur un contrat déjà commité avec la demande : réécrit sans elle, ses rendus gardés, la ⚠ dit que l\'historique la garde', () => {
    const repo = depotPrive(PORTE), sorties: string[] = [];
    expect(lancer(repo, VRAI.demande, [travaille(tous)], fauxLecteur([lecture()])).e.etat).toBe('integre');
    regler(repo, PRIVE);
    const { e, appels } = lancer(repo, VRAI.demande, [commite('b.txt')], fauxLecteur([lecture()]), { sorties });
    expect(e.etat).toBe('integre');
    const t = normaliser(git(repo, 'show', `main:${CONTRAT}`));
    expect(extraits.filter((x) => x.length >= 25 && t.includes(x))).toEqual([]);
    expect(contrat(repo).points[premier - 1].rendu).toEqual({ fait: true, preuve: 'fait.txt:1' });
    expect(sorties).toContain('  ⚠ le contrat déjà commité portait la demande : réécrit sans elle ; l\'historique git la garde');
    expect(prompt(appels[0])).toContain(`<demande>\n${VRAI.demande}\n</demande>`);
    // La clé retirée ensuite : le contrat privé est gardé tel quel, et contrôlé.
    const avant = git(repo, 'show', `main:${CONTRAT}`); regler(repo, PORTE);
    expect(lancer(repo, VRAI.demande, [commite('c.txt')], fauxLecteur([lecture()])).e.etat).toBe('integre');
    expect(git(repo, 'show', `main:${CONTRAT}`)).toBe(avant);
  });

  it('la source change entre la lecture et l\'usage : la clé commitée pendant la lecture compte ; retirée par la session, le contrat reste privé', () => {
    const repo = depotPrive(PORTE), lit = fauxLecteur([lecture()]);
    const { e } = lancer(repo, VRAI.demande, [(cwd) => { writeFileSync(join(cwd, 'cadence.yaml'), PORTE); travaille(tous)(cwd); }], (a, o) => { regler(repo, PRIVE); return lit(a, o); });
    expect(e.etat).toBe('integre');
    expect(fuites(repo)).toEqual([]);
    expect(Object.keys(contrat(repo))).toEqual(['lot', 'empreinte', 'points']);
  });

  it('la copie locale effacée pendant le run : la correction a quand même la demande et les citations, du lancement', () => {
    const repo = depotPrive();
    const efface = (cwd: string) => { travaille(tous, { fichier: 'autre.txt' })(cwd); rmSync(copies(repo), { recursive: true }); };
    const { e, appels } = lancer(repo, VRAI.demande, [efface, commite('fait.txt')], fauxLecteur([lecture()]));
    expect(e.etat).toBe('integre');
    expect(prompt(appels[1])).toContain(`<demande>\n${VRAI.demande}\n</demande>`);
    expect(prompt(appels[1])).toContain(`« ${lecture().points[premier - 1].citation} » — ${lecture().points[premier - 1].texte} (rendu : fait, autre.txt:1)`);
    const alertes = (i: number) => prompt(appels[i]).split('\n').filter((l) => l.startsWith('⚠ '));
    expect(alertes(0).length).toBeGreaterThan(0);
    expect(alertes(1)).toEqual(alertes(0));
  });

  it('deux contrats du même lot (un run rendu, puis une autre demande) ont deux copies : chacun retrouve la sienne', () => {
    const repo = depotPrive(), autre = 'Écris le fichier fait.txt pour le compte partagé.';
    const un = lancer(repo, VRAI.demande, [travaille([1]), rien], fauxLecteur([lecture()])).e;
    expect(un.etat).toBe('contrat-incomplet');
    expect(lancer(repo, autre, [travaille([1])], fauxLecteur([{ points: pts([autre]) }])).e.etat).toBe('integre');
    expect(readdirSync(copies(repo))).toHaveLength(2);
    git(repo, 'checkout', '-q', '-b', 'reprise', un.branche); // le lead repart de la branche du premier run : son contrat, pas celui de main
    const lectures: { args: string[]; cwd: string; env: NodeJS.ProcessEnv }[] = [];
    const { appels } = lancer(repo, VRAI.demande, [travaille(tous)], fauxLecteur([lecture()], lectures));
    expect(lectures).toEqual([]);
    expect(prompt(appels[0])).toContain(`<demande>\n${VRAI.demande}\n</demande>`);
    expect(prompt(appels[0])).not.toContain(autre);
  });

  it('la demande remise puis retirée : le commit qui la porte est refusé, et la commande citée, jouée telle quelle, rend le run intégrable', () => {
    const remise = change((c) => { c.demande = VRAI.demande; });
    const retire = (cwd: string) => { const g = join(cwd, CONTRAT), c = JSON.parse(readFileSync(g, 'utf8')); delete c.demande; writeFileSync(g, JSON.stringify(c)); commiter(cwd, 'retire'); };
    const seul = depotPrive(), un = lancer(seul, VRAI.demande, [remise, retire], fauxLecteur([lecture()])).e;
    expect(un.etat).toBe('contrat-incomplet');
    expect(un.detail).toContain('la retirer du fichier ne suffit pas');
    const detache = depotPrive(); git(detache, 'checkout', '-q', '--detach'); // cible « HEAD » : le commit de départ du run
    expect(lancer(detache, VRAI.demande, [remise, retire], fauxLecteur([lecture()])).e.detail).toContain('la retirer du fichier ne suffit pas');
    const repo = depotPrive(), commandes: string[] = [];
    const suit = (cwd: string, args: string[]) => {
      retire(cwd); const cmd = /git add -A && git reset --soft [0-9a-f]{40} && git commit -m "[^"]+"/.exec(args.join('\n'))![0]; commandes.push(cmd);
      execFileSync('bash', ['-c', cmd], { cwd, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    };
    expect(lancer(repo, VRAI.demande, [remise, suit], fauxLecteur([lecture()])).e.etat).toBe('integre');
    expect(commandes).toHaveLength(1);
    const main = normaliser(git(repo, 'log', 'main', '-p', '--format=%B'));
    expect(extraits.filter((x) => x.length >= 25 && main.includes(x))).toEqual([]);
  });

  it('clé retirée et copie locale absente : le contrat relu reste privé', () => {
    const repo = depotPrive();
    expect(lancer(repo, VRAI.demande, [travaille(tous)], fauxLecteur([lecture()])).e.etat).toBe('integre');
    regler(repo, PORTE); rmSync(copies(repo), { recursive: true });
    expect(lancer(repo, VRAI.demande, [travaille(tous, { fichier: 'b.txt' })], fauxLecteur([lecture()])).e.etat).toBe('integre');
    expect(fuites(repo)).toEqual([]);
  });

  it('clé posée sur un contrat en clair dont un rendu cite la demande : ce rendu est retiré avant le commit, la ⚠ le dit, la session le refait', () => {
    const repo = depotPrive(PORTE), sorties: string[] = [], cite = lecture().points[premier - 1].citation;
    expect(cite.length).toBeGreaterThan(25);
    expect(lancer(repo, VRAI.demande, [change((c) => { c.points[premier - 1].rendu = { fait: false, raison: `exclu : « ${cite} »` }; })], fauxLecteur([lecture()])).e.etat).toBe('integre');
    regler(repo, PRIVE); const avant = git(repo, 'rev-parse', 'main');
    expect(lancer(repo, VRAI.demande, [travaille([premier], { fichier: 'b.txt' })], fauxLecteur([lecture()]), { sorties }).e.etat).toBe('integre');
    expect(sorties).toContain('  ⚠ 1 rendu(s) du contrat commité recopiaient la demande : retirés, à refaire');
    const apres = normaliser(git(repo, 'log', '-p', '--format=%B', `${avant}..main`).split('\n').filter((l) => !l.startsWith('-')).join('\n'));
    expect(extraits.filter((x) => x.length >= 25 && apres.includes(x))).toEqual([]);
  });

  it('une raison qui nomme un fichier cité par la demande passe ; un point du plan qui redit la demande autrement ponctuée n\'est pas commité en clair', () => {
    const repo = depotPrive(), demande = 'Mets à jour docs/v2/2026-11-09-cadence-run.md pour ce lot. Écris le fichier `fait.txt` à la racine pour le compte partagé.';
    const redit = 'Écrire le fichier fait.txt à la racine pour le compte partagé';
    const points = [...pts(['docs/v2/2026-11-09-cadence-run.md']), { texte: redit, source: 'plan', ou: '', citation: lecture().points.find((p) => p.source === 'plan')!.citation }];
    const session = (cwd: string) => {
      travaille([2])(cwd); const g = join(cwd, CONTRAT), c = JSON.parse(readFileSync(g, 'utf8'));
      c.points[0].rendu = { fait: false, raison: 'docs/v2/2026-11-09-cadence-run.md n\'existe pas ici' }; writeFileSync(g, JSON.stringify(c)); commiter(cwd, 'suite');
    };
    expect(lancer(repo, demande, [session], fauxLecteur([{ points }])).e.etat).toBe('integre');
    expect(contrat(repo).points[1]).toEqual({ n: 2, source: 'plan', rendu: { fait: true, preuve: 'fait.txt:1' } });
  });

  it('clé mal formée commitée pendant la lecture : refusée, ce qui reste est dit, et la commande citée le retire', () => {
    const repo = depotPrive(PORTE), lit = fauxLecteur([lecture()]);
    let dit = '';
    try { lancer(repo, VRAI.demande, [rien], (a, o) => { regler(repo, `${PORTE}run:\n  privateContract: oui\n`); return lit(a, o); }); } catch (x) { dit = (x as Error).message; }
    expect(dit).toContain('run.privateContract : true ou false attendu (reçu « oui ») ; cadence.yaml a changé pendant la lecture du contrat, aucune session lancée');
    execFileSync('bash', ['-c', /git worktree remove .*(?= avant de relancer)/.exec(dit)![0]], { cwd: repo });
    expect(git(repo, 'branch', '--list', 'cadence/*')).toBe('');
  });

  it('la demande recopiée hors du contrat (fichier, message de commit) : le run s\'intègre, une ⚠ nomme où', () => {
    const repo = depotPrive(), sorties: string[] = [];
    const ecrit = (cwd: string) => { travaille(tous)(cwd); writeFileSync(join(cwd, 'notes é.md'), VRAI.demande); commiter(cwd, VRAI.demande); };
    expect(lancer(repo, VRAI.demande, [ecrit], fauxLecteur([lecture()]), { sorties }).e.etat).toBe('integre');
    expect(sorties).toContain('⚠ contrat privé (run.privateContract) : des mots de la demande sont commités hors du contrat, à relire : notes é.md, un message de commit');
  });

  // Défaut 1 de la relecture : le moteur joint au run la fiche ou la revue du lead, rangées hors du dépôt ; un plan peut n'être pas suivi par git.
  const HORS = 'Toujours jouer la porte ciblée avant de rendre, sans jamais toucher au plan du lead.';
  const BROUILLON = 'Le brouillon du lead nomme le client et son budget de l\'année.';
  const AJOUT = 'Le tarif négocié avec ce client reste entre nous.';
  const NOTE = 'Relancer le client vendredi avant midi, sans le dire ici.';
  const SUIVIE = 'Le bouton de validation est vert sur tous les écrans.';
  /** Une pièce hors du dépôt (la consigne), une pièce non suivie, une pièce suivie avec une ligne non commitée ; la lecture cite les quatre textes. */
  function avecPieces(repo: string) {
    const hors = join(depot(), 'consigne.md');
    writeFileSync(hors, `${HORS}\n`); writeFileSync(join(repo, 'spec.md'), `${SUIVIE}\n`); commiter(repo, 'spec');
    writeFileSync(join(repo, 'spec.md'), `${SUIVIE}\n${AJOUT}\n`); writeFileSync(join(repo, 'brouillon.md'), `${BROUILLON}\n`);
    const cite = (source: string, citation: string): Pt => ({ texte: `Tenir : ${citation}`, source, ou: '', citation });
    const points = [cite(hors, HORS), cite(join(repo, 'brouillon.md'), BROUILLON), cite(join(repo, 'spec.md'), AJOUT), cite(join(repo, 'spec.md'), SUIVIE)];
    return { pieces: [hors, 'brouillon.md', 'spec.md'], points };
  }
  const tenus = (repo: string, textes: string[]) => textes.filter((t) => commites(repo).includes(normaliser(t)));

  it('défaut 1 : une pièce hors du dépôt, non suivie ou modifiée n\'est commitée ni en texte ni en citation ; une pièce commitée les garde', () => {
    const repo = depotPrive(), { pieces, points } = avecPieces(repo);
    const { e, appels } = lancer(repo, VRAI.demande, [travaille([1, 2, 3, 4])], fauxLecteur([{ points }]), { pieces });
    expect(e.etat).toBe('integre');
    expect(tenus(repo, [HORS, BROUILLON])).toEqual([]);
    const rendu = { fait: true, preuve: 'fait.txt:1' };
    expect(contrat(repo).points).toEqual([{ n: 1, source: 'consigne.md', rendu }, { n: 2, rendu }, { n: 3, rendu },
      { n: 4, texte: `Tenir : ${SUIVIE}`, source: 'spec.md', ou: '', citation: SUIVIE, rendu }]);
    for (const t of [HORS, BROUILLON, AJOUT]) expect(prompt(appels[0])).toContain(`« ${t} » — Tenir : ${t}`); // la session a tout
  });

  it('défaut 1 : une note du plan pas encore commitée, ou un plan non suivi par git, ne passe pas dans le contrat', () => {
    const plan = (note: string) => `lots:\n  - id: L1\n    title: essai\n    status: todo\n    notes:\n      - ${JSON.stringify(note)}\n`;
    const commitee = 'La porte reste ciblée sur les fichiers du lot.';
    const points = [commitee, NOTE].map((c): Pt => ({ texte: `Tenir : ${c}`, source: 'plan', ou: '', citation: c }));
    const essai = (prepare: (repo: string) => void) => {
      const repo = depotPrive(); prepare(repo);
      expect(lancer(repo, VRAI.demande, [travaille([1, 2])], fauxLecteur([{ points }])).e.etat).toBe('integre');
      return repo;
    };
    const ajoutee = essai((repo) => {
      writeFileSync(join(repo, '.cadence', 'raf.yaml'), plan(commitee)); commiter(repo, 'plan');
      writeFileSync(join(repo, '.cadence', 'raf.yaml'), `${plan(commitee)}      - ${JSON.stringify(NOTE)}\n`);
    });
    expect(contrat(ajoutee).points.map((p: Pt) => p.citation)).toEqual([commitee, undefined]);
    expect(git(ajoutee, 'show', `main:${CONTRAT}`)).not.toContain(NOTE);
    const nonSuivi = essai((repo) => {
      git(repo, 'rm', '-q', '--cached', '.cadence/raf.yaml'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plan hors git');
      writeFileSync(join(repo, '.cadence', 'raf.yaml'), `${plan(commitee)}      - ${JSON.stringify(NOTE)}\n`);
    });
    expect(git(nonSuivi, 'show', `main:${CONTRAT}`)).not.toContain(NOTE);
    expect(git(nonSuivi, 'show', `main:${CONTRAT}`)).not.toContain(commitee);
  });

  it('défaut 1 : la clé posée sur un contrat en clair retire aussi les textes d\'une pièce hors du dépôt', () => {
    const repo = depotPrive(PORTE), { pieces, points } = avecPieces(repo);
    expect(lancer(repo, VRAI.demande, [travaille([1, 2, 3, 4])], fauxLecteur([{ points }]), { pieces }).e.etat).toBe('integre');
    expect(contrat(repo).points[0].citation).toBe(HORS); // en clair sans la clé, comme avant
    writeFileSync(join(repo, 'cadence.yaml'), PRIVE); // ce seul fichier : le brouillon reste non suivi
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'réglage', '--', 'cadence.yaml');
    expect(lancer(repo, VRAI.demande, [commite('b.txt')], fauxLecteur([{ points }])).e.etat).toBe('integre');
    const t = normaliser(git(repo, 'show', `main:${CONTRAT}`));
    expect([HORS, BROUILLON, AJOUT].filter((x) => t.includes(normaliser(x)))).toEqual([]);
    expect(contrat(repo).points[3].citation).toBe(SUIVIE);
  });

  // Défaut 2 (Codex) et ses voisins : une clé laissée vide n'est pas lue comme false.
  it('défaut 2 : « privateContract: » vide ou « ~ » est refusée avant le worktree, avec et sans lot, et commitée pendant la lecture', () => {
    for (const vide of ['privateContract:', 'privateContract: ~', 'privateContract: null']) {
      const repo = depotPrive(`${PORTE}run:\n  ${vide}\n`), lectures: { args: string[]; cwd: string }[] = [];
      const dit = 'cadence.yaml : run.privateContract : true ou false attendu (reçu « null »)';
      expect(() => lancer(repo, VRAI.demande, [rien], fauxLecteur([lecture()], lectures as never))).toThrow(dit);
      expect(() => executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([commite('fait.txt')]), out: () => {}, attendre: null })).toThrow(dit);
      expect(lectures).toEqual([]);
      expect(git(repo, 'branch', '--list', 'cadence/*')).toBe('');
    }
    const repo = depotPrive(PORTE), avant = lecture(), lit = fauxLecteur([avant]);
    expect(() => lancer(repo, VRAI.demande, [rien], (a, o) => { regler(repo, `${PORTE}run:\n  privateContract:\n`); return lit(a, o); }))
      .toThrow('true ou false attendu (reçu « null ») ; cadence.yaml a changé pendant la lecture du contrat, aucune session lancée');
    expect(fuites(repo)).toEqual([]);
  });

  it('défaut 2 : la session d\'un run sans lot qui vide la clé n\'est pas intégrée', () => {
    const repo = depotPrive(), avant = git(repo, 'rev-parse', 'main');
    const vide = (cwd: string) => { writeFileSync(join(cwd, 'cadence.yaml'), PRIVE.replace('true', '~')); writeFileSync(join(cwd, 'fait.txt'), 'ok'); commiter(cwd, 'config'); };
    const e = executerRun({ repo, demande: 'Mets la configuration à jour.', exec: fauxClaude([vide, rien]), out: () => {}, attendre: null });
    expect(e.etat).toBe('porte-rouge');
    expect(git(repo, 'rev-parse', 'main')).toBe(avant);
  });

  it('défaut 2 : une clé mal nommée sous run: est refusée avant le worktree, le contrat ne part pas en clair', () => {
    const repo = depotPrive(`${PORTE}run:\n  privateContracts: true\n`), lectures: { args: string[]; cwd: string }[] = [];
    expect(() => lancer(repo, VRAI.demande, [rien], fauxLecteur([lecture()], lectures as never))).toThrow('cadence.yaml : run.privateContracts inconnu (attendu : ');
    expect(lectures).toEqual([]);
    expect(git(repo, 'branch', '--list', 'cadence/*')).toBe('');
  });

  // Défaut 3 (Codex) : la citation masquée d'un point, sous le seuil de 25 caractères, restait dans son rendu. Vrai point 56 du contrat de L1297.
  const COURT = JSON.parse(readFileSync(new URL('../../.cadence/contrats/L1297.json', import.meta.url), 'utf8')).points[55] as Pt & { rendu: { preuve: string } };

  it('défaut 3 : la citation courte d\'un point, recopiée dans son rendu, est refusée ; retirée puis encore dans un commit, aussi', () => {
    expect(COURT.citation.length).toBeLessThan(25);
    const demande = `Il y a ${COURT.citation} par passage. Écris le fichier fait.txt pour le compte partagé.`;
    const points = pts([COURT.citation, 'Écris le fichier fait.txt pour le compte partagé.']);
    const rend = (preuve: string) => (cwd: string) => {
      travaille([1, 2])(cwd); const g = join(cwd, CONTRAT), c = JSON.parse(readFileSync(g, 'utf8'));
      c.points[0].rendu = { fait: true, preuve }; writeFileSync(g, JSON.stringify(c)); commiter(cwd, 'suite');
    };
    const recopie = COURT.rendu.preuve.replace(/^\S+/, 'fait.txt:1');
    const reste = lancer(depotPrive(), demande, [rend(recopie), rien], fauxLecteur([{ points }])).e;
    expect(reste.etat).toBe('contrat-incomplet');
    expect(reste.detail).toContain('- point 1 (« une seule relecture ») : son rendu recopie la demande');
    const retiree = lancer(depotPrive(), demande, [rend(recopie), rend('fait.txt:1')], fauxLecteur([{ points }])).e;
    expect(retiree.etat).toBe('contrat-incomplet');
    expect(retiree.detail).toContain('la retirer du fichier ne suffit pas');
    expect(lancer(depotPrive(), demande, [rend('fait.txt:1 (relecture unique)')], fauxLecteur([{ points }])).e.etat).toBe('integre');
  });

  it('défaut 3 : la clé posée sur un contrat en clair retire le rendu qui porte la citation courte de son point', () => {
    const repo = depotPrive(PORTE), sorties: string[] = [];
    const demande = `Il y a ${COURT.citation} par passage.`, points = pts([COURT.citation]);
    const rend = (preuve: string) => (cwd: string) => {
      travaille([1])(cwd); const g = join(cwd, CONTRAT), c = JSON.parse(readFileSync(g, 'utf8'));
      c.points[0].rendu = { fait: true, preuve }; writeFileSync(g, JSON.stringify(c)); commiter(cwd, 'suite');
    };
    expect(lancer(repo, demande, [rend(COURT.rendu.preuve.replace(/^\S+/, 'fait.txt:1'))], fauxLecteur([{ points }])).e.etat).toBe('integre');
    regler(repo, PRIVE);
    expect(lancer(repo, demande, [travaille([1], { fichier: 'b.txt' })], fauxLecteur([{ points }]), { sorties }).e.etat).toBe('integre');
    expect(sorties).toContain('  ⚠ 1 rendu(s) du contrat commité recopiaient la demande : retirés, à refaire');
    expect(git(repo, 'show', `main:${CONTRAT}`)).not.toContain(COURT.citation);
  });

  it('L1334 : la clé posée sur un contrat en clair, puis la relance, retirent la raison qui porte « git am --3way » (vrais points 2 et 11 de L1127)', () => {
    const vrais = JSON.parse(readFileSync(new URL('../../.cadence/contrats/L1127.json', import.meta.url), 'utf8')).points as (Pt & { rendu: { raison: string } })[];
    const repo = depotPrive(PORTE), sorties: string[] = [], points = pts([vrais[1].citation, vrais[10].citation]), demande = 'Applique avec git am --3way. Rien d\'autre.';
    const rend = (raison: string) => (cwd: string) => {
      travaille([1, 2], { fichier: 'b.txt' })(cwd); const g = join(cwd, CONTRAT), c = JSON.parse(readFileSync(g, 'utf8'));
      c.points[1].rendu = { fait: false, raison }; writeFileSync(g, JSON.stringify(c)); writeFileSync(join(cwd, 'fait.txt'), 'ok\n'); commiter(cwd, 'suite');
    };
    expect(lancer(repo, demande, [rend(vrais[10].rendu.raison)], fauxLecteur([{ points }])).e.etat).toBe('integre');
    expect(git(repo, 'show', `main:${CONTRAT}`)).toContain('git am --3way');
    regler(repo, PRIVE);
    const refus = lancer(repo, demande, [rend(vrais[10].rendu.raison), rien], fauxLecteur([{ points }]), { sorties }).e;
    expect(sorties).toContain('  ⚠ 1 rendu(s) du contrat commité recopiaient la demande : retirés, à refaire');
    expect(refus.etat).toBe('contrat-incomplet');
    expect(refus.detail).toContain('- point 2 (« Rien d\'autre. ») : son rendu recopie la demande');
    expect(lancer(repo, demande, [rend('tenu sauf une ligne, après l\'application du patch')], fauxLecteur([{ points }])).e.etat).toBe('integre');
    expect(git(repo, 'show', `main:${CONTRAT}`)).not.toContain('git am --3way');
  });

  it('lecture en échec : le contrat réduit (la demande entière en citation) n\'est pas commité non plus', () => {
    const repo = depotPrive();
    const { e, appels } = lancer(repo, VRAI.demande, [travaille([1, 2])], fauxLecteur(['limite']));
    expect(e.etat).toBe('integre');
    expect(fuites(repo)).toEqual([]);
    expect(prompt(appels[0])).toContain(`1. [demande] « ${VRAI.demande} » — Tenir tout ce que demande la demande`);
  });
});
