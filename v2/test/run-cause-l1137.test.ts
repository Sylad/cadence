// L1137 (compte pro, 10-12) : un run rendu disait à --liste « rapport sans marqueur : à vérifier dans le journal », et il fallait lire le journal pour
// savoir pourquoi il s'était arrêté. L'état garde `cause` (une ligne), --liste la dit à la place. Cas de D-87 : séquences (reprise, run tué après
// la reprise), état périmé (cause d'un arrêt d'avant laissée dans le fichier), deux détails différents qui donneraient la même cause.
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { causeDuRun, CAUSE_MAX, noteCause, poserCause } from '../../scripts/cause-du-run.mjs';
import { cmdRun } from '../src/run/cli.js';
import { executerRun, repondreRun, sauver, type Etat } from '../src/run/run.js';
import { commite, depot, fauxClaude } from './run-outils.js';

const SANS = 'à vérifier dans le journal';
const lire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
async function liste(repo: string): Promise<string> {
  const l: string[] = [];
  await cmdRun(['--liste'], { cwd: repo, env: {}, now: () => new Date(), out: (x) => l.push(x), err: (x) => l.push(x) });
  return l.join('\n');
}
const ligneDe = (texte: string, id: string) => texte.split('\n').find((l) => l.startsWith(`${id}  `)) ?? '';
const question = (texte: string) => (cwd: string) => { writeFileSync(`${cwd}.question.md`, texte); };

describe('causeDuRun : une ligne, pourquoi le run s\'est arrêté (L1137)', () => {
  it('porte rouge : la commande rouge et la dernière ligne de sa sortie ; deux bilans différents d\'une même commande ne donnent pas la même cause', () => {
    const a = causeDuRun({ etat: 'porte-rouge', detail: '$ npx vitest run\n FAIL a.test.ts\n\n Tests  1 failed | 20 passed\n' });
    const b = causeDuRun({ etat: 'porte-rouge', detail: '$ npx vitest run\n FAIL b.test.ts\n Tests  3 failed | 18 passed' });
    expect(a).toBe('porte rouge sur « npx vitest run » : Tests 1 failed | 20 passed');
    expect(b).not.toBe(a);
    expect(causeDuRun({ etat: 'porte-rouge', detail: '$ test -f fait.txt\n' })).toBe('porte rouge sur « test -f fait.txt »');
    expect(causeDuRun({ etat: 'porte-rouge', detail: 'sortie sans commande\nfin' })).toBe('porte rouge : fin');
  });
  it('une seule ligne : un détail sur plusieurs lignes rend sa première, espaces tassés', () => {
    const c = causeDuRun({ etat: 'echec', detail: '\n  erreur pendant le run :   git a échoué\nfatal: x\n' });
    expect(c).toBe('erreur pendant le run : git a échoué');
    expect(c).not.toContain('\n');
  });
  it('attente : la première ligne de la question, sans préfixe qui dirait question ou maquette', () => {
    expect(causeDuRun({ etat: 'attente', detail: 'Faut-il garder l\'ancien format ?\nDétail…' })).toBe('Faut-il garder l\'ancien format ?');
    expect(causeDuRun({ etat: 'attente', detail: 'maquette non soumise (L875) : le lot ajoute un écran' })).toBe('maquette non soumise (L875) : le lot ajoute un écran');
    expect(causeDuRun({ etat: 'attente', detail: '' })).toBe('attente (détail vide)');
  });
  it('environnement périmé : ses problèmes, sinon la première ligne du détail', () => {
    expect(causeDuRun({ etat: 'environnement-perime', detail: 'x', perime: [{ probleme: 'node_modules d\'un autre verrou' }, { probleme: 'Node 18 < 20' }] }))
      .toBe('environnement périmé : node_modules d\'un autre verrou ; Node 18 < 20');
    expect(causeDuRun({ etat: 'environnement-perime', detail: 'porte du run : environnement périmé\n  - x :' })).toBe('porte du run : environnement périmé');
  });
  it('coupée au-delà de CAUSE_MAX et marquée « … » : une cause coupée ne se lit pas comme une cause courte qui lui serait égale', () => {
    const long = 'x'.repeat(CAUSE_MAX + 50), court = 'x'.repeat(CAUSE_MAX - 1);
    const c = causeDuRun({ etat: 'echec', detail: long })!;
    expect(c.length).toBe(CAUSE_MAX);
    expect(c.endsWith('…')).toBe(true);
    expect(causeDuRun({ etat: 'echec', detail: court })).toBe(court);
    expect(c).not.toBe(causeDuRun({ etat: 'echec', detail: court }));
  });
  it('aucune cause tant qu\'il travaille (en-cours) ou que son processus est mort sans la dire (interrompu)', () => {
    expect(causeDuRun({ etat: 'en-cours', detail: 'vieux détail' })).toBeUndefined();
    expect(causeDuRun({ etat: 'interrompu', detail: 'vieux détail' })).toBeUndefined();
  });
  it('poserCause retire une cause d\'avant quand le run repart (en-cours) ; noteCause recalcule de l\'état, jamais du champ', () => {
    expect(poserCause({ etat: 'en-cours', detail: 'question', cause: 'question' }).cause).toBeUndefined();
    expect(noteCause({ etat: 'attente', detail: 'Laquelle ?', cause: 'porte rouge sur « vieux »' }, 'attente')).toBe('cause : Laquelle ?');
    expect(noteCause({ etat: 'en-cours', detail: 'Laquelle ?', cause: 'Laquelle ?' }, 'interrompu')).toBe('');
    for (const vu of ['integre', 'quota', 'fini-sans-integration']) expect(noteCause({ etat: vu, detail: 'd' }, vu)).toBe('');
  });
});

