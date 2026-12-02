import { existsSync, statSync } from 'node:fs';
import { isAbsolute, posix, resolve } from 'node:path';
import { isObject, list } from './yaml-keys.js';
import type { PlanSettings, RafError } from './plan.js';

const ON_WRITE_KEYS = ['command', 'files', 'onFailure'];
const ON_FAILURE = ['refuse', 'warn'] as const;

/** Clé `plan.onWrite` (L346) : la commande qui republie le plan après chaque écriture, lancée dans `cwd` (la racine du dépôt), les fichiers qu'elle produit (relatifs au dépôt, jamais hors de lui) et ce qu'un échec fait de l'écriture (`onFailure`, L471 : refuse par défaut). */
export function readOnWrite(v: unknown, cwd: string, bad: (what: string) => RafError): NonNullable<PlanSettings['onWrite']> {
  if (!isObject(v)) throw bad('onWrite doit être un objet { command, files, onFailure }');
  for (const k of Object.keys(v)) if (!ON_WRITE_KEYS.includes(k)) throw bad(`onWrite.${k} inconnu (attendu : ${ON_WRITE_KEYS.join(', ')})`);
  if (typeof v.command !== 'string' || v.command.trim() === '') throw bad('onWrite.command doit être une commande');
  const files = list(v.files).map((f) => {
    const rel = posix.normalize(f.trim().replace(/\\/g, '/'));
    if (rel === '.' || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) throw bad(`onWrite.files « ${f} » est hors du dépôt`);
    if (existsSync(resolve(cwd, rel)) && statSync(resolve(cwd, rel)).isDirectory()) throw bad(`onWrite.files « ${f} » est un dossier (déclarer les fichiers produits, pas leur dossier)`);
    return rel;
  });
  const onFailure = 'onFailure' in v ? v.onFailure : 'refuse'; // `onFailure: ~` (null) n'est pas « absent » : refusé
  if (!ON_FAILURE.some((m) => m === onFailure)) throw bad(`onWrite.onFailure doit être ${ON_FAILURE.join(' ou ')} (reçu : ${JSON.stringify(onFailure)})`);
  return { command: v.command, files, cwd, onFailure: onFailure as (typeof ON_FAILURE)[number] };
}

/**
 * Clé `plan.generated` (L974) : les fichiers ou dossiers que le projet régénère hors du code d'un lot (Nouveautés et copie publiée du plan :
 * `frontend/public/nouveautes-data`, `frontend/public/plan-data`). Un commit qui ne touche qu'eux, le plan et `.cadence/` n'est pas du code du lot qu'il cite :
 * posé après le verdict de revue, il ne fait pas refuser le push. Chemins relatifs au dépôt, jamais hors de lui ni la racine ; un dossier couvre tout son contenu.
 * Ici, seulement validée à la lecture de cadence.yaml (rend `{}`, aucun réglage) : la clé est lue dans le cadence.yaml du commit jugé (src/plan-side.ts).
 */
function checkGenerated(v: unknown, bad: (what: string) => RafError): Record<string, never> {
  if (v == null) return {};
  if (typeof v !== 'string' && !(Array.isArray(v) && v.every((f) => typeof f === 'string'))) throw bad('generated doit être une liste de chemins');
  for (const f of Array.isArray(v) ? v : [v]) {
    const rel = repoPath(f);
    if (rel === '.' || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) throw bad(`generated « ${f} » est hors du dépôt ou en est la racine`);
  }
  return {};
}

/**
 * L868 : `plan.generated`, gardé dans les réglages (`cadence deliver` commite avec le plan ceux que git voit modifiés), et `plan.regenerate`, la commande qui
 * régénère les fichiers dérivés du plan (`plan.files`, `plan.generated`) quand cadence écrit le plan hors de raf (`cadence deliver`) ou l'intègre (`cadence run`).
 */
export function readDerived(p: Record<string, unknown>, bad: (what: string) => RafError): Pick<PlanSettings, 'generated' | 'regenerate'> {
  checkGenerated(p.generated, bad);
  const out: Pick<PlanSettings, 'generated' | 'regenerate'> = p.generated == null ? {} : { generated: list(p.generated).map(repoPath) };
  if (p.regenerate == null) return out;
  if (typeof p.regenerate !== 'string' || p.regenerate.trim() === '') throw bad('regenerate doit être une commande');
  return { ...out, regenerate: p.regenerate };
}

/** Un chemin relatif au dépôt normalisé : séparateurs « / », « ./ » et « / » finaux retirés (« . » pour la racine). */
export function repoPath(f: string): string {
  let rel = posix.normalize(f.trim().replace(/\\/g, '/'));
  while (rel.length > 1 && rel.endsWith('/')) rel = rel.slice(0, -1);
  return rel;
}
