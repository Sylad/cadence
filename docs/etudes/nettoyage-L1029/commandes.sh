#!/usr/bin/env bash
# Mentions de chaque commande (L1029) : messages de commit, appelants du paquet (skills, agents, hooks, gabarits, mod, CI),
# cadence 2 (v2/src), pages de référence (README, docs/*.md) et plan. Des mentions, pas des appels : les journaux d'usage sont hors du dépôt.
LOG=$(mktemp); git log --format='%s%n%b' > "$LOG"
printf "commande\tcommits\tappelants\tv2/src\tdocs\tplan\n"
for c in lead suivant config corrections perf inspect cost ref release migrate claude-hook spec session attente demande init add start done drop archive status todo note did title uses plan import move public apres screen estimate visible ux review commits show list export events now quickwins ignore docs-ok check gantt hook deliver verify eval skills local news run sondes analyse ecriture vitesse orchestrate; do
  re="(cadence|raf)( raf)? $c\b"
  printf "%s\t%s\t%s\t%s\t%s\t%s\n" "$c" "$(grep -cE "$re" "$LOG")" \
    "$(git grep -hE "$re" -- skills agents hooks templates plugins .github | wc -l)" \
    "$(git grep -hE "['\"\`]$c['\"\`]|$re" -- v2/src | wc -l)" \
    "$(git grep -hE "$re" -- README.md 'docs/*.md' ':!docs/whats-new.md' | wc -l)" \
    "$(grep -cE "$re" .cadence/raf.yaml)"
done
rm -f "$LOG"
