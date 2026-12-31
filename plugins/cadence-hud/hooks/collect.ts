import type { EngineSeen, LeadHold, LiveRun, PublicationTenue, ShownRun } from '../types'
import { lotsOf } from './format'
import { parsePublications } from './tenue'
import { ENGINE_PY, engineOf } from './moteur'

/**
 * Le collecteur de la bande, exécuté par python3 -I. L855 (retrait des vagues R6) : il ne lit plus les vagues (`<home>/waves/<pid>.json`, `<cwd>/.cadence/runs/<vague>/`) :
 * aucune ne tourne depuis L850, et le registre ne les compte plus dans les créneaux depuis L853.
 * Il rend les sessions du lead inscrites par `cadence lead hold` (`<home>/holds/*.json`, sans filtrer l'échéance : la bande le fait à chaque dessin) et le plafond de
 * sessions appliqué (`cap` : CADENCE_MAX_SESSIONS, 2 par défaut, borné par le plafond du lead de `plafond-lead.json`, L802) avec le réglage seul (`capSetting`), pour que la
 * ligne des créneaux dise l'écart. Il rend les runs de `cadence run` vivants (`<home>/runs/*.json`, L710) : ils prennent un créneau comme une session du lead ; et les runs à
 * montrer avec leur état (`shownRuns`, L687) : vivants, intégrés depuis moins de 30 min, ou en attente d'un geste depuis moins de 12 h.
 * L956 : il rend les publications ouvertes (`<home>/publications/*.json`, posées par `cadence release`, src/repo/tenue.ts, même règle) : marque de moins de 6 h dont
 * le tag v<version> n'est encore dans aucune branche distante, avec les runs vivants de leur dépôt et ce qui le tient hors des runs (`.git/cadence/tenu/`, porteur vivant).
 * L1193 : il rend le moteur de lots vu d'ici (`moteur`, null sans moteur) : ses lots lancés pas finis sur toutes ses machines (lus dans son état, aucun ssh),
 * moins ceux qui sont déjà des runs vivants d'ici, ses revues jetables vivantes, et s'il vit (un passage tient son verrou, ou sa boucle tourne).
 * Revue L1193 (17-12) : il lit aussi le journal du moteur qui tourne vraiment (`<dossier du lead>/.cadence/moteur.log` de scripts/moteur-lots.sh) :
 * chaque LANCÉ sans ligne plus récente pour la même machine et le même lot, de moins de 12 h, est un run du moteur.
 * Sortie : `{holds, runs, shownRuns, cap, capSetting, publications, moteur}`.
 */
