---
title: "Salle des machines : une porte rouge en cours de correction n'est plus affichée « fait »"
date: 2026-12-18
created: 2026-12-18T17:42+01:00
lots: [L1259]
captures:
  - { file: captures/l1259-porte-rouge-en-correction.png, alt: "« À bord » d'un run de démonstration, atlas-maritime:E-GL3.3 : la case Session est verte, sa barre rayée défile, « ● en cours · 14 min » ; la case Porte est rouge, barre rouge, « ✕ rouge · correction en cours » ; la case Lead est en attente." }
---
Quand la porte d'un run est rouge et que sa session la corrige, « À bord » montre la case **Porte** en rouge avec `✕ rouge · correction en cours`. Avant, elle s'affichait `✓ fait` avec une barre pleine. Seule la case **Session** est animée : c'est l'étape en cours.

- Quand la porte rejoue, elle redevient l'étape en cours, animée. La session est alors faite.
- Si la correction s'arrête (session en échec, processus arrêté) ou attend (question posée, quota), la porte dit `✕ rouge · à rejouer`.
- Une porte rejouée verte reste `✓ fait`, comme la revue qui la suit.
