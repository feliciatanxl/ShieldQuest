import { useState, type ReactNode } from 'react'
import { BookOpen, Check, GripVertical, Link2 } from 'lucide-react'
import { discoveredTimeline, meetsDiscoveryRequirements, sourceDefinitions, timelineHint,
  type EvidenceSource, type InvestigationAction, type InvestigationDefinition, type InvestigationState,
  type WitnessStatement } from '../chapters/investigation'
import { locationNames, statementKinds } from './InvestigationPanels'
import { Button, Modal } from './ui'

type Page = 'Evidence' | 'Witnesses' | 'Timeline' | 'Notes' | 'Evidence Board' | 'SHIELD'
type Contributors = Readonly<Record<string, { name: string }>>
type PuzzleProps = {
  definition: InvestigationDefinition
  state: InvestigationState
  sources: readonly EvidenceSource[]
  onAction: (action: InvestigationAction) => void
}

function SourceCard({ source, sources, contributors }: { source: EvidenceSource; sources: readonly EvidenceSource[]; contributors?: Contributors }) {
  const related = sources.filter(entry => source.related?.includes(entry.id))
  const image = 'image' in source && typeof source.image === 'string' ? source.image : undefined
  return <article className="notebook-card">
    <h3>{source.name}</h3>
    <small>{locationNames[source.location]}</small>
    {contributors?.[source.id] && <small>Recorded by {contributors[source.id].name}</small>}
    {image && <img className="investigation-image" src={image} alt="" />}
    <p>{source.description}</p>
    {related.length > 0 && <small>Related observations · {related.map(entry => entry.name).join(', ')}</small>}
  </article>
}

function References({ sources }: { sources: readonly EvidenceSource[] }) {
  return <details className="notebook-references">
    <summary>Review collected evidence</summary>
    <div className="notebook-list">{sources.map(source => <SourceCard key={source.id} source={source} sources={sources} />)}</div>
  </details>
}

function TimelinePuzzle({ definition, state, sources, onAction, onBoard }: PuzzleProps & { onBoard?: () => void }) {
  const { timeline } = state
  const [selected, select] = useState<string>()
  const [hint, setHint] = useState<string>()
  const [feedback, setFeedback] = useState(false)
  const limit = definition.timeline.modes[state.difficulty].hints
  const nextHint = timelineHint(definition, timeline.order)

  function swap(from: string, to: string) {
    onAction({ type: 'timeline-swap', from, to })
    setHint(undefined)
    setFeedback(false)
    select(undefined)
  }

  return <>
    <p>{timeline.solved ? 'The sources support this order.' : 'Arrange the cards from earliest to latest. Drag a card, or select two cards to swap them.'}</p>
    <References sources={sources.filter(source => source.timelineEvent)} />
    <ol className="case-timeline">
      {timeline.order.map((id, index) => {
        const card = definition.timeline.cards.find(entry => entry.id === id)
        if (!card) return null
        return <li key={id}>
          <Button className="secondary" disabled={timeline.solved} draggable={!timeline.solved}
            aria-pressed={selected === id}
            onDragStart={event => { event.dataTransfer.setData('text/plain', id); event.dataTransfer.effectAllowed = 'move'; select(id) }}
            onDragOver={event => { if (!timeline.solved) event.preventDefault() }}
            onDragEnd={() => select(undefined)}
            onDrop={event => { event.preventDefault(); swap(event.dataTransfer.getData('text/plain'), id) }}
            onClick={() => { if (selected && selected !== id) swap(selected, id); else select(selected ? undefined : id) }}>
            <span className="case-position">{index + 1}</span><span>{card.title}</span>
            {timeline.solved ? <Check size={17} aria-hidden="true" /> : <GripVertical size={17} aria-hidden="true" />}
          </Button>
        </li>
      })}
    </ol>
    {hint && <p className="investigation-feedback" role="status">{hint}</p>}
    {feedback && !timeline.solved && <p className="investigation-feedback" role="status">
      Some events are out of order. Compare their times in the records and witness statements, then try again.
    </p>}
    <div className="chapter-actions">
      {timeline.solved ? onBoard && <Button className="primary" onClick={onBoard}>Open Evidence Board</Button> : <>
        <Button className="primary" onClick={() => {
          setFeedback(true)
          select(undefined)
          onAction({ type: 'timeline-submit' })
        }}>Check Order</Button>
        <Button className="secondary" disabled={!nextHint || (limit !== null && timeline.hintsUsed >= limit)} onClick={() => {
          if (!nextHint) return
          setHint(`Position ${nextHint.position}. ${nextHint.card.hint}`)
          onAction({ type: 'timeline-hint' })
        }}>Timeline Hint{limit !== null && ` · ${limit - timeline.hintsUsed} left`}</Button>
      </>}
    </div>
  </>
}

