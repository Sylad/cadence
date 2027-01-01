import { configDefaults, defineConfig } from 'vitest/config';
import { TestsChangesDabord } from './test/tests-changes-dabord.js';

// L350 : la suite de cadence respecte la part de machine que la vague donne à chaque session (CADENCE_TEST_WORKERS) ; sans elle, le défaut de vitest (tous les cœurs).
const workers = Number(process.env.CADENCE_TEST_WORKERS);
const share = Number.isInteger(workers) && workers >= 1 ? workers : undefined;

// L445 : plugins/cadence-hud/tsconfig.json étend .claude-plugin/types/tsconfig.json, écrit par Claude Code et non versionné
// (absent d'un git clone neuf, donc de la CI publish.yml). Vite lit le tsconfig le plus proche de chaque .ts qu'il transforme et
// plante sur cet extends ; tsconfigRaw en chaîne lui évite cette lecture (un objet serait fusionné avec le tsconfig lu). La suite n'a besoin d'aucune option de tsconfig (esbuild a ses défauts).
const esbuild = { tsconfigRaw: '{}' };

// L1375 : sur GitHub (CI=true, aussi posé par la répétition de `cadence release`), les tests changés depuis la dernière version passent d'abord et la
// suite s'arrête au premier test rouge (L1395) ; ailleurs, l'ordre de vitest et la suite jouée jusqu'au bout.
const ci = process.env.CI === 'true';

// Le réglage commun à la racine et à chaque projet. Les projets le reprennent sans `extends: true` : un projet qui étend rejoue le globalSetup,
// qui crée et détruit la racine temporaire de la suite, une fois par projet (le second voit le TMPDIR du premier et refuse de supprimer).
// Le globalSetup reste porté une seule fois, par la config racine.
const commun = {
  // L994 (vitest 4) : maxWorkers remplace poolOptions.{forks,threads}.{min,max}* ; sans minimum, plus de conflit avec la borne.
  maxWorkers: share,
  // L150 : 5 s (défaut) ne tient pas quand une autre suite ou une livraison occupe la machine (un test lance des dépôts git et des sessions simulées).
  testTimeout: 30_000,
  hookTimeout: 30_000,
  setupFiles: ['test/setup-env.ts'],
  // Dans chaque projet : un worker lit le bail de son projet, jamais celui de la racine.
  bail: ci ? 1 : 0,
};

// L583 : deux projets. Les tests « lourds » (probe-L539-bords, mise-en-service L195) lancent des dépôts git et des installations : mesurés
// par L579, 2 à 3 s seuls et 12 à 13 s sous une charge moyenne de 127, quand le reste de la suite les dispute au même moment. Ils sont joués
// après les autres (sequence.groupOrder, L994 : vitest 2 n'en avait pas et jouait d'abord les projets multi-forks), un fichier à la fois dans un même
// processus (maxWorkers 1 et isolate false, l'équivalent que vitest 4 donne de l'ancien poolOptions.forks.singleFork).
// `npx vitest run` joue les deux projets : la porte, le clone neuf et la CI sans option.
// L630 : les tests de signal de verify et de verify-gate (13 fichiers, dont porte-deportee-creneau-l624) lancent des processus et des délais au mur ;
// instables sous charge sur sept lots (L505 L528 L540 L550 L555 L567 L579), ils rejoignent le projet au lieu d'un correctif par test.
const signalVerify = [
  'test/porte-deportee-creneau-l624.test.ts',
  'test/verify-gate-reads-plan-detect.test.ts',
  'test/verify-gate-reads-plan-edges.test.ts',
  'test/verify-gate-reads-plan-narrow-probe.test.ts',
  'test/verify-gate-reads-plan-narrow.test.ts',
  'test/verify-gate-reads-plan.test.ts',
  'test/verify-gate-recorded.test.ts',
  'test/verify-gate.test.ts',
  'test/verify-journal-limites.test.ts',
  'test/verify-journal-local.test.ts',
  'test/verify-journal.test.ts',
  'test/verify-target.test.ts',
  'test/verify.test.ts',
];
// L769 : porte-mod (mod cadence-hud, R5 lance tsc et claude plugin test) dépasse 5 s sous la charge d'une porte complète (porte rouge de L765 le 17-11).
const lourds = ['test/probe-L539-bords.test.ts', 'test/mise-en-service.test.ts', 'test/porte-mod.test.ts', ...signalVerify];

// plugins/ : mods Claude Code, testés par `claude plugin test`, pas par vitest
const exclude = [...configDefaults.exclude, 'plugins/**'];

export default defineConfig({
  esbuild,
  test: {
    ...commun,
    globalSetup: ['test/global-setup.ts'],
    exclude,
    // L'ordre se décide une fois pour toute la suite : vitest ne lit ce réglage qu'à la racine.
    ...(ci ? { sequence: { sequencer: TestsChangesDabord } } : {}),
    projects: [
      {
        esbuild,
        test: { ...commun, name: 'principal', exclude: [...exclude, ...lourds], sequence: { groupOrder: 0 } },
      },
      {
        esbuild,
        test: { ...commun, name: 'lourds', include: lourds, pool: 'forks', maxWorkers: 1, isolate: false, sequence: { groupOrder: 1 } },
      },
    ],
  },
});
