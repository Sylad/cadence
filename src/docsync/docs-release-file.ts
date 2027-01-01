// L1364 : les documents relus avant une version, `.cadence/docs-release.yaml`, commité avec le dépôt.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isScalar, parseDocument } from 'yaml';
import type { Day } from '../dates.js';
import { RafError } from '../plan/plan.js';
import { writeUnlessDry } from '../plan/plan-dry.js';

/** Le fichier des confirmations, relatif à la racine du dépôt. */
export const DOCS_RELEASE_FILE = '.cadence/docs-release.yaml';

const ENTETE = ' Documents relus contre leurs sources (docs.release de cadence.yaml), écrit par « cadence docs confirm ».\n'
  + ' sources : empreinte du contenu relu ; un changement de source l\'annule. sha : le commit relu.';

/** Une confirmation : le commit relu, l'empreinte du contenu des sources à ce commit, le jour et la raison. */
export interface Confirmation { sha: string; sources: string; date: Day; reason: string }

const CHAMPS = ['sha', 'sources', 'date', 'reason'] as const;

/** Les confirmations d'un texte YAML (document → confirmation) ; null : pas de fichier. Un texte illisible ou une entrée incomplète est une erreur qui la nomme. */
export function lireConfirmations(texte: string | null): Map<string, Confirmation> {
  const out = new Map<string, Confirmation>();
  if (texte === null) return out;
  const doc = parseDocument(texte);
  if (doc.errors.length > 0) throw new RafError(`${DOCS_RELEASE_FILE} : ${doc.errors[0]!.message}`);
  const raw = doc.toJS() as unknown;
  if (raw == null) return out;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new RafError(`${DOCS_RELEASE_FILE} : la racine doit être un objet (document → { ${CHAMPS.join(', ')} })`);
  for (const [nom, v] of Object.entries(raw)) {
    const e = (v ?? {}) as Record<string, unknown>;
    const manque = CHAMPS.find((c) => typeof e[c] !== 'string' || !(e[c] as string).trim());
    if (manque) throw new RafError(`${DOCS_RELEASE_FILE} : ${nom} sans « ${manque} » (texte) — refaire la confirmation par cadence docs confirm`);
    out.set(nom, { sha: e.sha as string, sources: e.sources as string, date: e.date as string, reason: e.reason as string });
  }
  return out;
}

/** Le texte du fichier dans l'arbre de travail, null s'il n'existe pas. */
export function texteConfirmations(root: string): string | null {
  const f = join(root, DOCS_RELEASE_FILE);
  return existsSync(f) ? readFileSync(f, 'utf8') : null;
}

/** Pose la confirmation de `document`, le fichier relu à cet instant ; les autres entrées et les commentaires restent. */
export function ecrireConfirmation(root: string, document: string, c: Confirmation): void {
  const texte = texteConfirmations(root);
  lireConfirmations(texte); // illisible : refusé, jamais réécrit par-dessus
  const doc = parseDocument(texte ?? '');
  if (doc.contents === null || (isScalar(doc.contents) && doc.contents.value === null)) {
    doc.contents = doc.createNode({}) as never;
    doc.commentBefore ??= ENTETE;
  }
  // toujours entre guillemets : un sha tout en chiffres se relirait en nombre
  const noeud = doc.createNode(c, { defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'PLAIN' } as never);
  doc.set(document, noeud);
  writeUnlessDry(join(root, DOCS_RELEASE_FILE), doc.toString({ lineWidth: 0 }));
}