export const COLLECTOR = `
import json, os, glob, datetime, time, subprocess, socket, re

home = os.environ.get('CADENCE_HOME') or os.path.join(os.path.expanduser('~'), '.cadence', 'orchestrate')

def alive(pid):
    try:
        os.kill(int(pid), 0)
        return True
    except Exception:
        return False

def started(pid):
    # heure de démarrage (champ 22 de stat), l'identité d'un processus : un pid se réutilise ; None si illisible
    try:
        with open('/proc/%d/stat' % int(pid)) as f:
            s = f.read()
        return s[s.rindex(')') + 2:].split()[19]
    except Exception:
        return None

def holder_alive(pid, start):
    # comme holderAlive du registre : le pid existe ET, l'heure de démarrage connue des deux côtés, c'est la même (un pid repris est un porteur mort)
    if not alive(pid):
        return False
    if start is None:
        return True
    now = started(pid)
    return now is None or now == str(start)

def load(path):
    try:
        with open(path) as fh:
            return json.load(fh)
    except Exception:
        return None

cwd = os.getcwd()
holds = []
for hf in sorted(glob.glob(os.path.join(home, 'holds', '*.json'))):
    h = load(hf)
    if isinstance(h, dict) and isinstance(h.get('label'), str) and isinstance(h.get('expires'), str):
        holds.append({'label': h['label'], 'since': str(h.get('since')), 'expires': h['expires']})

# L1346 : les lots d'une fournée (cadence run --avec), porteur en premier ; rien pour un run d'un seul lot
def lots_du_run(e):
    lots = [l for l in e['lots'] if isinstance(l, str) and l] if isinstance(e.get('lots'), list) else []
    return {'lots': lots} if len(lots) > 1 else {}

# L710 : les runs de cadence run vivants (inscrits dans runs/ par v2/src/run/run.ts, état en-cours, verrou tenu par un processus vivant), comme liveRuns du registre
runs = []
for rf in sorted(glob.glob(os.path.join(home, 'runs', '*.json'))):
    r = load(rf)
    if not isinstance(r, dict) or not isinstance(r.get('fichier'), str):
        continue
    lock = load(r['fichier'][:-5] + '.verrou' if r['fichier'].endswith('.json') else r['fichier'])
    state = load(r['fichier'])
    if isinstance(lock, dict) and isinstance(lock.get('pid'), int) and holder_alive(lock['pid'], lock.get('start')) and isinstance(state, dict) and state.get('etat') == 'en-cours':
        runs.append({'id': str(r.get('id')), 'repo': str(state.get('depot') or r.get('repo')), 'lot': state.get('lot') if isinstance(state.get('lot'), str) else None, **lots_du_run(state)})

# L1139 : nommés par depot, le dépôt principal que l'état porte depuis L1140 ; repo, le dossier de lancement, est parfois un worktree
# L687 (D-1) : les runs de cadence run À MONTRER, avec leur état : les fichiers d'état du dossier .cadence-run du cwd et de son parent (cadence run
# les écrit à côté du dépôt : dirname(dépôt)/.cadence-run), et celui de chaque run inscrit. Un run dont un processus vivant tient le verrou se montre
# toujours (rôle session : il joue ; rôle attente : il attend le quota) ; sinon un run intégré reste RUN_LINGER, un run qui attend un geste RUN_KEEP.
RUN_LINGER, RUN_KEEP = 30 * 60, 12 * 3600
run_dirs = [os.path.join(cwd, '.cadence-run'), os.path.join(os.path.dirname(cwd), '.cadence-run')]
for rf in sorted(glob.glob(os.path.join(home, 'runs', '*.json'))):
    r = load(rf)
    if isinstance(r, dict) and isinstance(r.get('fichier'), str):
        run_dirs.append(os.path.dirname(r['fichier']))
seen_dirs, shown = set(), []
for d in run_dirs:
    real = os.path.realpath(d)
    if real in seen_dirs:
        continue
    seen_dirs.add(real)
    # pas glob : il passe les noms qui commencent par un point, ceux des runs lancés d'un worktree .bb-… (L1139)
    for sf in [os.path.join(d, n) for n in (os.listdir(d) if os.path.isdir(d) else []) if n.endswith('.json')]:
        e = load(sf)
        if not isinstance(e, dict) or not isinstance(e.get('id'), str) or not isinstance(e.get('etat'), str):
            continue
        try:
            m = os.stat(sf).st_mtime
        except Exception:
            continue
        lock = load(sf[:-5] + '.verrou')
        held = isinstance(lock, dict) and isinstance(lock.get('pid'), int) and holder_alive(lock['pid'], lock.get('start'))
        # L1138 : un run clos (cadence run --clore) n'attend plus rien, même si son dernier état était une question
        if e.get('clos') and not held:
            continue
        etat = e['etat']
        if etat == 'en-cours' and not held:
            etat = 'interrompu'
        age = time.time() - m
        if not held and (age > RUN_KEEP or (etat == 'integre' and age > RUN_LINGER)):
            continue
        q = e.get('quota') if isinstance(e.get('quota'), dict) else {}
        shown.append({
            'id': e['id'], 'repo': str(e.get('depot') or e.get('repo') or ''), 'lot': e.get('lot') if isinstance(e.get('lot'), str) else None, **lots_du_run(e),
            'etat': etat, 'role': lock.get('role') if held else None, 'debut': e.get('debut'), 'modele': e.get('modele'),
            'cout': e.get('cout_usd') if isinstance(e.get('cout_usd'), (int, float)) else None,
            'titre': str(e.get('demande') or '').strip().split('\\n')[0][:240], 'reprise': q.get('reprise'),
            # L996 : la question posée (état attente : son texte est le detail de l'état, run.ts), pour le panneau des machines
            'question': str(e.get('detail') or '')[:600] if etat == 'attente' else None,
            'vu': datetime.datetime.fromtimestamp(m, datetime.timezone.utc).isoformat(), '_held': held, '_m': m,
        })
shown.sort(key=lambda x: (not x['_held'], -x['_m']))

# L1193 : le moteur de lots (src/lead/moteur-etat.ts) : ses lots lancés pas finis, sur toutes ses machines, lus dans son état (aucun ssh) ;
# un lot déjà vu comme run vivant de cette machine (même id de run, ou sans id encore : même dépôt et même lot) n'est compté qu'une fois
local_ids = {r['id']: r['lot'] for r in runs}
for x in shown:
    if x['_held']:
        local_ids.setdefault(x['id'], x['lot'])
local_repos = {(os.path.realpath(r['repo']), r['lot']) for r in runs if r['lot']} | {(os.path.realpath(x['repo']), x['lot']) for x in shown if x['_held'] and x['lot'] and x['repo']}
for x in shown:
    del x['_held'], x['_m']

${ENGINE_PY}
raw_cap = (os.environ.get('CADENCE_MAX_SESSIONS') or '').strip()
setting = int(raw_cap) if raw_cap.isdigit() and int(raw_cap) >= 1 else 2
# L802 (D-30) : le plafond que le lead s'applique (cadence lead plafond, plafond-lead.json du foyer, comme readLeadCap de src/registre/plafond-lead.ts) borne le réglage, jamais ne le relève
lead_cap = load(os.path.join(home, 'plafond-lead.json'))
lead_n = lead_cap.get('cap') if isinstance(lead_cap, dict) else None
cap = min(setting, lead_n) if isinstance(lead_n, int) and not isinstance(lead_n, bool) and lead_n >= 1 else setting

# L956 : les publications ouvertes, comme publicationEnCours de src/repo/tenue.ts
PUB_TTL = 6 * 3600
publications = []
for pf in sorted(glob.glob(os.path.join(home, 'publications', '*.json'))):
    p = load(pf)
    if not isinstance(p, dict) or not all(isinstance(p.get(k), str) for k in ('repo', 'version', 'since', 'etape', 'maj')):
        continue
    try:
        maj = datetime.datetime.fromisoformat(p['maj'].replace('Z', '+00:00')).timestamp()
    except Exception:
        continue
    if time.time() - maj > PUB_TTL or not os.path.isdir(p['repo']):
        continue
    try:
        pushed = subprocess.run(['git', 'branch', '-r', '--contains', 'refs/tags/v' + p['version']], cwd=p['repo'], capture_output=True, text=True, timeout=2)
        if pushed.returncode == 0 and pushed.stdout.strip():
            continue
    except Exception:
        pass
    real = os.path.realpath(p['repo'])
    portes = []
    for tf in sorted(glob.glob(os.path.join(real, '.git', 'cadence', 'tenu', '*.json'))):
        t = load(tf)
        if isinstance(t, dict) and t.get('kind') != 'run' and isinstance(t.get('label'), str) and isinstance(t.get('pid'), int) and holder_alive(t['pid'], t.get('start')):
            portes.append(t['label'])
    publications.append({
        'projet': os.path.basename(real), 'version': p['version'], 'since': p['since'], 'etape': p['etape'],
        'runs': [{k: r[k] for k in ('id', 'lot', 'lots') if k in r} for r in runs if os.path.realpath(r['repo']) == real], 'portes': portes,
    })
print(json.dumps({'holds': holds, 'runs': runs, 'shownRuns': shown, 'cap': cap, 'capSetting': setting, 'publications': publications, 'moteur': moteur}))
`

