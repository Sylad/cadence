import { describe, expect, it } from 'vitest';
import { parseOrchestrateArgs } from '../src/orchestrate/command-args.js';
import { resumeWithoutReplay, stillRunningRefusal, withReplayHint } from '../src/orchestrate/geste.js';

describe('probe L554 — resumeWithoutReplay : la commande imprimée doit se rejouer telle quelle', () => {
  it('une réponse --answer à plusieurs mots est entre guillemets (sinon le shell la coupe)', () => {
    const cmd = resumeWithoutReplay('W', ['--resume', '--wave', 'W', '--answer', 'a:L2', 'oui merci beaucoup', '--replay', 'a:L1']);
    expect(cmd).toContain('"oui merci beaucoup"');
  });
  it('un --goal à plusieurs mots est entre guillemets', () => {
    const cmd = resumeWithoutReplay('W', ['--resume', '--wave', 'W', '--goal', 'finir le lot', '--replay', 'a:L1']);
    expect(cmd).toContain('"finir le lot"');
  });
  it('--answer sans ses deux valeurs : pas de jetons vides imprimés', () => {
    const cmd = resumeWithoutReplay('W', ['--resume', '--wave', 'W', '--replay', 'a:L1', '--answer']);
    expect(cmd).not.toMatch(/ {2}|\s$/);
  });
  it('deux --replay et rien d’autre : chaîne vide', () => {
    expect(resumeWithoutReplay('W', ['--resume', '--replay', 'a:L1', '--replay', 'a:L2', '--wave', 'W'])).toBe('');
  });
  it('argv vide : chaîne vide', () => {
    expect(resumeWithoutReplay('W', [])).toBe('');
  });
  it('la commande reproduite se relit à l’identique par parseOrchestrateArgs (forme réelle)', () => {
    const argv = ['--resume', '--wave', 'W', '--replay', 'a:L1', '--drop', 'a:L2', '--budget', 'a:L3=+5000', '--continue'];
    const cmd = resumeWithoutReplay('W', argv);
    const back = parseOrchestrateArgs(cmd.replace('cadence orchestrate ', '').split(' '));
    expect(back.drop.map((d) => d.lot)).toEqual(['L2']);
    expect(back.lotBudgets).toHaveLength(1);
    expect(back.continue).toBe(true);
    expect(back.integrate).toEqual([]);
  });
});

describe('probe L554 — withReplayHint', () => {
  it('aucun refus --replay : refus inchangés, rien ajouté', () => {
    expect(withReplayHint(['claude introuvable'], 'W', ['--resume', '--drop', 'a:L1'])).toEqual(['claude introuvable']);
  });
  it('liste vide : liste vide', () => {
    expect(withReplayHint([], 'W', ['--replay', 'a:L1'])).toEqual([]);
  });
  it('un refus --replay mais seule option : pas de ligne de reprise vide', () => {
    expect(withReplayHint(['--replay a:L1 : refus'], 'W', ['--resume', '--wave', 'W', '--replay', 'a:L1'])).toEqual(['--replay a:L1 : refus']);
  });
  it('deux refus --replay : une seule ligne de reprise', () => {
    const out = withReplayHint(['--replay a:L1 : x', '--replay a:L2 : y'], 'W', ['--resume', '--wave', 'W', '--replay', 'a:L1', '--replay', 'a:L2', '--continue']);
    expect(out.filter((r) => r.includes('la reprise sans --replay'))).toHaveLength(1);
  });
});

describe('probe L554 — stillRunningRefusal', () => {
  it('aucune cible : pas de commande, pas de « : » pendu', () => {
    expect(stillRunningRefusal({ wave: 'W', pid: 7 }, [])).toBe('la vague W tourne encore (pid 7)');
  });
  it('mélange --integrate et --replay : chaque option garde son drapeau', () => {
    const r = stillRunningRefusal({ wave: 'W', pid: 7 }, [{ project: 'a', lot: 'L1' }, { project: 'a', lot: 'L2', replay: true }]);
    expect(r).toContain('--resume --wave W --integrate a:L1 --replay a:L2');
  });
  it('cible sans projet : « lot » seul', () => {
    expect(stillRunningRefusal({ wave: 'W', pid: 7 }, [{ lot: 'L1', replay: true }])).toContain('--replay L1');
  });
});