export function InvestigationEvidenceBoard({ definition, state, sources, onAction }: PuzzleProps) {
  const { board } = state
  const [anchor, setAnchor] = useState<string>()
  const name = (id: string) => sources.find(source => source.id === id)?.name ?? id
  const linked = board.draft.evidence
  if (board.solved) return <section className="notebook-card" role="status">
    <h3>Preliminary finding recorded</h3>
    <p>{definition.board.finding}</p>
    <h3>Evidence in your finding</h3>
    <ul>{linked.map(id => <li key={id}>{name(id)}</li>)}</ul>
    <ol>{state.timeline.order.map(id => <li key={id}>{definition.timeline.cards.find(card => card.id === id)?.title}</li>)}</ol>
  </section>
  return <>
    <References sources={sources} />
    <details className="notebook-references">
      <summary>Review reconstructed timeline</summary>
      <ol>{state.timeline.order.map(id => <li key={id}>{definition.timeline.cards.find(card => card.id === id)?.title}</li>)}</ol>
    </details>
    <h3>Choose sources for the finding</h3>
    <div className="board-sources">
      {sources.map(source => <Button key={source.id} className="secondary" aria-pressed={linked.includes(source.id)}
        onClick={() => {
          if (anchor === source.id) setAnchor(undefined)
          onAction({ type: 'board-select', evidence: source.id })
        }}>{source.name}</Button>)}
    </div>
    <h3>Link related observations</h3>
    <p>Select two included sources that support each other.</p>
    <div className="board-sources">
      {linked.map(id => <Button key={id} className="secondary" aria-label={`Link ${name(id)}`} aria-pressed={anchor === id}
        onClick={() => {
          if (anchor && anchor !== id) onAction({ type: 'board-link', pair: [anchor, id] })
          setAnchor(anchor ? undefined : id)
        }}><Link2 size={15} aria-hidden="true" />{name(id)}</Button>)}
    </div>
    {board.draft.links.length > 0 && <ul className="board-links">
      {board.draft.links.map(pair => <li key={pair.join(':')}>
        <span>{name(pair[0])} ↔ {name(pair[1])}</span>
        <Button className="secondary" aria-label={`Remove link between ${name(pair[0])} and ${name(pair[1])}`}
          onClick={() => onAction({ type: 'board-link', pair })}>Remove</Button>
      </li>)}
    </ul>}
    <h3>Sort the conclusions</h3>
    {definition.board.claims.map(claim => <fieldset className="board-claim" key={claim.id}>
      <legend>{claim.text}</legend>
      <div className="board-sources">
        <Button className="secondary" aria-pressed={board.draft.verdicts[claim.id] === 'supported'}
          onClick={() => onAction({ type: 'board-verdict', claim: claim.id, verdict: 'supported' })}>Supported</Button>
        <Button className="secondary" aria-pressed={board.draft.verdicts[claim.id] === 'unsupported'}
          onClick={() => onAction({ type: 'board-verdict', claim: claim.id, verdict: 'unsupported' })}>Unproven</Button>
      </div>
    </fieldset>)}
    {board.feedback?.length ? <ul className="investigation-feedback board-feedback" role="status">
      {board.feedback.map(item => <li key={item}>{item}</li>)}
    </ul> : null}
    <div className="chapter-actions"><Button className="primary" onClick={() => onAction({ type: 'board-submit' })}>Review Findings</Button></div>
  </>
}