/** Plafond de sessions quand le collecteur n'en donne pas de valide (le défaut de cadence). */
export const DEFAULT_CAP = 2

/** L1193 : `moteur`, le moteur de lots vu de cette machine, null sans moteur. */
export type Collected = CollectedBase & { moteur: EngineSeen | null }
type CollectedBase = { holds: LeadHold[]; /** les runs de cadence run vivants (L710) */ runs: LiveRun[]; /** les publications ouvertes (L956) */ publications: PublicationTenue[]; /** les runs à montrer avec leur état (L687) */ shownRuns: ShownRun[]; /** le plafond appliqué (L802) */ cap: number; /** le réglage CADENCE_MAX_SESSIONS, ≥ cap ; cap quand le collecteur ne le dit pas */ capSetting: number }

/**
 * Lit la sortie du collecteur : `{holds, runs, shownRuns, cap, capSetting}`. Une sortie illisible (JSON invalide) lève ; une forme étrange vaut aucune session du lead,
 * aucun run et le plafond par défaut. L855 : les vagues (`waves`, `ended`) d'un collecteur d'avant le retrait sont ignorées.
 */
export const parseCollected = (stdout: string): Collected => {
  const raw: unknown = JSON.parse(stdout)
  const obj = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const holds = (Array.isArray(obj.holds) ? obj.holds : []).filter(
    (h): h is LeadHold => typeof h === 'object' && h !== null && typeof (h as LeadHold).label === 'string' && typeof (h as LeadHold).expires === 'string',
  )
  const runs = (Array.isArray(obj.runs) ? obj.runs : []).filter(
    (r): r is LiveRun => typeof r === 'object' && r !== null && typeof (r as LiveRun).id === 'string' && typeof (r as LiveRun).repo === 'string',
  )
  const shownRuns = (Array.isArray(obj.shownRuns) ? obj.shownRuns : []).filter(
    (r): r is ShownRun => typeof r === 'object' && r !== null && typeof (r as ShownRun).id === 'string' && typeof (r as ShownRun).etat === 'string' && typeof (r as ShownRun).vu === 'string',
  ).map(r => ({ ...r, repo: typeof r.repo === 'string' ? r.repo : '', lot: typeof r.lot === 'string' ? r.lot : null, ...lotsOf(r.lots), role: typeof r.role === 'string' ? r.role : null, titre: typeof r.titre === 'string' ? r.titre : '', ...(typeof r.question === 'string' ? { question: r.question } : {}) }))
  const cap = typeof obj.cap === 'number' && Number.isInteger(obj.cap) && obj.cap >= 1 ? obj.cap : DEFAULT_CAP
  const capSetting = typeof obj.capSetting === 'number' && Number.isInteger(obj.capSetting) && obj.capSetting >= cap ? obj.capSetting : cap
  return { holds, runs, shownRuns, cap, capSetting, publications: parsePublications(obj.publications), moteur: engineOf(obj.moteur) }
}

