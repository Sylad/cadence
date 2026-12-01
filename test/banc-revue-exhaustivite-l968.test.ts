import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  argsClaude, BRAS, briefDeRevue, definitionAgent, lireCas, main, MARQUE, monterCas, noter, resumer, textesDesBras, verdictDe,
  type Resultat,
} from '../scripts/banc-revue-exhaustivite.mjs';
import { tempDir } from './helpers.js';

// L968 (D-51, simplifier) : la liste « exigence par exigence + voisins » entre dans le brief du code-reviewer existant, et le banc
// à omission plantée qui la mesure (avec / sans) est prêt à jouer. Aucune session claude n'est lancée ici : le banc est facturé.
const root = join(import.meta.dirname, '..');
const agent = readFileSync(join(root, 'agents/code-reviewer.md'), 'utf8');
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const node = (cwd: string, ...args: string[]) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8' }).status;
const cas = lireCas();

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
    expect(commandes.match(/claude -p/g)).toHaveLength(2);
    expect(JSON.parse(readFileSync(join(dossier, 'agent-avec.json'), 'utf8'))['code-reviewer'].prompt).toContain(MARQUE);
    expect(JSON.parse(readFileSync(join(dossier, 'agent-sans.json'), 'utf8'))['code-reviewer'].prompt).not.toContain(MARQUE);
    expect(() => main(['--jouer', '--cas', 'inconnu'])).toThrow(/cas inconnu/);
  });
});
