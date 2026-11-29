import { useRef, useState } from 'react'
import { ArrowDown, Check } from 'lucide-react'
import { canRetry, challengeAvailable, challengeTasks, competencyNames, type ChapterAnswers, type ChapterAssessmentState,
  type ChapterChallenge, type ChapterShieldTask, type ChallengeContext, type IndividualChallengeRecord } from '../chapters/shield'
import { assignOneUse } from '../state/shieldMatching'
import { DialogueLine } from './GamePanels'
import { canReviewShieldAnswers } from './shieldFeedback'
import { ShieldChoices } from './ShieldChoices'
import { Button, Modal } from './ui'

export function ChapterShieldProgress({ challenges, context, assessments, history, inProgress, onOpen }: {
  challenges: readonly ChapterChallenge[]
  context: ChallengeContext
  assessments: ChapterAssessmentState
  history: readonly ChapterAssessmentState[]
  inProgress: readonly string[]
  onOpen: (challenge: ChapterChallenge) => void
}) {
  return <>
    <ul className="chapter-shield-progress">
      {challenges.map(challenge => {
        const record = assessments[challenge.id]
        const available = challengeAvailable(challenge, context)
        const status = record ? 'Assessment completed' : inProgress.includes(challenge.id) ? 'In progress'
          : available ? 'Available' : 'Not encountered'
        return <li className="notebook-card" key={challenge.id}>
          <h3>{challenge.competency} · {competencyNames[challenge.competency]}</h3>
          <p>{status}</p>
          {record && <small>First assessment · {record.first.passed ? 'criterion met' : 'criterion not yet met'}</small>}
          {available && (!challenge.encounter || record)
            ? <Button className="secondary" onClick={() => onOpen(challenge)}>{record ? 'Review attempt' : challenge.title}</Button>
            : available && challenge.encounter && <small>{challenge.encounter.instruction}</small>}
        </li>
      })}
    </ul>
    {history.length > 0 && <details className="notebook-references">
      <summary>Previous solo assessments</summary>
      <ul>{history.map((run, index) => <li key={index}>
        Run {index + 1}
        <ul>{challenges.flatMap(challenge => {
          const record = run[challenge.id]
          return record ? [<li key={challenge.id}>{competencyNames[challenge.competency]} · first attempt {record.first.correct}/{record.first.total}
            {' · '}{record.first.passed ? 'criterion met' : 'criterion not yet met'}{record.retries.length > 0 && ` · ${record.retries.length} practice attempts`}</li>] : []
        })}</ul>
      </li>)}</ul>
    </details>}
  </>
}

