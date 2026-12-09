import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { buildNews, loadEntries, newsData } from '../src/news/news.js';
import { git } from './session-harness.js';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

// L939 — fichiers dérivés oubliés au commit du lead, vécu deux fois le 27-11 : codex L113 (entrée docs/nouveautes commitée sans
// frontend/public/nouveautes-data/nouveautes.json régénéré) et ol-companion L273 (« git commit -- .cadence/raf.yaml » sans le plan.json
// que plan.onWrite venait de régénérer) ; chaque fois la porte du livreur a rougi. (1) toute écriture de raf qui laisse un dérivé modifié dit
// la commande qui le commite avec le plan ; (2) cadence news new et raf ux disent la commande qui régénère ; (3) le pre-commit refuse.

afterEach(cleanupTempDirs);

function cli(repo: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: repo, env: { RAF_TODAY: '2026-12-08' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-08T10:00:00Z') });
  return { code: code as number, out: out.join('\n'), err: err.join('\n') };
}

const ONWRITE = "plan:\n  onWrite: { command: 'mkdir -p pub && cp .cadence/raf.yaml pub/plan.json', files: [pub/plan.json] }\n";
const NEWS_JSON = 'pub/news/nouveautes.json';
const GENERATED = 'plan:\n  generated: [pub/news]\n  regenerate: npm run news\n';

/** Un dépôt au plan commité (L1 à faire), au cadence.yaml `config`, tout commité. */
function depot(config: string) {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), config);
  cli(repo, 'init', '--project', 'demo');
  cli(repo, 'add', 'Lot un');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'chore: plan');
  return repo;
}

/** Le pre-commit de raf sur l'index tel qu'il est. */
const preCommit = (repo: string) => cli(repo, 'hook', 'pre-commit');

/** Publie les Nouveautés de l'arbre comme `cadence news build` dans pub/news. */
function publish(repo: string) {
  const dir = join(repo, 'docs/nouveautes');
  buildNews(newsData('demo', loadEntries(dir), '2026-12-08 10:00'), dir, join(repo, 'pub/news'));
}

/** Une entrée des Nouveautés du lot L1, au texte `body`. */
function entry(repo: string, body: string) {
  mkdirSync(join(repo, 'docs/nouveautes'), { recursive: true });
  const text = `---\ntitle: Lot un\ndate: 2026-12-08\ncreated: 2026-12-08T10:00+00:00\nlots: [L1]\nnocapture: rien à voir\n---\n${body}\n`;
  writeFileSync(join(repo, 'docs/nouveautes/2026-12-08-lot-un.md'), text);
  return 'docs/nouveautes/2026-12-08-lot-un.md';
}

describe('(1) une écriture de raf qui laisse un dérivé modifié dit la commande de commit avec lui', () => {
  it('raf start avec plan.onWrite : la ligne « à commiter » cite pub/plan.json avec le plan', () => {
    const repo = depot(ONWRITE);
    const r = cli(repo, 'start', 'L1');
    expect(r.code).toBe(0);
    expect(r.out).toContain("git add -- .cadence/raf.yaml pub/plan.json && git commit -m 'plan: L1 démarré' -- .cadence/raf.yaml pub/plan.json");
  });

  it('raf add et raf note : le lot nommé est celui créé, puis celui de la note', () => {
    const repo = depot(ONWRITE);
    expect(cli(repo, 'add', 'Lot deux').out).toContain("git commit -m 'plan: L2 ajouté' -- .cadence/raf.yaml pub/plan.json");
    expect(cli(repo, 'note', 'L1', 'une note').out).toContain("git commit -m 'plan: L1 note ajoutée'");
  });

  it('sans dérivé déclaré, raf start reste silencieux sur le commit (sortie inchangée)', () => {
    const repo = depot('');
    expect(cli(repo, 'start', 'L1').out).toBe('L1 → doing');
  });
});

