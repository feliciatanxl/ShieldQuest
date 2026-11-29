import { useState } from 'react'
import { competencyNames } from '../chapters/shield'
import { competencies, type AssessmentForm, type AssessmentIntent, type AssessmentReceipt } from '../multiplayer/assessment'
import { Button, Modal } from './ui'

function AssessmentQuestions({ form, pending, onSubmit }: {
  form: AssessmentForm; pending: boolean; onSubmit: (responses: Record<string, string>) => void
}) {
  const [responses, setResponses] = useState<Record<string, string>>({})
  return <form className="lobby-form" onSubmit={event => { event.preventDefault(); onSubmit(responses) }}>
    <h3>{competencyNames[form.competency]}</h3>
    <p>{form.scenario}</p>
    {form.questions.map(question => <label key={question.id}>{question.prompt}
      <select required disabled={pending} value={responses[question.id] ?? ''}
        onChange={event => setResponses({ ...responses, [question.id]: event.target.value })}>
        <option value="">Choose a response</option>
        {question.choices.map(choice => <option key={choice.id} value={choice.id} disabled={!!question.bank &&
          form.questions.some(other => other.id !== question.id && other.bank === question.bank && responses[other.id] === choice.id)}>
          {choice.text}
        </option>)}
      </select>
    </label>)}
    <Button className="primary" type="submit" disabled={pending}>Submit first responses</Button>
  </form>
}

export function ControlledAssessment({ runId, receipt, pending, error, onIntent, onClose }: {
  runId: string; receipt?: AssessmentReceipt; pending: boolean; error?: string
  onIntent: (intent: AssessmentIntent) => void; onClose: () => void
}) {
  const form = receipt?.form
  return <Modal title="Classroom assessment" onClose={onClose}>
    <p>Work independently. Each competency has one submission and shows a private receipt. Use Team Activity to practise with your teammates.</p>
    <div className="chapter-actions">{competencies.map(competency => {
      const submitted = receipt?.submitted.includes(competency)
      return <Button key={competency} className="secondary" disabled={pending || submitted} onClick={() =>
        onIntent({ type: 'GET_CONTROLLED_ASSESSMENT', runId, competency })}>
        {competency} · {competencyNames[competency]}{submitted ? ' · Submitted' : ''}
      </Button>
    })}</div>
    <p role="status">{receipt?.submitted.length ?? 0} of 6 submissions received</p>
    {form && <AssessmentQuestions key={form.id} form={form} pending={pending}
      onSubmit={responses => onIntent({ type: 'SUBMIT_CONTROLLED_ASSESSMENT', runId, competency: form.competency, revision: form.revision, responses })} />}
    {error && <p className="lobby-error" role="alert">{error}</p>}
  </Modal>
}
