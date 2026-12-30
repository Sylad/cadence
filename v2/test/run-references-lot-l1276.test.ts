// L1276 (#104, pro) : avec --lot, les mots de references.run se cherchent dans le titre et les notes du lot, plus dans la demande : la consigne commune du
// lead, la même pour tous les lots, y citait des mots et joignait leurs documents à chacun (vécu du 28-12 : 81 080 caractères lus avant la première
// écriture), pendant qu'un lot « isobars » restait sans le sien. Et docs/analyse.md n'est pas joint quand la demande ou le lot donne la commande exacte.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { consigneAnalyse, DOC_ANALYSE } from '../../scripts/commandes-du-brief.mjs';
import { BORNE_OCTETS } from '../../scripts/pieces-run.mjs';
import { aiguiller } from '../src/run/aiguillage.js';
import { cmdRun } from '../src/run/cli.js';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';

type Appel = { args: string[]; env: NodeJS.ProcessEnv };
/** Extrait mot pour mot de la consigne commune des briefs du lead, celle du run de L1276 (30-12) : elle ne parle pas du lot. */
const CONSIGNE = 'relis chaque doc, carte.md et aide de la CLI qui décrit le comportement changé, et corrige la phrase devenue fausse ; '
  + 'essaie deux entités voisines du même nom (projet et worktree homonyme, L11 contre L118, beta:L18).';
/** Titre de L1276 au plan (.cadence/raf.yaml) : il cite un lot « isobars » privé de son document. */
const TITRE = '#104 (pro) : le run --lot compare les mots de references: avec le titre et les notes du lot, pas seulement avec la demande. Vécu chez le pro le 28-12 : un lot « isobars » privé de son document.';
const REFS = 'porte:\n  test: test -f fait.txt\nreferences:\n  run:\n    - { mots: [carte.md, worktree], docs: [docs/carte.md] }\n    - { mots: [isobars, isobares], docs: [docs/isobars.md] }\n';
const q = (s: string) => JSON.stringify(s);
const PLAN = `version: 1\nproject: x\nprefix: L\nlots:\n  - id: L11\n    title: ${q(TITRE)}\n    status: todo\n  - id: L118\n    title: Ajouter un bouton\n    status: todo\n`
  + '  - id: L12\n    title: Tracés\n    status: todo\n    notes:\n      - { date: 2026-12-28, text: "les ISOBARES du niveau 250" }\n'
  + '  - id: L13\n    title: Parent isobars\n    status: todo\n    tasks:\n      - { id: L13/t1, title: Libellé, status: todo }\n      - { id: L13/t2, title: "Trait des `isobars`", status: todo }\n';

function projet(fichiers: Record<string, string> = {}): string {
  const repo = depot();
  const tous = { 'cadence.yaml': REFS, '.cadence/raf.yaml': PLAN, 'docs/carte.md': '# carte\n', 'docs/isobars.md': '# isobars\n', ...fichiers };
  for (const [f, t] of Object.entries(tous)) { mkdirSync(dirname(join(repo, f)), { recursive: true }); writeFileSync(join(repo, f), t); }
  git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'projet');
  return repo;
}
async function lancer(repo: string, ...args: string[]) {
  const l: string[] = [], appels: Appel[] = [];
  const io = { cwd: repo, env: {}, now: () => new Date(), out: (x: string) => l.push(x), err: (x: string) => l.push(x) };
  const code = await cmdRun(args, io, fauxClaude([commite('fait.txt')], appels));
  return { code, sortie: l.join('\n'), pieces: JSON.parse(appels[0]?.env.CADENCE_PIECES ?? '[]') as string[], etat: etats(repo).at(-1), brief: (appels[0]?.args ?? []).join('\n') };
}
const duLot = (repo: string, lot: string, demande = CONSIGNE) => aiguiller(demande, repo, [], false, { lot });