/** L956 : les publications ouvertes de la sortie du collecteur ; une sortie illisible n'en a aucune (parseCollected dit l'erreur). */
export const publicationsOf = (stdout: string): PublicationTenue[] => {
  try {
    return parseCollected(stdout).publications
  } catch {
    return []
  }
}

/**
 * Publie le contexte de la session dans `~/.cadence/orchestrate/hud-context/<id de session>.json` (python3 -I,
 * argv[1] = le JSON, qui porte `session`, `cwd`, `percent`, `tokens`, `window`, `at`) : un fichier PAR session, pour
 * que `cadence session context` lise celle du dossier où il est lancé et non le chiffre d'une autre session ouverte.
 * La bande n'est qu'un rendu, la session lead lit ce chiffre avec `cadence session context`. Écriture atomique.
 * Le nom du fichier est celui de l'id nettoyé comme src/lead/hud-context.ts (hudContextFile).
 * L1223 : sous un verrou (flock, un par session), un chiffre plus ancien que celui du fichier n'est pas écrit (une écriture en retard, d'un
 * rafraîchissement resté bloqué ou d'avant un réarmement, n'écrase pas une plus récente) ; un fichier daté de plus d'1 min après l'horloge
 * (horloge revenue en arrière, fréquent sous WSL) ne retient rien, sans quoi la publication se tairait jusqu'à cette date. Un fichier
 * illisible ou sans `at` est remplacé.
 */
