import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { definitionAgent } from '../scripts/banc-revue-exhaustivite.mjs';
import {
  AGENT_FILTRE, briefDuFiltre, chiffres, extraireConstats, lireReleve, main, resumer, statutsDuFiltre, type Revue,
} from '../scripts/precision-relecteurs.mjs';
import { tempDir } from './helpers.js';

// L969 (veille #78, D-50) : précision des relecteurs mesurée sur les lots du témoin D-46, avec un bras « filtre indépendant ».
// Aucune session claude n'est facturée ici : un faux `claude` en tête du PATH tient le rôle du filtre.

const RAPPORT_CODE = `**Commits reviewed**: abc1234 feat(L1): export

**Requirements**
- dates ISO in the CSV export: held src/export-csv.mjs:3

**Findings**

1. **major** — \`src/export-json.mjs:2\`: the JSON export keeps toLocaleDateString.
   Scenario: a date read in fr-FR.
2. **minor** — duplicated block, src/a.mjs:10 and src/b.mjs:12 (8 lines).

**Not verified**: none

**Proposed sub-tasks**
- raf add --parent L1 "export JSON en ISO"

Verdict: compliant after 2 fixes
`;

const RAPPORT_UX = `## Verdict
not compliant: 1 blocking

## Findings
- **Blocking** — the button is hidden at 375 px (capture 1).
  - measured: 0 px visible
- *minor*: the label is long.

## Proposed sub-tasks
- raf add --parent L2 "bouton visible"
`;

const PATH_INITIAL = process.env.PATH;
afterEach(() => { process.env.PATH = PATH_INITIAL; });

/** Un faux `claude` qui note ses arguments et rend `reponse` comme `claude -p --output-format stream-json --verbose` (L1087) : un message de l'assistant
 * puis le result. `auteur` : qui a écrit le texte du result — le modèle, Claude Code (message « <synthetic> »), aucun message, ou 'json' (un seul objet). */