describe('L1276 — les mots de references.run se cherchent dans le lot', () => {
  it('la mesure : la consigne commune qui cite un mot n\'attache rien, et le titre du lot attache son document', async () => {
    const sans = await lancer(projet(), CONSIGNE, '--lot', 'L118');
    expect(sans.code, sans.sortie).toBe(0);
    expect(sans.etat).toMatchObject({ mode: 'leger', pieces: [], pieces_octets: {} });
    const avec = await lancer(projet(), CONSIGNE, '--lot', 'L11');
    expect(avec.code, avec.sortie).toBe(0);
    expect(avec.etat!.mode).toBe('complet');
    expect(avec.pieces).toEqual([join(avec.etat!.worktree, 'docs/isobars.md')]);
    expect(avec.etat!.pieces_octets).toEqual({ [avec.pieces[0]]: '# isobars\n'.length });
  });

  it('la ligne de lancement dit le mot écarté et le --piece qui le joint ; relancé avec, le document est joint et n\'est plus conseillé', async () => {
    const { sortie } = await lancer(projet(), CONSIGNE, '--lot', 'L118');
    expect(sortie).toContain('aucune référence dans le titre ou les notes du lot L118 ; mot de la demande absent du lot, document non joint (pour le joindre, relancer avec) : « carte.md » → --piece docs/carte.md)');
    const conseil = /→ (--piece) ([^\s)]+)/.exec(sortie)!.slice(1);
    const repo = projet(), r = await lancer(repo, CONSIGNE, '--lot', 'L118', ...conseil);
    expect(r.code, r.sortie).toBe(0);
    expect(r.pieces).toEqual([join(repo, 'docs/carte.md')]);
    expect(r.sortie).not.toContain('document non joint');
  });

  it('notes en liste, notes en texte, accents, casse, code en ligne : trouvés ; L11 n\'est pas L118 ; une sous-tâche est lue seule, son parent aussi', () => {
    const repo = projet();
    expect(duLot(repo, 'L12').pieces).toEqual(['docs/isobars.md']);
    expect(duLot(repo, 'L118').pieces).toEqual([]);
    expect(duLot(repo, 'L13/t1').pieces).toEqual([]);
    expect(duLot(repo, 'L13/t2').pieces).toEqual(['docs/isobars.md']);
    const texte = projet({ '.cadence/raf.yaml': 'version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: Tracés\n    status: todo\n    notes: "voir isobars"\n  - id: L2\n    title: Isobarsien\n    status: todo\n' });
    expect(duLot(texte, 'L1').pieces).toEqual(['docs/isobars.md']);
    expect(duLot(texte, 'L2').pieces).toEqual([]); // mot entier
  });

  it('plan au format du projet (plan.lots, plan.fields) : le titre et les notes sont lus sous ses clés', () => {
    const repo = projet({ 'cadence.yaml': `${REFS}plan:\n  path: plan.yaml\n  lots: taches\n  fields: { id: ref, title: titre, notes: suivi }\n`,
      'plan.yaml': 'taches:\n  - { ref: A1, titre: Trace les isobars }\n  - { ref: A2, titre: Bouton, suivi: [les isobars] }\n  - { ref: A3, titre: Bouton, autre: isobars }\n' });
    expect(['A1', 'A2', 'A3'].map((l) => duLot(repo, l).pieces.length)).toEqual([1, 1, 0]);
  });

  it('lot absent du plan, plan illisible : la demande est lue, et la raison le dit ; sans lot, la demande comme avant', () => {
    const repo = projet();
    expect(duLot(repo, 'L99')).toMatchObject({ pieces: ['docs/carte.md'], raison: 'carte.md → docs/carte.md ; lot L99 introuvable au plan : mots de references.run cherchés dans la demande' });
    expect(duLot(projet({ '.cadence/raf.yaml': 'lots: [' }), 'L11').raison).toContain('lot L11 introuvable au plan');
    expect(aiguiller(CONSIGNE, repo, []).raison).toBe('carte.md → docs/carte.md');
    expect(aiguiller('Un bouton', repo, []).raison).toBe('aucune référence dans la demande');
  });

  // Revue du 30-12, défaut 1 : `raf add` et `raf note` ne commitent jamais (docs/raf.md, « raf itself never commits »), le run lisait le plan commité de
  // son worktree : le lot ajouté y était introuvable, la demande relue, les documents de la consigne commune joints (#104). Entrées du plan écrites
  // comme raf les écrit (.cadence/raf.yaml, L1284 : id, title, status, estimate, created ; note : { date, text }, src/plan/plan.ts, note()).
  const AJOUT = '  - id: L119\n    title: "Tracer les isobars"\n    status: todo\n    estimate: 1\n    created: 2026-12-30\n';
  it('lot ajouté au plan sans commit (raf add) : le run le trouve, joint son document et pas ceux de la consigne commune ; le terminal dit la même chose', async () => {
    const repo = projet(), wt = join(dirname(repo), 'wt');
    git(repo, 'worktree', 'add', '-q', wt, 'HEAD');
    writeFileSync(join(repo, '.cadence/raf.yaml'), PLAN + AJOUT);
    const terminal = duLot(repo, 'L119'), run = aiguiller(CONSIGNE, wt, [], false, { lot: 'L119', principal: repo }); // cli.ts:128 puis run.ts:487
    expect([terminal.mode, terminal.pieces, terminal.notes]).toEqual(['complet', ['docs/isobars.md'], ['mot de la demande absent du lot, document non joint (pour le joindre, relancer avec) : « carte.md » → --piece docs/carte.md']]);
    expect([run.mode, run.pieces, run.notes]).toEqual([terminal.mode, terminal.pieces, terminal.notes]);
    const r = await lancer(repo, CONSIGNE, '--lot', 'L119');
    expect(r.code, r.sortie).toBe(0);
    expect(r.pieces).toEqual([join(r.etat!.worktree, 'docs/isobars.md')]);
    expect(r.sortie).not.toContain('introuvable au plan');
  });

  it('note ajoutée sans commit (raf note) : elle compte pour le run ; le plan relu au moment du run décide, pas ce que le terminal avait lu', async () => {
    const repo = projet(), wt = join(dirname(repo), 'wt'), plan = join(repo, '.cadence/raf.yaml');
    git(repo, 'worktree', 'add', '-q', wt, 'HEAD');
    const run = () => aiguiller(CONSIGNE, wt, [], false, { lot: 'L118', principal: repo });
    expect([duLot(repo, 'L118').pieces, run().pieces]).toEqual([[], []]);
    writeFileSync(plan, PLAN.replace('title: Ajouter un bouton\n    status: todo\n', 'title: Ajouter un bouton\n    status: todo\n    notes:\n      - { date: 2026-12-30, text: "trait des isobars" }\n'));
    expect(readFileSync(plan, 'utf8')).toContain('trait des isobars');
    expect(duLot(repo, 'L118').pieces).toEqual(['docs/isobars.md']);
    expect(run().pieces).toEqual(['docs/isobars.md']);
    expect(run().raison).not.toContain('sans commit');
    writeFileSync(plan, PLAN); // la note retirée entre le terminal et le run détaché : le run lit le plan de ce moment
    expect(run()).toMatchObject({ mode: 'leger', pieces: [] });
    const r = await lancer(repo, CONSIGNE, '--lot', 'L118');
    expect(r.etat, r.sortie).toMatchObject({ mode: 'leger', pieces: [] });
  });

  // Second avis, défaut 1 : `raf note L1126/t1` écrit dans les notes du lot parent, préfixe « [L1126/t1] » (src/plan/plan.ts, note()). Note recopiée du plan
  // de ce dépôt (.cadence/raf.yaml, L1126 : « [L1126/t1] Résultat attendu : docs/maquettes/salle/demo-v2.html … »).
  it('note d\'une sous-tâche, rangée par raf note chez son parent sous « [L13/t1] » : lue pour L13/t1, pas pour L13/t2 ni pour un lot voisin', () => {
    const notes = '    notes:\n      - { date: 2026-12-15, text: "[L13/t1] Résultat attendu : les isobars du niveau 250" }\n      - { date: 2026-12-15, text: "[L130/t1] carte.md" }\n      - "[L13/t10] carte.md"\n';
    const lot = (id: string) => `  - id: ${id}\n    title: Parent\n    status: todo\n${id === 'L13' ? notes : ''}    tasks:\n      - { id: t1, title: Libellé, status: todo }\n      - { id: t2, title: Libellé, status: todo }\n      - { id: t10, title: Libellé, status: todo }\n`;
    const repo = projet({ '.cadence/raf.yaml': `version: 1\nproject: x\nprefix: L\nlots:\n${lot('L13')}${lot('L130')}` });
    expect(['L13/t1', 'L13/t2', 'L13/t10', 'L130/t1'].map((l) => duLot(repo, l, 'Un bouton').pieces)).toEqual([['docs/isobars.md'], [], ['docs/carte.md'], []]);
    expect(duLot(repo, 'L13/t1', 'Un bouton').raison).toBe('isobars → docs/isobars.md');
  });

  it('trop de texte à cause d\'un mot du lot : le refus dit de le retirer du titre ou des notes ; retiré, le run part', async () => {
    const gros = { 'docs/isobars.md': 'x'.repeat(BORNE_OCTETS + 1) }, repo = projet(gros);
    const r = await lancer(repo, CONSIGNE, '--lot', 'L12');
    expect(r.code).toBe(1);
    expect(r.sortie).toContain('ne pas citer son mot (« isobares ») dans le titre ou les notes du lot L12');
    expect(r.etat).toBeUndefined();
    const suite = await lancer(projet({ ...gros, '.cadence/raf.yaml': PLAN.replace('les ISOBARES du niveau 250', 'le niveau 250') }), CONSIGNE, '--lot', 'L12');
    expect(suite.code, suite.sortie).toBe(0);
  });

  // Relecture de L1276 : le plan réel écrit la sous-tâche « id: t1 » sous son lot (.cadence/raf.yaml, L412 : t1 et t2), le lead la nomme « L412/t1 »
  it('sous-tâche écrite « id: t1 » sous son lot : --lot L13/t2 lit la sienne, pas celle du lot voisin ; t1 seul, porté par deux lots, est introuvable', () => {
    const lot = (id: string, t1: string, t2: string) => `  - id: ${id}\n    title: Parent\n    status: todo\n    tasks:\n      - { id: t1, title: ${q(t1)}, status: todo }\n      - { id: t2, title: ${q(t2)}, status: todo }\n`;
    const repo = projet({ '.cadence/raf.yaml': `version: 1\nproject: x\nprefix: L\nlots:\n${lot('L12', 'Les isobars', 'Libellé')}${lot('L13', 'Libellé', 'Trait des `isobars`')}` });
    expect(['L12/t1', 'L12/t2', 'L13/t1', 'L13/t2'].map((l) => duLot(repo, l).pieces.length)).toEqual([1, 0, 0, 1]);
    expect(duLot(repo, 'L13/t2').raison).toContain('isobars → docs/isobars.md');
    expect(duLot(repo, 't1').raison).toContain('lot t1 introuvable au plan');
    expect(duLot(repo, 'L1/t2').raison).toContain('lot L1/t2 introuvable au plan');
  });

  it('un mot de plusieurs mots est trouvé à travers un retour à la ligne des notes', () => {
    const repo = projet({ 'cadence.yaml': 'references:\n  run:\n    - { mots: [carte des vents], docs: [docs/isobars.md] }\n',
      '.cadence/raf.yaml': `version: 1\nproject: x\nprefix: L\nlots:\n  - { id: L1, title: Tracés, status: todo, notes: ${q('la carte des\n  vents')} }\n  - { id: L2, title: la carte des ventes, status: todo }\n` });
    expect(['L1', 'L2'].map((l) => duLot(repo, l).pieces.length)).toEqual([1, 0]);
  });

  it('un document conseillé au nom à espaces est cité pour le shell', () => {
    const repo = projet({ 'cadence.yaml': 'references:\n  run:\n    - { mots: [worktree], docs: ["docs/ma carte.md", docs/absent.md] }\n', 'docs/ma carte.md': 'x' });
    expect(duLot(repo, 'L118').raison).toContain('« worktree » → --piece \'docs/ma carte.md\'');
    expect(duLot(repo, 'L118').raison).not.toContain('absent.md');
  });
});

