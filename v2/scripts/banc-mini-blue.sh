#!/usr/bin/env bash
# Banc de cadence DÉTACHÉ sur mini-blue (L901, D-39 et D-40) : le banc tourne là-bas sur une copie figée de cadence, Big-Blue garde ses
# créneaux et le dépôt de cadence n'est plus tenu pendant un banc (vécu du 26-11 : banc court de 2 h sous la charge de Big-Blue, contre
# 28 min au calme). Modèle : ~/projects/developpeur/scripts/mini-blue-run.sh et mini-blue-recup.sh. Doc : docs/v2/banc.md, « Banc sur mini-blue ».
#
#   banc-mini-blue.sh lance [--depot d] [--commande "<cmd>"] [--sans-construction] [--] <arguments de cadence2 bench…>
#       ex. lance court · lance complet · lance mecanique · lance sequence aether-b68 --repetitions 2 --candidat cadence-run --reference A
#       rend la main tout de suite ; --commande : fumée sans modèle (<cmd> au lieu du banc, BENCH_ROOT posé) ;
#       --sans-construction : ni npm ci ni build de v2 là-bas (tests)
#   banc-mini-blue.sh etat               une ligne par banc lancé : en cours, fini rc=…, retour en échec, interrompu, injoignable ; sa dernière ligne,
#                                        puis chaque ligne « ROUGE — » ou « SAUTÉ — » déjà écrite (⚠, avec le chemin du rapport ; L985)
#                                        et chaque « FUITE — » : processus laissés sous racine/runs, arrêtés là-bas à la fin du banc (L960)
#   banc-mini-blue.sh recup              ramène chaque banc fini dans la racine locale (rapports/, runs/, historique.jsonl à sa date) ; les
#                                        sessions des bras et des juges dans eval/<passage>/transcripts/ (L1084)
#   banc-mini-blue.sh attendre [<job>]   attend la fin des bancs en cours (sondage chaque minute), puis recup ; à lancer en arrière-plan ;
#                                        sort (7) dès qu'un rouge définitif paraît, sans attendre la fin du banc (L985)
#   banc-mini-blue.sh abandonne <job>    renonce au retour d'un banc joué qui ne peut pas être ramené (L1084) : lance redevient libre ;
#                                        ce que le banc a écrit reste sur mini-blue
# Codes : 3 un banc tourne déjà ; 5 mini-blue injoignable, état d'un banc inconnu, envoi impossible, retour reçu incomplet ou coupé pendant
# sa réécriture (recup, L1084) ; 4 retour dû (L1084) : lance, un banc joué dont le retour n'a pas pu s'écrire sur mini-blue (recup d'abord,
# ou abandonne) ; recup et attendre, retour non réécrit là-bas (disque plein, ou la cause dite), ou réception, extraction ou copie impossible ici ;
# 6 attendre : mini-blue injoignable à BANC_MB_ESSAIS sondages de suite (défaut 15). Injoignable n'est jamais pris pour fini.
# 7 attendre : rouge définitif (ligne « ROUGE — » ou « SAUTÉ — » de run.log) : neuf pendant le banc (relancer attendre pour ramener ses
# rapports à la fin : un rouge déjà montré n'arrête plus), ou porté par un banc ramené.
# 8 recup : un autre recup tient le verrou plus de BANC_MB_VERROU_S secondes (défaut 1800 : le suivi d'une réécriture, 900 s, puis la
# réception ; L1084).
# Réécriture d'un retour manquant (recup, 4e revue L1084) : lancée détachée là-bas, comme le banc ; code 5 si elle tient encore son verrou
# après 900 s ou s'est arrêtée sans résultat pendant 30 s. Ces deux délais sont des réglages de mini-blue (BANC_MB_ARCHIVE_S et
# BANC_MB_ARCHIVE_DEPART_S, dans l'environnement du WSL là-bas) : posés ici, ils ne sont pas transmis par ssh.
# Hôte : MINI_BLUE_HOTE, sinon la première ligne de ~/.config/cadence/mini-blue-hote ; aucun défaut (code 2 sans l'un ni l'autre).
#
# Copie figée : le commit HEAD du dépôt (git bundle), jamais l'arbre de travail ; l'empreinte de v2/ est celle de ce commit, et le dépôt
# peut changer dès que `lance` a rendu la main. Ce qui voyage : ce commit, le référentiel du banc (bancs/, sequences/, secrets/ — les tests
# cachés —, bras.yaml, historique.jsonl, rapports/*.json) et un bundle git de chaque `source:` des bancs et séquences, toutes ses refs sauf
# refs/stash (un `git stash -u` y garde les fichiers non suivis, .env compris : revue L901). Aucun identifiant :
# ni ~/.claude, ni ~/.ssh, ni .env ; mini-blue a sa propre session Claude Code. Repli : le banc local, inchangé (cadence2 bench …).
set -euo pipefail

# l'hôte vient de l'utilisateur, jamais du script : cadence sert aussi à d'autres comptes (revue L901)
CONF_HOTE=${XDG_CONFIG_HOME:-$HOME/.config}/cadence/mini-blue-hote
HOTE=${MINI_BLUE_HOTE:-}
if [ -z "$HOTE" ] && [ -f "$CONF_HOTE" ]; then HOTE=$(sed -n '1{s/[[:space:]]//g;p;}' "$CONF_HOTE"); fi
DISTRO=${MINI_BLUE_DISTRO:-Ubuntu-24.04}
TRANSPORT=${BANC_MB_TRANSPORT:-ssh}   # ssh (mini-blue) ou local (tests : même machine, sans ssh)
ICI=$(cd "$(dirname "$0")" && pwd)
RACINE=${BENCH_ROOT:-$HOME/bench-cadence}
JOBS=${BANC_MB_JOBS:-${XDG_CACHE_HOME:-$HOME/.cache}/cadence/banc-mini-blue}
JOBS=${JOBS%/}
VERROU=$JOBS.recup.verrou            # L1084 : à côté du dossier des jobs, qui ne contient que des jobs
COMPLET_DERNIER=$JOBS.complet-dernier # L1084 : dernier job complet qui a dit l'état de complet-refus.txt
PAS=${BANC_MB_PAS:-60}
ESSAIS=${BANC_MB_ESSAIS:-15}
if [ "$TRANSPORT" = local ]; then
  ECH_SCP=${BANC_MB_ECHANGE:?BANC_MB_ECHANGE : dossier d échange du transport local}; ECH_WSL=$ECH_SCP
else
  ECH_SCP=mini-blue-banc   # relatif au profil Windows de l'utilisateur ssh, côté scp
  # le même dossier vu du WSL : C:\Users\<utilisateur de MINI_BLUE_HOTE>, ou MINI_BLUE_ECHANGE_WSL si le profil Windows porte un autre nom
  if [[ $HOTE == *@* ]]; then UTIL_WIN=${HOTE%%@*}; else UTIL_WIN=$USER; fi
  ECH_WSL=${MINI_BLUE_ECHANGE_WSL:-/mnt/c/Users/$UTIL_WIN/mini-blue-banc}
  case ${1:-} in lance|etat|recup|attendre|abandonne)
    [ -n "$HOTE" ] || { echo "banc-mini-blue : hôte inconnu : poser MINI_BLUE_HOTE (utilisateur@hôte) ou l'écrire dans $CONF_HOTE" >&2; exit 2; } ;;
  esac
