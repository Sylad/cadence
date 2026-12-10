// L1011 : A/B au banc de l'échelle « plus petit changement complet » (adaptée de ponytail, licence MIT) dans le brief de cadence run.
// Le candidat `A-petit` est le brief de A, mot pour mot, suivi de la seule échelle : l'écart mesuré entre A et A-petit est l'échelle et rien d'autre.
// Le brief de A (celui de cadence run en mode léger) ne la porte pas tant que la mesure ne l'a pas adoptée (docs/v2/banc.md, « Bras A-petit »).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { chargerBras, fichiersBras, lancerBras } from '../src/bench/bras.js';
import { BRAS_LEGER } from '../src/run/aiguillage.js';
import type { Executeur } from '../src/session/claude.js';
import { dossierTemp } from './temp.js';

const BRIEFS = join(import.meta.dirname, '..', 'briefs');
const BRIEF_A = join(BRIEFS, 'bras-A.md'), BRIEF_P = join(BRIEFS, 'bras-A-petit.md');
const TITRE = '## Le plus petit changement complet';
const a = readFileSync(BRIEF_A, 'utf8'), p = readFileSync(BRIEF_P, 'utf8');
const echelle = p.slice(a.length);

describe('brief du bras A-petit (L1011)', () => {
  it('est le brief de A mot pour mot, suivi de la seule échelle', () => {
    expect(p.startsWith(a)).toBe(true);
    expect(echelle.trim().startsWith(TITRE)).toBe(true);
    expect(echelle.split('\n').filter((l) => l.startsWith('## '))).toEqual([TITRE]); // aucune autre section ajoutée
    for (const v of ['{{DEMANDE}}', '{{CLONE}}', '{{QUESTION}}', '{{BASE}}']) expect(echelle).not.toContain(v);
  });

  it('une échelle courte : sept barreaux, une trentaine de lignes au plus', () => {
    expect(echelle.split('\n').filter((l) => /^[1-7]\. /.test(l))).toHaveLength(7);
    expect(echelle.trim().split('\n').length).toBeLessThanOrEqual(30);
    expect(echelle).toMatch(/incomplet ne compte pas/); // le plus petit changement COMPLET : la demande entière
    expect(echelle).toMatch(/à quel barreau tu t'es arrêté/); // le rapport final le dit, lisible au banc
  });

  it('le brief de cadence run (mode léger, A) ne porte pas l\'échelle tant que la mesure ne l\'a pas adoptée', () => {
    expect(BRAS_LEGER.brief).toBe(BRIEF_A);
    expect(a).not.toContain(TITRE);
    expect(a).not.toMatch(/barreau/);
  });
});

describe('bras A-petit déclaré dans bras.yaml et lancé (L1011)', () => {
  it('se charge comme A, brief sous v2/briefs ; sa session reçoit la demande puis l\'échelle, A ne la reçoit pas', () => {
    const r = dossierTemp('a-petit-');
    writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${BRIEF_A}\nA-petit:\n  modele: opus\n  brief: ${BRIEF_P}\n`);
    const bras = chargerBras(r);
    expect(bras['A-petit']).toEqual({ nom: 'A-petit', modele: 'opus', brief: BRIEF_P });
    expect(fichiersBras(bras['A-petit'])).toEqual([BRIEF_P]); // pretAPasser le veut sous v2/briefs, dans l'empreinte

    const dir = join(r, 'bancs', '1-t'); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'demande.md'), 'Ajoute un séparateur.');
    const b: Banc = { id: '1-t', dir, secrets: join(r, 'secrets', '1-t'), projet: 'aether', source: '/s', base: 'abc1234',
      install: 'true', tests: 'npm test', visible: false, taille: 'fonction', frais: false, reponses: false };
    const prompts: Record<string, string> = {};
    for (const nom of ['A', 'A-petit']) {
      const clone = join(r, 'runs', 'x', '1-t', nom); mkdirSync(clone, { recursive: true });
      const exec: Executeur = (args) => {
        prompts[nom] ??= args.find((x) => x.includes('Ajoute un séparateur.')) ?? '';
        return { stdout: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: nom, result: '=== FINI ===', total_cost_usd: 0.1 }), code: 0 };
      };
      const m = lancerBras(b, bras[nom], clone, exec);
      expect(m.echec).toBeNull();
    }
    expect(prompts['A-petit'].indexOf('Ajoute un séparateur.')).toBeLessThan(prompts['A-petit'].indexOf(TITRE));
    expect(prompts.A).not.toContain(TITRE);
  });
});
