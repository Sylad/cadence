import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('R2 — l\'agent ux-reviewer et le correctif visible', () => {
  const agent = readFileSync(new URL('../agents/ux-reviewer.md', import.meta.url), 'utf8');
  const grille = agent.slice(agent.indexOf('## Delivery grid'));

  it('R2 — la grille de livraison borne le correctif visible au diff, comme le brief « Visible fix »', () => {
    expect(grille).toMatch(/\*\*Visible fix\*\*/);
    expect(grille).toMatch(/limited to the lines the commits change/);
    expect(grille).toMatch(/a defect of the rest of the screen is not a finding/);
  });
});
