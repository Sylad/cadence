// ── L1171 (D-67) : les versions dans la ligne de titre du panneau des lots — celle du mod, celle du cadence en service et le sha court de sa copie ──

/**
 * Le lecteur des versions (python3 -I) : la première ligne de `cadence --version` (le cadence du PATH, celui que le mod lance), le nom du dossier où pointe
 * `~/.local/share/cadence/service` (le sha de la copie mise en service, `releases/<sha>`), et si le cadence du PATH est bien cette copie (`enService`).
 * Un JSON sur une ligne ; ce qui ne se lit pas est absent, jamais deviné.
 */
export const VERSIONS = String.raw`
import json, os, shutil, subprocess
out = {}
try:
    r = subprocess.run(['cadence', '--version'], capture_output=True, text=True, timeout=3)
    first = r.stdout.strip().splitlines() if r.returncode == 0 else []
    if first:
        out['version'] = first[0].strip()
except Exception:
    pass
service = os.path.expanduser('~/.local/share/cadence/service')
try:
    out['service'] = os.path.basename(os.readlink(service).rstrip('/'))
except OSError:
    pass
found = shutil.which('cadence')
real = os.path.realpath(service)
out['enService'] = bool(found) and os.path.islink(service) and os.path.realpath(found).startswith(real + os.sep)
print(json.dumps(out))
`

/** Ce que le lecteur a lu ; `{}` : rien de lisible. */
export type Versions = { version?: string; service?: string; enService?: boolean }

/** Lit la sortie du lecteur : une version courte et sans contrôle, un sha hexadécimal (sinon tu), le booléen enService ; toute autre sortie ne dit rien. */
export const parseVersions = (stdout: string): Versions => {
  let data: unknown
  try {
    data = JSON.parse(stdout)
  } catch {
    return {}
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return {}
  const d = data as Record<string, unknown>
  const out: Versions = {}
  if (typeof d.version === 'string' && /^[\w.+-]{1,40}$/.test(d.version)) out.version = d.version
  if (typeof d.service === 'string' && /^[0-9a-f]{7,40}$/.test(d.service)) out.service = d.service
  if (typeof d.enService === 'boolean') out.enService = d.enService
  return out
}

/**
 * Le texte des versions du titre : « cadence-hud 0.9.1 · cadence 3.2.1 (64f1bb5) ». `mod` : la version du plugin.json du mod (null : illisible) ;
 * `lu` : null tant que le lecteur n'a pas répondu (rien sur cadence). Un cadence du PATH qui n'est pas la copie en service le dit : « (hors service) ».
 */
export const versionsText = (mod: string | null, lu: Versions | null): string => {
  const hud = `cadence-hud ${mod ?? '?'}`
  if (lu === null) return hud
  const sha = lu.enService === false ? ' (hors service)' : lu.service ? ` (${lu.service.slice(0, 7)})` : ''
  return `${hud} · cadence ${lu.version ?? '?'}${sha}`
}

/** La version du mod, lue dans son plugin.json (`$.plugin.root`) : `release` la relève à chaque publication, elle n'est donc pas recopiée dans le code. */
export const parseManifestVersion = (text: string): string | null => {
  try {
    const v = (JSON.parse(text) as { version?: unknown }).version
    return typeof v === 'string' && /^[\w.+-]{1,40}$/.test(v) ? v : null
  } catch {
    return null
  }
}
