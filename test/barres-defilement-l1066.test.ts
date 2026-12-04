// L1066 : les sondes et revues d'écran jouent aussi avec des barres de défilement classiques. Chromium sans tête de Playwright est
// lancé avec --hide-scrollbars : les défauts causés par la barre (liste écrasée, barre décalée) ne s'y voient jamais (vécu 04-12).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { optionsBarres } from '../scripts/sondes-options.mjs';
import { formater, lireOptions, type Rapport } from '../scripts/sondes-interaction.mjs';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8').replace(/\s+/g, ' ');
const OPTION = "ignoreDefaultArgs: ['--hide-scrollbars']";

describe('L1066 — la consigne des barres classiques est portée par chaque agent, gabarit et doc', () => {
  it.each([
    'agents/ux-reviewer.md',
    'agents/qa-reviewer.md',
    'skills/lead/SKILL.md',
    'docs/acceptation.md',
    'docs/sondes-interaction.md',
    'docs/skills.md',
    'templates/acceptation-runner.mjs',
    'templates/acceptation-runner.en.mjs',
  ])('%s nomme l\'option qui rend les barres', (fichier) => {
    expect(read(`../${fichier}`)).toContain(OPTION);
  });

  it.each(['agents/ux-reviewer.md', 'agents/qa-reviewer.md', 'skills/lead/SKILL.md', 'docs/acceptation.md'])(
    '%s exige au moins une passe avec barres et une sans', (fichier) => {
      expect(read(`../${fichier}`)).toMatch(/at least (one pass with classic scrollbars and one without|once without and once with classic scrollbars)/i);
    });

  it('les deux agents font la passe de sondes avec --barres, prouvent la barre et en rendent une ligne par largeur', () => {
    for (const agent of ['../agents/ux-reviewer.md', '../agents/qa-reviewer.md']) {
      const t = read(agent);
      expect(t).toContain('--barres');
      expect(t).toContain('innerWidth - document.documentElement.clientWidth');
      expect(t).toContain('barres classiques');
    }
    expect(read('../agents/ux-reviewer.md')).toMatch(/cadence sondes <page url> --barres --largeur 390/);
  });

  it.each([
    ['templates/acceptation-runner.mjs', 'sans-barres', 'barres'],
    ['templates/acceptation-runner.en.mjs', 'scrollbars-hidden', 'scrollbars-classic'],
    ['docs/acceptation.md', 'scrollbars-hidden', 'scrollbars-classic'],
  ])('%s : la config Playwright déclare deux projets, sans barres (%s) et avec (%s)', (fichier, sans, avec) => {
    const t = read(`../${fichier}`);
    expect(t).toContain(`{ name: '${sans}', use: {} }`);
    expect(t).toContain(`{ name: '${avec}', use: { launchOptions: { ${OPTION} } } }`);
  });
});

describe('L1066 — cadence sondes --barres', () => {
  it('l\'option retire --hide-scrollbars du lancement, et seulement avec --barres', () => {
    expect(optionsBarres(true)).toEqual({ ignoreDefaultArgs: ['--hide-scrollbars'] });
    expect(optionsBarres(false)).toEqual({});
    expect(lireOptions(['https://a.b/', '--barres']).barres).toBe(true);
    expect(lireOptions(['https://a.b/']).barres).toBe(false);
  });

  it('l\'en-tête du rapport dit si les barres étaient classiques ou masquées', () => {
    const r = { url: 'https://a.b/', largeur: 780, hauteur: 320, seuil: 1, date: '2026-12-04T00:00:00Z', repos: [], controles: [], couverts: [], parcours: [], ecrituresBloquees: 0, ecritures: [] } as unknown as Rapport;
    expect(formater({ ...r, barres: true }).split('\n')[0]).toContain('780×320 — barres de défilement classiques');
    expect(formater({ ...r, barres: false }).split('\n')[0]).toContain('barres de défilement masquées (sans --barres)');
  });
});