type Auteur = 'modele' | 'claude-code' | 'aucun' | 'json';
function fauxClaude(reponse: string, champs: Record<string, unknown> = {}, code = 0, auteur: Auteur = 'modele'): string { // champs, code, auteur : L1087
  const bin = tempDir();
  const journal = join(bin, 'journal.json');
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
require('node:fs').writeFileSync(${JSON.stringify(journal)}, JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));
const r = { type: 'result', subtype: 'success', result: ${JSON.stringify(reponse)}, total_cost_usd: 0.12, num_turns: 3, ...${JSON.stringify(champs)} }, auteur = ${JSON.stringify(auteur)};
if (auteur === 'json') { delete r.type; console.log(JSON.stringify(r)); } else {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's' }));
  if (auteur !== 'aucun') console.log(JSON.stringify({ type: 'assistant', message: { id: 'm1', model: auteur === 'modele' ? 'claude-sonnet-5-5' : '<synthetic>', content: [{ type: 'text', text: r.result }] } }));
  console.log(JSON.stringify(r));
}
process.exitCode = ${code};
`);
  chmodSync(join(bin, 'claude'), 0o755);
  process.env.PATH = `${bin}:${PATH_INITIAL}`;
  return journal;
}

/** Un relevé avec une revue de code ajoutée depuis RAPPORT_CODE. */
function releveAvecRevue(): string {
  const d = tempDir();
  writeFileSync(join(d, 'rapport.md'), RAPPORT_CODE);
  const releve = join(d, 'releve.json');
  main(['--ajouter', releve, join(d, 'rapport.md'), '--lot', 'L1', '--relecteur', 'code-reviewer', '--bras', 'temoin', '--cout', '1.5', '--duree', '300']);
  return releve;
}

describe('L969 — les constats d\'un rapport de revue', () => {
  it('rapport du code-reviewer : les items de « Findings », gravité et fichier:ligne, sans les exigences ni les sous-tâches', () => {
    const c = extraireConstats(RAPPORT_CODE);
    expect(c.map((x) => [x.id, x.gravite, x.lieu])).toEqual([['C1', 'major', 'src/export-json.mjs:2'], ['C2', 'minor', 'src/a.mjs:10']]);
    expect(c[0].texte).toContain('Scenario: a date read in fr-FR.');
    expect(c.every((x) => x.verite === null && x.filtre === null)).toBe(true);
  });

  it('rapport du ux-reviewer : titres ##, sous-items rattachés à leur constat, gravité en majuscule ou en italique', () => {
    const c = extraireConstats(RAPPORT_UX);
    expect(c.map((x) => x.gravite)).toEqual(['blocking', 'minor']);
    expect(c[0].texte).toContain('measured: 0 px visible');
  });

  it('un constat qui commence par un nom de section ne ferme pas la section ; « ## Findings (2) » est un titre', () => {
    const c = extraireConstats('## Findings (2)\n- verdict line is not the last line (src/r.mjs:4), major\n- requirements list empty, minor\n## Verdict\nnot compliant');
    expect(c.map((x) => [x.gravite, x.lieu])).toEqual([['major', 'src/r.mjs:4'], ['minor', null]]);
  });

  it('section absente ou vide : aucun constat', () => {
    expect(extraireConstats('Verdict: compliant')).toEqual([]);
    expect(extraireConstats('**Findings**: none\n\n**Not verified**: none\n\ncompliant')).toEqual([]);
  });
});

describe('L969 — le relevé : ajouter, trancher, résumer', () => {
  it('--ajouter écrit la revue avec ses coûts ; --trancher pose la vérité et refuse un id ou un statut inconnu', () => {
    const releve = releveAvecRevue();
    const [revue] = lireReleve(releve).revues;
    expect(revue).toMatchObject({ lot: 'L1', bras: 'temoin', relecteur: 'code-reviewer', coutUsd: 1.5, dureeS: 300, filtre: null });
    expect(main(['--trancher', releve, '--revue', '1', 'C1=fonde'])).toContain('restent C2');
    expect(() => main(['--trancher', releve, '--revue', '1', 'C9=fonde'])).toThrow(/constat inconnu : C9/);
    expect(() => main(['--trancher', releve, '--revue', '1', 'C2=peut-etre'])).toThrow(/statut inconnu/);
    expect(() => main(['--trancher', releve, '--revue', '2', 'C2=fonde'])).toThrow(/de 1 à 1/);
    expect(lireReleve(releve).revues[0].constats.map((c) => c.verite)).toEqual(['fonde', null]);
  });

  it('--ajouter refuse un bras hors du témoin D-46 et un coût illisible', () => {
    const d = tempDir();
    writeFileSync(join(d, 'r.md'), RAPPORT_CODE);
    expect(() => main(['--ajouter', join(d, 'x.json'), join(d, 'r.md'), '--lot', 'L1', '--relecteur', 'r', '--bras', 'banc'])).toThrow(/--bras/);
    expect(() => main(['--ajouter', join(d, 'x.json'), join(d, 'r.md'), '--lot', 'L1', '--relecteur', 'r', '--bras', 'cadence', '--cout', 'cher'])).toThrow(/--cout/);
  });

  it('chiffres : précision brute sur les constats tranchés, précision des gardés par le filtre, fondés perdus, préexistants graves', () => {
    const c = (gravite: 'blocking' | 'major' | 'minor', verite: Revue['constats'][number]['verite'], filtre: Revue['constats'][number]['filtre']) => ({ id: 'C', gravite, lieu: null, texte: '', verite, filtre });
    const revue: Revue = {
      lot: 'L1', projet: null, bras: 'cadence', relecteur: 'code-reviewer', rapport: 'r.md', coutUsd: 2, dureeS: null,
      filtre: { modele: 'sonnet', coutUsd: 0.5, dureeS: 60, reponse: '' },
      constats: [c('major', 'fonde', 'fonde'), c('major', 'fonde', 'sans-defaut'), c('minor', 'sans-defaut', 'fonde'), c('minor', 'sans-defaut', 'sans-defaut'), c('blocking', 'preexistant', 'preexistant'), c('minor', null, null)],
    };
    expect(chiffres([revue])).toMatchObject({
      constats: 6, tranches: 5, fondes: 2, sansDefaut: 2, preexistantsBloquants: 1, precision: '40 %',
      filtres: 5, gardes: 2, precisionFiltre: '50 %', perdus: 1, perdusGraves: 1, coutRevuesUsd: 2, coutFiltreUsd: 0.5,
    });
    const table = resumer({ revues: [revue] });
    expect(table).toContain('| code-reviewer · cadence | 1 | 6 (5) | 2 | 2 | 1 | 40 % | 2/5 | 50 % | 1 (1) | 2.00 | 0.50 |');
    expect(table.trim().split('\n').pop()).toMatch(/^\| total \|/);
  });

  it('rien de tranché : n/d, pas de division par zéro', () => {
    expect(chiffres([])).toMatchObject({ precision: 'n/d', precisionFiltre: 'n/d', coutRevuesUsd: 0 });
  });
});

describe('L969 — le bras « filtre indépendant »', () => {
  it('le brief du filtre est un agent sans Edit ni Write, à trois statuts, qui n\'ajoute aucun constat', () => {
    const def = definitionAgent(readFileSync(AGENT_FILTRE, 'utf8'));
    expect(def.tools).toEqual(['Read', 'Grep', 'Glob', 'Bash']);
    for (const s of ['**fonde**', '**preexistant**', '**sans-defaut**', 'Add a finding of your own']) expect(def.prompt).toContain(s);
  });

  it('le brief envoyé ne porte ni le verdict du relecteur ni la vérité du lead', () => {
    const releve = releveAvecRevue();
    main(['--trancher', releve, '--revue', '1', 'C1=sans-defaut']);
    const brief = briefDuFiltre('/d', lireReleve(releve).revues[0]);
    expect(brief).toContain('C1. **major**');
    expect(brief).not.toMatch(/compliant|sans-defaut|Verdict/);
  });

  it('--filtrer joue la session dans le dépôt, sans Edit ni push, et écrit statuts, coût et durée au relevé', () => {
    const releve = releveAvecRevue();
    const depot = tempDir();
    const journal = fauxClaude('C1 — fonde — …\nC2 — sans-defaut — …\n```json\n[{"id":"C1","statut":"fonde"},{"id":"C2","statut":"sans-defaut"}]\n```');
    expect(main(['--filtrer', releve, '--revue', '1', '--depot', depot])).toMatch(/1\/2 gardé\(s\), 0.12 \$/);
    const appel = JSON.parse(readFileSync(journal, 'utf8')) as { cwd: string; args: string[] };
    expect(appel.cwd).toBe(depot);
    expect(appel.args).toEqual(expect.arrayContaining(['--agent', 'filtre-constats', '--model', 'sonnet', 'Edit,Write,NotebookEdit,Bash(git push:*)'])); // L1087 : une seule valeur
    expect(appel.args.indexOf('--disallowedTools')).toBe(appel.args.length - 2); // l'option variadique, en dernier, avec sa seule valeur
    const [revue] = lireReleve(releve).revues;
    expect(revue.constats.map((c) => c.filtre)).toEqual(['fonde', 'sans-defaut']);
    expect(revue.constats.map((c) => c.verite)).toEqual([null, null]);
    expect(revue.filtre).toMatchObject({ modele: 'sonnet', coutUsd: 0.12 });
  });

  const TRANCHE = '```json\n[{"id":"C1","statut":"fonde"},{"id":"C2","statut":"sans-defaut"}]\n```';
  it('L1087 : le result du flux décide, jamais le code de sortie — code 1 et is_error après un outil refusé, constats tranchés par le modèle : filtré', () => {
    const releve = releveAvecRevue();
    const journal = fauxClaude(TRANCHE, { is_error: true }, 1);
    expect(main(['--filtrer', releve, '--revue', '1', '--depot', tempDir()])).toMatch(/1\/2 gardé\(s\)/);
    const { args } = JSON.parse(readFileSync(journal, 'utf8')) as { args: string[] };
    expect(args[args.indexOf('--output-format') + 1]).toBe('stream-json'); expect(args).toContain('--verbose');
  });

  it('L1087 : une réponse du modèle qui commence par « HTTP 503 » ou cite ECONNRESET n\'est pas une panne (revue Codex) : filtré', () => {
    const releve = releveAvecRevue();
    fauxClaude(`HTTP 503 : le constat C1 tient, ECONNRESET n'est pas géré.\n${TRANCHE}`, { is_error: true }, 1);
    expect(main(['--filtrer', releve, '--revue', '1', '--depot', tempDir()])).toMatch(/1\/2 gardé\(s\)/);
  });

  it('L1087 : fin de quota, panne nommée après la première ligne, statut d\'API, erreur écrite par Claude Code ou sortie sans result, même en code 0 : refusé, cause dite, relevé intact', () => {
    const releve = releveAvecRevue();
    const avant = readFileSync(releve, 'utf8');
    const filtrer = () => main(['--filtrer', releve, '--revue', '1', '--depot', tempDir()]);
    fauxClaude('You\'ve hit your Opus limit · resets 3pm (Europe/Paris)', { is_error: true }, 0, 'claude-code');
    expect(filtrer).toThrow(/erreur de l'amont \(réseau, API ou quota\)/);
    fauxClaude(`Erreur pendant la revue\nECONNRESET\n${TRANCHE}`, { is_error: true }, 1, 'claude-code');
    expect(filtrer).toThrow(/erreur de l'amont \(réseau, API ou quota\)/);
    fauxClaude(TRANCHE, { is_error: true, api_error_status: 500 }, 1);
    expect(filtrer).toThrow(/erreur d'API 500 \(réseau ou amont\)/);
    fauxClaude(TRANCHE, { is_error: true }, 1, 'claude-code'); // des constats « tranchés » par un message synthétique : jamais écrits au relevé (revue, M2)
    expect(filtrer).toThrow(/is_error, result qui n'est pas un message du modèle/);
    fauxClaude(TRANCHE, { is_error: true }, 1, 'json'); // sans flux, rien ne prouve l'auteur
    expect(filtrer).toThrow(/is_error, result qui n'est pas un message du modèle/);
    fauxClaude('', {}, 1);
    expect(filtrer).toThrow(/sortie sans result \(code 1\)/);
    expect(readFileSync(releve, 'utf8')).toBe(avant);
  });

  it('un filtre qui oublie un constat ou ne rend pas de bloc json : refusé, le relevé reste intact', () => {
    const releve = releveAvecRevue();
    const avant = readFileSync(releve, 'utf8');
    fauxClaude('```json\n[{"id":"C1","statut":"fonde"}]\n```');
    expect(() => main(['--filtrer', releve, '--revue', '1', '--depot', tempDir()])).toThrow(/pas tranché C2/);
    fauxClaude('tout est fondé');
    expect(() => main(['--filtrer', releve, '--revue', '1', '--depot', tempDir()])).toThrow(/sans bloc json/);
    expect(readFileSync(releve, 'utf8')).toBe(avant);
  });

  it('statutsDuFiltre lit le dernier bloc json (un exemple cité plus haut ne compte pas)', () => {
    const revue = lireReleve(releveAvecRevue()).revues[0];
    const reponse = '```json\n[{"id":"C1","statut":"sans-defaut"}]\n```\n…\n```json\n[{"id":"C1","statut":"fonde"},{"id":"C2","statut":"preexistant"}]\n```';
    expect(statutsDuFiltre(reponse, revue)).toEqual(['C1=fonde', 'C2=preexistant']);
  });

  it('--a-blanc donne la commande sans lancer de session', () => {
    const releve = releveAvecRevue();
    process.env.PATH = '/nonexistent';
    const cmd = main(['--filtrer', releve, '--revue', '1', '--depot', '/d', '--a-blanc', '--modele', 'opus']);
    expect(cmd).toMatch(/^\(cd '\/d' && claude '-p' /);
    expect(cmd).toContain("'--model' 'opus'");
  });
});