export const CONTEXT_WRITER = `
import os, re, sys, json, fcntl, math, time
home = os.environ.get('CADENCE_HOME') or os.path.join(os.path.expanduser('~'), '.cadence', 'orchestrate')
body = json.loads(sys.argv[1])
folder = os.path.join(home, 'hud-context')
os.makedirs(folder, exist_ok=True)
name = re.sub(r'[^A-Za-z0-9_-]', '_', str(body['session'])) + '.json'
target = os.path.join(folder, name)
def num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None
with open(os.path.join(folder, name[:-5] + '.lock'), 'a') as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        with open(target) as f:
            old = num(json.load(f).get('at'))
    except (OSError, ValueError, AttributeError):
        old = None
    new = num(body.get('at'))
    if old is not None and new is not None and new < old <= time.time() * 1000 + 60000:
        sys.exit(0)
    tmp = target + '.%d' % os.getpid()
    with open(tmp, 'w') as f:
        f.write(sys.argv[1])
    os.replace(tmp, target)
`

/**
 * Jauge hebdo (rate_limits.seven_day) publiée pour `cadence lead tour` (L700, D-15) : `<CADENCE_HOME>/hud-quota.json`, écrit d'un bloc (fichier
 * temporaire puis renommage) ; argv[1] = { window, percent, resetsAt, at }. Un seul fichier : la limite hebdo est celle du compte, pas d'une session.
 * L1064 : `window` nomme la fenêtre (`seven_day`) pour que les lecteurs (lead tour, tableau du Xeneon, cluster-sante) ne la devinent pas
 * d'après l'écart à la remise. Plusieurs sessions publient le même fichier, sous un verrou (flock) ; revue du 10-12 :
 * - un relevé incomplet (fenêtre, pourcentage ou remise illisible : réponse partielle de la status line) n'est jamais écrit ;
 * - une remise plus tardive d'au moins 1 h que celle du fichier (semaine suivante) remplace le tout, une plus précoce (semaine d'avant,
 *   arrivée en retard) est refusée ;
 * - à moins d'1 h près, c'est la même fenêtre : le fichier garde le plus haut des pourcentages (il ne baisse pas dans une fenêtre ; une
 *   nouvelle session qui lit plus haut l'emporte dès son premier relevé) avec l'instant où il a été lu (le plus récent à égalité), et la plus
 *   tardive des remises (le fichier garde la sienne à égalité), quel que soit l'ordre d'arrivée : le quota n'est jamais sous-estimé, ni
 *   déclaré périmé avant l'heure.
 * Un fichier illisible, incomplet ou d'une autre fenêtre est remplacé.
 */
export const QUOTA_WRITER = `
import os, sys, json, fcntl, math
from datetime import datetime
home = os.environ.get('CADENCE_HOME') or os.path.join(os.path.expanduser('~'), '.cadence', 'orchestrate')
target = os.path.join(home, 'hud-quota.json')
def instant(v):
    try:
        d = datetime.fromisoformat(str(v).replace('Z', '+00:00'))
        return d.timestamp() if d.tzinfo else None
    except ValueError:
        return None
def num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None
def complete(r):
    return isinstance(r, dict) and isinstance(r.get('window'), str) and num(r.get('percent')) is not None and instant(r.get('resetsAt')) is not None
def merged(old, new):
    if not complete(old) or old['window'] != new['window']:
        return new
    a, b = instant(old['resetsAt']), instant(new['resetsAt'])
    if abs(a - b) >= 3600:
        return new if b > a else None
    p, q = old['percent'], new['percent']
    out = dict(old if p > q else new)
    out['resetsAt'] = old['resetsAt'] if a >= b else new['resetsAt']
    ats = [t for t in (num(old.get('at')), num(new.get('at'))) if t is not None]
    if p == q and ats:
        out['at'] = max(ats)
    return None if out == old else out
new = json.loads(sys.argv[1])
if not complete(new):
    sys.exit(0)
os.makedirs(home, exist_ok=True)
with open(os.path.join(home, 'hud-quota.lock'), 'a') as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        with open(target) as f:
            old = json.load(f)
    except (OSError, ValueError):
        old = None
    out = merged(old, new)
    if out is None:
        sys.exit(0)
    tmp = target + '.%d' % os.getpid()
    with open(tmp, 'w') as f:
        f.write(json.dumps(out))
    os.replace(tmp, target)
`

