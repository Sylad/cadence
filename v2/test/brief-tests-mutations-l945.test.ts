// L945 : bancs du 28-11 (13 h 11, mini-blue) et du 16-11 (Big-Blue), cadence-run contre A. Mutations : 7-ol-companion-L160, cadence-run
// 5/12 contre 11/12. Le test « même taille » avait mis la formation la plus large à domicile (le mutant widestRow(home) survit), et ni la
// couleur, ni la proportion, ni la place dans la grille n'étaient vérifiées (6 mutants survivants) ; à L241 survivaient des gardes sans
// cas (filtre de score, dédoublonnage, appel en échec). Temps (6 répétitions sur Big-Blue, transcripts) : l'arrêt de l'app coûte 15 à 17 s
// à cadence-run contre 4 à 5 s à A (recherche dans /proc, ss, pkill -P), et la retouche du registre après le commit 9 s contre 2 s.
// Le brief v2d dit désormais : un test qui tombe dans les deux sens, l'app dans son groupe arrêtée d'un kill, un seul commit.
// Revue L945 : exemples neutres (rien des mutants des bancs) et recette `set -m` au lieu de setsid (faux sous contrôle des tâches, absent de macOS).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { briefEnvoye } from '../src/run/run.js';
import { PLACE_DES_TESTS } from '../../scripts/commandes-du-brief.mjs';

const brief = (b: string) => readFileSync(join(import.meta.dirname, '..', 'briefs', b), 'utf8');
const TESTS = /^- Fais le changement avec ses tests : .*Chaque test tombe si l'on casse sa règle dans un sens ou dans l'autre/m;
const APP = /^- Si tu lances l'application, lance-la dans son propre groupe de processus/m;
const PREUVE = /^- Avant de commiter, relis le registre : .*un seul commit, sans retouche après\)/m;

describe('L945 — brief v2d : tests qui tuent les mutations, app arrêtée d\'un coup, un seul commit', () => {
  it('la consigne de tests nomme les données asymétriques, les gardes et ce que la règle change à l\'écran', () => {
    const l = brief('bras-sequence-v2d.md').split('\n').find((x) => TESTS.test(x));
    expect(l).toBeDefined();
    for (const m of ['des données où les deux côtés diffèrent', 'le cas extrême essayé de chaque côté', 'les deux branches d\'une condition',
      'le minimum et le maximum', 'un cas pour chaque garde que tu écris', 'l\'effet de la règle est vérifié, pas seulement la présence d\'un bloc',
      'Si le changement se voit à l\'écran, lance l\'app']) expect(l).toContain(m);
  });

  it('les exemples restent neutres : rien du domaine des bancs ni de leurs mutants survivants (revue L945, sur-ajustement)', () => {
    // le brief v2d est celui de tout cadence run (aiguillage.ts, BRAS_COMPLET), compte pro compris : nommer les mutants de L160 et L241
    // ferait remonter ces bancs sans rien dire des autres projets
    const l = brief('bras-sequence-v2d.md').split('\n').find((x) => TESTS.test(x))!;
    for (const m of [/domicile/i, /extérieur/i, /filtre/i, /doublon/i, /appel en échec/i, /proportion/i, /couleur/i, /grille/i, /score/i, /équipe/i, /match/i])
      expect(l).not.toMatch(m);
  });

  it('l\'app se lance dans son groupe et s\'arrête d\'un kill du groupe ; la règle de CADENCE_PORT reste', () => {
    const l = brief('bras-sequence-v2d.md').split('\n').find((x) => APP.test(x))!;
    expect(l).toContain('`set -m; <commande> > <journal> 2>&1 & echo $!`');
    expect(l).not.toContain('setsid'); // setsid fourche quand la tâche mène déjà son groupe ($! faux), et manque sur macOS (revue L945)
    expect(l).toContain('`kill -- -<numéro>`');
    expect(l).toContain('ne cherche pas d\'autres processus');
    expect(l).toContain('ni pkill, ni killall, ni pgrep -f');
    expect(l).toContain('Si la variable d\'environnement CADENCE_PORT est définie');
  });

  it('la recette du brief arrête bien l\'app et ses enfants, contrôle des tâches actif ou non', () => {
    // la recette telle que le brief l'écrit, avec une « app » qui lance un enfant (comme npm run dev lance vite) : le numéro rendu est celui
    // du groupe. Avec le contrôle des tâches déjà actif, l'ancienne recette setsid rendait le pid d'un parent sorti aussitôt (revue L945).
    const l = brief('bras-sequence-v2d.md').split('\n').find((x) => APP.test(x))!;
    const recette = /`(set -m; <commande> > <journal> 2>&1 & echo \$!)`/.exec(l)![1]
      .replace('<commande>', 'sh -c "sleep 60 & sleep 60"').replace('<journal>', '/dev/null').replace(' & echo $!', ' & p=$!');
    for (const avantRecette of ['', 'set -m; ', 'set +m; ']) {
      const r = spawnSync('bash', ['-c', `${avantRecette}${recette}; sleep 0.3; n=$(pgrep -g $p | wc -l); kill -- -$p; sleep 0.3; echo "$n $(pgrep -g $p | wc -l)"`],
        { encoding: 'utf8' });
      const [avant, apres] = r.stdout.trim().split(' ').map(Number);
      expect(avant).toBeGreaterThanOrEqual(2);
      expect(apres).toBe(0);
    }
  });

  it('la preuve d\'une demande livrée n\'attend pas le sha : un seul commit', () => {
    expect(brief('bras-sequence-v2d.md')).toMatch(PREUVE);
  });

  it('cadence run les garde dans le brief envoyé ; le registre filtré par cadence run ne garde pas la ligne de preuve', () => {
    for (const o of [{}, { specCheck: true, analyse: true }]) {
      for (const choix of [undefined, 'humaine', 'D-3']) {
        const e = briefEnvoye(brief('bras-sequence-v2d.md'), choix, o);
        expect(e).toMatch(TESTS);
        expect(e).toMatch(APP);
      }
      expect(briefEnvoye(brief('bras-sequence-v2d.md'), 'humaine', o)).toMatch(PREUVE);
      expect(briefEnvoye(brief('bras-sequence-v2d.md'), undefined, o)).not.toMatch(PREUVE);
    }
  });

  it('L1294 : cadence run dit où écrire un test, sous la ligne des tests, dans le brief complet comme dans le léger ; les fichiers du banc ne le disent pas', () => {
    for (const b of ['bras-sequence-v2d.md', 'bras-A.md']) {
      expect(brief(b)).not.toContain(PLACE_DES_TESTS);
      for (const o of [{}, { specCheck: true }]) {
        const lignes = briefEnvoye(brief(b), undefined, o).split('\n');
        const n = lignes.indexOf(PLACE_DES_TESTS);
        expect(lignes[n - 1]).toMatch(/^- (Fais le changement avec ses tests|Travaille comme une session Claude Code normale) : /);
        expect(lignes.filter((l) => l === PLACE_DES_TESTS)).toHaveLength(1);
      }
    }
    for (const m of ['un test par comportement visible', 'au fichier de test du module touché', 'jamais dans un fichier au nom du lot', 'supprime les tests de ce qui disparaît'])
      expect(PLACE_DES_TESTS).toContain(m);
  });

  it('le bras A, la référence du banc, reste Claude seul : il ne reçoit aucune des trois', () => {
    for (const r of [TESTS, APP, PREUVE]) expect(brief('bras-A.md')).not.toMatch(r);
  });
});
