// Le canal « stable » (L972, avis du compte pro, D-30 du 30-11 : 22 versions du 10 au 29-11) : `latest` garde une version par jour,
// le dist-tag npm `stable` n'avance qu'une fois par semaine, après le banc du samedi ; un correctif bloquant l'avance à part, avec sa raison.
// Chaque avance est un tag git annoté `stable/v<x.y.z>` (hors du motif `v*` du workflow de publication) : sa date compte la semaine,
// son message garde la raison. La commande ne pose ni le tag ni le dist-tag : elle vérifie la règle et imprime les étapes du lead.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, tagExists } from './git.js';
import { RafError } from './plan.js';
import { addDays, diffDays, type Day } from './dates.js';

/** Jours entre deux avances de `stable` sans raison : un samedi au samedi suivant, ou au dimanche quand le banc a fini tard. */
const STABLE_GAP_DAYS = 6;
const PREFIX = 'stable/v';

interface StableStep { version: string; day: Day; tag: string }

/** Les avances de `stable` connues du dépôt (tags `stable/v<x.y.z>`), la plus récente en premier. */
function stableSteps(root: string): StableStep[] {
  const lines = git(root, ['for-each-ref', 'refs/tags/stable/', '--format=%(refname:short) %(creatordate:short)']).split('\n');
  const steps: StableStep[] = [];
  for (const l of lines) {
    const m = /^stable\/v(\d+\.\d+\.\d+) (\d{4}-\d{2}-\d{2})$/.exec(l.trim());
    if (m) steps.push({ version: m[1], day: m[2], tag: `${PREFIX}${m[1]}` });
  }
  return steps.sort((a, b) => (a.day === b.day ? compareVersions(b.version, a.version) : b.day.localeCompare(a.day)));
}

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/** Le refus de la règle hebdomadaire, ou null : sans raison, ni moins de 6 jours après la précédente, ni en arrière. */
function weeklyRefusal(version: string, last: StableStep | undefined, today: Day): string | null {
  if (!last) return null;
  if (compareVersions(version, last.version) <= 0) return `${version} n'est pas plus récente que la stable en cours (${last.version}) — un retour en arrière est un correctif : --reason "<incident>"`;
  const gap = diffDays(last.day, today);
  if (gap >= STABLE_GAP_DAYS) return null;
  return `stable a avancé le ${last.day} (${last.version}), il y a ${gap} j — une avance par semaine, prochaine à partir du ${addDays(last.day, STABLE_GAP_DAYS)} après le banc du samedi ; un correctif bloquant passe à part : --reason "<incident>"`;
}

/** La version demandée et la raison, vérifiées ; lève sur une forme invalide, une raison vide, une version sans tag ou déjà stable. */
function stableRequest(rest: string[], reason: string | undefined, root: string): { version: string; why: string | undefined } {
  const version = rest[1];
  if (rest.length !== 2 || !version || !/^\d+\.\d+\.\d+$/.test(version)) throw new RafError('usage : cadence release stable <x.y.z> [--reason "<correctif bloquant>"]');
  const why = reason?.trim();
  if (reason !== undefined && !why) throw new RafError('release stable : --reason vide — dire quel incident bloquant ce correctif corrige');
  if (!tagExists(root, `v${version}`)) throw new RafError(`release stable : v${version} n'est pas un tag du dépôt — seule une version publiée par cadence release passe sur stable (git fetch --tags si elle l'est)`);
  if (tagExists(root, `${PREFIX}${version}`)) throw new RafError(`release stable : ${version} est déjà passée sur stable (tag ${PREFIX}${version})`);
  return { version, why };
}

/**
 * `cadence release stable <x.y.z> [--reason "<correctif bloquant>"]` : vérifie que la version publiée peut passer sur le canal stable
 * et imprime les étapes du lead ; n'écrit rien, ne publie rien. Sans raison, refus à moins de 6 jours de l'avance précédente ou
 * pour une version qui n'est pas plus récente que la stable en cours.
 */
export function releaseStable(rest: string[], reason: string | undefined, root: string, today: Day, out: (l: string) => void): number {
  const { version, why } = stableRequest(rest, reason, root);
  const last = stableSteps(root)[0];
  const refusal = why ? null : weeklyRefusal(version, last, today);
  if (refusal) throw new RafError(`release stable : ${refusal}`);
  const pkg = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name?: string }).name ?? '<paquet>';
  const tag = `${PREFIX}${version}`;
  const message = why ? `stable: ${version} — correctif : ${why}` : `stable: ${version} — avance de la semaine, après le banc du samedi`;
  out(`release stable : ${last ? last.version : '(aucune)'} → ${version}${why ? ` (correctif : ${why})` : ''}`);
  out(`  latest garde son rythme (chaque cadence release) ; stable passe à ${version}${last ? `, ${diffDays(last.day, today)} j après ${last.version}` : ', première avance'}`);
  out('étapes du lead, dans l\'ordre (la commande n\'en joue aucune) :');
  [
    `git tag -a ${tag} -m ${JSON.stringify(message)} v${version}    (le tag date l'avance : la semaine suivante se compte depuis lui)`,
    `git push origin ${tag}    (hors du motif v* : ne relance pas le workflow de publication)`,
    `npm dist-tag add ${pkg}@${version} stable    (sous le compte npm du lead : la publication de confiance ne règle que latest)`,
    `npm view ${pkg} dist-tags.stable    (doit répondre ${version})`,
  ].forEach((s, i) => out(`  ${i + 1}. ${s}`));
  return 0;
}

/** La ligne de `cadence --version --canal` : la version installée et le canal npm qui la sert ; `tags` null quand le registre n'a pas répondu. */
export function canalLine(version: string, pkg: string, tags: Record<string, string> | null): string {
  if (!tags) return `${version} — canal inconnu (le registre n'a pas répondu à npm view ${pkg} dist-tags)`;
  const stable = tags.stable;
  const latest = tags.latest;
  if (version === stable && version === latest) return `${version} — canal stable (latest est la même version)`;
  if (version === stable) return `${version} — canal stable (latest : ${latest ?? '?'})`;
  if (version === latest) return `${version} — canal latest (stable : ${stable ?? 'aucune'})`;
  return `${version} — hors canal (stable : ${stable ?? 'aucune'}, latest : ${latest ?? '?'})`;
}

/** Les dist-tags du paquet au registre (`npm view <paquet> dist-tags --json`), null sans réponse lisible en 15 s. */
export function distTags(pkg: string, env: NodeJS.ProcessEnv): Record<string, string> | null {
  const r = spawnSync('npm', ['view', pkg, 'dist-tags', '--json'], { env, encoding: 'utf8', timeout: 15_000 });
  if (r.status !== 0 || !r.stdout) return null;
  try {
    const parsed = JSON.parse(r.stdout) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : null;
  } catch {
    return null;
  }
}
