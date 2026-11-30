import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// L398 — les sessions de vague désactivent les plugins (`--settings {"enabledPlugins": …}`) ; les trois documents disent la même chose, avec les chiffres mesurés.
const root = join(import.meta.dirname, '..');
const lire = (p: string) => readFileSync(join(root, p), 'utf8');
const mesure = () => lire('docs/mesures/contexte-session-2026-10-28.md');
const paragraphe = () => /\*\*Context of a session \(L398\)\*\*[^\n]*/.exec(lire('docs/orchestrate-cycle.md'))?.[0] ?? '';
const ligne = () => lire('CHANGELOG.md').split('\n').find((l) => l.includes('(L398)')) ?? '';

describe('L398 — la mesure, la doc et le CHANGELOG décrivent la désactivation des plugins', () => {

  it('L398 — la mesure consigne la vérification réelle (hook de démarrage non enregistré, skills disparus) et dit que −29 % ne vaut plus', () => {
    const m = mesure();
    expect(m).toMatch(/will NOT register/);
    expect(m).toMatch(/0 skill/);
    expect(m).toMatch(/−29 %[^\n]*ne vaut plus/);
  });

});
