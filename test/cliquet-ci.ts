// L'étape « Qualité du code (cliquet) » de .github/workflows/tests.yml jouée telle qu'écrite (L822, L1051) : `npm run qualite --` remplacé par un lanceur
// qui appelle le vrai cliquet (retardSurBranche, lireRef, appliquer) sur une mesure donnée, `gh` par un faux qui rend les runs verts voulus.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { tempDir } from './helpers.js';

const RACINE = join(import.meta.dirname, '..');
export const WF = readFileSync(join(RACINE, '.github/workflows/tests.yml'), 'utf8');

/** L'étape « Qualité du code (cliquet) » de tests.yml : son bloc d'env et son bloc `run: |`. */
export function etape(): { texte: string; script: string } {
  const debut = WF.indexOf('- name: Qualité du code (cliquet)');
  expect(debut, 'étape du cliquet dans tests.yml').toBeGreaterThan(0);
  const texte = WF.slice(debut, WF.indexOf('\n      - ', debut + 1));
  const bloc = /^ {8}run: \|\n((?: {10}.*\n?)+)/m.exec(texte);
  expect(bloc, 'bloc run: | du cliquet').not.toBeNull();
  return { texte, script: bloc![1].split('\n').map((l) => l.slice(10)).join('\n') };
}

/** Le lanceur : la ligne de commande de scripts/qualite.mjs, la mesure lue dans QUALITE_TEST_MESURE au lieu des outils. */
const LANCEUR = `import { appliquer, lireRef, retardSurBranche } from ${JSON.stringify(join(RACINE, 'scripts/qualite.mjs'))};
const args = process.argv.slice(2);
const i = args.indexOf('--contre');
const ref = i >= 0 ? args[i + 1] : null;
const plage = args.includes('--plage');
console.log('contre=' + (ref ?? 'aucun') + (plage ? ' --plage' : ''));
const retard = ref ? retardSurBranche(process.cwd(), ref) : null;
if (retard) { console.error(retard.texte); process.exit(retard.code); }
try {
  const r = ref ? lireRef(process.cwd(), ref, { plage }) : null;
  // L1051 r2 : la mesure de l'arbre d'un commit (sommet d'un lot de config) lue dans QUALITE_TEST_MESURES_A, par sha ; un sha absent est une mesure qui échoue
  const parSha = process.env.QUALITE_TEST_MESURES_A ? JSON.parse(process.env.QUALITE_TEST_MESURES_A) : null;
  if (r && parSha) r.mesureA = (sha) => { if (!parSha[sha]) throw new Error('mesure impossible au commit ' + sha); console.log('mesure au commit ' + sha); return parSha[sha]; };
  const { code, texte } = appliquer(process.cwd(), 'verifier', JSON.parse(process.env.QUALITE_TEST_MESURE), r);
  (code ? console.error : console.log)(texte);
  process.exit(code);
} catch (e) {
  console.error(e.message);
  process.exit(2);
}
`;
const lanceur = (() => { const f = join(tempDir(), 'lanceur.mjs'); writeFileSync(f, LANCEUR); return f; })();

/** Un faux `gh` : note ses arguments, rend les sha de FAUX_GH_VERTS (un par ligne, comme `--jq '.workflow_runs[].head_sha'`), ou échoue si FAUX_GH_PANNE. */
const binGh = (() => {
  const bin = join(tempDir(), 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "$@" >> "$FAUX_GH_LOG"\n[ -n "$FAUX_GH_PANNE" ] && { echo "HTTP 503" >&2; exit 1; }\nprintf \'%s\\n\' $FAUX_GH_VERTS\n');
  chmodSync(join(bin, 'gh'), 0o755);
  return bin;
})();

/**
 * Joue l'étape dans `dir` comme la CI (bash -e) : `verts` les sha des runs verts rendus par l'API (récents d'abord), 'panne' si l'API échoue ; la mesure du sommet est `mesure`,
 * celle de l'arbre d'un commit (sommet d'un lot de config, L1051 r2) est lue dans `mesuresA` par sha.
 */
export function jouer(dir: string, verts: string[] | 'panne', mesure: Record<string, number>, branche = 'main', avant = '', mesuresA: Record<string, Record<string, number>> = {}, refType = 'branch') {
  const { script } = etape();
  expect(script).toContain('npm run qualite -- ');
  const log = join(tempDir(), 'gh.log');
  const p = spawnSync('bash', ['-e', '-c', script.replace('npm run qualite --', `node ${JSON.stringify(lanceur)}`)], {
    cwd: dir, encoding: 'utf8',
    env: {
      ...process.env, PATH: `${binGh}:${process.env.PATH}`, DEFAUT: 'main', GH_TOKEN: 'x', GITHUB_REPOSITORY: 'Sylad/cadence', GITHUB_REF_NAME: branche, GITHUB_REF_TYPE: refType, POUSSE_AVANT: avant,
      FAUX_GH_LOG: log, FAUX_GH_VERTS: verts === 'panne' ? '' : verts.join(' '), FAUX_GH_PANNE: verts === 'panne' ? '1' : '', QUALITE_TEST_MESURE: JSON.stringify(mesure),
      QUALITE_TEST_MESURES_A: JSON.stringify(mesuresA),
    },
  });
  let appels = '';
  try { appels = readFileSync(log, 'utf8'); } catch { /* gh jamais appelé */ }
  return { code: p.status, sortie: `${p.stdout}${p.stderr}`, appels };
}

/** Le vrai cliquet contre une référence donnée, hors workflow : ce qu'aurait rendu l'étape d'avant (r0 : github.event.before, ou HEAD~1). */
export const contre = (dir: string, ref: string, mesure: Record<string, number>) =>
  spawnSync('node', [lanceur, '--contre', ref], { cwd: dir, encoding: 'utf8', env: { ...process.env, QUALITE_TEST_MESURE: JSON.stringify(mesure) } }).status;

/** Le texte du cliquet en deux : le verdict, puis le bloc « À surveiller » (en-tête et hausses de longueur), écrit avant un refus et après un vert (L1330) ; '' sans signal. */
export function separer(texte: string): [string, string] {
  const signal = /^À surveiller : .*(?:\n {2}.*)*\n?/m.exec(texte)?.[0] ?? '';
  return [texte.replace(signal, ''), signal];
}
