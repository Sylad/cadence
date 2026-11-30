import { describe, expect, it } from 'vitest';
import { cadenceHome, freeSlots } from '../src/orchestrate/registry.js';

// L853 (retrait des vagues R4) : le registre des vagues vivantes (liveWaves, L71) et leur part des créneaux (L141, L395) sont retirés ;
// leurs cas (vague listée puis retirée, pid mort, pid réutilisé, vagues qui s'additionnent, plafond commun) partent avec eux.

describe('registre commun', () => {
  it('cadenceHome : CADENCE_HOME, sinon ~/.cadence', () => {
    expect(cadenceHome({ CADENCE_HOME: '/x' })).toBe('/x');
    expect(cadenceHome({ HOME: '/h' })).toMatch(/\.cadence\/orchestrate$/);
  });
});

describe('créneaux libres (L141, L853) : plafond − sessions hors vague', () => {
  it('rien de pris : tout le plafond est libre', () => {
    expect(freeSlots(2)).toBe(2);
  });
  it('les sessions prises se retirent, jamais sous zéro', () => {
    expect(freeSlots(3, 1)).toBe(2);
    expect(freeSlots(3, 3)).toBe(0);
    expect(freeSlots(2, 5)).toBe(0);
  });
});
