import { isDay, type Day } from '../dates.js';
import type { ArticleRule } from '../deliver/articles.js';
import type { DocSyncRule } from './docsync.js';
import { isObject, list, readYamlFile } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan.js';

interface DocsConfig {
  /** Paires « chemins modifiés → documents à toucher ». */
  sync: DocSyncRule[];
  /** Articles d'un dépôt voisin rafraîchis à la livraison ; absent : aucun. */
  articles?: ArticleRule[];
  /** Jour à partir duquel (inclus) un lot terminé est audité (les lots en cours le sont toujours). Absent : aucun lot terminé. */
  since?: Day;
}

const DOCS_KEYS = ['sync', 'since', 'articles'];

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
  if (!isObject(d)) throw new RafError(`${file} : docs doit être un objet { sync, since, articles }`);
  for (const k of Object.keys(d)) if (!DOCS_KEYS.includes(k)) throw bad(`${k} inconnu (attendu : ${DOCS_KEYS.join(', ')})`);
  const config: DocsConfig = { sync: [] };
  if (d.since != null) {
    if (!isDay(d.since)) throw bad(`since « ${String(d.since)} » n'est pas une date AAAA-MM-JJ`);
    config.since = d.since;
  }
  if (d.sync != null) {
    if (!Array.isArray(d.sync)) throw bad('sync doit être une liste de { paths, docs }');
    d.sync.forEach((r: unknown, i: number) => {
      if (!isObject(r)) throw bad(`sync[${i}] doit être un objet { paths, docs }`);
      for (const k of Object.keys(r)) if (k !== 'paths' && k !== 'docs') throw bad(`sync[${i}].${k} inconnu (attendu : paths, docs)`);
      const entry = (key: 'paths' | 'docs') => {
        const v = list(r[key]);
        if (!v.length || v.some((x) => !x.trim())) throw bad(`sync[${i}].${key} : au moins un chemin non vide attendu`);
        return v.map((x) => x.trim());
      };
      config.sync.push({ paths: entry('paths'), docs: entry('docs') });
    });
  }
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
