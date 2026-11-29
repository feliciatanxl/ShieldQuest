import { useState } from 'react'
import { sourceDefinitions, type InvestigationAction, type InvestigationState } from '../chapters/investigation'
import type { ChapterDefinition } from '../chapters/definition'
import { competencyNames } from '../chapters/shield'
import type { ChapterSessionView } from '../multiplayer/chapterContract'
import type { CooperationIntent, PrivateAssessmentView, PrivateTeamView, TeamActivityView, TeamBoardEdit } from '../multiplayer/cooperation'
import type { RoomPlayer } from '../multiplayer/protocol'
import { assignOneUse } from '../state/shieldMatching'
import { DialogueLine } from './GamePanels'
import { InvestigationEvidenceBoard } from './InvestigationNotebook'
import { Button, Modal } from './ui'

function PrivateAssessment({ assessment, pending, submit }: {
  assessment: PrivateAssessmentView
  pending: boolean
  submit: (responses: Readonly<Record<string, string>>, attempt: number, revision: number) => void
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [practice, setPractice] = useState(false)
  const { result, nextAttempt, tasks } = assessment
  const editing = nextAttempt === 1 || (practice && nextAttempt !== undefined)
  return <section className="notebook-card cooperative-assessment">
    <h3>{competencyNames[assessment.competency]}</h3>
    {assessment.awaitingTeam && <p role="status">Your response is recorded. Results appear when the team’s response window closes.</p>}
    {result && <>
      <p>First assessment · {result.first.correct}/{result.first.total} · {result.first.passed ? 'Criterion met' : 'Criterion not yet met'}</p>
      {assessment.feedback && <p>{assessment.feedback}</p>}
      {result.retries.length > 0 && <ul>
        {result.retries.map(attempt => <li key={attempt.number}>Practice {attempt.number - 1} · {attempt.correct}/{attempt.total}
          {attempt.passed ? ' · Criterion met' : ' · Criterion not yet met'}</li>)}
      </ul>}
      {nextAttempt && !editing && tasks.length > 0 && <Button className="secondary" disabled={pending}
        onClick={() => { setAnswers({}); setPractice(true) }}>Start Private Practice</Button>}
    </>}
    {!result && !assessment.awaitingTeam && !editing && <p>{tasks.length ? 'Compare the team’s clues first.' : 'A first response becomes available when the team reaches this activity.'}</p>}
    {editing && <form onSubmit={event => {
      event.preventDefault()
      if (nextAttempt && tasks.every(task => answers[task.id])) submit(answers, nextAttempt, assessment.revision)
    }}>
      <div className="cooperative-questions">
        {tasks.map(task => <label className="notebook-card" key={task.id}>
          {task.group && <small>{task.group}</small>}
          <span>{task.prompt}</span>
          <select data-task-id={task.id} value={answers[task.id] ?? ''} disabled={pending} onChange={event => {
            const choice = event.target.value
            setAnswers(previous => {
              if (!task.bank || !choice) return { ...previous, [task.id]: choice }
              const linked = tasks.filter(other => other.bank === task.bank)
              const bank = Object.fromEntries(linked.flatMap(other => previous[other.id] ? [[other.id, previous[other.id]]] : []))
              const { next } = assignOneUse(bank, task.id, choice)
              const updated = { ...previous }
              for (const other of linked) updated[other.id] = next[other.id] ?? ''
              return updated
            })
          }}>
            <option value="">Choose a response</option>
            {task.choices.map(choice => <option value={choice.id} key={choice.id}>{choice.text}</option>)}
          </select>
        </label>)}
      </div>
      <Button className="primary" type="submit" disabled={pending || !tasks.every(task => answers[task.id])}>
        {nextAttempt === 1 ? 'Submit Private Response' : 'Submit Practice'}
      </Button>
    </form>}
  </section>
}

function CardBoard({ activity, hand, pending, submit }: {
  activity: TeamActivityView
  hand: PrivateTeamView['cards']
  pending: boolean
  submit: (slotId: string, cardId: string) => void
}) {
  const [selected, select] = useState<string>()
  const card = hand.find(card => card.id === selected)
  const groups = [...new Set(activity.slots.map(slot => slot.group))]
  return <>
    <section className="notebook-card">
      <h3>My Cards</h3>
      <p>Drag a card or select it, then choose a matching slot.</p>
      <div className="cooperative-hand">
        {hand.map(item => <Button key={item.id} className="secondary" data-card-id={item.id} disabled={pending}
          aria-pressed={selected === item.id} draggable onDragStart={event => {
            event.dataTransfer.setData('text/plain', item.id)
            event.dataTransfer.effectAllowed = 'move'
            select(item.id)
          }} onClick={() => select(selected === item.id ? undefined : item.id)}>
          {item.label}{Object.values(activity.placements).some(placed => placed?.id === item.id) && <small>On the board</small>}
        </Button>)}
      </div>
    </section>
    <section className="cooperative-board">
      <h3>Shared Board</h3>
      {groups.map(group => <section key={group ?? 'board'} className="notebook-card cooperative-slots">
        {group && <h4>{group}</h4>}
        {activity.slots.filter(slot => slot.group === group).map(slot => {
          const placed = activity.placements[slot.id]
          function place(id?: string) {
            if (!pending && hand.some(item => item.id === id && item.bank === slot.bank)) {
              submit(slot.id, id!)
              select(undefined)
            }
          }
          return <button type="button" key={slot.id} className="ripple-slot lead-slot" data-slot-id={slot.id}
            aria-disabled={pending || !card || card.bank !== slot.bank} onClick={() => place(selected)}
            onDragOver={event => { if (!pending) event.preventDefault() }}
            onDrop={event => { event.preventDefault(); place(event.dataTransfer.getData('text/plain')) }}>
            <strong>{slot.label}</strong><span>{placed?.label ?? 'Empty slot'}</span>
          </button>
        })}
      </section>)}
    </section>
  </>
}

function boardAction(action: InvestigationAction, draft: InvestigationState['board']['draft']): TeamBoardEdit | undefined {
  if (action.type === 'board-select') return { type: 'select', evidence: action.evidence, selected: !draft.evidence.includes(action.evidence) }
  if (action.type === 'board-link') return { type: 'link', pair: action.pair,
    selected: !draft.links.some(link => link.includes(action.pair[0]) && link.includes(action.pair[1])) }
  if (action.type === 'board-verdict') return { type: 'verdict', claim: action.claim, verdict: action.verdict }
}

export function CooperativeActivities({ chapter, run, state, players, personal, pending, error, onIntent, onNotebook, onClose }: {
  chapter: ChapterDefinition
  run: ChapterSessionView
  state: InvestigationState
  players: readonly RoomPlayer[]
  personal?: PrivateTeamView
  pending: boolean
  error?: string
  onIntent: (intent: CooperationIntent) => void
  onNotebook: () => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<'Team' | 'My Assessment' | 'Results'>('Team')
  const [selectedResult, setSelectedResult] = useState<string>()
  const team = run.team
  const activity = team?.activity
  const privateReady = personal?.activityId === activity?.id && personal?.assignmentRevision === activity?.assignmentRevision
  const assessment = tab === 'Results' ? personal?.review?.id === selectedResult ? personal?.review
    : personal?.history[selectedResult ?? ''] : privateReady ? personal?.assessment : undefined
  const definition = chapter.investigation
  const active = activity && { runId: run.runId, challengeId: activity.id }
  const versioned = active && { ...active, expectedVersion: activity.revision }
  const challenge = activity && chapter.shield?.challenges.find(challenge => challenge.id === activity.id)
  const report = team?.report
  const awaitingJun = team?.completed.includes('minimart-hold-v1') && !team.completed.includes('minimart-influence-v1')
  const name = (id: string) => players.find(player => player.id === id)?.name ?? 'A teammate'
  const sources = definition ? sourceDefinitions(definition).filter(source => state.discovered.includes(source.id)) : []
  return <Modal title={report ? 'Investigation Report Filed' : activity?.title ?? 'Team Investigation'}
    className="investigation-notebook cooperative-activity" onClose={onClose}>
    <nav className="notebook-pages" aria-label="Team activity pages">
      {(['Team', 'My Assessment', 'Results'] as const).map(page => <Button key={page} className="secondary"
        aria-current={tab === page ? 'page' : undefined} onClick={() => setTab(page)}>{page}</Button>)}
      <Button className="secondary" onClick={onNotebook}>Notebook</Button>
    </nav>
    {error && <p className="investigation-feedback" role="status">{error}</p>}
    {tab === 'Team' && report && <div className="notebook-card">
      <h3>Preliminary finding</h3><p>{report.finding}</p>
      <h3>Reporting channel</h3><p>{report.channel}</p>
      <h3>Safe follow-up</h3><p>{report.followUp}</p>
      <h3>Verified sources</h3>
      <ul>{report.evidenceIds.map(id => <li key={id}>{sources.find(source => source.id === id)?.name ?? id}</li>)}</ul>
      <h3>Incident timeline</h3>
      <ol>{report.timelineIds.map(id => <li key={id}>{definition?.timeline.cards.find(card => card.id === id)?.title ?? id}</li>)}</ol>
    </div>}
    {tab === 'Team' && !report && !activity && <p>{awaitingJun
      ? 'Jun stays by the shelves. Ask why he felt he had to agree, then compare his account with the records.'
      : 'Review the team objectives and collect the records to continue.'}</p>}
    {tab === 'Team' && activity && active && versioned && <>
      {challenge?.encounter ? <DialogueLine portrait={challenge.encounter.resident} text={activity.intro} /> : <p>{activity.intro}</p>}
      {activity.phase === 'encounter' && <p>{activity.encounter}</p>}
      {activity.phase === 'assessment' && <p role="status">
        Private responses · {activity.assessedIds.filter(id => activity.eligibleIds.includes(id)).length}/{activity.eligibleIds.length} recorded
      </p>}
      {privateReady && personal?.clues.length ? <section className="notebook-card">
        <h3>My Clues</h3>
        {personal.clues.map(clue => <div key={clue.id}>
          <h4>{clue.label}</h4><p>{clue.text}</p>
          <Button className="secondary" data-clue-id={clue.id}
            disabled={pending || activity.sharedClues.some(shared => shared.id === clue.id)}
            onClick={() => onIntent({ ...active, type: 'TEAM_SHARE_CLUE', clueId: clue.id })}>Share {clue.label}</Button>
        </div>)}
      </section> : null}
      {activity.phase === 'assessment' && <Button className="primary" onClick={() => setTab('My Assessment')}>Open My Assessment</Button>}
      {activity.phase === 'board' && activity.puzzle === 'evidence-board' && activity.board && definition &&
        <InvestigationEvidenceBoard definition={definition} sources={sources} state={{ ...state, board: { ...state.board, draft: activity.board,
          feedback: activity.feedback ? [activity.feedback] : undefined } }} onAction={action => {
          if (pending) return
          if (action.type === 'board-submit') onIntent({ ...versioned, type: 'TEAM_CHALLENGE_REVIEW' })
          const edit = activity.board && boardAction(action, activity.board)
          if (edit) onIntent({ ...versioned, type: 'TEAM_BOARD_EDIT', edit })
        }} />}
      {activity.phase === 'board' && activity.puzzle !== 'evidence-board' && <>
        <CardBoard key={activity.id} activity={activity} hand={privateReady ? personal?.cards ?? [] : []} pending={pending}
          submit={(slotId, cardId) => onIntent({ ...versioned, type: 'TEAM_CHALLENGE_PLACE', slotId, cardId,
            expectedCardId: activity.placements[slotId]?.id ?? null,
            expectedSourceSlot: Object.keys(activity.placements).find(id => activity.placements[id]?.id === cardId) ?? null })} />
        {activity.feedback && <p role="status">{activity.feedback}</p>}
        <Button className="primary" disabled={pending || activity.slots.some(slot => !activity.placements[slot.id])}
          onClick={() => onIntent({ ...versioned, type: 'TEAM_CHALLENGE_REVIEW' })}>
          {activity.puzzle === 'report' ? 'File Team Report' : 'Review Team Board'}
        </Button>
      </>}
      {activity.roleRecoveryAvailable && <Button className="secondary" disabled={pending}
        onClick={() => onIntent({ ...active, type: 'TEAM_RECOVER_ROLES' })}>Recover Idle Roles</Button>}
      {activity.contribution && <p role="status">{name(activity.contribution.by)} {activity.contribution.text}.</p>}
      {activity.sharedClues.length > 0 && <section className="notebook-card">
        <h3>Shared Clues</h3>
        <ul>{activity.sharedClues.map(clue => <li key={clue.id}><strong>{clue.label}</strong> · {clue.text} <small>Shared by {name(clue.by)}</small></li>)}</ul>
      </section>}
    </>}
    {tab === 'Results' && <div className="cooperative-hand">
      {Object.values(personal?.history ?? {}).map(record => <Button key={record.id} className="secondary"
        aria-pressed={selectedResult === record.id} disabled={pending} onClick={() => {
          setSelectedResult(record.id)
          onIntent({ type: 'GET_CHAPTER_PRIVATE', runId: run.runId, challengeId: record.id })
        }}>{competencyNames[record.competency]}</Button>)}
      {!Object.keys(personal?.history ?? {}).length && <p>Your available assessment results appear here.</p>}
    </div>}
    {tab !== 'Team' && (assessment ? <PrivateAssessment key={assessment.id + ':' + assessment.nextAttempt} assessment={assessment} pending={pending}
      submit={(responses, attempt, revision) => onIntent({ type: 'INDIVIDUAL_ASSESSMENT_SUBMIT', runId: run.runId,
        challengeId: assessment.id, responses, attempt, revision })} /> : tab === 'My Assessment' && <p>
      {pending ? 'Retrieving your assessment…' : 'The current team activity has no private response form.'}
    </p>)}
  </Modal>
}
