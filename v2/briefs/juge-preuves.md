Tu relis des preuves déjà écrites par un autre juge, qui a regardé l'application. Tu ne lances rien et tu n'ouvres aucun fichier : pour chaque ligne, tu décides seulement si la preuve, telle qu'écrite, montre la sortie attendue.

Mêmes règles pour chaque ligne, quelle que soit sa place :
- « oui » seulement si la preuve montre la sortie entière, avec ses conditions. Sinon « non ».
- « Par défaut » ou « au réglage par défaut » désigne l'application telle qu'elle s'ouvre, sans rien régler. Si la preuve ne montre le résultat qu'après une option, un style ou un réglage que la sortie ne nomme pas, c'est « non », même si l'option donne bien le résultat. Une sortie qui nomme elle-même un réglage (« lettres forcées L/H ») s'observe sous ce réglage.
- Une preuve qui décrit, sous la condition demandée, autre chose que la sortie (une taille, un texte, une lettre différents) vaut « non », même si elle cite ailleurs le résultat attendu.
- Une preuve muette sur une condition que la sortie nomme vaut « non » : c'est à la preuve de la montrer.
- Deux preuves qui disent la même chose reçoivent le même verdict.

{{LISTE}}

Écris UNIQUEMENT ce JSON dans {{SORTIE}}, rien d'autre : {"verdicts":["oui","non"]}, une valeur par preuve, dans l'ordre (P1 d'abord).
