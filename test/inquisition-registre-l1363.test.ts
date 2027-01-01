// L1363, critère 3 : les états d'une sentence. Seul son contrôle l'expire, seul le juge la purge, la lève ou la rouvre.
// Les sentences suivent la forme que rend le faux juge de test/inquisition-juge-l1363.test.ts ; le registre est lu et écrit par le vrai code.
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { lireInquisition } from '../src/inquisition/inquisition-config.js';
import { dossierEtat, type Etat, ETATS, expier, inscrire, lireRegistre, type NouvelleSentence } from '../src/inquisition/registre.js';
import { commit, tempDir } from './helpers.js';
import { cadence, git, initGit, MAINTENANT } from './inquisition-helpers.js';

const NEUVE: NouvelleSentence = { titre: 'T', faute: 'F', cause: 'porte', lots: ['alpha:L11'], peine: 'P', controle: 'test -f fait' };
let racine: string, home: string;
const o = () => ({ home, env: { PATH: process.env.PATH }, now: MAINTENANT });
const c = (plus: object = {}) => lireInquisition(plus, racine)!;
const etat = (id = 'I-1') => lireRegistre(c()).sentences.find((s) => s.id === id)!.etat;
const decide = (e: string, controle?: string) => inscrire(c(), { sentences: [], decisions: [{ id: 'I-1', etat: e as Etat, motif: 'm', ...(controle ? { controle } : {}) }] }, o());

beforeEach(() => {
  racine = tempDir(); home = tempDir();
  initGit(racine);
  commit(racine, 'chore: base');
});

/** Pose I-1 dans l'état voulu, par les seuls chemins permis. */
async function amener(e: Etat): Promise<void> {
  await inscrire(c(), { sentences: [NEUVE], decisions: [] }, o());
  if (e === 'ouverte') return;
  if (e === 'levée') { await decide('levée'); return; }
  writeFileSync(join(racine, 'fait'), '');
  await expier(c(), o());
  if (e === 'purgée') await decide('purgée');
}

describe('passages du registre', () => {
  const permis: Record<Etat, Etat[]> = { ouverte: ['levée'], 'expiée': ['ouverte', 'purgée', 'levée'], 'purgée': ['ouverte'], 'levée': ['ouverte'] };
  it.each(ETATS.flatMap((de) => ETATS.map((a) => [de, a] as const)))('le juge, de « %s » à « %s »', async (de, a) => {
    await amener(de);
    expect(etat()).toBe(de);
    const f = await decide(a);
    if (permis[de].includes(a)) expect([etat(), f.decidees]).toEqual([a, ['I-1']]);
    else {
      expect([etat(), f.decidees]).toEqual([de, []]);
      expect(f.lignes[0]).toMatch(/^décision refusée — I-1 : /);
    }
  });

  it('le juge ne donne jamais « expiée », même contrôle vert : seul le contrôle joué le fait', async () => {
    await amener('ouverte');
    writeFileSync(join(racine, 'fait'), '');
    expect((await decide('expiée')).lignes[0]).toContain('seul son contrôle le fait');
    expect(etat()).toBe('ouverte');
    await expier(c(), o());
    expect(etat()).toBe('expiée');
  });

  it('un contrôle rendant 1, 2 ou 127 laisse la sentence ouverte et dit son code', async () => {
    for (const [commande, code] of [['false', 1], ['exit 2', 2], ['commande-absente-l1363', 127]] as const) {
      await inscrire(c(), { sentences: [{ ...NEUVE, controle: commande }], decisions: [] }, o());
      expect((await expier(c(), o())).join('\n')).toContain(`(contrôle code ${code}`);
    }
    expect(lireRegistre(c()).sentences.map((s) => s.etat)).toEqual(['ouverte', 'ouverte', 'ouverte']);
  });

  it('un secret imprimé par le contrôle n\'entre pas au registre commité', async () => {
    await inscrire(c(), { sentences: [{ ...NEUVE, controle: 'echo API_KEY=valeur-secrete' }], decisions: [] }, o());
    await expier(c(), o());
    expect(lireRegistre(c()).sentences[0]!.historique.at(-1)!.motif).toBe('contrôle code 0 : API_KEY=***');
  });

  it('un contrôle qui dépasse son délai est coupé et dit, avec ses enfants', async () => {
    await inscrire(c(), { sentences: [{ ...NEUVE, controle: 'sleep 30; touch enfant' }], decisions: [] }, o());
    expect(await expier({ ...c(), controleMin: 0.005 }, o())).toEqual(['I-1 reste ouverte (contrôle coupé après 0.005 min)']);
    expect(existsSync(join(racine, 'enfant'))).toBe(false);
  });

  it('la sentence changée pendant son contrôle est laissée telle quelle', async () => {
    const autre = join(racine, '.cadence', 'inquisition.json');
    // le contrôle lui-même lève la sentence, comme un juge passé pendant qu'il jouait, puis rend 0
    await inscrire(c(), { sentences: [{ ...NEUVE, controle: `sed -i 's/"etat": "ouverte",$/"etat": "levée",/' '${autre}'` }], decisions: [] }, o());
    expect(await expier(c(), o())).toEqual(['I-1 : changée pendant son contrôle, laissée telle quelle']);
    expect(etat()).toBe('levée');
  });
});

