import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { casDuBanc } from '../scripts/banc-code-review.mjs';
import { reviewMd } from '../scripts/banc-code-review-regles.mjs';
import { lireCas } from '../scripts/banc-revue-exhaustivite.mjs';
import { extraireConstats } from '../scripts/precision-relecteurs.mjs';

// L1130 : le code-reviewer cherche le scénario qui casse. Le texte de l'agent est le code de ce lot : ces cas tiennent chaque demande du lot.
const agent = readFileSync(join(import.meta.dirname, '..', 'agents/code-reviewer.md'), 'utf8');
const plat = (t: string) => t.replace(/\s+/g, ' ');
const entre = (t: string, debut: string, fin: string) => {
  const d = t.indexOf(debut), f = t.indexOf(fin, d);
  expect(d, debut).toBeGreaterThanOrEqual(0);
  expect(f, fin).toBeGreaterThan(d);
  return plat(t.slice(d, f));
};

describe('L1130 — la méthode du code-reviewer', () => {
  const regle = entre(agent, 'look for the scenario that breaks', 'requirement by requirement, with the neighbours');

  it('chaque écriture : la séquence concurrente et la donnée périmée', () => {
    const ecritures = entre(regle, '**each write**', '**each comparison');
    expect(ecritures).toContain('*The concurrent sequence*: another process does the same write, or one that touches the same data, between the read and the write');
    expect(ecritures).toMatch(/\*The stale datum\*: a value read earlier \([^)]+\) has changed or gone at its source when the code acts on it/);
  });

  it('chaque comparaison ou empreinte : deux entrées distinctes, même résultat', () => {
    expect(regle).toMatch(/\*\*each comparison, key, fingerprint or text match\*\*: \*two distinct inputs that give the same result\*/);
  });

  it('une reproduction en dossier temporaire avant de dire tenu ; non jouée : no evidence', () => {
    expect(regle).toContain('**reproduce before you say held**');
    expect(regle).toContain('in a temporary directory outside the repository');
    expect(regle).toContain('You cannot play it: *no evidence*');
    expect(entre(agent, 'Give each line a status', '**not held**')).toContain('a reproduction you ran that did not break it');
  });

  it('la reproduction vise le code changé, sur une vraie entrée, et reste dans le périmètre de la revue', () => {
    expect(regle).toContain('against the changed code itself, never a copy you rewrote');
    expect(regle).toContain('Start from a real input of the project');
    expect(regle).toContain('A sequence that nobody can run in this project is not a finding');
    expect(regle).toContain('When the brief closes the scope of the review to a diff, the writes and comparisons are those of that diff');
    expect(entre(agent, 'Give each line a status', '**not held**')).toContain('for a requirement on a text alone, the line that states it');
    expect(plat(agent.slice(agent.indexOf('## Structured review')))).toContain('The command must replay alone: it creates its own temporary directory');
  });

  it('le rapport a une section Scenarios tried, entre les exigences et les constats', () => {
    const sortie = entre(agent, '## Output', '## Structured review');
    const [exigences, scenarios, constats] = ['- **Requirements**', '- **Scenarios tried**', '- **Findings**'].map((s) => sortie.indexOf(s)) as [number, number, number];
    expect(exigences).toBeGreaterThan(0);
    expect(scenarios).toBeGreaterThan(exigences);
    expect(constats).toBeGreaterThan(scenarios);
  });

  it('le bras /code-review du banc L1091 reçoit la même règle', () => {
    expect(plat(reviewMd(agent, casDuBanc(lireCas())[0]!))).toContain('**reproduce before you say held**');
  });
});

describe('L1130 — le relevé de précision ne prend pas un scénario joué pour un constat', () => {
  // Défaut réel : suite de L1216 au plan (preuve rejouée le 17-12, sortie « [ 'r1', undefined ] »).
  const constat = '- **major** — `src/registre/registry.ts:254`: the second run hides the repository of the first; prints [ \'r1\', undefined ]';
  it.each(['- **Scenarios tried** (L1130):', '- **Scenarios tried (L1130)**:', '**Scenarios tried**', '- **Scénarios joués** :', '- **Scénarios essayés** :'])('la section « %s » ferme celle des constats', (titre) => {
    const rapport = `- **Findings**\n${constat}\n${titre}\n- src/registre/registry.ts:254, two runs of one repository: breaks\n\nVerdict: not compliant: 1 major\n`;
    expect(extraireConstats(rapport).map((c) => [c.gravite, c.lieu])).toEqual([['major', 'src/registre/registry.ts:254']]);
  });
});
