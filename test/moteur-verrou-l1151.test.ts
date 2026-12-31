import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { fichierVerrou, prendreVerrou } from '../src/lead/moteur-etat.js';
import { processStart } from '../src/proc.js';
import { tempDir } from './helpers.js';

// L1151 : le verrou du passage du moteur (CADENCE_HOME/moteur/passage.verrou) est posé d'un coup, jamais vu vide ; un passage qui lit un verrou
// vide (un autre l'ouvre et ne l'a pas encore écrit, cadence d'avant ce lot) ne le supprime plus. Les verrous lus ici sont ceux qu'écrit la vraie
// fonction, d'un vrai processus (pid et heure de démarrage de /proc).

let home: string;
beforeEach(() => {
  home = tempDir();
  mkdirSync(join(home, 'moteur'), { recursive: true });
});

/** Vieillit le verrou de `s` secondes. */
const vieillir = (s: number): void => {
  const t = Date.now() / 1000 - s;
  utimesSync(fichierVerrou(home), t, t);
};

describe('L1151 — le verrou du passage du moteur', () => {
  it('écrit d\'un coup : pendant qu\'un autre processus le prend et le rend en boucle, un lecteur ne le lit jamais vide ni coupé', async () => {
    const module = pathToFileURL(join(process.env.CADENCE_TEST_PACKAGE!, 'dist/lead/moteur-etat.js')).href;
    const boucle = `const { prendreVerrou } = await import(${JSON.stringify(module)}); process.stdout.write('prêt'); for (;;) prendreVerrou(${JSON.stringify(home)})?.();`;
    const enfant = spawn(process.execPath, ['--input-type=module', '-e', boucle], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      await new Promise((ok) => enfant.stdout.once('data', ok));
      let pleins = 0;
      const coupes: string[] = [];
      const fin = Date.now() + 1500;
      while (Date.now() < fin) {
        let lu: string;
        try {
          lu = readFileSync(fichierVerrou(home), 'utf8');
        } catch {
          continue; // rendu entre deux prises
        }
        if (lu.endsWith('}')) pleins++;
        else coupes.push(lu);
      }
      expect(pleins).toBeGreaterThan(100);
      expect(coupes).toEqual([]);
    } finally {
      enfant.kill('SIGKILL');
    }
  });

  it('un verrou vide tout juste posé est tenu : rien n\'est pris, le fichier reste ; après une minute, personne ne l\'écrira plus, il est repris', () => {
    writeFileSync(fichierVerrou(home), '');
    expect(prendreVerrou(home)).toBeNull();
    vieillir(50);
    expect(prendreVerrou(home)).toBeNull();
    expect(readFileSync(fichierVerrou(home), 'utf8')).toBe('');
    vieillir(70);
    const rendre = prendreVerrou(home);
    expect(rendre).not.toBeNull();
    expect(JSON.parse(readFileSync(fichierVerrou(home), 'utf8'))).toEqual({ pid: process.pid, start: processStart(process.pid) });
    rendre!();
    expect(existsSync(fichierVerrou(home))).toBe(false);
  });

  it('pris, refusé ou repris : aucun fichier temporaire ne reste à côté du verrou', () => {
    const rendre = prendreVerrou(home)!;
    expect(prendreVerrou(home)).toBeNull();
    expect(readdirSync(join(home, 'moteur'))).toEqual(['passage.verrou']);
    rendre();
    expect(readdirSync(join(home, 'moteur'))).toEqual([]);
  });
});
