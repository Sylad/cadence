// L868 : vécu 02-12 sur ol-companion L278 — après `cadence deliver`, le plan marqué livré laissait la copie publiée du plan
// (frontend/public/plan-data/plan.json) et les Nouveautés (frontend/public/nouveautes-data/*.json) périmées ; le commit de plan du lead
// les oubliait et sa porte rougissait deux fois. Un fichier dérivé déclaré (plan.files, plan.generated) est régénéré par plan.regenerate et
// part avec le plan ; quand cadence ne commite pas, la commande proposée (deliver, raf) les inclut.
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plan, type PlanSettings } from '../src/plan/plan.js';
import { readPlanConfig } from '../src/plan/plan-config.js';
import { printUncommittedPlan } from '../src/plan/plan-uncommitted.js';
import { DAY, edit, fx, go, head, planOf, sh, ship, write } from './l469-fixture.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const COPIE = 'public/plan-data/plan.json';
const NOUVEAUTES = 'public/nouveautes-data/news.json';
/** Le générateur du projet : la copie publiée et les Nouveautés sont le plan recopié ; échoue quand `casse` existe à la racine. */
const REGEN = `test ! -f casse && mkdir -p public/plan-data public/nouveautes-data && cp .cadence/raf.yaml ${COPIE} && cp .cadence/raf.yaml ${NOUVEAUTES}`;
const SETTINGS: PlanSettings = { files: [COPIE], generated: ['public/nouveautes-data'], regenerate: REGEN };
const lire = (dir: string, f: string) => readFileSync(join(dir, f), 'utf8');

/** Dépôt poussé, dérivés générés et commités, L1 terminé (commit de plan seul : les dérivés sont périmés) et livrable. */
async function livrable(yaml?: string) {
  const f = fx({ settings: SETTINGS, ...(yaml ? { yaml } : {}) });
  expect(await go(f)).toBe(0);
  execRegen(f.dir);
  sh(f.dir, 'add', '-A');
  sh(f.dir, 'commit', '-q', '-m', 'chore: dérivés');
  sh(f.dir, 'push', '-q');
  ship(f, ['src/a.ts'], 'feat(L1): a');
  edit(f, (p) => p.setStatus('L1', 'done', DAY));
  f.out.length = 0;
  f.err.length = 0;
  return f;
}
const execRegen = (dir: string) => execFileSync('sh', ['-c', REGEN], { cwd: dir });