export function InvestigationNotebook({ definition, state, story, onAction, onClose, boardReady = true, shield,
  initialShield = false, activities, contributors, readOnlyTimeline = false }: {
  definition: InvestigationDefinition
  state: InvestigationState
  story: readonly string[]
  onAction: (action: InvestigationAction) => void
  onClose: () => void
  boardReady?: boolean
  shield?: ReactNode
  initialShield?: boolean
  activities?: Partial<Record<Page, ReactNode>>
  contributors?: Contributors
  readOnlyTimeline?: boolean
}) {
  const timelineReady = story.includes(definition.midStory.completedBy)
  const [page, setPage] = useState<Page>(initialShield ? 'SHIELD'
    : state.timeline.solved && boardReady ? 'Evidence Board' : timelineReady && !readOnlyTimeline ? 'Timeline' : 'Evidence')
  const [showHint, setShowHint] = useState(false)
  const sources = sourceDefinitions(definition).filter(source => state.discovered.includes(source.id))
  const findings = sources.filter(source => source.category !== 'statement')
  const pages: Page[] = ['Evidence', 'Witnesses', 'Timeline', 'Notes']
  if (state.timeline.solved && boardReady) pages.push('Evidence Board')
  if (shield) pages.push('SHIELD')
  const timelineEvents = discoveredTimeline(definition, state)
  const allCards = timelineEvents.length === definition.timeline.cards.length
  const nextHint = definition.hints.find(hint => !state.discovered.includes(hint.untilFound))
  const questions = definition.notes.filter(note => meetsDiscoveryRequirements(note.requires, state, story) &&
    (!note.resolvedBy || !meetsDiscoveryRequirements(note.resolvedBy, state, story)))
  const puzzleProps = { definition, state, sources, onAction }

  return <Modal title="Investigation Notebook" className="investigation-notebook" onClose={onClose}>
    <nav className="notebook-pages" aria-label="Notebook pages">
      {pages.map(entry => <Button key={entry} className="secondary" aria-current={page === entry ? 'page' : undefined}
        onClick={() => setPage(entry)}>{entry}</Button>)}
    </nav>
    {activities?.[page]}
    {page === 'SHIELD' && shield}
    {page === 'Evidence' && (findings.length
      ? <div className="notebook-list">{findings.map(source => <SourceCard key={source.id} source={source} sources={sources} contributors={contributors} />)}</div>
      : <p>Inspect objects in the minimart or nearby estate to add your observations.</p>)}
    {page === 'Witnesses' && <div className="notebook-list">
      {!state.interviews.length && <p>Interview a witness to record their answers here.</p>}
      {state.interviews.map(record => {
        const witness = definition.witnesses.find(entry => entry.id === record.witness)
        const question = witness?.questions.find(entry => entry.id === record.question)
        const statement: WitnessStatement | undefined = question?.answers.find(entry => entry.id === record.statement)
        return witness && statement && question && <section key={statement.id} className="notebook-witness">
          <h3>{witness.name}</h3><p>{question.text}</p><small>{statementKinds[statement.kind]}</small>
          <SourceCard source={statement} sources={sources} contributors={contributors} />
        </section>
      })}
    </div>}
    {page === 'Timeline' && readOnlyTimeline && state.timeline.solved && <ol>
      {state.timeline.order.map(id => <li key={id}>{definition.timeline.cards.find(card => card.id === id)?.title}</li>)}
    </ol>}
    {page === 'Timeline' && !(readOnlyTimeline && state.timeline.solved) && (timelineReady && allCards && !readOnlyTimeline ? <TimelinePuzzle {...puzzleProps}
      onBoard={boardReady ? () => setPage('Evidence Board') : undefined} /> : <>
      <p>{readOnlyTimeline ? 'Review these observations while your team reconstructs the timeline.'
        : 'Events you uncover appear here. Review the new information to put them in order.'}</p>
      <ul>{timelineEvents.map(event => <li key={event.id}>{event.title}</li>)}</ul>
    </>)}
    {page === 'Notes' && <>
      {state.board.solved ? <p>{definition.board.finding}</p> : <>
        <h3>Unresolved questions</h3>
        <ul>{questions.map(note => <li key={note.question}>{note.question}</li>)}</ul>
      </>}
      {sources.some(source => source.related?.some(id => sources.some(entry => entry.id === id))) &&
        <References sources={sources.filter(source => !!source.related?.length)} />}
      {nextHint && <Button className="secondary" onClick={() => setShowHint(value => !value)} aria-expanded={showHint}>
        <BookOpen size={16} aria-hidden="true" />{showHint ? 'Hide Exploration Hint' : 'Show Exploration Hint'}
      </Button>}
      {showHint && nextHint && <p className="investigation-feedback" role="status">{nextHint.text}</p>}
    </>}
    {page === 'Evidence Board' && state.timeline.solved && boardReady && <InvestigationEvidenceBoard {...puzzleProps} />}
  </Modal>
}
