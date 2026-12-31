// cadence run --relire (L1009) : avant de lancer un run, un relecteur sans contexte lit la demande telle que la session la recevrait (texte, lot du plan,
// pièces) et rend deux choses : sa paraphrase, et la liste des décisions que la demande laisse à celui qui code. Idée du modèle « éléphant et poisson
// rouge » : le poisson rouge ne connaît ni le projet ni son historique ; ce qu'il ne comprend pas, la session devra le deviner. Banc /test-tool du 02-12 :
// 4 décisions trouvées en 21 s pour 0,51 $ sur un plan flou. Ni worktree, ni état, ni registre : le lead précise sa demande, puis lance le run.
// Isolé comme le bras vanilla du banc (v2/src/bench/vanilla.ts, que cadence run n'importe pas, L1038) : ni CLAUDE.md, ni hooks, ni greffons, ni MCP, dans
// un dossier vide ; un seul outil, Read, et seulement quand des pièces sont données.
// JavaScript, comme scripts/reponse-fond.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { lotDuPlan } from './nouveautes-du-run.mjs';

/** Clés de suivi du plan, sans intérêt pour comprendre ce qu'il faut faire. */
const SUIVI = ['status', 'review', 'started', 'finished', 'created', 'estimate', 'visible', 'screen', 'spec', 'maquette'];
/** Les coupes du bras vanilla (ISOLATION, SANS_MODS de v2/src/bench/vanilla.ts) : réglages utilisateur, projet et local, CLAUDE.md, commandes, MCP, mods. */
const ISOLATION = ['--setting-sources', '', '--disable-slash-commands', '--strict-mcp-config'];
const SANS_MODS = { CLAUDE_CODE_PLUGIN_DIRS: '' };

/** Le lot du plan tel que le relecteur le lit : titre, notes, précisions et sous-tâches, sans les clés de suivi. Absent du plan : undefined. */
export function lotPourRelecture(repo, lot) {
  const l = lotDuPlan(repo, lot);
  if (!l) return undefined;
  return stringify(Object.fromEntries(Object.entries(l).filter(([k, v]) => !SUIVI.includes(k) && v !== undefined))).trim();
}

/** Le prompt du relecteur : la demande, le lot du plan s'il y en a un, les pièces à lire (chemins absolus), et le format de réponse attendu. */
export function promptRelecture(demande, o = {}) {
  const plan = o.plan ? ` Son entrée au plan, que la personne lira aussi :\n\n\`\`\`yaml\n${o.plan}\n\`\`\`` : ' (absent du plan du dépôt : la personne ne trouvera rien de plus.)';
  const lot = o.lot ? `\n\nLot du plan : ${o.lot}.${plan}` : '';
  const pieces = o.pieces?.length ? `\n\nPièces jointes, à lire en entier avec Read (seuls fichiers que tu peux lire) :\n${o.pieces.map((p) => `- ${p}`).join('\n')}` : '';
  return `Tu relis une demande avant qu'elle soit confiée à une autre personne, qui la codera seule, sans pouvoir poser de question. Tu ne connais ni le projet, ni son code, ni son historique : juge le texte seul.

<demande>
${demande}${lot}${pieces}
</demande>

Rends exactement deux sections, rien d'autre :

## Paraphrase
En 3 à 5 phrases, ce que tu comprends qu'il faut livrer, et à quoi on saura que c'est fini.

## Décisions
Les décisions que la demande laisse à celui qui code : chaque point où deux personnes compétentes, lisant ce texte, feraient des choix différents (comportement, interface, périmètre, cas limites, critère de fin). Une par ligne, numérotée (« 1. … »), avec les options plausibles en quelques mots. Ne compte pas ce que le texte tranche déjà, ni les détails d'implémentation sans effet visible. S'il n'y en a aucune, écris seulement « aucune ».`;
}

/** Les décisions numérotées de la section « Décisions » de la réponse. */
export function decisionsDe(texte) {
  const i = texte.search(/^#+\s*D[ée]cisions\b/im);
  if (i < 0) return [];
  return texte.slice(i).split('\n').slice(1).filter((l) => /^\s*\d+[.)]\s+\S/.test(l)).map((l) => l.trim());
}

/** Arguments de la session du relecteur : isolée, un seul tour, Read seul quand il y a des pièces, aucun outil sinon. */
export const argsRelecture = (prompt, modele, pieces) => ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', modele,
  '--tools', pieces ? 'Read' : '', ...(pieces ? ['--permission-mode', 'bypassPermissions'] : []), ...ISOLATION, '--settings', JSON.stringify({ env: SANS_MODS })];

/**
 * Relit la demande et écrit la réponse du relecteur, puis une ligne de bilan ; 0 une fois la réponse rendue, 1 si la session échoue. `exec` et `lire` :
 * l'exécuteur et la lecture de session de cadence run (v2/src/session/claude.ts) ; `lienHote` : les variables qui lient à la session lanceuse (issue #55).
 */
export function relireBrief(a, { exec, lire, lienHote }) {
  const prompt = promptRelecture(a.demande, { lot: a.lot, plan: lotPourRelecture(a.repo, a.lot), pieces: a.pieces });
  const vide = mkdtempSync(join(tmpdir(), 'cadence-relecture-')); // aucun CLAUDE.md, aucun code à lire autour
  const env = Object.fromEntries(Object.entries(a.env).filter(([k]) => !lienHote.test(k)));
  const debut = Date.now();
  try {
    const r = lire(exec(argsRelecture(prompt, a.modele, a.pieces.length > 0), { cwd: vide, env }));
    const duree = Math.round((Date.now() - debut) / 1000), cout = `${duree} s · ${r.cout.toFixed(2)} $`;
    if (r.echec || !r.resultat.trim()) { a.err(`relecture du brief : échec (${r.echec ?? 'réponse vide'}) · ${cout}`); return 1; }
    a.out(r.resultat.trim());
    const n = decisionsDe(r.resultat).length;
    a.out(`relecture du brief (${a.modele}, sans contexte) : ${n} décision(s) laissée(s) à celui qui code · ${cout}`
      + (n ? ' — précise-les dans la demande avant cadence run, ou dis qu\'elles sont libres' : ''));
    return 0;
  } finally { rmSync(vide, { recursive: true, force: true }); }
}
