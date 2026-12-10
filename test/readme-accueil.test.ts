import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkLinks, DOC_PAGES } from '../scripts/check-links.mjs';

const root = join(import.meta.dirname, '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');
const readme = read('README.md');

const PAGES = ['raf', 'porte', 'deliver', 'spec', 'lead', 'stabilite'];
// L856 (retrait des vagues R7) : les titres et phrases des pages de la vague (orchestrate*.md) et des comportements retirés avec elles ne se
// retrouvent plus, par décision ; chacun est nommé ici, tout autre titre ou phrase perdu reste une faute.
const RETIRES_L856_TITRES = ['orchestrate', 'The spec step of a lot with `screen:`', 'The spec step of a lot with `spec: true`', 'The mockup review: before any code',
  'The accept step: red acceptance tests and their lock', 'The downstream briefs: sheet, rule → test → green, conformity, Hypothèses', 'A lot whose work is in a neighbouring repository'];
const RETIRES_L856_PHRASES = ['A small lot (`estimate` ≤ 0.5 or `quickwin`) gets one single Opus pass', 'Failing tests (reported red, or red when `orchestrate.test`',
  'The exception never covers the acceptation of the lot in progress', '**Stacked lots** (L76)', 'ate** runs a lot through spec, review, code and UX passes',
  "short because Chrome's Unix sockets live there", 'ots of one repository in parallel, each in its own git worktree', 'keeps one lot at a time in ',
  'While a wave r', 'dence orchestrate` calls it before the review', '`, L317), the lead by hand; a document outside', 'waves of sessions: budgets, spec, accept and review steps'];
const retire = (liste: string[], x: string) => liste.some((r) => x.includes(r));

/** Lignes de texte de l’introduction : du début du README (le titre `# cadence` est à l’offset 0) à la première section `## `, hors titre, lignes vides, balises (`<picture>`, `<source>`, `<img>`, indentées ou non), images et citations. */
const lignesIntro = (texte: string): string[] => {
  const fin = texte.indexOf('\n## ');
  const intro = texte.slice(0, fin === -1 ? undefined : fin);
  return intro.split('\n').slice(1).map((l) => l.trim()).filter((l) => l && !l.startsWith('<') && !l.startsWith('!') && !l.startsWith('>'));
};

