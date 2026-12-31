// L1344 (défaut « à suivre » de la revue de L746) : après la maintenance de L746, des mineures permises manquaient au verrou (typescript-eslint 8.74.0
// alors que 8.77.0, dans ^8.72.1, avait plus de 7 jours), les majeures n'étaient pas proposées au plan et le lot ne disait pas pourquoi.
// Données : le vrai registre npm relevé le 2026-12-31 (test/fixtures/dependances-l1344.json, champ `source`), les vrais verrous et le vrai plan du dépôt.
// Le relevé est daté : une version publiée ensuite ne rougit rien, un verrou plus récent passe, un paquet retiré n'est plus comparé,
// un paquet ajouté depuis n'est pas dans le relevé.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { changelogWithFragments } from '../src/news/changelog-fragments.js';

const RACINE = join(import.meta.dirname, '..');
const lire = (f: string) => readFileSync(join(RACINE, f), 'utf8');

type Paquet = { plage: string; verrou: string; latest: string; time: Record<string, string> };
type Lot = { id: string; notes?: { text?: string }[] };
const { releve, paquets } = JSON.parse(lire('test/fixtures/dependances-l1344.json')) as { releve: string; paquets: Record<string, Paquet> };

const SEPT_JOURS = 7 * 24 * 3600 * 1000;
const majeur = (v: string) => Number(v.split('.')[0]);
const comparer = (a: string, b: string) => a.split('.').reduce((r, n, i) => r || Number(n) - Number(b.split('.')[i]), 0);
/** La plus haute version de la plage (^x.y.z : même majeur) ; `agee` : publiée depuis 7 jours au moins au jour du relevé. */
const plusHaute = (p: Paquet, agee: boolean) => Object.keys(p.time)
  .filter((v) => majeur(v) === majeur(p.plage.slice(1)) && (!agee || Date.parse(releve) - Date.parse(p.time[v]) >= SEPT_JOURS)).sort(comparer).at(-1)!;

const enRetard = (verrou: Record<string, { version?: string }>) => Object.entries(paquets).flatMap(([nom, p]) => {
  const version = verrou[`node_modules/${nom}`]?.version;
  return version && comparer(version, plusHaute(p, true)) < 0 ? [`${nom} ${version} < ${plusHaute(p, true)}`] : [];
});

/** Les notes d'un lot du plan, archivé ou non. */
function notes(id: string): string {
  const archive = join(RACINE, '.cadence/archive');
  const plans = ['.cadence/raf.yaml', ...(existsSync(archive) ? readdirSync(archive).filter((f) => f.endsWith('.yaml')).map((f) => `.cadence/archive/${f}`) : [])];
  const lot = plans.flatMap((f) => (parse(lire(f)) as { lots?: Lot[] }).lots ?? []).find((l) => l.id === id);
  return (lot?.notes ?? []).map((n) => n.text ?? '').join('\n');
}

/** Les versions plus récentes laissées de côté, telles que la note les écrit avant leur raison. */
const laissees = Object.entries(paquets).flatMap(([nom, p]) => [...new Set([plusHaute(p, false), p.latest])]
  .filter((v) => v !== plusHaute(p, true)).map((v) => `${nom} ${plusHaute(p, true)} → ${v} : `));
const sansRaison = (texte: string) => laissees.filter((l) => !/^[^\s;.]/.test(texte.split(l)[1] ?? ''));

describe('L1344 — chaque dépendance directe à sa dernière version permise, sinon la raison au plan', () => {
  it('le relevé porte le scénario de la revue : le verrou de L746 est en retard de deux dépendances, celles de moins de 7 jours exclues', () => {
    const deL746 = Object.fromEntries(Object.entries(paquets).map(([nom, p]) => [`node_modules/${nom}`, { version: p.verrou }]));
    expect(enRetard(deL746)).toEqual(['@types/node 22.20.5 < 22.20.8', 'typescript-eslint 8.74.0 < 8.77.0']);
  });

  it.each(['package-lock.json', 'v2/package-lock.json'])('%s : aucune dépendance directe sous sa dernière version permise', (f) => {
    expect(enRetard(JSON.parse(lire(f)).packages)).toEqual([]);
  });

  it('chaque version plus récente laissée de côté a sa raison dans les notes de L1344, majeures comprises', () => {
    expect(laissees).toHaveLength(10);
    expect(sansRaison(notes('L1344'))).toEqual([]);
  });

  it.each(laissees)('« %s » suivi de rien dans la vraie note : la raison manque', (l) => {
    const [avant, apres] = notes('L1344').split(l);
    expect(sansRaison(`${avant}${l}${apres.slice(apres.search(/ ; |\. /))}`)).toEqual([l]);
    expect(sansRaison(`${avant}${l}`)).toContain(l);
  });

  it('le CHANGELOG n’annonce les majeures disponibles que si la note de L1343 les cite toutes, intermédiaires comprises', () => {
    const disponibles = Object.entries(paquets).flatMap(([nom, p]) => [...new Set(Object.keys(p.time).map(majeur))]
      .filter((m) => m > majeur(p.plage.slice(1))).map((m) => `${nom} ${m}`));
    expect(disponibles).toEqual(expect.arrayContaining(['typescript 6', '@types/node 24', '@types/node 25']));
    const entrees = changelogWithFragments(RACINE).split(/\n(?=- |#)/).filter((e) => e.includes('(L1344)'));
    expect(entrees.join('\n')).toContain('typescript-eslint');
    const absentes = disponibles.filter((m) => !notes('L1343').includes(m));
    expect(entrees.some((e) => /major/i.test(e)) ? absentes : []).toEqual([]);
  });

  it('la majeure `latest` de chaque dépendance est proposée au plan, sur le lot de la maintenance suivante (L1343)', () => {
    const majeures = Object.entries(paquets).filter(([, p]) => majeur(p.latest) > majeur(p.plage.slice(1))).map(([nom, p]) => `${nom} ${majeur(p.latest)}`);
    expect(majeures).toContain('eslint 10');
    const texte = notes('L1343');
    expect(majeures.filter((m) => !texte.includes(m))).toEqual([]);
  });
});
