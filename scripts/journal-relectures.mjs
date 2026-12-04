// Journal des secondes relectures (L1059) : un fichier JSON Lines de CADENCE_HOME, partagé par tous les projets de la machine.
// Écrit par AJOUT seulement (appendFileSync, O_APPEND : une ligne courte part en un seul write, jamais entrelacée ni écrasée) : deux
// `cadence relecture` lancées au même instant ne perdent aucune entrée, sans verrou ni fichier temporaire. Une relecture y laisse deux
// lignes : son début (`id`, date, dépôt, lot, passe, appel, raison) puis, si le relecteur a été lancé, sa fin (`id`, `ok`, `delai`).
// Module en JavaScript pour qu'un test le joue depuis plusieurs processus à la fois (test/second-relecteur-l1059.test.ts).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Ajoute une ligne (un objet) au journal ; crée son dossier au besoin. */
export function ajouterAuJournal(fichier, ligne) {
  mkdirSync(dirname(fichier), { recursive: true });
  appendFileSync(fichier, `${JSON.stringify(ligne)}\n`);
}

/**
 * Les relectures du journal, dans l'ordre d'écriture, chaque début fusionné avec sa fin (même `id`). Une ligne illisible (écriture coupée par un
 * arrêt brutal) est sautée : le plafond ne bloque jamais sur un fichier abîmé. Absent : aucune relecture.
 */
export function lireJournal(fichier) {
  if (!existsSync(fichier)) return [];
  const debuts = new Map();
  for (const l of readFileSync(fichier, 'utf8').split('\n').map(ligneLue).filter(Boolean)) {
    const d = debuts.get(l.id);
    if (!l.fin) debuts.set(l.id, l);
    else if (d) debuts.set(l.id, { ...d, ok: l.ok, ...(l.delai ? { delai: true } : {}) });
  }
  return [...debuts.values()];
}

/** Une ligne du journal lue, null si elle est illisible ou sans `id`. */
function ligneLue(texte) {
  try {
    const l = JSON.parse(texte);
    return l && typeof l === 'object' && typeof l.id === 'string' ? l : null;
  } catch { return null; }
}
