// L945 : bancs du 28-11 (13 h 11, mini-blue) et du 16-11 (Big-Blue), cadence-run contre A. Mutations : 7-ol-companion-L160, cadence-run
// 5/12 contre 11/12. Le test « même taille » avait mis la formation la plus large à domicile (le mutant widestRow(home) survit), et ni la
// couleur, ni la proportion, ni la place dans la grille n'étaient vérifiées (6 mutants survivants) ; à L241 survivaient des gardes sans
// cas (filtre de score, dédoublonnage, appel en échec). Temps (6 répétitions sur Big-Blue, transcripts) : l'arrêt de l'app coûte 15 à 17 s
// à cadence-run contre 4 à 5 s à A (recherche dans /proc, ss, pkill -P), et la retouche du registre après le commit 9 s contre 2 s.
// Le brief v2d dit désormais : un test qui tombe dans les deux sens, l'app dans son groupe arrêtée d'un kill, un seul commit.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { briefEnvoye } from '../src/run/run.js';

const brief = (b: string) => readFileSync(join(import.meta.dirname, '..', 'briefs', b), 'utf8');
const TESTS = /^- Fais le changement avec ses tests : .*Chaque test tombe si l'on casse sa règle dans un sens ou dans l'autre/m;
const APP = /^- Si tu lances l'application, lance-la dans son propre groupe de processus/m;
const PREUVE = /^- Avant de commiter, relis le registre : .*un seul commit, sans retouche après\)/m;

describe('L945 — brief v2d : tests qui tuent les mutations, app arrêtée d\'un coup, un seul commit', () => {
  it('la consigne de tests nomme les données asymétriques, les gardes et ce que la règle change à l\'écran', () => {
    const l = brief('bras-sequence-v2d.md').split('\n').find((x) => TESTS.test(x));
    expect(l).toBeDefined();
    for (const m of ['des données où les deux côtés diffèrent', 'le cas extrême essayé de chaque côté', 'un cas pour chaque garde que tu écris',
      'valeur, proportion, couleur, place dans la grille', 'pas seulement la présence d\'un bloc', 'Si le changement se voit à l\'écran, lance l\'app']) expect(l).toContain(m);
  });

  it('l\'app se lance dans son groupe et s\'arrête d\'un kill du groupe ; la règle de CADENCE_PORT reste', () => {
    const l = brief('bras-sequence-v2d.md').split('\n').find((x) => APP.test(x))!;
    expect(l).toContain('`setsid <commande> > <journal> 2>&1 & echo $!`');
    expect(l).toContain('`kill -- -<numéro>`');
    expect(l).toContain('ne cherche pas d\'autres processus');
    expect(l).toContain('ni pkill, ni killall, ni pgrep -f');
    expect(l).toContain('Si la variable d\'environnement CADENCE_PORT est définie');
  });

  it('la recette du brief arrête bien l\'app et ses enfants', () => {
    // une « app » qui lance un enfant, comme npm run dev lance vite : le numéro rendu est celui du groupe
    const r = spawnSync('bash', ['-c', 'setsid sh -c "sleep 60 & sleep 60" > /dev/null 2>&1 & p=$!; sleep 0.3; n=$(pgrep -g $p | wc -l); '
      + 'kill -- -$p; sleep 0.3; echo "$n $(pgrep -g $p | wc -l)"'], { encoding: 'utf8' });
    const [avant, apres] = r.stdout.trim().split(' ').map(Number);
    expect(avant).toBeGreaterThanOrEqual(2);
    expect(apres).toBe(0);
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

  it('le bras A, la référence du banc, reste Claude seul : il ne reçoit aucune des trois', () => {
    for (const r of [TESTS, APP, PREUVE]) expect(brief('bras-A.md')).not.toMatch(r);
  });
});
