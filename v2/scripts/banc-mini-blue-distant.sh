#!/usr/bin/env bash
# Partie WSL de banc-mini-blue.sh (L901) ; copiée dans le dossier de chaque banc lancé, c'est cette copie qui tourne.
#   banc-mini-blue-distant.sh lance <dossier-job>   copie figée de cadence, référentiel et sources, puis le banc ; écrit fin.txt puis retour.tar.gz
#   banc-mini-blue-distant.sh etat <dossier-job>    etat=en cours|fini rc=…|retour en échec rc=…|interrompu|jamais lancé, puis derniere=…, puis
#                                                   retour=<octets> une fois retour.tar.gz écrit (et une ligne partiel=… par copie manquée : retour
#                                                   partiel), ou retour=absent si le banc a joué sans qu'il soit écrit (et retour-erreur=… : la
#                                                   cause), puis une ligne rouge=… par ligne « ROUGE — » ou « SAUTÉ — » de run.log (L985 : un rouge
#                                                   se voit dès qu'il est écrit), puis une ligne fuite=… par ligne « FUITE — » (L960 : processus
#                                                   laissés sous racine/runs, arrêtés)
#   banc-mini-blue-distant.sh archive <dossier-job> [<jeton>]
#                                                   réécrit retour.tar.gz d'un banc joué dont le retour manque (disque plein, L1084), même sans
#                                                   fin.txt, sous verrou : une réécriture déjà partie est attendue, les restes d'une réécriture
#                                                   morte (retour.tar.gz.tmp.*, dossier temporaire) sont retirés d'abord ; écrit retour=<octets>.
#                                                   Avec un jeton (4e revue) : lancée détachée par banc-mini-blue.sh recup, elle survit à la
#                                                   coupure ssh et note son résultat sous $BASE pour « suivre »
#   banc-mini-blue-distant.sh suivre <dossier-job> <jeton>
#                                                   attend le résultat de la réécriture détachée de ce jeton et le rend (retour=<octets>, ou la cause)
# Tout vit sous $BASE (défaut ~/banc-mini-blue) : cadence/ (la copie), racine/ (BENCH_ROOT du banc), sources/ (miroirs des sources).
set -uo pipefail
export PATH=$HOME/.local/bin:$PATH
for d in "$HOME"/.local/share/node/*/bin; do [ -d "$d" ] && PATH=$d:$PATH; done

vivant() { local p; p=$(cat "$1/pid" 2>/dev/null) || return 1; [ -n "$p" ] && kill -0 "$p" 2>/dev/null; }

# L960 (vécu du 29-11 : 3 node d'un banc « fini rc=0 » vivaient encore 23 h à 1 j sous racine/runs) : « pid commande » de chaque processus dont le
# dossier courant est sous $1 (clone effacé compris), hors de ce script et de ses sous-shells. Un seul find pour toute la table : un readlink
# par processus (des milliers de fork par balayage) passait la minute sous charge, balayage répété pendant la grâce (porte du 09-12).
sous_dossier() {
  local d=$1 p n
  while IFS= read -r p; do
    n=${p#/proc/}; n=${n%/cwd}
    [[ $n =~ ^[0-9]+$ ]] && [ "$n" != $$ ] && [ "$n" != "$BASHPID" ] || continue
    printf '%s %s\n' "$n" "$(tr '\0' ' ' < "/proc/$n/cmdline" 2>/dev/null | cut -c1-120)"
  done < <(find /proc -mindepth 2 -maxdepth 2 -name cwd \( -lname "$d" -o -lname "$d/*" -o -lname "$d (deleted)" \) 2>/dev/null)
  return 0
}
# arreter_restes <dossier> <quand> : SIGTERM à ce qui vit sous le dossier, 3 s pour finir, puis SIGKILL ; une ligne « FUITE — » quand il y en avait
# (une seule copie du banc tourne sur mini-blue à la fois : rien sous racine/runs n'est à un autre banc)
arreter_restes() {
  local d=$1 quand=$2 l pids reste noms= pid cmd
  l=$(sous_dossier "$d"); [ -n "$l" ] || return 0
  pids=$(cut -d' ' -f1 <<<"$l")
  # shellcheck disable=SC2086
  kill -TERM $pids 2>/dev/null
  for _ in $(seq 1 30); do [ -n "$(sous_dossier "$d")" ] || break; sleep 0.1; done
  reste=$(sous_dossier "$d"); [ -z "$reste" ] || { kill -KILL $(cut -d' ' -f1 <<<"$reste") 2>/dev/null; sleep 0.5; reste=$(sous_dossier "$d"); }
  while read -r pid cmd; do noms+="${noms:+, }$pid${cmd:+ ($cmd)}"; done <<<"$l"
  echo "FUITE — $quand : $(wc -l <<<"$l") processus vivant(s) sous $d, arrêté(s) : $noms"
  [ -z "$reste" ] || echo "FUITE — $quand : ENCORE VIVANT(S) après SIGKILL : $(cut -d' ' -f1 <<<"$reste" | paste -sd' ' -) — kill -9 à la main"
}

# remplace chaque occurrence littérale de $2 par $3 dans le fichier $1 (aucun caractère spécial interprété)
remplacer() {
  awk -v o="$2" -v n="$3" '{ s = $0; r = ""; while ((i = index(s, o)) > 0) { r = r substr(s, 1, i - 1) n; s = substr(s, i + length(o)) } print r s }' "$1" > "$1.tmp" && mv "$1.tmp" "$1"
}
# chaque occurrence du chemin $2 devient $3 dans le fichier $1 : la ligne « source: » comme les commandes qui le citent
# (install: git -C <source> show …, L941 ; git -C sur le miroir nu accepte show). Un chemin dont $2 n'est qu'un préfixe
# (…/ol-companion-x pour …/ol-companion) ou un suffixe (/x…/ol-companion) reste tel quel ; « $2/sous-dossier » est réécrit.
resourcer() {
  awk -v o="$2" -v n="$3" '{
    s = $0; r = ""
    while ((i = index(s, o)) > 0) {
      p = i > 1 ? substr(s, i - 1, 1) : substr(r, length(r), 1)
      q = substr(s, i + length(o), 1)
      if (p !~ /[A-Za-z0-9._\/~-]/ && q !~ /[A-Za-z0-9._~-]/) r = r substr(s, 1, i - 1) n
      else r = r substr(s, 1, i - 1 + length(o))
      s = substr(s, i + length(o))
    }
    print r s
  }' "$1" > "$1.tmp" && mv "$1.tmp" "$1"
}

# L1084 (vécu de L1082 : le rôle de la porte dans aether-b68-court non tranché, faute de sessions) : transcripts <projects> <racine> <run> <cible> <repère>
# copie dans <cible>/bras/<cwd relatif à racine/runs/<run>>/ et <cible>/juges/<cwd relatif à racine/eval/<run>>/ chaque session de Claude Code
# (<id>.jsonl, et son dossier <id>/ : sous-agents) écrite depuis le repère et lancée dans ce passage ; index : <cible>/sessions.tsv (session, bras|juges,
# cwd relatif). Le nom du dossier de projet (tout caractère hors [A-Za-z0-9] devenu « - ») ne fait que trier : …/runs/<run>-prevol, …/runs/a_b et
# …/runs/a-b y donnent le même préfixe ; seul le cwd écrit dans la session, normalisé, décide. Rien n'est écrasé ; écrit le nombre de sessions.
# Revue L1084 (Codex) : un dossier ou une session illisible (droits, disque) n'est plus sauté en silence : une ligne « <chemin> (<code>) » par
# échec sur la sortie d'erreur, et code 3 ; les sessions lisibles sont copiées quand même. Un dossier projects absent : Claude jamais lancé, 0.
transcripts() {
  node -e '
    const fs = require("fs"), p = require("path"); const [, proj, racine, run, cible, repere] = process.argv;
    const slug = (s) => s.replace(/[^A-Za-z0-9]/g, "-"), t0 = fs.statSync(repere).mtimeMs;
    let R; try { R = fs.realpathSync(racine); } catch { R = p.resolve(racine); } // le cwd d une session est un chemin physique
    const zones = [["bras", p.join(R, "runs", run)], ["juges", p.join(R, "eval", run)]];
    const echecs = []; const echec = (f, e) => echecs.push(`${f} (${(e && e.code) || (e && e.message) || e})`);
    const cwdDe = (f) => { for (const l of fs.readFileSync(f, "utf8").split("\n")) { try { const j = JSON.parse(l); if (j && typeof j.cwd === "string") return j.cwd; } catch {} } return null; };
    let dossiers = []; try { dossiers = fs.readdirSync(proj); } catch (e) { if (e.code !== "ENOENT") echec(proj, e); }
    const index = []; let n = 0;
    for (const d of dossiers) {
      if (!zones.some(([, z]) => d === slug(z) || d.startsWith(slug(z) + "-"))) continue;
      let fichiers = []; try { fichiers = fs.readdirSync(p.join(proj, d)).filter((f) => f.endsWith(".jsonl")); } catch (e) { echec(p.join(proj, d), e); continue; }
      for (const f of fichiers) {
        const src = p.join(proj, d, f), id = f.slice(0, -6);
        try {
          if (fs.statSync(src).mtimeMs < t0) continue; // une session d un banc précédent
          const c = cwdDe(src); if (c === null || !p.isAbsolute(c)) continue;
          const cwd = p.resolve(c), z = zones.find(([, r]) => cwd === r || cwd.startsWith(r + "/")); if (!z) continue;
          const rel = p.relative(z[1], cwd), dest = p.join(cible, z[0], rel);
          fs.mkdirSync(dest, { recursive: true });
          if (!fs.existsSync(p.join(dest, f))) fs.copyFileSync(src, p.join(dest, f));
          if (fs.existsSync(p.join(proj, d, id))) fs.cpSync(p.join(proj, d, id), p.join(dest, id), { recursive: true, force: false });
          index.push([id, z[0], rel || "."].join("\t")); n++;
        } catch (e) { echec(src, e); }
      }
    }
    if (n > 0) fs.writeFileSync(p.join(cible, "sessions.tsv"), index.sort().map((l) => l + "\n").join(""));
    process.stdout.write(String(n));
    for (const l of echecs) process.stderr.write(l + "\n");
    process.exitCode = echecs.length > 0 ? 3 : 0;
  ' "$@"
}

# fin.txt de ce banc lisible (rc=<nombre> en première ligne) : un fin.txt vide ou tronqué (disque plein) n'est pas une fin (revue L1084, Codex)
fin_valide() { sed -n 1p "$1/fin.txt" 2>/dev/null | grep -qE '^rc=[0-9]+$'; }
# ecrire_fin <job> <rc> <cause> : d'un bloc (fichier temporaire puis mv) ; rend 0 seulement si fin.txt se relit
ecrire_fin() {
  { printf 'rc=%s\nfin=%s\n%s\n' "$2" "$(date '+%F %T')" "$3" > "$1/fin.txt.tmp" && mv -f "$1/fin.txt.tmp" "$1/fin.txt"; } 2>/dev/null
  fin_valide "$1"
}

# 3e revue L1084 : seul un disque plein empêche le retour (la place faite, la réécriture le donnera entier) ; toute autre erreur de copie
# (fichier illisible, modifié pendant la lecture) se rejouerait à l'identique : le retour part quand même, partiel et marqué comme tel.
plein() { grep -qiE 'No space left on device|Disk quota exceeded|Read-only file system|Aucun espace disponible|ENOSPC|EDQUOT|EROFS' <<<"$1"; }
une_ligne() { printf '%s' "$1" | paste -sd';' - | sed 's/;/ ; /g'; }
ERREUR_RETOUR=   # cause(s) d'un retour non écrit, une par ligne
# noter <dossier du retour> <quoi> <erreur> : disque plein, 1 et la cause dans ERREUR_RETOUR ; sinon une ligne « <quoi> : <erreur> » dans
# partiel.txt du retour (1 si elle ne s'écrit pas : jamais un retour partiel sans sa marque)
noter() {
  if plein "$3"; then ERREUR_RETOUR+="${ERREUR_RETOUR:+$'\n'}$2 : $(une_ligne "$3")"; return 1; fi
  { printf '%s : %s\n' "$2" "$(une_ligne "${3:-erreur inconnue}")" >> "$1/partiel.txt"; } 2>/dev/null && return 0
  ERREUR_RETOUR+="${ERREUR_RETOUR:+$'\n'}$2 : $(une_ligne "${3:-erreur inconnue}") (et partiel.txt non écrit)"; return 1
}

# L1084 : preparer <dossier vide> <job> <racine> <rc> : ce qui revient à Big-Blue (rapports et passages nés pendant le banc, leurs sessions,
# lignes d'historique ajoutées, trace du banc complet, run.log, fin.txt). Rejouable tant qu'aucun autre banc n'a tourné : lance (Big-Blue)
# refuse un nouveau banc tant qu'un retour manque (code 4). Rend 1 sur un disque plein (cause dans ERREUR_RETOUR) : jamais un retour amputé
# faute de place ; une autre erreur de copie est notée dans partiel.txt (noter) et le reste revient.
preparer() {
  local T=$1 JOB=$2 R=$3 rc=$4 run err
  mkdir -p "$T/rapports" "$T/runs" 2>/dev/null || { ERREUR_RETOUR="dossier temporaire $T non écrit"; return 1; }
  if [ -d "$R/rapports" ]; then
    err=$( (cd "$R" && find rapports -maxdepth 1 -type f -newer "$JOB/debut" -exec cp -t "$T/rapports/" {} +) 2>&1 >/dev/null) || noter "$T" rapports "$err" || return 1
  fi
  if [ -d "$R/runs" ]; then
    err=$( (cd "$R" && find runs -mindepth 1 -maxdepth 1 -type d -newer "$JOB/debut" -print0 \
      | tar -cf - --null --exclude=node_modules --exclude=.git -T - | tar -xf - -C "$T") 2>&1 >/dev/null) || noter "$T" "passages (runs/)" "$err" || return 1
  fi
  # L1084 : les sessions des bras et des juges de chaque passage ramené, dans eval/<passage>/transcripts/ : zone certaine du banc comme eval/ et
  # ~/.claude/projects (une session de juge cite les tests cachés ; sous runs/, zone « à vérifier », un bras suivant la lirait). Une session
  # illisible n'arrête pas le retour : elle est nommée dans avertissements.txt, que recup montre (⚠) et garde dans recupere.
  for run in "$T"/runs/*/; do
    [ -d "$run" ] || continue; run=$(basename "$run")
    err=$(transcripts "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" "$R" "$run" "$T/eval/$run/transcripts" "$JOB/debut" 2>&1 >/dev/null) && continue
    # disque plein en copiant : retour impossible, pas « session illisible » (recup réécrira l'archive une fois la place faite)
    if plein "$err"; then noter "$T" "sessions du passage $run" "$err"; return 1; fi
    { printf 'TRANSCRIPTS — passage %s : session(s) illisible(s) sur mini-blue, absente(s) du retour : %s\n' "$run" \
      "$(une_ligne "${err:-erreur inconnue}")" >> "$T/avertissements.txt"; } 2>/dev/null || noter "$T" "sessions du passage $run" "$err" || return 1
  done
  if [ -f "$R/historique.jsonl" ]; then
    err=$( { tail -n +"$((HISTORIQUE_LIGNES + 1))" "$R/historique.jsonl" > "$T/historique-nouveau.jsonl"; } 2>&1) || noter "$T" historique "$err" || return 1
  fi
  # 5e revue : seulement la trace écrite par CE banc (plus récente que son lancement) ; celle d'un banc complet d'avant, restée dans la
  # racine de mini-blue, n'est pas la sienne (un banc tué en plein jeu ne l'a ni retirée ni réécrite)
  if [ "$R/complet-refus.txt" -nt "$JOB/debut" ]; then err=$(cp "$R/complet-refus.txt" "$T/" 2>&1) || noter "$T" "trace du banc complet" "$err" || return 1; fi
  if [ "$R/premier-rouge.jsonl" -nt "$JOB/debut" ]; then   # L987 : la ligne de ce banc complet
    err=$( { tail -n 1 "$R/premier-rouge.jsonl" > "$T/premier-rouge-nouveau.jsonl"; } 2>&1) || noter "$T" "premier rouge" "$err" || return 1
  fi
  if [ -f "$JOB/run.log" ]; then err=$(cp "$JOB/run.log" "$T/" 2>&1) || noter "$T" run.log "$err" || return 1; fi
  err=$( { printf 'rc=%s\n' "$rc" > "$T/fin.txt"; } 2>&1) || { ERREUR_RETOUR+="${ERREUR_RETOUR:+$'\n'}fin.txt du retour : $(une_ligne "$err")"; return 1; }
  return 0
}