describe('cadence deliver : fichiers dérivés du plan régénérés et commités avec delivered: (L868)', () => {
  it('plan.regenerate rejoué : la copie publiée et les Nouveautés suivent le plan livré et partent dans son commit, arbre propre', async () => {
    const f = await livrable();
    expect(lire(f.dir, COPIE)).not.toBe(lire(f.dir, '.cadence/raf.yaml')); // périmés avant la livraison
    expect(await go(f)).toBe(0);
    expect(planOf(f).lot('L1').delivered?.date).toBe(DAY);
    expect(sh(f.dir, 'show', '--name-only', '--format=%s', 'HEAD').split('\n').filter(Boolean))
      .toEqual(['plan: L1 marqué livré', '.cadence/raf.yaml', NOUVEAUTES, COPIE]);
    expect(lire(f.dir, COPIE)).toBe(lire(f.dir, '.cadence/raf.yaml'));
    expect(lire(f.dir, NOUVEAUTES)).toBe(lire(f.dir, '.cadence/raf.yaml'));
    expect(sh(f.dir, 'status', '--porcelain')).toBe('');
    // revue L868 (2) : la ligne nomme ce qui part avec le plan
    expect(f.out.join('\n')).toMatch(new RegExp(`\\(plan commité [0-9a-f]+ avec ${NOUVEAUTES}, ${COPIE}\\)`));
  });

  it('revue L868 (2) : un fichier du lead non suivi sous plan.generated avant la livraison reste hors de tout commit, et la ligne le nomme', async () => {
    const f = await livrable();
    const tip = head(f);
    write(f.dir, 'public/nouveautes-data/brouillon-du-lead.json', '{"lead": true}\n');
    expect(await go(f)).toBe(0);
    expect(head(f)).toBe(tip);
    expect(planOf(f).lot('L1').delivered?.date).toBe(DAY);
    expect(sh(f.dir, 'ls-files', 'public/nouveautes-data')).not.toContain('brouillon-du-lead.json');
    expect(lire(f.dir, 'public/nouveautes-data/brouillon-du-lead.json')).toBe('{"lead": true}\n');
    const ligne = f.out.find((l) => l.startsWith('lots marqués livrés : L1')) ?? '';
    expect(ligne).toContain('plan déjà modifié avant la livraison, non commité : à commiter avec vos modifications (public/nouveautes-data/brouillon-du-lead.json) — git add -- ');
  });

  it('plan déjà modifié avant la livraison : rien de commité, la commande proposée inclut les dérivés régénérés', async () => {
    const f = await livrable('deliver:\n  script: ./livre.sh\n  verify:\n    - command: "true"\n');
    const tip = head(f);
    // le script de livraison laisse le plan modifié, non commité (comme une modification du lead)
    const exec = (cmd: string) => {
      if (cmd === './livre.sh') write(f.dir, '.cadence/raf.yaml', `${lire(f.dir, '.cadence/raf.yaml')}\n`);
      return 0;
    };
    expect(await go(f, { exec })).toBe(0);
    expect(head(f)).toBe(tip);
    const ligne = f.out.find((l) => l.startsWith('lots marqués livrés : L1'));
    expect(ligne).toContain('plan déjà modifié avant la livraison, non commité : à commiter avec vos modifications (.cadence/raf.yaml) — '
      + `git add -- .cadence/raf.yaml ${NOUVEAUTES} ${COPIE} && git commit -m 'plan: L1 marqué livré' -- .cadence/raf.yaml ${NOUVEAUTES} ${COPIE}`);
    expect(lire(f.dir, COPIE)).toBe(lire(f.dir, '.cadence/raf.yaml'));
  });

  it('plan.regenerate en échec : dit sur stderr avec sa raison, le plan est commité quand même, les dérivés restent tels quels', async () => {
    const f = await livrable();
    writeFileSync(join(f.dir, 'casse'), '');
    const avant = lire(f.dir, COPIE);
    expect(await go(f)).toBe(0);
    expect(f.err.join('\n')).toMatch(/deliver : plan\.regenerate en échec \(test ! -f casse.*, code 1\) — fichiers dérivés du plan laissés tels quels/);
    expect(sh(f.dir, 'show', '--name-only', '--format=%s', 'HEAD').split('\n').filter(Boolean)).toEqual(['plan: L1 marqué livré', '.cadence/raf.yaml']);
    expect(lire(f.dir, COPIE)).toBe(avant);
  });
});

describe('raf : la commande de commit proposée inclut les fichiers dérivés modifiés (L868)', () => {
  it('plan.files et un fichier sous un dossier de plan.generated, modifiés ou nouveaux : cités avec le plan', async () => {
    const f = await livrable();
    const plan = Plan.load(f.planFile, SETTINGS);
    plan.setStatus('L2', 'done', DAY);
    plan.save();
    execRegen(f.dir);
    write(f.dir, 'public/nouveautes-data/L2.json', '{}\n');
    const out: string[] = [];
    printUncommittedPlan((l) => out.push(l), plan, f.dir, 'L2', undefined);
    // L939 : avec plan.regenerate, la commande le joue d'abord et nomme le dossier de plan.generated (L2.json et news.json partent avec lui).
    const files = `.cadence/raf.yaml ${COPIE} public/nouveautes-data`;
    expect(out.join('\n')).toContain(`( ${REGEN} ) && git add -- ${files} && git commit -m 'plan: L2 terminé' -- ${files}`);
  });
});

describe('cadence.yaml : plan.regenerate (L868)', () => {
  const lu = (plan: string) => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cadence.yaml'), `plan:\n${plan}`);
    return () => readPlanConfig(join(dir, 'cadence.yaml'), dir);
  };
  it('une commande, avec plan.generated : gardés dans les réglages, chemins normalisés', () => {
    expect(lu('  regenerate: npm run plan-data\n  generated: [frontend/public/nouveautes-data/]\n')()?.settings)
      .toMatchObject({ regenerate: 'npm run plan-data', generated: ['frontend/public/nouveautes-data'] });
  });
  it('autre chose qu\'une commande : refusé en nommant la clé', () => {
    expect(lu('  regenerate: 3\n')).toThrow(/plan\.regenerate doit être une commande/);
    expect(lu('  regenerate: "  "\n')).toThrow(/plan\.regenerate doit être une commande/);
  });
});
