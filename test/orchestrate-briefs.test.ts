import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { docText } from './docs-text.js';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

describe('gabarits', () => {
  const vars = { chemin: '/r/p', lot: 'L9', titre: 'Un titre', objectif: 'faire X', commits: '', reponse: '', constats: '', ux: '', choix: '', checks: '', news: '', captures: '', diff: 'git diff abc..HEAD' };

  // R6 (agents/acceptance-writer.md) retiré avec l'agent (L856) : les tests d'acceptation s'écrivent dans un run (docs/acceptation.md).
  it('R7 — agents/code-reviewer.md : assertion qui dépasse la fiche = constat majeur', () => {
    const agent = read('../agents/code-reviewer.md');
    expect(agent).toContain('sealed test stronger than the sheet');
    expect(agent).toMatch(/\*major\*[^\n]*asserts more than the sentence/);
  });
});

describe('skill lead : source unique', () => {
  it('ne renvoie plus aux gabarits ni aux vagues retirés (L856) : cadence run est la délégation', () => {
    const skill = read('../skills/lead/SKILL.md');
    expect(skill).not.toContain('templates/orchestrate/');
    expect(skill).not.toContain('Rules: test first');
    expect(skill).toContain('cadence run "<the human\'s request, verbatim>" --lot <lot>');
  });
  it('les cadence run vivants et les sous-agents comptent ensemble dans le plafond (L59, L710)', () => {
    const skill = read('../skills/lead/SKILL.md');
    expect(skill).toMatch(/live `cadence run`s and the\s+subagents you start count toward it together/i);
    expect(skill).toContain('créneaux libres : N sur M'); // le skill lit le chiffre du registre (L141)
    expect(skill).not.toMatch(/2 − Σ/);
  });
  it('le plafond de sessions est réglé par l\'humain : le skill et docs/lead.md le lisent, ne le relèvent jamais seuls (L208)', () => {
    const skill = read('../skills/lead/SKILL.md').replace(/\s+/g, ' ');
    expect(skill).toContain('CADENCE_MAX_SESSIONS');
    expect(skill).toMatch(/never raise `CADENCE_MAX_SESSIONS` yourself/i);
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
    // après un lot intégré : revérifier, raf done, pousser, livrer, QA, puis le run suivant selon la priorité déclarée (L856 : plus de vague)
    expect(skill).toMatch(/re-verify[^.]*`raf done`[^.]*push[^.]*deliver[^.]*`qa-reviewer`[^.]*next run[^.]*declared priority/i);
    expect(skill).toContain('`cadence suivant`');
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

// L48/L91 (briefs Nouveautés d'une vague, --dry-run) retiré avec les vagues et leurs gabarits (L856).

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
