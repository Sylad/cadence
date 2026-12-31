import type { EngineSeen } from '../types'

/**
 * L1193 : la part du collecteur (COLLECTOR, collect.ts) qui lit le moteur de lots (src/lead/moteur-etat.ts) : ses lots lancés pas finis sur toutes ses
 * machines, lus dans son état sans ssh, moins ceux déjà vus comme runs vivants d'ici (`local_ids`, `local_repos`, posés avant par le collecteur) ;
 * ses revues jetables vivantes ; s'il vit (un passage tient son verrou, une intégration joue, ou sa boucle tourne). Elle pose `moteur`, null sans moteur.
 * Elle s'appuie sur `home`, `load` et `holder_alive` du collecteur.
 */
export const ENGINE_PY = `def boucle_vivante():
    # la boucle du moteur (le script personnel nommé dans docs/etudes/mecanismes-L922.md) : un processus qui la joue, script lancé seul ou par un shell
    # (son premier mot qui n'est ni un shell, ni une option, ni une variable « X=y ») ; le nom est assemblé ici pour que la ligne de commande de ce collecteur ne le contienne pas
    # CADENCE_HUD_BOUCLE nomme une autre boucle (les tests : la vraie boucle peut tourner sur la machine qui les joue)
    # revue L1193 (17-12, défaut 1) : le moteur qui lance les runs du dossier du lead est scripts/moteur-lots.sh ; un passage en cours le rend actif aussi
    nom = (os.environ.get('CADENCE_HUD_BOUCLE') or '').strip()
    bases = [nom] if nom else ['moteur' + '-boucle', 'moteur' + '-lots']
    noms = {b + s for b in bases for s in ('', '.sh')}
    shells = {'sh', 'bash', 'zsh', 'dash', 'ksh', 'env', 'nohup'}
    try:
        out = subprocess.run(['ps', '-A', '-o', 'pid=,command='], capture_output=True, text=True, timeout=2)
    except Exception:
        return False
    if out.returncode != 0:
        return False
    for line in out.stdout.splitlines():
        parts = line.split()
        if len(parts) < 2 or parts[0] == str(os.getpid()):
            continue
        for word in parts[1:]:
            base = os.path.basename(word)
            if base in noms:
                return True
            if base not in shells and not word.startswith('-') and '=' not in word:
                break
    return False

def journal_moteur():
    # revue L1193 (17-12, défaut 1) : le moteur qui tourne vraiment (scripts/moteur-lots.sh) n'écrit pas moteur/etat.json, il écrit son journal
    # <dossier du lead>/.cadence/moteur.log : le premier trouvé en remontant depuis le cwd ; CADENCE_HUD_JOURNAL en nomme un autre (les tests)
    j = (os.environ.get('CADENCE_HUD_JOURNAL') or '').strip()
    if j:
        return j
    d = os.path.realpath(cwd)
    while True:
        p = os.path.join(d, '.cadence', 'moteur.log')
        if os.path.isfile(p):
            return p
        up = os.path.dirname(d)
        if up == d:
            return None
        d = up

JOURNAL_FENETRE, JOURNAL_LU = 12 * 3600, 1024 * 1024
JOURNAL_OUVRE = {'LANCÉ', 'RÉPONDU'}
JOURNAL_FERME = {'FINI', 'A_REVOIR', 'INTÉGRÉ', 'RELANCE', 'QUESTION', 'VIDE', 'ARRÊTÉ'}

def lances_du_journal(chemin):
    # les runs ouverts du journal, par machine (sans la casse) et projet:lot, lancés ou repris depuis moins de JOURNAL_FENETRE (un LANCÉ resté sans
    # suite des jours plus tôt n'est plus un run vivant) :
    # - ouvrent : « AAAA-MM-JJ HH:MM LANCÉ <machine> <projet>:<lot> », et RÉPONDU (2e revue du 17-12 : le lead répond à la question d'un run, qui
    #   repart sans nouvelle ligne LANCÉ ; le 16-12, L1184 a tourné 40 min sur dark-blue entre son RÉPONDU et son A_REVOIR) ;
    # - ferment : JOURNAL_FERME (QUESTION : le run attend, plus rien ne tourne), avec ou sans suffixe (« INTÉGRÉ-AUTO ») ;
    # - tout autre mot laisse le run comme il est : un mot inconnu ne ferme jamais un run (compté trop longtemps, jamais trop peu).
    # Seule la fin du fichier est lue ; une dernière ligne sans fin de ligne est en cours d'écriture : elle est laissée au prochain passage.
    # Rend (runs, date du fichier en ms, fermés), ou None si le fichier ne se lit pas ; fermés (L1120) : (machine sans la casse, projet:lot) → l'heure
    # (s, à la minute) de la ligne qui a fermé le run, pour les runs dont la dernière ligne lue est une fermeture (une ligne qui rouvre l'efface).
    try:
        with open(chemin, 'rb') as fh:
            fh.seek(0, 2)
            taille = fh.tell()
            fh.seek(max(0, taille - JOURNAL_LU))
            brut = fh.read()
        at = os.stat(chemin).st_mtime * 1000
    except Exception:
        return None
    texte = brut.decode('utf-8', 'replace')
    lignes = texte.split('\\n')
    if taille > JOURNAL_LU:
        lignes = lignes[1:]
    lignes = lignes[:-1]
    ouverts, fermes, maintenant = {}, {}, time.time()
    for ligne in lignes:
        p = ligne.split()
        if len(p) < 5 or ':' in p[3] or ':' not in p[4] or p[4].startswith(':') or p[4].endswith(':'):
            continue
        try:
            t = time.mktime(time.strptime(p[0] + ' ' + p[1][:5], '%Y-%m-%d %H:%M'))
        except Exception:
            continue
        cle = (p[3].lower(), p[4])
        if p[2] in JOURNAL_OUVRE:
            ouverts[cle] = (p[3], t)
            fermes.pop(cle, None)
        elif p[2].split('-')[0] in JOURNAL_FERME:
            ouverts.pop(cle, None)
            fermes[cle] = t
    runs = []
    for (_, pl), (machine, t) in ouverts.items():
        if maintenant - t > JOURNAL_FENETRE or t - maintenant > 600:
            continue
        projet, lot = pl.split(':', 1)
        runs.append({'machine': machine, 'projet': projet, 'lot': lot, '_t': t})
    runs.sort(key=lambda r: r['_t'])
    for r in runs:
        del r['_t']
    return runs, at, fermes

RELEVE_FENETRE = 12 * 3600

def releve_le_plus_recent(dossier):
    # L1120 : le relevé gardé d'une machine, comme lireRunsVus (src/lead/finis-vus.ts) : le fichier « <instant>-….json » d'instant le plus grand (puis
    # le nom), jamais le dernier écrit (une lecture lente finie après une plus récente ne l'emporte pas) ; un fichier illisible fait lire le précédent ;
    # un fichier listé puis retiré (un écrivain plus récent fait le ménage) fait relire la liste : la liste lue n'est jamais prise pour « aucun relevé ».
    # Rend (lu en s, runs), None sans relevé, ou 'illisible' (revue L1120 : des relevés dont aucun ne se lit, un dossier qui ne se liste pas, une liste
    # toujours périmée) : la machine n'est pas lue, ce n'est pas « rien n'y tourne ».
    for _ in range(5):
        try:
            noms = [n for n in os.listdir(dossier) if re.match(r'^\\d+-.+\\.json$', n)]
        except Exception:
            return 'illisible'
        noms.sort(key=lambda n: (int(n.split('-', 1)[0]), n), reverse=True)
        disparu = False
        for n in noms:
            try:
                with open(os.path.join(dossier, n), encoding='utf-8') as fh:
                    r = json.load(fh)
            except FileNotFoundError:
                disparu = True
                break
            except Exception:
                continue
            if not isinstance(r, dict) or not isinstance(r.get('lu'), str) or not isinstance(r.get('runs'), list):
                continue
            try:
                lu = datetime.datetime.fromisoformat(r['lu'].replace('Z', '+00:00')).timestamp()
            except Exception:
                continue
            return lu, r['runs']
        if not disparu:
            return 'illisible' if noms else None
    return 'illisible'

def runs_des_releves():
    # L1120 : les runs en cours au dernier relevé gardé de chaque machine de la clé moteur: (<CADENCE_HOME>/moteur/runs-vus/m-<machine>/, écrit par
    # chaque tirage : cadence suivant, le tour, le moteur), lancés par le moteur ou à la main (dark-blue.sh, mini-blue-run.sh), sans ssh. Revue L1120 :
    # un run arrêté sur une question (« question ») attend une réponse, il ne tourne pas.
    # Rend ([(machine, projet, lot, id du run ou None, lu en s)], illisible) : illisible quand le dossier ou une machine ne se lit pas.
    base = os.path.join(home, 'moteur', 'runs-vus')
    if not os.path.isdir(base):
        return [], False
    try:
        dossiers = os.listdir(base)
    except Exception:
        return [], True
    from urllib.parse import unquote
    vus, illisible = [], False
    for d in sorted(dossiers):
        if not d.startswith('m-'):
            continue
        machine = unquote(d[2:])
        if not machine:
            continue
        rel = releve_le_plus_recent(os.path.join(base, d))
        if rel == 'illisible':
            illisible = True
            continue
        if rel is None:
            continue
        lu, runs = rel
        for r in runs:
            if not isinstance(r, dict) or r.get('enCours') is not True or r.get('question') is True or not isinstance(r.get('cle'), str):
                continue
            cle = r['cle']
            i = cle.rfind(':')
            if i <= 0 or i == len(cle) - 1:
                continue
            vus.append((machine, cle[:i], cle[i + 1:], r['run'] if isinstance(r.get('run'), str) else None, lu))
    return vus, illisible

def depot_du_projet(depot, projet, lot):
    # le dépôt d'un run local est-il celui de ce projet:lot ? son nom est le projet, ou le clone d'une machine « .<machine>-<projet>[-<lot>] »
    # (« .bb-cadence-L1193 », « .bb-maritime-atlas-Q4_accueil-4-ux9 », lot aux « / » changés en « _ ») ; un autre nom n'est pas reconnu :
    # le run est alors compté deux fois (trop, jamais trop peu)
    n = os.path.basename(depot)
    if n == projet:
        return True
    m = re.match(r'^\.?[A-Za-z0-9]+-(.+)$', n)
    return m is not None and m.group(1) in (projet, projet + '-' + lot.replace('/', '_'))

moteur = None
etat_moteur = os.path.join(home, 'moteur', 'etat.json')
if os.path.exists(etat_moteur):
    moteur = {'runs': [], 'revues': 0, 'actif': False, 'at': None, 'illisible': False}
    try:
        moteur['at'] = os.stat(etat_moteur).st_mtime * 1000
    except Exception:
        pass
    em = load(etat_moteur)
    lances = em.get('lances') if isinstance(em, dict) else None
    if not isinstance(lances, list):
        moteur['illisible'] = True
        lances = []
    for l in lances:
        if not isinstance(l, dict) or not isinstance(l.get('machine'), str) or not isinstance(l.get('lot'), str):
            continue
        rv = l.get('revue')
        if isinstance(rv, dict) and isinstance(rv.get('pid'), int) and not any(rv.get(k) for k in ('verdict', 'fin', 'sans')) and holder_alive(rv['pid'], rv.get('start')):
            moteur['revues'] += 1
        ei = l.get('enIntegration')
        if isinstance(ei, dict) and isinstance(ei.get('pid'), int) and holder_alive(ei['pid'], ei.get('start')):
            moteur['actif'] = True
        if l.get('fini'):
            continue
        rid = l.get('run') if isinstance(l.get('run'), str) else None
        if rid is not None and rid in local_ids and (local_ids[rid] is None or local_ids[rid] == l['lot']):
            continue
        if rid is None and isinstance(l.get('depot'), str) and (os.path.realpath(l['depot']), l['lot']) in local_repos:
            continue
        avec_id = {'run': rid} if rid is not None else {}
        moteur['runs'].append({'machine': l['machine'], 'projet': str(l.get('projet') or ''), 'lot': l['lot'], **avec_id})
if moteur is None:
    moteur = {'runs': [], 'revues': 0, 'actif': False, 'at': None, 'illisible': False}
# revue L1193 (17-12, défaut 1) : les runs ouverts du journal du moteur, sur toutes ses machines ; un run de cette machine qui est déjà un run vivant
# d'ici (même lot, dépôt de ce projet : depot_du_projet) ou déjà lu dans l'état n'est compté qu'une fois
ici = (os.environ.get('CADENCE_HUD_MACHINE') or socket.gethostname()).strip().lower().split('.')[0]
journal, journal_runs, journal_fermes = journal_moteur(), 0, {}
if journal is not None and os.path.exists(journal):
    lu = lances_du_journal(journal)
    if lu is None:
        moteur['illisible'] = True
    else:
        journal_fermes = lu[2]
        deja = {(r['machine'].lower(), r['projet'], r['lot']) for r in moteur['runs']}
        de_l_etat = len(moteur['runs'])
        for r in lu[0]:
            if (r['machine'].lower(), r['projet'], r['lot']) in deja:
                continue
            if r['machine'].lower() == ici and any(lot == r['lot'] and depot_du_projet(repo, r['projet'], r['lot']) for (repo, lot) in local_repos):
                continue
            moteur['runs'].append(r)
            journal_runs += 1
        # la date dite (« état d'il y a 40 min ») est celle de la plus vieille source qui donne un run : un journal calme depuis des jours ne date pas
        # les runs frais de l'état, un vieil état sans run ne date pas ceux du journal
        if journal_runs > 0:
            moteur['at'] = lu[1] if moteur['at'] is None or de_l_etat == 0 else min(moteur['at'], lu[1])
# L1120 : les runs en cours au dernier relevé de chaque machine (runs_des_releves) : ceux lancés à la main (dark-blue.sh, mini-blue-run.sh) que ni
# l'état ni le journal du moteur ne connaissent. Un run n'est compté qu'une fois : déjà lu (même machine sans la casse, projet et lot), ou run vivant
# d'ici (même id, ou cette machine et un dépôt de ce projet au même lot). Un relevé plus vieux que RELEVE_FENETRE ne compte plus ; un run que le
# journal ou l'état du moteur a fermé APRÈS le relevé (la même minute comprise) a fini depuis : il ne compte pas. Fermé avant le relevé, c'est un
# autre run (relancé à la main) : il compte.
releves, releves_illisibles = runs_des_releves()
if releves_illisibles:
    moteur['illisible'] = True
# revue L1120 (majeur 1) : les lancés de l'état par machine, projet et lot, avec l'id de leur run (None sans id) et l'heure de leur fin (None : en cours)
lances_etat = {}
for l in (lances if os.path.exists(etat_moteur) else []):
    if isinstance(l, dict) and isinstance(l.get('machine'), str) and isinstance(l.get('lot'), str):
        f = None
        if isinstance(l.get('fini'), str):
            try:
                f = datetime.datetime.fromisoformat(l['fini'].replace('Z', '+00:00')).timestamp()
            except Exception:
                continue
        k = (l['machine'].lower(), str(l.get('projet') or ''), l['lot'])
        lances_etat.setdefault(k, []).append((l['run'] if isinstance(l.get('run'), str) else None, f))
def meme_run(a, b):
    # deux ids connus et différents : deux runs (un lot relancé, à la main ou par le moteur) ; un id inconnu ne les distingue pas
    return a is None or b is None or a == b
deja = {(r['machine'].lower(), r['projet'], r['lot']) for r in moteur['runs']}
releve_at, maintenant, avant_releves, pris_aux_releves = None, time.time(), len(moteur['runs']), []
for (machine, projet, lot, rid, t) in releves:
    k = (machine.lower(), projet, lot)
    if k in deja or maintenant - t > RELEVE_FENETRE or t - maintenant > 600:
        continue
    if rid is not None and rid in local_ids:
        continue
    if machine.lower() == ici and any(l2 == lot and depot_du_projet(repo, projet, lot) for (repo, l2) in local_repos):
        continue
    # le journal ne nomme pas les runs : sa fermeture est celle du run que l'état du moteur a lancé ; quand l'état ne connaît pour ce lot que
    # d'autres runs (ids différents), le run du relevé a été relancé à la main, la fermeture n'est pas la sienne
    du_moteur = lances_etat.get(k, [])
    autre_run = rid is not None and len(du_moteur) > 0 and not any(meme_run(rid, x) for (x, _) in du_moteur)
    ferme = journal_fermes.get((machine.lower(), projet + ':' + lot))
    if ferme is not None and ferme >= t - t % 60 and not autre_run:
        continue
    if any(f is not None and f >= t and meme_run(rid, x) for (x, f) in du_moteur):
        continue
    deja.add(k)
    # 2e revue L1120 : l'id du run suit (la bande reconnaît par lui le run qu'une lecture de sa machine liste)
    avec_id = {'run': rid} if rid is not None else {}
    moteur['runs'].append({'machine': machine, 'projet': projet, 'lot': lot, **avec_id})
    pris_aux_releves.append({'machine': machine, 'projet': projet, 'lot': lot, 'at': t * 1000, **avec_id})
    releve_at = t * 1000 if releve_at is None else min(releve_at, t * 1000)
# revue L1120 : la bande remplace les runs pris aux relevés d'une machine qu'elle vient de lire (hud.machines) ; elle date alors par les autres sources
moteur['releves'] = pris_aux_releves
moteur['atHorsReleves'] = moteur['at'] if avant_releves > 0 else None
# la date dite est celle de la plus vieille source qui donne un run (le relevé : quand sa lecture a commencé)
if releve_at is not None:
    moteur['at'] = releve_at if moteur['at'] is None or avant_releves == 0 else min(moteur['at'], releve_at)
# un passage en cours tient le verrou (pid et heure de démarrage, ou un pid seul), comme porteur() de moteur-etat.ts ; sinon la boucle vit peut-être entre deux passages
v = load(os.path.join(home, 'moteur', 'passage.verrou'))
if isinstance(v, int) and not isinstance(v, bool):
    v = {'pid': v}
if isinstance(v, dict) and isinstance(v.get('pid'), int) and v['pid'] > 0 and holder_alive(v['pid'], v.get('start')):
    moteur['actif'] = True
if not moteur['actif'] and boucle_vivante():
    moteur['actif'] = True
# L1329 : les places que le moteur remplit, par machine : le relevé « places-releve.tsv » à côté de son journal, le même que lit la salle des machines
# (src/salle/salle-places.ts, mêmes règles) : une ligne par passage et par machine, à champs fixes séparés par une tabulation (instant, machine, prises,
# places…) ; la dernière ligne entière de chaque machine vaut, une ligne d'une autre forme est ignorée. Seule la fin du fichier est lue.
def places_du_releve(chemin):
    try:
        with open(chemin, 'rb') as fh:
            fh.seek(0, 2)
            taille = fh.tell()
            fh.seek(max(0, taille - JOURNAL_LU))
            lignes = fh.read().decode('utf-8', 'replace').split('\\n')[(1 if taille > JOURNAL_LU else 0):-1]
    except Exception:
        return []
    vues = {}
    for ligne in lignes:
        c = ligne.split('\\t')
        if len(c) >= 4 and c[1] and all(re.match('^[0-9]+$', x) for x in (c[0], c[2], c[3])):
            vues[c[1].lower()] = {'machine': c[1], 'places': int(c[3])}
    return [vues[k] for k in sorted(vues)]
places = places_du_releve(os.path.join(os.path.dirname(journal), 'places-releve.tsv')) if journal is not None else []
if places:
    moteur['places'], moteur['ici'] = places, ici
# sans état, sans run (ni au journal, ni aux relevés des machines), sans passage ni boucle : pas de moteur vu d'ici, rien à dire
if not moteur['actif'] and not os.path.exists(etat_moteur) and not moteur['runs'] and not moteur['illisible']:
    moteur = None
`

