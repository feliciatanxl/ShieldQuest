import type { CutsceneDefinition } from './cutscene'
import type { InvestigationDefinition } from './investigation'
import { minimartShieldEvents } from './minimartShield'

export const missingCollectible = 'Sunshine Tram pin'
export const newInformationReviewed = 'minimart-new-information-reviewed'

const physicalObjective = 'investigate-minimart'
const witnessObjective = 'interview-witnesses'

export const minimartInvestigation = {
  evidence: [
    { id: 'display', name: 'Empty collectible display', category: 'object', relevance: 'relevant', objective: physicalObjective,
      location: 'Minimart', at: { x: 5.85, y: 5.34 }, radius: .78, prompt: 'Inspect the collectible display',
      description: `The slot labelled “Limited-edition ${missingCollectible}” is empty. The label lists stock code ST-01.`,
      inspection: 'The labelled slot is empty. Check whether the shop records account for the item.',
      related: ['stock'] },
    { id: 'stock', name: 'Stock ledger', category: 'record', relevance: 'relevant', objective: physicalObjective,
      location: 'Minimart', at: { x: 7.92, y: 4.52 }, radius: .65, prompt: 'Inspect the stock ledger',
      description: 'The 2:00 pm entry records one ST-01 pin placed on the display. The stock code matches the stand.',
      inspection: 'One ST-01 pin was signed onto the display at 2:00 pm. Compare the stock code with the receipt log.',
      related: ['display', 'jun-saw'], timelineEvent: 'logged' },
    { id: 'sales', name: 'Checkout receipt log', category: 'record', relevance: 'relevant', objective: physicalObjective,
      location: 'Minimart', at: { x: 8.43, y: 6.15 }, radius: .74, prompt: 'Inspect the checkout log',
      requires: { evidence: ['stock'] },
      description: 'At 2:10 pm the till recorded a snack sale. There is no ST-01 sale or transfer in the log from 2:00 to 2:25 pm.',
      inspection: 'The 2:10 pm sale was for a snack. The stock code from the ledger does not appear in any checkout entry during the incident window.',
      related: ['incident'], timelineEvent: 'sale' },
    { id: 'incident', name: 'Incident note', category: 'record', relevance: 'relevant', objective: physicalObjective,
      location: 'Minimart', at: { x: 7.04, y: 7.18 }, radius: .68, prompt: 'Read the incident note',
      requires: { evidence: ['display'] },
      description: 'At 2:20 pm the shopkeeper noted the ST-01 stand was empty and set aside the matching till log for the later stock check.',
      inspection: 'The shopkeeper recorded the empty stand at 2:20 pm. The note references the checkout log, which helps test whether it was a recorded sale.',
      related: ['sales', 'cashier-audit'], timelineEvent: 'noticed' },
    { id: 'dropped-receipt', name: 'Dropped café receipt', category: 'record', relevance: 'unrelated', objective: physicalObjective,
      location: 'Neighbourhood', at: { x: 12.03, y: 10.18 }, radius: .75, prompt: 'Inspect the dropped receipt',
      description: 'A Kopi Corner receipt shows a tea purchase from yesterday. It has a different business name and no minimart stock code.',
      inspection: 'The receipt is from Kopi Corner and dated yesterday. Its shop and date differ from the records you need to compare.' },
  ],
  witnesses: [
    { id: 'cashier', name: 'Shopkeeper', greeting: 'Ask me about the display or the stock check. I’ll tell you what I can verify.',
      questions: [
        { id: 'noticed', text: 'What did you see at the display?', answers: [
          { id: 'cashier-saw', name: 'Shopkeeper saw the empty stand', category: 'statement', kind: 'observation', relevance: 'relevant',
            objective: witnessObjective, location: 'Minimart', description: 'At 2:20 pm I saw the stand was empty. I did not see anyone move the pin.' },
        ] },
        { id: 'audit', text: 'What did the stock check confirm?', answers: [
          { id: 'cashier-audit', name: 'Shopkeeper checked the stock and till', category: 'statement', kind: 'observation', relevance: 'relevant',
            objective: witnessObjective, location: 'Minimart', requires: { evidence: ['stock', 'sales', 'incident'] },
            timelineEvent: 'audited', related: ['incident'],
            description: 'At 2:25 pm I checked the remaining stock against the till and incident note. The pin was still unaccounted for.' },
        ] },
      ] },
    { id: 'jun', name: 'Jun', greeting: 'I stopped by the display while I was shopping. What would you like to know?',
      questions: [
        { id: 'observed', text: 'When did you last see the pin?', answers: [
          { id: 'jun-saw', name: 'Jun saw the pin on display', category: 'statement', kind: 'observation', relevance: 'relevant',
            objective: witnessObjective, location: 'Minimart', timelineEvent: 'seen', related: ['stock'],
            description: 'At 2:15 pm I saw the pin still on the stand. I checked the clock because I was meeting a friend.' },
        ] },
        { id: 'heard', text: 'Did you hear anything unusual?', answers: [
          { id: 'jun-clarified', name: 'Jun clarified the source of the rumour', category: 'statement', kind: 'second-hand', relevance: 'unverified',
            objective: witnessObjective, location: 'Minimart', requires: { story: [newInformationReviewed] },
            description: 'I only heard another customer say someone took it. I never saw anyone move the pin.' },
          { id: 'jun-rumour', name: 'Jun reported what another customer said', category: 'statement', kind: 'second-hand', relevance: 'unverified',
            objective: witnessObjective, location: 'Minimart',
            description: 'I heard another customer say someone took the pin. I don’t know what that customer actually saw.' },
        ] },
        { id: 'pressure', text: 'Why did you feel you had to agree?', answers: [
          { id: 'jun-pressure', name: 'Jun described pressure from his friends', category: 'statement', kind: 'observation',
            relevance: 'unverified', objective: witnessObjective, location: 'Minimart', requires: { story: [minimartShieldEvents.H] },
            description: 'My friends said a real friend would agree with them and tell everyone a customer took it. I didn’t want them to think I was disloyal. I saw the pin on the stand, but I never saw anyone move it.' },
        ] },
      ] },
    { id: 'may', name: 'Auntie May', greeting: 'I was by Kopi Corner. I could see the shopfront from there.',
      questions: [
        { id: 'outside', text: 'What did you actually notice outside?', answers: [
          { id: 'may-impression', name: 'Auntie May described an impression', category: 'statement', kind: 'interpretation', relevance: 'unverified',
            objective: witnessObjective, location: 'Neighbourhood',
            description: 'I saw customers go by. I thought one looked worried, but I couldn’t see the display from outside.' },
        ] },
      ] },
  ],
  milestones: [
    { objective: physicalObjective, event: 'minimart-records-reviewed', sources: ['display', 'stock', 'sales', 'incident'] },
    { objective: witnessObjective, event: 'minimart-witnesses-interviewed', sources: ['jun-saw', 'jun-rumour', 'cashier-audit'] },
    { objective: 'reconstruct-incident', event: 'minimart-timeline-solved', puzzle: 'timeline' },
    { objective: 'review-findings', event: 'minimart-findings-supported', puzzle: 'board' },
  ],
  midStory: { cutscene: 'check-the-source', location: 'Minimart', after: [physicalObjective, witnessObjective],
    completedBy: newInformationReviewed, records: [{ witness: 'jun', question: 'heard' }] },
  timeline: {
    cards: [
      { id: 'logged', title: 'The pin was signed onto the display', hint: 'Check the first entry in the stock ledger.' },
      { id: 'sale', title: 'The till recorded a snack sale', hint: 'Use the timestamp on the checkout receipt log.' },
      { id: 'seen', title: 'Jun saw the pin on the stand', hint: 'Jun remembers checking the clock before meeting a friend.' },
      { id: 'noticed', title: 'The shopkeeper noticed the empty stand', hint: 'Find when the shopkeeper wrote the incident note.' },
      { id: 'audited', title: 'The stock check confirmed the discrepancy', hint: 'Read the shopkeeper’s statement about checking the records.' },
    ],
    acceptedOrders: [['logged', 'sale', 'seen', 'noticed', 'audited']],
    modes: {
      relaxed: { order: ['logged', 'seen', 'sale', 'audited', 'noticed'], hints: null },
      normal: { order: ['noticed', 'sale', 'audited', 'logged', 'seen'], hints: 3 },
      challenge: { order: ['audited', 'noticed', 'seen', 'sale', 'logged'], hints: 1 },
    },
  },
  board: {
    requiredEvidence: ['display', 'stock', 'sales', 'incident'],
    requiredLinks: [['display', 'stock'], ['sales', 'incident']],
    optionalLinks: [['stock', 'jun-saw'], ['incident', 'cashier-audit']],
    claims: [
      { id: 'unaccounted', text: 'The displayed pin is unaccounted for.', verdict: 'supported',
        feedback: 'The labelled stand, stock ledger, and checkout log support that the pin is missing from the recorded stock.' },
      { id: 'nearby', text: 'Someone near the display must have taken the pin.', verdict: 'unsupported',
        feedback: 'Being near the display establishes presence. The notebook has no direct observation of anyone moving the pin.' },
      { id: 'rumour', text: 'The rumour proves the pin was stolen.', verdict: 'unsupported',
        feedback: 'Jun reported what someone else said. The available records do not establish how the pin disappeared.' },
    ],
    finding: 'The Sunshine Tram pin is unaccounted for. The records establish when it was last seen and when the gap was confirmed. They do not establish who moved it or how it disappeared.',
  },
  notes: [
    { question: 'What item and stock code belong to the empty display?', resolvedBy: { evidence: ['display', 'stock'] } },
    { question: 'Does the checkout log account for the missing stock code?', resolvedBy: { evidence: ['sales'] } },
    { question: 'Which parts of Jun’s account come from firsthand observation?', requires: { evidence: ['jun-rumour'] },
      resolvedBy: { story: [newInformationReviewed] } },
    { question: 'What can the team establish without naming a suspect?', requires: { story: [newInformationReviewed] } },
  ],
  hints: [
    { untilFound: 'stock', text: 'Look for the stock ledger near the shopkeeper, behind the checkout.' },
    { untilFound: 'display', text: 'Check the small display in the centre aisle, approaching it from the shop entrance side.' },
    { untilFound: 'sales', text: 'Walk around the checkout to its customer-facing side to read the receipt log.' },
    { untilFound: 'incident', text: 'Look just inside the entrance near the welcome mat for the incident note.' },
    { untilFound: 'jun-saw', text: 'Jun is in the aisle by the shelves. Ask what he saw and what he heard.' },
    { untilFound: 'jun-rumour', text: 'Ask Jun whether he heard anything unusual.' },
    { untilFound: 'cashier-audit', text: 'Take what you know from the three records to the shopkeeper and ask about the stock check.' },
  ],
} as const satisfies InvestigationDefinition

export const minimartReview = {
  id: 'check-the-source', revision: 1, kind: 'mid-story',
  actions: [
    { type: 'pan', target: { actor: 'jun' }, ms: 520 },
    { type: 'dialogue', speaker: 'Jun', portrait: 'jun',
      text: 'I saw the pin on the stand at 2:15. The part about someone taking it came from another customer.' },
    { type: 'pan', target: { actor: 'cashier' }, ms: 460 },
    { type: 'dialogue', speaker: 'Shopkeeper', portrait: 'cashier',
      text: 'Thanks for clearing that up. Put the events in order using what you can verify. Keep the rumour separate from what people saw.' },
    { type: 'story', event: newInformationReviewed },
  ],
} as const satisfies CutsceneDefinition
