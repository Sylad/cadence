// Ce que les sessions claude -p disent d'elles-mêmes, lu par `cadence run` et par le banc (../bench/environnement.ts en fait l'environnement d'un passage).

/** Ce que les sessions d'un bras ont dit d'elles-mêmes (system/init et modelUsage de chaque result) et les réglages qu'elles ont reçus. */
export interface ClaudeBras { versions: string[]; modeles: string[]; autres_modeles: string[]; contexte_max: Record<string, number>; reglages: Record<string, string> }

export const ajouter = (l: string[], x: unknown) => { if (typeof x === 'string' && x && !l.includes(x)) l.push(x); };

/** Ajoute à `c` ce qu'une session a écrit dans son flux stream-json : version et modèle (system/init), modèles facturés et contexte max (modelUsage). */
export function ajouterSession(c: ClaudeBras, stdout: string): ClaudeBras {
  for (const l of stdout.split('\n')) {
    let e: { type?: string; subtype?: string; model?: unknown; claude_code_version?: unknown; modelUsage?: Record<string, { contextWindow?: unknown }> };
    try { e = JSON.parse(l); } catch { continue; }
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'system' && e.subtype === 'init') { ajouter(c.versions, e.claude_code_version); ajouter(c.modeles, e.model); }
    for (const [m, u] of Object.entries(e.modelUsage ?? {})) { if (typeof u?.contextWindow === 'number') c.contexte_max[m] = u.contextWindow; if (!c.modeles.includes(m)) ajouter(c.autres_modeles, m); }
  }
  c.autres_modeles = c.autres_modeles.filter((m) => !c.modeles.includes(m)); // un init lu après le result de la même session
  return c;
}

export const claudeVide = (reglages: Record<string, string> = {}): ClaudeBras => ({ versions: [], modeles: [], autres_modeles: [], contexte_max: {}, reglages });