describe('revue (9) : le contrôle n\'est remplacé que sur une sentence rouverte', () => {
  it('une décision « levée » ou « purgée » qui porte un contrôle est refusée, le contrôle reste', async () => {
    await amener('expiée');
    for (const e of ['levée', 'purgée']) {
      const f = await decide(e, 'true');
      expect(f.lignes[0]).toBe(`décision refusée — I-1 : un contrôle ne se remplace que sur une sentence rouverte (« ouverte »), pas « ${e} »`);
      expect([etat(), lireRegistre(c()).sentences[0]!.controle]).toEqual(['expiée', NEUVE.controle]);
    }
  });

  it('rouverte avec un contrôle : il remplace l\'ancien', async () => {
    await amener('expiée');
    await decide('ouverte', 'test -f autre');
    expect([etat(), lireRegistre(c()).sentences[0]!.controle]).toEqual(['ouverte', 'test -f autre']);
  });
});

describe('écriture du registre', () => {
  it('la même sentence n\'est pas inscrite deux fois ; un autre lot, une autre cause ou un autre contrôle l\'est', async () => {
    await inscrire(c(), { sentences: [NEUVE, { ...NEUVE, titre: 'autre titre' }], decisions: [] }, o());
    expect(lireRegistre(c()).sentences).toHaveLength(1);
    await inscrire(c(), { sentences: [{ ...NEUVE, lots: ['alpha:L118'] }, { ...NEUVE, lots: ['beta:L11'] }, { ...NEUVE, cause: 'ci' }, { ...NEUVE, controle: 'false' }], decisions: [] }, o());
    expect(lireRegistre(c()).sentences.map((s) => s.id)).toEqual(['I-1', 'I-2', 'I-3', 'I-4', 'I-5']);
  });

  it('seul le registre est commité : le travail en cours, indexé compris, n\'y entre pas', async () => {
    writeFileSync(join(racine, 'brouillon'), 'x');
    git(racine, 'add', 'brouillon');
    await inscrire(c(), { sentences: [NEUVE], decisions: [] }, o());
    expect(git(racine, 'show', '--name-only', '--format=')).toBe('.cadence/inquisition.json');
    expect(git(racine, 'status', '--porcelain')).toBe('A  brouillon');
  });

  it('hors d\'un dépôt git, le registre est écrit et la ligne dit qu\'il n\'est pas versionné', async () => {
    racine = tempDir();
    expect((await inscrire(c(), { sentences: [NEUVE], decisions: [] }, o())).lignes.at(-1)).toBe('registre écrit : .cadence/inquisition.json (hors d\'un dépôt git : non versionné)');
    expect(etat()).toBe('ouverte');
  });

  it.each([['illisible', '{'], ['d\'une autre forme', '{"version":2,"sentences":[]}']])('un registre %s est refusé, jamais réécrit', async (_, brut) => {
    mkdirSync(join(racine, '.cadence'));
    writeFileSync(join(racine, '.cadence', 'inquisition.json'), brut);
    await expect(inscrire(c(), { sentences: [NEUVE], decisions: [] }, o())).rejects.toThrow(/rien n'y est écrit/);
    expect(readFileSync(join(racine, '.cadence', 'inquisition.json'), 'utf8')).toBe(brut);
  });

  it('deux inscriptions en même temps gardent les deux sentences', async () => {
    await Promise.all(['a', 'b', 'd'].map((x) => inscrire(c(), { sentences: [{ ...NEUVE, controle: x }], decisions: [] }, o())));
    expect(lireRegistre(c()).sentences.map((s) => s.controle).sort()).toEqual(['a', 'b', 'd']);
  });

  it('deux dossiers de même nom ont deux dossiers d\'état, un lien vers le même dossier a le même', () => {
    const [a, b] = [join(tempDir(), 'projets'), join(tempDir(), 'projets')], lien = join(tempDir(), 'lien');
    mkdirSync(a); mkdirSync(b); symlinkSync(a, lien);
    expect(dossierEtat(home, a)).not.toBe(dossierEtat(home, b));
    expect(dossierEtat(home, lien)).toBe(dossierEtat(home, a));
  });
});

describe('les messages de la commande', () => {
  const dit = async (args: string[], cwd = racine, env = {}) => cadence(['inquisition', ...args], { cwd, env: { CADENCE_HOME: home, ...env } });

  it('sans la clé : juger, registre et expier refusent en la nommant, et la clé ajoutée comme dit suffit', async () => {
    for (const a of [['juger'], ['registre'], ['expier', 'I-1']]) {
      const r = await dit(a);
      expect([r.code, r.out]).toEqual([2, '']);
      expect(r.err).toContain('ajouter « inquisition: on » au cadence.yaml du dossier à juger');
    }
    writeFileSync(join(racine, 'cadence.yaml'), 'inquisition: on\n');
    expect(await dit(['registre'])).toMatchObject({ code: 0, out: 'registre vide : .cadence/inquisition.json' });
  });

  it('expier une inconnue renvoie à la commande qui liste ; expier une levée est refusé', async () => {
    writeFileSync(join(racine, 'cadence.yaml'), 'inquisition: on\n');
    await amener('levée');
    expect((await dit(['expier', 'I-11'])).err).toContain(`I-11 : sentence inconnue de .cadence/inquisition.json (cadence inquisition registre ${racine} les liste)`);
    // revue (8) : lancée d'ailleurs avec [dossier], la commande conseillée le porte, et rejouée telle quelle elle liste
    const ailleurs = tempDir(), conseil = /\((cadence inquisition registre \S+) les liste\)/.exec((await dit(['expier', 'I-11', racine], ailleurs)).err)?.[1];
    expect(conseil).toBe(`cadence inquisition registre ${racine}`);
    expect((await dit(conseil!.split(' ').slice(2), ailleurs)).out).toContain('I-1 [levée] T');
    expect((await dit(['registre'])).out).toContain('I-1 [levée] T');
    expect((await dit(['expier', 'I-1'])).err).toContain('I-1 est « levée »');
  });

  it('dans une session de run : juger, guet et expier refusés, registre et faits lus', async () => {
    writeFileSync(join(racine, 'cadence.yaml'), 'inquisition: on\n');
    const env = { CADENCE_ORCHESTRATED: 'r1' };
    for (const a of [['juger'], ['guet'], ['expier', 'I-1']]) expect((await dit(a, racine, env)).err).toContain('refusé dans une session de run (r1)');
    for (const a of [['registre'], ['faits']]) expect((await dit(a, racine, env)).code).toBe(0);
  });

  it('une sous-commande, un argument ou une option de trop : l\'usage, code 2', async () => {
    for (const a of [[], ['toString'], ['juger', 'a', 'b'], ['expier'], ['guet', '--json'], ['faits', '--depth', '0'], ['faits', '--since', 'hier']]) expect((await dit(a)).code).toBe(2);
    expect((await dit(['guet', '--json'])).err).toContain('inquisition guet ne prend pas --json');
  });
});
