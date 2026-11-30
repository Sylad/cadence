import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { claudeOut, probeReport, type Handler } from './orchestrate-harness.js';

const root = join(import.meta.dirname, '..');
const brief = () => readFileSync(join(root, 'templates/orchestrate/probe.md'), 'utf8');

describe("la sonde ne commite ni fichier rouge ni fichier hors porte (L580, issue #37)", () => {
  it("R1 — le brief exige un fichier joué par la porte du projet et vert au dernier commit du lot, sinon pas commité", () => {
    const text = brief();
    expect(text).toMatch(/played by the project's gate/i);
    expect(text).toMatch(/green at the lot's last commit/i);
    expect(text).toMatch(/otherwise do not commit it/i);
  });

  it("R2 — le brief range en « horsRegle » les attentes qui ne sont pas des règles du lot, sans les commiter", () => {
    const text = brief();
    expect(text).toContain('horsRegle');
    expect(text).toMatch(/not a rule of the lot/i);
    expect(text).not.toMatch(/commit them all, the ones that pass and the ones that fail/i);
  });

  it("R3 — le brief demande que le fichier respecte les linters du dépôt (shellcheck compris)", () => {
    const text = brief();
    expect(text).toMatch(/linters? of the repository/i);
    expect(text).toContain('shellcheck');
  });

  it("R4 — la documentation de l'étape décrit « horsRegle »", () => {
    expect(readFileSync(join(root, 'docs/orchestrate-gate.md'), 'utf8')).toContain('horsRegle');
  });
});

describe("un fichier de sonde non commité ne reste pas dans le dépôt (L580, issue #37, correction)", () => {
  const leaves = (file: string, over: Record<string, unknown> = {}): Handler => (call) => {
    writeFileSync(join(call.opts.cwd, file), "it('hors règle', () => {});\n");
    return claudeOut(probeReport(over));
  };

  it("R5 — le brief demande d'effacer le fichier qu'il ne commite pas, l'arbre de travail ne garde que les fichiers commités", () => {
    const text = brief();
    expect(text).toMatch(/otherwise do not commit it: delete it/i);
    expect(text).toMatch(/not committed, red or skipped, and (its file is )?deleted/i);
  });

  it("R6 — la documentation de l'étape décrit le retrait du fichier non suivi laissé par la sonde", () => {
    expect(readFileSync(join(root, 'docs/orchestrate-gate.md'), 'utf8')).toContain('fichiers non commités laissés par la session retirés');
  });
});
