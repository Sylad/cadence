

/**
 * Les notes que le programme écrit lui-même, reconnues à leur préfixe (précédé de `[Lnn/tn] ` quand la note est posée
 * sur une sous-tâche, `plan.note`) : une hypothèse de fiche (`hypothesisNote`, spec.ts : un choix que personne n'a
 * validé), un mineur de revue (`noteMinors`, cycle.ts), un titre remplacé (plan.ts : l'ancien titre, périmé), une
 * remise en attente (plan.ts) ou un abandon (cli.ts `drop --reason`). Elles citent souvent l'utilisateur ou le lead
 * sans porter aucune décision de l'humain.
 */
const PROGRAM_NOTE = /^(\[[^\]\n]{1,40}\] )?(Hypothèses \(fiche |Revue de [^\n]{1,60}? — mineur : |titre remplacé : |remis en attente(\s*:|$)|abandonné : )/;

/** Une note que le programme écrit (`PROGRAM_NOTE`) ou posée sur une sous-tâche (`[L5/T2] …`) : ce n'est pas le lead qui l'a écrite sur le lot. */
export const isProgramNote = (text: string): boolean => PROGRAM_NOTE.test(text) || /^\[[^\]\n]{1,40}\] /.test(text);
