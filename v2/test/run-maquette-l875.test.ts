// L875 : écran neuf, maquette validée par l'humain avant tout code (idée de Sylvain, 25-11 : la revue UX se fait sur la maquette, avant le dev). Pour un lot
// qui ajoute un écran (`screen: page`), le run produit d'abord une maquette statique 1440/390 et s'arrête en question ; l'humain valide ou corrige ; le code
// part de la maquette validée et de la demande brute, sans fiche figée ni tests scellés. Critères tirés de l'énoncé du lot, vérifiés sur le brief rendu,
// l'état, le journal et la branche cible : rien n'est intégré avant une maquette soumise et une réponse, et --sans-maquette (le bras témoin) n'a pas l'étape.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { apresReponse, apresSession, lotEcranNeuf, maquetteDemandee } from '../../scripts/maquette-du-run.mjs';
import { depot, fauxClaude, git, io } from './run-outils.js';

type Appel = { args: string[]; env: NodeJS.ProcessEnv };
type Action = (cwd: string) => void;
const prompt = (a: Appel) => a.args[a.args.indexOf('-p') + 1];
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const plan = (champs: string) => `version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: Écran des marées\n    status: todo\n${champs}`;
const PAGE = '    visible: true\n    screen: page\n';
function avecPlan(champs: string, avant: (repo: string) => void = () => {}): string {
  const repo = depot();
  avant(repo);
  mkdirSync(join(repo, '.cadence'), { recursive: true }); writeFileSync(join(repo, '.cadence', 'raf.yaml'), plan(champs));
  git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plan');
  return repo;
}
/** La maquette d'une session : la page et les captures demandées (`sans` : celles qu'elle oublie), hors du dépôt. */
const maquette = (sans: string[] = []): Action => (cwd) => {
  mkdirSync(`${cwd}.maquette`, { recursive: true });
  for (const f of ['index.html', 'maquette-1440.png', 'maquette-390.png'].filter((x) => !sans.includes(x))) writeFileSync(join(`${cwd}.maquette`, f), 'x');
};
const question = (texte = 'Maquette prête, valides-tu ?'): Action => (cwd) => writeFileSync(`${cwd}.question.md`, texte);
const code: Action = (cwd) => { writeFileSync(join(cwd, 'fait.txt'), 'ok'); git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'feat(L1): écran'); };
const suite = (...a: Action[]): Action => (cwd) => a.forEach((f) => f(cwd));

function lancer(repo: string, actions: Action[], o: { sansMaquette?: boolean } = {}) {
  const appels: Appel[] = [], j = io(), exec = fauxClaude(actions, appels), tete = git(repo, 'rev-parse', 'HEAD');
  const e = executerRun({ repo, demande: 'Ajoute l écran des marées', lot: 'L1', exec, out: j.out, attendre: null, ...o });
  const repondre = (texte: string) => repondreRun(e.id, repo, texte, { exec, out: j.out, attendre: null });
  return { e, appels, j, exec, tete, repondre, main: () => git(repo, 'rev-parse', 'main') };
}

