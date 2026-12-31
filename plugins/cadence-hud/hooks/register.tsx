import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, Timer } from 'claude-code'

import type { AgentsSummary, CommandInfo, LotsNotice, ModelsSummary, Usage } from '../types'
import { benchOf, clientOf, isGitRepo, isRecord, NOTICE_LOOK, onlyBooleans, planStamps, runLotsOf, shippedFolded } from './aides'
import { COLLECTOR, DEFAULT_CAP, DELIVERIES, LAST_DELIVERIES, LAUNCH_FOLDER, publicationsOf } from './collect'
import { engineOfRun } from './moteur'
import { foundOf, liveAgents, publishFigures, REFRESH_MS, STALE_MS, STUCK_MS, usageOf, type Found } from './rafraichir'
import { commandRecord, nothingLive, signOfLife, verdictOf, withRegisteredLive, type Infos } from './fermer'
import { bancDetail, bancLine, enCoursLine, readBench } from './banc'
import { tenues } from './tenue'
import { runRowsOf } from './run-rows'
import { engineSlotsLine } from './places-moteur'
import { buildDecisions, decisionsOf, parseDeliveries } from './decisions'
import { buildDeliveries, deliveriesHeight, deliveriesOf, parseLastDeliveries } from './deliveries'
import { attributeTurn, bar, colorOfLot, colorOfPercent, commandsText, endedCommands, endedOwners, fit, expiredHolds,
  expiredHoldText, fitSegments, historyLine, holdAlive, holdText, isInside, k, launchFolder, limitLabel, liveHolds, modelsText, notifiedEnd,
  parseAmbiguous, RESET_BACK, isRunLive, shortModel, slotsLine, splitCommands, staleHoldText,
  startedCommand, stoppedTask, tourDue, trackCommand, untilReset, withoutIds } from './format'

import { jourCounter, jourRow, readJour, refreshJour, resetJour } from './jour'
import { lotRow } from './lot-row'
import { hudArgument, pollMachines, registerMachines, seenWithMachines } from './machines-pane'
import { registerCadence } from './cadence-pane'
import { readBoard } from './tour'
import { labelBoxOf, projectLabel } from './libelles'
import { lignesDuBloc } from './partage'
import { aucunLot, ligneDetail, pasLaPlace, projetsAbsents, repartition } from './repartition'
import { parseManifestVersion, parseVersions, VERSIONS, versionsText } from './versions'
import type { Versions } from './versions'
import { buildPanel, ellipsize, horsVue, isFolded, moreKey, moreText, movedText, parseMoveAsk, parseProjectMoveAsk,
  parseToggleAsk, planMove, priorityArgv, projectDetail, projectProgress, projectDir, projectsOf, rankerOf, readStamp, refusalReason } from './lots'
import type { PanelLot } from './lots'

/** Id du panneau des lots (`/hud lots`). */
const LOTS_PANE = 'lots'
/** Clé du `$.store` (gardé entre deux sessions) où le panneau des lots garde le repli choisi de chaque projet. */
const FOLDS_KEY = 'lotsFolds'
/** Clé du `$.store` où le panneau des lots garde les dépliages choisis (le reste d'un projet, les sous-lots d'un lot). */
const VIEWS_KEY = 'lotsViews'

const usage = atom({ plugin: 'cadence-hud', key: 'usage' } as const, null)
const agents = atom({ plugin: 'cadence-hud', key: 'agents' } as const, { running: 0, names: [] })
const commands = atom({ plugin: 'cadence-hud', key: 'commands' } as const, [])
const owners = atom({ plugin: 'cadence-hud', key: 'commandOwners' } as const, {})
const info = atom({ plugin: 'cadence-hud', key: 'commandInfo' } as const, {})
const models = atom({ plugin: 'cadence-hud', key: 'models' } as const, { byModel: {}, usdSeen: 0 })
/**
 * L855 (retrait des vagues R6) : le collecteur ne lit plus les vagues (aucune ne tourne depuis L850), ni la bande ni le panneau des lots n'en montrent ;
 * L980 : le bloc « lots en cours : budget et durée » (L414), qui ne lisait que des lots de vague, est retiré avec elles.
 */
const leadHolds = atom({ plugin: 'cadence-hud', key: 'leadHolds' } as const, [])
const liveRuns = atom({ plugin: 'cadence-hud', key: 'liveRuns' } as const, [])
/** Les runs de cadence run à montrer avec leur état (L687). */
const shownRuns = atom({ plugin: 'cadence-hud', key: 'shownRuns' } as const, [])
// L1193 : le moteur de lots vu du collecteur (ses runs sur toutes ses machines, ses revues, s'il vit) ; null sans moteur
const engine = atom({ plugin: 'cadence-hud', key: 'engine' } as const, null)
/** Le panneau des lots est ouvert (L687) : la bande ne répète pas l'historique du banc qu'il montre. */
const lotsOpen = atom({ plugin: 'cadence-hud', key: 'lotsOpen' } as const, false)
const slotCap = atom({ plugin: 'cadence-hud', key: 'slotCap' } as const, DEFAULT_CAP)
/** Le réglage CADENCE_MAX_SESSIONS seul (L802) : la ligne des créneaux dit l'écart quand le lead s'est borné plus bas. */
const slotSetting = atom({ plugin: 'cadence-hud', key: 'slotSetting' } as const, DEFAULT_CAP)
const lotsBoard = atom({ plugin: 'cadence-hud', key: 'lotsBoard' } as const, null)
// L1164 : pourquoi la dernière lecture du tour a échoué (délai, lancement, code de sortie, sortie illisible) ; null après une lecture réussie
const lotsFailure = atom({ plugin: 'cadence-hud', key: 'lotsFailure' } as const, null as string | null)
const lotsFolds = atom({ plugin: 'cadence-hud', key: 'lotsFolds' } as const, {})
const lotsViews = atom({ plugin: 'cadence-hud', key: 'lotsViews' } as const, {})
const lotsNotice = atom({ plugin: 'cadence-hud', key: 'lotsNotice' } as const, null)
const lotsDeliveries = atom({ plugin: 'cadence-hud', key: 'lotsDeliveries' } as const, [])
/** La dernière livraison de chaque projet (L415), lue du journal de `cadence deliver` avec les livraisons en échec. */
const lotsLast = atom({ plugin: 'cadence-hud', key: 'lotsLast' } as const, [])
const lotsAt = atom({ plugin: 'cadence-hud', key: 'lotsAt' } as const, 0)
// L1171 (D-67) : les versions de la ligne de titre du panneau des lots
const modVersion = atom({ plugin: 'cadence-hud', key: 'modVersion' } as const, null as string | null)
const cadenceVersions = atom({ plugin: 'cadence-hud', key: 'cadenceVersions' } as const, null as Versions | null)
const error = atom({ plugin: 'cadence-hud', key: 'error' } as const, null)
const banc = atom({ plugin: 'cadence-hud', key: 'banc' } as const, null)
const enCours = atom({ plugin: 'cadence-hud', key: 'enCours' } as const, null)
const publications = atom({ plugin: 'cadence-hud', key: 'publications' } as const, [])
const bancErreur = atom({ plugin: 'cadence-hud', key: 'bancErreur' } as const, null)
const isHidden = atom({ plugin: 'cadence-hud', key: 'isHidden' } as const, false)
const now = atom({ plugin: 'cadence-hud', key: 'now' } as const, 0)