# ko <chemin> : la place qu'il prend, en Ko (« ? » s'il ne se lit pas) ; libre <dossier> : la place libre de son disque, en Ko
ko() { local n; n=$(du -sk "$1" 2>/dev/null | cut -f1); printf '%s' "${n:-?}"; }
libre() { local n; n=$(df -Pk "$1" 2>/dev/null | awk 'NR == 2 { print $4 }'); printf '%s' "${n:-?}"; }
RESTES=   # restes d'une réécriture morte, retirés (ou non) par la réécriture en cours, une phrase par ligne
# retirer_restes <chemins…> : retire ceux qui existent ; RESTES dit combien, leur place, et nomme ceux qui n'ont pas pu l'être
retirer_restes() {
  local f n=0 k=0 t gardes=
  for f in "$@"; do
    [ -e "$f" ] || continue
    t=$(ko "$f")
    if rm -rf "$f" 2>/dev/null && [ ! -e "$f" ]; then n=$((n + 1)); [ "$t" = '?' ] || k=$((k + t)); else gardes+="${gardes:+, }$f ($t Ko)"; fi
  done
  [ "$n" = 0 ] || RESTES="$n reste(s) d'une réécriture morte retiré(s) avant ($k Ko)"
  [ -z "$gardes" ] || RESTES+="${RESTES:+$'\n'}reste(s) d'une réécriture morte non retiré(s), à retirer à la main : $gardes"
  return 0
}
# place <job> <dossier préparé> <dossier temporaire> : la place prise et la place libre, pour un disque plein qui le reste
place() {
  printf 'place : retour préparé %s Ko, libre %s Ko dans %s et %s Ko dans %s' "$(ko "$2")" "$(libre "$1")" "$1" "$(libre "$3")" "$3"
  [ -z "$RESTES" ] || printf '\n%s' "$RESTES"
}

