// L970 (D-51) : deux lots qui ajoutent chacun une ligne à la fin de .cadence/carte.md ou d'un fichier déclaré sous run.union (RELEASE_NOTES.md : revue M1)
// s'intègrent sans passe « résolution du conflit au rebase » (relevé du compte pro, revue D-30 du 30-11 : 32 runs sur 273, 28 sur la carte, 12 sur RELEASE_NOTES.md).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import { argsUnion, fichiersUnion } from '../src/run/union.js';
import { FICHIERS_UNION, lireRegeneration } from '../../scripts/regeneration.mjs';
import { depot, fauxClaude, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const ajouter = (dir: string, fichiers: string[], ligne: string) => {
  for (const f of fichiers) writeFileSync(join(dir, f), `${readFileSync(join(dir, f), 'utf8')}${ligne}\n`);
};
/** Un dépôt dont les fichiers `fichiers` ont déjà une ligne, et `yaml` en plus dans cadence.yaml (sous la porte de depot()). */
function projet(fichiers: string[], yaml = ''): string {
  const repo = depot();
  if (yaml) writeFileSync(join(repo, 'cadence.yaml'), `${readFileSync(join(repo, 'cadence.yaml'), 'utf8')}${yaml}`);
  mkdirSync(join(repo, '.cadence'), { recursive: true }); mkdirSync(join(repo, 'docs'), { recursive: true });
  for (const f of fichiers) writeFileSync(join(repo, f), '# début\n');
  if (yaml || fichiers.length) { git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'fichiers de départ'); }
  return repo;
}
/** La session du lot B ajoute sa ligne à la fin et commite fait.txt avec ; pendant ce temps, le lot A (un autre run) s'intègre sur main avec la sienne. */
const deuxLots = (repo: string, fichiers: string[]) => (cwd: string) => {
  ajouter(repo, fichiers, '- lot A'); git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'lot A');
  ajouter(cwd, fichiers, '- lot B'); writeFileSync(join(cwd, 'fait.txt'), 'ok'); git(cwd, 'add', '.'); git(cwd, ...ID, 'commit', '-qm', 'lot B');
};