/** L1329 : les places du moteur et le nom de cette machine ; rien sans relevé, une entrée mal formée est ignorée. */
const placesOf = (o: Record<string, unknown>): Pick<EngineSeen, 'places' | 'ici'> => {
  const places = (Array.isArray(o.places) ? o.places : []).filter((p): p is { machine: string; places: number } => {
    const x = p as { machine?: unknown; places?: unknown } | null
    return typeof x === 'object' && x !== null && typeof x.machine === 'string' && Number.isInteger(x.places)
  }).map(p => ({ machine: p.machine, places: p.places }))
  return places.length > 0 ? { places, ...(typeof o.ici === 'string' ? { ici: o.ici } : {}) } : {}
}

/** 2e revue L1120 : l'id d'un run quand sa source le donne (une chaîne non vide), rien sinon. */
const idOf = (run: unknown): { run?: string } => (typeof run === 'string' && run !== '' ? { run } : {})

/** Revue L1120 : les runs pris aux relevés, tels que le collecteur les date ; une entrée mal formée est ignorée ([] sans liste). */
const relevesOf = (raw: unknown): NonNullable<EngineSeen['releves']> =>
  Array.isArray(raw)
    ? raw.filter((r): r is NonNullable<EngineSeen['releves']>[number] => {
      const x = r as Record<string, unknown> | null
      return typeof x === 'object' && x !== null && typeof x.machine === 'string' && typeof x.projet === 'string' && typeof x.lot === 'string' && typeof x.at === 'number'
    }).map(r => ({ machine: r.machine, projet: r.projet, lot: r.lot, at: r.at, ...idOf(r.run) }))
    : []

