## Règles de travail (posées par cadence init)

- **Besoin d'abord, mécanisme ensuite.** L'humain donne le besoin ; l'agent choisit le mécanisme dans l'ordre de fiabilité :
  test, hook, règle, skill, mémoire, agent. Chaque mécanisme dit son coût et sa mesure ; un mécanisme sans gain mesuré est retiré.
- **Registre des demandes.** Chaque demande de l'humain entre tout de suite au registre, texte mot pour mot :
  `raf demande new "<texte>"`. Les demandes ouvertes se lisent en début de travail (`raf demande`). Avant de dire « fini »,
  la demande passe à `livrée` avec sa preuve : `raf demande D-<n> etat livrée "<preuve>"`.
- **Temporaires hors du dépôt.** Captures, exports et dumps vont dans `tmp/` (ignoré par git), jamais à la racine ni dans un
  dossier suivi.
- **CLAUDE.md mince.** Ce fichier ne garde que le transverse : il est relu à chaque tour de chaque session. Le reste va dans
  `docs/` ou `regles/*.md`, lu au besoin ; sa borne est dans `bounds:` de `cadence.yaml`.
- **Arrêt à heure fixe.** Plus de run neuf après la première échéance de `lead.arret`, plus rien de lancé après la seconde,
  puis clôture (revue, plan, `cadence session close`). La garde `arret` du greffon refuse les lancements jusqu'à `lead.reprise`.
- **Processus.** Lancer un serveur ou une tâche longue dans son propre groupe (`set -m; <commande> > <journal> 2>&1 & echo $!`)
  et l'arrêter d'un seul `kill -- -<numéro>` ; jamais par son nom ni par son port (la garde `processus` le refuse).
