import type { EvidenceDefinition, InvestigationDefinition, InvestigationState, WitnessDefinition, WitnessStatement } from '../chapters/investigation'
import { meetsDiscoveryRequirements, sourceDefinitions, witnessAnswer } from '../chapters/investigation'
import { DialogueLine } from './GamePanels'
import { Button, Modal } from './ui'

export const statementKinds: Record<WitnessStatement['kind'], string> = {
  observation: 'Direct observation',
  'second-hand': 'Second-hand information',
  interpretation: 'Personal interpretation',
  accusation: 'Unsupported accusation',
}

export const locationNames = { Minimart: 'Sunshine Minimart', Neighbourhood: 'Sunshine Estate', House: 'The Mysterious House' }

export function EvidenceInspection({ entry, definition, state, story, added, onClose, shared = false }: {
  entry: EvidenceDefinition
  definition: InvestigationDefinition
  state: InvestigationState
  story: readonly string[]
  added: boolean
  onClose: () => void
  shared?: boolean
}) {
  const accessible = meetsDiscoveryRequirements(entry.requires, state, story)
  const missing = entry.requires?.evidence?.filter(id => !state.discovered.includes(id))
  const sources = sourceDefinitions(definition)
  return <Modal title={entry.name} eyebrow={locationNames[entry.location]} onClose={onClose}>
    {accessible ? <>
      {entry.image && <img className="investigation-image" src={entry.image} alt="" />}
      <p>{entry.inspection}</p>
      <p>{entry.description}</p>
      {added && <p className="investigation-feedback" role="status">{shared ? 'Recorded in the team notebook.' : 'Added to your notebook.'}</p>}
    </> : <p>Review {missing?.length
      ? missing.map(id => sources.find(source => source.id === id)?.name).filter(Boolean).join(' and ')
      : 'the latest investigation information'} first.</p>}
    <div className="modal-actions"><Button className="primary" onClick={onClose}>Done</Button></div>
  </Modal>
}

export function WitnessInterview({ witness, state, story, reply, onAsk, onClose, busy = false, shared = false, feedback }: {
  witness: WitnessDefinition
  state: InvestigationState
  story: readonly string[]
  reply?: { statement: WitnessStatement; added: boolean }
  onAsk: (question: string, statement: WitnessStatement) => void
  onClose: () => void
  busy?: boolean
  shared?: boolean
  feedback?: string
}) {
  return <Modal title={witness.name} eyebrow="WITNESS INTERVIEW" onClose={onClose}>
    <DialogueLine portrait={witness.id} text={witness.greeting} />
    <div className="witness-questions" aria-label="Interview questions">
      {witness.questions.map(question => {
        const answer = witnessAnswer(question, state, story)
        const asked = !!answer && state.discovered.includes(answer.id)
        return <Button key={question.id} className="secondary" disabled={!answer || busy}
          onClick={() => { if (answer) onAsk(question.id, answer) }}>
          {question.text}{asked && <small>Recorded</small>}{!answer && <small>Review more records first</small>}
        </Button>
      })}
    </div>
    {reply && <section className="witness-answer" aria-live="polite">
      <p className="eyebrow">{statementKinds[reply.statement.kind]}</p>
      <p>{reply.statement.description}</p>
      {reply.added && <p className="investigation-feedback">{shared ? 'Recorded in the team notebook.' : 'Statement added to your notebook.'}</p>}
    </section>}
    {feedback && <p className="investigation-feedback" role="status">{feedback}</p>}
    <div className="modal-actions"><Button className="primary" onClick={onClose}>Finish Interview</Button></div>
  </Modal>
}