describe('(2) cadence news new et raf ux disent la commande qui régénère', () => {
  it('news new : les dérivés à commiter avec l\'entrée et la commande plan.regenerate', () => {
    const repo = depot(GENERATED);
    const r = cli(repo, 'news', 'new', 'L1');
    expect(r.code).toBe(0);
    expect(r.out).toContain("l'entrée écrite, avant son commit : régénérer (npm run news) puis commiter avec elle pub/news");
  });

  it('news new sans plan.regenerate : dit de la déclarer ; sans dérivé : rien de plus que le chemin', () => {
    expect(cli(depot('plan:\n  generated: [pub/news]\n'), 'news', 'new', 'L1').out).toContain('aucune commande : déclarer plan.regenerate');
    expect(cli(depot(''), 'news', 'new', 'L1').out.split('\n')).toHaveLength(1);
  });

  it('raf ux : plan.regenerate rejoué par raf (L991), la commande proposée commite le plan avec la Nouveauté publiée régénérée', () => {
    const repo = depot('plan:\n  generated: [pub/news]\n  regenerate: \'echo x >> pub/news/nouveautes.json\'\n');
    mkdirSync(join(repo, 'pub/news'), { recursive: true });
    writeFileSync(join(repo, NEWS_JSON), '{}\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'chore: news');
    cli(repo, 'ux', 'enable');
    git(repo, 'commit', '-qam', 'chore: ux');
    const r = cli(repo, 'ux', 'L1', 'conforme');
    // Rejouée après `raf ux enable` (commité avec), puis après le verdict.
    expect(readFileSync(join(repo, NEWS_JSON), 'utf8')).toBe('{}\nx\nx\n');
    expect(r.out).toContain("git add -- .cadence/raf.yaml pub/news/nouveautes.json && git commit -m 'plan: L1 verdict UX enregistré'");
  });
});

describe('(3) le pre-commit refuse le plan ou une entrée commités sans le dérivé à jour', () => {
  it('plan commité seul alors que plan.onWrite a régénéré pub/plan.json : refusé, le geste nommé ; avec lui : accepté', () => {
    const repo = depot(ONWRITE);
    cli(repo, 'start', 'L1');
    git(repo, 'add', '.cadence/raf.yaml');
    const r = preCommit(repo);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('commit du plan sans pub/plan.json, que plan.onWrite a régénéré');
    expect(r.err).toContain('git add -- pub/plan.json');
    git(repo, 'add', 'pub/plan.json');
    expect(preCommit(repo).code).toBe(0);
  });

  it('un commit sans le plan n\'est pas concerné par plan.onWrite', () => {
    const repo = depot(ONWRITE);
    cli(repo, 'start', 'L1');
    writeFileSync(join(repo, 'a.txt'), 'a\n');
    git(repo, 'add', 'a.txt');
    expect(preCommit(repo).code).toBe(0);
  });

  it('entrée ajoutée sans nouveautes.json régénéré : refusé ; régénéré et ajouté : accepté', () => {
    const repo = depot(GENERATED);
    publish(repo);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'chore: news vides');
    const file = entry(repo, 'Ce qui change.');
    git(repo, 'add', file);
    const r = preCommit(repo);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`commit de ${file} sans ${NEWS_JSON} à jour`);
    expect(r.err).toContain('régénérer (npm run news) puis ajouter pub/news/nouveautes.json au commit');
    publish(repo);
    git(repo, 'add', 'pub/news');
    expect(preCommit(repo).code).toBe(0);
  });

  it('texte de l\'entrée changé après la régénération : refusé ; l\'horodatage « generated » seul ne compte pas', () => {
    const repo = depot(GENERATED);
    const file = entry(repo, 'Avant.');
    publish(repo);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'docs: nouveauté');
    entry(repo, 'Après.');
    git(repo, 'add', file);
    expect(preCommit(repo).code).not.toBe(0);
    // Régénéré à une autre minute : seul l'horodatage diffère du reste, l'entrée est à jour.
    const dir = join(repo, 'docs/nouveautes');
    buildNews(newsData('demo', loadEntries(dir), '2026-12-09 11:11'), dir, join(repo, 'pub/news'));
    git(repo, 'add', 'pub/news');
    expect(preCommit(repo).code).toBe(0);
    expect(JSON.parse(readFileSync(join(repo, NEWS_JSON), 'utf8')).generated).toBe('2026-12-09 11:11');
  });

  it('entrée retirée encore publiée : refusé', () => {
    const repo = depot(GENERATED);
    const file = entry(repo, 'Texte.');
    publish(repo);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'docs: nouveauté');
    git(repo, 'rm', '-q', file);
    expect(preCommit(repo).err).toContain(`commit de ${file} sans ${NEWS_JSON} à jour`);
  });

  it('dérivé qui n\'est pas au format de cadence news build : au moins un chemin dérivé doit être dans le commit', () => {
    const repo = depot('plan:\n  generated: [pub/autre]\n');
    mkdirSync(join(repo, 'pub/autre'), { recursive: true });
    writeFileSync(join(repo, 'pub/autre/data.json'), '[]\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'chore: dérivé');
    const file = entry(repo, 'Texte.');
    git(repo, 'add', file);
    const r = preCommit(repo);
    expect(r.err).toContain(`commit de ${file} sans fichier dérivé des Nouveautés (pub/autre)`);
    writeFileSync(join(repo, 'pub/autre/data.json'), '[1]\n');
    git(repo, 'add', 'pub/autre');
    expect(preCommit(repo).code).toBe(0);
  });

  it('aucun dérivé déclaré : une entrée seule passe', () => {
    const repo = depot('');
    git(repo, 'add', entry(repo, 'Texte.'));
    expect(preCommit(repo).code).toBe(0);
  });
});