/** Une tâche finie sort des commandes, avec celles que son sous-agent avait lancées ; propriétaires et fiches ne perdent
 *  QUE les identifiants retirés par cette fin : une commande en train de naître (propriétaire déjà écrit, pas encore
 *  comptée) n'est dans aucune liste et doit garder les siens. */
const endCommand = async ($: Parameters<typeof read>[0], ended: string): Promise<void> => {
  const o = await read($, owners)
  let removed: string[] = [ended]
  await update($, commands, (ids: string[]) => {
    const left = endedCommands(ids, o, ended)
    removed = [ended, ...ids.filter(i => !left.includes(i))]
    return left
  })
  await update($, owners, (cur: Record<string, string>) => withoutIds(cur, removed))
  await update($, info, (cur: Record<string, CommandInfo>) => withoutIds(cur, removed))
}

/** Le panneau des lots est ouvert (ni ouvert seul, ni deviné : le moteur le dit) ; une liste illisible vaut fermé. */
const isLotsOpen = ($: EngineInterface): Promise<boolean> => $.ui.panes().then(list => list.some(p => p.id === LOTS_PANE), () => false)

/** Replie le projet s'il est déplié et inversement ; le choix est gardé. Renvoie le nouvel état (vrai = replié), `undefined` si le projet n'est pas dans le tableau lu. */
const toggleFold = async ($: EngineInterface, project: string): Promise<boolean | undefined> => {
  const row = (await read($, lotsBoard))?.rows.find(r => r.project === project && !r.error)
  if (!row) return undefined
  const folded = !isFolded(project, row.lots ?? [], await read($, lotsFolds))
  const next = { ...(await read($, lotsFolds)), [project]: folded }
  await update($, lotsFolds, () => next)
  await $.store.set(FOLDS_KEY, next).catch(() => undefined) // accessoire : sans magasin, le choix vaut pour la session
  return folded
}

/** Déplie ce qui est replié et inversement (clé de moreKey ou openKey) ; le choix est gardé. */
const toggleView = async ($: EngineInterface, key: string): Promise<void> => {
  const current = await read($, lotsViews)
  const next = { ...current, [key]: !current[key] }
  await update($, lotsViews, () => next)
  await $.store.set(VIEWS_KEY, next).catch(() => undefined) // accessoire : sans magasin, le choix vaut pour la session
}

/** Garde le dernier mot du panneau sur un déplacement (fait, sans effet, ou refusé avec sa raison) : il s'affiche sous le titre. */
const say = ($: EngineInterface, text: string, kind: LotsNotice['kind']): Promise<void> =>
  update($, lotsNotice, () => ({ text, kind }) satisfies LotsNotice).then(() => undefined)

/** L'état de la bande après un rafraîchissement (L1223, sorti de refresh) ; rend l'ouverture du panneau des lots (fermé par sa croix, vu ici). */
type Round = { usage: Usage | null; agents: AgentsSummary; found: Found; collected: { exitCode: number; stdout: string }; at: number }
async function showRound($: EngineInterface, r: Round) {
  const { found, collected } = r
  await update($, usage, () => r.usage)
  await update($, agents, () => r.agents)
  await update($, leadHolds, () => found.holds)
  await update($, liveRuns, () => found.runs)
  await update($, publications, () => (collected.exitCode === 0 ? publicationsOf(collected.stdout) : [])) // L956 : les dépôts tenus
  // L1193 : un run du registre (compté par la ligne des créneaux) est vivant pour toute la bande, même sans rôle affiché ; le moteur vu du collecteur
  await Promise.all([update($, shownRuns, () => withRegisteredLive(found.shown, found.runs)), update($, engine, () => engineOfRun(collected))])
  const open = await isLotsOpen($)
  await update($, lotsOpen, () => open)
  await update($, slotCap, () => found.cap)
  await update($, slotSetting, () => found.setting)
  await update($, error, () => found.problem)
  await update($, now, () => r.at)
  void pollMachines($).catch(() => undefined) // revue L1120 : les autres machines (hud.machines), relues sans retenir la bande
  return open
}

/** Le banc de cadence 2 (Task 16) : un fichier lu, aucune commande cadence ; une lecture en échec garde les passages d'avant et dit pourquoi (bancErreur, L888/t1). */
async function showBench($: EngineInterface) {
  const bench = await readBench($)
  if (bench.ok) {
    await update($, banc, () => bench.value.passages)
    await update($, enCours, () => bench.value.running)
  }
  await update($, bancErreur, () => (bench.ok ? null : bench.error))
}