/**
 * Dossier de lancement de la session (python3 -I, argv[1] = le dossier courant) : le plus proche ancêtre, lui-même compris,
 * dont le `cadence.yaml` porte une clé `priority:` (le dossier parent des projets) ; sans un tel dossier, le dossier courant.
 * Écrit le chemin seul sur la sortie standard.
 */
export const LAUNCH_FOLDER = `
import os, re, sys
start = os.path.abspath(sys.argv[1])
d = start
while True:
    try:
        with open(os.path.join(d, 'cadence.yaml')) as f:
            if re.search(r'^priority\\s*:', f.read(), re.M):
                start = d
                break
    except OSError:
        pass
    up = os.path.dirname(d)
    if up == d:
        break
    d = up
print(start)
`

/**
 * Les dates de modification des plans d'un dossier de projets (python3 -I, argv[1] = le dossier) : un `stat` par fichier de plan
 * (`.cadence/raf.yaml`, `cadence.yaml`) du dossier lui-même et de chacun de ses sous-dossiers directs.
 * Sortie : `{chemin: mtime en ns}`. Lancé à chaque minuteur de 5 s tant que le panneau des lots est ouvert (L401) : un plan modifié
 * relance la lecture sans attendre la minute. Un plan tenu par un autre outil (chemin donné par cadence.yaml) n'est surveillé que par son cadence.yaml.
 */
export const PLAN_STAMPS = `
import os, sys, json
folder = sys.argv[1]
stamps = {}
try:
    names = sorted(n for n in os.listdir(folder) if not n.startswith('.') and n not in ('node_modules', 'tmp'))
except OSError:
    names = []
for d in [folder] + [os.path.join(folder, n) for n in names]:
    for rel in ('.cadence/raf.yaml', 'cadence.yaml'):
        path = os.path.join(d, rel)
        try:
            stamps[path] = os.stat(path).st_mtime_ns
        except OSError:
            pass
print(json.dumps(stamps))
`

/**
 * Les livraisons en échec d'un dossier de projets (python3 -I, argv[1] = le dossier, L412) : pour le dossier lui-même et chacun de ses sous-dossiers directs
 * qui est un dépôt git (`.git` dossier ; un worktree ou un sous-module, dont `.git` est un fichier, est ignoré), la dernière ligne de
 * `.git/cadence/deliveries-failed.log` quand ce journal a été écrit après `deliveries.log` (ou que celui-ci n'existe pas) : une livraison verte
 * qui suit l'échec l'efface. Le jour ne suffit pas à ordonner deux écritures du même jour, la date de modification des fichiers le fait.
 * Sortie : `[{project, day, sha, reason}]`, la raison sans sa classe `[ci]` ni la sortie de la commande en échec qui suit la raison. Lecture seule.
 */
export const DELIVERIES = `
import os, sys, json, re
folder = os.path.abspath(sys.argv[1])
try:
    names = sorted(n for n in os.listdir(folder) if not n.startswith('.') and n not in ('node_modules', 'tmp'))
except OSError:
    names = []
out = []
for d in [folder] + [os.path.join(folder, n) for n in names]:
    log = os.path.join(d, '.git', 'cadence')
    failed, green = os.path.join(log, 'deliveries-failed.log'), os.path.join(log, 'deliveries.log')
    try:
        mtime = os.stat(failed).st_mtime_ns
        with open(failed, encoding='utf-8') as fh:
            lines = [l for l in fh.read().split('\\n') if l.strip()]
    except OSError:
        continue
    try:
        if os.stat(green).st_mtime_ns >= mtime:
            continue
    except OSError:
        pass
    if not lines:
        continue
    m = re.match(r'^(\\S+) (\\S+) (?:\\[\\w+\\] ?)?(.*)$', lines[-1].split(' \u23ce ')[0])
    if m:
        out.append({'project': os.path.basename(d), 'day': m.group(1), 'sha': m.group(2), 'reason': m.group(3)})
print(json.dumps(out))
`

