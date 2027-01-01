// L1305 (D-131, D-135) : la CI a-t-elle déjà joué la suite entière, verte, sur le même contenu de code que le commit qu'elle construit ?
// L1368 (D-160, D-161) : sous la version de Node demandée (VERSION_NODE). Un run de tests.yml a un job par version, « tests (22) » et « tests (24) » ;
// c'est le job qui fait preuve, jamais le run : un vert sous Node 24 ne dit rien de Node 22, ni un rouge.
// Joué par .github/workflows/tests.yml (un push, un tag) et publish.yml (avant npm publish) ; écrit `verte=true|false` dans GITHUB_OUTPUT. `verte`
// seulement sur preuve : parmi les runs de la branche par défaut sur HEAD et ses ancêtres au même contenu, le dernier job parti de cette version qui dit
// quelque chose du code est un succès, et son étape `npm test` aussi (une suite sautée ne prouve rien : on remonte au run qui l'a jouée). Le dernier
// parti, pas celui du dernier run relancé : relancer un job voisin ne rejoue pas celui-ci (L1373).
// « Même contenu » : le plan seul diffère (commits de plan du lead) ; les fichiers de version aussi quand HEAD porte le tag v<version> de son
// package.json (scripts/contenu-code.mjs) : le commit de version n'a pas d'autre code que celui dont `cadence release` a exigé la CI verte.
// Toute panne (API muette, git en échec, réponse illisible) rend `false` : la suite est jouée. Le script ne sort jamais en rouge.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { ecartDeCode } from './contenu-code.mjs';
import { gitSpawnSync } from './git-tampon.mjs';

const git = (...args) => gitSpawnSync(args, { encoding: 'utf8' });

/** Annulé, sauté ou neutre : le job ne dit rien du code. */
const MUETTES = new Set(['cancelled', 'skipped', 'neutral']);
/** L'étape de tests.yml qui joue la suite, sous le nom que GitHub lui donne. */
const ETAPE = 'Run npm test';

const api = (chemin) => JSON.parse(execFileSync('gh', ['api', chemin], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }));

/** La date de la dernière tentative d'un run : `created_at`, qui ordonne la liste de l'API, reste celle de son premier essai. */
const tentative = (r) => ((r.run_started_at ?? '') > (r.created_at ?? '') ? r.run_started_at : (r.created_at ?? ''));

/** Les runs de la branche, la dernière tentative d'abord. Aucun n'est écarté sur son propre état : un job peut avoir fini avant l'autre. */
function runsDe(depot, branche) {
  const lu = api(`repos/${depot}/actions/workflows/tests.yml/runs?branch=${encodeURIComponent(branche)}&per_page=100`);
  return lu.workflow_runs.filter((r) => r.head_branch === branche).sort((a, b) => tentative(b).localeCompare(tentative(a)));
}

/** `verte` d'un job qui a conclu, ou dont la suite a échoué ; undefined pour un job sans conclusion. Vert sans avoir joué la suite : null. */
function conclu(job) {
  const suite = job.steps?.find((s) => s.name === ETAPE)?.conclusion;
  if (suite === 'failure') return { verte: false, etat: `rouge (${ETAPE} : failure)` };
  if (job.status !== 'completed' || MUETTES.has(job.conclusion)) return undefined;
  if (job.conclusion !== 'success') return { verte: false, etat: `rouge (${job.conclusion})` };
  return suite === 'success' ? { verte: true, etat: 'vert' } : { verte: null, etat: 'vert sans avoir joué la suite' };
}

/**
 * Ce que le job `nom` du run dit de la suite : `verte` true ou false, null quand il n'en dit rien (absent, en cours, annulé, suite sautée) et qu'un run
 * plus ancien peut répondre. Un run rejoué (run_attempt > 1, lu aussi dans ses jobs : la relance a pu partir après la lecture des runs) dont le job
 * n'a pas conclu a pu être rouge avant : false. `quand` : le départ du job (jamais avant la création du run), que l'API garde quand la
 * relance n'a rejoué que ses voisins ; absent de la réponse, un rouge se date au plus tard (la dernière tentative du run), un vert au plus tôt ; sans
 * conclusion, la dernière tentative du run.
 */
function verdictDuJob(depot, run, nom) {
  const { jobs } = api(`repos/${depot}/actions/runs/${run.id}/jobs?per_page=100`);
  const job = jobs.find((j) => j.name === nom);
  const dit = job && conclu(job);
  if (dit) return { ...dit, quand: [job.started_at ?? (dit.verte ? '' : tentative(run)), run.created_at ?? ''].sort()[1] };
  const etat = job ? `sans conclusion (${job.conclusion ?? job.status})` : 'absent';
  const rejoue = [run, ...jobs].some((x) => x.run_attempt > 1);
  return rejoue ? { verte: false, etat: `${etat} dans un run relancé`, quand: tentative(run) } : { verte: null, etat };
}

/** { verte, raison } ; lève sur une panne. */
function chercher() {
  const { GITHUB_REPOSITORY: depot, DEFAUT: branche, VERSION_NODE: version } = process.env;
  if ([depot, branche, version].some((x) => !x)) throw new Error('GITHUB_REPOSITORY, DEFAUT ou VERSION_NODE absent de l\'environnement');
  const job = `tests (${version})`;
  const tag = `v${JSON.parse(readFileSync('package.json', 'utf8')).version}`;
  const tete = git('rev-parse', 'HEAD').stdout.trim();
  if (!tete) throw new Error('HEAD illisible (git rev-parse en échec)');
  const tague = git('rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`).stdout.trim() === tete;
  const nom = tague ? tag : tete;
  let ecart = '';
  let muet = '';
  const dits = [];
  for (const r of runsDe(depot, branche)) {
    if (git('merge-base', '--is-ancestor', r.head_sha, tete).status !== 0) continue;
    if (dits.some((d) => d.quand >= r.updated_at)) continue; // fini avant le départ d'un job déjà lu : aucun des siens n'est parti après
    const e = ecartDeCode('.', r.head_sha, tete, undefined, tague);
    if (e !== null) {
      ecart ||= ` (le plus récent, ${r.head_sha}, diffère par ${e})`;
      continue;
    }
    const { verte, etat, quand } = verdictDuJob(depot, r, job);
    const lu = `job ${job} ${etat} dans le run ${r.id} de tests.yml, sur ${r.head_sha}`;
    if (verte === null) muet ||= ` (le plus récent sur ce contenu : ${lu})`;
    else dits.push({ verte, quand, raison: `${lu}, même contenu de code que ${nom}` });
  }
  if (dits.length) return dits.sort((a, b) => b.quand.localeCompare(a.quand))[0];
  const sansTag = tague ? '' : ` ; HEAD ne porte pas le tag ${tag}, seul le plan peut différer`;
  return { verte: false, raison: `aucun job ${job} de tests.yml sur ${branche} n'a joué la suite, verte, sur le contenu de code de ${nom}${sansTag}${muet || ecart}` };
}

let r;
try {
  r = chercher();
} catch (e) {
  const cause = String(e.stderr || e.message).trim().split('\n')[0];
  console.log(`::warning title=CI verte non vérifiée::${cause} ; la suite entière est jouée.`);
  r = { verte: false, raison: 'la vérification a échoué' };
}
console.log(`${r.verte ? 'Suite déjà verte, non rejouée' : 'Suite à jouer'} : ${r.raison}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `verte=${r.verte}\n`);
