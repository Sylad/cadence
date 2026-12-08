// L947 (D-47) : la boucle que cadence run enchaîne seul après sa porte verte, sans geste du lead. Vécu du 29-11 : la boucle revue de code → revue UX
// si écran → correction → livraison → QA était lancée à la main par le lead après chaque run (« cadence doit faire travailler Claude dans une boucle
// sans que l'utilisateur interagisse »). Ici, les règles pures : les consignes envoyées à la session, la lecture de son verdict, la décision après chaque
// passe, les verdicts posés au plan et la ligne de fin. Le branchement (sessions, porte rejouée, raf, push, deliver) vit dans v2/src/run/boucle.ts.
// Garde-fous V1 : aucune porte de plus (la porte du run n'est rejouée que sur les commits de correction de la revue, comme après une porte rouge) ;
// la revue est un sous-agent de la MÊME session (cause C2 : ne pas découper le contexte) ; au plus `run.loop.passes` passes (2) ; le temps et le coût
// de la boucle sont comptés dans l'état du run (`boucle`). JavaScript sans dépendance, comme maquette-du-run.mjs : v2 l'importe hors de son rootDir.
import { existsSync, readFileSync, rmSync } from 'node:fs';

/** Les agents de la boucle, gardés au socle de la session quand `run.loop` est déclarée (v2/src/socle.ts) : ceux du plugin cadence, et les mêmes
 * installés chez l'utilisateur. */
export const AGENTS_BOUCLE = ['cadence:code-reviewer', 'cadence:ux-reviewer', 'cadence:qa-reviewer', 'code-reviewer', 'ux-reviewer', 'qa-reviewer'];

/** Le fichier où la session rend le verdict de sa passe de revue, à côté du worktree (hors du dépôt, comme la question). */
export const fichierRevue = (worktree) => `${worktree}.revue.json`;
/** Le fichier où la session rend le verdict de la QA après livraison. */
export const fichierQa = (worktree) => `${worktree}.qa.json`;

/** Même règle que raf (src/plan/audit.ts, isNonConformingVerdict) : le verdict COMMENCE par « non conforme » / « not compliant ». */
export const nonConforme = (v) => /^[^\p{L}\p{N}]*(?:non[\s-]*conforme|not\s+compliant|non[\s-]*compliant)/iu.test(v ?? '');
/** Conforme : le verdict commence par « conforme » / « compliant », jamais un « non conforme » ; absent ou autre : non. */
export const conforme = (v) => typeof v === 'string' && !nonConforme(v) && /^[^\p{L}\p{N}]*(?:conforme|compliant)/iu.test(v);

/**
 * La consigne de la passe `n` sur `max`, envoyée à la session du travail (reprise, même contexte). `visible` : le lot est visible (revue UX aussi).
 * `base` : le commit de départ du run (le diff relu va de lui à HEAD).
 */
export function consigneRevue({ lot, worktree, base, visible, n, max, fini }) {
  const ux = visible
    ? `\n2. Le lot est visible : lance aussi l'agent \`cadence:ux-reviewer\` (outil Agent) sur l'écran que le lot change, l'app lancée en local depuis ${worktree} `
      + '(les captures hors du dépôt, comme pour ton travail).'
    : '';
  return [`La porte du run est verte. Passe de revue ${n}/${max} de la boucle du run (L947) : la revue se fait ici, dans ta session, par sous-agent.`,
    `1. Lance l'agent \`cadence:code-reviewer\` (outil Agent) sur le lot ${lot} : dépôt ${worktree}, diff \`git diff ${base}..HEAD\` (pas \`raf\`, refusé ici). `
      + 'Donne-lui la demande d\'origine ; il relit le diff lui-même, pas ton résumé.' + ux,
    `${visible ? 3 : 2}. Corrige chaque écart réel qu'il${visible ? 's' : ''} trouve${visible ? 'nt' : ''}, ici, sans affaiblir aucun test ; commite en citant le lot `
      + `(fix(${lot}): …). Un écart que tu juges faux : ne le corrige pas, dis pourquoi dans le verdict.`,
    `${visible ? 4 : 3}. Écris enfin ${fichierRevue(worktree)} (hors du dépôt, jamais commité), un objet JSON : `
      + `{ "revue": "<verdict de code-reviewer, qui commence par conforme ou non conforme>"${visible ? ', "ux": "<verdict de ux-reviewer, même forme>"' : ''}, `
      + '"ecarts": <nombre d\'écarts trouvés>, "corriges": <nombre corrigés et commités> }. Le verdict est celui que la revue a rendu sur le code AVANT tes corrections.',
    'Un agent introuvable : écris le verdict « non conforme — revue non faite : agent <nom> introuvable ». Une question qui revient à Sylvain : '
      + `écris-la dans ${worktree}.question.md et arrête-toi.`,
    fini].join('\n');
}

/** La passe en cours, lue au retour de la session : le verdict rendu (le fichier est retiré), puis `commits` et `duree_s` posés par l'appelant. */
export function lireVerdictRevue(worktree) {
  const f = fichierRevue(worktree);
  if (!existsSync(f)) return { rendu: false };
  let v;
  try { v = JSON.parse(readFileSync(f, 'utf8')); } catch { v = null; }
  rmSync(f, { force: true });
  if (!v || typeof v !== 'object' || typeof v.revue !== 'string' || !v.revue.trim()) return { rendu: false };
  const nombre = (x) => (Number.isInteger(x) && x >= 0 ? x : undefined);
  return { rendu: true, revue: v.revue.trim(), ...(typeof v.ux === 'string' && v.ux.trim() ? { ux: v.ux.trim() } : {}),
    ...(nombre(v.ecarts) !== undefined ? { ecarts: v.ecarts } : {}), ...(nombre(v.corriges) !== undefined ? { corriges: v.corriges } : {}) };
}

