import { isDay, type Day } from '../dates.js';
import type { ArticleRule } from '../deliver/articles.js';
import type { DocSyncRule } from './docsync.js';
import type { DocReleaseRule } from './docs-release.js';
import { isObject, list, readYamlFile } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan.js';

interface DocsConfig {
  /** Paires « chemins modifiés → documents à toucher ». */
  sync: DocSyncRule[];
  /** Documents et sources relus avant une version (L1364) ; absent : la release ne contrôle aucun document. */
  release?: DocReleaseRule[];
  /** Articles d'un dépôt voisin rafraîchis à la livraison ; absent : aucun. */
  articles?: ArticleRule[];
  /** Jour à partir duquel (inclus) un lot terminé est audité (les lots en cours le sont toujours). Absent : aucun lot terminé. */
  since?: Day;
}

const DOCS_KEYS = ['sync', 'since', 'release', 'articles'];

/** `docs.release` : une liste de { doc, from }, chacun un motif ou une liste de motifs ; une faute de frappe laisserait partir un document périmé. */
function lireRelease(v: unknown, bad: (what: string) => RafError): DocReleaseRule[] {
  if (!Array.isArray(v) || v.length === 0) throw bad('release doit être une liste non vide de { doc, from }');
  return v.map((r: unknown, i: number) => {
    if (!isObject(r)) throw bad(`release[${i}] doit être un objet { doc, from }`);
    for (const k of Object.keys(r)) if (k !== 'doc' && k !== 'from') throw bad(`release[${i}].${k} inconnu (attendu : doc, from)`);
    const motifs = (key: 'doc' | 'from') => {
      const l = list(r[key]).map((x) => x.trim());
      if (l.some((x) => !x) || !l.some((x) => !x.startsWith('!'))) throw bad(`release[${i}].${key} : au moins un chemin non vide attendu`);
      return l;
    };
    return { doc: motifs('doc'), from: motifs('from') };
  });
}

/** `docs.sync` : une liste de { paths, docs }. */
function lireSync(v: unknown, bad: (what: string) => RafError): DocSyncRule[] {
  if (!Array.isArray(v)) throw bad('sync doit être une liste de { paths, docs }');
  return v.map((r: unknown, i: number) => {
    if (!isObject(r)) throw bad(`sync[${i}] doit être un objet { paths, docs }`);
    for (const k of Object.keys(r)) if (k !== 'paths' && k !== 'docs') throw bad(`sync[${i}].${k} inconnu (attendu : paths, docs)`);
    const entry = (key: 'paths' | 'docs') => {
      const l = list(r[key]);
      if (!l.length || l.some((x) => !x.trim())) throw bad(`sync[${i}].${key} : au moins un chemin non vide attendu`);
      return l.map((x) => x.trim());
    };
    return { paths: entry('paths'), docs: entry('docs') };
  });
}

/** Clé `docs:` de cadence.yaml : `docs.sync`, la documentation qui doit suivre le code. */
export function readDocsConfig(file: string): DocsConfig {
  const none: DocsConfig = { sync: [] };
  const raw = readYamlFile(file);
  if ((raw as { describedBy?: unknown } | null)?.describedBy != null) {
    throw new RafError(`${file} : describedBy n'existe plus (L308) : les documents hors dépôt se déclarent dans docs.articles, { repo, file } relatif au projet`);
  }
  const d = (raw as { docs?: unknown } | null)?.docs;
  if (d == null) return none;
  const bad = (what: string) => new RafError(`${file} : docs.${what}`);
  if (!isObject(d)) throw new RafError(`${file} : docs doit être un objet { sync, since, release, articles }`);
  for (const k of Object.keys(d)) if (!DOCS_KEYS.includes(k)) throw bad(`${k} inconnu (attendu : ${DOCS_KEYS.join(', ')})`);
  const config: DocsConfig = { sync: [] };
  if (d.since != null) {
    if (!isDay(d.since)) throw bad(`since « ${String(d.since)} » n'est pas une date AAAA-MM-JJ`);
    config.since = d.since;
  }
  if (d.sync != null) config.sync = lireSync(d.sync, bad);
  if (d.release !== undefined) config.release = lireRelease(d.release, bad);
  if (d.articles != null) {
    if (!Array.isArray(d.articles)) throw bad('articles doit être une liste de { repo, file }');
    config.articles = d.articles.map((r: unknown, i: number) => {
      if (!isObject(r)) throw bad(`articles[${i}] doit être un objet { repo, file }`);
      for (const k of Object.keys(r)) if (!['repo', 'file', 'name'].includes(k)) throw bad(`articles[${i}].${k} inconnu (attendu : repo, file, name)`);
      const text = (key: 'repo' | 'file' | 'name') => {
        const v = r[key];
        if (typeof v !== 'string' || !v.trim()) throw bad(`articles[${i}].${key} : texte non vide attendu`);
        return v.trim();
      };
      return { repo: text('repo'), file: text('file'), ...(r.name != null ? { name: text('name') } : {}) };
    });
  }
  return config;
}
