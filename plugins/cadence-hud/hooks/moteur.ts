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
    nom = (os.environ.get('CADENCE_HUD_BOUCLE') or '').strip() or 'moteur' + '-boucle'
    noms = {nom, nom + '.sh'}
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
        moteur['runs'].append({'machine': l['machine'], 'projet': str(l.get('projet') or ''), 'lot': l['lot']})
if moteur is None:
    moteur = {'runs': [], 'revues': 0, 'actif': False, 'at': None, 'illisible': False}
# un passage en cours tient le verrou (pid et heure de démarrage, ou un pid seul), comme porteur() de moteur-etat.ts ; sinon la boucle vit peut-être entre deux passages
v = load(os.path.join(home, 'moteur', 'passage.verrou'))
if isinstance(v, int) and not isinstance(v, bool):
    v = {'pid': v}
if isinstance(v, dict) and isinstance(v.get('pid'), int) and v['pid'] > 0 and holder_alive(v['pid'], v.get('start')):
    moteur['actif'] = True
if not moteur['actif'] and boucle_vivante():
    moteur['actif'] = True
# sans état, sans passage ni boucle : pas de moteur sur cette machine, rien à dire
if not moteur['actif'] and not os.path.exists(etat_moteur):
    moteur = None
`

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
  }).map(r => ({ machine: r.machine, projet: typeof r.projet === 'string' ? r.projet : '', lot: r.lot }))
  return {
    runs,
    revues: typeof o.revues === 'number' && Number.isInteger(o.revues) && o.revues > 0 ? o.revues : 0,
    actif: o.actif === true,
    at: typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : null,
    illisible: o.illisible === true || runs.length !== o.runs.length,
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
