// L938 (D-45, piste 3) : où grossit le contexte d'une session de cadence run. Lu du flux stream-json de la session (v2/src/session/claude.ts, `lire`),
// gardé dans les jetons de chaque passe (`passes[].jetons.contexte`, à côté des compteurs de L820), agrégé par scripts/contexte-runs.mjs.
// JavaScript sans dépendance, comme scripts/jetons-session.mjs : v2 l'importe hors de son rootDir.

/** Au-delà de ce contexte, un appel compte parmi les « gros » appels (le bilan d'usage du 27-11 en comptait 14 %). */
export const GROS_APPEL = 200_000;
const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const evenement = (l) => {
  try { return JSON.parse(l); } catch { return null; }
};
const blocs = (e) => (Array.isArray(e?.message?.content) ? e.message.content : []);
const principal = (e) => e.parent_tool_use_id == null; // le fil de la session, sans ses sous-agents (leur contexte est le leur)

/** Une commande de porte jouée par la session (tests, build, typage, lint) : ses sorties sont la première cause suspectée de grossissement. */
const PORTE = [/\b(vitest|jest|pytest|tsc|eslint|qualite|mocha|gradle|mvn)\b/, /\b(npm (run )?(test|build|lint|qualite)|playwright test)\b/,
  /\b(cargo (test|build)|go test|dotnet (test|build))\b/];
const estPorte = (commande) => PORTE.some((r) => r.test(commande));
const texteDe = (v) => String(v ?? '');
const ECRITURE = (i) => ({ source: 'écritures', quoi: texteDe(i.file_path ?? i.notebook_path) });
const RECHERCHE = (i) => ({ source: 'recherche', quoi: texteDe(i.pattern) });
const AGENT = (i) => ({ source: 'agents', quoi: texteDe(i.subagent_type ?? i.description) });
/** Chaque outil : la source de son résultat, et ce qui le nomme (commande, fichier, agent). */
const SOURCES = {
  Bash: (i) => ({ source: estPorte(texteDe(i.command)) ? 'porte (tests, build)' : 'bash', quoi: texteDe(i.command).slice(0, 120) }),
  Read: (i) => ({ source: i.offset == null && i.limit == null ? 'lecture entière' : 'lecture partielle', quoi: texteDe(i.file_path) }),
  Agent: AGENT, Task: AGENT, Grep: RECHERCHE, Glob: RECHERCHE, Edit: ECRITURE, Write: ECRITURE, MultiEdit: ECRITURE, NotebookEdit: ECRITURE,
};
/** La source d'un résultat d'outil (l'appel `tool_use` qui l'a demandé ; inconnu : « autres outils »). */
function source(outil) {
  const lire = Object.hasOwn(SOURCES, outil?.name) ? SOURCES[outil.name] : null;
  return lire ? lire(outil.input ?? {}) : { source: 'autres outils', quoi: texteDe(outil?.name ?? '?') };
}
const taille = (c) => (typeof c === 'string' ? c.length : Array.isArray(c) ? c.reduce((s, x) => s + (typeof x?.text === 'string' ? x.text.length : 0), 0) : 0);

/**
 * Le contexte d'une session : pour chaque appel du fil principal (un message d'assistant, une fois par id : un message arrive en un événement par bloc,
 * même `usage`), entrée + lecture du cache + écriture du cache ; `appels`, `moyen`, `max`, `au_dela_200k` ; `compactages`, les compactages faits
 * pendant la session ; `sources`, les caractères que chaque sorte de résultat d'outil a ajoutés au fil ; `plus_gros`, les trois plus gros résultats.
 * undefined sans aucun appel chiffré (flux sans `usage`) : un contexte inconnu n'est jamais 0.
 */
export function contexteDeSession(stdout) {
  const l = { appels: new Map(), outils: new Map(), sources: {}, resultats: [], compactages: 0 };
  for (const e of String(stdout ?? '').split('\n').map(evenement)) if (e && typeof e === 'object') lireEvenement(e, l);
  const v = [...l.appels.values()];
  if (!v.length) return undefined;
  const moyen = Math.round(v.reduce((s, x) => s + x, 0) / v.length);
  const gros = l.resultats.sort((a, b) => b.caracteres - a.caracteres).slice(0, 3);
  return { appels: v.length, moyen, max: Math.max(...v), au_dela_200k: v.filter((x) => x > GROS_APPEL).length,
    compactages: l.compactages, sources: l.sources, plus_gros: gros };
}

/** Un événement du flux : un compactage, un appel du fil principal (ses outils notés), ou les résultats d'outils qu'il reçoit. */
function lireEvenement(e, l) {
  if (e.type === 'system' && e.subtype === 'compact_boundary') l.compactages++;
  if (!principal(e)) return;
  if (e.type === 'assistant' && e.message) {
    for (const b of blocs(e)) if (b?.type === 'tool_use' && typeof b.id === 'string') l.outils.set(b.id, b);
    const u = e.message.usage;
    if (u) l.appels.set(e.message.id ?? `#${l.appels.size}`, n(u.input_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens));
  }
  if (e.type !== 'user') return;
  for (const b of blocs(e).filter((x) => x?.type === 'tool_result')) {
    const s = source(l.outils.get(b.tool_use_id)), c = taille(b.content);
    l.sources[s.source] = (l.sources[s.source] ?? 0) + c;
    l.resultats.push({ ...s, caracteres: c });
  }
}
