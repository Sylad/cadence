---
title: "Salle des machines : seules les lignes de journal datées comptent dans la journée"
date: 2026-12-11
created: 2026-12-11T20:15+01:00
lots: [L1126]
nocapture: "l'écran ne change pas : une ligne d'heure seule s'affiche au fil comme avant, seule une infobulle sur son heure s'ajoute"
---
Dans un journal lu par la salle des machines, une ligne qui ne porte qu'une heure (`14:26`) n'a pas de date, et la salle ne lui en devine plus. Elle compte dans « Lancés aujourd'hui », « intégrés », « revues », et s'accroche aux étapes d'un run, seulement quand sa date est sûre :

- la date complète est sur la ligne : `2026-12-11 14:26`, ou une heure ISO ;
- ou une ligne de date (`2026-12-11`, seule sur sa ligne) la précède dans la partie lue du fichier, et son heure ne recule pas sous cette ligne de date.

Toute autre ligne d'heure seule reste visible dans le fil de bord, avec son heure ; au survol, l'heure dit « heure sans date dans le journal ». Elle n'entre dans aucun compteur du jour, aucune étape de run, aucune case de « À bord ». C'est le cas d'un journal sans ligne de date, des lignes dont la ligne de date n'est plus dans le dernier mégaoctet lu, et d'une ligne écrite après minuit sous la date de la veille.

Les deux limites annoncées dans l'entrée précédente n'existent plus : une ligne d'hier n'est plus comptée aujourd'hui, et une ligne d'après minuit ne sort plus du fil.

Dans un journal que tu écris toi-même, mets la date complète sur chaque ligne. `docs/salle.md` donne le format.
