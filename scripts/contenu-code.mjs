// L1305 (D-131, D-135) : « le même contenu de code », une seule définition pour la garde de CI de `cadence release` (src/release/release-ci-main.ts),
// la reprise de sa suite (src/release/release-suite.ts) et le contrôle des workflows (scripts/suite-verte.mjs). Un commit de version ne change que ses
// fichiers de version, un commit de plan que le plan : la CI verte du commit qu'ils recouvrent vaut pour leur code. Tout autre fichier, un octet
// compris, est du code. JavaScript sans dépendance, comme scripts/verdicts-porte.mjs ; sa déclaration est contenu-code.d.mts.
import { gitSpawnSync } from './git-tampon.mjs';

/** Les manifestes d'une version : seuls leurs champs `version` peuvent bouger. */
const MANIFESTES = new Set(['package.json', 'package-lock.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json']);
const NOTES = new Set(['CHANGELOG.md', 'docs/whats-new.md']);
const estManifeste = (f) => MANIFESTES.has(f) || f.endsWith('/.claude-plugin/plugin.json');

/** Un fichier que le commit de version porte (src/release/release.ts, plan) ; un fragment de changelog.d/ seulement s'il est retiré. */
export function fichierDeVersion(f, retire) {
  return NOTES.has(f) || estManifeste(f) || (retire && /^changelog\.d\/[^/]+\.md$/.test(f) && !/^changelog\.d\/(README|[._])/i.test(f));
}

/** Le JSON sans les champs `version` qu'une release réécrit (la racine, `packages[""]` du lock, `plugins[]` du marketplace) ; null s'il est illisible. */
export function sansVersion(texte) {
  if (texte === null) return '{}';
  try {
    const json = JSON.parse(texte);
    delete json.version;
    if (json.packages?.['']) delete json.packages[''].version;
    for (const p of Array.isArray(json.plugins) ? json.plugins : []) if (p && typeof p === 'object') delete p.version;
    return JSON.stringify(json);
  } catch {
    return null;
  }
}

/** Le plan, sa page Gantt, le registre des demandes et les connaissances du projet : commités par le lead entre deux livraisons, jamais du code. */
const estPlan = (f, plan) => f === plan || f === `${plan.slice(0, plan.lastIndexOf('/') + 1)}gantt.html`
  || f === '.cadence/connaissances.md' || /^\.cadence\/demandes\/D-\d+\.json$/.test(f);

const git = (depot, args) => {
  const r = gitSpawnSync(args, { cwd: depot, encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
};

/**
 * Le premier fichier de code qui diffère entre les commits `a` et `b`, null quand ils ont le même contenu de code. Une panne de git ne prouve
 * rien : elle est rendue comme un écart. Un changement de mode (exécutable, lien) est du code. `versions` à false : les fichiers de version aussi,
 * seul le plan peut différer.
 */
export function ecartDeCode(depot, a, b, plan = '.cadence/raf.yaml', versions = true) {
  const brut = git(depot, ['diff', '--raw', '--no-abbrev', '--no-renames', '--no-ext-diff', '-z', a, b, '--']);
  if (brut === null) return `git diff ${a} ${b} en échec`;
  const champs = brut.split('\0');
  for (let i = 0; i + 1 < champs.length; i += 2) {
    const [mode, nouveau, , , statut] = champs[i].split(' ');
    const f = champs[i + 1];
    if (estPlan(f, plan)) continue;
    if (statut === 'M' && mode !== `:${nouveau}`) return f;
    if (!versions || !fichierDeVersion(f, statut === 'D')) return f;
    if (!estManifeste(f)) continue;
    const avant = statut === 'M' ? sansVersion(git(depot, ['show', `${a}:${f}`])) : null;
    if (avant === null || avant !== sansVersion(git(depot, ['show', `${b}:${f}`]))) return f;
  }
  return null;
}
