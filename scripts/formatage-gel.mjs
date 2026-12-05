// Le gel au premier passage du formateur détecté (L1070, revue r1, décision du lead) : comme l'existant de toute règle, l'existant mal formaté passe ;
// seul un fichier mal formaté ajouté, ou rendu mal formaté, par le lot fait rougir. Juste après la montée de version de cadence, un dépôt qui avait déjà
// son formateur garde donc une première porte verte. Un formateur déclaré sous analyse:, ou ajouté par le lot, suit l'adoption (docs/analyse.md).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { estDetecte } from './formatage.mjs';
import { mesurerAuCommit } from './lot-de-config.mjs';
import { serialiser } from './qualite.mjs';

/** Le début de la ligne du gel : dite par la porte, relue par cadence run (A_RELIRE de scripts/analyse.mjs). */
export const LIGNE_GEL = 'analyse : formatage : base gelée au premier passage : ';
const memeOutil = (a, b) => a.name === b.name && JSON.stringify(a) === JSON.stringify(b);
const nombre = (m) => Object.entries(m).filter(([k]) => k.endsWith('|format')).reduce((a, [, n]) => a + n, 0);

/**
 * Contre le départ (`ref`, lireRef) : chaque formateur détecté au départ sous la même identité, sans base au départ, est gelé à la MESURE DU DÉPART
 * (worktree jetable du merge-base, node_modules du dépôt lié : mesurerAuCommit) ; `ref.config` rend alors cette base, comme si le départ l'avait :
 * la garde d'identité ne la voit pas naître, et une base commitée par le lot au-dessus d'elle remonte (refusée). Sans `ref` (en local) : le formateur
 * détecté sans base dans l'arbre, gelé à la mesure du jour. `mesurer(racine, outil)` : mesurerOutil de scripts/analyse.mjs.
 * Rend `{ ref, gels }` : `gels`, les bases gelées `{ outil, mesure, fichier, ou }` (`ou` : « à main (abc1234) » ou « aujourd'hui »).
 */
export function gelerAuPremierPassage({ racine, outils, ref, departs, contre, mesurer }) {
  const detectes = outils.filter(estDetecte);
  if (!ref) {
    const sansBase = detectes.filter((o) => !existsSync(join(racine, o.baseline)));
    const gel = (o) => ({ outil: o, mesure: mesurer(racine, o), fichier: join(racine, o.baseline), ou: 'aujourd\'hui' });
    return { ref, gels: sansBase.map(gel) };
  }
  const dejaLa = (o) => departs.some((d) => estDetecte(d) && memeOutil(d, o));
  const premiers = detectes.filter((o) => dejaLa(o) && ref.config(o.baseline) === null);
  if (!premiers.length) return { ref, gels: [] };
  const sha = spawnSync('git', ['merge-base', 'HEAD', contre], { cwd: racine, encoding: 'utf8' }).stdout.trim();
  const gel = (o) => ({ outil: o, mesure: mesurerAuCommit(racine, sha, (arbre) => mesurer(arbre, o)), fichier: join(racine, o.baseline), ou: `à ${ref.nom}` });
  const gels = premiers.map(gel);
  const bases = new Map(gels.map((g) => [g.outil.baseline, serialiser(g.mesure)]));
  return { ref: { ...ref, config: (c) => bases.get(c) ?? ref.config(c) }, gels };
}

/**
 * Écrit chaque base gelée qui manque à l'arbre, et le dit : elle est à versionner (sinon le lot suivant re-mesure son départ). cadence run la gèle et la
 * commite lui-même avant sa porte (scripts/gel-du-run.mjs, L1070/t1) : sa porte ne trouve rien à écrire.
 */
export function ecrireGels(io, gels) {
  for (const { outil, mesure, fichier, ou } of gels) {
    const ecrite = !existsSync(fichier);
    if (ecrite) { mkdirSync(dirname(fichier), { recursive: true }); writeFileSync(fichier, serialiser(mesure)); }
    const suite = ecrite ? ' ; écrite, à versionner' : '';
    const quoi = `${outil.name} (${outil.baseline}) — ${nombre(mesure)} fichier(s) non formaté(s) ${ou}`;
    io.out(`${LIGNE_GEL}${quoi}, l'existant passe${suite}`);
  }
}