describe('L1276 — docs/analyse.md et la commande exacte', () => {
  const piece = (demande: string) => consigneAnalyse(depot(), demande, undefined, false).piece;
  it('commande exacte : la doc n\'est pas jointe, le paragraphe reste', () => {
    for (const d of ['Lance `cadence analyse --init` et commite la base', 'Lance cadence analyse --init.', 'joue « cadence analyse --contre main » puis corrige', 'cadence analyse --init --outil eslint --contre main',
      'Adopte l\'analyse statique : npx cadence analyse --init\net commite', 'cadence analyse --outil eslint, puis tsc']) {
      expect(piece(d), d).toBeUndefined();
      expect(consigneAnalyse(depot(), d, undefined, false).texte, d).toMatch(/^Analyse statique : `cadence analyse`.*restent au lead/);
    }
  });
  it('commande citée sans être donnée (nue, --help, mode du lead, valeur à remplir) : la doc est jointe', () => {
    for (const d of ['Adopte cadence analyse', 'Adopte l\'analyse statique', 'Déclare la clé analyse: de cadence.yaml', 'lis cadence analyse --help', 'cadence analyse --contre <ref>', 'cadence analyse --contre',
      'cadence analyse --init --ecrire', 'cadence analyse --ecrire', 'cadence analyse --migrer --contre main', 'cadence analyse `--init`', 'cadence analyse --initial', 'cadence analyse --contre=main']) expect(piece(d), d).toBe(DOC_ANALYSE);
  });
  it('valeur entre guillemets, commande en gras : exacte ; gabarit, ou commande exacte à côté d\'un mode du lead : la doc est jointe', () => {
    for (const d of ['cadence analyse --contre "main"', 'cadence analyse --outil \'eslint\'', '**cadence analyse --init**', 'cadence analyse --contre origin/main', 'cadence analyse --contre HEAD~1',
      'Adopte cadence analyse : lance `cadence analyse --init`']) expect(piece(d), d).toBeUndefined();
    for (const d of ['cadence analyse --contre ...', 'cadence analyse --contre REF', 'cadence analyse --contre ref', 'cadence analyse --outil NOM', 'cadence analyse --contre {ref}', 'cadence analyse --contre $REF',
      'cadence analyse --init, puis cadence analyse --ecrire']) expect(piece(d), d).toBe(DOC_ANALYSE);
  });
  it('commande exacte, même niée ou racontée : le brief dit où est la doc, à lire au besoin ; elle existe', () => {
    for (const d of ['Lance cadence analyse --init', 'ne lance pas cadence analyse --init']) {
      const { texte } = consigneAnalyse(depot(), d, undefined, false), doc = /Documentation, à lire au besoin : (\S+\.md)/.exec(texte);
      expect(doc?.[1], d).toBe(DOC_ANALYSE);
      expect(readFileSync(doc![1], 'utf8')).toContain('cadence analyse');
    }
    expect(consigneAnalyse(depot(), 'Adopte cadence analyse', undefined, false).texte).not.toContain('au besoin');
  });
  it('commande exacte dans une note du lot : mode léger, rien à lire', async () => {
    const plan = 'version: 1\nproject: x\nprefix: L\nlots:\n  - id: L2\n    title: Adopter cadence analyse\n    status: todo\n    notes:\n      - { date: 2026-11-24, text: "lot d adoption : cadence analyse --init" }\n';
    const r = await lancer(projet({ '.cadence/raf.yaml': plan }), 'Fais le lot', '--lot', 'L2');
    expect(r.etat, r.sortie).toMatchObject({ mode: 'leger', pieces: [] });
  });
  // Relecture du correctif du 30-12 : la doc de cadence analyse suivait encore le plan commité du worktree, et ignorait la note d'une sous-tâche.
  const LOT = (id: string, titre: string) => `  - id: ${id}\n    title: ${titre}\n    status: todo\n    estimate: 1\n    created: 2026-12-30\n`;
  it('lot ajouté sans commit dont le titre donne la commande exacte : terminal, run et brief ne joignent pas la doc ; titre qui la cite nue : tous la joignent', async () => {
    const D = 'Lis la doc de cadence analyse au besoin.';
    for (const [titre, mode, pieces] of [['Jouer cadence analyse --init puis tracer', 'leger', []], ['Adopter cadence analyse', 'complet', [DOC_ANALYSE]]] as const) {
      const repo = projet(), wt = join(dirname(repo), 'wt'), demande = pieces.length ? 'Fais le lot' : D;
      git(repo, 'worktree', 'add', '-q', wt, 'HEAD');
      writeFileSync(join(repo, '.cadence/raf.yaml'), PLAN + LOT('L119', titre));
      const terminal = aiguiller(demande, repo, [], false, { lot: 'L119' }), run = aiguiller(demande, wt, [], false, { lot: 'L119', principal: repo });
      expect([terminal.mode, terminal.pieces], titre).toEqual([mode, pieces]);
      expect([run.mode, run.pieces], titre).toEqual([mode, pieces]);
      const r = await lancer(repo, demande, '--lot', 'L119');
      expect(r.etat, r.sortie).toMatchObject({ mode, pieces });
      expect(r.brief.includes(`Pièce jointe : ${DOC_ANALYSE}`), titre).toBe(pieces.length > 0);
    }
  });
  it('note d\'une sous-tâche rangée chez son parent (« [L13/t1] ») : sa commande exacte, ou sa mention de l\'analyse, vaut pour L13/t1 seule', () => {
    const plan = (note: string) => `version: 1\nproject: x\nprefix: L\nlots:\n  - id: L13\n    title: Parent\n    status: todo\n    notes:\n      - { date: 2026-12-15, text: "[L13/t1] ${note}" }\n`
      + '    tasks:\n      - { id: t1, title: Libellé, status: todo }\n      - { id: t2, title: Libellé, status: todo }\n';
    const piece = (note: string, demande: string, lot: string) => consigneAnalyse(projet({ '.cadence/raf.yaml': plan(note) }), demande, lot, false).piece;
    expect(piece('lancer cadence analyse --init', 'Lis la doc de cadence analyse au besoin.', 'L13/t1')).toBeUndefined();
    expect(piece('lancer cadence analyse --init', 'Lis la doc de cadence analyse au besoin.', 'L13/t2')).toBe(DOC_ANALYSE);
    expect(piece('adopter cadence analyse', 'Fais le lot', 'L13/t1')).toBe(DOC_ANALYSE);
    expect(piece('adopter cadence analyse', 'Fais le lot', 'L13/t2')).toBeUndefined();
    expect(piece('adopter cadence analyse', 'Fais le lot', 'L13')).toBe(DOC_ANALYSE);
  });
  it('l\'état note la taille de la doc jointe', async () => {
    const r = await lancer(projet(), 'Adopte cadence analyse', '--lot', 'L118');
    expect(r.etat!.pieces_octets).toEqual({ [DOC_ANALYSE]: statSync(DOC_ANALYSE).size });
    expect(readFileSync(DOC_ANALYSE).length).toBe(r.etat!.pieces_octets![DOC_ANALYSE]);
  });
});
