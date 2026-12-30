// La règle « ce commit est d'un passage clos d'un lot récurrent » (L1290), en JavaScript : la mise en service (scripts/mise-en-service.mjs) se joue
// sans build et l'applique comme raf et la livraison (src/plan/recurring.ts). `lot` : les clés `every`, `status`, `last`, `started`, `passed` du plan ;
// `c` : `day` (jour du commit), `authored` (date d'auteur ISO), `sha`.

const enJours = (jour) => Date.parse(`${jour}T00:00:00Z`) / 86_400_000;

/**
 * Le commit précède-t-il l'ouverture du passage suivant ? Jamais à l'échéance (`last` + `every`) ni après, quel que soit le statut. Avant elle, oui tant
 * que le lot est `todo` ; le lot `doing`, quand il est écrit avant le jour `started`, ou avant la clôture `passed.at`, ou que `raf start` l'a trouvé là
 * (`passed.followups`, liste close : une heure ne dit pas l'ordre d'un commit et d'un raf start de la même seconde, ni celui d'un cherry-pick). Faux
 * sans passage fait (`last` absent). Un passage clos par `--force` sans revue se livre comme celui d'un lot `done`.
 */
export function commitBetweenPasses(lot, c) {
  if (lot.every === undefined || lot.last === undefined || Math.round(enJours(c.day) - enJours(lot.last)) >= lot.every) return false;
  if (lot.status === 'todo') return true;
  if (lot.status !== 'doing' || lot.started === undefined) return false;
  if (c.day < lot.started) return true;
  return lot.passed !== undefined && (Date.parse(c.authored ?? '') <= Date.parse(lot.passed.at) || (lot.passed.followups?.includes(c.sha ?? '') ?? false));
}

/**
 * Le commit est-il d'un passage déjà clos ? Oui s'il est écrit (date d'auteur, qu'un rebase garde) avant la clôture `passed` — sans `passed` (`last:`
 * posé à la main, récurrence relancée), au plus tard le jour de `last` — ou après elle mais avant l'ouverture du passage suivant (`commitBetweenPasses`) :
 * un correctif commité après `raf done` reste du passage clos, il ne retient ni ne charge le suivant. Seule exception, les commits que `raf done
 * --force` a clos sans revue (entre `passed.commits` et `passed.at`) : ils restent à relire au passage suivant.
 */
export function commitOfPastPass(lot, c) {
  if (lot.every === undefined) return false;
  const written = Date.parse(c.authored ?? '');
  if (!lot.passed || Number.isNaN(written)) return (lot.last !== undefined && c.day <= lot.last) || commitBetweenPasses(lot, c);
  if (written <= Date.parse(lot.passed.commits ?? lot.passed.at)) return true;
  return written > Date.parse(lot.passed.at) && commitBetweenPasses(lot, c);
}

/**
 * La mise en service d'un commit citant `lot` : d'un passage clos d'un lot récurrent, qui repart à `todo` et n'est jamais `done` ? Même règle que la
 * livraison ; un lot abandonné (`raf drop`) garde les passages clos avant son abandon, ouvert ou non par `raf start`.
 */
export function passeClose(lot, c) {
  if (!Number.isInteger(lot?.every) || lot.every <= 0) return false;
  const vu = lot.status === 'dropped' ? { ...lot, status: lot.started ? 'doing' : 'todo' } : lot;
  return commitOfPastPass(vu, c) || commitBetweenPasses(vu, c);
}
