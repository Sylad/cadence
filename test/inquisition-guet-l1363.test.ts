// L1363, critères 4 et 6 : le guet n'appelle le juge que pour du neuf, et ne fait rien sans la clé. États réels : test/fixtures/run-etats-l795 ;
// les quatre refus sont écrits par les fonctions de service (noterRefus, appendFailedDelivery) ou lus d'un état de run « refus-integration ».
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { journalDesRefus, noterRefus } from '../scripts/refus-journal.mjs';
import { validateConfig } from '../src/config/config-set.js';
import { lireInquisition, seuilDe, trouverInquisition } from '../src/inquisition/inquisition-config.js';
import { lirePassages } from '../src/inquisition/juge.js';
import { dossierEtat } from '../src/inquisition/registre.js';
import { appendFailedDelivery } from '../src/session/state.js';
import { tempDir } from './helpers.js';
import { cadence, etatsReels, fauxJuge, initGit, MAINTENANT, poserEtat, projet } from './inquisition-helpers.js';

const VIDE = { structured: { sentences: [], decisions: [] } };
let parent: string, home: string, alpha: string;
beforeEach(() => {
  parent = tempDir(); home = tempDir();
  initGit(parent);
  alpha = projet(parent, 'alpha', [{ id: 'L11' }]);
});
const cle = (texte = 'on') => writeFileSync(join(parent, 'cadence.yaml'), `inquisition: ${texte}\n`);
const guet = (juge: { env: NodeJS.ProcessEnv }, now = MAINTENANT) => cadence(['inquisition', 'guet'], { cwd: parent, env: { CADENCE_HOME: home, ...juge.env }, now });
/** Un run de L11 dont la session dure `min` minutes. */
const session = (min: number) => {
  const debut = '2026-11-23T10:00:00.000Z', fin = new Date(Date.parse(debut) + min * 60_000).toISOString();
  poserEtat(parent, 'alpha-1.json', { id: '1', repo: alpha, lot: 'L11', etat: 'integre', debut, etapes: [{ nom: 'session', depuis: debut }, { nom: 'fin', depuis: fin }], travail: [{ debut, fin }], clos: { date: fin } }, fin);
};

describe('sans la clé', () => {
  it.each([['absente', null], ['à off', 'off'], ['à false', 'false']])('clé %s : code 0, aucun juge, aucun refus noté, aucun fichier', async (_, v) => {
    if (v) cle(v);
    etatsReels(parent); session(500);
    expect(noterRefus({ type: 'publication', depot: alpha, motif: 'x' }, { CADENCE_HOME: home })).toBe(false);
    const j = fauxJuge([VIDE]), r = await guet(j);
    expect([r.code, r.err, j.appels()]).toEqual([0, '', []]);
    expect([existsSync(join(home, 'inquisition')), existsSync(join(parent, '.cadence', 'inquisition.json'))]).toEqual([false, false]);
  });
});

describe('seuils', () => {
  it('au seuil juste : pas d\'appel ; une minute de plus : un appel, un seul', async () => {
    cle('{ seuils: { session: 60 } }');
    const j = fauxJuge([VIDE]);
    session(60);
    expect((await guet(j)).out).toContain('guet : rien de neuf, juge non appelé');
    session(61);
    const r = await guet(j);
    expect(r.out).toContain('déclencheur : alpha:L11 — session 61 min, seuil 60');
    session(90); // le dépassement grandit : déjà jugé
    expect((await guet(j)).out).toContain('rien de neuf');
    expect(j.appels()).toHaveLength(1);
  });

  it('les seuils par défaut valent sans réglage', async () => {
    cle();
    const j = fauxJuge([VIDE]);
    session(240); await guet(j);
    expect(j.appels()).toHaveLength(0);
    session(241); await guet(j);
    expect(j.appels()).toHaveLength(1);
  });
});

