// Relecture de L1377, défaut 5 : porte.gate.install réussie, une porte sortie en 127 n'est pas un environnement à préparer : la ligne nomme ce que le shell
// n'a pas trouvé (une commande de porte mal nommée, un outil non déclaré), et le geste conseillé aussi. Toujours aucune correction (critère 3 du lot).
// Quand ce fichier tourne : la porte rapide d'un lot qui touche le module, la suite entière de la porte de fin, et la CI, avant l'arrivée sur main.
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { excuserSansOutil, ligneSansOutil } from '../../scripts/preparation-copie.mjs';

const GERP = spawnSync('sh', ['-c', 'gerp motif fichier'], { encoding: 'utf8' });
const rendre = (sortie: string, preparation: { commande: string; cause?: string }) =>
  excuserSansOutil({ id: 'r', preparation }, { ok: false, sortie, code: 127 }, [], () => {}).rendu;
const tete = (sortie: string, preparation = { commande: 'npm ci' }) => rendre(sortie, preparation).sortie.split('\n')[0]!;

describe('porte en 127 après une installation réussie (L1377)', () => {
  it('commande mal nommée : la ligne la nomme, sans accuser l\'environnement ni conseiller de le préparer ; aucune correction', () => {
    expect(GERP.status).toBe(127);
    const r = rendre(GERP.stderr, { commande: 'npm ci' }), l = r.sortie.split('\n')[0]!;
    expect(r.signal).toBe(127);
    expect(l).toContain(GERP.stderr.trim());
    expect(l).toContain('porte.gate.install (« npm ci ») a réussi');
    expect(l).not.toContain('environnement non préparé');
    expect(l).not.toContain('"environnement préparé"');
    expect(l).toContain('cadence run --reponse r "outil introuvable');
  });

  it.each([
    ['bash', 'bash: line 1: gerp: command not found'],
    ['un chemin', 'porte-tests.sh: line 3: node_modules/.bin/tsc: No such file or directory'],
  ])('sous sa forme %s aussi', (_, ligne) => expect(tete(`$ porte\n${ligne}\nFAILED porte::a\n`)).toContain(ligne));

  it('verify --gate : la même ligne, lue dans les sorties des étapes rouges', () => {
    const l = ligneSansOutil({ commande: 'npm ci' }, [127], [GERP.stderr])!;
    expect(l).toContain(GERP.stderr.trim());
    expect(l).not.toContain('environnement non préparé');
  });

  it('un secret de la ligne n\'est pas recopié', () => expect(tete('sh: 1: TOKEN=SECRET123: not found')).not.toContain('SECRET123'));

  it('installation en échec : la ligne reste « environnement non préparé : <cause> » et son geste', () => {
    const l = tete(GERP.stderr, { commande: 'npm ci', cause: 'porte.gate.install (« npm ci ») en échec (code 1, 0,1 s) : registre injoignable' } as { commande: string });
    expect(l).toContain('environnement non préparé : porte.gate.install (« npm ci ») en échec');
    expect(l).toContain('"environnement préparé"');
  });
});
