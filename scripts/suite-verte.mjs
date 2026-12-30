// L1305 (D-131, D-135) : la CI a-t-elle déjà joué la suite entière, verte, sur le même contenu de code que le commit de version qu'elle construit ?
// Joué par .github/workflows/tests.yml (le commit de version poussé sur main) et publish.yml (avant npm publish) ; écrit `verte=true|false` dans
// GITHUB_OUTPUT. `verte` seulement sur preuve : HEAD porte le tag v<version> de son package.json (la suite est alors jouée sous Node 22 sur ce commit
// même, par publish.yml), et un run terminé en succès de tests.yml sur la branche par défaut, ancêtre de HEAD ou HEAD, a le même code (scripts/contenu-code.mjs).
// Toute panne (API muette, git en échec, réponse illisible) rend `false` : la suite est jouée. Le script ne sort jamais en rouge.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { ecartDeCode } from './contenu-code.mjs';
import { gitSpawnSync } from './git-tampon.mjs';

const git = (...args) => gitSpawnSync(args, { encoding: 'utf8' });

function runsVerts(depot, branche) {
  const url = `repos/${depot}/actions/workflows/tests.yml/runs?branch=${encodeURIComponent(branche)}&status=success&per_page=100`;
  const lu = JSON.parse(execFileSync('gh', ['api', url], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }));
  return lu.workflow_runs.filter((r) => r.status === 'completed' && r.conclusion === 'success' && r.head_branch === branche);
}

/** { verte, raison } ; lève sur une panne. */
function chercher() {
  const { GITHUB_REPOSITORY: depot, DEFAUT: branche } = process.env;
  if (!depot || !branche) throw new Error('GITHUB_REPOSITORY ou DEFAUT absent de l\'environnement');
  const tag = `v${JSON.parse(readFileSync('package.json', 'utf8')).version}`;
  const tete = git('rev-parse', 'HEAD').stdout.trim();
  if (!tete || git('rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`).stdout.trim() !== tete) {
    return { verte: false, raison: `HEAD ne porte pas le tag ${tag} : ce n'est pas un commit de version` };
  }
  let ecart = '';
  for (const r of runsVerts(depot, branche)) {
    if (git('merge-base', '--is-ancestor', r.head_sha, tete).status !== 0) continue;
    const e = ecartDeCode('.', r.head_sha, tete);
    if (e === null) return { verte: true, raison: `le run ${r.id} de tests.yml est vert sur ${r.head_sha}, même contenu de code que ${tag}` };
    ecart ||= ` (le plus récent, ${r.head_sha}, diffère par ${e})`;
  }
  return { verte: false, raison: `aucun run vert de tests.yml sur ${branche} n'a le contenu de code de ${tag}${ecart}` };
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