/**
 * La dernière livraison de chaque projet d'un dossier (python3 -I, argv[1] = le dossier, L415) : pour le dossier lui-même et chacun de ses sous-dossiers directs dont `.git` est
 * un dossier, la dernière ligne lisible de `.git/cadence/deliveries.log` (« jour sha », la dernière verte) et celle de `deliveries-failed.log` ; la dernière livraison est la rouge
 * quand `deliveries-failed.log` a été modifié après `deliveries.log` (ou que celui-ci n'existe pas), la verte sinon — la règle de DELIVERIES : la date de modification des fichiers tranche,
 * le jour de la ligne ne suffisant pas pour deux écritures le même jour. Un dépôt sans aucune ligne lisible est absent.
 * Sortie : `[{project, day, sha, status: 'verte' | 'rouge', green}]` : `green` est le jour de la dernière verte (nul sans). La raison d'une rouge n'y est pas : DELIVERIES la porte déjà. Lecture seule.
 */
export const LAST_DELIVERIES = `
import os, sys, json, re
folder = os.path.abspath(sys.argv[1])
try:
    names = sorted(n for n in os.listdir(folder) if not n.startswith('.') and n not in ('node_modules', 'tmp'))
except OSError:
    names = []

def read(path):
    try:
        with open(path, encoding='utf-8') as fh:
            return os.stat(path).st_mtime_ns, [l for l in fh.read().split('\\n') if l.strip()]
    except OSError:
        return None, []

out = []
for d in [folder] + [os.path.join(folder, n) for n in names]:
    log = os.path.join(d, '.git', 'cadence')
    green_at, green_lines = read(os.path.join(log, 'deliveries.log'))
    failed_at, failed_lines = read(os.path.join(log, 'deliveries-failed.log'))
    green = None
    for l in reversed(green_lines):
        m = re.match(r'^(\\d{4}-\\d\\d-\\d\\d) (\\S+)(?: \\S+)?\\s*$', l)
        if m:
            green = (m.group(1), m.group(2))
            break
    red = None
    for l in reversed(failed_lines):
        m = re.match(r'^(\\d{4}-\\d\\d-\\d\\d) (\\S+)(?: |$)', l.split(' ⏎ ')[0])
        if m:
            red = (m.group(1), m.group(2))
            break
    if red and (not green or failed_at > green_at):
        out.append({'project': os.path.basename(d), 'day': red[0], 'sha': red[1], 'status': 'rouge', 'green': green[0] if green else None})
    elif green:
        out.append({'project': os.path.basename(d), 'day': green[0], 'sha': green[1], 'status': 'verte', 'green': green[0]})
print(json.dumps(out))
`

/**
 * Lit l'historique du banc de cadence 2 (Task 16) (python3 -I) : `$BENCH_ROOT/historique.jsonl`, sinon `~/bench-cadence/historique.jsonl`.
 * Sortie : `{"h": ses 500 dernières lignes non vides ou null (fichier absent), "c": le texte de en-cours.json ou null}`. Aucune commande cadence n'est lancée.
 */
export const BANC_READER = `
import os, json
root = os.environ.get('BENCH_ROOT') or os.path.join(os.path.expanduser('~'), 'bench-cadence')
h = c = None
try:
    with open(os.path.join(root, 'historique.jsonl'), encoding='utf-8') as f:
        h = [l for l in f.read().split('\\n') if l.strip()][-500:]
except OSError:
    pass
try:
    # un en-cours.json sans passage vivant (SIGKILL, arrêt de WSL) n'est pas un passage en cours : le verrou doit exister, son pid vivre, son démarrage correspondre
    with open(os.path.join(root, 'passage.lock'), encoding='utf-8') as f:
        parts = f.read().split(' ')
    os.kill(int(parts[0]), 0)
    try:
        with open('/proc/sys/kernel/random/boot_id', encoding='utf-8') as f:
            boot = f.read().strip()
    except OSError:
        boot = ''
    if len(parts) > 2 and parts[2].strip() and boot and parts[2].strip() != boot:
        raise OSError('autre démarrage')
    with open(os.path.join(root, 'en-cours.json'), encoding='utf-8') as f:
        c = f.read()
except PermissionError:
    with open(os.path.join(root, 'en-cours.json'), encoding='utf-8') as f:
        c = f.read()
except (OSError, ValueError, IndexError):
    pass
print(json.dumps({'h': h, 'c': c}))
`
