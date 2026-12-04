import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readAgents } from '../src/session-claude/launch.js';
import { readDocsConfig } from '../src/docsync/docs-config.js';

import { tempDir } from './helpers.js';
import { docText } from './docs-text.js';

const root = join(import.meta.dirname, '..');
const AGENT = readFileSync(join(root, 'agents', 'doc-keeper.md'), 'utf8');

describe('agent bibliothécaire (agents/doc-keeper.md, L306)', () => {
  it('R1 — l\'agent est livré avec le paquet, avec les outils d\'écriture et sans sous-agent', () => {
    const agents = readAgents(join(root, 'agents'));
    expect(Object.keys(agents)).toContain('doc-keeper');
    const tools = agents['doc-keeper'].tools ?? [];
    expect(tools).toEqual(expect.arrayContaining(['Read', 'Grep', 'Glob', 'Bash', 'Edit', 'Write']));
    expect(tools).not.toContain('Agent');
    expect(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).files).toContain('agents');
  });

  it('R2 — il lit le diff du lot et la carte des documents du projet (docs.sync, README, docs/, CHANGELOG, Nouveautés)', () => {
    for (const mot of ['docs.sync', 'README', 'docs/', 'CHANGELOG', 'Nouveautés', 'diff']) expect(AGENT, mot).toContain(mot);
  });

  it('R3 — session d\'écriture : il met les documents à jour et commite ; lecture seule : il les liste sans rien modifier', () => {
    expect(AGENT).toMatch(/read-only/i);
    expect(AGENT).toMatch(/list/i);
    expect(AGENT).toContain('explicit paths');
  });

  it('R4 — un document hors dépôt : seulement par la configuration (docs.articles), et il propose un lot sans l\'écrire dans le plan', () => {
    expect(AGENT).toContain('docs.articles');
    expect(AGENT).not.toContain('describedBy');
    expect(AGENT).toMatch(/never write[^.]*plan|never[^.]*raf add/i);
    expect(AGENT).toMatch(/propose/i);
  });

  it('R5 — rien de propre à un dossier : l\'agent ne nomme aucun projet ni dossier de Sylvain', () => {
    for (const mot of ['maritime', 'sladoire', 'developpeur', 'claude-code-codex', 'aetherwx', 'finance-tracker']) expect(AGENT.toLowerCase(), mot).not.toContain(mot);
  });

  it('R6 — le README et docs/lead.md décrivent (la page orchestrate-cycle retirée avec les vagues, L856) le bibliothécaire et la clé docs.articles qu\'il partage avec la livraison', () => {
    const doc = docText();
    expect(doc).toContain('doc-keeper');
    expect(doc).not.toContain('describedBy');
    expect(readFileSync(join(root, 'docs', 'lead.md'), 'utf8')).toContain('docs.articles');
    expect(readFileSync(join(root, 'CHANGELOG.md'), 'utf8')).toContain('L306');
  });
});

describe('une seule clé pour les documents hors dépôt : docs.articles (L306, L308)', () => {
  const file = () => join(tempDir(), 'cadence.yaml');

  it('R7 — absente par défaut : fichier absent ou sans la clé, aucune entrée', () => {
    const f = file();
    expect(readDocsConfig(f).articles).toBeUndefined();
    writeFileSync(f, 'priority: [cadence]\n');
    expect(readDocsConfig(f).articles).toBeUndefined();
  });

  it('R8 — « ce projet est aussi décrit par tel fichier de tel dépôt » : les entrées de docs.articles du projet', () => {
    const f = file();
    writeFileSync(f, 'docs:\n  articles:\n    - { repo: ../site, file: src/etudes/cadence.mdx }\n');
    expect(readDocsConfig(f).articles).toEqual([{ repo: '../site', file: 'src/etudes/cadence.mdx' }]);
  });

  it('R9 — l\'ancienne clé describedBy (jamais publiée) est refusée avec le chemin de migration vers docs.articles', () => {
    const f = file();
    writeFileSync(f, 'describedBy:\n  - { project: a, repo: b, file: c }\n');
    expect(() => readDocsConfig(f)).toThrow(/describedBy.*docs\.articles/);
  });
});

describe('le lead appelle le bibliothécaire à la main (L306)', () => {
  const skill = readFileSync(join(root, 'skills', 'lead', 'SKILL.md'), 'utf8');
  const point = skill.split('\n').find((l) => l.startsWith('0. For a lot that comes back')) ?? '';

  it('R20 — le skill lead fait lire docs.articles du cadence.yaml du projet et passer la carte hors dépôt (chemins absolus) au bibliothécaire', () => {
    expect(point).not.toBe('');
    expect(point).toContain('docs.articles');
    expect(point).not.toContain('describedBy');
    expect(point).toMatch(/absolute/);
    expect(point).toMatch(/entries/);
    expect(point).toMatch(/no entry/);
  });

  it('R25 — overview.md (le détail du README, L326) sans ligne blanche perdue entre deux puces, docs/stabilite.md range doc-keeper et la clé', () => {
    const readme = readFileSync(join(root, 'docs', 'overview.md'), 'utf8').split('\n');
    const i = readme.findIndex((l) => l.startsWith('- **doc-keeper**'));
    expect(readme[i - 1]).toMatch(/^- /);
    const stab = readFileSync(join(root, 'docs', 'stabilite.md'), 'utf8');
    expect(stab).toContain('doc-keeper');
    expect(stab).toContain('docs.articles');
  });
});
