#!/usr/bin/env bash
# L1029 : sonde de faisabilité du golden master — usage : bash docs/etudes/nettoyage-L1029/golden-sonde.sh "$PWD" <dossier de sortie>
# Sonde de faisabilité du golden master : joue chaque commande dans un dépôt-fixture neuf, env figé ; sortie par commande.
set -u
REPO=$1; OUT=$2; mkdir -p "$OUT"
F=$(mktemp -d); export HOME=$F/home TZ=UTC LANG=C.UTF-8 RAF_TODAY=2026-12-01 GIT_AUTHOR_DATE='2026-12-01T10:00:00Z' GIT_COMMITTER_DATE='2026-12-01T10:00:00Z' NO_COLOR=1 CI=1
mkdir -p $HOME; cd $F; mkdir projet; cd projet; git init -q -b main; git config user.email t@t; git config user.name T
node $REPO/bin/raf.js init >/dev/null 2>&1; git add -A; git commit -qm "chore: init" 
node $REPO/bin/raf.js add "Premier lot" >/dev/null 2>&1; node $REPO/bin/raf.js add "Second lot" --estimate 0.5 >/dev/null 2>&1; node $REPO/bin/raf.js start L1 >/dev/null 2>&1
git add -A; git commit -qm "feat(L1): travail" 
norm() { sed -E "s#$F#<F>#g; s#$REPO#<REPO>#g; s/[0-9a-f]{7,40}/<sha>/g; s/[0-9]+([.,][0-9]+)? ?(ms|s)\b/<durée>/g"; }
jouer() { local nom=$1; shift; "$@" > "$OUT/$nom.out" 2> "$OUT/$nom.err" < /dev/null; echo $? > "$OUT/$nom.code"; norm < "$OUT/$nom.out" > "$OUT/$nom.o"; norm < "$OUT/$nom.err" > "$OUT/$nom.e"; rm "$OUT/$nom.out" "$OUT/$nom.err"; }
C="node $REPO/bin/cadence.js"; R="node $REPO/bin/raf.js"
jouer aide $C --help
for t in news session deliver verify eval skills lead suivant corrections perf cost inspect spec ref config release local claude-hook migrate sondes analyse ecriture vitesse run orchestrate; do jouer "aide-$t" timeout 60 $C $t --help; done
for c in show list check now gantt export events commits quickwins status plan todo; do jouer "raf-$c" timeout 60 $R $c; done
jouer raf-show-L1 $R show L1
jouer news-list timeout 60 $C news list
jouer news-check timeout 60 $C news check
jouer session-context timeout 60 $C session context
jouer orchestrate $C orchestrate
jouer inconnu $C inexistant
rm -rf "$F"
