// L1126/t7 : la revue de la passe t6 (~/projects/developpeur/.cadence/revues/cadence-L1126_t6.md, 11-12 11 h 49). Principe gardé : AUCUN état
// « bloqué » ne se déduit d'un silence ou d'un âge, nulle part.
// L1126/t8 (décision de Sylvain du 11-12 13 h 15) : les runs ne viennent plus que de l'état de chaque machine. Les tests de t7 qui jouaient le
// journal du moteur contre le cache d'une machine non lue (runsDuCache, remplaçant par LANCÉ, RETARD_LANCE_MS, « arrêté par le lead », repli à
// 24 h d'un run non prouvé) sont retirés avec ces comportements ; test/salle-t8-l1126.test.ts joue la règle qui les remplace. Restent ici les
// signaux de bord : la clé d'une ligne (fil et compteurs du jour) et l'absence de règle d'âge dans le code.
process.env.TZ = 'Europe/Paris';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';

const a = (hm: string) => new Date(`2026-12-11T${hm}:00+01:00`);

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

/**
 * Une salle de deux machines distantes non lues, `big` et `tour`, et un journal du moteur : la vue à `hm`, le journal fait de `lignes` ;
 * `chemins` : le même journal déclaré sous autant de chemins (un journal partagé lu par deux chemins).
 */
async function voir(hm: string, lignes: string[], chemins = 1): Promise<VueSalle> {
  const d = tempDir(), journal = join(d, 'moteur.log');
  writeFileSync(journal, lignes.map((l) => `2026-12-11 ${l}\n`).join(''));
  for (let i = 1; i < chemins; i++) symlinkSync(journal, join(d, `moteur-${i}.log`));
  const machines = [{ nom: 'big', libelle: '', lire: 'ssh', hote: 'big' }, { nom: 'tour', libelle: '', lire: 'ssh', hote: 'tour' }] as MachineConfig[];
  const config: ConfigSalle = { machines, sources: [{ nom: 'moteur', fichier: journal }, ...Array.from({ length: chemins - 1 }, (_, i) => ({ nom: 'moteur', fichier: join(d, `moteur-${i + 1}.log`) }))], bloqueApresMin: 20, port: 0, fichier: null };
  const s = serveurSalle({ config, dossiers: [], projets: [], env: {}, maintenant: () => a(hm), compterCommits: async () => 0,
    lireDistante: () => Promise.reject(new Error('ssh: connect to host tour port 22: Connection refused')) });
  fermer.push(s.fermer);
  await s.relireDistantes();
  return s.relire();
}

describe('L1126/t7 mineur 3 : la clé d’une ligne inclut sa machine', () => {
  it('deux LANCÉ du même lot, à la même minute, même texte, sur tour puis big : deux lignes au fil, deux lancés (t6 : fusionnées) ; aucun run n’en naît (t8)', async () => {
    const v = await voir('08:10', ['08:00 LANCÉ tour p:L1', '08:00 LANCÉ big p:L1']);
    expect(v.evenements.filter((e) => e.type === 'lancé').map((e) => e.machine).sort()).toEqual(['big', 'tour']);
    expect(v.compteurs!.lances).toBe(2);
    expect(v.machines.flatMap((m) => m.runs)).toEqual([]);
  });

  // L1126/t4 (revue de t9) : ce test écrivait la ligne deux fois dans UN fichier et attendait une ligne — c'était le défaut (deux vrais LANCÉ
  // identiques n'en faisaient qu'un). Le cas qu'il nomme, un journal lu par deux chemins, est maintenant joué tel quel ; deux lignes d'un même
  // fichier sont deux lancements.
  it('l’autre côté : la même ligne lue deux fois (un journal lu par deux chemins) reste une ligne, un lancé', async () => {
    const v = await voir('08:10', ['08:00 LANCÉ tour p:L1'], 2);
    expect([v.evenements.filter((e) => e.type === 'lancé').length, v.compteurs!.lances]).toEqual([1, 1]);
  });

  it('L1126/t4 : la même ligne écrite deux fois dans le journal est deux lancements, lue par un chemin ou par deux', async () => {
    for (const chemins of [1, 2]) {
      const v = await voir('08:10', ['08:00 LANCÉ tour p:L1', '08:00 LANCÉ tour p:L1'], chemins);
      expect([v.evenements.filter((e) => e.type === 'lancé').length, v.compteurs!.lances], `${chemins} chemin(s)`).toEqual([2, 2]);
    }
  });
});

it('L1126/t7 le code ne porte plus la règle d’âge : salle-fige.ts ne fabrique aucun « bloque », aLInstant ne reçoit plus bloqueApres', () => {
  const fige = readFileSync(join(import.meta.dirname, '..', 'src', 'salle', 'salle-fige.ts'), 'utf8');
  expect(fige).not.toMatch(/runsPerimes|statut: 'bloque'|sans événement/);
  expect(fige).toMatch(/export function aLInstant\(lue: MachineSalle \| undefined, suivi: SuiviLu \| undefined, t: Date\)/);
});