describe('refus', () => {
  const quand = new Date('2026-11-24T09:00:00Z');
  const poser: Record<string, () => void> = {
    publication: () => { noterRefus({ type: 'publication', depot: alpha, motif: 'CI rouge', maintenant: quand }, { CADENCE_HOME: home }); },
    'mise-en-service': () => { noterRefus({ type: 'mise-en-service', depot: alpha, motif: 'lot non clos', maintenant: quand }, { CADENCE_HOME: home }); },
    livraison: () => { const d = join(alpha, '.git', 'cadence'); mkdirSync(d, { recursive: true }); appendFailedDelivery(d, '2026-11-24' as never, 'b'.repeat(40), 'CI rouge', 'ci'); },
    'livraison ': () => { noterRefus({ type: 'livraison', depot: alpha, motif: 'non poussé', maintenant: quand }, { CADENCE_HOME: home }); },
    integration: () => { poserEtat(parent, 'alpha-1.json', { id: '1', repo: alpha, lot: 'L11', etat: 'refus-integration', debut: '2026-11-24T08:00:00Z', etapes: [{ nom: 'session', depuis: '2026-11-24T08:00:00Z' }, { nom: 'fin', depuis: '2026-11-24T08:05:00Z' }] }, '2026-11-24T08:05:00Z'); },
  };
  it.each(Object.keys(poser))('un refus « %s » appelle le juge une fois, un second refus le rappelle', async (type) => {
    cle();
    const j = fauxJuge([VIDE, VIDE]);
    poser[type]!();
    expect((await guet(j)).out).toContain(`déclencheur : refus (${type.trim()}) alpha`);
    await guet(j);
    expect(j.appels()).toHaveLength(1);
    noterRefus({ type: 'publication', depot: alpha, motif: 'autre', maintenant: new Date('2026-11-24T10:00:00Z') }, { CADENCE_HOME: home });
    await guet(j);
    expect(j.appels()).toHaveLength(2);
  });
});

describe('revue (8) : la commande conseillée se rejoue telle quelle', () => {
  it('une sentence expiée : le guet conseille juger avec le dossier, et la commande rejouée d\'ailleurs appelle le juge', async () => {
    cle();
    const sentence = { titre: 'T', faute: 'F', cause: 'porte', lots: ['alpha:L11'], peine: 'P', controle: 'true' };
    const j = fauxJuge([{ structured: { sentences: [sentence], decisions: [] } }, { structured: { sentences: [], decisions: [{ id: 'I-1', etat: 'purgée', motif: 'tenu' }] } }]);
    const env = { CADENCE_HOME: home, ...j.env }, ailleurs = tempDir();
    expect((await cadence(['inquisition', 'juger'], { cwd: parent, env, now: MAINTENANT })).code).toBe(0);
    const conseil = /à purger ou rouvrir par le juge : I-1 \((cadence inquisition juger \S+)\)/.exec((await cadence(['inquisition', 'guet', parent], { cwd: ailleurs, env, now: MAINTENANT })).out)?.[1];
    expect(conseil).toBe(`cadence inquisition juger ${parent}`);
    expect((await cadence(conseil!.split(' ').slice(1), { cwd: ailleurs, env, now: MAINTENANT })).out).toContain('I-1 : expiée → purgée (tenu)');
    expect(j.appels()).toHaveLength(2);
  });
});