fi

usage() { awk 'NR >= 5 && /^# Hôte/ { exit } NR >= 5 { sub(/^# ?/, ""); print }' "$0"; exit 2; }

# --- transport : ssh + scp vers le WSL de mini-blue, ou la même machine (tests) ---
# En transport local, « mini-blue injoignable » = dossier d'échange absent : chaque geste rend alors 255, comme ssh.
# Revue L1084 : ServerAliveInterval, un ssh ou un scp dont le réseau tombe sans fermer la connexion rend la main en une minute (255), au lieu
# de pendre et de garder le verrou de recup
SSH_O=(-o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=4)
joignable_local() { [ -d "$ECH_WSL" ] || return 255; }
distant() { # distant <script> <args…> : bash <script> <args…> là-bas (aucun espace dans les arguments : ils traversent cmd.exe)
  # code : celui du script ; 255 ssh en échec (injoignable) ; 127 script absent là-bas (job inconnu de mini-blue)
  if [ "$TRANSPORT" = local ]; then joignable_local && bash "$@"; else ssh -n "${SSH_O[@]}" "$HOTE" "wsl -d $DISTRO -- bash $*" | tr -d '\r'; fi
}
envoyer() { # envoyer <dossier local> <job>
  if [ "$TRANSPORT" = local ]; then joignable_local && mkdir -p "$ECH_WSL/$2" && cp -r "$1/." "$ECH_WSL/$2/"
  else
    ssh -n "${SSH_O[@]}" "$HOTE" "wsl -d $DISTRO -- mkdir -p $ECH_WSL/$2" &&
      scp -q -r "${SSH_O[@]}" "$1/." "$HOTE:$ECH_SCP/$2/"
  fi
}
recevoir() { # recevoir <job> <fichier> <cible locale>
  if [ "$TRANSPORT" = local ]; then joignable_local && cp "$ECH_WSL/$1/$2" "$3"; else scp -q "${SSH_O[@]}" "$HOTE:$ECH_SCP/$1/$2" "$3"; fi
}
detacher() { # le banc vit sans la session qui l'a lancé
  local s="$ECH_WSL/$1/banc-mini-blue-distant.sh" j="$ECH_WSL/$1"
  if [ "$TRANSPORT" = local ]; then setsid nohup bash "$s" lance "$j" </dev/null >/dev/null 2>&1 8>&- 9>&- &
  else # Win32_Process.Create sort wsl.exe de l'objet job de la session ssh (mini-blue-lance.ps1)
    scp -q "${SSH_O[@]}" "$ICI/banc-mini-blue-lance.ps1" "$HOTE:$ECH_SCP/$1/"
    ssh -n "${SSH_O[@]}" "$HOTE" "powershell -NoProfile -ExecutionPolicy Bypass -File $ECH_SCP\\$1\\banc-mini-blue-lance.ps1 $DISTRO $s $j" | tr -d '\r'
  fi
}

# 4e revue L1084 : detacher_archive <job> <jeton> : la réécriture du retour part détachée, comme le banc (lancée dans la session ssh, elle
# mourait avec elle en plein tar). 255 : mini-blue injoignable, rien lancé. Le lanceur est celui que lance a posé dans le job : rien n'est
# envoyé (C: peut être plein).
detacher_archive() {
  local s="$ECH_WSL/$1/banc-mini-blue-distant.sh" j="$ECH_WSL/$1"
  if [ "$TRANSPORT" = local ]; then joignable_local && { setsid nohup bash "$s" archive "$j" "$2" </dev/null >/dev/null 2>&1 8>&- 9>&- & }
  else ssh -n "${SSH_O[@]}" "$HOTE" "powershell -NoProfile -ExecutionPolicy Bypass -File $ECH_SCP\\$1\\banc-mini-blue-lance.ps1 $DISTRO $s $j archive $2" | tr -d '\r'
  fi
}

# empreinte de v2 au commit donné : même calcul que empreinte() de v2/src/bench/cli.ts (arbres v2/src, v2/briefs, puis les lignes ls-tree de
# v2/hooks et de la recette d'écran v2/scripts/ecran.mjs, RECETTE_GIT de cli.ts — revue L1086 : sans elle, lance annonçait le job sous une
# empreinte que ni l'historique ni verifier-publication n'ont). ls-tree rend les chemins triés : v2/hooks avant v2/scripts/ecran.mjs, l'ordre de cli.ts.
empreinte() {
  local d=$1 c=$2 a b h
  a=$(git -C "$d" rev-parse "$c:v2/src") b=$(git -C "$d" rev-parse "$c:v2/briefs") h=$(git -C "$d" ls-tree "$c" v2/hooks v2/scripts/ecran.mjs)
  if [ -n "$h" ]; then printf '%s\n%s\n%s' "$a" "$b" "$h"; else printf '%s\n%s' "$a" "$b"; fi | sha1sum | cut -c1-12
}