describe('cadence run : fusion par union des fichiers où chaque lot ajoute ses lignes à la fin (L970)', () => {
  it('.cadence/carte.md, et RELEASE_NOTES.md déclaré sous run.union : deux lots s\'intègrent sans passe de conflit, les deux lignes gardées', () => {
    const fichiers = ['.cadence/carte.md', 'RELEASE_NOTES.md'], repo = projet(fichiers, 'run:\n  union: [RELEASE_NOTES.md]\n');
    const appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [], lignes: string[] = [];
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([deuxLots(repo, fichiers)], appels), out: (l) => lignes.push(l) });
    expect(e.etat).toBe('integre');
    expect(e.conflits).toBeUndefined();
    expect(appels).toHaveLength(1); // aucune session reprise pour résoudre
    for (const f of fichiers) expect(readFileSync(join(repo, f), 'utf8')).toBe('# début\n- lot A\n- lot B\n');
    expect(git(repo, 'log', '--format=%s', '-2')).toBe('lot B\nlot A');
    expect(git(repo, 'status', '--porcelain')).toBe(''); // rien posé dans le dépôt du projet (ni .gitattributes, ni attributs)
    expect(git(repo, 'ls-files', '.gitattributes')).toBe('');
    expect(e.unions).toBeUndefined(); // deux ajouts à la fin : rien à relire (revue m1)
    expect(lignes.join('\n')).not.toMatch(/fusion par union/);
  });

  it('revue M1 : RELEASE_NOTES.md n\'est pas fusionné par union par défaut, une entrée ne part pas sans conflit sous une version publiée', () => {
    const notes = (repo: string, texte: string) => writeFileSync(join(repo, 'RELEASE_NOTES.md'), texte);
    // La cible publie (« ## Unreleased » renommé « ## 1.2.0 », une entrée de plus) pendant que le lot ajoute la sienne à la fin.
    const publication = (repo: string) => (cwd: string) => {
      notes(repo, '## 1.2.0\n- x\n- a\n'); git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'release 1.2.0');
      notes(cwd, '## Unreleased\n- x\n- b\n'); writeFileSync(join(cwd, 'fait.txt'), 'ok'); git(cwd, 'add', '.'); git(cwd, ...ID, 'commit', '-qm', 'lot B');
    };
    const sansUnion = projet([]);
    notes(sansUnion, '## Unreleased\n- x\n'); git(sansUnion, 'add', '.'); git(sansUnion, ...ID, 'commit', '-qm', 'notes');
    const e = executerRun({ repo: sansUnion, demande: 'Crée fait.txt', exec: fauxClaude([publication(sansUnion), () => {}]), out: () => {} });
    expect(e.etat).toBe('conflit'); // la session est reprise pour résoudre, le journal le dit (L723)
    expect(e.conflits?.[0].fichiers).toEqual(['RELEASE_NOTES.md']);
    expect(readFileSync(join(sansUnion, 'RELEASE_NOTES.md'), 'utf8')).toBe('## 1.2.0\n- x\n- a\n');

    // La limite documentée (docs/config.md) : déclaré sous run.union, le même cas passe sans conflit, l'entrée sous la version publiée.
    const avecUnion = projet([], 'run:\n  union: [RELEASE_NOTES.md]\n');
    notes(avecUnion, '## Unreleased\n- x\n'); git(avecUnion, 'add', '.'); git(avecUnion, ...ID, 'commit', '-qm', 'notes');
    const u = executerRun({ repo: avecUnion, demande: 'Crée fait.txt', exec: fauxClaude([publication(avecUnion)]), out: () => {} });
    expect(u.etat).toBe('integre');
    expect(readFileSync(join(avecUnion, 'RELEASE_NOTES.md'), 'utf8')).toBe('## 1.2.0\n- x\n- a\n- b\n');
  });

  it('revue m1 : une même ligne modifiée des deux côtés, gardée deux fois par l\'union, est dite « à relire » au journal et au détail', () => {
    const repo = projet(['.cadence/carte.md']), lignes: string[] = [];
    const carte = (dir: string, v: string) => writeFileSync(join(dir, '.cadence/carte.md'), `# début\nversion: ${v}\n`);
    carte(repo, '1'); git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'carte v1');
    const memeLigne = (cwd: string) => {
      carte(repo, '2'); git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'lot A');
      carte(cwd, '3'); writeFileSync(join(cwd, 'fait.txt'), 'ok'); git(cwd, 'add', '.'); git(cwd, ...ID, 'commit', '-qm', 'lot B');
    };
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([memeLigne]), out: (l) => lignes.push(l) });
    expect(e.etat).toBe('integre');
    expect(readFileSync(join(repo, '.cadence/carte.md'), 'utf8')).toBe('# début\nversion: 2\nversion: 3\n');
    const attendue = /^fusion par union au rebase sur \S+ \([0-9a-f]{7}\) : une même ligne modifiée des deux côtés, les deux versions gardées sans conflit, fichiers : \.cadence\/carte\.md — à relire \(L970\)$/;
    expect(lignes.filter((l) => attendue.test(l))).toHaveLength(1);
    expect(e.unions).toHaveLength(1);
    expect(e.detail.split('\n').some((l) => attendue.test(l))).toBe(true);
  });

  it('un fichier déclaré sous run.union est fusionné de même ; un fichier non déclaré garde son conflit (témoin)', () => {
    const repo = projet(['docs/journal.md', 'docs/autre.md'], 'run:\n  union:\n    - docs/journal.md\n');
    const ok = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([deuxLots(repo, ['docs/journal.md'])]), out: () => {} });
    expect(ok.etat).toBe('integre');
    expect(ok.conflits).toBeUndefined();
    expect(readFileSync(join(repo, 'docs/journal.md'), 'utf8')).toBe('# début\n- lot A\n- lot B\n');

    git(repo, 'rm', '-q', 'fait.txt'); git(repo, ...ID, 'commit', '-qm', 'retire fait.txt');
    const temoin = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([deuxLots(repo, ['docs/autre.md']), () => {}]), out: () => {} });
    expect(temoin.etat).toBe('conflit');
    expect(temoin.conflits?.[0].fichiers).toEqual(['docs/autre.md']);
  });

  it('la consigne de conflit garde l\'union pour la suite du rebase', () => {
    const repo = projet(['.cadence/carte.md']), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const conflitAilleurs = (cwd: string) => {
      deuxLots(repo, ['.cadence/carte.md'])(cwd);
      writeFileSync(join(repo, 'fait.txt'), 'autre'); git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'fait.txt ailleurs');
    };
    executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([conflitAilleurs, () => {}], appels), out: () => {} });
    const prompt = appels[1].args[appels[1].args.indexOf('-p') + 1];
    expect(prompt).toMatch(/conflit sur : fait\.txt\./); // la carte fusionnée, seul fait.txt reste en conflit
    expect(prompt).toMatch(/git -c core\.attributesFile='[^']+cadence-union\.attributes' rebase --continue/);
  });

  it('les attributs de l\'utilisateur sont recopiés en tête, le .gitattributes du projet garde le dernier mot', () => {
    const repo = projet([]), propres = join(dossierTemp('attributs-'), 'attributes');
    writeFileSync(propres, '*.bin binary');
    git(repo, 'config', 'core.attributesFile', propres);
    writeFileSync(join(repo, 'cadence.yaml'), `${readFileSync(join(repo, 'cadence.yaml'), 'utf8')}run:\n  union: [RELEASE_NOTES.md]\n`);
    writeFileSync(join(repo, '.gitattributes'), 'RELEASE_NOTES.md merge=binary\n');
    const options = argsUnion(repo), chemin = options[1].replace('core.attributesFile=', '');
    expect(readFileSync(chemin, 'utf8')).toMatch(/^\*\.bin binary\n# cadence run \(L970\)[^\n]*\n\.cadence\/carte\.md merge=union\nRELEASE_NOTES\.md merge=union\n$/);
    const attr = (f: string) => git(repo, ...options, 'check-attr', 'merge', '--', f);
    expect(attr('.cadence/carte.md')).toBe('.cadence/carte.md: merge: union');
    expect(attr('RELEASE_NOTES.md')).toBe('RELEASE_NOTES.md: merge: binary');
    expect(git(repo, ...options, 'check-attr', 'binary', '--', 'x.bin')).toBe('x.bin: binary: set');
  });

  it('run.union : lue avec la validation de cadence.yaml, mal formée refusée, CHANGELOG.md jamais en union (L568)', () => {
    expect(FICHIERS_UNION).toEqual(['.cadence/carte.md']); // revue M1 : RELEASE_NOTES.md seulement par run.union
    expect(lireRegeneration({ union: ['docs/journal.md', 'notes/*.md'] }, 'cadence.yaml')).toEqual([]);
    expect(() => lireRegeneration({ union: 'docs/journal.md' }, 'cadence.yaml')).toThrow(/cadence\.yaml : run\.union : liste/);
    expect(() => lireRegeneration({ union: ['../x.md'] }, 'cadence.yaml')).toThrow(/run\.union\[0\].*sort du dépôt/);
    expect(() => lireRegeneration({ union: ['a b.md'] }, 'cadence.yaml')).toThrow(/run\.union\[0\].*sans espace/);
    expect(() => lireRegeneration({ union: ['docs/CHANGELOG.md'] }, 'cadence.yaml')).toThrow(/L568/);
    const wt = dossierTemp('union-');
    writeFileSync(join(wt, 'cadence.yaml'), 'run:\n  union: [docs/journal.md, RELEASE_NOTES.md]\n');
    expect(fichiersUnion(wt)).toEqual(['.cadence/carte.md', 'docs/journal.md', 'RELEASE_NOTES.md']);
    writeFileSync(join(wt, 'cadence.yaml'), 'run:\n  union: oui\n');
    expect(fichiersUnion(wt)).toEqual(FICHIERS_UNION); // mal formée : la régénération la dit, l'union garde ceux de tous les projets
  });
});
