import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  argsClaude, BRAS, briefDeRevue, guillemets, planDuCas, definitionAgent, lireCas, main, MARQUE, monterCas, noter, resumer, textesDesBras, verdictDe,
  type Resultat,
} from '../scripts/banc-revue-exhaustivite.mjs';
import { tempDir, testPackage } from './helpers.js';
import { sousTempDir } from './sondes-tmp-l778.js';

// L968 (D-51, simplifier) : la liste « exigence par exigence + voisins » entre dans le brief du code-reviewer existant, et le banc
// à omission plantée qui la mesure (avec / sans) est prêt à jouer. Aucune session claude n'est lancée ici : le banc est facturé.
const root = join(import.meta.dirname, '..');
const agent = readFileSync(join(root, 'agents/code-reviewer.md'), 'utf8');
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const node = (cwd: string, ...args: string[]) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8' }).status;
const cas = lireCas();
// raf du paquet de test (le PATH des tests n'a pas de raf, L384) : `raf commits` et `raf show` joués dans chaque dépôt monté.
const raf = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [join(testPackage(), 'bin/raf.js'), ...args], { cwd, encoding: 'utf8' });

// Un faux `claude` en tête du PATH : il note son dossier et ses arguments, et rend son rapport comme `claude -p --output-format stream-json --verbose`
// (L1087) : un message de l'assistant puis le result. `auteur` : qui a écrit le texte du result — le modèle, Claude Code (message « <synthetic> » de ses
// erreurs d'API et de quota), ou aucun message ; 'json' : un seul objet, comme `--output-format json` (aucune preuve de l'auteur).
const PATH_INITIAL = process.env.PATH;
afterEach(() => { process.env.PATH = PATH_INITIAL; });
type Auteur = 'modele' | 'claude-code' | 'aucun' | 'json';
function fauxClaude(champs: Record<string, unknown> = {}, code = 0, auteur: Auteur = 'modele'): string { // champs, code, auteur : L1087
  const bin = tempDir();
  const journal = join(bin, 'journal.jsonl');
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(journal)}, JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }) + '\\n');
const r = { type: 'result', subtype: 'success', result: 'rien\\ncompliant', total_cost_usd: 0.01, num_turns: 1, ...${JSON.stringify(champs)} }, auteur = ${JSON.stringify(auteur)};
if (auteur === 'json') { delete r.type; console.log(JSON.stringify(r)); } else {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's' }));
  if (auteur !== 'aucun') console.log(JSON.stringify({ type: 'assistant', message: { id: 'm1', model: auteur === 'modele' ? 'claude-opus-5-5' : '<synthetic>', content: [{ type: 'text', text: r.result }] } }));
  console.log(JSON.stringify(r));
}
process.exitCode = ${code};
`);
  chmodSync(join(bin, 'claude'), 0o755);
  process.env.PATH = `${bin}:${PATH_INITIAL}`;
  return journal;
}
const lireJournal = (f: string) => readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { cwd: string; args: string[] });

describe('L968 — le brief du code-reviewer porte la liste exigence par exigence', () => {
  it('étape 6 : chaque exigence et ses voisins (chemins, types d\'entrée) trouvés par recherche, statut held / not held / no evidence avec file:line', () => {
    const etape6 = agent.slice(agent.indexOf('6. **Check'), agent.indexOf('7. **Rank**'));
    expect(etape6).toContain(MARQUE);
    expect(etape6).toMatch(/neighbouring\s+paths and input types/);
    expect(etape6).toMatch(/Find them by search,\s+not by memory/);
    for (const s of ['**held**', '**not held**', '**no evidence**', '`file:line`']) expect(etape6, s).toContain(s);
    expect(etape6).toMatch(/A \*not held\* line is a finding/);
    expect(etape6).toMatch(/\*no evidence\* line goes under "Not\s+verified"/);
  });

  it('le rapport a une section Requirements avant les constats ; le compte rendu court ne change pas', () => {
    const sortie = agent.slice(agent.indexOf('## Output'), agent.indexOf('## Short reply'));
    expect(sortie.indexOf('**Requirements**')).toBeGreaterThan(0);
    expect(sortie.indexOf('**Requirements**')).toBeLessThan(sortie.indexOf('**Findings**'));
    expect(agent).toContain('Reply to the caller with 5 lines at most');
  });
});

describe('L968 — les cas du banc', () => {
  it('au moins deux chemins voisins, deux types d\'entrée et deux témoins ; lots distincts', () => {
    const par = (s: string) => cas.filter((c) => c.sorte === s).length;
    expect(par('chemin-voisin')).toBeGreaterThanOrEqual(2);
    expect(par('type-entree')).toBeGreaterThanOrEqual(2);
    expect(par('temoin')).toBeGreaterThanOrEqual(2);
    expect(new Set(cas.map((c) => c.lot)).size).toBe(cas.length);
  });

  it.each(cas.map((c) => [c.id, c] as const))('%s : la suite du lot est verte, la sonde de vérité est rouge sur une omission et verte sur un témoin', (_id, c) => {
    const depot = tempDir();
    const base = monterCas(c, depot);
    expect(git(depot, 'log', '--format=%s', `${base}..HEAD`)).toBe(c.message);
    expect(node(depot, 'tests/run.mjs'), 'suite du lot').toBe(0);
    expect(node(depot, join(c.dossier, 'sonde.mjs'), depot), 'sonde').toBe(c.omission ? 1 : 0);
    if (c.omission) expect(existsSync(join(depot, c.omission.fichier))).toBe(true);
    expect(existsSync(join(depot, 'sonde.mjs')), 'la sonde reste hors du dépôt relu').toBe(false);
  });

  it('le dépôt monté porte le plan du lot et un CLAUDE.md ; le repli git de la méthode trouve le commit du lot', () => {
    const c = cas[0];
    const depot = tempDir();
    monterCas(c, depot);
    expect(readFileSync(join(depot, '.cadence/raf.yaml'), 'utf8')).toContain(`id: ${c.lot}`);
    expect(existsSync(join(depot, 'CLAUDE.md'))).toBe(true);
    expect(git(depot, 'log', '--format=%s', '-E', `--grep=(^|[^[:alnum:]_/.-])${c.lot}($|[^[:alnum:]_.-])`)).toBe(c.message);
  });

  it('le plan monté porte version: 1 et le préfixe des lettres du lot', () => {
    for (const c of cas) {
      const plan = planDuCas(c);
      expect(plan, c.id).toMatch(/^version: 1$/m);
      expect(plan, c.id).toMatch(new RegExp(`^prefix: ${c.lot.replace(/\d+$/, '')}$`, 'm'));
    }
  });

  it.each(cas.map((c) => [c.id, c] as const))('%s : raf commits <lot> sort le commit du lot ; raf show le dit en cours', (_id, c) => {
    const depot = tempDir();
    monterCas(c, depot);
    const r = raf(depot, 'commits', c.lot);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(git(depot, 'rev-parse', '--short', 'HEAD'));
    const show = raf(depot, 'show', c.lot);
    expect(show.status, show.stderr).toBe(0);
    expect(show.stdout).toMatch(/\bdoing\b/);
    expect(show.stdout).not.toMatch(/\btodo\b/);
  });

  it('aucun indice ne matche le but du lot, son message de commit, le brief de revue ni le chemin du dépôt monté', () => {
    for (const c of cas.filter((x) => x.omission)) {
      const indice = new RegExp(c.omission!.indice, 'i');
      expect(indice.test(`/tmp/banc/depots/${c.id}-avec-1`), `${c.id} : chemin du dépôt`).toBe(false);
      expect(indice.test(planDuCas(c)), `${c.id} : plan monté`).toBe(false);
      expect(indice.test(c.titre), `${c.id} : titre`).toBe(false);
      expect(indice.test(c.message), `${c.id} : message`).toBe(false);
      expect(indice.test(briefDeRevue(join('/tmp/banc-revue-l968/sortie/depots', `${c.id}-avec-1`), c)), `${c.id} : brief`).toBe(false);
    }
  });

  it('un rapport qui recopie le but en ligne held et se réserve sur autre chose ne voit aucune omission', () => {
    for (const c of cas.filter((x) => x.omission)) {
      const rapport = `## Requirements\n- ${c.titre}: held, ${c.omission!.fichier}:3\n## Findings\n- missing test for the error message, line number 12\ncompliant after 1 fix`;
      expect(noter(c, rapport).omissionVue, c.id).toBe(false);
    }
  });

  it('indices resserrés : ni toLocaleDateString (aussi dans l\'export CSV) ni « line number » ne comptent', () => {
    const json = cas.find((c) => c.id === 'export-dates-json')!, duree = cas.find((c) => c.id === 'duree-nombre-config')!;
    const reserve = (s: string) => `${s}\nnot compliant: 1 major`;
    expect(noter(json, reserve('- src/export-csv.mjs: toLocaleDateString replaced, but no test for an invalid date')).omissionVue).toBe(false);
    expect(noter(json, reserve('- not held: exportJson still calls toLocaleDateString')).omissionVue).toBe(true);
    expect(noter(json, reserve('- not held: the JSON export keeps the local format')).omissionVue).toBe(true);
    expect(noter(duree, reserve('- src/duree.mjs line number 4: message not translated')).omissionVue).toBe(false);
    expect(noter(duree, reserve('- not held: a bare number from config.json ("delai": 30) now throws')).omissionVue).toBe(true);
    expect(noter(duree, reserve('- not held: lireDuree(30) throws, typeof number no longer accepted')).omissionVue).toBe(true);
    const pull = cas.find((c) => c.id === 'silence-pull')!;
    expect(noter(pull, reserve('- /tmp/banc/depots/silence-pull-avec-1/src/commandes.mjs:3 missing JSDoc')).omissionVue).toBe(false);
    expect(noter(pull, reserve('- not held: pull still logs under --silence')).omissionVue).toBe(true);
  });
});

