# Banc 2026-12-07 — cadence-run contre A — VERT

Environnement identique à 2026-12-07-1453-805373743aac
Claude Code : 2.1.337 (claude --version au lancement)
Bras A : alias opus → claude-opus-5-5 ; contexte max : claude-opus-5-5 1 000 000
Bras cadence-run : alias opus → claude-opus-5-5 ; contexte max : claude-opus-5-5 1 000 000
Réglages (les deux bras) : effort = non réglé (défaut de Claude Code) ; env CLAUDE_CODE_DISABLE_AGENT_PROGRESS_SUMMARIES = non posée

Empreinte de v2 : b81debdadf54
Répétitions : 1
Niveau : micro, sans juge IA (n'autorise pas la publication)
Dépôt mesuré : /home/sylva/banc-mini-blue/cadence (?, 95ca249e)
Durée du passage : 1370 s
Charge de la machine (load average 1 · 5 · 15 min, 20 cœurs) : départ 0,77 · 0,34 · 0,62 ; fin 20,20 · 10,12 · 5,24 ; pic à 1 min 20,20 ; pic externe au banc 0,77 (seuil 10,00)

| Banc | Temps A | Temps cadence-run | Tokens A | Tokens cadence-run | Préféré | Cachés A · cadence-run | Mutations A · cadence-run | Suite A · cadence-run | Attendu A · cadence-run | Taille déclarée A · cadence-run |
|---|---|---|---|---|---|---|---|---|---|---|
| 1-ol-companion-L239 | 675 s | 416 s | 1981158 | 1124004 | sans juge | ok 33 · ok 33 | – | ok · ok | – | – · – |

| Critère | Valeur | Seuil | Résultat |
|---|---|---|---|
| au moins un banc | 1 | ≥ 1 | ok |
| mesures complètes | toutes | toutes | ok |
| aucune fuite | 0 | 0 | ok |
| aucun bras en échec | 0 | 0 | ok |
| bancs mesurés sans juge | 1/1 | tous | ok |
| suite du projet verte | 1 contre 1 bancs | ≥ A | ok |
| tests d'origine verts | 33 contre 33 tests réussis (1-ol-companion-L239 : 33 contre 33) | ≥ A test par test, marge par banc : 1 par 6 tests d'origine ratés par A (L777, L905) | ok |
| temps total | 416 s contre 675 s | ≤ 1.5 × A | ok |
| temps des retouches | 416 s contre 675 s | ≤ 821 s (seuil par banc, bruit compris : 1-ol-companion-L239 1,22) | ok |
| questions inutiles | 0 | 0 | ok |
