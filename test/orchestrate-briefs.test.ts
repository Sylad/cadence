import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { acceptText } from '../src/orchestrate/accept.js';
import { docText } from './docs-text.js';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

describe('gabarits', () => {
  const vars = { chemin: '/r/p', lot: 'L9', titre: 'Un titre', objectif: 'faire X', commits: '', reponse: '', constats: '', ux: '', choix: '', checks: '', news: '', captures: '', diff: 'git diff abc..HEAD' };

  it('R6 — agents/acceptance-writer.md porte la même consigne', () => {
    const agent = read('../agents/acceptance-writer.md');
    expect(agent).toContain('cites the rule and the sentence of its statement');
    expect(agent).toContain('assert nothing beyond that sentence');
  });

  it('L233 — l\'agent acceptance-writer et le brief accept disent la même clause d\'une verte : une empreinte par fichier listé, sinon jamais scellée', () => {
    const agent = read('../agents/acceptance-writer.md');
    const out = acceptText({ fiche: 'docs/specs/x/fiche.yaml', maquette: 'docs/specs/x/maquette.html', acceptation: 'docs/specs/x/acceptation-L9.json', command: 'npm run accept' });
    for (const text of [agent, out]) {
      expect(text).toContain('`empreintes` lack one of the listed test files');
      expect(text).toContain('was never sealed by the program (only the cycle sets `vert`, after the seal)');
    }
  });

  it('R7 — agents/code-reviewer.md : assertion qui dépasse la fiche = constat majeur', () => {
    const agent = read('../agents/code-reviewer.md');
    expect(agent).toContain('sealed test stronger than the sheet');
    expect(agent).toMatch(/\*major\*[^\n]*asserts more than the sentence/);
  });
});