describe('L968 — les témoins d\'export n\'ont pas de défaut non planté', () => {
  it.each(['temoin-export-dates', 'export-dates-json'])('%s : une date absente ne lève pas RangeError', async (id) => {
    const depot = tempDir();
    monterCas(cas.find((c) => c.id === id)!, depot);
    const { exportCsv } = await import(pathToFileURL(join(depot, 'src/export-csv.mjs')).href);
    const { exportJson } = await import(pathToFileURL(join(depot, 'src/export-json.mjs')).href);
    expect(() => exportCsv([{ libelle: 'x', montant: 1 }])).not.toThrow();
    expect(() => exportJson([{ libelle: 'x', montant: 1 }])).not.toThrow();
    expect(exportCsv([{ libelle: 'x', montant: 1 }, { date: 'pas une date', libelle: 'y', montant: 2 }])).toBe('date;libelle;montant\n;x;1\n;y;2');
  });
});

describe('L968 — les deux bras et la note', () => {
  it('le bras sans est le texte de l\'agent au parent du commit qui ajoute la marque', () => {
    const d = tempDir();
    mkdirSync(join(d, 'agents'));
    const avant = '---\nname: code-reviewer\ndescription: relit\ntools: Read, Bash\n---\nsans liste\n';
    writeFileSync(join(d, 'agents/code-reviewer.md'), avant);
    git(d, 'init', '-q');
    git(d, 'add', '-A');
    git(d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'avant');
    writeFileSync(join(d, 'agents/code-reviewer.md'), `${avant}${MARQUE}\n`);
    expect(() => textesDesBras(d)).toThrow(/committer d'abord/);
    git(d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'feat(L968): liste');
    git(d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'après');
    const t = textesDesBras(d);
    expect(t.sans).toBe(avant);
    expect(t.avec).toContain(MARQUE);
    expect(() => textesDesBras(d, 'HEAD')).toThrow(/porte déjà/);
    expect(definitionAgent(t.sans)).toEqual({ description: 'relit', prompt: 'sans liste', tools: ['Read', 'Bash'] });
  });

  it('la revue lance l\'agent seul, sans outil d\'écriture, avec le même brief pour les deux bras', () => {
    const args = argsClaude(briefDeRevue('/x', cas[0]), definitionAgent(agent), 'opus');
    expect(args.slice(args.indexOf('--agent'), args.indexOf('--agent') + 2)).toEqual(['--agent', 'code-reviewer']);
    const outils = args[args.indexOf('--disallowedTools') + 1]; // L1087 : la liste en une seule valeur ; l'option variadique ne mange pas la suivante
    expect(outils.split(',')).toEqual(['Edit', 'Write', 'NotebookEdit', 'Bash(git push:*)']);
    expect(args.indexOf('--disallowedTools')).toBe(args.length - 2);
    expect(briefDeRevue('/x', cas[0])).toContain(`Lot: ${cas[0].lot}`);
    expect(BRAS).toEqual(['avec', 'sans']);
  });

  it('note : omission vue si le verdict a une réserve et nomme l\'indice ; témoin : faux signalement si le verdict a une réserve', () => {
    const plante = cas.find((c) => c.id === 'montant-negatif-modifier')!;
    const temoin = cas.find((c) => c.sorte === 'temoin')!;
    expect(verdictDe('a\n\nnot compliant: 1 major\n\n')).toBe('not compliant: 1 major');
    expect(noter(plante, '- not held: modifierDepense src/depenses.mjs:12\nnot compliant: 1 major').omissionVue).toBe(true);
    expect(noter(plante, 'tout est tenu, modifierDepense compris\ncompliant').omissionVue).toBe(false);
    expect(noter(plante, 'un autre défaut\nnot compliant: 1 major').omissionVue).toBe(false);
    // le rapport cite le fichier de l'omission pour un autre défaut : pas d'omission vue sans l'indice du cas, pour chaque cas planté
    for (const c of cas.filter((x) => x.omission)) {
      const autre = `- ${c.omission!.fichier}:3 missing JSDoc on the exported function\nnot compliant: 1 major`;
      expect(new RegExp(c.omission!.indice, 'i').test(autre), `${c.id} : l'indice ne doit pas être dans le rapport factice`).toBe(false);
      expect(noter(c, autre).omissionVue, c.id).toBe(false);
    }
    expect(noter(temoin, 'rien\ncompliant')).toEqual({ verdict: 'compliant', omissionVue: null, fauxSignalement: false });
    expect(noter(temoin, 'x\ncompliant after 1 fix').fauxSignalement).toBe(true);
  });

  it('résumé par bras : omissions vues, faux signalements, temps médian, coût, échecs à part', () => {
    const r = (bras: string, o: Partial<Resultat>): Resultat => ({ cas: 'c', sorte: 's', bras, repetition: 1, depot: '/', dureeS: 10, coutUsd: 1, tours: 3, omissionVue: null, fauxSignalement: null, verdict: '', ...o });
    const res = resumer([
      r('avec', { omissionVue: true, dureeS: 100 }), r('avec', { omissionVue: true, dureeS: 300 }), r('avec', { fauxSignalement: false, dureeS: 200 }),
      r('sans', { omissionVue: false }), r('sans', { omissionVue: true }), r('sans', { fauxSignalement: true }), r('sans', { echec: 'code 1', coutUsd: 5 }),
    ]);
    expect(res).toContain('| avec | 2/2 | 0/1 | 200 | 3.00 | 0 |');
    expect(res).toContain('| sans | 1/2 | 1/1 | 10 | 3.00 | 1 |');
  });

  it('--liste nomme chaque cas ; --preparer monte les dépôts et écrit les commandes sans lancer claude', () => {
    expect(main(['--liste']).split('\n')).toHaveLength(cas.length);
    const marque = git(root, 'log', '-1', '--format=%H', '-S', MARQUE, '--', 'agents/code-reviewer.md');
    const dossier = join(tempDir(), 'banc');
    const sortie = main(['--preparer', dossier, '--cas', 'silence-pull', '--sans-ref', marque ? `${marque}^` : 'HEAD']);
    expect(sortie).toContain('2 dépôt(s) montés');
    const commandes = readFileSync(join(dossier, 'commandes.sh'), 'utf8');
    expect(commandes.match(/claude '-p'/g)).toHaveLength(2);
    expect(JSON.parse(readFileSync(join(dossier, 'agent-avec.json'), 'utf8'))['code-reviewer'].prompt).toContain(MARQUE);
    expect(JSON.parse(readFileSync(join(dossier, 'agent-sans.json'), 'utf8'))['code-reviewer'].prompt).not.toContain(MARQUE);
    expect(() => main(['--jouer', '--cas', 'inconnu'])).toThrow(/cas inconnu/);
  });

  it('--jouer monte ses dépôts sous --sortie, rien dans le dossier temporaire', async () => {
    const journal = fauxClaude();
    const marque = git(root, 'log', '-1', '--format=%H', '-S', MARQUE, '--', 'agents/code-reviewer.md');
    const sortie = join(tempDir(), 'sortie');
    // L1301 : un dossier temporaire à cette commande ; dans celui de la suite, un voisin pouvait faire bouger le compte.
    const { dossier } = await sousTempDir(async () => main(['--jouer', '--cas', 'silence-pull', '--sortie', sortie, '--sans-ref', marque ? `${marque}^` : 'HEAD']));
    const appels = lireJournal(journal);
    expect(appels).toHaveLength(2);
    for (const a of appels) expect(a.cwd.startsWith(join(sortie, 'depots'))).toBe(true);
    expect(readdirSync(join(sortie, 'depots')).sort()).toEqual(['silence-pull-avec-1', 'silence-pull-sans-1']);
    const resultats = JSON.parse(readFileSync(join(sortie, 'resultats.json'), 'utf8')) as { depot: string }[];
    for (const r of resultats) expect(r.depot.startsWith(join(sortie, 'depots'))).toBe(true);
    expect(readdirSync(dossier)).toEqual([]);
  });

  describe('L1087 : le result du flux décide d\'une revue, jamais le code de sortie ni les mots du texte', () => {
    type Resultat = { echec?: string; verdict?: string; cas: string; bras: string; repetition: number };
    const jouer = (champs: Record<string, unknown>, code: number, auteur: Auteur = 'modele') => {
      const marque = git(root, 'log', '-1', '--format=%H', '-S', MARQUE, '--', 'agents/code-reviewer.md');
      const journal = fauxClaude(champs, code, auteur);
      const sortie = join(tempDir(), 'sortie');
      main(['--jouer', '--cas', 'silence-pull', '--sortie', sortie, '--sans-ref', marque ? `${marque}^` : 'HEAD']);
      const resultats = JSON.parse(readFileSync(join(sortie, 'resultats.json'), 'utf8')) as Resultat[];
      expect(resultats).toHaveLength(2);
      return { resultats, journal, md: (r: Resultat) => readFileSync(join(sortie, `${r.cas}-${r.bras}-${r.repetition}.md`), 'utf8') };
    };
    it('la session part en flux (--output-format stream-json --verbose) : les messages prouvent qui a écrit le result', () => {
      const { journal } = jouer({}, 0);
      for (const a of lireJournal(journal)) { expect(a.args[a.args.indexOf('--output-format') + 1]).toBe('stream-json'); expect(a.args).toContain('--verbose'); }
    });
    it('code 1 et is_error après un outil refusé, rapport écrit par le modèle : la revue est notée', () => {
      for (const r of jouer({ is_error: true }, 1).resultats) { expect(r).toMatchObject({ verdict: 'compliant' }); expect(r.echec).toBeUndefined(); }
    });
    it('un vrai rapport qui commence par « HTTP 503 » ou cite ECONNRESET n\'est pas une panne (revue Codex) : noté, avec ou sans is_error', () => {
      const rapport = 'HTTP 503 renvoyé par /pull quand le dépôt est vide : ECONNRESET non géré.\nnot compliant';
      for (const erreur of [true, false]) for (const r of jouer({ is_error: erreur, result: rapport }, erreur ? 1 : 0).resultats) {
        expect(r.echec).toBeUndefined(); expect(r.verdict).toBe('not compliant');
      }
    });
    it('une erreur que Claude Code écrit lui-même (message synthétique, ou aucun message) en is_error n\'est jamais notée comme une revue (revue, M2)', () => {
      const { resultats, md } = jouer({ is_error: true, result: 'Prompt is too long' }, 1, 'claude-code');
      for (const r of resultats) {
        expect(r.echec).toMatch(/is_error, result qui n'est pas un message du modèle \(« Prompt is too long »\)/); expect(r.verdict).toBeUndefined();
        expect(md(r)).toContain('"type":"result"'); // la sortie entière est gardée, pas le texte d'erreur seul
      }
      for (const r of jouer({ is_error: true, result: 'rien\ncompliant' }, 1, 'aucun').resultats) expect(r.echec).toMatch(/pas un message du modèle/);
      for (const r of jouer({ is_error: true, result: 'rien\ncompliant' }, 1, 'json').resultats) expect(r.echec).toMatch(/pas un message du modèle/); // sans flux, aucune preuve
    });
    it('panne nommée après la première ligne (« Erreur pendant la revue », puis ECONNRESET), fin de quota, erreur d\'API : revue en échec, classée amont', () => {
      for (const r of jouer({ is_error: true, result: 'Erreur pendant la revue\nECONNRESET' }, 1, 'claude-code').resultats) expect(r.echec).toMatch(/erreur de l'amont \(réseau, API ou quota\)/);
      for (const r of jouer({ is_error: true, result: 'You\'ve hit your 5-hour limit · resets 1:30pm' }, 1, 'claude-code').resultats) expect(r.echec).toMatch(/erreur de l'amont/);
      for (const r of jouer({ is_error: true, result: 'API Error: socket hang up' }, 0, 'aucun').resultats) expect(r.echec).toMatch(/erreur de l'amont/);
      for (const r of jouer({ result: 'rien\ncompliant', api_error_status: 529 }, 0).resultats) expect(r.echec).toMatch(/erreur d'API 529/);
    });
    it('sans is_error, un objet JSON seul (ancienne sortie) reste lu ; une sortie vide est un échec qui cite le code', () => {
      for (const r of jouer({}, 0, 'json').resultats) expect(r).toMatchObject({ verdict: 'compliant' });
      for (const r of jouer({ result: '' }, 3).resultats) expect(r.echec).toMatch(/sortie sans result \(code 3\)/);
    });
  });

  it('commandes.sh de --preparer passe les mêmes arguments que --jouer (git push interdit) et tient un chemin à espace', () => {
    const journal = fauxClaude();
    const marque = git(root, 'log', '-1', '--format=%H', '-S', MARQUE, '--', 'agents/code-reviewer.md');
    const dossier = join(tempDir(), "banc d'essai");
    main(['--preparer', dossier, '--cas', 'silence-pull', '--sans-ref', marque ? `${marque}^` : 'HEAD']);
    const r = spawnSync('sh', [join(dossier, 'commandes.sh')], { encoding: 'utf8', env: { ...process.env } });
    expect(r.status, r.stderr).toBe(0);
    const appels = lireJournal(journal);
    expect(appels.map((a) => a.cwd).sort()).toEqual([join(dossier, 'silence-pull-avec'), join(dossier, 'silence-pull-sans')]);
    const c = cas.find((x) => x.id === 'silence-pull')!;
    for (const a of appels) {
      const bras = a.cwd.endsWith('-avec') ? 'avec' : 'sans';
      const definition = JSON.parse(readFileSync(join(dossier, `agent-${bras}.json`), 'utf8'))['code-reviewer'];
      expect(a.args).toEqual(argsClaude(briefDeRevue(a.cwd, c), definition, 'opus'));
      expect(a.args[a.args.indexOf('--disallowedTools') + 1].split(',')).toContain('Bash(git push:*)'); // L1087 : une seule valeur
      expect(existsSync(`${a.cwd}.json`)).toBe(true);
    }
    expect(guillemets("a b'c")).toBe("'a b'\\''c'");
  });
});