# archiver <job> <racine> <rc> : retour.tar.gz écrit d'un bloc (préparé dans un dossier propre au processus, archive temporaire à son pid,
# puis mv), sous un verrou par job côté Linux ($BASE : flock n'est pas sûr sur /mnt/c). Revue L1084 : ssh coupé pendant une réécriture,
# le processus distant continue ; la suivante attend le verrou puis trouve l'archive écrite, au lieu d'effacer ce que l'autre prépare.
# 0 archive là, entière ou partielle (3e revue : partiel.txt dans l'archive, copié dans retour-partiel.txt du job, que etat lit) ;
# 1 écriture impossible (disque plein, archive qui ne se relit pas), rien publié, la cause dans ERREUR_RETOUR et dans retour-erreur.txt du job ;
# 75 verrou tenu plus de BANC_MB_ARCHIVE_S secondes (défaut 900 ; comme BANC_MB_ARCHIVE_DEPART_S, un réglage de l'environnement de ce
# WSL : banc-mini-blue.sh ne le transmet pas par ssh). Messages en locale C : « No space left on device » se reconnaît.
# 4e revue : une réécriture tuée en plein tar (WSL arrêté, session morte) laissait son archive temporaire sur C: et son dossier dans /tmp, qui
# prenaient la place de la suivante. Le verrou tenu, plus aucune réécriture de ce job ne vit (ses enfants le tiennent avec elle) : ces restes
# sont retirés avant tout (RESTES : ce qui a été retiré ou n'a pas pu l'être), et un disque encore plein dit la place prise (place).
archiver() {
  local JOB=$1 R=$2 rc=$3 T e=0 tmp err c=0 tmpdir=${TMPDIR:-/tmp} nom
  local -x LC_ALL=C
  nom=$(basename "$JOB")
  ERREUR_RETOUR=; RESTES=
  mkdir -p "$BASE" && exec 8>"$BASE/archive-$nom.verrou" || { ERREUR_RETOUR="verrou d'archive non posé dans $BASE"; return 1; }
  flock -w "${BANC_MB_ARCHIVE_S:-900}" 8 || return 75
  retirer_restes "$JOB"/retour.tar.gz.tmp.* "$tmpdir/banc-mb-retour-$nom".*
  [ ! -f "$JOB/retour.tar.gz" ] || return 0
  tmp=$JOB/retour.tar.gz.tmp.$$
  T=$(mktemp -d "$tmpdir/banc-mb-retour-$nom.XXXXXX" 2>&1) || { ERREUR_RETOUR="dossier temporaire impossible : $(une_ligne "$T")"; return 1; }
  if preparer "$T" "$JOB" "$R" "$rc"; then
    err=$(tar -czf "$tmp" -C "$T" . 2>&1) || c=$?
    if [ "$c" != 0 ]; then
      # tar rend 1 (fichier modifié pendant la lecture) ou 2 (fichier illisible) en ayant écrit le reste : hors disque plein, l'archive qui se
      # relit part, réécrite une fois pour porter sa marque (partiel.txt)
      if ! plein "$err" && noter "$T" "archive (tar code $c)" "$err" && { tar -czf "$tmp" -C "$T" . 2>/dev/null; tar -tzf "$tmp" >/dev/null 2>&1; }; then c=0
      elif plein "$err"; then ERREUR_RETOUR="archive (tar code $c) : $(une_ligne "$err")"
      else ERREUR_RETOUR="archive illisible (tar code $c) : $(une_ligne "$err")"; fi
    fi
    if [ "$c" = 0 ]; then
      if [ -f "$T/partiel.txt" ]; then cp "$T/partiel.txt" "$JOB/retour-partiel.txt" 2>/dev/null || true; else rm -f "$JOB/retour-partiel.txt"; fi
      err=$(mv -f "$tmp" "$JOB/retour.tar.gz" 2>&1) || { ERREUR_RETOUR="retour.tar.gz : $(une_ligne "$err")"; e=1; }
    else e=1; fi
  else e=1; fi
  if [ "$e" != 0 ] && plein "$ERREUR_RETOUR"; then ERREUR_RETOUR+=$'\n'"$(place "$JOB" "$T" "$tmpdir")"; fi
  rm -rf "$T" "$tmp"
  if [ "$e" = 0 ]; then rm -f "$JOB/retour-erreur.txt"; else { printf '%s\n' "${ERREUR_RETOUR:-cause inconnue}" > "$JOB/retour-erreur.txt"; } 2>/dev/null || true; fi
  return "$e"
}

