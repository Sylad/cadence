// L1363, critères 6 et 7 de la fiche : l'aide, docs/inquisition.md (avec son schéma), le fragment de changelog et le skill lead disent la commande telle
// qu'elle est ; le paquet publie le journal des refus que src/ importe ; rien de propre au dossier de l'auteur dans le code ni la doc.
// Source : les fichiers du dépôt eux-mêmes, lus tels quels.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdInquisition } from '../src/cli/inquisition-commands.js';
import { lireInquisition } from '../src/inquisition/inquisition-config.js';
import type { EarlyCtx } from '../src/cli/context.js';
import { entreeDuLot } from './changelog-section.js';

const REPO = join(import.meta.dirname, '..');
const lire = (f: string) => readFileSync(join(REPO, f), 'utf8');
const SOUS = ['faits', 'juger', 'guet', 'registre', 'expier'];

function usage(): string {
  try {
    void cmdInquisition({ rest: [], values: {}, io: { env: {}, cwd: REPO, out: () => {}, now: () => new Date() } } as unknown as EarlyCtx);
  } catch (e) { return (e as Error).message; }
  throw new Error('cadence inquisition sans sous-commande aurait dû refuser');
}

describe('L1363 — aide, doc, changelog et skill de cadence inquisition', () => {
  it('l\'aide de cadence (src/cli.ts) porte chaque forme de l\'usage que la commande rend à un appel mal formé, options comprises', () => {
    const aide = lire('src/cli.ts').split('\n').find((l) => l.includes('cadence inquisition faits'))!;
    const formes = usage().replace('usage : cadence inquisition ', '').split(' | ');
    expect(formes.map((f) => f.split(' ')[0])).toEqual(SOUS);
    for (const f of formes) expect(aide, f).toContain(f);
    expect(aide).toContain('docs/inquisition.md');
  });

  it('porte de fin : le binaire bin/cadence.js aiguille « cadence inquisition » vers la commande, et le golden master de son aide n\'est pas un refus d\'outil', () => {
    expect(/\[((?:'[a-z-]+',? ?)+)\]\.includes\(tool\)/.exec(lire('bin/cadence.js'))![1]).toContain("'inquisition'");
    for (const cas of ['aide--cadence-inquisition', 'refus--cadence-inquisition-faits', 'aide--cadence-inquisition-juger']) expect(lire(`test/golden/${cas}.txt`), cas).not.toContain('outil inconnu');
  });

  it('docs/inquisition.md : un schéma, chaque sous-commande avec ses options, chaque clé et chaque défaut lus dans le code', () => {
    const doc = lire('docs/inquisition.md');
    const schema = /```text\n([\s\S]*?)```/.exec(doc)?.[1] ?? '';
    for (const mot of ['inquisition faits', 'inquisition guet', 'inquisition juger', 'the judge', 'register', 'ouverte', 'expiée', 'purgée', 'levée', 'control returns 0']) expect(schema, mot).toContain(mot);
    for (const f of usage().replace('usage : cadence inquisition ', '').split(' | ')) {
      expect(doc, f).toContain(`cadence inquisition ${f.replaceAll('dossier', 'folder')}`);
    }
    const c = lireInquisition('on', REPO)!;
    expect(doc).toContain(`registre: ${c.registre} `);
    for (const [cle, v] of Object.entries(c.seuils)) expect(doc, cle).toMatch(new RegExp(`${cle}: ${v}\\b`));
    expect(doc).toContain(`modele: ${c.juge.modele} `);
    expect(doc).toContain(`delaiMin: ${c.juge.delaiMin} `);
    expect(doc).toContain(`controleMin: ${c.controleMin} `);
    expect(c.passagesParJour, 'sans plafond de passages par défaut').toBeUndefined();
    expect(doc).toContain('no cap by default');
  });

  it('la page est publiée et liée : files de package.json, docs/overview.md, docs/config.md ; le journal des refus importé par src/ part avec le paquet', () => {
    const { files } = JSON.parse(lire('package.json')) as { files: string[] };
    for (const f of ['docs/inquisition.md', 'scripts/refus-journal.mjs', 'scripts/refus-journal.d.mts']) expect(files, f).toContain(f);
    expect(lire('docs/overview.md')).toContain('(inquisition.md)');
    expect(lire('docs/config.md')).toMatch(/## The inquisition: `inquisition:`[\s\S]*\(inquisition\.md\)/);
  });

  it('le fragment changelog.d/L1363.md annonce la commande sous Added ; le skill lead dit quoi lire et quoi ne pas écrire', () => {
    const fragment = entreeDuLot(REPO, 'L1363'); // le fragment du lot, puis la section publiée une fois le fragment assemblé
    expect(fragment).toContain('(L1363, [docs/inquisition.md](docs/inquisition.md))');
    for (const s of SOUS) expect(fragment, s).toContain(`cadence inquisition ${s}`);
    const skill = lire('skills/lead/SKILL.md');
    for (const s of SOUS) expect(skill, s).toContain(`cadence inquisition ${s}`);
    expect(skill).toContain('Never edit the register file');
  });

  it('rien de propre au dossier de l\'auteur : ni chemin de poste, ni nom de projet, dans le code, la doc et le skill de l\'inquisition', () => {
    const fichiers = [...readdirSync(join(REPO, 'src/inquisition')).map((f) => `src/inquisition/${f}`), 'src/cli/inquisition-commands.ts', 'scripts/refus-journal.mjs',
      'docs/inquisition.md'];
    const PROPRE = /\/home\/|sylva|developpeur|mini-blue|inquisiteur|bourreau|acolyte/i;
    for (const f of fichiers) expect(lire(f), f).not.toMatch(PROPRE);
    expect(entreeDuLot(REPO, 'L1363')).not.toMatch(PROPRE);
    const section = lire('skills/lead/SKILL.md').split('## 6. The inquisition')[1]!;
    expect(section).not.toMatch(/\/home\/|sylva|developpeur/i);
  });
});
