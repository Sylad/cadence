import type { EngineInterface } from 'claude-code'

import type { ShownRun } from '../types'
import { colorOfRun, runCells, RUNS_SHOWN } from './format'

type Elements = Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Box' | 'Text'>

/**
 * Les lignes des runs de la bande (sorties de register.tsx avec L956, qui y ajoutait les dépôts tenus).
 * L687 (D-1) : une ligne par run de cadence run, alignée comme les lots d'une vague : dépôt:lot, état, détail (modèle et durée ; coût), titre de la demande.
 * L802 (D-30) : seuls les runs VIVANTS ont leur ligne (RUNS_SHOWN au plus puis « … +N runs ») ; les finis (intégrés, interrompus, en attente d'un geste)
 * passent sur une ligne grise d'historique, sous la réponse à « puis-je fermer ? », au lieu d'être listés à égalité.
 */
export const runRowsOf = ({ Box, Text }: Elements, liveShown: readonly ShownRun[], at: number) => {
  const runList = liveShown.slice(0, RUNS_SHOWN).map(run => ({ run, ...runCells(run, at) }))
  const runLabelWidth = Math.max(0, ...runList.map(r => r.label.length))
  const runStatusWidth = Math.max(0, ...runList.map(r => r.status.length))
  const runDetailWidth = Math.max(0, ...runList.map(r => r.detail.length))
  return (
    runList.length > 0 && (
      <Box key="runs" flexDirection="column">
        {runList.map(r => (
          <Box key={`run-${r.run.id}`} flexDirection="row">
            <Box minWidth={6 + runLabelWidth} flexShrink={0}>
              <Text wrap="truncate-end" bold color="claude">
                ▶ run {r.label}
              </Text>
            </Box>
            <Box minWidth={2 + runStatusWidth} paddingLeft={2} flexShrink={0}>
              <Text wrap="truncate-end" color={colorOfRun(r.run)}>
                {r.status}
              </Text>
            </Box>
            {runDetailWidth > 0 && (
              <Box minWidth={2 + runDetailWidth} paddingLeft={2} flexShrink={0}>
                <Text wrap="truncate-end" dimColor>
                  {r.detail}
                </Text>
              </Box>
            )}
            <Box flexGrow={1} flexShrink={1} paddingLeft={2}>
              <Text wrap="truncate-end" color="subtle">
                {r.title}
              </Text>
            </Box>
          </Box>
        ))}
        {liveShown.length > RUNS_SHOWN && (
          <Text color="subtle" wrap="truncate-end">
            {'  '}… +{liveShown.length - RUNS_SHOWN} runs
          </Text>
        )}
      </Box>
    )
  )
}