lance() {
  local JOB=$1 rc
  exec >"$JOB/distant.log" 2>&1 </dev/null
  echo $$ > "$JOB/pid"
  rm -f "$JOB/fin.txt" "$JOB/retour.tar.gz" "$JOB/run.log" "$JOB/debut" "$JOB/retour-erreur.txt" "$JOB/retour-partiel.txt"
  # shellcheck disable=SC1091
  . "$JOB/args.sh"
  BASE=${BASE:-$HOME/banc-mini-blue}
  rm -rf "${BASE:?}/fins/$(basename "$JOB")"
  local C=$BASE/cadence R=$BASE/racine
  # revue L1084 (Codex) : le pid n'est retiré qu'une fois fin.txt relu ; disque plein, il reste, et etat dit « interrompu », jamais « jamais lancé »
  fin() { ecrire_fin "$JOB" "$1" "$2" && rm -f "$JOB/pid"; exit 0; }
  local manque=() o
  for o in git node npm tar awk; do command -v "$o" >/dev/null || manque+=("$o"); done
  [ -n "$COMMANDE" ] || command -v claude >/dev/null || manque+=(claude)
  [ ${#manque[@]} -eq 0 ] || fin 93 "prérequis absents sur mini-blue : ${manque[*]}"
  mkdir -p "$BASE/sources" "$R"

  # 1. copie figée de cadence : le commit envoyé, rien d'autre (arbre propre, v2/dist reconstruit)
  [ -d "$C/.git" ] || git init -q "$C" || fin 90 "git init $C"
  git -C "$C" fetch -q "$JOB/aller.bundle" HEAD || fin 91 "fetch du bundle de cadence impossible"
  git -C "$C" checkout -q --force --detach "$SHA" && git -C "$C" clean -ffdxq -e node_modules || fin 91 "checkout de $SHA impossible"
  [ "$(git -C "$C" rev-parse HEAD)" = "$SHA" ] || fin 91 "copie de cadence à $(git -C "$C" rev-parse HEAD), attendu $SHA"
  if [ "$SANS_CONSTRUCTION" != 1 ]; then
    # v2 importe des scripts/*.mjs de la racine (fumée du 27-11 : « Cannot find package 'yaml' ») : dépendances de production de la racine, toutes celles de v2
    local emp; emp=$(cat "$C/package-lock.json" "$C/v2/package-lock.json" 2>/dev/null | sha256sum | cut -c1-16)
    if [ "$(cat "$C/.git/banc-deps" 2>/dev/null)" != "$emp" ]; then
      echo "banc-mini-blue : npm ci (racine, production) et npm ci dans v2"
      npm ci --prefix "$C" --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error || fin 94 "npm ci racine"
      npm ci --prefix "$C/v2" --no-audit --no-fund --loglevel=error || fin 94 "npm ci v2"
      echo "$emp" > "$C/.git/banc-deps"
    fi
    npm run --prefix "$C/v2" build --silent || fin 94 "build de v2"
  fi

  # 2. référentiel du banc, rafraîchi depuis Big-Blue (la source de vérité) ; les chemins de Big-Blue deviennent ceux d'ici
  rm -rf "$R/bancs" "$R/sequences" "$R/secrets" "$R/bras.yaml" "$R/historique.jsonl"
  tar -xzf "$JOB/referentiel.tar.gz" -C "$R" || fin 92 "référentiel illisible"
  local y f nom
  for f in "$JOB"/sources/*.chemin; do
    [ -f "$f" ] || continue
    o=$(cat "$f"); nom=$(printf '%s' "$o" | sha1sum | cut -c1-12)
    if [ -d "$BASE/sources/$nom" ]; then git -C "$BASE/sources/$nom" fetch -q --prune "${f%.chemin}.bundle" '+refs/*:refs/*' || fin 92 "source $o"
    else git clone -q --mirror "${f%.chemin}.bundle" "$BASE/sources/$nom" || fin 92 "source $o"; fi
    for y in "$R"/bancs/*/banc.yaml "$R"/sequences/*/sequence.yaml; do [ -f "$y" ] && resourcer "$y" "$o" "$BASE/sources/$nom"; done
  done
  for y in "$R"/bancs/*/banc.yaml "$R"/sequences/*/sequence.yaml "$R/bras.yaml"; do
    [ -f "$y" ] || continue; remplacer "$y" "$DEPOT_BB" "$C"; remplacer "$y" "$RACINE_BB" "$R"
  done
  # L943 : textes qu'un bras ou un juge lit (demandes et réponses des bancs et des étapes, mesure des juges : pièces, rendu-sld.sh) : la racine
  # de Big-Blue devient celle d'ici ; un autre chemin de Big-Blue est refusé au départ (banc-mini-blue.sh, textes_figes)
  for y in "$R"/bancs/*/demande.md "$R"/bancs/*/reponses.md "$R"/sequences/*/etapes/*/*.md "$R"/secrets/*/mesure.md "$R"/secrets/sequences/*/mesure.md; do
    [ -f "$y" ] && remplacer "$y" "$RACINE_BB" "$R"
  done
  # briefs et réglages des bras : ceux de la copie, quel que soit le dépôt de cadence que nommait bras.yaml (absolu ou relatif à la racine)
  [ -f "$R/bras.yaml" ] && sed -E -i "s#[^[:space:]\"']*/v2/(briefs|hooks)/#$(printf '%s' "$C" | sed 's/[#&\\]/\\&/g')/v2/\1/#g" "$R/bras.yaml"

  # 3. le banc ; tout ce qu'il écrit après ce repère revient à Big-Blue
  arreter_restes "$R/runs" "avant le banc, reste d'un banc précédent"   # L960 : un banc interrompu n'a pas fait son ménage
  touch "$JOB/debut"; sleep "${BANC_MB_MARGE_S:-1}"   # marge : $JOB est sur C:, dont l'horloge n'est pas celle de Linux ; les tests, d'un seul disque, la mettent à 0.05
  echo "banc-mini-blue : cadence ${SHA:0:8} (empreinte $EMPREINTE) / node $(node --version) / $(claude --version 2>/dev/null || echo 'claude absent')"
  if [ -n "$COMMANDE" ]; then (cd "$C" && CADENCE_BANC_LANCE=${LANCE:-} BENCH_ROOT=$R bash -c "$COMMANDE") 2>&1 | tee "$JOB/run.log"; rc=${PIPESTATUS[0]}
  else (cd "$C" && CADENCE_BANC_LANCE=${LANCE:-} BENCH_ROOT=$R node v2/bin/cadence2.js bench "${BENCH_ARGS[@]}") 2>&1 | tee "$JOB/run.log"; rc=${PIPESTATUS[0]}; fi
  # L960 : après le banc, plus aucun processus sous racine/runs ; ce qui restait est arrêté et signalé dans run.log (etat, recup : « ⚠ FUITE — »)
  arreter_restes "$R/runs" "fin du banc" | tee -a "$JOB/run.log"

  # 4. fin.txt d'abord (quelques octets), puis le retour ; le pid ne part qu'après les deux : etat dit « en cours » jusque-là. Une archive
  # impossible (disque plein) laisse fin.txt et rien de publié : etat donne retour=absent, recup demande la réécriture (archive), lance
  # refuse un nouveau banc d'ici là (L1084). 3e revue : fin.txt non écrit dans le dossier d'échange (C: plein), le rc est tenté côté Linux
  # ($BASE/fins/<job>/fin.txt) ; sans lui non plus, le banc reste « joué » (debut) : etat dit « retour en échec », jamais « interrompu ».
  local derniere; derniere="derniere=$(grep -v '^[[:space:]]*$' "$JOB/run.log" | tail -1)"
  ecrire_fin "$JOB" "$rc" "$derniere" || { mkdir -p "$BASE/fins/$(basename "$JOB")" 2>/dev/null && ecrire_fin "$BASE/fins/$(basename "$JOB")" "$rc" "$derniere"; } || true
  archiver "$JOB" "$R" "$rc" || echo "banc-mini-blue : retour.tar.gz non écrit : $(une_ligne "${ERREUR_RETOUR:-cause inconnue}") ; banc-mini-blue.sh recup le réécrira"
  if fin_valide "$JOB"; then rm -f "$JOB/pid"; fi
  exit 0
}

# rc_archive <job> : le rc écrit dans fin.txt de retour.tar.gz (vide si l'archive n'en a pas de lisible)
rc_archive() { tar -xzOf "$1/retour.tar.gz" ./fin.txt 2>/dev/null | sed -n '1s/^rc=\([0-9][0-9]*\)$/\1/p'; }

# base_de <job> : le $BASE de ce job (args.sh), sans rien poser dans ce shell
base_de() { ( . "$1/args.sh" 2>/dev/null; printf '%s' "${BASE:-$HOME/banc-mini-blue}" ); }
# rc_connu <job> <base> : le rc du banc, lu dans fin.txt du job, sinon dans celui écrit côté Linux, sinon « inconnu »
rc_connu() {
  local d
  for d in "$1" "$2/fins/$(basename "$1")"; do if fin_valide "$d"; then sed -n '1s/^rc=//p' "$d/fin.txt"; return 0; fi; done
  echo inconnu
}

etat() {
  local JOB=$1 derniere r
  if vivant "$JOB"; then echo "etat=en cours (pid $(cat "$JOB/pid"))"
  elif fin_valide "$JOB"; then echo "etat=fini $(sed -n 1p "$JOB/fin.txt") $(sed -n 2p "$JOB/fin.txt")"
  # revue L1084 (Codex) : fin.txt vide ou non écrit (disque plein) mais le retour écrit avant : le banc a fini, son rc est dans l'archive
  elif [ -f "$JOB/retour.tar.gz" ]; then r=$(rc_archive "$JOB"); echo "etat=fini rc=${r:-inconnu} (fin.txt illisible sur mini-blue : disque plein ?)"
  # 3e revue L1084 : le banc a joué (debut) et n'a écrit ni fin.txt ni retour (C: plein, ou arrêté en cours de banc) : un retour est dû,
  # ce n'est pas « interrompu » ; recup le fait écrire (archive), lance refuse d'ici là
  elif [ -f "$JOB/debut" ]; then echo "etat=retour en échec rc=$(rc_connu "$JOB" "$(base_de "$JOB")") (banc joué, ni fin.txt ni retour écrits sur mini-blue : disque plein, ou banc arrêté en cours)"
  elif [ -f "$JOB/pid" ]; then echo "etat=interrompu (processus mort avant le banc, sans fin.txt : arrêté, ou disque plein sur mini-blue)"
  else echo "etat=jamais lancé"; fi
  derniere=$(grep -v '^[[:space:]]*$' "$JOB/run.log" 2>/dev/null | tail -1)
  [ -n "$derniere" ] || derniere=$(sed -n 3p "$JOB/fin.txt" 2>/dev/null)   # arrêté avant le banc : la cause écrite par fin()
  [ -n "$derniere" ] || derniere=$(tail -1 "$JOB/distant.log" 2>/dev/null)
  echo "derniere=$derniere"
  # L1084 : retour écrit, et sa taille : recup distingue « rien à ramener » (arrêté avant le banc : ni debut ni retour) d'une réception coupée
  # ou tronquée ; retour=absent : le banc a joué (debut), mais son archive manque (disque plein) : recup la fait réécrire. partiel=… : une
  # copie manquée, le retour est parti sans elle ; retour-erreur=… : pourquoi l'archive n'a pas pu s'écrire (3e revue)
  if [ -f "$JOB/retour.tar.gz" ] && ! vivant "$JOB"; then
    echo "retour=$(stat -c %s "$JOB/retour.tar.gz" 2>/dev/null || echo '?')"
    sed 's/^/partiel=/' "$JOB/retour-partiel.txt" 2>/dev/null || true
  elif [ -f "$JOB/debut" ] && ! vivant "$JOB"; then
    echo "retour=absent"
    echo "reecriture=detachee"   # 4e revue : ce script et son lanceur savent réécrire le retour détaché (archive <job> <jeton>, suivre)
    sed 's/^/retour-erreur=/' "$JOB/retour-erreur.txt" 2>/dev/null || true
  fi
  grep -E '^(ROUGE|SAUTÉ) — ' "$JOB/run.log" 2>/dev/null | sed 's/^/rouge=/' || true
  grep -E '^FUITE — ' "$JOB/run.log" 2>/dev/null | sed 's/^/fuite=/' || true
}

# L1084 : archive <job> : réécrit le retour d'un banc joué dont l'archive manque ; écrit retour=<octets>. Sans fin.txt (3e revue : C: plein),
# le rc vient de celui écrit côté Linux, sinon « inconnu ». Codes : 0 ; 1 écriture impossible (la cause sur la sortie d'erreur) ; 2 aucun banc
# joué dans ce job ; 3 banc encore en cours ; 75 une autre réécriture tient le verrou trop longtemps.
# 4e revue : <jeton> donné (réécriture détachée, sans sortie lue), le résultat est noté d'un bloc dans $BASE/archive-<job>.resultat
# (jeton=…, code=…, puis le message), côté Linux : « suivre » le rend à recup, et le jeton écarte le résultat d'une réécriture d'avant.
archive() {
  local JOB=$1 jeton=${2:-} r=0 msg f
  if vivant "$JOB"; then r=3; msg="archive : banc encore en cours dans $JOB"
  elif [ ! -f "$JOB/debut" ]; then r=2; msg="archive : aucun banc joué dans $JOB"
  else
    # shellcheck disable=SC1091
    . "$JOB/args.sh"
    BASE=${BASE:-$HOME/banc-mini-blue}
    archiver "$JOB" "$BASE/racine" "$(rc_connu "$JOB" "$BASE")" || r=$?
    if [ "$r" = 75 ]; then msg="archive : retour.tar.gz non écrit dans $JOB (code 75 : une autre réécriture tient le verrou)"
    elif [ "$r" != 0 ]; then msg="archive : retour.tar.gz non écrit dans $JOB (code $r) : $(une_ligne "${ERREUR_RETOUR:-cause inconnue}")"
    else msg="retour=$(stat -c %s "$JOB/retour.tar.gz")"; fi
  fi
  if [ -n "$jeton" ]; then
    f=$(base_de "$JOB")/archive-$(basename "$JOB").resultat
    { mkdir -p "${f%/*}" && printf 'jeton=%s\ncode=%s\n%s\n' "$jeton" "$r" "$msg" > "$f.tmp.$$" && mv -f "$f.tmp.$$" "$f"; } 2>/dev/null || rm -f "$f.tmp.$$"
  fi
  if [ "$r" = 0 ]; then echo "$msg"; else echo "$msg" >&2; fi
  exit "$r"
}

# 4e revue L1084 : suivre <job> <jeton> : attend le résultat de la réécriture détachée de ce jeton, et le rend comme archive (mêmes codes,
# même message). Tant que le verrou d'archive est tenu, une réécriture vit (celle-ci, ou une d'avant que celle-ci attend). Verrou libre et
# aucun résultat pendant BANC_MB_ARCHIVE_DEPART_S secondes de suite (défaut 30) : elle n'a jamais démarré ou elle est morte ; l'archive
# écrite quand même vaut retour, sinon code 76 (la prochaine réécriture retire ses restes). 75 après BANC_MB_ARCHIVE_S secondes (défaut 900).
suivre() {
  local JOB=$1 jeton=${2:-} B f v c t0=$SECONDS libre_depuis=
  [ -n "$jeton" ] || { echo "suivre : jeton absent" >&2; exit 2; }
  B=$(base_de "$JOB"); f=$B/archive-$(basename "$JOB").resultat; v=$B/archive-$(basename "$JOB").verrou
  while :; do
    if [ "$(sed -n 1p "$f" 2>/dev/null)" = "jeton=$jeton" ]; then
      c=$(sed -n '2s/^code=\([0-9][0-9]*\)$/\1/p' "$f")
      if [ "$c" = 0 ]; then sed -n '3,$p' "$f"; else sed -n '3,$p' "$f" >&2; fi
      exit "${c:-1}"
    fi
    if [ ! -e "$v" ] || flock -n "$v" true 2>/dev/null; then
      [ -n "$libre_depuis" ] || libre_depuis=$SECONDS
      if [ $((SECONDS - libre_depuis)) -ge "${BANC_MB_ARCHIVE_DEPART_S:-30}" ]; then
        if [ -f "$JOB/retour.tar.gz" ]; then echo "retour=$(stat -c %s "$JOB/retour.tar.gz")"; exit 0; fi
        echo "archive : la réécriture détachée de $JOB n'a pas rendu de résultat et ne tourne plus (jamais démarrée, tuée, ou WSL redémarré) (code 76)" >&2; exit 76
      fi
    else libre_depuis=; fi
    if [ $((SECONDS - t0)) -ge "${BANC_MB_ARCHIVE_S:-900}" ]; then
      echo "archive : retour.tar.gz non écrit dans $JOB (code 75 : une autre réécriture tient le verrou)" >&2; exit 75
    fi
    sleep 0.3
  done
}

case ${1:-} in
  lance) lance "$2" ;;
  etat) etat "$2" ;;
  archive) archive "$2" "${3:-}" ;;
  suivre) suivre "$2" "${3:-}" ;;
  *) awk 'NR > 1 && !/^#/ { exit } NR > 1 { sub(/^# ?/, ""); print }' "$0"; exit 2 ;;   # tout l'en-tête : revue L1084, l'aide coupait « archive »
esac