describe('README en page d’accueil (L232)', () => {
  it('R1 — le README tient en moins de 5 ko (il en pesait 208 101, puis 11 800 après L232) et la mesure avant/après est écrite', () => {
    expect(statSync(join(root, 'README.md')).size).toBeLessThan(5 * 1024);
    const m = read('docs/mesures/readme-accueil-2026-10-16.md');
    expect(m).toContain('208 101');
  });

  it('R2 — l’accueil dit ce que fait l’outil en 5 lignes au plus, puis montre le cycle d’un lot (cadence run) et le rôle du lead', () => {
    const lignes = lignesIntro(readme);
    expect(lignes.length, lignes.join('\n')).toBeGreaterThan(0);
    expect(lignes.length, lignes.join('\n')).toBeLessThanOrEqual(5);
    for (const v of ['light', 'dark']) {
      expect(readme).toContain(`docs/cycle-run-${v}.svg`); // 2.0.0 : le cycle de cadence run (avant : docs/cycle-vague-*.svg)
      const svg = read(`docs/cycle-run-${v}.svg`);
      for (const mot of ['cadence run', 'references', 'session', 'gate', 'integrate', 'deliver', 'lead']) expect(svg.toLowerCase(), mot).toContain(mot);
    }
  });

  it('R2 — le compte des lignes d’introduction rougit quand l’introduction dépasse 5 lignes (mutation d’une copie du README)', () => {
    const base = lignesIntro(readme).length;
    const mute = readme.replace('\n## Start', '\n' + Array.from({ length: 6 }, (_, i) => `Une ligne de plus, numéro ${i}.`).join('\n') + '\n\n## Start');
    expect(mute).not.toBe(readme);
    expect(lignesIntro(mute).length).toBe(base + 6);
    expect(lignesIntro(mute).length).toBeGreaterThan(5);
  });

  it('R3 — les trois commandes de départ sont dans un bloc de code de l’accueil', () => {
    const debut = readme.slice(readme.indexOf('\n## Start'), readme.indexOf('\n## ', readme.indexOf('\n## Start') + 5));
    expect(debut).toMatch(/```[\s\S]*raf[\s\S]*```/);
    const bloc = /```[a-z]*\n([\s\S]*?)```/.exec(debut)?.[1] ?? '';
    expect(bloc.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length).toBe(3);
  });

  it('R4 — un sommaire renvoie vers les pages docs/ raf, porte, deliver, spec, lead et stabilité', () => {
    for (const p of PAGES) {
      expect(readme, p).toContain(`docs/${p}.md`);
      expect(existsSync(join(root, `docs/${p}.md`)), p).toBe(true);
    }
    expect(DOC_PAGES).toEqual(expect.arrayContaining(PAGES.map((p) => `docs/${p}.md`)));
  });

  it('R5 — « What’s new » : le README renvoie à docs/whats-new.md, où chaque version tient en deux lignes au plus, avec renvoi au CHANGELOG', () => {
    expect(readme).not.toContain("## What's new");
    expect(readme).toContain('docs/whats-new.md');
    const page = read('docs/whats-new.md');
    const debut = page.indexOf('## In two lines');
    expect(debut).toBeGreaterThan(-1);
    const section = page.slice(debut, page.indexOf('\n## ', debut + 5) === -1 ? undefined : page.indexOf('\n## ', debut + 5));
    const versions = section.split('\n').filter((l) => /^- \*\*\d+\.\d+\.\d+\*\*/.test(l));
    expect(versions.length).toBeGreaterThanOrEqual(8);
    for (const v of versions) expect(v.length, v.slice(0, 40)).toBeLessThanOrEqual(2 * 100 + 40);
    expect(section).toContain('CHANGELOG.md');
    expect(section).toMatch(/\*\*1\.6\.0\*\*/);
  });

  it('R6 — le contenu d’avant L232 n’est pas perdu (README + docs/)', () => {
    // README d’avant L232, figé (test/fixtures/readme-avant-L232.json) : chaque titre et chaque phrase-clé se retrouve dans README + docs/*.md
    const avant: { titres: string[]; phrases: string[] } = JSON.parse(read('test/fixtures/readme-avant-L232.json'));
    expect(avant.titres.length).toBeGreaterThanOrEqual(30);
    expect(avant.phrases.length).toBeGreaterThanOrEqual(15);
    const sources = ['README.md', ...readdirSync(join(root, 'docs')).filter((f: string) => f.endsWith('.md')).map((f: string) => `docs/${f}`)];
    const texte = sources.map((p: string) => read(p)).join('\n');
    const titres = new Set([...texte.matchAll(/^#{1,6} (.*)$/gm)].map((m) => m[1].trim()));
    for (const t of avant.titres.filter((x) => !retire(RETIRES_L856_TITRES, x))) expect(titres.has(t), `titre perdu : ${t}`).toBe(true);
    const plat = texte.replace(/\s+/g, ' ');
    for (const f of avant.phrases.filter((x) => !retire(RETIRES_L856_PHRASES, x))) expect(plat.includes(f.replace(/\s+/g, ' ')), `phrase perdue : ${f.slice(0, 60)}`).toBe(true);
  });

  it('R9 — aucun renvoi en texte du code ni des gabarits ne pointe vers une section déplacée du README', () => {
    // cli.ts ne garde que le dispatch : les textes d'aide vivent dans les modules de src/cli/
    const cli = ['src/cli.ts', ...readdirSync(join(root, 'src/cli')).filter((f: string) => f.endsWith('.ts')).map((f: string) => `src/cli/${f}`)].map((p: string) => read(p)).join('\n');
    expect(cli).not.toMatch(/« cadence\.yaml » dans le README/);
    expect(cli).toContain('docs/deliver.md');
    expect(cli).not.toMatch(/correspondance des champs, voir le README/);
    expect(cli).toContain('docs/raf.md');
    for (const f of ['fiche.yaml', 'fiche-back.yaml']) expect(read(`templates/${f}`), f).toContain('docs/spec.md');
    expect(read('templates/acceptation-runner.mjs')).toContain('docs/acceptation.md');
    for (const f of ['fiche.yaml', 'fiche-back.yaml', 'acceptation-runner.mjs']) expect(read(`templates/${f}`), f).not.toMatch(/du README de cadence|dans le README de cadence/);
  });

  it('R7 — le paquet npm publie les pages docs/ que le README cite', () => {
    const files: string[] = JSON.parse(read('package.json')).files;
    // tout fichier docs/ visé par un lien, une image ou un srcset du README (ancre retirée)
    const cites = new Set([...readme.matchAll(/(docs\/[\w./-]+?\.(?:md|svg))/g)].map((m) => m[1]));
    expect(cites.size).toBeGreaterThanOrEqual(10);
    for (const f of cites) expect(files, f).toContain(f);
    for (const f of ['docs/cycle-run-light.svg', 'docs/cycle-run-dark.svg', 'docs/raf.md', 'docs/stabilite.md', 'docs/porte.md']) expect(cites.has(f), f).toBe(true);
  });

  it('R8 — aucun lien relatif ni ancre cassé dans le README et les pages docs/', () => {
    expect(checkLinks(root)).toEqual([]);
  });

  it('R8 — le contrôle voit un fichier absent, une ancre absente et une image absente', () => {
    const d = mkdtempSync(join(tmpdir(), 'liens-'));
    try {
      mkdirSync(join(d, 'docs'));
      writeFileSync(join(d, 'README.md'), '# t\n[a](docs/x.md) [b](docs/y.md#nope) <img src="docs/z.svg">\n```\n[c](docs/jamais.md)\n```\n');
      writeFileSync(join(d, 'docs/y.md'), '# Titre\n');
      const errs: string[] = checkLinks(d, ['README.md']);
      expect(errs.length).toBe(3);
      expect(errs.join('\n')).toMatch(/docs\/x\.md/);
      expect(errs.join('\n')).toMatch(/#nope/);
      expect(errs.join('\n')).toMatch(/docs\/z\.svg/);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it('R8 — la CI tests.yml lance le contrôle des liens', () => {
    const y = read('.github/workflows/tests.yml');
    expect(y).toContain('scripts/check-links.mjs');
    expect(execFileSync('node', [join(root, 'scripts/check-links.mjs')], { cwd: root, encoding: 'utf8' })).toMatch(/0 lien cassé/);
  });

  // L326 (règle de Sylvain, 25-10 : « faut pas fuir les gens avec le readme ») : le README est une page d'accueil lisible, pas une référence.
  const sansCode = (texte: string): string => texte.replace(/```[\s\S]*?```/g, '');

  it('R10 — lisibilité : le README tient en 64 lignes, aucune ligne de texte ne dépasse 160 caractères, un seul schéma', () => {
    const lignes = readme.split('\n');
    expect(lignes.length).toBeLessThanOrEqual(64);
    for (const l of lignes.filter((x) => !x.trim().startsWith('<'))) expect(l.length, l.slice(0, 50)).toBeLessThanOrEqual(160);
    // L1126 (revue 7b0f5b83) : le GIF de la salle (docs/salle-des-machines.gif, demandé par Sylvain le 10-12) est une image animée, pas un schéma ;
    // un seul <picture> porte un schéma (SVG), et le seul autre est le GIF
    const pictures = readme.match(/<picture>(?:(?!<\/picture>)[\s\S])*<\/picture>/g) ?? [];
    expect(pictures.filter((p) => p.includes('.svg')).length).toBe(1);
    expect(pictures.filter((p) => !p.includes('.svg')).map((p) => /src="([^"]+)"/.exec(p)?.[1])).toEqual(['docs/salle-des-machines.gif']);
  });

  it('R10 — lisibilité : aucune option détaillée dans le README (TMPDIR, worktrees, clés de configuration, drapeaux, migrate)', () => {
    const texte = sansCode(readme);
    for (const mot of ['TMPDIR', 'worktree', 'cadence.yaml', 'raf migrate', 'raf title', 'lead hold', 'docs.sync']) expect(texte, mot).not.toContain(mot);
    expect(texte).not.toMatch(/\s--[a-z]|orchestrate\.(?!md)/);
  });

  it('R10 — lisibilité : le contrôle rougit sur un README trop long, trop large ou chargé d’options (mutation d’une copie)', () => {
    const trop = (t: string) => t.split('\n').length > 64 || t.split('\n').some((l) => !l.trim().startsWith('<') && l.length > 160) || /TMPDIR|\s--[a-z]|orchestrate\.(?!md)/.test(sansCode(t));
    expect(trop(readme)).toBe(false);
    expect(trop(readme + '\n'.repeat(65))).toBe(true);
    expect(trop(readme + '\n' + 'x'.repeat(161))).toBe(true);
    expect(trop(readme + '\nUse `TMPDIR` for it.')).toBe(true);
    expect(trop(readme + '\nRun orchestrate --dry-run first.')).toBe(true);
    expect(trop(readme + '\nSet orchestrate.worktrees in the config.')).toBe(true);
  });

  it('R11 — rien du README d’avant L326 n’est perdu : chaque titre et chaque phrase-clé de son contenu se retrouve dans docs/', () => {
    const avant: { titres: string[]; phrases: string[] } = JSON.parse(read('test/fixtures/readme-avant-L326.json'));
    expect(avant.titres.length).toBeGreaterThanOrEqual(3);
    expect(avant.phrases.length).toBeGreaterThanOrEqual(20);
    const texte = readdirSync(join(root, 'docs')).filter((f: string) => f.endsWith('.md')).map((f: string) => read(`docs/${f}`)).join('\n');
    const plat = texte.replace(/\s+/g, ' ');
    const titres = new Set([...texte.matchAll(/^#{1,6} (.*)$/gm)].map((m) => m[1].trim()));
    for (const t of avant.titres.filter((x) => !retire(RETIRES_L856_TITRES, x))) expect(titres.has(t), `titre perdu : ${t}`).toBe(true);
    for (const f of avant.phrases.filter((x) => !retire(RETIRES_L856_PHRASES, x))) expect(plat.includes(f.replace(/\s+/g, ' ')), `phrase perdue : ${f.slice(0, 60)}`).toBe(true);
  });

  it('R12 — l’agent doc-keeper écrit dans docs/ ; le README ne reçoit qu’un lien', () => {
    const agent = read('agents/doc-keeper.md');
    expect(agent).toMatch(/README[^\n]*(only a link|a link only)/i);
    expect(agent).toMatch(/behaviour[^\n]*docs\//);
    expect(read('docs/news.md')).toMatch(/README[^\n]*(only a link|a link only)/i);
  });

  it('R13 — l’introduction renvoie à l’étude de cas de cadence sur le site codex, version anglaise (L921, D-42)', () => {
    const intro = lignesIntro(readme).join(' ');
    expect(intro).toMatch(/\[[^\]]+\]\(https:\/\/claude-code-codex-25m\.pages\.dev\/en\/case-studies\/cadence\/\)/);
    // la version française (sans /en/) n’est pas celle du README anglais
    expect(intro).not.toContain('pages.dev/case-studies/cadence');
  });
});