# L943 : chemin local d'une source telle qu'écrite dans banc.yaml ou sequence.yaml (~/…, $HOME/…, {{RACINE}}/… ou absolue)
source_ici() {
  local s=$1
  case $s in "~/"*|"~") s=$HOME${s#\~} ;; '$HOME/'*|'$HOME') s=$HOME${s#\$HOME} ;; "{{RACINE}}"*) s=$RACINE${s#\{\{RACINE\}\}} ;; esac
  printf '%s' "$s"
}
# L943 : textes qu'un bras ou un juge lit : demandes et réponses des bancs et des étapes, mesure des juges. Là-bas, la racine du banc y est
# réécrite (banc-mini-blue-distant.sh) ; un autre chemin de ce home (/home/<Big-Blue>/projects/…) arriverait tel quel, introuvable.
# (banc complet du 28-11 : la pièce d'aether-b68 citée en /home/<Big-Blue>/bench-cadence/…, le bras A ne l'a pas trouvée)
textes_lus() {
  local f
  for f in "$RACINE"/bancs/*/demande.md "$RACINE"/bancs/*/reponses.md "$RACINE"/sequences/*/etapes/*/*.md "$RACINE"/secrets/*/mesure.md "$RACINE"/secrets/sequences/*/mesure.md; do
    [ -f "$f" ] && printf '%s\n' "$f"
  done
  return 0
}
# cite_hors_racine <fichier> : 0 si le fichier cite un chemin sous $HOME/ qui n'est pas sous la racine du banc
cite_hors_racine() {
  awk -v h="$HOME/" -v r="${RACINE%/}" '{
    s = $0
    while ((i = index(s, h)) > 0) {
      p = i > 1 ? substr(s, i - 1, 1) : ""; t = substr(s, i); match(t, /^[^[:space:]"'"'"'`()<>,;|&*]+/); c = substr(t, 1, RLENGTH); sub(/[.:!?]+$/, "", c)
      if (p !~ /[A-Za-z0-9._\/~-]/ && c != r && index(c, r "/") != 1) { trouve = 1; exit }
      s = substr(s, i + length(h))
    }
  } END { exit trouve ? 0 : 1 }' "$1"
}
textes_figes() {
  local f
  while read -r f; do [ -n "$f" ] && cite_hors_racine "$f" && printf '%s ' "${f#"$RACINE"/}"; done < <(textes_lus)
  return 0
}
# sources des bancs et séquences, telles qu'écrites (une par ligne, sans doublon), lues comme YAML les lit : entre guillemets (doubles ou
# simples), la valeur va jusqu'au guillemet fermant ; sans guillemets, jusqu'au commentaire de fin de ligne (« # » précédé d'un blanc).
# (revue L943 passe 2 : source: "~/…/maritime-atlas"   # L943 : … des séquences aether-b68, lue avec son commentaire, jamais envoyée)
sources_ecrites() {
  cat "$RACINE"/bancs/*/banc.yaml "$RACINE"/sequences/*/sequence.yaml 2>/dev/null | awk -v sq="'" '/^source:/ {
    s = $0; sub(/^source:[[:space:]]*/, "", s); q = substr(s, 1, 1)
    if (q == "\"" || q == sq) { s = substr(s, 2); i = index(s, q); if (i > 0) s = substr(s, 1, i - 1) }
    else if (q == "#") s = ""
    else sub(/[[:space:]]+#.*$/, "", s)
    sub(/[[:space:]]+$/, "", s)
    if (s != "") print s
  }' | sort -u
}
# L943 : une source relative (à la séquence, ou {{SEQUENCE}}/…) ne se bundle pas d'ici : git la lirait depuis le dossier courant du script
sources_relatives() { sources_ecrites | grep -vE '^(/|~(/|$)|\$HOME(/|$)|\{\{RACINE\}\})' | tr '\n' ' ' || true; }

referentiel() { # chemins relatifs à la racine du banc
  local f
  for f in bancs sequences secrets bras.yaml historique.jsonl; do if [ -e "$RACINE/$f" ]; then echo "$f"; fi; done
  if [ -d "$RACINE/rapports" ]; then (cd "$RACINE" && find rapports -maxdepth 1 -name '*.json'); fi
}

etat_job() { distant "$ECH_WSL/$1/banc-mini-blue-distant.sh" etat "$ECH_WSL/$1"; } # etat=…, derniere=…, puis rouge=… (L985) et fuite=… (L960)
# L985 : montrer_rouges [<base>] : lit des lignes rouge=… (et fuite=…, L960) sur l'entrée, écrit « ⚠ <ligne> », avec le rapport ici quand il a
# été ramené. <base> : là où le retour de ce job a été posé (défaut : la racine ; en conflit de nom, eval/.conflits/<job>, 3e revue L1084)
montrer_rouges() {
  local l f base=${1:-$RACINE}
  while IFS= read -r l; do
    [[ $l == rouge=* || $l == fuite=* ]] || continue; l=${l#*=}
    f=$(grep -oE '/rapports/[^[:space:]]+\.md' <<<"$l" | tail -1) || true
    if [ -n "$f" ] && [ -f "$base$f" ]; then echo "    ⚠ $l (ici : $base$f)"; else echo "    ⚠ $l"; fi
  done
  return 0
}
# base_job <job ramené> : là où son retour a été posé : la racine, ou eval/.conflits/<job> quand rien n'a été fusionné (ligne conflit=)
base_job() { if grep -q '^conflit=' "$JOBS/$1/recupere" 2>/dev/null; then printf '%s' "$RACINE/eval/.conflits/$1"; else printf '%s' "$RACINE"; fi; }
# cause_retour : la cause d'un retour non écrit, lue dans $ETAT (lignes retour-erreur=…) : « : <cause> », ou « (disque plein ?) » sans cause dite
cause_retour() {
  local c; c=$(sed -n 's/^retour-erreur=//p' <<<"$ETAT" | paste -sd';' - | sed 's/;/ ; /g')
  if [ -n "$c" ]; then printf ': %s' "$c"; else printf '(disque plein ?)'; fi
}
# sonde <job> : pose ETAT (etat=… puis derniere=…) ; 0 lu, 2 mini-blue injoignable, 3 job absent là-bas (script introuvable : rc 127)
sonde() {
  local rc=0; ETAT=$(etat_job "$1" 2>/dev/null) || rc=$?
  [ "$rc" != 127 ] || return 3
  [ "$rc" = 0 ] && [ -n "$ETAT" ] || return 2
}
# en_cours <job> : 0 en cours, 1 pas en cours (fini, interrompu, jamais lancé), 2 injoignable (état inconnu : jamais « fini », revue L901),
# 3 absent là-bas (envoi jamais fini, ou dossier d'échange effacé : mini-blue répond, ce n'est pas « injoignable »)
en_cours() { sonde "$1" || return $?; [[ $ETAT == "etat=en cours"* ]]; } # jamais « | grep -q » : sous pipefail, son SIGPIPE rend faux
# oublier <job> : un job local que mini-blue ne connaît pas. Sans envoi fini (marque « envoye ») : retiré ; sinon marqué absent, ignoré ensuite.
oublier() {
  if [ ! -f "$JOBS/$1/envoye" ]; then
    rm -rf "${JOBS:?}/$1"; echo "banc-mini-blue : $1 jamais arrivé sur mini-blue (envoi interrompu) : retiré" >&2
  else
    printf 'rc=absent\nhistorique=0\n' > "$JOBS/$1/recupere"
    echo "banc-mini-blue : $1 absent de mini-blue (dossier d'échange effacé ?) : ignoré, rien à ramener" >&2
  fi
}

lance() {
  local DEPOT COMMANDE= SANS=0
  DEPOT=$(cd "$ICI/../.." && pwd)
  while [ $# -gt 0 ]; do
    case $1 in
      --depot) DEPOT=$(cd "$2" && pwd); shift 2 ;;
      --commande) COMMANDE=$2; shift 2 ;;
      --sans-construction) SANS=1; shift ;;
      --) shift; break ;;
      *) break ;;
    esac
  done
  [ $# -gt 0 ] || [ -n "$COMMANDE" ] || usage
  [ -f "$RACINE/bras.yaml" ] || { echo "banc-mini-blue : $RACINE/bras.yaml absent (racine du banc : BENCH_ROOT)" >&2; exit 2; }
  local figes rel; figes=$(textes_figes); rel=$(sources_relatives)
  [ -z "$figes" ] || { echo "banc-mini-blue : rien envoyé, ces textes citent un chemin de cette machine ($HOME/…) hors de la racine du banc, introuvable sur mini-blue (L943) ;" \
    "écrire {{BANC}}/… (dossier du banc), {{SEQUENCE}}/… (dossier de la séquence) ou {{RACINE}}/… (racine du banc), ou y placer le fichier : $figes" >&2; exit 2; }
  [ -z "$rel" ] || { echo "banc-mini-blue : rien envoyé, source relative, impossible à envoyer vers mini-blue (L943) ; écrire ~/…, \$HOME/…, {{RACINE}}/… ou un absolu : $rel" >&2; exit 2; }
  local j c
  for j in $(ls "$JOBS" 2>/dev/null); do
    [ ! -f "$JOBS/$j/recupere" ] || continue
    c=0; en_cours "$j" || c=$?
    if [ "$c" = 3 ]; then oublier "$j"; continue; fi
    if [ "$c" = 0 ]; then echo "banc-mini-blue : un banc tourne déjà sur mini-blue ($j) : banc-mini-blue.sh etat" >&2; exit 3; fi
    # injoignable : un second banc réinitialiserait la copie sous celui qui tourne peut-être encore
    if [ "$c" = 2 ]; then echo "banc-mini-blue : mini-blue injoignable, état de $j inconnu : rien lancé (banc-mini-blue.sh etat)" >&2; exit 5; fi
    # L1084 : banc joué dont l'archive n'a pas pu s'écrire là-bas ; recup la fait réécrire depuis la racine de mini-blue, qu'un nouveau banc
    # remplacerait. 3e revue : vaut aussi sans fin.txt (« retour en échec ») ; un retour partiel (écrit, marqué) ne refuse rien.
    if grep -qx 'retour=absent' <<<"$ETAT"; then
      local mot=fini; [[ $ETAT != "etat=retour en échec"* ]] || mot=joué
      echo "banc-mini-blue : $j $mot sur mini-blue mais son retour n'a pas pu y être écrit $(cause_retour) : rien lancé ; banc-mini-blue.sh recup d'abord (un nouveau banc remplacerait ce qu'il reste à ramener), ou banc-mini-blue.sh abandonne $j pour y renoncer" >&2; exit 4
    fi
  done
  local SHA EMP JOB L
  SHA=$(git -C "$DEPOT" rev-parse HEAD); EMP=$(empreinte "$DEPOT" "$SHA")
  JOB=$(date +%Y%m%d-%H%M%S)-$EMP-$(printf '%s' "${1:-commande}" | tr -c 'a-zA-Z0-9-' '_')
  L=$JOBS/$JOB
  # tant que l'envoi n'est pas fini, un échec (bundle, mini-blue éteint…) ne laisse aucun job local : sinon il ferait refuser tout lance suivant
  EN_ENVOI=$L   # global : le trap s'exécute après la fin de lance, quand ses variables locales n'existent plus
  trap '[ -z "${EN_ENVOI:-}" ] || [ -f "$EN_ENVOI/envoye" ] || rm -rf "$EN_ENVOI"' EXIT
  mkdir -p "$L/envoi/sources"
  git -C "$DEPOT" bundle create -q "$L/envoi/aller.bundle" HEAD
  # référentiel du banc : ce qu'un passage lit dans sa racine (bancs, séquences, tests cachés, bras, historique et rapports JSON pour le bruit et l'environnement)
  referentiel | tar -czf "$L/envoi/referentiel.tar.gz" -C "$RACINE" --exclude=node_modules --exclude=.git -T -
  # sources des bancs et séquences : un bundle git de chacune (tout l'historique commité, rien d'ignoré par git)
  local n=0 s d
  while read -r s; do
    [ -n "$s" ] || continue
    d=$(source_ici "$s")   # L943 : ~/…, $HOME/… et {{RACINE}}/… résolus ici ; .chemin garde le texte écrit, que resourcer remplace là-bas
    if ! git -C "$d" rev-parse --git-dir >/dev/null 2>&1; then echo "banc-mini-blue : source $s absente ou hors git, ses bancs échoueront là-bas" >&2; continue; fi
    n=$((n + 1)); git -C "$d" bundle create -q "$L/envoi/sources/$n.bundle" --exclude=refs/stash --all; printf '%s' "$s" > "$L/envoi/sources/$n.chemin"
  done < <(sources_ecrites)
  q() { printf '%s=%q\n' "$1" "$2"; }
  {
    q NOM_JOB "$JOB"; q SHA "$SHA"; q EMPREINTE "$EMP"; q DEPOT_BB "$DEPOT"; q RACINE_BB "$RACINE"; q COMMANDE "$COMMANDE"; q SANS_CONSTRUCTION "$SANS"
    q HISTORIQUE_LIGNES "$( [ -f "$RACINE/historique.jsonl" ] && wc -l < "$RACINE/historique.jsonl" || echo 0)"
    q LANCE "$(date -u +%Y-%m-%dT%H:%M:%SZ)"   # L987 : le délai du premier rouge part d'ici, pas du départ du banc là-bas (copie, npm ci, build)
    [ -z "${BANC_MB_BASE:-}" ] || q BASE "$BANC_MB_BASE"
    printf 'BENCH_ARGS=('; for a in "$@"; do printf '%q ' "$a"; done; printf ')\n'
  } > "$L/envoi/args.sh"
  cp "$ICI/banc-mini-blue-distant.sh" "$L/envoi/"
  cp "$L/envoi/args.sh" "$L/args.sh"
  envoyer "$L/envoi" "$JOB" || { echo "banc-mini-blue : mini-blue injoignable, envoi de $JOB impossible : rien lancé" >&2; exit 5; }
  : > "$L/envoye"
  rm -rf "$L/envoi"   # bundles envoyés : rien à garder ici
  # échec ici : le job existe là-bas, « jamais lancé », et ne bloque rien
  detacher "$JOB" >/dev/null || { echo "banc-mini-blue : $JOB envoyé, démarrage impossible (mini-blue injoignable ?) : rien lancé" >&2; exit 5; }
  local k e
  for k in $(seq 1 33); do # le banc a démarré là-bas (pid écrit) avant de rendre la main : attendre ne le prend jamais pour fini
    e=$(etat_job "$JOB" 2>/dev/null | sed -n 1p) || true
    [ -z "$e" ] || [ "$e" = "etat=jamais lancé" ] || break
    if [ "$k" -le 4 ]; then sleep 0.3; else sleep 1; fi   # 30 s en tout ; chaque tour est aussi un ssh : peu de tours courts
  done
  [ -n "$e" ] && [ "$e" != "etat=jamais lancé" ] || { echo "banc-mini-blue : $JOB envoyé mais pas démarré sur mini-blue après 30 s : banc-mini-blue.sh etat" >&2; exit 1; }
  echo "banc-mini-blue : $JOB lancé sur mini-blue (cadence ${SHA:0:8}, empreinte $EMP, $n source(s)) : ${COMMANDE:-cadence2 bench $*}"
  echo "banc-mini-blue : le dépôt est libre ; suivi : banc-mini-blue.sh etat · fin et rapports : banc-mini-blue.sh attendre (en arrière-plan)"
}

etat() {
  local j e
  [ -n "$(ls "$JOBS" 2>/dev/null)" ] || { echo "aucun banc lancé sur mini-blue"; return 0; }
  for j in $(ls "$JOBS"); do
    if [ "$(sed -n 1p "$JOBS/$j/recupere" 2>/dev/null)" = rc=absent ]; then echo "JOB $j etat=absent de mini-blue, ignoré"; continue; fi
    if [ "$(sed -n 1p "$JOBS/$j/recupere" 2>/dev/null)" = rc=abandonné ]; then
      echo "JOB $j etat=abandonné le $(sed -n 's/^abandon=//p' "$JOBS/$j/recupere") : retour non ramené, resté sur mini-blue"; continue
    fi
    if [ -f "$JOBS/$j/recupere" ]; then # déjà ramené : l'état local suffit, sans aller-retour
      echo "JOB $j etat=fini $(sed -n 1p "$JOBS/$j/recupere") recupere=oui"
      echo "    $(sed -n 's/^rapport=//p' "$JOBS/$j/recupere" | head -1)"; montrer_rouges "$(base_job "$j")" < "$JOBS/$j/recupere"
      sed -n 's/^partiel=/    ⚠ retour partiel, copie incomplète sur mini-blue : /p' "$JOBS/$j/recupere"; continue
    fi
    c=0; sonde "$j" || c=$?
    case $c in
      0) echo "JOB $j $(sed -n 1p <<<"$ETAT") recupere=non"; echo "    $(sed -n 2p <<<"$ETAT")"; montrer_rouges <<<"$ETAT"
         if grep -qx 'retour=absent' <<<"$ETAT"; then echo "    ⚠ retour non écrit sur mini-blue $(cause_retour) : banc-mini-blue.sh recup le fait réécrire (L1084)"; fi
         sed -n 's/^partiel=/    ⚠ retour partiel sur mini-blue : /p' <<<"$ETAT" ;;
      3) echo "JOB $j etat=absent de mini-blue (envoi interrompu ou dossier effacé) recupere=non : le prochain lance ou recup l'écarte" ;;
      *) echo "JOB $j etat=injoignable recupere=non" ;;
    esac
  done
}

# inserer_historique <historique local> <lignes venues de mini-blue> : chaque ligne absente est insérée à sa date, pas en fin de fichier.
# La garde de publication (verdict.ts, gardeEnQuatreRegles) lit l'ordre du fichier : un mécanique vert de 10 h 30 rapatrié à 15 h après un
# éclair rouge local de 12 h passerait pour le plus récent (revue L901). Ordre stable : à date égale ou sans date, la ligne reste après.
# Écrit le fichier d'un bloc (fichier temporaire puis mv) et affiche le nombre de lignes ajoutées.
inserer_historique() {
  node -e '
    const fs = require("fs"); const [, h, nv] = process.argv;
    const lignes = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim() !== "") : []);
    const date = (l) => { try { const t = Date.parse(JSON.parse(l).date); return Number.isNaN(t) ? null : t; } catch { return null; } };
    const tout = lignes(h); const vus = new Set(tout); let n = 0;
    for (const l of lignes(nv)) {
      if (vus.has(l)) continue; vus.add(l); n++;
      const d = date(l); let i = tout.length;
      if (d !== null) while (i > 0) { const p = date(tout[i - 1]); if (p === null || p <= d) break; i--; }
      tout.splice(i, 0, l);
    }
    if (n > 0) { fs.writeFileSync(h + ".tmp", tout.map((l) => l + "\n").join("")); fs.renameSync(h + ".tmp", h); }
    process.stdout.write(String(n));
  ' "$1" "$2"
}

# L1084 (revue, Codex) : integrer <extrait> <racine> <conflits> : fusionne rapports/, runs/ et eval/ de l'extrait dans la racine. Chaque fichier
# s'écrit à côté de sa cible (<cible>.part-<pid>) puis mv : une copie interrompue (disque plein, ^C) ne laisse jamais un fichier tronqué à sa
# place. Déjà là et identique : rien ; déjà là et préfixe strict du nouveau (copie tronquée d'avant ce correctif) : remplacé. Déjà là avec un
# autre contenu (autre banc de la même minute et de la même empreinte : même nom de passage) : RIEN n'est fusionné, l'extrait entier va
# sous <conflits>, une ligne conflit=<chemin> par fichier en conflit. Code 4 et le message de l'erreur si une copie échoue (la reprise
# complète sans doublon).
integrer() {
  node -e '
    const fs = require("fs"), p = require("path"); const [, x, racine, conflits] = process.argv;
    const fichiers = [], dossiers = [];
    const parcourir = (rel) => { const a = p.join(x, rel); if (fs.lstatSync(a).isDirectory()) { dossiers.push(rel); for (const e of fs.readdirSync(a).sort()) parcourir(p.join(rel, e)); } else fichiers.push(rel); };
    const etat = (rel, base) => { // absent | egal | prefixe | autre
      const a = p.join(x, rel), b = p.join(base, rel); let sb; try { sb = fs.lstatSync(b); } catch (e) { if (e.code === "ENOENT") return "absent"; throw e; }
      const sa = fs.lstatSync(a);
      if (sa.isSymbolicLink() || sb.isSymbolicLink()) return sa.isSymbolicLink() && sb.isSymbolicLink() && fs.readlinkSync(a) === fs.readlinkSync(b) ? "egal" : "autre";
      if (!sb.isFile()) return "autre";
      const A = fs.readFileSync(a), B = fs.readFileSync(b);
      if (A.equals(B)) return "egal";
      return B.length < A.length && A.subarray(0, B.length).equals(B) ? "prefixe" : "autre";
    };
    const poser = (rel, base) => {
      const a = p.join(x, rel), b = p.join(base, rel), t = `${b}.part-${process.pid}`;
      fs.mkdirSync(p.dirname(b), { recursive: true });
      try { if (fs.lstatSync(a).isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(a), t); else fs.copyFileSync(a, t); fs.renameSync(t, b); }
      catch (e) { fs.rmSync(t, { force: true }); throw e; }
    };
    try {
      for (const z of ["rapports", "runs", "eval"]) if (fs.existsSync(p.join(x, z))) parcourir(z);
      const vus = fichiers.map((f) => [f, etat(f, racine)]), autres = vus.filter(([, e]) => e === "autre").map(([f]) => f);
      const base = autres.length > 0 ? conflits : racine;
      for (const d of dossiers) fs.mkdirSync(p.join(base, d), { recursive: true });
      for (const [f, e] of vus) if (base === conflits ? etat(f, conflits) !== "egal" : e !== "egal") poser(f, base);
      for (const f of autres) process.stdout.write(`conflit=${f}\n`);
    } catch (e) { process.stderr.write(`${e.message}\n`); process.exit(4); }
  ' "$@"
}

# L1084 (revue, Codex : l'ancien refus d'un banc complet, ramené après un banc complet plus récent qui a mesuré, reposait sa trace périmée) :
# refus_a_jour <job> : 0 si aucun banc complet plus récent que ce job n'a déjà dit l'état de complet-refus.txt (noms de job : date d'abord)
refus_a_jour() { local d; d=$(cat "$COMPLET_DERNIER" 2>/dev/null) || d=; [ -z "$d" ] || [ "$1" = "$d" ] || [[ $1 > $d ]]; }
refus_perime() { echo "   trace de refus du banc complet non reprise : un banc complet plus récent ($(cat "$COMPLET_DERNIER")) en a déjà dit l'état (L804)"; }

# echec_ici <job> <cause> : place ou écriture impossible de ce côté (L1084, revue : « No space left on device » n'est plus pris pour une coupure)
# 5e revue : « faire de la place » seulement quand la cause est un disque plein ; toute autre erreur (droits, chemin) est citée telle quelle,
# à corriger : relancer sans rien changer la rejouerait
plein() { grep -qiE 'No space left on device|Disk quota exceeded|ENOSPC|EDQUOT' <<<"$1"; }
echec_ici() {
  local conseil="corriger cette erreur puis relancer"; if plein "$2"; then conseil="faire de la place puis relancer"; fi
  echo "banc-mini-blue : $1 fini, $2 : rien marqué ramené, $conseil banc-mini-blue.sh recup (la reprise complète sans doublon)" >&2; COUPEE=4
}

# ramène un banc fini : rapports, runs et sessions sans rien écraser (integrer), lignes d'historique absentes ajoutées, trace du banc complet
# L1084 : <octets> (ligne retour= de l'état, scripts distants depuis L1084) : le retour existe là-bas ; une réception en échec, tronquée ou
# illisible est alors une coupure, pas « rien à ramener » : le job n'est pas marqué ramené, recup le reprendra (code 5). « absent » : le banc a
# joué mais son archive n'a pas pu s'écrire là-bas (disque plein) : recup demande sa réécriture (banc-mini-blue-distant.sh archive) d'abord.
# 3e revue : la cause de l'échec de la réécriture est celle que dit mini-blue (« disque plein » seulement si c'en est un) ; un retour parti
# sans une copie (partiel.txt) est ramené et dit partiel (⚠, lignes partiel= de recupere) ; en conflit de nom, rapports et sessions sont
# annoncés là où ils sont : eval/.conflits/<job>/.
# Pose COUPEE (0 ramené, 5 coupure, 4 place) et rend 0 : appelée sous if ou ||, la fonction perdrait set -e (un cp en échec passerait pour ramené).
recup_job() { # recup_job <job> <ligne etat=fini … | etat=retour en échec …> <ligne derniere=…> [<octets du retour> | absent]
  local j=$1 T rc f n=0 complet=0 octets=${4:-} nt err sortie c=0 conflits prev l base=$RACINE mot=fini ou jeton aj
  [[ $2 != "etat=retour en échec"* ]] || mot=joué
  ( . "$JOBS/$j/args.sh"; [ -z "$COMMANDE" ] && [ "${BENCH_ARGS[0]:-}" = complet ] ) && complet=1
  if [ "$octets" = absent ]; then
    # 4e revue : la réécriture part détachée (elle survit à la coupure ssh), puis son résultat est suivi ; un job dont le script distant ne
    # sait pas la détacher (lancé avant) n'est pas relancé par son ancien lanceur, qui rejouerait le banc
    if ! grep -qx 'reecriture=detachee' <<<"$ETAT"; then
      echo "banc-mini-blue : $j $mot, retour non écrit sur mini-blue, et ce banc a été lancé par un script qui ne sait pas le réécrire détaché : rien ramené ; y renoncer : banc-mini-blue.sh abandonne $j" >&2
      COUPEE=4; return 0
    fi
    jeton=$(date +%s)-$$
    sortie=$(detacher_archive "$j" "$jeton" 2>&1) || c=$?
    if [ "$c" = 255 ]; then
      echo "banc-mini-blue : $j $mot, mini-blue injoignable au lancement de la réécriture de son retour : rien ramené, relancer banc-mini-blue.sh recup" >&2
      COUPEE=5; return 0
    elif [ "$c" != 0 ]; then
      echo "banc-mini-blue : $j $mot, retour non écrit sur mini-blue et sa réécriture n'a pas pu y être lancée : $(tail -1 <<<"${sortie:-cause non dite (code $c)}") ; rien ramené, relancer banc-mini-blue.sh recup, ou y renoncer : banc-mini-blue.sh abandonne $j" >&2
      COUPEE=4; return 0
    fi
    sortie=$(distant "$ECH_WSL/$j/banc-mini-blue-distant.sh" suivre "$ECH_WSL/$j" "$jeton" 2>&1) || c=$?
    octets=$(sed -n 's/^retour=\([0-9][0-9]*\)$/\1/p' <<<"$sortie" | tail -1)
    if [ "$c" = 255 ]; then # ssh tombé : là-bas, la réécriture, détachée, continue ; la suivante attend son verrou puis la trouve écrite
      echo "banc-mini-blue : $j fini, mini-blue injoignable pendant la réécriture de son retour : rien ramené ; une réécriture déjà partie là-bas finit seule, relancer banc-mini-blue.sh recup (il l'attend, puis ramène)" >&2
      COUPEE=5; return 0
    elif [ "$c" = 76 ]; then
      echo "banc-mini-blue : $j $mot, la réécriture de son retour s'est arrêtée sur mini-blue sans résultat (tuée, ou WSL redémarré) : rien ramené, relancer banc-mini-blue.sh recup (la suivante retire ses restes et recommence)" >&2
      COUPEE=5; return 0
    elif [ "$c" = 75 ]; then
      echo "banc-mini-blue : $j fini, une autre réécriture de son retour tient encore le verrou sur mini-blue : rien ramené, relancer banc-mini-blue.sh recup plus tard" >&2
      COUPEE=5; return 0
    elif [ "$c" != 0 ] || [ -z "$octets" ]; then
      if plein "$sortie"; then
        echo "banc-mini-blue : $j $mot, retour non écrit sur mini-blue et sa réécriture impossible, disque plein sur mini-blue : $(tail -1 <<<"$sortie") ; rien ramené, faire de la place sur mini-blue puis relancer banc-mini-blue.sh recup (ou y renoncer : banc-mini-blue.sh abandonne $j)" >&2
      else
        echo "banc-mini-blue : $j $mot, retour non écrit sur mini-blue et sa réécriture impossible : $(tail -1 <<<"${sortie:-cause non dite (code $c)}") ; rien ramené, corriger sur mini-blue puis relancer banc-mini-blue.sh recup, ou y renoncer : banc-mini-blue.sh abandonne $j" >&2
      fi
      COUPEE=4; return 0
    fi
  fi
  T=$(mktemp -d 2>&1) || { echec_ici "$j" "dossier temporaire impossible ici (${TMPDIR:-/tmp}) : $(tail -1 <<<"$T")"; return 0; }
  if [ -n "$octets" ]; then
    c=0; err=$(recevoir "$j" retour.tar.gz "$T/retour.tar.gz" 2>&1) || c=$?
    if [ "$c" != 0 ] || [ "$(wc -c < "$T/retour.tar.gz" 2>/dev/null | tr -d ' ')" != "$octets" ] || ! tar -tzf "$T/retour.tar.gz" >/dev/null 2>&1; then
      if plein "$err"; then echec_ici "$j" "place manquante ici pour recevoir son retour de $octets octets (${T%/*}) : $(tail -1 <<<"$err")"
      else
        echo "banc-mini-blue : $j fini, retour de $octets octets écrit sur mini-blue mais reçu incomplet (réseau coupé ?) : rien ramené, relancer banc-mini-blue.sh recup${err:+ ($(tail -1 <<<"$err"))}" >&2
        COUPEE=5
      fi
      rm -rf "${T:?}"; return 0
    fi
  elif ! recevoir "$j" retour.tar.gz "$T/retour.tar.gz" 2>/dev/null; then # arrêté avant le banc (prérequis, copie, référentiel) : rien à ramener
    rc=$(sed -n 's/^etat=fini rc=\([0-9]*\).*/\1/p' <<<"$2")
    printf 'rc=%s\nhistorique=0\n' "$rc" > "$JOBS/$j/recupere"
    echo "== $j : fini rc=$rc avant le banc, rien à ramener : ${3#derniere=}"; rm -rf "${T:?}"
    # un banc complet qui n'a pas mesuré laisse sa trace (L804), au format de noterRefus : date ISO, puis la cause
    if [ "$complet" = 1 ]; then
      if refus_a_jour "$j"; then
        printf '%s\nbanc complet sur mini-blue (%s) arrêté avant de mesurer, rc=%s : %s\n' \
          "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$j" "$rc" "${3#derniere=}" > "$RACINE/complet-refus.txt"; printf '%s\n' "$j" > "$COMPLET_DERNIER"
      else refus_perime; fi
    fi
    return 0
  fi
  mkdir -p "$T/x"; c=0; err=$(tar -xzf "$T/retour.tar.gz" -C "$T/x" 2>&1) || c=$?
  if [ "$c" != 0 ]; then echec_ici "$j" "extraction de son retour impossible ici (${T%/*}) : $(tail -1 <<<"$err")"; rm -rf "${T:?}"; return 0; fi
  c=0; sortie=$(mkdir -p "$RACINE/rapports" "$RACINE/runs" 2>&1 && integrer "$T/x" "$RACINE" "$RACINE/eval/.conflits/$j" 2>&1) || c=$?
  if [ "$c" != 0 ]; then echec_ici "$j" "copie dans $RACINE impossible : $(tail -1 <<<"$sortie")"; rm -rf "${T:?}"; return 0; fi
  conflits=$(sed -n 's/^conflit=//p' <<<"$sortie")
  ou="eval/<passage>/transcripts/"
  if [ -n "$conflits" ]; then base=$RACINE/eval/.conflits/$j; ou="$base/eval/<passage>/transcripts/"; fi   # rien fusionné : tout est là
  # revue L1084 : le compte d'historique survit à une reprise (les lignes déjà insérées ne le sont plus, elles restent comptées)
  if [ -s "$T/x/historique-nouveau.jsonl" ]; then
    # 4e revue : la sortie d'erreur de node (un avertissement, NODE_OPTIONS) n'entre plus dans le compte : elle tuait recup ($((…)) sous set -e)
    c=0; aj=$(inserer_historique "$RACINE/historique.jsonl" "$T/x/historique-nouveau.jsonl" 2>"$T/historique.err") || c=$?
    if [ "$c" != 0 ]; then echec_ici "$j" "historique non écrit : $(tail -1 "$T/historique.err" 2>/dev/null)"; rm -rf "${T:?}"; return 0; fi
    [[ $aj =~ ^[0-9]+$ ]] || aj=0
    prev=$(cat "$JOBS/$j/historique-ajoute" 2>/dev/null) || prev=0
    [[ $prev =~ ^[0-9]+$ ]] || prev=0
    n=$((prev + aj)); printf '%s\n' "$n" > "$JOBS/$j/historique-ajoute" || true
  fi
  if [ -s "$T/x/premier-rouge-nouveau.jsonl" ]; then # L987 : délai du premier rouge ; une ligne déjà ramenée ne l'est pas deux fois
    while IFS= read -r l; do
      [ -n "$l" ] || continue
      grep -qxF -- "$l" "$RACINE/premier-rouge.jsonl" 2>/dev/null || err=$( { printf '%s\n' "$l" >> "$RACINE/premier-rouge.jsonl"; } 2>&1) ||
        { echec_ici "$j" "premier-rouge.jsonl non écrit : $(tail -1 <<<"$err")"; rm -rf "${T:?}"; return 0; }
    done < "$T/x/premier-rouge-nouveau.jsonl"
  fi
  # un banc complet là-bas dit l'état de la trace de refus (L804) : posée s'il n'a pas mesuré, retirée s'il a mesuré ; jamais après un plus récent
  # 5e revue : un banc complet tué en plein jeu (rc inconnu, aucune trace de refus dans son retour) n'a ni refusé ni mesuré : il ne dit rien
  # de la trace, qui reste telle quelle, et COMPLET_DERNIER n'avance pas
  rc=$(sed -n 's/^rc=//p' "$T/x/fin.txt" 2>/dev/null)
  if [ "$complet" = 1 ]; then
    if [ ! -f "$T/x/complet-refus.txt" ] && ! [[ $rc =~ ^[0-9]+$ ]]; then
      echo "   ⚠ banc complet interrompu, rien mesuré : la trace de refus du banc complet reste telle quelle (L804)"
    elif refus_a_jour "$j"; then
      err=$( { if [ -f "$T/x/complet-refus.txt" ]; then cp "$T/x/complet-refus.txt" "$RACINE/"; else rm -f "${RACINE:?}/complet-refus.txt"; fi &&
        printf '%s\n' "$j" > "$COMPLET_DERNIER"; } 2>&1) || { echec_ici "$j" "complet-refus.txt non écrit : $(tail -1 <<<"$err")"; rm -rf "${T:?}"; return 0; }
    else refus_perime; fi
  fi
  nt=$({ find "$T/x/eval" -mindepth 3 -path '*/transcripts/*' -name '*.jsonl' -not -path '*/subagents/*' 2>/dev/null || true; } | wc -l | tr -d ' ')   # L1084
  { echo "rc=$rc"; echo "historique=$n"; echo "transcripts=$nt"; for f in $(cd "$T/x" && find rapports -type f -name '*.md' 2>/dev/null | sort); do echo "rapport=$base/$f"; done
    grep -E '^(ROUGE|SAUTÉ) — ' "$T/x/run.log" 2>/dev/null | sed 's/^/rouge=/' || true
    grep -E '^FUITE — ' "$T/x/run.log" 2>/dev/null | sed 's/^/fuite=/' || true
    sed 's/^/avertissement=/' "$T/x/avertissements.txt" 2>/dev/null || true
    sed 's/^/partiel=/' "$T/x/partiel.txt" 2>/dev/null || true
    [ -z "$conflits" ] || sed 's/^/conflit=/' <<<"$conflits"; } > "$JOBS/$j/recupere.tmp" 2>"$T/recupere.err" && mv -f "$JOBS/$j/recupere.tmp" "$JOBS/$j/recupere" 2>>"$T/recupere.err" ||
    { rm -f "${JOBS:?}/${j:?}/recupere.tmp" 2>/dev/null || true; echec_ici "$j" "état local non écrit ($JOBS/$j) : $(tail -1 "$T/recupere.err" 2>/dev/null)"; rm -rf "${T:?}"; return 0; }
  echo "== $j : fini rc=$rc ; $n ligne(s) d'historique ajoutée(s) ; $nt session(s) de bras et de juges dans $ou ; rapports :"
  sed -n 's/^rapport=/   /p' "$JOBS/$j/recupere"
  grep -v '^[[:space:]]*$' "$T/x/run.log" 2>/dev/null | tail -3 | sed 's/^/   | /' || true
  if [ -n "$conflits" ]; then
    echo "   ⚠ déjà ici avec un autre contenu (un autre banc de la même minute et de la même empreinte ?) : rien fusionné, retour entier gardé sous $RACINE/eval/.conflits/$j/ :"
    sed 's/^/     /' <<<"$conflits"
  fi
  if grep -q '^partiel=' "$JOBS/$j/recupere"; then echo "   ⚠ retour partiel, copie incomplète sur mini-blue :"; sed -n 's/^partiel=/     /p' "$JOBS/$j/recupere"; fi
  if grep -q '^avertissement=' "$JOBS/$j/recupere"; then echo "   ⚠ sessions manquantes :"; sed -n 's/^avertissement=/     /p' "$JOBS/$j/recupere"; fi
  if grep -q '^rouge=' "$JOBS/$j/recupere"; then RAMENES_ROUGES=1; echo "   rouge(s) :"; montrer_rouges "$base" < <(grep '^rouge=' "$JOBS/$j/recupere"); fi
  if grep -q '^fuite=' "$JOBS/$j/recupere"; then echo "   processus laissés par le banc (L960) :"; montrer_rouges "$base" < <(grep '^fuite=' "$JOBS/$j/recupere"); fi
  rm -rf "${T:?}"
}
RAMENES_ROUGES=0

# L1084 (revue : deux recup à la fois insèreraient deux fois ; un flock sans délai pendait en silence) : un seul recup à la fois sur cette
# machine, l'attente dite, bornée à BANC_MB_VERROU_S secondes (code 8). 5e revue : le défaut couvre ce qu'un recup légitime peut tenir,
# 900 s de suivi d'une réécriture (défaut de BANC_MB_ARCHIVE_S là-bas) puis 900 s de réception et de copie ; 600 s rendait 8 à tort
VERROU_S=${BANC_MB_VERROU_S:-1800}
verrou_recup() {
  mkdir -p "$JOBS"; exec 9>"$VERROU"
  if flock -n 9; then return 0; fi
  echo "banc-mini-blue : un autre recup ramène déjà (verrou $VERROU) : attente, au plus $VERROU_S s" >&2
  if flock -w "$VERROU_S" 9; then return 0; fi
  echo "banc-mini-blue : verrou de recup encore tenu après $VERROU_S s (un recup pendu ?) : rien ramené, relancer banc-mini-blue.sh recup" >&2; exit 8
}

recup() {
  verrou_recup
  local j c vus=0 inj=0 place=0
  for j in $(ls "$JOBS" 2>/dev/null); do
    [ -f "$JOBS/$j/recupere" ] && continue
    c=0; sonde "$j" || c=$?
    if [ "$c" = 3 ]; then oublier "$j"; continue; fi
    if [ "$c" != 0 ]; then
      echo "banc-mini-blue : mini-blue injoignable, état de $j inconnu : rien ramené" >&2; inj=$((inj + 1)); continue
    fi
    case $ETAT in "etat=fini "*|"etat=retour en échec"*)   # 3e revue : joué sans fin.txt ni retour, recup le fait écrire aussi
      COUPEE=0; recup_job "$j" "$(sed -n 1p <<<"$ETAT")" "$(sed -n 2p <<<"$ETAT")" "$(sed -n 's/^retour=//p' <<<"$ETAT")"
      case $COUPEE in 0) vus=$((vus + 1)) ;; 4) place=$((place + 1)) ;; *) inj=$((inj + 1)) ;; esac ;;
    esac
  done
  [ "$vus" -gt 0 ] || [ "$inj" -gt 0 ] || [ "$place" -gt 0 ] || echo "banc-mini-blue : aucun banc fini à ramener"
  [ "$place" = 0 ] || exit 4
  [ "$inj" = 0 ] || exit 5
}

# L985 : rouges_neufs <job> : écrit les lignes rouge=… de $ETAT pas encore montrées pour ce job, et les note comme vues ; 0 s'il y en a
rouges_neufs() {
  local vus=$JOBS/$1/rouges-vus tous neufs
  tous=$(grep '^rouge=' <<<"$ETAT") || return 1
  if [ -f "$vus" ]; then neufs=$(grep -vxF -f "$vus" <<<"$tous") || return 1; else neufs=$tous; fi
  printf '%s\n' "$neufs" >> "$vus"
  echo "banc-mini-blue : ROUGE définitif sur $1 :"; montrer_rouges <<<"$neufs"
}

attendre() {
  local filtre=${1:-} j encore c rates=0 inj rouge
  while :; do
    encore=0; inj=; rouge=
    for j in $(ls "$JOBS" 2>/dev/null); do
      [ -z "$filtre" ] || [ "$j" = "$filtre" ] || continue
      [ ! -f "$JOBS/$j/recupere" ] || continue
      c=0; en_cours "$j" || c=$?
      case $c in 0) encore=1; if rouges_neufs "$j"; then rouge="$rouge $j"; fi ;; 2) encore=1; inj="$inj $j" ;; 3) oublier "$j" ;; esac
    done
    # L985 (vécu du 01-12 : court rouge à 14 h 33, vu à 17 h 28) : un rouge définitif rend la main tout de suite, le banc fini ou non
    if [ -n "$rouge" ]; then
      echo "banc-mini-blue : rouge définitif sur$rouge : le banc complet s'arrête de lui-même ; ses rapports se ramènent à la fin (banc-mini-blue.sh attendre, un rouge déjà montré ne l'arrête plus)" >&2
      exit 7
    fi
    # injoignable : état inconnu, on réessaie ; jamais pris pour fini (revue L901 : coupure Wi-Fi, mise en veille de mini-blue)
    if [ -n "$inj" ]; then
      rates=$((rates + 1))
      echo "banc-mini-blue : mini-blue injoignable ($rates/$ESSAIS) pour$inj" >&2
      if [ "$rates" -ge "$ESSAIS" ]; then echo "banc-mini-blue : mini-blue injoignable $ESSAIS fois de suite, rien ramené : relancer banc-mini-blue.sh attendre" >&2; exit 6; fi
    else rates=0; fi
    [ "$encore" = 1 ] || break
    sleep "$PAS"
  done
  recup
  [ "$RAMENES_ROUGES" = 0 ] || exit 7
}

# 3e revue L1084 : abandonne <job> : renonce, explicitement, au retour d'un banc qui ne peut pas être ramené (lance le refusait sans issue).
# Le job est marqué écarté (rc=abandonné) ; rien n'est effacé sur mini-blue. Codes : 2 job inconnu ou déjà ramené ; 3 il tourne encore ;
# 5 mini-blue injoignable (il tourne peut-être : un second banc réinitialiserait la copie sous lui).
abandonne() {
  local j=${1:-} c=0
  [ -n "$j" ] && [ -d "$JOBS/$j" ] || { echo "banc-mini-blue : abandonne <job> : job inconnu ici (${j:-aucun nommé}) ; banc-mini-blue.sh etat les nomme" >&2; exit 2; }
  verrou_recup
  [ ! -f "$JOBS/$j/recupere" ] || { echo "banc-mini-blue : $j déjà ramené ou écarté : rien à abandonner" >&2; exit 2; }
  en_cours "$j" || c=$?
  if [ "$c" = 0 ]; then echo "banc-mini-blue : $j tourne encore sur mini-blue : rien abandonné (banc-mini-blue.sh etat)" >&2; exit 3; fi
  if [ "$c" = 2 ]; then echo "banc-mini-blue : mini-blue injoignable, état de $j inconnu (il tourne peut-être) : rien abandonné" >&2; exit 5; fi
  printf 'rc=abandonné\nhistorique=0\nabandon=%s\n' "$(date '+%F %T')" > "$JOBS/$j/recupere"
  echo "banc-mini-blue : $j abandonné : son retour ne sera pas ramené (ce qu'il a écrit reste sur mini-blue) ; lance est libre"
}

case ${1:-} in
  lance) shift; lance "$@" ;;
  abandonne) shift; abandonne "${1:-}" ;;
  etat) etat ;;
  recup) recup ;;
  attendre) shift; attendre "${1:-}" ;;
  *) usage ;;
esac