describe('skill lead : source unique', () => {
  it('renvoie au gabarit au lieu d\'en garder une copie', () => {
    const skill = read('../skills/lead/SKILL.md');
    expect(skill).toContain('templates/orchestrate/implement.md');
    expect(skill).not.toContain('Rules: test first');
    expect(skill).toContain('cadence orchestrate');
  });
  it('les sessions d\'une vague orchestrate comptent dans la limite de deux sous-agents (L59)', () => {
    const skill = read('../skills/lead/SKILL.md');
    expect(skill).toMatch(/sessions of an orchestrated wave[^\n]*\n?[^\n]*count toward this limit/i);
    expect(skill).toContain('--max-sessions');
    expect(skill).toMatch(/before starting a\s+subagent, check `cadence orchestrate --status`/);
    expect(skill).toContain('créneaux libres : N sur M'); // le skill lit le chiffre du registre (L141)
    expect(skill).not.toMatch(/2 − Σ/);
  });
  it('le plafond de sessions est réglé par l\'humain : le skill et docs/lead.md le lisent, ne le relèvent jamais seuls (L208)', () => {
    const skill = read('../skills/lead/SKILL.md').replace(/\s+/g, ' ');
    expect(skill).toContain('CADENCE_MAX_SESSIONS');
    expect(skill).toMatch(/never raise `--max-sessions` or `CADENCE_MAX_SESSIONS` yourself/i);
    expect(skill).not.toMatch(/above two/i);
    expect(skill).not.toContain('N sur 2');
    const doc = read('../docs/lead.md').replace(/\s+/g, ' ');
    expect(doc).toContain('créneaux libres : N sur M');
    expect(doc).toContain('CADENCE_MAX_SESSIONS');
    expect(doc).not.toMatch(/above two/i);
  });
  it('le lead enchaîne sans le humain sous un seuil de contexte, et ce qui reste au humain est nommé (L148)', () => {
    const skill = read('../skills/lead/SKILL.md').replace(/\s+/g, ' ');
    expect(skill).toContain('### 2c. Chaining without the human');
    // après un lot prêt : revérifier, raf done, pousser, livrer, QA, puis la vague suivante selon la priorité déclarée
    expect(skill).toMatch(/re-verify[^.]*`raf done`[^.]*push[^.]*deliver[^.]*`qa-reviewer`[^.]*next wave[^.]*declared priority/i);
    expect(skill).toContain('cadence orchestrate --continue');
    // le seuil : 60 %, lu comme la bande cadence-hud (segment ctx)
    expect(skill).toContain('60 %');
    expect(skill).toContain('`cadence session context`'); // une valeur que la session peut lire, pas seulement le rendu de la bande
    expect(skill).toMatch(/fails[^.]*treat it as \*\*at the threshold\*\*/i);
    // au seuil : session-close, mémoire, trois lignes pour la suite
    expect(skill).toMatch(/at the threshold[^.]*`session-close`[^.]*memory[^.]*three lines/i);
    // ce qui reste au humain
    expect(skill).toMatch(/stays with the human\*\*: the first choice and the order[^.]*questions[^.]*UX reservations/i);
    // la porte UX : un lot visible attend le verdict du humain avant raf done et la livraison
    expect(skill).toMatch(/`visible` lot first waits for the human's UX verdict[^.]*neither closed nor delivered without it/i);
    // la sortie annoncée est la sortie réelle, et la source du chiffre est nommée
    expect(skill).toContain('`ctx 42 % (84000/200000)`');
    // la session est désignée par la variable de Claude Code, jamais « la plus récente du dossier » (deux sessions d'un dossier alternent)
    expect(skill).toMatch(/`cadence-hud` mod publishes[^.]*\$CLAUDE_CODE_SESSION_ID/i);
    expect(skill).toMatch(/two sessions in one folder make it exit 2[^.]*never guess the latest/i);
    expect(skill).toMatch(/band is not loaded[^.]*treat it as \*\*at the threshold\*\*/i);
    // un arrêt, pas une boucle d'attente
    expect(skill).toMatch(/never a polling loop/i);
  });
});

describe('entrée Nouveautés dans le brief d\'un lot visible (L48)', () => {
  const base = { chemin: '/r/p', lot: 'L9', titre: 'Un titre', objectif: 'faire X', commits: '', reponse: '', constats: '', ux: '', choix: '', checks: '', captures: '' };

  it("README : les briefs Nouveautés hors vague (dry-run, délégation à la main) n'ont pas de dossier de vague ; fix et fix-minors d'un lot visible l'ont aussi, avec --add-dir (L91)", () => {
    const readme = docText();
    expect(readme).toContain('A `--dry-run` brief of a `visible` lot has no wave folder');
    expect(readme).toContain('OS temp directory');
    expect(readme).toContain('the `fix` and `fix-minors` briefs of a `visible` lot');
  });
});

describe('agents hors orchestrate : même consigne Playwright que les briefs (L84)', () => {
  const flatten = (p: string): string => read(p).replace(/\s+/g, ' ');
  const PLAYWRIGHT_RULE = 'Give screenshots and snapshots the absolute path of the capture directory your brief names when it names one (a wave\'s Playwright server resolves a bare name against the repository, not its output directory); with no such directory in the brief, a path under `.playwright-mcp/` (e.g. `.playwright-mcp/page-home.png`: the Playwright MCP resolves a bare file name against the repository, where it would land at the root and dirty the working tree) and no other path inside the repository (list them in the report if git does not ignore that folder)';

  it.each(['ux-reviewer', 'qa-reviewer'])('%s répète la consigne Playwright : dossier de captures du brief, sinon un chemin sous .playwright-mcp/ (jamais un nom nu)', (name) => {
    expect(flatten(`../agents/${name}.md`)).toContain(PLAYWRIGHT_RULE);
  });

  it.each(['ux-reviewer', 'qa-reviewer', 'code-reviewer'])('%s dit « temporary directory outside the repository », plus « project\'s temporary folder »', (name) => {
    const agent = flatten(`../agents/${name}.md`);
    expect(agent).toContain('temporary directory outside the repository');
    expect(agent).not.toContain("project's temporary folder");
  });

  it('qa-reviewer garde la règle du GET et sa raison (le cache CDN), sans le récit de l\'incident', () => {
    const agent = flatten('../agents/qa-reviewer.md');
    expect(agent).toContain('Request only URLs the app itself uses, or add a cache-busting query parameter.');
    expect(agent).toContain('cached by a CDN');
    expect(agent).not.toContain('was cached for 4 hours');
  });
});

describe("l'objectif donné atteint la revue (L258)", () => {
  const vars = { chemin: '/r/p', lot: 'L9', titre: 'Titre périmé', objectif: 'Objectif à jour', commits: '', reponse: '', constats: '', ux: '', choix: '', checks: '', news: '', captures: '' };
  it("R4 — code-reviewer et qa-reviewer mesurent les commits à l'objectif du brief avant le titre du plan", () => {
    for (const f of ['code-reviewer', 'qa-reviewer']) {
      expect(read(`../agents/${f}.md`), f).toContain('goal of the lot given in the brief takes precedence over the title');
    }
  });
});
