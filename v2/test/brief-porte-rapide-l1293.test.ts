// L1293 : sur 77 lots du 08 au 30-12, la session jouait elle-même la suite entière 1,4 fois en moyenne avant la porte (18,3 h, 37 % des sessions), parce
// que le brief le lui demandait. Avec run.fastGate, la demande dit de jouer les tests des fichiers touchés ; sans la clé, elle ne change pas d'un caractère.
// Les briefs lus ici sont ceux que cadence run envoie (v2/briefs), les cadence.yaml ceux de ce dépôt (test 1) et des dépôts jetables de run-outils.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandesNommees, leverPourCadence, PLACE_DES_TESTS, testsTouchesDuBrief } from '../../scripts/commandes-du-brief.mjs';
import { BRAS_COMPLET, BRAS_LEGER } from '../src/run/aiguillage.js';
import { briefEnvoye, executerRun } from '../src/run/run.js';
import { commite, depot, fauxClaude, git } from './run-outils.js';

const CMD = 'npx vitest related --run {files}';
const PHRASE = "joue les tests des fichiers touchés, pas la suite entière : la porte s'en charge";
/** Ce qui demande la suite entière à la session, dans un brief de cadence run. */
const DEMANDE_TOUT = /suite COMPLÈTE|lance-les\./;
const brut = (f: string) => readFileSync(f, 'utf8');
const prompt = (a: string[]) => a[a.indexOf('-p') + 1];
const commiter = (repo: string) => { git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--allow-empty', '-qm', 'config'); };
/** Un dépôt dont la porte réussit une fois `fait.txt` commité ; `rapide` déclare run.fastGate. */
function projet(rapide: boolean, reference = false): string {
  const repo = depot('test -f fait.txt');
  if (rapide) writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nrun:\n  fastGate:\n    command: test -f fait.txt || echo {files}\n');
  if (reference) {
    mkdirSync(join(repo, 'docs'), { recursive: true });
    writeFileSync(join(repo, 'docs', 'norme.md'), '# norme\n');
    const yaml = join(repo, 'cadence.yaml');
    writeFileSync(yaml, `${brut(yaml)}references:\n  run:\n    - { mots: [sigwx], docs: [docs/norme.md] }\n`);
  }
  commiter(repo);
  return repo;
}
function promptsDuRun(repo: string, demande: string, actions = [commite('fait.txt')]): string[] {
  const appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const e = executerRun({ repo, demande, lot: 'L9', exec: fauxClaude(actions, appels), out: () => {} });
  expect(e.etat).toBe('integre');
  return appels.map((a) => prompt(a.args));
}

describe('L1293 — la demande de cadence run avec run.fastGate', () => {
  it('ce dépôt déclare run.fastGate : la commande des tests touchés est lue dans son cadence.yaml', () => {
    expect(testsTouchesDuBrief(join(import.meta.dirname, '..', '..'))).toBe(CMD);
  });

  it('les deux briefs, léger et complet, disent la phrase et la commande ; plus rien n\'y demande la suite entière ; le reste est gardé', () => {
    for (const bras of [BRAS_LEGER, BRAS_COMPLET]) {
      const texte = brut(bras.brief);
      expect(texte, bras.nom).toMatch(DEMANDE_TOUT); // l'ancre que la transformation remplace existe encore dans le brief
      const envoye = briefEnvoye(texte, undefined, { porteRapide: CMD });
      expect(envoye.split(PHRASE), bras.nom).toHaveLength(2);
      expect(envoye).toContain('`npx vitest related --run <fichiers>`');
      expect(envoye).not.toMatch(DEMANDE_TOUT);
      expect(envoye).not.toMatch(/suite complète/i); // la consigne « suite-complete » de respect-consignes ne se mesure plus sur ce run
      // seule la ligne des tests change
      const avant = briefEnvoye(texte, undefined).split('\n'), apres = envoye.split('\n');
      expect(apres).toHaveLength(avant.length);
      expect(apres.filter((l, i) => l !== avant[i])).toHaveLength(1);
    }
    expect(briefEnvoye(brut(BRAS_COMPLET.brief), undefined, { porteRapide: CMD })).toContain("ne supprime, n'ignore et n'affaiblis aucun test pour y arriver");
  });

  // L1294 : la levée ajoute sa ligne « Place des tests », une fois, avec ou sans la clé ; tout le reste est tenu au caractère près.
  it('sans la clé : le brief est inchangé, au caractère près, hors la ligne « Place des tests » de L1294', () => {
    for (const bras of [BRAS_LEGER, BRAS_COMPLET]) for (const porteRapide of [undefined, null]) {
      const lignes = leverPourCadence(brut(bras.brief), { porteRapide }).split('\n');
      expect(lignes.filter((l) => l === PLACE_DES_TESTS), bras.nom).toHaveLength(1);
      expect(lignes.filter((l) => l !== PLACE_DES_TESTS).join('\n')).toBe(brut(bras.brief));
    }
  });

  it('cadence run, mode léger : la phrase est dans la demande envoyée avec la clé, absente sans elle', () => {
    expect(promptsDuRun(projet(true), 'Fais-le')[0]).toContain(PHRASE);
    const sans = promptsDuRun(projet(false), 'Fais-le')[0];
    expect(sans).not.toContain(PHRASE);
    expect(sans).toContain('écris ou ajuste les tests, lance-les.');
  });

  it('cadence run, mode complet (une référence à lire) : même règle', () => {
    const demande = 'Dessine les SIGWX';
    expect(promptsDuRun(projet(true, true), demande)[0]).toMatch(new RegExp(`Avant de commiter, ${PHRASE}`));
    const sans = promptsDuRun(projet(false, true), demande)[0];
    expect(sans).toContain('Avant de commiter, lance la suite COMPLÈTE du projet, pas seulement les fichiers touchés.');
    expect(sans).not.toContain(PHRASE);
  });

  it('la passe de correction en session neuve la reçoit aussi, et pas sans la clé', () => {
    const actions = () => [commite('autre.txt'), commite('fait.txt')];
    const repo = projet(true);
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nrun:\n  fastGate:\n    command: echo {files}; test -f fait.txt\n');
    commiter(repo);
    const avec = promptsDuRun(repo, 'Fais-le', actions()), sans = promptsDuRun(projet(false), 'Fais-le', actions());
    expect([avec.length, sans.length]).toEqual([2, 2]);
    expect(avec[1]).toContain('Passe de correction (session neuve)');
    expect(avec[1]).toContain(PHRASE);
    expect(sans[1]).toContain('Passe de correction (session neuve)');
    expect(sans[1]).not.toContain(PHRASE);
  });

  it('les vérifications nommées avec les fiches d\'écran ne donnent plus porte.test à lancer, mais la commande des tests touchés, et son dossier', () => {
    const repo = projet(false), valeur = { build: 'npx tsc --noEmit', test: 'npx vitest run' };
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  build: npx tsc --noEmit\n  test: npx vitest run\n');
    const sans = commandesNommees(repo, { valeur }, 'Corrige la fiche d\'écran');
    expect(sans.porteRapide).toBeNull();
    expect(sans.texte).toContain('- Tests (porte.test) : `npx vitest run`.');
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  build: npx tsc --noEmit\n  test: npx vitest run\nrun:\n  fastGate: true\n');
    const avec = commandesNommees(repo, { valeur }, 'Corrige la fiche d\'écran');
    expect(avec.porteRapide).toBe(CMD);
    expect(avec.texte).toContain('- Tests des fichiers touchés (run.fastGate) : `npx vitest related --run <fichiers>`.');
    expect(avec.texte).toContain('- Build (porte.build) : `npx tsc --noEmit`.');
    expect(avec.texte).not.toContain('(porte.test)'); // respect-consignes compte comme vérification à lancer ce qui suit « (porte.test) : »
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: npx vitest run\nrun:\n  fastGate:\n    dir: front\n');
    expect(testsTouchesDuBrief(repo)).toBe(`cd front && ${CMD}`);
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: npx vitest run\nrun:\n  fastGate:\n    dir: mon front\n');
    expect(testsTouchesDuBrief(repo)).toBe(`cd 'mon front' && ${CMD}`); // protégé comme la porte le joue
  });

  it('clé à false, mal formée, ou cadence.yaml absent : la demande de toujours (la porte dira elle-même la forme refusée)', () => {
    const repo = projet(false);
    for (const t of ['run:\n  fastGate: false\n', 'porte:\n  test: npm test\nrun:\n  fastGate: true\n', 'run: [\n']) {
      writeFileSync(join(repo, 'cadence.yaml'), t);
      expect(testsTouchesDuBrief(repo), t).toBeNull();
    }
    expect(testsTouchesDuBrief(join(repo, 'absent'))).toBeNull();
  });
});
