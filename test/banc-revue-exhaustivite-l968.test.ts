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

// L968 (D-51, simplifier) : la liste « exigence par exigence + voisins » entre dans le brief du code-reviewer existant, et le banc
// à omission plantée qui la mesure (avec / sans) est prêt à jouer. Aucune session claude n'est lancée ici : le banc est facturé.
const root = join(import.meta.dirname, '..');
const agent = readFileSync(join(root, 'agents/code-reviewer.md'), 'utf8');
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const node = (cwd: string, ...args: string[]) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8' }).status;
const cas = lireCas();
// raf du paquet de test (le PATH des tests n'a pas de raf, L384) : `raf commits` et `raf show` joués dans chaque dépôt monté.
const raf = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [join(testPackage(), 'bin/raf.js'), ...args], { cwd, encoding: 'utf8' });

// Un faux `claude` en tête du PATH : il note son dossier et ses arguments, et rend un rapport JSON comme `claude -p --output-format json`.
const PATH_INITIAL = process.env.PATH;
afterEach(() => { process.env.PATH = PATH_INITIAL; });
function fauxClaude(): string {
  const bin = tempDir();
  const journal = join(bin, 'journal.jsonl');
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(journal)}, JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }) + '\\n');
console.log(JSON.stringify({ result: 'rien\\ncompliant', total_cost_usd: 0.01, num_turns: 1 }));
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
    for (const o of ['Edit', 'Write']) expect(args.slice(args.indexOf('--disallowedTools'))).toContain(o);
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

  it('--jouer monte ses dépôts sous --sortie, rien dans le dossier temporaire', () => {
    const journal = fauxClaude();
    const marque = git(root, 'log', '-1', '--format=%H', '-S', MARQUE, '--', 'agents/code-reviewer.md');
    const sortie = join(tempDir(), 'sortie');
    const tmp = process.env.TMPDIR ?? '/tmp';
    const avant = existsSync(tmp) ? readdirSync(tmp).filter((n) => n.startsWith('banc-l968-')).length : 0;
    main(['--jouer', '--cas', 'silence-pull', '--sortie', sortie, '--sans-ref', marque ? `${marque}^` : 'HEAD']);
    const appels = lireJournal(journal);
    expect(appels).toHaveLength(2);
    for (const a of appels) expect(a.cwd.startsWith(join(sortie, 'depots'))).toBe(true);
    expect(readdirSync(join(sortie, 'depots')).sort()).toEqual(['silence-pull-avec-1', 'silence-pull-sans-1']);
    const resultats = JSON.parse(readFileSync(join(sortie, 'resultats.json'), 'utf8')) as { depot: string }[];
    for (const r of resultats) expect(r.depot.startsWith(join(sortie, 'depots'))).toBe(true);
    expect(existsSync(tmp) ? readdirSync(tmp).filter((n) => n.startsWith('banc-l968-')).length : 0).toBe(avant);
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
      expect(a.args).toContain('Bash(git push:*)');
      expect(existsSync(`${a.cwd}.json`)).toBe(true);
    }
    expect(guillemets("a b'c")).toBe("'a b'\\''c'");
  });
});
