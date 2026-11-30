/** Au plus ce nombre de gestes par sortie (une sortie qui répète ses refus ne noie pas le contexte du lead). */
export const MAX_GESTURES = 5;

/** Le geste de l'option inconnue : `cadence --help` liste les commandes et leurs options. */
const HELP_GESTURE = 'cadence --help (la liste des commandes et de leurs options)';

/** Une entrée de la table : le motif du refus dans une ligne, puis la clé du refus distinct (motif et valeurs) et son geste. */
type Refusal = { when: RegExp; gesture: (m: RegExpExecArray) => [key: string, gesture: string] };

/** L853 (retrait des vagues R4) : les refus de `cadence orchestrate` (dépôt tenu, intégration, vague qui tourne, lot déjà dans la vague, budget) et leurs gestes de reprise sont retirés avec les vagues. */
const REFUSALS: Refusal[] = [
  {
    when: /Unknown option(?: '([^']*)')?|option inconnue : (\S+)/,
    gesture: (m) => [`option ${m[1] ?? m[2] ?? ''}`, (m[1] ?? m[2]) ? `l'option ${m[1] ?? m[2]} est inconnue : ${HELP_GESTURE}` : HELP_GESTURE],
  },
];

/**
 * LA table refus → geste (L556), lue par le hook « retour → geste » : chaque ligne de `text` qui porte un refus connu rend son geste exact.
 * Un refus distinct (même motif, mêmes valeurs) compte une fois, dans l'ordre de la sortie, au plus `MAX_GESTURES`.
 */
export function refusalGestures(text: string): string[] {
  const found = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (found.size >= MAX_GESTURES) break;
    for (const { when, gesture } of REFUSALS) {
      const m = when.exec(line);
      if (!m) continue;
      const [key, text] = gesture(m);
      if (!found.has(key)) found.set(key, text);
    }
  }
  return [...found.values()].slice(0, MAX_GESTURES);
}

/** Le geste d'une commande cadence/raf sortie en 137 (le processus a été tué, L556) : la relance en tâche de fond (la reprise d'une vague est retirée, L853). */
export const KILLED_GESTURE = 'le processus a été tué (137) : relancer la même commande en tâche de fond';