export function ChapterShieldActivity({ challenge, context, record, reference, onSubmit, onClose }: {
  challenge: ChapterChallenge
  context: ChallengeContext
  record?: IndividualChallengeRecord
  reference?: React.ReactNode
  onSubmit: (answers: ChapterAnswers, number: number) => void
  onClose: () => void
}) {
  const tasks = challengeTasks(challenge, context.evidence)
  const [draft, setDraft] = useState<ChapterAnswers>({})
  const [active, setActive] = useState<string>()
  const [swapped, setSwapped] = useState(false)
  const [attemptNumber, setAttemptNumber] = useState<number | null>(() => record ? null : 1)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const latest = record?.retries.at(-1) ?? record?.first
  const editing = attemptNumber !== null && (latest?.number ?? 0) < attemptNumber
  const selectedText = (task: ChapterShieldTask) => task.choices.find(choice => choice.id === draft[task.id])?.text
  const ready = tasks.every(task => !!draft[task.id])

  function choose(task: ChapterShieldTask, answer: string) {
    if (task.bank) {
      const matches = tasks.filter(entry => entry.bank === task.bank)
      const bank = Object.fromEntries(matches.flatMap(entry => draft[entry.id] ? [[entry.id, draft[entry.id]]] : []))
      const { next, owner } = assignOneUse(bank, task.id, answer)
      const updated = { ...draft }
      for (const entry of matches) delete updated[entry.id]
      for (const [id, assigned] of Object.entries(next)) {
        if (assigned !== undefined) updated[id] = assigned
      }
      setDraft(updated)
      setSwapped(owner !== undefined)
    } else setDraft({ ...draft, [task.id]: answer })
    setActive(undefined)
    trigger.current?.focus()
  }

  function picker(task: ChapterShieldTask) {
    const selected = selectedText(task)
    return <section key={task.id} className="chapter-shield-task">
      <button className="ripple-slot lead-slot" type="button" aria-expanded={active === task.id}
        onClick={event => { trigger.current = event.currentTarget; setActive(active === task.id ? undefined : task.id) }}>
        <strong>{task.prompt}</strong>
        <span>{selected ? <><Check size={15} />{selected}</> : 'Choose a card'}</span>
      </button>
      {active === task.id && <ShieldChoices label={task.prompt} options={task.choices} selected={draft[task.id]}
        onChoose={answer => choose(task, answer)} />}
    </section>
  }

  return <Modal title={challenge.title} eyebrow={`${challenge.competency} · ${competencyNames[challenge.competency]}`}
    className="investigation-notebook chapter-shield-activity" onClose={onClose}>
    {challenge.encounter ? <DialogueLine portrait={challenge.encounter.resident} text={challenge.intro} /> : <p>{challenge.intro}</p>}
    {reference}
    {editing ? <form onSubmit={event => {
      event.preventDefault()
      if (ready && attemptNumber !== null) onSubmit(draft, attemptNumber)
    }}>
      {challenge.kind === 'encounter' ? tasks.map(task => <fieldset key={task.id} className="board-claim chapter-dialogue-options">
        <legend>{task.prompt}</legend>
        <ShieldChoices label={task.prompt} options={task.choices} selected={draft[task.id]} onChoose={answer => choose(task, answer)} />
      </fieldset>) : challenge.chains ? <div className="ripple-grid chapter-ripple-grid">
        {challenge.chains.map(chain => <section key={chain.id} className="spot-card ripple-card">
          <h3>{chain.text}</h3>
          {tasks.filter(task => task.chain === chain.id).map(task => <div key={task.id}>
            <ArrowDown size={16} aria-hidden="true" />{picker(task)}
          </div>)}
        </section>)}
      </div> : <div className="chapter-shield-tasks">{tasks.map(picker)}</div>}
      {challenge.kind === 'conversation' && <p className="lead-bubble" aria-live="polite">
        {tasks.map(selectedText).filter(Boolean).join(' ')}
      </p>}
      {swapped && <p role="status">The assigned cards moved to their new slots.</p>}
      <div className="modal-actions"><Button type="submit" className="primary" disabled={!ready}>
        {attemptNumber === 1 ? 'Submit response' : 'Submit practice'}
      </Button></div>
    </form> : latest && record && <>
      {challenge.encounter
        ? <DialogueLine portrait={challenge.encounter.resident} text={latest.passed ? challenge.feedback.met : challenge.feedback.practice} />
        : <p>{latest.passed ? challenge.feedback.met : challenge.feedback.practice}</p>}
      {challenge.feedback.story && <p>{challenge.feedback.story}</p>}
      <p className="investigation-feedback" role="status">
        {latest.number === 1 ? 'First assessment' : 'Practice attempt'} · {latest.correct}/{latest.total}
        {' · '}{latest.passed ? 'Criterion met' : 'Criterion not yet met'}
      </p>
      {latest.number > 1 && <p>Recorded first attempt · {record.first.correct}/{record.first.total}</p>}
      {canReviewShieldAnswers(false) && <ul className="chapter-shield-feedback">
        {tasks.filter(task => task.id in latest.answers && latest.answers[task.id] !== task.correct).map(task =>
          <li key={task.id}><strong>{task.prompt}</strong> {task.feedback}</li>)}
      </ul>}
      <div className="modal-actions">
        {canRetry(challenge, record) && <Button className="secondary" onClick={() => {
          setDraft({})
          setActive(undefined)
          setSwapped(false)
          setAttemptNumber(latest.number + 1)
        }}>Try again</Button>}
        <Button className="primary" onClick={onClose}>Continue investigation</Button>
      </div>
    </>}
  </Modal>
}