describe('passages', () => {
  const refus = (n: number) => { for (let i = 0; i < n; i++) noterRefus({ type: 'publication', depot: alpha, motif: `r${i}`, maintenant: new Date(MAINTENANT.getTime() + i * 1000) }, { CADENCE_HOME: home }); };

  it('sans plafond par défaut : six refus en un jour, six passages, chacun avec son coût', async () => {
    cle();
    const j = fauxJuge(Array(6).fill(VIDE));
    for (let i = 0; i < 6; i++) { noterRefus({ type: 'publication', depot: alpha, motif: `r${i}`, maintenant: new Date(MAINTENANT.getTime() - i * 1000) }, { CADENCE_HOME: home }); await guet(j); }
    expect(lirePassages(home, parent).map((p) => p.essais.map((e) => e.cout))).toEqual(Array(6).fill([0.062957]));
  });

  it('plafond posé et atteint : juge non appelé, déclencheur gardé, jugé le lendemain', async () => {
    cle('{ passagesParJour: 1 }');
    const j = fauxJuge([VIDE, VIDE]);
    refus(1); await guet(j);
    noterRefus({ type: 'publication', depot: alpha, motif: 'neuf', maintenant: new Date('2026-11-24T11:00:00Z') }, { CADENCE_HOME: home });
    const r = await guet(j);
    expect([r.code, j.appels().length]).toEqual([0, 1]);
    expect(r.out).toContain('plafond atteint (1 passage(s) aujourd\'hui, inquisition.passagesParJour: 1), juge non appelé ; 1 déclencheur(s) gardé(s)');
    await guet(j, new Date('2026-11-25T12:00:00Z'));
    expect(j.appels()).toHaveLength(2);
  });

  it('juge sans réponse deux fois : code 1, déclencheurs repris au passage suivant', async () => {
    cle();
    refus(1);
    const j = fauxJuge([{ muet: true }, { muet: true }, VIDE]), r = await guet(j);
    expect([r.code, r.out.includes('1 déclencheur(s) non jugé(s), repris au prochain passage')]).toEqual([1, true]);
    expect((await guet(j)).code).toBe(0);
    expect(j.appels()).toHaveLength(3);
  });

  it('un passage en cours : le second ne fait rien', async () => {
    cle(); refus(1);
    const j = fauxJuge([VIDE]), codes = await Promise.all([guet(j), guet(j)]);
    expect(codes.map((r) => r.code)).toEqual([0, 0]);
    expect(codes.filter((r) => r.out.includes('un passage est déjà en cours'))).toHaveLength(1);
    expect(j.appels()).toHaveLength(1);
  });

  it('état du guet illisible : refusé en nommant le fichier, et le supprimer comme dit suffit', async () => {
    cle(); refus(1);
    const j = fauxJuge([VIDE]), f = join(dossierEtat(home, parent), 'guet.json');
    mkdirSync(join(f, '..'), { recursive: true });
    writeFileSync(f, '{');
    const r = await guet(j);
    expect([r.code, r.err.includes(f)]).toEqual([2, true]);
    writeFileSync(f, readFileSync(f, 'utf8').replace('{', '{"cles":{}}'));
    expect((await guet(j)).code).toBe(0);
  });
});

describe('la clé inquisition:', () => {
  it('une faute de réglage est dite avec sa clé, à la lecture comme par config', () => {
    for (const [v, dit] of [['{ seuil: 1 }', 'inquisition.seuil : clé inconnue'], ['{ seuils: { porte: 0 } }', 'inquisition.seuils.porte doit être un entier ≥ 1'], ['{ seuils: { port: 9 } }', 'inquisition.seuils.port : clé inconnue'],
      ['{ registre: ../x }', 'sous le dossier de cadence.yaml'], ['{ registre: /x }', 'sous le dossier de cadence.yaml'], ['{ juge: { effort: fort } }', 'inquisition.juge.effort'], ['{ passagesParJour: 1.5 }', 'inquisition.passagesParJour'], ['[1]', 'inquisition doit être une table']] as const) {
      cle(v);
      expect(() => trouverInquisition(alpha), v).toThrow(dit);
      expect(() => validateConfig(join(parent, 'cadence.yaml'), parent), v).toThrow(dit);
    }
    cle('{ seuils: { porte: 1 } }');
    expect(() => validateConfig(join(parent, 'cadence.yaml'), parent)).not.toThrow();
  });

  it('la clé la plus proche gagne, off compris ; un seuil d\'attente vaut pour toutes', () => {
    cle('{ seuils: { attente: 7, defaut: 9 } }');
    const c = trouverInquisition(alpha)!;
    expect([c.racine, seuilDe('attente:porte-rouge', c.seuils), seuilDe('ci', c.seuils), seuilDe('session', c.seuils)]).toEqual([parent, 7, 9, 240]);
    writeFileSync(join(alpha, 'cadence.yaml'), 'inquisition: off\n');
    expect(trouverInquisition(alpha)).toBeNull();
    expect(noterRefus({ type: 'publication', depot: alpha, motif: 'x' }, { CADENCE_HOME: home })).toBe(false);
    expect(existsSync(journalDesRefus(home))).toBe(false);
    expect(lireInquisition(null, parent)).toEqual(lireInquisition('on', parent));
  });
});
