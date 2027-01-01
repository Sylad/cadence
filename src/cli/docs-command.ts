// L1364 : `cadence docs confirm <doc> --reason "<vérifié contre quoi>"` (docs/releasing.md) — le document a été relu contre ses sources, il reste juste.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { readDocsConfig } from '../docsync/docs-config.js';
import { COMMANDE_COMMIT, etatDocs, type EtatDocs, raisonVide } from '../docsync/docs-release.js';
import { DOCS_RELEASE_FILE, ecrireConfirmation, lireConfirmations, texteConfirmations } from '../docsync/docs-release-file.js';
import { fileAt, git } from '../git.js';
import { isReleaseChange } from '../plan/audit.js';
import { RafError } from '../plan/plan.js';
import type { EarlyCtx } from './context.js';

const USAGE = 'usage : cadence docs confirm <doc> --reason "<vérifié contre quoi>"';

/** Le document nommé : chemin depuis la racine du dépôt ou depuis le dossier courant ; deux documents différents se départagent par la personne. */
function trouver(c: EarlyCtx, nom: string, etat: EtatDocs): string {
  const ici = relative(c.root, resolve(c.io.cwd, nom)).replaceAll('\\', '/');
  const racine = relative(c.root, resolve(c.root, nom)).replaceAll('\\', '/');
  const vus = [...new Set([racine, ici])].filter((d) => etat.documents.includes(d));
  if (vus.length > 1) throw new RafError(`docs confirm : « ${nom} » désigne ${vus.join(' et ')} — donner le chemin absolu`);
  if (vus.length === 0) throw new RafError(`docs confirm : ${nom} n'est pas un document suivi de docs.release (cadence.yaml) ; ceux qui le sont : ${etat.documents.join(', ')}`);
  return vus[0]!;
}

/**
 * Les fichiers modifiés ou neufs de l'arbre de travail, chemins depuis la racine ; un renommage y met ses deux noms. Ce qu'une version préparée y a écrit
 * (le numéro de version) ne compte pas : `cadence release --suite` conseille cette commande avant le commit de version.
 */
const nonCommites = (root: string): string[] => {
  const lu = (f: string) => (existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : null);
  return git(root, ['status', '--porcelain', '-z', '-uall', '--no-renames']).split('\0').filter(Boolean).map((l) => l.slice(3))
    .filter((f) => !isReleaseChange(f, () => fileAt(root, 'HEAD', f), () => lu(f)));
};

function confirmer(c: EarlyCtx, nom: string): number {
  const autre = Object.keys(c.values).find((o) => o !== 'reason');
  if (autre) throw new RafError(`docs confirm : --${autre} ne va pas avec cette commande (${USAGE})`);
  const raison = c.values.reason;
  if (raisonVide(raison)) throw new RafError(`docs confirm : --reason dit contre quoi le document a été vérifié, avec tes mots (${USAGE})`);
  const config = join(c.root, 'cadence.yaml');
  const rules = existsSync(config) ? readDocsConfig(config).release : undefined;
  if (!rules) throw new RafError('docs confirm : cadence.yaml n\'a pas de clé docs.release, aucun document n\'est contrôlé avant une version');
  const etat = etatDocs(c.root, rules);
  const document = trouver(c, nom, etat);
  const sales = nonCommites(c.root).filter((f) => f === document || etat.estSource(document, f));
  if (sales.length) throw new RafError(`docs confirm : ${sales.join(', ')} pas encore commité — la confirmation porte sur un commit ; commiter d'abord, puis confirmer`);
  if (!etat.perimes.some((p) => p.document === document)) {
    c.io.out(`docs confirm : ${document} est à jour (${etat.tag ? `depuis ${etat.tag}` : 'aucune version publiée'}), rien à confirmer`);
    return 0;
  }
  const sources = etat.empreinte(document);
  const deja = lireConfirmations(texteConfirmations(c.root)).get(document)?.sources === sources;
  ecrireConfirmation(c.root, document, { sha: etat.sha, sources, date: c.today, reason: raison!.trim() });
  c.io.out(`${document} ${deja ? 'déjà confirmé à ce contenu, raison mise à jour' : 'confirmé'} à ${etat.sha.slice(0, 9)} : ${raison!.trim()} (${DOCS_RELEASE_FILE})`);
  c.io.out(`un nouveau changement de ses sources l'annule ; à commiter pour que cadence release la lise :\n  ${COMMANDE_COMMIT}`);
  return 0;
}

export function cmdDocs(c: EarlyCtx): number {
  const [sous, nom] = c.rest;
  if (sous !== 'confirm' || !nom) throw new RafError(USAGE);
  return confirmer(c, nom);
}
