import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plan } from '../src/plan.js';
import { coveredTasks } from '../src/audit.js';
import { commit, gitRepo } from './helpers.js';
import { git } from './orchestrate-harness.js';

describe('sous-tâches couvertes (L82)', () => {

  describe('plan au format étranger : coveredTasks lit les mêmes identifiants que plan.refs', () => {
    /** Lot B53 dont les sous-tâches t4, t4-ux1 et t5 sont ouvertes (maritime-atlas : `B53/t4` puis `B53/t4-ux1`, tous `parent: B53`). */
    function foreignPlan(subjects: string[]) {
      const dir = gitRepo();
      const file = join(dir, 'taches.yaml');
      writeFileSync(
        file,
        'taches:\n- { id: B53, titre: Lot, etat: en_cours }\n' +
          ['t4', 't4-ux1', 't5'].map((t) => `- { id: B53/${t}, titre: ${t}, etat: en_cours, parent: B53 }\n`).join(''),
      );
      git(dir, 'add', 'taches.yaml');
      commit(dir, 'plan: adoption');
      for (const s of subjects) commit(dir, s);
      const format = { lots: 'taches', fields: { title: ['titre'], status: ['etat'], parent: ['parent'] }, statuses: { prevu: 'todo' as const, en_cours: 'doing' as const, livre: 'done' as const }, estimates: {} };
      return { dir, plan: Plan.load(file, { format }) };
    }

    it('une sous-tâche dont l\'identifiant en préfixe une autre (B53/t4-ux1) ne propose pas t4', () => {
      const { dir, plan } = foreignPlan(['fix(frontend) (B53/t4-ux1) : retouche']);
      expect(plan.refs('fix(frontend) (B53/t4-ux1) : retouche')).toEqual([{ lot: 'B53', task: 't4-ux1' }]);
      expect(coveredTasks(plan, dir, 'B53').map((c) => c.task)).toEqual(['t4-ux1']);
    });

    it('une liste à virgule (feat(B53/t4-ux1,t5)) propose chacune de ses sous-tâches, sans t4', () => {
      const { dir, plan } = foreignPlan(['feat(B53/t4-ux1,t5): c']);
      expect(coveredTasks(plan, dir, 'B53').map((c) => c.task).sort()).toEqual(['t4-ux1', 't5']);
    });

    /** Plans E-A2 et A2 (ids maritime) : A2 est un suffixe de E-A2. */
    function suffixPlan(subjects: string[]) {
      const dir = gitRepo();
      const file = join(dir, 'taches.yaml');
      writeFileSync(
        file,
        'taches:\n- { id: E-A2, titre: Epopee, etat: en_cours }\n- { id: A2, titre: Lot, etat: en_cours }\n' +
          ['E-A2', 'A2'].flatMap((l) => ['t1', 't3', 't4'].map((t) => `- { id: ${l}/${t}, titre: ${t}, etat: en_cours, parent: ${l} }\n`)).join(''),
      );
      git(dir, 'add', 'taches.yaml');
      commit(dir, 'plan: adoption');
      for (const s of subjects) commit(dir, s);
      const format = { lots: 'taches', fields: { title: ['titre'], status: ['etat'], parent: ['parent'] }, statuses: { prevu: 'todo' as const, en_cours: 'doing' as const, livre: 'done' as const }, estimates: {} };
      return { dir, plan: Plan.load(file, { format }) };
    }

    it('fix(E-A2/t3,t4, A2/t1) ne propose pas A2/t3 ni A2/t4 (A2 lu à l\'intérieur de E-A2)', () => {
      const { dir, plan } = suffixPlan(['fix(E-A2/t3,t4, A2/t1): c']);
      expect(coveredTasks(plan, dir, 'A2').map((c) => c.task)).toEqual(['t1']);
      expect(coveredTasks(plan, dir, 'E-A2').map((c) => c.task).sort()).toEqual(['t3', 't4']);
    });

    it('une liste qui répète l\'id du lot (fix(A2/t1, A2/t3,t4)) lit aussi les éléments qui suivent', () => {
      const { dir, plan } = suffixPlan(['fix(A2/t1, A2/t3,t4): c']);
      expect(coveredTasks(plan, dir, 'A2').map((c) => c.task).sort()).toEqual(['t1', 't3', 't4']);
    });
  });
});