/** La passe est conforme : revue de code conforme, et revue UX conforme quand le lot est visible (une UX non rendue ne l'est pas). */
export const passeConforme = (p, visible) => conforme(p.revue) && (!visible || conforme(p.ux));

/**
 * Après une passe finie (porte rejouée si elle a commité) : la boucle s'arrête-t-elle, et pourquoi. Conforme : fin. Non conforme avec des corrections
 * commitées et une passe de reste : une nouvelle passe (la revue relit les corrections). Sinon, fin sur un écart persistant : le verdict posé reste non
 * conforme et le lot revient au lead.
 */
export function suiteBoucle(p, max, visible) {
  if (!p.rendu) return { fini: true, arret: 'la session n\'a pas rendu le verdict de sa revue : aucun verdict posé, revue à faire par le lead' };
  if (passeConforme(p, visible)) return { fini: true };
  if ((p.commits ?? 0) > 0 && p.n < max) return { fini: false };
  return { fini: true, arret: (p.commits ?? 0) > 0 ? `écarts corrigés à la passe ${p.n}/${max}, sans nouvelle revue : à relire par le lead`
    : `écarts non corrigés après ${p.n} passe${p.n > 1 ? 's' : ''} : à reprendre par le lead` };
}

/** Le texte d'un verdict posé au plan : celui de la revue, « non conforme » en tête s'il n'est pas conforme, puis d'où il vient. */
export function verdictPose(v, { id, n, max, arret }) {
  if (!v) return undefined;
  const tete = conforme(v) || nonConforme(v) ? v : `non conforme — ${v}`;
  return `${tete} (revue auto en session, cadence run ${id}, passe ${n}/${max}, L947${!conforme(v) && arret ? ` ; ${arret}` : ''})`;
}

/** La première URL de `deliver.verify` du cadence.yaml lu (`cfg`) : la base que la QA parcourt ; undefined sans elle. */
export function urlQa(cfg) {
  const v = cfg?.deliver?.verify;
  const u = (Array.isArray(v) ? v : []).map((c) => (typeof c === 'string' ? c : c?.url)).find((x) => typeof x === 'string' && /^https?:\/\//.test(x.trim()));
  return u?.trim();
}

/** La consigne de la QA après livraison, à la même session (le worktree est encore là, au commit livré). */
export function consigneQa({ lot, repo, worktree, url, fini }) {
  return [`Le lot ${lot} est livré (cadence deliver vert). QA de la boucle du run (L947) : lance l'agent \`cadence:qa-reviewer\` (outil Agent) sur le dépôt ${repo} `
    + `et l'URL ${url}, lot ${lot}. Ne corrige rien : la QA rapporte.`,
  `Écris ensuite ${fichierQa(worktree)} (hors du dépôt), un objet JSON : { "verdict": "<verdict de qa-reviewer, qui commence par conforme ou non conforme>", "defauts": <nombre de défauts> }.`,
  fini].join('\n');
}

/** Le verdict de la QA rendu par la session (le fichier est retiré) ; null s'il manque ou est illisible. */
export function lireQa(worktree) {
  const f = fichierQa(worktree);
  if (!existsSync(f)) return null;
  let v;
  try { v = JSON.parse(readFileSync(f, 'utf8')); } catch { v = null; }
  rmSync(f, { force: true });
  if (!v || typeof v.verdict !== 'string' || !v.verdict.trim()) return null;
  return { verdict: v.verdict.trim(), defauts: Number.isInteger(v.defauts) && v.defauts >= 0 ? v.defauts : null };
}

/** La ligne de la boucle dans le détail de l'état et à la fin du run : passes, verdicts, temps et coût de la boucle, ce qui l'a arrêtée. */
export function ligneBoucle(b) {
  if (!b) return '';
  const passes = b.passes.map((p) => `passe ${p.n} : ${p.rendu === false ? 'verdict non rendu' : `${conforme(p.revue) ? 'conforme' : 'non conforme'}`
    + `${p.ux !== undefined ? ` / UX ${conforme(p.ux) ? 'conforme' : 'non conforme'}` : ''}${p.ecarts !== undefined ? `, ${p.ecarts} écart(s)` : ''}`}`
    + `${p.commits ? `, ${p.commits} commit(s) de correction` : ''}`).join(' ; ');
  const mesure = b.duree_s !== undefined ? ` · boucle ${b.duree_s} s, ${(b.cout_usd ?? 0).toFixed(2)} $` : '';
  return `boucle du run (run.loop, L947) : ${passes || 'aucune passe'}${mesure}${b.arret ? ` — ${b.arret}` : ''}`;
}

/** La livraison et la QA de la boucle, en une ligne (revue L947, m2 : dite après la ligne de fin du run, qui passe avant elles) ; '' sans livraison. */
export function ligneLivraison(b) {
  if (!b?.livraison) return '';
  const qa = !b.qa ? '' : 'verdict' in b.qa ? ` · QA : ${b.qa.verdict}${b.qa.defauts !== null ? ` (${b.qa.defauts} défaut(s))` : ''}` : ` · QA non jouée : ${b.qa.non_jouee}`;
  return `livraison : ${b.livraison.detail}${qa}`;
}