describe('L875 : écran neuf — maquette validée avant tout code', () => {
  it('lot screen: page : le brief demande la maquette 1440/390 hors du dépôt, la question, puis le code sans fiche ni tests scellés', () => {
    const r = lancer(avecPlan(PAGE), [suite(maquette(), question())]);
    const p = prompt(r.appels[0]), dossier = `${r.e.worktree}.maquette`;
    expect(p).toContain("Maquette d'abord (obligatoire) : le lot L1 ajoute un écran (`screen: page` au plan). Avant tout code de l'écran, et sans rien commiter :");
    expect(p).toContain(`\`${dossier}/index.html\`, hors du dépôt`);
    expect(p).toContain(`Capture-la à 1440 px et à 390 px de large : \`${dossier}/maquette-1440.png\`, \`${dossier}/maquette-390.png\``);
    expect(p).toContain('Puis arrête-toi : le run ne va pas plus loin tant que l\'humain n\'a pas répondu');
    expect(p).toContain('si elle la valide, code l\'écran à partir de la maquette validée et de la demande ci-dessus');
    expect(p).toContain('N\'écris pour ce lot ni fiche d\'écran (`fiche.yaml`) ni tests d\'acceptation scellés');
    expect(p.indexOf("Maquette d'abord")).toBeGreaterThan(p.indexOf('Ajoute l écran des marées')); // après la demande brute, avant les règles du brief
    expect(p.indexOf("Maquette d'abord")).toBeLessThan(p.indexOf('\n---\n'));
  });

  it('L875/t1 : avec l étape maquette, le paragraphe des vérifications ne demande ni fiche, ni cadence spec check, ni tests scellés ; --sans-maquette les garde', () => {
    const brief = (o: { sansMaquette?: boolean }) => {
      const repo = avecPlan(PAGE, (r) => { // le dépôt a déjà des fiches d'écran et une porte d'acceptation, la demande parle de fiche.yaml
        writeFileSync(join(r, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\n  accept: npx vitest run acceptation\n');
        mkdirSync(join(r, 'docs', 'specs', 'marees'), { recursive: true }); writeFileSync(join(r, 'docs', 'specs', 'marees', 'fiche.yaml'), 'ecran: marees\n');
      });
      const appels: Appel[] = [];
      const e = executerRun({ repo, demande: 'Ajoute l écran des marées (fiche.yaml)', lot: 'L1', exec: fauxClaude([suite(maquette(), question())], appels), out: () => {}, attendre: null, ...o });
      return { p: prompt(appels[0]), args: appels[0].args, e: relire(e) };
    };
    const { p, args, e } = brief({});
    expect(p).toContain("Maquette d'abord (obligatoire)");
    expect(p).toContain('Vérifications du projet (lues dans cadence.yaml) : lance-les toi-même et fie-toi à leur sortie, jamais à une relecture des règles (code, historique git).\n'
      + '- Tests (porte.test) : `test -f fait.txt`.');
    for (const absent of ["Fiches d'écran (", 'cadence spec check', 'porte.accept', 'CADENCE_ACCEPTATION', 'acceptation-<lot>.json', "ne dis pas qu'une fiche est valide"]) expect(p).not.toContain(absent);
    expect(p.split('fiche.yaml').length - 1).toBe(2); // la demande brute et l'interdit de la consigne maquette, rien d'autre
    expect(e.spec_check).toBeUndefined();
    expect(args.join(' ')).toContain('Bash(cadence spec:*)'); // cadence spec reste interdite à la session
    const temoin = brief({ sansMaquette: true });
    expect(temoin.p).not.toContain("Maquette d'abord");
    expect(temoin.p).toContain('`cadence spec check <fiche.yaml>`');
    expect(temoin.p).toContain("- Tests d'acceptation (porte.accept) : `npx vitest run acceptation`");
    expect(temoin.e.spec_check).toBe(true);
  });

  it('maquette soumise en question : le run s arrête en attente, rien n est intégré ; la réponse reprend la même session, qui code, puis intégration', () => {
    const r = lancer(avecPlan(PAGE), [suite(maquette(), question('Maquette : 1440 et 390 prêtes')), code]);
    expect(r.e.etat).toBe('attente');
    expect(r.e.detail).toBe('Maquette : 1440 et 390 prêtes');
    expect(r.main()).toBe(r.tete); // la cible n'a pas bougé
    expect(r.j.l.join('\n')).toContain(`maquette à valider : ${r.e.worktree}.maquette (index.html, maquette-1440.png, maquette-390.png)`);
    expect(relire(r.e).maquette).toMatchObject({ etat: 'soumise', dossier: `${r.e.worktree}.maquette` });
    expect(relire(r.e).maquette?.soumissions).toHaveLength(1);
    const f = r.repondre('Validée, mais mets la légende à gauche');
    expect(prompt(r.appels[1])).toBe('Réponse de Sylvain : Validée, mais mets la légende à gauche');
    expect(r.appels[1].args).toContain('--resume'); // la même session, son contexte garde la maquette
    expect(f.etat).toBe('integre');
    expect(relire(f).maquette).toMatchObject({ etat: 'repondue' });
    expect(relire(f).maquette?.reponses).toHaveLength(1);
  });

  it('critère négatif : la session code et commite sans soumettre de maquette — ni porte ni intégration, attente avec la cause et la reprise', () => {
    const r = lancer(avecPlan(PAGE), [code]);
    expect(r.e.etat).toBe('attente');
    expect(r.main()).toBe(r.tete);
    expect(r.e.detail).toContain('maquette non soumise (L875) : le lot ajoute un écran, la session a fini sans poser la maquette en question');
    expect(r.e.detail).toContain(`absent : index.html, maquette-1440.png, maquette-390.png dans ${r.e.worktree}.maquette`);
    expect(r.e.detail).toContain(`cadence run --reponse ${r.e.id} "pose la maquette en question"`);
    expect(relire(r.e).portes).toBeUndefined(); // aucune porte jouée
    expect(r.e.integre).toBeUndefined();
    expect(relire(r.e).maquette?.etat).toBe('demandee');
  });

  it('maquette complète sans question : arrêt aussi, « la question manque »', () => {
    const r = lancer(avecPlan(PAGE), [suite(maquette(), code)]);
    expect(r.e.etat).toBe('attente');
    expect(r.e.detail).toContain('est complet : la question manque');
    expect(r.main()).toBe(r.tete);
  });

  it('question posée avec une maquette incomplète : la question part, l étape reste à franchir ; une reprise qui code sans resoumettre est encore arrêtée', () => {
    const r = lancer(avecPlan(PAGE), [suite(maquette(['maquette-390.png']), question('Quelle couleur pour les marées hautes ?')), code]);
    expect(r.e.etat).toBe('attente');
    expect(r.e.detail).toBe('Quelle couleur pour les marées hautes ?');
    expect(r.j.l.join('\n')).toContain('maquette pas encore soumise : maquette-390.png absent de');
    expect(relire(r.e).maquette?.etat).toBe('demandee');
    const f = r.repondre('Bleu');
    expect(f.etat).toBe('attente');
    expect(f.detail).toContain('maquette non soumise (L875)');
    expect(r.main()).toBe(r.tete);
  });

  it('corrections : maquette soumise, corrigée par la réponse puis resoumise, validée, codée — deux soumissions, deux réponses', () => {
    const r = lancer(avecPlan(PAGE), [suite(maquette(), question('v1')), suite(maquette(), question('v2 corrigée')), code]);
    expect(r.e.etat).toBe('attente');
    const v2 = r.repondre('Trop chargé, retire le graphique');
    expect(v2.etat).toBe('attente');
    expect(v2.detail).toBe('v2 corrigée');
    expect(relire(v2).maquette?.etat).toBe('soumise');
    const f = r.repondre('Validée');
    expect(f.etat).toBe('integre');
    expect(relire(f).maquette).toMatchObject({ etat: 'repondue' });
    expect(relire(f).maquette?.soumissions).toHaveLength(2);
    expect(relire(f).maquette?.reponses).toHaveLength(2);
  });

  it('--sans-maquette (bras témoin de la mesure) : ni consigne ni étape, le run s intègre comme avant', async () => {
    const repo = avecPlan(PAGE), appels: Appel[] = [], l: string[] = [];
    const rc = await cmdRun(['Ajoute l écran des marées', '--lot', 'L1', '--sans-maquette', '--sans-spec', 'bras témoin de la mesure'], { cwd: repo, env: {}, out: (x) => l.push(x), err: (x) => l.push(x), now: () => new Date() },
      fauxClaude([code], appels));
    expect(rc).toBe(0);
    expect(prompt(appels[0])).not.toContain("Maquette d'abord");
    expect(l.join('\n')).toContain(': integre');
  });

  it('lots sans écran neuf (screen: component, visible seul, sans plan, sans --lot) : ni consigne ni garde', () => {
    for (const champs of ['    visible: true\n    screen: component\n', '    visible: true\n', '']) {
      const r = lancer(avecPlan(champs), [code]);
      expect(prompt(r.appels[0])).not.toContain("Maquette d'abord");
      expect(r.e.etat).toBe('integre');
      expect(relire(r.e).maquette).toBeUndefined();
    }
    const appels: Appel[] = [];
    const e = executerRun({ repo: avecPlan(PAGE), demande: 'x', exec: fauxClaude([code], appels), out: () => {}, attendre: null }); // sans --lot
    expect(e.etat).toBe('integre');
    expect(prompt(appels[0])).not.toContain("Maquette d'abord");
  });
});

describe('L875 : lecture du plan et transitions', () => {
  it('lotEcranNeuf : screen: page seulement, sous-tâche comprise', () => {
    expect(lotEcranNeuf(avecPlan(PAGE), 'L1')).toBe(true);
    expect(lotEcranNeuf(avecPlan('    visible: true\n    screen: journey\n'), 'L1')).toBe(false);
    expect(lotEcranNeuf(avecPlan('    tasks:\n      - id: L1.1\n        title: t\n        visible: true\n        screen: page\n'), 'L1.1')).toBe(true);
    expect(lotEcranNeuf(depot(), 'L1')).toBe(false);
    expect(lotEcranNeuf(avecPlan(PAGE), undefined)).toBe(false);
  });

  it('apresSession, apresReponse : une réponse ne franchit l étape que sur une maquette soumise ; sans étape, rien', () => {
    const m = maquetteDemandee('/nulle/part', new Date('2026-12-07T10:00:00Z'));
    expect(m).toEqual({ etat: 'demandee', dossier: '/nulle/part.maquette', demandee: '2026-12-07T10:00:00.000Z' });
    expect(apresReponse(m)).toBe(m); // répondre à une autre question ne valide pas une maquette jamais soumise
    expect(apresReponse(undefined)).toBeUndefined();
    expect(apresSession(undefined, false)).toEqual({ maquette: undefined });
    const repondue = { ...m, etat: 'repondue' as const };
    expect(apresSession(repondue, false)).toEqual({ maquette: repondue }); // l'étape franchie, la session code
    expect(apresSession(repondue, true).maquette?.etat).toBe('soumise');
  });
});