/**
 * L1193 : le moteur que rend le collecteur ; null sans moteur. Une forme étrange (objet sans liste de runs, runs mal formés) n'est jamais lue comme
 * un moteur sans run : elle vaut un état illisible, que la ligne « puis-je fermer ? » ne prend pas pour « rien ne tourne ».
 */
export const engineOf = (raw: unknown): EngineSeen | null => {
  if (raw === null || raw === undefined) return null
  const illisible: EngineSeen = { runs: [], revues: 0, actif: false, at: null, illisible: true }
  if (typeof raw !== 'object' || Array.isArray(raw)) return illisible
  const o = raw as Record<string, unknown>
  if (!Array.isArray(o.runs)) return illisible
  const runs = o.runs.filter((r): r is EngineSeen['runs'][number] => {
    const run = r as { machine?: unknown; lot?: unknown } | null
    return typeof run === 'object' && run !== null && typeof run.machine === 'string' && typeof run.lot === 'string'
  }).map(r => ({ machine: r.machine, projet: typeof r.projet === 'string' ? r.projet : '', lot: r.lot, ...idOf(r.run) }))
  const releves = relevesOf(o.releves)
  return {
    runs,
    // revue L1120 : les runs pris aux relevés (que la bande remplace par une lecture fraîche de leur machine) et la date des autres
    ...(releves.length > 0 ? { releves } : {}),
    ...(typeof o.atHorsReleves === 'number' && Number.isFinite(o.atHorsReleves) ? { atHorsReleves: o.atHorsReleves } : {}),
    revues: typeof o.revues === 'number' && Number.isInteger(o.revues) && o.revues > 0 ? o.revues : 0,
    actif: o.actif === true,
    at: typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : null,
    illisible: o.illisible === true || runs.length !== o.runs.length,
    ...placesOf(o),
  }
}

/** L1193 : le moteur d'une sortie du collecteur ; un collecteur en échec ou une sortie illisible n'en donne aucun (la bande dit l'échec du collecteur). */
export const engineOfRun = (collected: { exitCode: number; stdout: string }): EngineSeen | null => {
  if (collected.exitCode !== 0) return null
  try {
    const raw: unknown = JSON.parse(collected.stdout)
    return typeof raw === 'object' && raw !== null ? engineOf((raw as Record<string, unknown>).moteur) : null
  } catch {
    return null
  }
}
