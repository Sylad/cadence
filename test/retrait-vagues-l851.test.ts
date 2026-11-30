import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mesurerDeclarations } from './declarations-vivantes.js';
import { tempDir } from './helpers.js';

// L851 (D-51, retrait des vagues R2, docs/etudes/retrait-vagues.md §4) : les fichiers mixtes de src/orchestrate/ perdent leurs déclarations
// de vague, sauf celles qu'un cas de test mixte utilise encore comme montage (newLot, registerWave, sealAcceptation, prepareTree…) :
// R3 (L852) réécrit ces cas sans vague, puis retire ces déclarations et cette liste.

const RACINE = join(import.meta.dirname, '..');

/**
 * Les déclarations de src/orchestrate/ que src/cli.ts n'atteint plus et qui restent, parce qu'un cas mixte (une fonction vivante testée sur un
 * montage de vague) s'en sert encore. Cliquet : la liste ne fait que baisser (R3), une déclaration de vague neuve ou oubliée la fait échouer.
 */
const GARDEES_POUR_R3: Record<string, string[]> = {
  'src/orchestrate/accept-regles.ts': ['hasName', 'listeDeclaree', 'exigees', 'testsAbsents'],
  'src/orchestrate/accept.ts': [
    'acceptationFile', 'resealedRouge', 'sealAcceptation', 'checkAcceptation', 'lotStartHead', 'ficheAmended', 'firstCommitTouching', 'lockViolations',
    'ordinaryText', 'acceptText',
  ],
  'src/orchestrate/baseline.ts': ['compareBaseline'],
  'src/orchestrate/command-args.ts': [
    'Args', 'parseBudget', 'LOT_LIKE', 'lotArg', 'lotBudgetArg', 'asksAnotherAction', 'launchesWave', 'SINCE_FOLLOW', 'BOOLEAN_FLAGS', 'parseOrchestrateArgs',
  ],
  'src/orchestrate/continue.ts': ['parseUntil', 'parsePriority'],
  'src/orchestrate/cycle/plan-writes.ts': ['leadMoved'],
  'src/orchestrate/decisions.ts': ['Decision', 'MAX_TEXT', 'WHO', 'DECIDED', 'isDecision', 'humanDecisions'],
  'src/orchestrate/gate-parts.ts': ['withFiles', 'redCandidates', 'redAloneGate'],
  'src/orchestrate/guard.ts': [
    'MARK', 'GATE_MARK', 'gateHook', 'ours', 'waveLine', 'hook', 'hookPath', 'excludeLine', 'excludeFile', 'excludeMemo', 'ExcludeMemo', 'rememberExclude',
    'readExcludeMemo', 'restoreExclude', 'addExclude', 'removeExclude', 'PW_DIR', 'PW_PATTERN', 'PW_MARK', 'addPlaywrightExclude', 'removePlaywrightExclude',
    'installPrePush', 'removePrePush', 'keepGateGuard', 'canInstallPrePush', 'out', 'guardPresent', 'Snapshot', 'snapshot',
  ],
  'src/orchestrate/integrate.ts': ['repoBranch', 'patchId', 'advance'],
  'src/orchestrate/integration-vivante.ts': ['runsElsewhere'],
  'src/orchestrate/launch.ts': ['killSessions', 'peakContext'],
  'src/orchestrate/maquette-ecran.ts': [
    'isObj', 'list', 'states', 'hasTestid', 'hasSection', 'escapeHtml', 'ecranPage', 'missingEntries', 'copyCaptures', 'completeIndex',
  ],
  'src/orchestrate/partage.ts': [
    'OtherTouched', 'citedFiles', 'IMPORT_SPEC', 'importedCode', 'risksOf', 'sealedAtRisk', 'sharedFiles', 'touchedByOthers', 'partageOf', 'partageBrief',
    'partageLines',
  ],
  'src/orchestrate/registry.ts': ['registerWave', 'updateWaveRepos', 'unregisterWave'],
  'src/orchestrate/snapshot.ts': ['BIN_ENTRIES', 'COPIED', 'toolDirOf', 'SnapshotRefusal', 'resolveModulesDir', 'takeSnapshot'],
  'src/orchestrate/state.ts': ['NewLot', 'newLot', 'excludeState'],
  'src/orchestrate/status.ts': ['liveLines'],
  'src/orchestrate/workers.ts': ['redAlone'],
  'src/orchestrate/worktree.ts': [
    'legacyLotSlug', 'TreeSpec', 'mirrorNodeModules', 'linkIgnored', 'linkNames', 'prepareTree', 'blockingRefusal', 'keptBranchesOfLot', 'planFileSet',
    'integrated', 'trackedDirty', 'untrackedFiles', 'Removal', 'removeTree', 'planSeenFrom',
  ],
};

describe('retrait des vagues R2 (L851) : les fichiers mixtes de src/orchestrate/ ne gardent que du vivant et le montage de R3', () => {
  it('les seules déclarations que src/cli.ts n\'atteint plus sont celles gardées pour R3 (les ré-exports `export { … } from` mis à part)', () => {
    const mortes = Object.fromEntries(
      mesurerDeclarations(RACINE)
        .filter((b) => b.fichier.startsWith('src/orchestrate/'))
        .map((b) => [b.fichier, b.nomsMorts.filter((n) => n !== 'ExportDeclaration')] as const)
        .filter(([, n]) => n.length > 0),
    );
    expect(mortes).toEqual(GARDEES_POUR_R3);
  });

  it('knip, src/orchestrate/ retiré des points d\'entrée : aucun export inutilisé dans src/orchestrate/ (mesure de fin de R2)', () => {
    // knip.json garde src/orchestrate/*.ts en entrée (L462) : ses exports n'y sont jamais jugés. La mesure se joue sur une copie sans cette entrée.
    const config = JSON.parse(readFileSync(join(RACINE, 'knip.json'), 'utf8')) as { entry: string[] };
    config.entry = config.entry.filter((e) => e !== 'src/orchestrate/*.ts');
    const chemin = join(tempDir(), 'knip.json');
    writeFileSync(chemin, JSON.stringify(config));
    const r = spawnSync(process.execPath, [join(RACINE, 'node_modules/knip/bin/knip.js'), '--config', chemin, '--reporter', 'json', '--include', 'exports,types'], { cwd: RACINE, encoding: 'utf8' });
    expect([0, 1], r.stderr).toContain(r.status);
    const json = JSON.parse(r.stdout) as { issues: { file: string; exports: { name: string }[]; types: { name: string }[] }[] };
    const inutiles = json.issues
      .filter((i) => i.file.startsWith('src/orchestrate/'))
      .flatMap((i) => [...i.exports, ...i.types].map((e) => `${i.file}: ${e.name}`));
    expect(inutiles).toEqual([]);
  });
});