export const register: Register = on => {
  registerMachines(on) // L996 : le panneau des machines (/hud machines)
  registerCadence(on) // L888 : le panneau cadence (/hud panneau, son propre hook de commande, qui passe la main pour tout autre argument)
  let timer: Timer | undefined
  // L1223 : le rafraîchissement en vol (sa génération, son départ), la dernière génération lancée, la fin du dernier mené à son terme
  let inFlight: { gen: number; since: number } | undefined
  let refreshGen = 0
  let lastDone = 0
  let rearm: { arm: () => Promise<void>; now: () => Promise<number> } | undefined
  let [armedAt, healing] = [0, false]
  let isTouring = false
  let tourSignature: string | undefined
  let tourAt = 0
  let sessionCwd: string | undefined
  // le cwd de session.start tel quel : c'est lui que `cadence session context` retrouve (le dossier de lancement ne sert qu'à l'avancement)
  let startCwd: string | undefined
  let readTourNow: (() => Promise<void>) | undefined
  let isMoving = false
  // Le tableau lu est PÉRIMÉ depuis un `raf move` réussi jusqu'à la fin d'une relecture commencée après lui : `moveGen` compte les déplacements réussis,
  // `boardGen` celui qu'avait vu la relecture qui a écrit le tableau (une relecture déjà en vol au moment du move a lu l'ancien plan : elle ne rattrape pas).
  let moveGen = 0
  let boardGen = 0
  // Une relecture demandée pendant qu'une autre est en vol : à relancer à la fin de celle-ci
  let tourAgain = false
  const jour = jourCounter() // L1186 (D-69) : le compteur du jour du dossier lead, sous le travail en cours (exception à D-1 voulue par Sylvain)

  on('session.start', async ($, e, next) => {
    // Le dossier du tableau est celui de lancement, pas le dossier courant du shell : un cd du lead dans un sous-projet
    // (ou un rechargement à chaud qui revient avec ce dossier) ne le déplace pas (L154, vu 10-09 : une seule ligne).
    startCwd = e.cwd
    if (!sessionCwd || !isInside(e.cwd, sessionCwd)) {
      const r = await $.process.run(['python3', '-I', '-c', LAUNCH_FOLDER, e.cwd], { timeoutMs: 4_000 }).catch(() => undefined)
      sessionCwd = r && r.exitCode === 0 ? launchFolder(r.stdout, e.cwd) : e.cwd
    }
    tourSignature = undefined
    resetJour(jour)
    // L1171 (D-67) : la version du mod, celle de son plugin.json (que `cadence release` relève), lue une fois par session ; illisible : « ? », jamais une version recopiée
    const manifest = await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`).then(t => (typeof t === 'string' ? t : ''), () => '')
    await update($, modVersion, () => parseManifestVersion(manifest))
    // Une session démarre sans commande d'arrière-plan ; un rechargement à chaud du mod aussi (il refait session.start) :
    // le compte repart de zéro plutôt que de garder des identifiants dont la fin ne reviendra jamais (vu 08-10 : « 3 cmd »).
    await update($, commands, () => [])
    await update($, owners, () => ({}))
    await update($, info, () => ({}))
    // Le repli choisi dans le panneau des lots survit à la session ; un magasin illisible laisse les défauts.
    const kept = await $.store.get(FOLDS_KEY).catch(() => undefined)
    if (isRecord(kept)) await update($, lotsFolds, () => onlyBooleans(kept))
    const keptViews = await $.store.get(VIEWS_KEY).catch(() => undefined)
    if (isRecord(keptViews)) await update($, lotsViews, () => onlyBooleans(keptViews))
    const refresh = async () => {
      const startedAt = await $.clock.now().catch(() => undefined)
      // L1223 : un rafraîchissement en vol retient le suivant, sauf bloqué depuis STUCK_MS (une promesse jamais tenue le gardait pour toujours) ;
      // celui qui prend la main le rend caduc (génération) : ses écritures tardives ne passent plus
      if (startedAt === undefined || (inFlight && startedAt - inFlight.since < STUCK_MS)) return
      const gen = ++refreshGen
      inFlight = { gen, since: startedAt }
      try {
        const [u, collected, at] = await Promise.all([
          $.session.usage().catch(() => null),
          $.process.run(['python3', '-I', '-c', COLLECTOR], { timeoutMs: 4_000 }).catch(err => ({ exitCode: -1, stdout: '', stderr: String(err) })),
          $.clock.now(),
        ])
        // Les propriétaires puis la liste des agents sont lus APRÈS l'attente du collecteur (jusqu'à 4 s), dans cet ordre :
        // un propriétaire inscrit s'est lancé avant la lecture de la liste et y figure s'il tourne encore ; un sous-agent
        // lancé pendant l'attente n'est pas encore inscrit, donc jamais pris pour un disparu (liste lue avant l'attente :
        // sa première commande était retirée puis ajoutée sans fiche, « 1 cmd » pour toujours).
        const ownersNow = await read($, owners)
        let listed = true
        const list = await $.agent.list().catch(() => {
          listed = false
          return []
        })
        // un sous-agent fini (ou disparu) emporte ses commandes même si son avis de fin n'a pas été vu
        if (listed) for (const gone of endedOwners(ownersNow, list)) await endCommand($, gone)
        const nextUsage = usageOf(u)
        if (gen !== refreshGen) return
        await publishFigures($, nextUsage, startCwd, at)
        if (gen !== refreshGen) return
        const open = await showRound($, { usage: nextUsage, agents: liveAgents(list), found: foundOf(collected), collected, at })
        // L719 : le tour (plusieurs secondes par appel) ne nourrit que le panneau des lots : panneau fermé, il n'est pas lancé ; l'ouverture du panneau le relit
        // tout de suite (readTourNow). L855 : plus de vague dans la bande, plus de repli de ses lots clos (L609) à nourrir.
        if (open) void refreshProjects(at)
        void refreshDeliveries()
        void refreshJour($, jour, sessionCwd, at)
        await showBench($)
        if (gen === refreshGen) lastDone = Math.max(lastDone, at)
      } finally {
        if (inFlight?.gen === gen) inFlight = undefined
      }
    }

    // Les livraisons (L412, L415) : lues tant que le panneau des lots est ouvert, à chaque rafraîchissement (quelques `stat` par projet) : les échecs pour « ce qui attend une décision »,
    // la dernière de chaque projet pour son bloc ; un journal illisible n'en montre aucune.
    const refreshDeliveries = async () => {
      const folder = sessionCwd ?? null
      if (!folder || !(await isLotsOpen($))) return
      const [failed, latest] = await Promise.all([
        $.process.run(['python3', '-I', '-c', DELIVERIES, folder], { timeoutMs: 4_000 }).then(r => (r.exitCode === 0 ? parseDeliveries(r.stdout) : []), () => []),
        $.process.run(['python3', '-I', '-c', LAST_DELIVERIES, folder], { timeoutMs: 4_000 }).then(r => (r.exitCode === 0 ? parseLastDeliveries(r.stdout) : []), () => []),
      ])
      // le délai peut tomber après le déchargement du module : l'écriture est alors refusée et il n'y a plus rien à dire
      await update($, lotsDeliveries, () => failed).catch(() => undefined)
      await update($, lotsLast, () => latest).catch(() => undefined)
    }
    // Le tableau des plans vient de `cadence lead tour --json` : relu à chaque transition de vague, sinon toutes les minutes, tant que le panneau est ouvert
    // ou qu'une vague est dans la bande (L719). Il nourrit le panneau des lots (L401) et, dans la bande, seulement le repli des lots que le plan dit clos (L609) ;
    // l'avancement des projets n'est plus dans la bande (D-1). Hors de refresh() (un `cadence` lent ne retarde pas la bande) et sans effet sur `error` :
    // cadence absent = pas de tableau, les lots des vagues restent ouverts. Tant que le panneau est ouvert, la date de modification des plans fait aussi relire.
    const refreshProjects = async (at: number) => {
      const folder = sessionCwd ?? null
      if (isTouring || !folder) return
      const stamps = (await isLotsOpen($)) ? await planStamps($, folder) : ''
      const signature = stamps
      if (isTouring || !tourDue(tourSignature, tourAt, signature, at)) return
      isTouring = true
      tourSignature = signature
      tourAt = at
      const gen = moveGen // les déplacements réussis avant que ce tour lise le plan
      try {
        const r = await readBoard($, folder) // L1164 : le mode panneau du tour, le délai partagé, la cause d'un échec
        await update($, lotsFailure, () => (r.ok ? null : r.why))
        if (!r.ok) return
        await update($, lotsBoard, () => r.board)
        await update($, lotsAt, () => at)
        boardGen = gen
        // L1171 (D-67) : les versions relues avec le tour, qu'une mise en service pendant la session se voie au tour suivant ; un échec ne laisse pas l'ancienne lecture
        const v = await $.process.run(['python3', '-I', '-c', VERSIONS], { timeoutMs: 4_000 }).catch(() => undefined)
        await update($, cadenceVersions, () => (v && v.exitCode === 0 ? parseVersions(v.stdout) : {}))
        // L855 : le temps habituel d'un lot (L414) se lisait dans le journal de la vague vivante ; sans vague, il n'est plus lu (le panneau n'a plus de lot de vague en cours).
      } catch {
        // readBoard ne rejette pas : seule une écriture d'état rejette, le module déchargé pendant la lecture (rechargement, fin de session) ; plus rien à dire
      } finally {
        isTouring = false
        if (tourAgain) {
          tourAgain = false
          void readTourNow?.()
        }
      }
    }
    // Relit tout de suite, sans attendre le minuteur : à l'ouverture du panneau, après un déplacement réussi.
    // Un tour déjà en vol a lu le plan avant la demande : un autre suit à sa fin, on ne se contente pas de lui.
    readTourNow = async () => {
      tourSignature = undefined
      if (isTouring) {
        tourAgain = true
        return
      }
      await refreshProjects(await $.clock.now())
    }

    // L1223 (#86) : inscrit `/hud`, pose le minuteur, rafraîchit ; ici, après chaque compactage et par `heal` (avec ce `$`, comme le minuteur :
    // le chargeur ne passe `$` qu'aux fonctions du haut du fichier). Remplace le minuteur (jamais deux), rend caduc le rafraîchissement en vol.
    const arm = async () => {
      armedAt = await $.clock.now().catch(() => armedAt)
      refreshGen++
      inFlight = undefined
      await $.command.register({
        name: 'hud',
        description: 'Affiche ou masque la bande cadence-hud ; « /hud cmd » liste les commandes d\'arrière-plan comptées, « /hud lots » ouvre ou ferme le panneau des lots, « /hud lots <projet> » y replie ou déplie un projet, « /hud machines » ouvre ou ferme le panneau des machines, « /hud panneau » ouvre ou ferme le panneau cadence (ce qui t\'attend, la chaîne des lots en cours)',
      })
      timer?.cancel()
      timer = $.clock.every(REFRESH_MS, () => void refresh().catch(() => undefined))
      void refresh().catch(() => undefined)
    }
    rearm = { arm, now: () => $.clock.now() }
    await arm()
    return next(e)
  })

  // L1223 : le filet, lancé sans attendre par les événements ; réarme quand ni rafraîchissement abouti ni réarmement depuis STALE_MS (pas deux
  // réarmements en moins de STALE_MS, même quand la cause persiste). Rien avant session.start.
  const heal = async () => {
    if (!rearm || healing) return
    healing = true
    try {
      const at = await rearm.now()
      if (at - Math.max(lastDone, armedAt) > STALE_MS) await rearm.arm()
    } finally {
      healing = false
    }
  }
  const healLater = () => void heal().catch(() => undefined)

  // L1223 (issue #86) : après un compactage, le mod se réarme d'office (minuteur, `/hud`) : c'est là que la publication s'était tue le 17-12.
  on('session.compact', async (_$, e, next) => {
    const result = await next(e)
    void rearm?.arm().catch(() => undefined)
    return result
  })

  // Chaque fin de tour (boucle principale et sous-agents) attribue ses tokens au modèle qui a répondu, et la
  // part du coût de session apparue depuis la dernière fin de tour. Deux tours qui finissent ensemble se
  // partagent le coût au mieux ; la somme des parts reste égale au total de /cost.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    healLater()
    const used = e.usage
    if (!used) return result
    const total = await $.session
      .usage()
      .then(u => u.cost?.usd)
      .catch(() => undefined)
    const name = shortModel(used.model)
    const tokens = used.input_tokens + used.output_tokens + used.cache_read_input_tokens + used.cache_creation_input_tokens
    await update($, models, (m: ModelsSummary) => attributeTurn(m, name, tokens, total))
    return result
  })

  // Les commandes d'arrière-plan sont celles que l'app range dans « commandes en arrière-plan » : Bash lancé en
  // arrière-plan et Monitor, ceux des sous-agents aussi (leurs appels passent par ici avec leur `agentId`). Elles
  // naissent au résultat de l'appel, finissent par la notification de la tâche ou par TaskStop.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    healLater()
    if (!('result' in result) || result.isError) return result
    const started = startedCommand(e.tool, result.result)
    if (started) {
      // le propriétaire d'abord, la commande en dernier : une fin tombant entre les écritures ne trouve pas encore la commande
      // dans `commands` et ne la retire pas, mais elle laisse propriétaire et fiche (endCommand ne retire que ses propres ids) :
      // si c'était la fin de son sous-agent, le filet de refresh (endedOwners) la retire au tour suivant
      const agent = e.agentId
      if (agent) await update($, owners, (o: Record<string, string>) => ({ ...o, [started]: agent }))
      // sans horloge, la commande est comptée quand même (sans fiche : la bande l'écrit « sans fin vue », faute d'âge)
      const since = await $.clock.now().catch(() => undefined)
      if (since !== undefined) await update($, info, (cur: Infos) => ({ ...cur, [started]: commandRecord(e.tool, e, result.result, since) }))
      await update($, commands, (ids: string[]) => trackCommand(ids, started, true))
    } else {
      const stopped = stoppedTask(e.tool, result.result, e)
      if (stopped) await endCommand($, stopped)
    }
    return result
  }).catch(
    // la tenue de registre est accessoire : une écriture d'état qui échoue perd une ligne du HUD, le résultat de l'outil passe
    ($, e, next) => next(e),
  )

  on('prompt.submit', async ($, e, next) => {
    healLater()
    const ended = notifiedEnd(e.origin, e.text)
    // revue L1193 (17-12, défaut 2) : sinon, un événement d'un Monitor est un signe de vie, sans lequel un persistant passe muet au bout de 6 h
    await (ended ? endCommand($, ended) : signOfLife(e.origin, e.text, () => $.clock.now(), f => update($, info, f)))
    return next(e)
  }).catch(
    // idem : le prompt part même si la tenue de registre échoue
    ($, e, next) => next(e),
  )

  on('command.run', { command: 'hud' }, async ($, e) => {
    const arg = e.args.trim()
    if (arg === 'cmd') {
      const [ids, i, o, at] = await Promise.all([read($, commands), read($, info), read($, owners), $.clock.now()])
      return { text: commandsText(ids, i, o, at) }
    }
    // `projets` (l'ancien argument, D-1 suite de L716) et `machines` (L996) : machines-pane.tsx
    const other = await hudArgument($, arg)
    if (other) return other
    if (arg.startsWith('lots ')) {
      const project = arg.slice(5).trim()
      if (!(await read($, lotsBoard))) {
        // panneau fermé et sans vague, le tour ne tourne pas tout seul (L719) : la demande le lance
        void readTourNow?.()
        return { text: 'les plans ne sont pas encore lus : réessayez dans un instant.' }
      }
      const folded = await toggleFold($, project)
      if (folded === undefined) {
        const names = ((await read($, lotsBoard))?.rows ?? []).filter(r => !r.error).map(r => r.project)
        return { text: `projet inconnu : ${fit(project, 40)} (projets : ${names.join(', ') || 'aucun'})` }
      }
      return { text: `${project} ${folded ? 'replié' : 'déplié'}.` }
    }
    if (arg === 'lots') {
      if (await isLotsOpen($)) {
        await $.ui.close({ id: LOTS_PANE })
        await update($, lotsOpen, () => false)
        return { text: 'panneau des lots fermé.' }
      }
      // demandé par la commande, le panneau est placé à toute largeur : c'est le moteur qui décide (`presentation.columns` ne décrit pas la place d'un panneau, sur desktop notamment)
      const opened = await $.ui.open({ id: LOTS_PANE, title: 'Lots' })
      if (!opened.isPlaced) return { text: `panneau des lots non placé : ${opened.reason}` }
      await update($, lotsOpen, () => true)
      void readTourNow?.()
      return { text: 'panneau des lots ouvert (/hud lots pour le fermer).' }
    }
    // un argument inconnu ne bascule pas la bande : se tromper d'argument ne doit pas la faire disparaître sans un mot
    if (arg !== '') return { text: `argument inconnu : ${fit(arg, 40)} (attendu : cmd, lots, machines, panneau)` }
    const hidden = !(await read($, isHidden))
    await update($, isHidden, () => hidden)

    return { text: hidden ? 'cadence-hud masquée (/hud pour la réafficher).' : 'cadence-hud affichée.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, isHidden))) return next(e)

    const [u, a, cmds, cmdInfo, m, problem, at, allHolds, runs, cap, bench, running, allShownRuns, paneOpen, setting, pubs, jourText, seen] =
      await Promise.all([
      read($, usage), read($, agents), read($, commands), read($, info), read($, models), read($, error), read($, now), read($, leadHolds),
      read($, liveRuns), read($, slotCap), read($, banc), read($, enCours), read($, shownRuns), read($, lotsOpen), read($, slotSetting),
      read($, publications), readJour($), read($, engine).then(e => seenWithMachines($, e)),
    ])
    // L687 (D-1) : panneau des lots ouvert, la bande ne répète pas ce qu'il montre — les lots en cours de chaque projet (l'arbre) et l'historique du banc (son bloc « Banc »).
    // L716 : elle garde la ligne du banc en cours (vivante, comme les runs : le panneau ne la porte plus).
    // D-1, suite de L716 (règle de Sylvain du 13-11) : la bande ne montre que le travail en cours — runs, vagues, sessions, créneaux, banc en cours —, jamais l'avancement
    // des projets, panneau ouvert ou fermé : il est dans le panneau, à côté de chaque projet de l'ordre des projets.
    const benchLine = paneOpen ? null : bancLine(bench)
    const runningLine = enCoursLine(running, at)
    const holds = liveHolds(allHolds, at)
    const lateHolds = expiredHolds(allHolds, at)
    const held = tenues(pubs, running) // L956 (D-49) : un dépôt tenu par une publication ou le banc (dès que runningLine) se voit
    const rienAMontrer = u === null && problem === null && holds.length === 0 && nothingLive(runs, cmds, seen) // L1193 : moteur, commandes
    if (rienAMontrer && allShownRuns.length === 0 && lateHolds.length === 0 && !benchLine && held.length === 0) return next(e)

    const ambiguous = parseAmbiguous(await $.env.get('CADENCE_HUD_AMBIGUOUS'))
    const { Box, Text } = $.ui.resolve(e)
    const width = Math.max(20, e.props.bodyColumns)
    const sep = <Text dimColor>{'  │  '}</Text>
    const pct = (p: number | undefined) => (p === undefined ? '  -' : `${String(p).padStart(3)} %`)

    const SEP = '  │  '
    // La première ligne est UN seul Text (une Box en ligne replierait chaque segment séparément quand la fenêtre
    // est étroite) : ses segments optionnels tombent par priorité jusqu'à tenir dans la largeur, du moins utile
    // (noms des agents, puis heures de remise à zéro, puis modèles, coût, agents) au plus utile (fenêtres de quota) ; le contexte reste toujours.
    const segments: { key: string; text: string; drop: number; back?: number; requires?: string; node: RenderChildren }[] = []
    if (u) {
      const ctx = `${bar(u.percent)} ${pct(u.percent)}`
      segments.push({
        key: 'ctx',
        text: `ctx ${ctx} ${k(u.tokens)}/${k(u.window)}`,
        drop: 0,
        node: (
          <Text key="ctx">
            <Text dimColor>ctx </Text>
            <Text color={colorOfPercent(u.percent, 50, 75)} bold>
              {ctx}
            </Text>
            <Text dimColor>
              {' '}
              {k(u.tokens)}/{k(u.window)}
            </Text>
          </Text>
        ),
      })
      for (const l of u.limits) {
        segments.push({
          key: l.kind,
          text: `${SEP}${limitLabel(l.kind)} ${pct(l.percentUsed)}`,
          drop: 1,
          node: (
            <Text key={l.kind}>
              {sep}
              <Text dimColor>{limitLabel(l.kind)} </Text>
              <Text color={colorOfPercent(l.percentUsed)} bold>
                {pct(l.percentUsed)}
              </Text>
            </Text>
          ),
        })
        const [reset, key] = [untilReset(l.resetsAt, at), `${l.kind}-reset`]
        if (reset) segments.push({ key, text: ` ${reset}`, drop: 5, back: RESET_BACK, requires: l.kind, node: <Text key={key} dimColor> {reset}</Text> })
      }
      if (u.usd !== undefined) {
        const usd = `$${u.usd.toFixed(2)}`
        segments.push({
          key: 'usd',
          text: `${SEP}${usd}`,
          drop: 3,
          node: (
            <Text key="usd">
              {sep}
              <Text dimColor>{usd}</Text>
            </Text>
          ),
        })
      }
      if (Object.keys(m.byModel).length > 0) {
        const text = fit(modelsText(m), 40)
        segments.push({
          key: 'models',
          text: `${SEP}${text}`,
          drop: 4,
          node: (
            <Text key="models">
              {sep}
              <Text dimColor>{text}</Text>
            </Text>
          ),
        })
      }
      if (a.running > 0) {
        const label = `⚙ ${a.running} agent${a.running > 1 ? 's' : ''}`
        segments.push({
          key: 'agents',
          text: `${SEP}${label}`,
          drop: 2,
          node: (
            <Text key="agents">
              {sep}
              <Text color="claude" bold>
                {label}
              </Text>
            </Text>
          ),
        })
        const names = fit(a.names.slice(0, 4).join(', '), 40)
        if (names) segments.push({ key: 'agent-names', text: ` ${names}`, drop: 6, requires: 'agents', node: <Text key="agent-names" dimColor> {names}</Text> })
      }
      const { live: liveCmds, stale: staleCmds } = splitCommands(cmds, cmdInfo, at)
      if (liveCmds.length > 0) {
        const label = `${liveCmds.length} cmd`
        segments.push({
          key: 'commands',
          text: `${SEP}${label}`,
          drop: 2,
          node: (
            <Text key="commands">
              {sep}
              <Text color="claude" bold>
                {label}
              </Text>
            </Text>
          ),
        })
      }
      if (staleCmds.length > 0) {
        const label = `${staleCmds.length} cmd sans fin vue`
        segments.push({
          key: 'stale-commands',
          text: `${SEP}${label}`,
          drop: 3,
          node: (
            <Text key="stale-commands">
              {sep}
              <Text dimColor>{label}</Text>
            </Text>
          ),
        })
      }
    }
    const contextRow = u && (
      <Text key="usage" wrap="truncate-end">
        {fitSegments(segments, width, ambiguous).map(s => s.node)}
      </Text>
    )

    // L687 (D-1), L802 (D-30) : une ligne par run de cadence run VIVANT (run-rows.tsx) ; les finis passent sur la ligne grise d'historique ; L1120 : puis les runs délégués
    const liveShown = allShownRuns.filter(isRunLive)
    const runRows = runRowsOf($.ui.resolve(e), liveShown, at, seen)

    // comme `cadence lead tour` : la ligne des créneaux (sur le plafond appliqué, L802 ; les places du moteur quand il vit, L1329), puis une ligne par session que le lead a inscrite.
    // Une session échue que rien de vivant ne porte (L802) n'est plus une alerte rouge parmi le travail en cours : elle descend, grise, dans l'historique.
    const slots = engineSlotsLine(seen, runs.length, holds.length, at) ?? slotsLine(holds, cap, runs, setting, seen)
    const aliveLate = lateHolds.filter(hold => holdAlive(hold, a.names, allShownRuns))
    const staleLate = lateHolds.filter(hold => !holdAlive(hold, a.names, allShownRuns))
    const leadRows = (slots || aliveLate.length > 0) && (
      <Box key="lead" flexDirection="column">
        {slots && (
          <Text color="subtle" wrap="wrap">
            {slots}
          </Text>
        )}
        {holds.map(hold => (
          <Text key={`hold-${hold.label}`} dimColor wrap="truncate-end">
            {'  '}
            {holdText(hold, at)}
          </Text>
        ))}
        {aliveLate.map(hold => (
          <Text key={`late-${hold.label}`} color={colorOfLot('failed')} wrap="truncate-end">
            {expiredHoldText(hold, at)} · tourne encore
          </Text>
        ))}
      </Box>
    )

    // L802 (D-30) : « puis-je fermer ? » d'un coup d'œil. Ne compte que ce qui vit : la session elle-même quand elle travaille, les vagues vivantes, les runs
    // tenus par un processus, les sous-agents qui travaillent, les commandes d'arrière-plan en cours, les sessions du lead non échues, le banc en cours.
    // L1193 : les runs de la ligne des créneaux ET ceux affichés vivants (jamais moins que « runs cadence run : N »), le moteur, les moniteurs
    const verdict = verdictOf(
      { session: e.props.isWorking, agents: a.running, holds: holds.length, bench: !!runningLine, engine: seen, blind: problem !== null },
      { registered: runs, shown: allShownRuns, cmds, info: cmdInfo, at },
    )
    const history = historyLine(allShownRuns, at)

    return (
      <Box flexDirection="column">
        {contextRow}
        {runRows}
        {leadRows}
        {/* L716 : le passage en cours est vivant, comme les runs */}
        {runningLine && (
          <Text key="banc-en-cours" color={runningLine.color} wrap="truncate-end">
            {runningLine.text}
          </Text>
        )}
        {held.map(t => <Text key={`tenu-${t.projet}`} color="warning" wrap="truncate-end">{`⏸ ${t.text}`}</Text>)}
        {jourRow(Text, jourText(sessionCwd, at))}
        <Text key="fermer" color={verdict.live ? 'claude' : 'success'} bold wrap="truncate-end">
          {verdict.text}
        </Text>
        {/* L802 : l'historique, en retrait et en gris, sous la réponse : rien de ce qui suit ne tourne */}
        {history && (
          <Text key="historique" color="subtle" wrap="truncate-end">
            {'  '}
            {history}
          </Text>
        )}
        {staleLate.map(hold => (
          <Text key={`stale-${hold.label}`} color="subtle" wrap="truncate-end">
            {'  '}
            {staleHoldText(hold, at)}
          </Text>
        ))}
        {benchLine && (
          <Text key="banc" color={benchLine.color} wrap="truncate-end">
            {benchLine.text}
          </Text>
        )}
        {problem && (
          <Text color="warning" dimColor>
            cadence-hud : {fit(problem, width - 14)}
          </Text>
        )}
      </Box>
    )
  })

  // Le dépôt d'un lot (ou d'une sous-tâche) posté par la région Client du panneau (L402) : contrôlé contre le tableau lu, puis `raf move` dans le projet.
  // L'écran est trié par état (L410), pas dans l'ordre du plan : un lot ne se réordonne qu'à l'intérieur de son groupe d'affichage (en cours, libres, le reste) — un dépôt sur un lot
  // d'un autre groupe est refusé sans appeler raf (planMove), un dépôt qui laisse l'ordre du groupe tel qu'il est n'appelle pas raf et le dit (« déjà »). Ces jugements se font sur le
  // tableau lu : tant qu'il est périmé (un `raf move` a réussi, la relecture commencée après lui n'est pas finie — `cadence lead tour` prend plusieurs secondes), on ne juge pas « déjà » : raf tranche.
  on('ui.message', async ($, e, next) => {
    if (e.requestId !== LOTS_PANE) return next(e)
    const board = await read($, lotsBoard)
    // la bascule des sous-lots d'un lot (L411), postée par la région parce que c'est elle qui reçoit le pointeur et le clavier de ses lignes
    const toggle = parseToggleAsk(e.data, board?.rows ?? [])
    if (toggle) {
      await toggleView($, toggle.key)
      return {}
    }
    // l'ordre des projets (L449) : posté par la région des projets, réécrit dans la liste priority: du cadence.yaml du dossier par `cadence lead priority`
    const projectAsk = parseProjectMoveAsk(e.data, board?.rows ?? [])
    if (projectAsk) {
      if (isMoving) return {}
      const folder = sessionCwd ?? null
      if (!folder) {
        await say($, 'dossier des plans inconnu : rien n\'a été déplacé', 'refused')
        return {}
      }
      isMoving = true
      try {
        const r = await $.process.run(priorityArgv(folder, projectAsk), { cwd: folder, timeoutMs: 10_000 }).catch(() => undefined)
        if (!r) await say($, 'cadence n’a pas pu être lancé (absent du PATH ou sans réponse) : l’ordre des projets n’a pas changé', 'refused')
        else if (r.exitCode !== 0) await say($, refusalReason(r.stderr, r.exitCode, 'cadence lead priority'), 'refused')
        else if (/rien à changer/.test(r.stdout)) await say($, `${projectAsk.id} est déjà ${projectAsk.place === 'before' ? 'avant' : 'après'} ${projectAsk.target}`, 'unchanged')
        else {
          await say($, movedText('project', projectAsk, await isGitRepo($, folder)), 'done')
          void readTourNow?.()
        }
      } finally {
        isMoving = false
      }
      return {}
    }
    const ask = parseMoveAsk(e.data)
    const project = board?.rows.find(r => r.project === ask?.project && !r.error)
    if (!ask || !board || !project || isMoving) return {}
    const plan = planMove(project.lots ?? [], ask, rankerOf(project), boardGen !== moveGen)
    if (!plan) return {}
    if (plan.kind === 'refused') {
      await say($, plan.reason, 'refused')
      return {}
    }
    if (plan.kind === 'unchanged') {
      await say($, plan.text, 'unchanged')
      return {}
    }
    const folder = sessionCwd ?? null
    if (!folder) {
      await say($, 'dossier des plans inconnu : rien n\'a été déplacé', 'refused')
      return {}
    }
    isMoving = true
    try {
      const dir = projectDir(folder, ask.project, board.rows)
      const r = await $.process.run(plan.argv, { cwd: dir, timeoutMs: 10_000 }).catch(() => undefined)
      if (!r) await say($, `raf move n’a pas pu être lancé (raf absent du PATH ou sans réponse) : rien n’a été déplacé`, 'refused')
      else if (r.exitCode !== 0) await say($, refusalReason(r.stderr, r.exitCode), 'refused')
      else {
        await say($, movedText('lot', ask, await isGitRepo($, dir)), 'done')
        moveGen += 1 // le tableau est périmé jusqu'à la fin d'une relecture commencée maintenant
        void readTourNow?.()
      }
    } finally {
      isMoving = false
    }
    return {}
  })

  // Le panneau des lots (L401) : lecture seule, l'arbre des lots non clos de chaque projet du dossier (lead tour --json).
  on('ui.render', { component: 'Pane', requestId: LOTS_PANE }, async ($, e) => {
    const [board, failure, readAt, at, folds, views, notice, deliveries, latest, bench, runsNow, hudVersion, versions] = await Promise.all([
      read($, lotsBoard), read($, lotsFailure), read($, lotsAt), read($, now), read($, lotsFolds), read($, lotsViews), read($, lotsNotice),
      read($, lotsDeliveries), read($, lotsLast), read($, banc), read($, shownRuns), read($, modVersion), read($, cadenceVersions),
    ])
    const table = $.ui.resolve(e)
    const { Box, Text, Button } = table
    // les surfaces sans région Client (mobile, éditeur) dessinent les lots sans les réordonner
    const Client = clientOf(table, e.surface)
    const columns = Math.max(20, e.props.bodyColumns)
    const header = (
      <Text key="header" wrap="truncate-end">
        <Text bold>Lots</Text>
        <Text dimColor>
          {'  '}{Client ? 'glisser un lot, ou Alt+↑ / Alt+↓' : 'lecture seule'}{readStamp(board, readAt, failure)}{`  ${versionsText(hudVersion, versions)}`}
        </Text>
      </Text>
    )
    const footer = (
      <Text key="footer" dimColor wrap="truncate-end">
        /hud lots pour fermer
      </Text>
    )
    const message = (text: string, color: 'error' | 'subtle') => (
      <Text key="message" color={color} wrap="wrap">
        {text}
      </Text>
    )

    // « ce qui attend une décision » (L412) : au plus la moitié du corps ; L855 : les livraisons en échec seules (les décisions de vague sont parties avec elles)
    const bodyRows = e.props.scroll.bodyRows
    const decisions = buildDecisions(decisionsOf(deliveries), columns, Math.max(3, Math.floor(bodyRows / 2)))
    // « dernière livraison par projet » (L415), sous les décisions : ce que les décisions laissent de la moitié du corps
    const deliveryRows = deliveriesOf(latest, board, at)
    const shipped = buildDeliveries(deliveryRows, columns, deliveriesHeight(deliveryRows.length, bodyRows, decisions.lines.length))
    // les 5 derniers passages du banc de cadence 2 (Task 16), sous les livraisons, et le passage en cours avant eux ; rien sans historique
    // L716 : la ligne du passage en cours est dans la bande, qui ne cède pas sa place ; le panneau garde l'historique
    const benchDetail = bench && bench.length > 0 ? bancDetail(bench) : []
    const { lines: benchLines, folded: benchFolded } = benchOf(benchDetail, bench?.length ?? 0)

    // le partage de la hauteur (L712, L717) et la place de l'ordre des projets (L1171) : repartition.ts
    // L687 : les lots que joue un run vivant de cadence run (le dossier de son dépôt fait le projet, comme pour une vague)
    const runLots = runLotsOf(runsNow)
    const panelInput = board && !board.outdated ? { rows: board.rows, columns, folds, views, runs: runLots } : undefined
    const tailles = { decisions: decisions.lines.length, livraisons: shipped.lines.length, banc: benchLines.length }
    const { share, ordered, orderNeed } = repartition(bodyRows, panelInput, tailles, Client !== undefined)
    const rouges = deliveryRows.filter(r => r.status === 'rouge').length
    const decisionLines = lignesDuBloc(decisions.lines, decisions.lines[0], share.decisions)
    const shippedLines = lignesDuBloc(shipped.lines, shippedFolded(shipped.lines[0], rouges, columns), share.livraisons)
    const benchShown = lignesDuBloc(benchLines, benchFolded, share.banc)

    const decisionBlock = decisionLines.length > 0 && (
      <Box key="decisions" flexDirection="column">
        {decisionLines.map((l, i) => (
          <Text key={`d${i}`} bold={l.tone === 'title'} dimColor={l.tone === 'subtle'} color={l.tone === 'error' ? 'error' : undefined} wrap="truncate-end">
            {l.text}
          </Text>
        ))}
      </Box>
    )
    const deliveriesBlock = shippedLines.length > 0 && (
      <Box key="deliveries" flexDirection="column">
        {shippedLines.map((l, i) => (
          <Text key={`v${i}`} bold={l.tone === 'title'} color={l.tone === 'error' ? 'error' : undefined} wrap="truncate-end">
            {l.text}
          </Text>
        ))}
      </Box>
    )
    const benchBlock = benchShown.length > 0 && (
      <Box key="banc" flexDirection="column">
        {benchShown.map((l, i) => (
          <Text key={`b${i}`} bold={l.bold === true} color={l.color} wrap="truncate-end">
            {l.text}
          </Text>
        ))}
      </Box>
    )

    let body: RenderChildren
    if (board?.outdated) {
      body = message('Lots indisponibles : cadence est trop ancien, mettez-le à jour.', 'error')
    } else if (board === null) {
      body = failure ? message(`Lots illisibles : cadence lead tour, ${failure}. Nouvelle lecture dans une minute.`, 'error') : message('Lecture des plans…', 'subtle')
    } else {
      // l'ordre des projets (L449) : une région de plus, son titre et une ligne par projet, quand le partage lui a fait sa place (L1171, plus haut)
      // D-1, suite de L716 : chaque projet de l'ordre porte sa barre d'avancement ; sans lui, la barre est sur la ligne du projet dans l'arbre (jamais deux fois, jamais dans la bande)
      const ranked = projectsOf(board.rows)
      const room = bodyRows - decisionLines.length - shippedLines.length - benchShown.length
      const order = ordered && Client && [
        <Text key="order" dimColor wrap="truncate-end">ordre des projets (priority:) — glisser, ou Alt+↑ / Alt+↓</Text>,
        <Client key="projects" module="./projects-list.tsx" props={{ projects: ranked.map(r => ({ name: r.project, detail: projectDetail(r), ...projectProgress(r) })) }} width="100%" />,
      ]
      const panel = buildPanel({ ...panelInput!, height: room - (order ? orderNeed : 0), finis: !order })
      // « aucun lot » ne se dit que d'un dossier sans lot non clos (ses projets finis gardent leur ligne au-dessus, L1171) ; un arbre qui a des lots mais pas la place
      // d'en montrer un le dit (pasLaPlace) ; L1205 : sous les barres des projets finis qu'il montre, à la place de la ligne de ce qui manque, jamais à leur place
      // revue L1119 : sous les barres, la ligne est coupée en fin (truncate-end) : elle prend la largeur du panneau ; seule, elle passe à la ligne (message)
      const [manque, pied] = [pasLaPlace(panel, board.rows, panel.lines.length > 0 ? columns : Infinity), horsVue(panel, columns)]
      if (manque && panel.lines.length === 0) {
        body = message(manque, 'error')
      } else {
        // une région Client par projet : on ne réordonne qu'à l'intérieur de son projet
        const rows: RenderChildren[] = []
        let run: PanelLot[] = []
        let runProject = ''
        const flush = () => {
          if (run.length === 0) return
          rows.push(
            Client ? (
              <Client key={`lots:${runProject}`} module="./lots-list.tsx" props={{ project: runProject, lines: run }} width="100%" />
            ) : (
              <Box key={`r${rows.length}`} flexDirection="column">
                {run.map((l, j) => lotRow(table, l, `l${j}`, l.subs ? { onToggle: () => void toggleView($, l.subs!.key) } : {}))}
              </Box>
            ),
          )
          run = []
        }
        const labelBox = labelBoxOf(panel.lines, Boolean(order))
        panel.lines.forEach((line, i) => {
          if (line.kind === 'lot') {
            run.push(line)
            return
          }
          flush()
          // le bouton « + N lots » / « moins » du reste d'un projet (L411) ferme la région de ses lots : les lots cachés derrière lui ne sont pas des lignes, on ne les vise pas
          if (line.kind === 'more') {
            rows.push(
              <Box key={`m${i}`} paddingLeft={2}>
                <Button key={`more:${line.project}`} plain onPress={() => void toggleView($, moreKey(line.project))}>
                  {moreText(line.hidden, line.expanded)}
                </Button>
              </Box>,
            )
            return
          }
          runProject = line.name
          // D-1, suite de L716 : sans la région « ordre des projets » (panneau trop court pour elle), la barre d'avancement passe sur la ligne du projet dans l'arbre ;
          // avec elle, la ligne de l'arbre n'en a pas (jamais deux fois la même barre dans le panneau, jamais dans la bande)
          const progress = order ? undefined : projectProgress(board.rows.find(r => r.project === line.name) ?? { project: line.name, error: '' })
          rows.push(
            <Box key={`p${i}`} flexDirection="row">
              {/* L1171 : le libellé dans une boîte de la largeur du plus long, toutes les barres de l'arbre commencent à la même colonne */}
              <Box key={`label:${line.name}`} {...labelBox} flexShrink={0}>
                {line.folded === undefined ? (
                  <Text bold wrap="truncate-end">
                    {line.name}
                  </Text>
                ) : (
                  <Button key={`fold:${line.name}`} plain onPress={() => void toggleFold($, line.name)}>
                    {projectLabel(line)}
                  </Button>
                )}
              </Box>
              {line.error ? (
                <Text color="error" wrap="truncate-end">
                  {'  '}
                  {ellipsize(line.error, columns - line.name.length - 2)}
                </Text>
              ) : (
                <Text dimColor wrap="truncate-end">
                  {'  '}
                  {progress && <Text color={progress.color}>{progress.bar.replace(/▯/g, '')}</Text>}
                  {progress && `${progress.bar.replace(/▮/g, '')} ${progress.figures} · `}
                  {ligneDetail(line, board.rows.find(r => r.project === line.name))}
                </Text>
              )}
            </Box>,
          )
        })
        flush()
        body = (
          <Box key="tree" flexDirection="column">
            {order}
            {rows}
            {/* ce qui manque, les lots en cours d'abord (L712) : jamais un lot en cours absent sans une ligne qui le compte ; ni un projet fini sans sa ligne (L1171) */}
            {(manque || panel.more > 0 || panel.closHors > 0 || projetsAbsents(panel) > 0) && (
              <Text dimColor={!manque && panel.enCours === 0} color={manque ? 'error' : panel.enCours > 0 ? 'warning' : undefined} wrap="truncate-end">{manque ?? pied}</Text>
            )}
            {aucunLot(board.rows) && message('Aucun lot non clos dans les projets de ce dossier.', 'subtle')}
          </Box>
        )
      }
    }
    const result = notice && (
      <Text key="notice" color={NOTICE_LOOK[notice.kind].color} wrap="wrap">
        {NOTICE_LOOK[notice.kind].glyph}
        {notice.text}
      </Text>
    )
    return (
      <Box flexDirection="column">
        {header}
        {result}
        {decisionBlock}
        {deliveriesBlock}
        {benchBlock}
        {body}
        {footer}
      </Box>
    )
  })
}
