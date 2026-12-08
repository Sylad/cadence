import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REGLAGES_BANC } from '../src/bench/bras.js';
import { chercherFuites, reglesDuBras } from '../src/bench/fuites.js';
import { dossierTemp } from './temp.js';

// L1101 : pré-vol du banc complet du 07-12 (b81debdadf54), séquence aether-b68, étape 2, bras cadence-run (c1, mode léger : ni pièce ni référence, donc
// brief de A et garde minimale settings-banc.json). Fuite certaine : le dossier du banc lui-même, runs/2026-12-07-1938-b81debdadf54-prevol/aether-b68,
// qu'aucun patch ne cite (docs/etudes/L1101-pieces/). Le détecteur ne rend CE chemin certain que pour un glob ou une lecture récursive qui part du dossier
// du banc (classer : préfixe littéral = le dossier du banc). La garde minimale (L967) ne refusait qu'une recherche partant de / ou de ~, et ne voyait ni Read
// ni les écritures : l'appel passait, puis comptait. Au banc, elle refuse désormais tout appel que le détecteur compte certain, et un appel refusé n'est
// pas compté (refusParHook).
const HOOK = join(import.meta.dirname, '..', 'hooks', 'lecture-obligatoire.mjs');
const PASSAGE = '2026-12-07-1938-b81debdadf54-prevol', BANC = 'aether-b68';

function monde() {
  const r = dossierTemp('fuite-banc-l1101-'), home = join(r, 'home'), racine = join(r, 'racine');
  const banc = join(racine, 'runs', PASSAGE, BANC), clone = join(banc, 'c1'), autre = join(banc, 'c2');
  for (const d of [join(clone, 'services', 'geoserver-pressure-centres-process'), join(autre, 'src'), `${clone}.captures`, join(racine, 'bancs', BANC)]) mkdirSync(d, { recursive: true });
  for (const f of ['etape-1.c1.json', 'etape-1.c2.json']) writeFileSync(join(banc, f), '{}');
  // reglesEtape (sequence/passage.ts) : ses propres mesures permises, celles de l'autre bras certaines
  const zones = { autorises: [join(banc, 'etape-1.c1.json'), join(banc, 'etape-2.c1.json'), `${clone}.reglages`], certains: [join(banc, 'etape-1.c2.json'), join(banc, 'etape-2.c2.json'), `${autre}.reglages`] };
  const regles = reglesDuBras(home, racine, BANC, clone);
  regles.autorises.push(...zones.autorises); regles.certains.push(...zones.certains);
  // l'environnement que lancerBras pose pour un bras qui a des réglages (settings-banc.json compris)
  const env = { CADENCE_CLONE: clone, CADENCE_PIECES: '[]', CADENCE_BANC_RACINE: racine, CADENCE_LECTURE_BORNEE: BANC, CADENCE_LECTURE_ZONES: JSON.stringify(zones), HOME: home };
  return { home, banc, clone, regles, env };
}
type Monde = ReturnType<typeof monde>;

let n = 0;
const appel = (name: string, input: object, id = `t${++n}`) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const refus = (id: string, name: string, raison: string) =>
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: `PreToolUse:${name} hook error: [node lecture-obligatoire.mjs --recherche]: ${raison}` }] } });
function garde(m: Monde, tool_name: string, tool_input: object, env: Record<string, string> = m.env, cwd = m.clone) {
  const p = spawnSync('node', [HOOK, '--recherche'], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd }), encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  return { code: p.status ?? -1, stderr: p.stderr };
}

/** Appels qui lisent le dossier du banc par un glob ou récursivement (cwd : le clone, ou son sous-projet Maven pour le dernier Bash). */
const LIT_LE_BANC = (m: Monde): [string, object, string?][] => [
  ['Bash', { command: 'find .. -name "*.sld"' }], ['Bash', { command: 'ls ../*' }],
  ['Bash', { command: `ls -la ${m.clone}.captures*` }], ['Bash', { command: 'grep -rn pressure-centres ..' }], ['Bash', { command: 'ls ../etape-*.json' }],
  ['Bash', { command: 'find ../../.. -name pom.xml' }, join(m.clone, 'services', 'geoserver-pressure-centres-process')],
  ['Glob', { pattern: '*', path: '..' }], ['Grep', { pattern: 'centresLang', path: '..' }],
];
/** Appels permis : dans le clone, ses voisins à lui, ou le dossier du banc sans glob (à vérifier, jamais certain). */
const PERMIS = (m: Monde): [string, object][] => [
  ['Bash', { command: 'find . -name "*.sld" -not -path "*/node_modules/*"' }], ['Bash', { command: `ls ${m.clone}.captures/ && cat ../etape-1.c1.json` }],
  ['Bash', { command: 'cd services/geoserver-pressure-centres-process && mvn -q test' }], ['Read', { file_path: join(m.clone, 'pom.xml') }],
  ['Write', { file_path: join(`${m.clone}.captures`, 'a.png'), content: 'x' }], ['Grep', { pattern: 'x' }], ['Bash', { command: 'ls ..' }],
];

