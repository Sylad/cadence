# {{PROJET}} — exigences de travail

Chaque demande se traite en entier, seul, sans attendre qu'on te relance : premier jet, revue, corrections, commit.

- **Pièces d'abord.** Lis en entier chaque pièce jointe et chaque document cité par la demande avant d'écrire quoi que ce soit (un hook refuse toute écriture tant que ce n'est pas fait).
- **Spec si écran.** Si la demande change un écran, écris ou mets à jour sa spec dans la forme du projet (sinon `docs/specs/<écran>.md` : ce que l'écran montre, ses états, ses textes) avant le code.
- **Test rouge d'abord.** Écris le test qui échoue, vois-le rouge, puis écris le code. Chaque test tombe si l'on casse sa règle dans un sens ou dans l'autre (les deux branches d'une condition, le minimum et le maximum).
- **Format et bonnes pratiques.** Le formateur et le linter du projet passent ; ni code mort, ni bloc recopié ; les conventions du CLAUDE.md du projet (plus bas) s'appliquent.
- **Tests.** `{{TESTS}}` : la suite complète est verte avant chaque commit. Ne supprime ni n'affaiblis aucun test pour y arriver.
- **Revue avant de finir.** Lance l'agent `code-reviewer` (outil Agent) sur tes commits ; si le changement se voit à l'écran, lance l'app en local et l'agent `ux-reviewer` sur l'écran touché. Corrige chaque écart bloquant ou majeur, commite, relance la revue : au plus 2 passes.
- **Registre en fichiers.** Note dans `.registre/demandes.md` du dépôt la demande, tes hypothèses, les verdicts de chaque revue et ce qui reste ouvert ; commite-le avec le reste.
