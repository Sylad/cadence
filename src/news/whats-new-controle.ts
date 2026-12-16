/**
 * L1106 : les formes de docs/whats-new.md que `cadence release` écrit elle-même (src/news/whats-new-forms.ts) sont contrôlées dans le clone du
 * commit de version, avant le rejeu de la CI : leurs liens (scripts/check-links.mjs, le contrôle de la CI de cadence) et les mentions de
 * l'ancien emplacement du plan (ce que planMigration relèverait, R7 de migrate dans cadence). Le 08-12, la 3.1.0 a été refusée dans son clone
 * pour ces deux défauts, après cinq minutes de CI rejouée ; les formes ont été écrites à la main (1476d5e2).
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { liensCasses } from '../../scripts/check-links.mjs';
import { mentionsPlanHerite } from '../migrate/migrate.js';
import { RafError } from '../plan/plan.js';
import { draftWhatsNew, LONG_PARAGRAPH, type WhatsNewDraft } from './whats-new-forms.js';

const WHATS_NEW = 'docs/whats-new.md';

/** Une forme écrite par la commande : son nom (celui de `written`) et sa ligne dans le brouillon. */
interface FormeEcrite { nom: string; texte: string }

/** Les lignes que le brouillon a écrites pour `version`, avec leur nom ; aucune quand la commande n'en écrit pas. */
export function formesEcrites(draft: WhatsNewDraft, version: string): FormeEcrite[] {
  const lignes = draft.text.split('\n');
  const de = (nom: string, test: (l: string) => boolean): FormeEcrite[] => {
    if (!draft.written.includes(nom)) return [];
    const texte = lignes.find(test);
    return texte === undefined ? [] : [{ nom, texte }];
  };
  return [
    ...de('ligne de « In two lines »', (l) => l.startsWith(`- **${version}**`)),
    ...de('paragraphe long', (l) => LONG_PARAGRAPH.exec(l)?.[1] === version),
  ];
}

/** Les défauts des formes écrites, lues comme docs/whats-new.md de `racine` (le clone) : liens cassés, mentions du plan hérité. Une phrase chacun. */
export function defautsDesFormes(racine: string, formes: FormeEcrite[]): string[] {
  return formes.flatMap(({ nom, texte }) => [
    ...liensCasses(racine, WHATS_NEW, texte).map((e) => `${nom} : lien cassé — ${e.replace(`${WHATS_NEW} : `, '')}`),
    ...mentionsPlanHerite(racine, WHATS_NEW, texte).map((m) => `${nom} : ancien emplacement du plan (cadence migrate le relèverait) — ${m.replace(/^ligne \d+ : /, '')}`),
  ]);
}

const reel = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