describe('cadence run : l\'état garde la cause, --liste la dit à la place de « rapport sans marqueur » (L1137)', () => {
  it('porte rouge, rapport sans marqueur : l\'état porte `cause`, --liste dit la cause et plus « à vérifier dans le journal »', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Travaille', exec: fauxClaude([() => {}]), out: () => {}, attendre: null });
    expect(e.etat).toBe('sans-commit');
    const r = executerRun({ id: `${e.id}1`, repo, demande: 'Travaille encore', exec: fauxClaude([commite('autre.txt')]), out: () => {}, attendre: null });
    expect(r.etat).toBe('porte-rouge');
    expect(lire(r).rapport_sans_marqueur).toBe(true); // le cas du compte pro : la session n'a pas marqué son rapport
    expect(lire(r).cause).toBe('porte rouge sur « test -f fait.txt »');
    expect(lire(e).cause).toBe('la session n\'a rien commité');
    const l = await liste(repo);
    expect(ligneDe(l, r.id)).toContain('  · cause : porte rouge sur « test -f fait.txt »');
    expect(ligneDe(l, e.id)).toContain('  · cause : la session n\'a rien commité');
    expect(l).not.toContain(SANS);
  });

  it('question puis réponse : la cause de la question part à la reprise ; le run intégré n\'en hérite pas', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([question('Quel nom pour le fichier ?\nfait.txt ou autre ?')]), out: () => {}, attendre: null });
    expect(e.etat).toBe('attente');
    expect(lire(e).cause).toBe('Quel nom pour le fichier ?');
    expect(ligneDe(await liste(repo), e.id)).toContain('  · cause : Quel nom pour le fichier ?');
    const fini = repondreRun(e.id, repo, 'fait.txt', { exec: fauxClaude([commite('fait.txt')]), out: () => {}, attendre: null });
    expect(fini.etat).toBe('integre');
    expect(lire(fini).cause).toMatch(/^intégré \(main = [0-9a-f]+\)$/);
    expect(await liste(repo)).not.toContain('Quel nom pour le fichier');
  });

  it('reprise écrite puis processus tué avant toute fin : --liste dit interrompu et la cause du journal, jamais la question d\'avant', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([question('Quel nom ?')]), out: () => {}, attendre: null });
    const repris = lire(e);
    repris.etat = 'en-cours'; sauver(repris); // ce que repondreRun écrit avant de relancer la session ; aucun processus ne le tient ensuite (tué)
    expect(lire(e).cause).toBeUndefined();
    const l = ligneDe(await liste(repo), e.id);
    expect(l).toContain(`${e.id}  interrompu`);
    expect(l).not.toContain('cause : Quel nom ?');
  });

  it('état écrit par un autre programme qui a gardé une vieille cause (réponse en retard) : --liste dit la cause de l\'état qu\'elle affiche', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([question('Quel nom ?')]), out: () => {}, attendre: null });
    const vieux = { ...lire(e), cause: 'porte rouge sur « ancienne porte »' };
    writeFileSync(e.fichier, JSON.stringify(vieux)); // écrit sans sauver (un lanceur d'avant L1137, une copie à la main)
    const l = ligneDe(await liste(repo), e.id);
    expect(l).toContain('  · cause : Quel nom ?');
    expect(l).not.toContain('ancienne porte');
  });

  it('état d\'avant L1137 (sans `cause`) : --liste la calcule de son état et de son détail', async () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'Travaille', exec: fauxClaude([commite('autre.txt')]), out: () => {}, attendre: null });
    const ancien = lire(e); delete ancien.cause;
    writeFileSync(e.fichier, JSON.stringify(ancien));
    expect(ligneDe(await liste(repo), e.id)).toContain('  · cause : porte rouge sur « test -f fait.txt »');
  });
});
