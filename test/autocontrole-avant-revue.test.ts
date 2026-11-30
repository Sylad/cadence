import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

import { run } from '../src/cli.js';
import { tempDir, testPackage } from './helpers.js';
import { docText } from './docs-text.js';
import { runVague } from './journaux-de-vague.js';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

describe('auto-contrôle avant revue (L222)', () => {

  it('R9 — le README renvoie au document de mesure avant/après de L222', () => {
    const doc = 'docs/mesures/autocontrole-avant-revue-2026-10-15.md';
    expect(docText()).toContain(doc);
    expect(existsSync(fileURLToPath(new URL(`../${doc}`, import.meta.url)))).toBe(true);
  });

  it('R9 — le document de mesure rejoue l\'avant avec --until et l\'après avec --since, sans différence', () => {
    const doc = read('../docs/mesures/autocontrole-avant-revue-2026-10-15.md');
    expect(doc).toContain('--until <borne>');
    expect(doc).toContain('--since <borne>');
    expect(doc).toContain('npm run service');
    // chaque commande de la mesure classe les passes (sans --classify, toute passe hors cache est « non classé »)
    const commandes = doc.split('\n').filter((l) => l.startsWith('cadence corrections '));
    expect(commandes).toHaveLength(2);
    for (const c of commandes) expect(c, c).toContain('--classify');
    expect(doc).not.toMatch(/différence|sans borne −/);
    // l'après se règle sur la création de la vague (briefs figés avec la copie de l'outil), non sur le début de l'implement
    expect(doc).not.toMatch(/quelle que soit la date de création/);
    expect(doc).toMatch(/créées\*\* après la borne/);
    expect(doc).toContain('<vague>/tool/');
    // la somme avant + après n'est le total que pour une borne posée hors vague : la procédure le dit, donne la preuve et le sens d'un écart
    expect(doc).toContain('cadence orchestrate --status');
    expect(doc).toMatch(/une vague à cheval/);
    // --status ne montre que les vagues vivantes : une vague reprenable (interrompue, suspendue) rejouerait des passes après la borne
    expect(doc).toContain('.cadence/runs/*/wave.json');
    expect(doc).toMatch(/reprenable/);
    expect(doc).not.toMatch(/ne donne jamais la liste/);
    expect(doc).not.toMatch(/entier d'un seul côté/);
    expect(doc).not.toMatch(/--until 2026-10-15T17:19Z/);
    expect(doc).not.toContain('263 lots');
    expect(doc).toContain("dérive d'architecture");
  });

  it('R9 — --since invalide est refusé, l\'aide et le message d\'usage de cadence corrections citent --since', async () => {
    const sortie: string[] = [];
    const cwd = tempDir();
    mkdirSync(join(cwd, '.cadence', 'runs'), { recursive: true });
    const io = { cwd, env: {}, out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l), now: () => new Date() };
    expect(await runVague(['help'], io)).toBe(0);
    const aide = sortie.join('\n').split('\n').find((l) => /^\s*cadence corrections \[dossier\]/.test(l));
    expect(aide, 'ligne d\'aide trouvée').toContain('--since date');
    // le binaire `cadence` imprime la même aide (L597), celle de `cadence --help` et de `cadence help`
    for (const arg of ['--help', 'help']) {
      const binAide = execFileSync(process.execPath, [join(testPackage(), 'bin/cadence.js'), arg], { encoding: 'utf8' }).split('\n').find((l) => /^\s*cadence corrections \[dossier\]/.test(l));
      expect(binAide, `ligne d'aide de bin/cadence.js ${arg}`).toContain('--since date');
    }
    sortie.length = 0;
    expect(await runVague(['corrections', 'a', 'b'], io)).toBe(2);
    expect(sortie.join('\n')).toContain('usage : cadence corrections');
    expect(sortie.join('\n')).toContain('--since date');
    sortie.length = 0;
    expect(await runVague(['corrections', '.', '--since', 'hier'], io)).toBe(2);
    expect(sortie.join('\n')).toContain('--since invalide');
  });
});
