# Connaissances du projet
- Les refus du hook pre-push sont préfixés « raf: » (src/cli/gates.ts:275) : un faux hook de test sans ce préfixe masque toute lecture ancrée en début de ligne (revue L1149, 12-12).