// Revue L939 (passe 1) : les Nouveautés publiées se cherchent aussi dans plan.files (ol-companion, warhammer40k), et sans rien
// déclarer (codex) ; un plan.json de plan.onWrite.files ne dérive pas des Nouveautés ; un projet dans un sous-dossier du dépôt est gardé.
describe('revue L939 : où le projet publie ses Nouveautés', () => {
  const OL = `${ONWRITE}  files: [${NEWS_JSON}]\n`;

  /** Le dépôt `config` avec pub/news publié (entrée `Avant.` commitée si `withEntry`), puis l'entrée réécrite à `Après.` et seule dans l'index. */
  function entryStagedAlone(config: string, withEntry = true) {
    const repo = depot(config);
    const file = withEntry ? entry(repo, 'Avant.') : null;
    publish(repo);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'docs: nouveautés');
    const staged = entry(repo, 'Après.');
    git(repo, 'add', staged);
    return { repo, file: file ?? staged };
  }

  it('ol-companion : nouveautes.json dans plan.files, plan.json seul dans onWrite.files — refusé pour nouveautes.json, jamais pour plan.json', () => {
    const { repo, file } = entryStagedAlone(OL);
    const r = preCommit(repo);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`commit de ${file} sans ${NEWS_JSON} à jour`);
    expect(r.err).not.toContain('pub/plan.json');
    publish(repo);
    git(repo, 'add', NEWS_JSON);
    expect(preCommit(repo).code).toBe(0);
  });

  it('plan.onWrite seul (plan.json), aucun nouveautes.json : une entrée seule passe (le plan.json n\'est pas réclamé)', () => {
    const repo = depot(ONWRITE);
    git(repo, 'add', entry(repo, 'Texte.'));
    const r = preCommit(repo);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
  });

  it('codex : rien de déclaré, un nouveautes.json suivi publie ce dossier — refusé tant qu\'il n\'est pas régénéré', () => {
    const { repo, file } = entryStagedAlone('');
    expect(preCommit(repo).err).toContain(`commit de ${file} sans ${NEWS_JSON} à jour`);
    publish(repo);
    git(repo, 'add', 'pub/news');
    expect(preCommit(repo).code).toBe(0);
  });

  it('codex : un nouveautes.json suivi qui publie autre chose (slug absent du dossier) ou rien n\'est pas pris pour la copie', () => {
    const repo = depot('');
    mkdirSync(join(repo, 'fixtures/a'), { recursive: true });
    mkdirSync(join(repo, 'fixtures/b'), { recursive: true });
    writeFileSync(join(repo, 'fixtures/a/nouveautes.json'), JSON.stringify({ entries: [{ slug: 'ailleurs', title: 'x' }] }));
    writeFileSync(join(repo, 'fixtures/b/nouveautes.json'), JSON.stringify({ entries: [] }));
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'test: fixtures');
    git(repo, 'add', entry(repo, 'Texte.'));
    expect(preCommit(repo).code).toBe(0);
    expect(cli(repo, 'news', 'new', 'L1', '--title', 'Autre').out.split('\n')).toHaveLength(1);
  });

  it('cadence news new nomme le nouveautes.json (plan.files ou non déclaré), jamais le plan.json de onWrite', () => {
    const { repo } = entryStagedAlone(OL);
    const said = cli(repo, 'news', 'new', 'L1', '--title', 'Autre').out;
    expect(said).toContain(`commiter avec elle ${NEWS_JSON}`);
    expect(said).not.toContain('pub/plan.json');
    const codex = entryStagedAlone('').repo;
    expect(cli(codex, 'news', 'new', 'L1', '--title', 'Autre').out).toContain(`déclarer plan.regenerate) puis commiter avec elle ${NEWS_JSON}`);
  });

  it('pre-commit lancé depuis un sous-dossier du dépôt : la racine reste celle de git, le plan et l\'entrée sont gardés pareil', () => {
    const repo = depot(ONWRITE);
    cli(repo, 'start', 'L1');
    git(repo, 'add', '.cadence/raf.yaml');
    mkdirSync(join(repo, 'src/a'), { recursive: true });
    const sub = join(repo, 'src/a');
    expect(cli(sub, 'hook', 'pre-commit').err).toContain('git add -- pub/plan.json');
    git(repo, 'add', 'pub/plan.json');
    expect(cli(sub, 'hook', 'pre-commit').code).toBe(0);
    const { repo: codex, file } = entryStagedAlone('');
    mkdirSync(join(codex, 'src'), { recursive: true });
    expect(cli(join(codex, 'src'), 'hook', 'pre-commit').err).toContain(`commit de ${file} sans ${NEWS_JSON} à jour`);
  });

  it('cadence news new dans une session de cadence run (L807) : lit le worktree du run, où l\'entrée va et où vit le nouveautes.json', () => {
    const main = depot('');
    const wt = join(tempDir(), 'demo-run');
    git(main, 'worktree', 'add', '-q', '-b', 'cadence/run-1', wt, 'HEAD');
    entry(wt, 'Texte.');
    publish(wt);
    git(wt, 'add', '-A');
    git(wt, 'commit', '-q', '-m', 'docs: nouveauté du run');
    const out: string[] = [];
    const code = run(['news', 'new', 'L1', '--title', 'Autre'], { cwd: main, env: { RAF_TODAY: '2026-12-08', CADENCE_CLONE: wt }, out: (l) => out.push(l), err: (l) => out.push(l), now: () => new Date('2026-12-08T10:00:00Z') });
    expect(code).toBe(0);
    expect(out.join('\n')).toContain(`commiter avec elle ${NEWS_JSON}`);
  });
});
