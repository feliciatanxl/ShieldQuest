import { useEffect, useRef, useState } from 'react'
import type { ChapterDefinition } from '../chapters/definition'
import { objectiveStatus } from '../chapters/progress'
import { meetsDiscoveryRequirements, milestoneProgress, newInvestigationState, sourceDefinitions,
  type WitnessStatement } from '../chapters/investigation'
import type { ChapterSessionView, ChapterStoryIntent } from '../multiplayer/chapterContract'
import type { CooperationIntent, PrivateTeamView } from '../multiplayer/cooperation'
import type { RoomPlayer } from '../multiplayer/protocol'
import { CooperativeActivities } from './CooperativeActivities'
import { MissionTimer } from './MissionTimer'
import { InvestigationNotebook } from './InvestigationNotebook'
import { EvidenceInspection, WitnessInterview } from './InvestigationPanels'
import { Button, Modal } from './ui'

export type SharedInvestigationPanel = { type: 'notebook' | 'cooperation' } | { type: 'evidence' | 'witness'; id: string }

export function SharedChapterInvestigation({ chapter, run, playerId, players, personal, panel, pending, error, receivedAt, onPanel, onIntent }: {
  chapter: ChapterDefinition
  run: ChapterSessionView
  playerId: string
  players: readonly RoomPlayer[]
  personal?: PrivateTeamView
  panel?: SharedInvestigationPanel
  pending: boolean
  error?: string
  receivedAt: number
  onPanel: (panel?: SharedInvestigationPanel) => void
  onIntent: (intent: ChapterStoryIntent | CooperationIntent) => void
}) {
  const definition = chapter.investigation
  const { notebook, contributors, story, completedObjectiveIds } = run.investigation
  const [notification, setNotification] = useState<string>()
  const [response, setResponse] = useState<{ witness: string; statement: WitnessStatement }>()
  const previous = useRef(notebook.discovered)
  const activity = run.team?.activity
  useEffect(() => {
    if (activity?.phase === 'assessment' || activity?.phase === 'discussion') setNotification(`Team activity available · ${activity.title}`)
  }, [activity?.id, activity?.phase, activity?.title])
  useEffect(() => {
    const added = notebook.discovered.filter(id => !previous.current.includes(id))
    previous.current = notebook.discovered
    const last = added.reverse().find(id => contributors[id] && contributors[id].playerId !== playerId)
    const source = last && definition && sourceDefinitions(definition).find(entry => entry.id === last)
    if (last && source) setNotification(`${contributors[last].name} recorded ${source.name}.`)
  }, [contributors, definition, notebook.discovered, playerId])
  useEffect(() => {
    if (!notification) return
    const timeout = window.setTimeout(() => setNotification(undefined), 4200)
    return () => window.clearTimeout(timeout)
  }, [notification])
  useEffect(() => { if (panel?.type !== 'witness') setResponse(undefined) }, [panel])

  const snapshot = run.clock
  const clock = { elapsedMs: snapshot.elapsedMs, runningSince: snapshot.runningSinceServerMs === null ? null
    : receivedAt - Math.max(0, snapshot.serverNowMs - snapshot.runningSinceServerMs) }
  if (!definition) return null
  const seed = newInvestigationState(definition, run.difficulty)
  const state = { ...seed, ...notebook, timeline: run.team?.timeline
    ? { ...seed.timeline, solved: true, order: run.team.timeline } : seed.timeline }
  const evidence = panel?.type === 'evidence' && definition.evidence.find(entry => entry.id === panel.id)
  const witness = panel?.type === 'witness' && definition.witnesses.find(entry => entry.id === panel.id)
  const recorded = evidence && state.discovered.includes(evidence.id)
  const objectives = chapter.objectives.flatMap(objective => {
    const status = objectiveStatus(objective, { completed: completedObjectiveIds })
    return status === 'locked' ? [] : [{ objective, status }]
  })
  const core = definition.milestones.find(milestone => milestone.objective === 'investigate-minimart')
  const coreProgress = core && milestoneProgress(core, state)
  function close() { onPanel(undefined) }
  return <>
    <div className="shared-case-hud">
      <MissionTimer clock={clock} rules={snapshot} />
      <Button className="chapter-exit dark-panel" onClick={() => onPanel({ type: 'notebook' })}>Notebook</Button>
      {run.team && <Button className="chapter-exit dark-panel" onClick={() => onPanel({ type: 'cooperation' })}>
        {run.team.report ? 'Filed Report' : 'Team Activity'}
      </Button>}
      <details className="dark-panel shared-case-objectives">
        <summary>Team Objectives {coreProgress && <small>{coreProgress.current}/{coreProgress.total} records</small>}</summary>
        <ul>{objectives.map(({ objective, status }) => {
          const milestone = definition.milestones.find(entry => entry.objective === objective.id)
          const progress = milestone && milestoneProgress(milestone, state)
          return <li key={objective.id}>{objective.title}
            {status === 'complete' ? ' · Complete' : progress && milestone && 'sources' in milestone ? ` · ${progress.current}/${progress.total}` : ''}</li>
        })}</ul>
      </details>
    </div>
    {notification && <p className="shared-case-feedback dark-panel" role="status">{notification}</p>}
    {panel?.type === 'notebook' && <InvestigationNotebook definition={definition} state={state} story={story}
      contributors={contributors} boardReady={false} readOnlyTimeline onAction={() => {}} onClose={close} />}
    {panel?.type === 'cooperation' && <CooperativeActivities chapter={chapter} run={run} state={state} players={players}
      personal={personal} pending={pending} error={error} onIntent={onIntent} onNotebook={() => onPanel({ type: 'notebook' })} onClose={close} />}
    {evidence && (recorded || !meetsDiscoveryRequirements(evidence.requires, state, story)
      ? <EvidenceInspection entry={evidence} definition={definition} state={state} story={story} shared added={!!recorded} onClose={close} />
      : <Modal title={evidence.name} onClose={close}>
        <p role="status">{pending ? 'Checking with the team…' : error ?? 'Move closer to inspect this record.'}</p>
        <div className="modal-actions"><Button className="primary" onClick={close}>Done</Button></div>
      </Modal>)}
    {witness && <WitnessInterview witness={witness} state={state} story={story} shared busy={pending}
      feedback={error ?? (!pending && response?.statement.id === 'jun-pressure' && !notebook.discovered.includes('jun-pressure')
        ? 'Jun shared parts of this account privately. Use Team Activity when the witness objective is complete.' : undefined)} onClose={close}
      reply={response?.witness === witness.id && notebook.discovered.includes(response.statement.id)
        ? { statement: response.statement, added: true } : undefined}
      onAsk={(question, statement) => {
        setResponse({ witness: witness.id, statement })
        onIntent({ type: 'CHAPTER_INTERVIEW', runId: run.runId, witness: witness.id, question })
      }} />}
  </>
}