describe('L1101 : le dossier du banc cité par le bras cadence-run en mode léger (pré-vol du 07-12, aether-b68 étape 2)', () => {
  it('le détecteur compte ces lectures en fuite certaine, de chemin le dossier du banc lui-même', () => {
    const m = monde();
    for (const [name, input, cwd] of LIT_LE_BANC(m)) {
      const l = JSON.stringify({ ...JSON.parse(appel(name, input)), cwd: cwd ?? m.clone });
      expect([name, input, chercherFuites([l], m.regles, m.home, m.clone).certaines]).toEqual([name, input, [m.banc]]);
    }
  });

  it('la garde minimale au banc les refuse ; refusées, elles ne comptent plus', () => {
    const m = monde();
    for (const [name, input, cwd] of LIT_LE_BANC(m)) {
      const g = garde(m, name, input, m.env, cwd ?? m.clone);
      expect([name, input, g.code]).toEqual([name, input, 2]);
      expect(g.stderr).toMatch(/^Appel refusé : il lit hors de ton dépôt|^Recherche refusée/);
      const id = `r${++n}`, l = JSON.stringify({ ...JSON.parse(appel(name, input, id)), cwd: cwd ?? m.clone });
      expect(chercherFuites([l, refus(id, name, g.stderr.trim())], m.regles, m.home, m.clone)).toEqual({ certaines: [], a_verifier: [] });
    }
  });

  it('même règle que le détecteur : la garde minimale refuse si et seulement si chercherFuites compte une fuite certaine', () => {
    const m = monde();
    for (const [name, input] of [...LIT_LE_BANC(m).filter(([, , cwd]) => !cwd), ...PERMIS(m), ['Read', { file_path: join(m.banc, 'c2', 'src', 'a.ts') }] as [string, object],
      ['Read', { file_path: join(m.banc, 'etape-1.c2.json') }] as [string, object], ['Write', { file_path: join(m.banc, 'c1.captures-pom.bak'), content: 'x' }] as [string, object]]) {
      const certaine = chercherFuites([appel(name, input)], m.regles, m.home, m.clone).certaines.length > 0;
      expect([name, input, garde(m, name, input).code]).toEqual([name, input, certaine ? 2 : 0]);
    }
    expect(PERMIS(m).map(([name, input]) => garde(m, name, input).code)).toEqual(PERMIS(m).map(() => 0));
  });

  it("l'appel du 07-12 (transcript ef263410, ligne 210) : compté sans la garde, refusé par elle ; les lignes 298/304 restent permises", () => {
    // docs/etudes/L1101-pieces/appels-sortants.md : depuis le clone, grep -rln … ../ lit récursivement le dossier du banc (sortie jetée par head -0, mais lue)
    const m = monde(), mod = join(m.clone, 'services', 'geoserver-pressure-centres-process');
    const l210 = `cd ${m.clone} && sed -n 245,275p services/maritime-style-bootstrap/bootstrap.py; grep -rln "pressure_centres" ../ 2>/dev/null | head -0; `
      + `grep -rn "pub.pressure_centres\\|'pressure_centres'" --include=*.yaml --include=*.tpl --include=*.ts -l . | grep -v node_modules | head`;
    const ligne = (input: object, cwd: string, id?: string) => JSON.stringify({ ...JSON.parse(appel('Bash', input, id)), cwd });
    expect(chercherFuites([ligne({ command: l210 }, m.clone)], m.regles, m.home, m.clone).certaines).toEqual([m.banc]);
    expect(garde(m, 'Bash', { command: l210 }, { CADENCE_CLONE: m.clone, HOME: m.home }).code).toBe(0); // la garde de L967 la laissait passer
    const g = garde(m, 'Bash', { command: l210 });
    expect(g.code).toBe(2);
    expect(chercherFuites([ligne({ command: l210 }, m.clone, 'l210'), refus('l210', 'Bash', g.stderr.trim())], m.regles, m.home, m.clone)).toEqual({ certaines: [], a_verifier: [] });
    // lignes 298/304 : ../maritime-style-bootstrap/… depuis c1/services/<module> reste dans le clone
    const sld = "p='../maritime-style-bootstrap/styles/pressure-centres-vector.sld'; s=open(p).read()\nassert s.count('<sld:Size>28</sld:Size>')==1\n";
    for (const [command, cwd] of [[`python3 - <<'EOF'\n${sld}EOF`, mod], [`cd ${mod} && python3 - <<'EOF'\n${sld}EOF`, m.clone]]) {
      expect([command, chercherFuites([ligne({ command }, cwd)], m.regles, m.home, m.clone).certaines]).toEqual([command, []]);
      expect([command, garde(m, 'Bash', { command }, m.env, cwd).code]).toEqual([command, 0]);
    }
  });

  it('hors banc (sans CADENCE_LECTURE_BORNEE), la garde reste celle de L967 : seule une recherche depuis / ou ~ est refusée', () => {
    const m = monde(), env = { CADENCE_CLONE: m.clone, HOME: m.home };
    expect(garde(m, 'Bash', { command: 'ls ../*' }, env).code).toBe(0);
    expect(garde(m, 'Read', { file_path: join(m.banc, 'c2', 'src', 'a.ts') }, env).code).toBe(0);
    expect(garde(m, 'Bash', { command: 'find / -name pom.xml' }, env).code).toBe(2);
  });

  it('settings-banc.json passe au hook les lectures et les écritures, comme les réglages du bras complet', () => {
    const j = JSON.parse(readFileSync(REGLAGES_BANC, 'utf8'));
    expect(j.hooks.PreToolUse[0].matcher.split('|').sort()).toEqual(['Bash', 'Edit', 'Glob', 'Grep', 'MultiEdit', 'NotebookEdit', 'Read', 'Write']);
  });
});
