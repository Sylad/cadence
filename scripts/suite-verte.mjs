// L1305 (D-131, D-135) : la CI a-t-elle déjà joué la suite entière, verte, sur le même contenu de code que le commit qu'elle construit ?
// Joué par .github/workflows/tests.yml (un push) et publish.yml (avant npm publish) ; écrit `verte=true|false` dans GITHUB_OUTPUT. `verte` seulement
// sur preuve : le dernier run concluant de tests.yml sur la branche par défaut, parmi ceux de HEAD et de ses ancêtres au même contenu, est un succès.
// « Même contenu » : le plan seul diffère (commits de plan du lead) ; les fichiers de version aussi quand HEAD porte le tag v<version> de son
// package.json, car publish.yml joue alors la suite sous Node 22 sur ce commit même (scripts/contenu-code.mjs).
// Toute panne (API muette, git en échec, réponse illisible) rend `false` : la suite est jouée. Le script ne sort jamais en rouge.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { ecartDeCode } from './contenu-code.mjs';
import { gitSpawnSync } from './git-tampon.mjs';

const git = (...args) => gitSpawnSync(args, { encoding: 'utf8' });

/** Annulé, sauté ou neutre : le run ne dit rien du code. */
const MUETTES = new Set(['cancelled', 'skipped', 'neutral']);

/** La date de la dernière tentative d'un run : `created_at`, qui ordonne la liste de l'API, reste celle de son premier essai. */
const tentative = (r) => ((r.run_started_at ?? '') > (r.created_at ?? '') ? r.run_started_at : (r.created_at ?? ''));

/**
 * Les runs qui disent quelque chose du code, la dernière tentative d'abord : conclus, ou rejoués (run_attempt > 1), dont la première
 * conclusion n'est plus lisible et a pu être rouge.
 */
function runsParlants(depot, branche) {
  const url = `repos/${depot}/actions/workflows/tests.yml/runs?branch=${encodeURIComponent(branche)}&per_page=100`;
  const lu = JSON.parse(execFileSync('gh', ['api', url], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }));
  return lu.workflow_runs.filter((r) => r.head_branch === branche && ((r.status === 'completed' && !MUETTES.has(r.conclusion)) || r.run_attempt > 1))
    .sort((a, b) => tentative(b).localeCompare(tentative(a)));
}

/** { verte, raison } ; lève sur une panne. */
function chercher() {
  const { GITHUB_REPOSITORY: depot, DEFAUT: branche } = process.env;
  if (!depot || !branche) throw new Error('GITHUB_REPOSITORY ou DEFAUT absent de l\'environnement');
  const tag = `v${JSON.parse(readFileSync('package.json', 'utf8')).version}`;
  const tete = git('rev-parse', 'HEAD').stdout.trim();
  if (!tete) throw new Error('HEAD illisible (git rev-parse en échec)');
  const tague = git('rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`).stdout.trim() === tete;
  const nom = tague ? tag : tete;
  let ecart = '';
  for (const r of runsParlants(depot, branche)) {
    if (git('merge-base', '--is-ancestor', r.head_sha, tete).status !== 0) continue;
    const e = ecartDeCode('.', r.head_sha, tete, undefined, tague);
    if (e !== null) {
      ecart ||= ` (le plus récent, ${r.head_sha}, diffère par ${e})`;
      continue;
    }
    if (r.status === 'completed' && r.conclusion === 'success') return { verte: true, raison: `le run ${r.id} de tests.yml est vert sur ${r.head_sha}, même contenu de code que ${nom}` };
    return { verte: false, raison: `le run ${r.id} de tests.yml, le plus récent sur ce contenu (${r.head_sha}), n'est pas vert (${r.conclusion ?? r.status})` };
  }
  const sansTag = tague ? '' : ` ; HEAD ne porte pas le tag ${tag}, seul le plan peut différer`;
  return { verte: false, raison: `aucun run vert de tests.yml sur ${branche} n'a le contenu de code de ${nom}${sansTag}${ecart}` };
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