/** `dossier` est `racine` ou un dossier dessous (liens symboliques résolus). */
const dansLeDepot = (racine: string, dossier: string): boolean => {
  const rel = relative(reel(racine), reel(dossier));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/**
 * Le brouillon complet posé hors du dépôt `racine`, pour que le lead parte de lui : dans le dossier temporaire, sinon (absent, ou dans le dépôt :
 * TMPDIR=<dépôt>/tmp, revue L1106) dans le dossier personnel ; null quand aucun ne convient (le refus le dit alors, sans nommer de fichier).
 */
function poserBrouillon(racine: string, texte: string, version: string): string | null {
  for (const dossier of [tmpdir(), homedir()]) {
    if (dansLeDepot(racine, dossier)) continue;
    try {
      const fichier = join(mkdtempSync(join(dossier, `cadence-whats-new-${version}-`)), 'whats-new.md');
      writeFileSync(fichier, texte);
      return fichier;
    } catch {
      // le suivant
    }
  }
  return null;
}

/**
 * Le contrôle joué dans le clone : rien quand les formes écrites sont saines ; sinon un refus, avant la CI et avant tout écrit dans le dépôt, qui
 * nomme chaque défaut et le brouillon posé hors du dépôt. Les formes se corrigent à la main dans docs/whats-new.md : la commande relancée ne
 * réécrit jamais une forme présente.
 */
export function controleDesFormes(draft: WhatsNewDraft, version: string, racine: string): ((clone: string) => void) | undefined {
  const formes = formesEcrites(draft, version);
  if (formes.length === 0) return undefined;
  return (clone) => {
    const defauts = defautsDesFormes(clone, formes);
    if (defauts.length === 0) return;
    const brouillon = poserBrouillon(racine, draft.text, version);
    const ou = brouillon
      ? `le brouillon complet est dans ${brouillon} : le recopier dans ${WHATS_NEW}, y corriger ces passages, commiter, puis relancer la commande`
      : `le brouillon n'a pas pu être posé hors du dépôt : écrire ces formes à la main dans ${WHATS_NEW}, commiter, puis relancer la commande`;
    throw new RafError(`release : ${WHATS_NEW} : ${defauts.length} défaut${defauts.length > 1 ? 's' : ''} dans les formes de ${version} tirées du CHANGELOG, `
      + `vus avant le rejeu de la CI ; rien n'est écrit dans le dépôt\n${defauts.map((d) => `  ${d}`).join('\n')}\n  ${ou} (une forme présente n'est jamais réécrite)`);
  };
}

/** docs/whats-new.md tel que le commit de version le portera ; `lu`, le fichier sur lequel le brouillon a été tiré. */
interface BrouillonWhatsNew { draft: WhatsNewDraft | null; lu: string; ciWrites: Map<string, string>; copies: string[] }

/**
 * Le brouillon de docs/whats-new.md, les formes absentes de la version écrites depuis la section de version ; la CI rejouée reçoit ce texte quand
 * la commande en écrit, sinon la copie de l'arbre de travail.
 */
export function brouillonWhatsNew(root: string, p: { version: string; body: string; writes: Map<string, string> }): BrouillonWhatsNew {
  const path = join(root, WHATS_NEW);
  if (!existsSync(path)) return { draft: null, lu: '', ciWrites: p.writes, copies: [] };
  const lu = readFileSync(path, 'utf8');
  const draft = draftWhatsNew(lu, p.version, p.body);
  if (draft.written.length === 0) return { draft, lu, ciWrites: p.writes, copies: [WHATS_NEW] };
  return { draft, lu, ciWrites: new Map([...p.writes, [WHATS_NEW, draft.text]]), copies: [] };
}

/** Ce que l'écriture des formes a trouvé : le texte que le commit de version portera (null : fichier supprimé), et s'il a changé depuis la lecture. */
interface FormesEcrites { texte: string | null; change: boolean }

/**
 * Écrit les formes tirées des entrées (hors --dry-run) et le dit ; rend le texte que le commit de version portera. Quand docs/whats-new.md a changé
 * depuis la lecture qui a tiré les formes (une correction à la main pendant la CI rejouée, L1106) — formes écrites par la commande ou non (revue
 * L1106 : une suppression des formes présentes se voit aussi) — rien n'est écrit, la modification est gardée et rendue, telle que le disque la
 * porte ; les formes tirées sont posées hors du dépôt quand la commande en écrivait.
 */
export function ecrireFormes(
  root: string, { draft, lu }: { draft: WhatsNewDraft; lu: string }, version: string, dryRun: boolean, out: (l: string) => void,
): FormesEcrites {
  const path = join(root, WHATS_NEW);
  const actuel = dryRun ? lu : existsSync(path) ? readFileSync(path, 'utf8') : null;
  if (actuel !== lu) {
    out(actuel === null
      ? `  ${WHATS_NEW} supprimé pendant la commande (après sa lecture ; la CI rejouée ne l'a pas vu) : rien n'y est écrit, rien n'est recréé`
      : `  ${WHATS_NEW} modifié pendant la commande (après sa lecture ; la CI rejouée ne l'a pas vu) : rien n'y est écrit, la modification est gardée`);
    if (draft.written.length > 0) {
      const brouillon = poserBrouillon(root, draft.text, version);
      out(brouillon
        ? `  les formes de ${version} tirées des entrées sont dans ${brouillon} : y reprendre ce qui manque`
        : `  les formes de ${version} tirées des entrées n'ont pas pu être posées hors du dépôt : les écrire à la main depuis la section [${version}] du CHANGELOG`);
    }
    return { texte: actuel, change: true };
  }
  if (draft.written.length === 0) return { texte: lu, change: false };
  if (!dryRun) writeFileSync(path, draft.text);
  out(`  ${dryRun ? 'écrirait' : 'écrit'} : ${WHATS_NEW} (${draft.written.join(' et ')} de ${version}, tirés des entrées de [${version}] ; à relire, et réécrire à la main au besoin, avant le commit)`);
  return { texte: draft.text, change: false };
}
