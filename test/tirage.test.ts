import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// Ce que le tirage écarte (src/lead/tirage.ts), vu par `cadence suivant`. Titres et notes : ceux des lots cités du plan de cadence (.cadence/raf.yaml).

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2027-01-01T18:00:00Z');

async function cad(dir: string, ...argv: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2027-01-01', HOME: home, CADENCE_MAX_SESSIONS: '3' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => T0 });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

type LotEcrit = { id: string; title: string; status?: string; notes?: string[]; [cle: string]: unknown };

/** Un projet git `nom` sous `parent` (neuf sans lui), dont le plan est écrit tel quel : les clés posées à la main comme celles de raf. */
function projet(lots: LotEcrit[], nom = 'cadence', parent = tempDir()): { parent: string; dir: string } {
  const dir = join(parent, nom);
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  const ecrits = lots.map(({ notes, ...l }) => ({ status: 'todo', estimate: 0.5, created: '2026-12-10', ...l, ...(notes ? { notes: notes.map((text) => ({ date: '2026-12-10', text })) } : {}) }));
  writeFileSync(join(dir, '.cadence/raf.yaml'), JSON.stringify({ version: 1, project: nom, prefix: 'L', lots: ecrits }, null, 2));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  return { parent, dir };
}

interface Tous { lots: { project: string; lot: string }[]; waiting: { project: string; lot: string; reason: string }[] }
const tous = async (parent: string): Promise<Tous> => JSON.parse((await cad(parent, 'suivant', '--tous', '--json')).out) as Tous;
const tires = async (parent: string): Promise<string[]> => (await tous(parent)).lots.map((l) => l.lot);

describe('tirage : un lot attend le lot que son titre ou sa clé after: nomme (L1129)', () => {
  it.each([
    ['suite', 'Suite de L1046 (2/2, config: true, après le lot de code perimetres()) : suffixe ! sur les entrées de knip.json'],
    ['après', 'Revue et refus point par point. Après L1046 (#76, index.lock)'],
    ['une fois en service', 'Mesurer la part d\'écartés lue par cadence perf une fois L1046 en service'],
    ['code en ligne', 'Banc rejoué dès que `L1046` est livré'],
    ['sous-tâche ouverte', 'Recopie dans la salle, après L1046/t1'],
  ])('titre « %s » : pas tiré tant que le lot nommé est ouvert, et dit pourquoi ; tiré dès sa clôture', async (_cas, title) => {
    const lots = (status: string) => [
      { id: 'L1046', title: 'perimetres() de scripts/qualite.mjs retire le ! final de chaque motif', status, tasks: [{ id: 't1', title: 'code', status: status === 'done' ? 'done' : 'todo' }] },
      { id: 'L1047', title },
    ];
    const ouvert = await tous(projet(lots('todo')).parent);
    expect(ouvert.lots.map((l) => l.lot)).toEqual(['L1046']);
    expect(ouvert.waiting).toEqual([{ project: 'cadence', lot: 'L1047', reason: 'L1047 attend L1046, nommé par son titre et pas encore clos au plan (s\'il n\'est pas un préalable, lancer L1047 à la main)' }]);
    expect(await tires(projet(lots('done')).parent)).toEqual(['L1047']);
    expect(await tires(projet(lots('dropped')).parent)).toEqual(['L1047']);
  });

  it('le cas vécu : L1046 tourne, L1047 n\'est pas lancé à côté', async () => {
    const { parent, dir } = projet([{ id: 'L1046', title: 'perimetres()', status: 'doing' }, { id: 'L1047', title: 'Suite de L1046 : suffixe ! sur knip.json' }, { id: 'L1049', title: 'Autre sujet' }]);
    writeRun(home, parent, 'r1', { lot: 'L1046', repo: dir });
    expect(await tires(parent)).toEqual(['L1049']);
  });

  it('clé after: : retient tant que le lot nommé est ouvert, même un lot déjà en cours sans run ni commit', async () => {
    const lots = (status: string, suite: string) => [{ id: 'L1046', title: 'perimetres()', status }, { id: 'L1047', title: 'suffixe ! sur knip.json', after: ['L1046'], status: suite }];
    expect(await tires(projet(lots('todo', 'todo')).parent)).toEqual(['L1046']);
    expect(await tires(projet(lots('done', 'todo')).parent)).toEqual(['L1047']);
    const repris = await tous(projet(lots('todo', 'doing')).parent);
    expect(repris.lots.map((l) => l.lot)).toEqual(['L1046']);
    expect(repris.waiting).toEqual([{ project: 'cadence', lot: 'L1047', reason: 'L1047 attend L1046 (after:), pas encore clos au plan' }]);
    expect(await tires(projet(lots('done', 'doing')).parent)).toEqual(['L1047']);
  });

  it('nommer un lot qui attend lui-même celui-ci ne bloque pas les deux (L893, « Préalable de L892 ») ; ni son parent, ni soi-même, ni un id inconnu', async () => {
    const { parent } = projet([
      { id: 'L892', title: 'Deux runs par dépôt', after: ['L893'] },
      { id: 'L893', title: 'Préalable de L892 : raf.yaml dans son worktree' },
      { id: 'L900', title: 'Salle' }, { id: 'L901', title: 'Partie B de L900, voir L901 et L99999', parent: 'L900' },
    ]);
    expect(await tires(parent)).toEqual(['L893', 'L900', 'L901']);
  });

  it('deux titres qui se nomment l\'un l\'autre : les deux restent tirables', async () => {
    expect(await tires(projet([{ id: 'L1', title: 'Moitié A, avec L2' }, { id: 'L2', title: 'Moitié B, avec L1' }]).parent)).toEqual(['L1', 'L2']);
  });

  it('un lot d\'un autre projet du dossier (« avatar-pandora L83 ») n\'est pas le L83 d\'ici ; son propre nom de projet désigne bien le sien', async () => {
    const parent = tempDir();
    projet([{ id: 'L1', title: 'Autre' }], 'avatar-pandora', parent);
    projet([{ id: 'L83', title: 'Ici' }, { id: 'L139', title: 'Reprend avatar-pandora L83 et L84' }, { id: 'L140', title: 'Voir avatar-pandora:L83' }, { id: 'L84', title: 'Après claude-code-codex L83' }], 'claude-code-codex', parent);
    expect((await tous(parent)).lots.filter((l) => l.project === 'claude-code-codex').map((l) => l.lot)).toEqual(['L83', 'L139', 'L140']);
  });

  /** Un plan dont L1 et L83 sont ouverts, et L139 au titre `title`, à côté du projet avatar-pandora ; rend le tirage vu de `lire` (le dossier, ou le projet seul). */
  const cite = async (title: string, seul = false): Promise<string[]> => {
    const parent = tempDir();
    writeFileSync(join(parent, 'cadence.yaml'), 'priority: [claude-code-codex]\n');
    projet([{ id: 'L1', title: 'Autre' }], 'avatar-pandora', parent);
    const { dir } = projet([{ id: 'L1', title: 'Un' }, { id: 'L83', title: 'Ici' }, { id: 'L139', title }], 'claude-code-codex', parent);
    return (await tous(seul ? dir : parent)).lots.filter((l) => l.project === 'claude-code-codex').map((l) => l.lot);
  };
  /** Formes lues dans les plans du dossier (« étude L68 de claude-code-codex », warhammer40k L267 ; « avatar-pandora L83 et L84 », claude-code-codex L139) et leurs voisines. */
  const AUTRE = ['Reprend `avatar-pandora` L83', 'Reprend avatar-pandora (L83)', 'Reprend avatar-pandora, L83', 'Avatar-pandora L83 repris', 'Reprend l\'étude L83 de avatar-pandora',
    'Étude L1 et L83 d\'avatar-pandora', 'Étude L83 du projet `avatar-pandora`', 'Reprend avatar-pandora L1 à L83', 'Reprend avatar-pandora L1 puis L83', 'Reprend avatar-pandora L1 ; L83', 'Reprend avatar-pandora L1 + `L83`'];
  it.each(AUTRE)('« %s » cite un lot de l\'autre projet : tiré, du dossier comme du projet seul', async (title) => {
    expect(await cite(title)).toEqual(['L1', 'L83', 'L139']);
    expect(await cite(title, true)).toEqual(['L1', 'L83', 'L139']);
  });

  it.each(['Après L83, comme avatar-pandora', 'avatar-pandora est livré : après L83', 'L83 : le banc de avatar-pandora, suite', 'Suite de L83 de claude-code-codex', 'Reprend avatar-pandora L1, puis suite de L83', 'Après L83 de avatar-pandora-bis'])(
    '« %s » nomme le L83 d\'ici : retenu', async (title) => {
      expect(await cite(title)).toEqual(['L1', 'L83']);
      expect(await cite(title, true)).toEqual(['L1', 'L83']);
    });

  it('lead tour et lead release n\'offrent pas le lot que le tirage retient : ni « prochain », ni « tirables », ni en tête ; il est dit en attente', async () => {
    const lots = (status: string) => [
      { id: 'L1047', title: 'Suite de L1046 : suffixe ! sur knip.json', validated: '2026-12-20' },
      { id: 'L1046', title: 'perimetres()', status, files: ['scripts/qualite.mjs'] },
    ];
    const ligne = (out: string, debut: string) => out.split('\n').find((l) => l.startsWith(debut)) ?? '';
    const { parent } = projet(lots('todo'));
    const t = (await cad(parent, 'lead', 'tour')).out;
    expect(ligne(t, 'cadence · en cours')).toMatch(/ · prochain L1046 perimetres\(\) · attend L1047 · /);
    expect(ligne(t, 'tirables')).toBe('tirables, ressources libres : cadence:L1046 perimetres()');
    expect(ligne((await cad(parent, 'lead', 'release', 'nuit')).out, 'tirables')).toBe('tirables, ressources libres : cadence:L1046 perimetres()');
    expect(t).not.toContain('L1047 en tête');
    const clos = (await cad(projet(lots('done')).parent, 'lead', 'tour')).out;
    expect(ligne(clos, 'cadence · en cours')).toContain(' · prochain L1047 ');
    expect(ligne(clos, 'tirables')).toContain('cadence:L1047 ');
  });
});

describe('tirage : « non tirable » se lit en tête de note ou au champ drawable: (L1097)', () => {
  /** Notes du plan de cadence au 2027-01-01 : L743, L758, L606, et les mêmes mots avec une capitale ou une espace devant. */
  it.each([
    'non tirable (06-12) : lot de banc, se lance sur mini-blue par le lead',
    'non tirable (06-12) : lot de banc (ablation), lancé par le lead quand le banc est libre',
    'non tirable jusqu\'à Q-MIG4 de maritime : la réversibilité de la bascule',
    '  Non tirable (07-12) : attend Sylvain',
  ])('note « %s » : écarté', async (note) => {
    expect(await tires(projet([{ id: 'L743', title: 'Banc', notes: ['11-12 : mesure notée', note] }, { id: 'L9', title: 'Autre' }]).parent)).toEqual(['L9']);
  });

  /** L139 de claude-code-codex (cas vécu du 07-12), le titre de L1097 lui-même, puis les notes de L498 et L1113, qui citent le marqueur plus loin. */
  it.each([
    ['Reprend avatar-pandora L83, non tirable là-bas', undefined],
    ['Tirage : le marqueur « non tirable » est cherché partout dans le titre et les notes, donc un titre qui cite un AUTRE lot écarte le lot à tort', undefined],
    ['non tirable là-bas : avatar-pandora L83, repris ici', undefined],
    ['Réglage', 'de `drawSettingsReport`, qui ne parle que de `exclude`. Le marqueur « non tirable » (continue.ts:57-59, 65) et `maxEstimate`'],
    ['Mesure du bras témoin', 'Réponse (b) : non tirable par le moteur, apres 2026-12-30'],
    ['Attribution', 'non tirables : L743 et L758, pas ce lot'],
    ['Code en ligne', '`non tirable` est le marqueur cherché'],
  ])('titre « %s », note « %s » : tirable', async (title, note) => {
    expect(await tires(projet([{ id: 'L139', title, ...(note ? { notes: [note] } : {}) }]).parent)).toEqual(['L139']);
  });

  it('drawable: false écarte sans note ; drawable: true ou absent, non ; autre chose est dit par raf check et montré par raf show', async () => {
    const { parent, dir } = projet([{ id: 'L1', title: 'A', drawable: false }, { id: 'L2', title: 'B', drawable: true }, { id: 'L3', title: 'C', drawable: 'non' }]);
    expect(await tires(parent)).toEqual(['L2', 'L3']);
    const check = await cad(dir, 'check');
    expect(check.out + check.err).toContain('L3 : drawable : true ou false attendu (reçu « non »)');
    expect(check.out + check.err).not.toMatch(/L[12] : drawable/);
    expect((await cad(dir, 'show', 'L1')).out).toContain('drawable : false');
    expect((await cad(dir, 'show', 'L2')).out).not.toContain('drawable');
  });

  it('une écriture de raf garde le champ', async () => {
    const { parent, dir } = projet([{ id: 'L1', title: 'A', drawable: false }, { id: 'L2', title: 'B' }]);
    await cad(dir, 'note', 'L1', 'mesuré');
    expect(await tires(parent)).toEqual(['L2']);
  });
});
