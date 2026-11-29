import type { ChapterShieldDefinition, ChapterShieldTask } from './shield'

export const minimartShieldEvents = {
  S: 'classified-evidence', H: 'paused-with-jun', I: 'reviewed-pressure',
  E: 'reviewed-ripples', L: 'guided-jun', D: 'report-ready',
} as const

const sortChoices = [
  { id: 'fact', text: 'Direct observation' }, { id: 'relevant', text: 'Relevant record' },
  { id: 'irrelevant', text: 'Irrelevant information' }, { id: 'rumour', text: 'Unverified rumour' },
  { id: 'assumption', text: 'Unsupported assumption' },
]
const sort = (id: string, prompt: string, correct: string, feedback: string, source?: string, optional = false): ChapterShieldTask =>
  ({ id, prompt, choices: sortChoices, correct, feedback, source, optional })
const task = (id: string, prompt: string, correct: string, feedback: string,
  choices: readonly (readonly [string, string])[]): ChapterShieldTask =>
  ({ id, prompt, correct, feedback, choices: choices.map(([id, text]) => ({ id, text })) })
const jun = (instruction: string) => ({ resident: 'jun' as const, speaker: 'Jun', instruction })

const chains = [
  { id: 'confront', text: 'Challenge a customer based on the rumour.' },
  { id: 'share', text: 'Pass the accusation to other customers.' },
  { id: 'report', text: 'Share the verified observations privately with the shopkeeper.' },
]
const immediate = [
  ['tension', 'A face-to-face exchange could become tense.'],
  ['spread', 'More people hear the accusation before it is checked.'],
  ['compare', 'The shopkeeper can compare the information with the till and stock records.'],
] as const
const later = [
  ['safety', 'People may feel less safe returning to the shop after a hostile encounter.'],
  ['reputation', 'The rumour may damage a customer’s reputation and be hard to correct.'],
  ['follow-up', 'Staff can document a reliable account and decide what follow-up is needed.'],
] as const
const ripple = (chain: string, bank: 'immediate' | 'later', correct: string, feedback: string) => ({
  ...task(`${chain}:${bank}`, bank === 'immediate' ? 'Immediate consequence' : 'Possible longer-term consequence',
    correct, feedback, bank === 'immediate' ? immediate : later),
  chain, bank,
})

export const minimartShield = {
  midStoryAfter: [minimartShieldEvents.I],
  boardAfter: [minimartShieldEvents.L],
  challenges: [
    {
      id: 'minimart-spot-v1', competency: 'S', kind: 'sort', title: 'Sort the case notes',
      intro: 'Sort each note by what it contributes. Use Direct observation for something seen firsthand and Relevant record for a document that helps explain the missing pin.',
      after: { objectives: ['investigate-minimart'] }, minimumCorrect: 6, retryLimit: null, completeEvent: minimartShieldEvents.S,
      observationRule: { observedIds: ['display', 'stock', 'sales', 'incident'], factChoices: ['fact', 'relevant'],
        minimumObserved: 4, maxFalseAlarms: 1 },
      tasks: [
        sort('display', 'The labelled slot was visibly empty.', 'fact', 'The gap can be observed. Its cause still needs evidence.', 'display'),
        sort('stock', 'The ledger records the pin by its stock code.', 'relevant', 'The ledger ties the item to the display and a time.', 'stock'),
        sort('sales', 'The till log has no recorded sale or transfer for ST-01.', 'relevant', 'The log helps test whether there was a recorded sale.', 'sales'),
        sort('incident', 'The written incident note records when the gap was noticed.', 'relevant', 'The note documents when the shopkeeper noticed the gap.', 'incident'),
        sort('snack', 'A snack was sold. Consider the snack purchase on its own.', 'irrelevant', 'The recorded snack sale is separate from the missing pin.', 'sales'),
        sort('hallway', 'Someone outside says a customer took the pin but cannot name a source.', 'rumour', 'An unnamed source gives you nothing to verify.'),
        sort('nearby', 'Anyone standing near the display must have taken the pin.', 'assumption', 'Being nearby tells you where someone stood. It gives no evidence of who moved the pin.'),
        sort('jun-saw', 'Jun describes the pin he personally saw on the stand.', 'fact', 'Jun describes a sighting he made himself.', 'jun-saw', true),
        sort('jun-rumour', 'Jun repeats what another customer said about someone taking the pin.', 'rumour', 'Jun cannot verify what the other customer saw.', 'jun-rumour', true),
        sort('cashier-saw', 'The shopkeeper describes seeing the stand empty.', 'fact', 'This is a firsthand observation of the empty stand.', 'cashier-saw', true),
        sort('cashier-audit', 'The shopkeeper describes the stock check they carried out.', 'fact', 'The shopkeeper personally compared the stock and till records.', 'cashier-audit', true),
        sort('cafe', 'Yesterday’s café receipt is for tea at Kopi Corner.', 'irrelevant', 'The date, business and item differ from this case.', 'dropped-receipt', true),
        sort('may', 'A customer looked worried, so they must have known something about the pin.', 'assumption', 'An impression of someone’s expression gives no evidence about the pin.', 'may-impression', true),
      ],
      feedback: { met: 'You kept the observations and records separate from guesses.', practice: 'Check whether each note is firsthand, documented, or something someone inferred.' },
    },
    {
      id: 'minimart-hold-v1', competency: 'H', kind: 'encounter', title: 'Pause with Jun',
      intro: 'People are saying someone took the pin. What if we go over and demand an answer?',
      encounter: jun('Speak to Jun by the shelves.'), after: { story: [minimartShieldEvents.S] },
      minimumCorrect: 1, retryLimit: null, completeEvent: minimartShieldEvents.H,
      tasks: [task('reply', 'How do you respond?', 'pause', 'A calm pause keeps everyone safe and gives you time to verify the claim.', [
        ['confront', 'Let’s go demand an answer.'], ['spread', 'Let’s tell everyone who we think did it.'],
        ['pause', 'Let’s pause, check what we actually know, and ask the shopkeeper privately if needed.'], ['ignore', 'Let’s ignore the whole situation.'],
      ])],
      feedback: { met: 'Okay. Let’s take a breath and work out what we actually saw.',
        practice: 'Wait. We can look into this without approaching anyone or repeating the accusation.',
        story: 'Jun stays by the shelves. Ask him what he saw and what his friends said.' },
    },
    {
      id: 'minimart-influence-v1', competency: 'I', kind: 'interview', title: 'Trace the pressure',
      intro: 'Compare Jun’s firsthand sighting with what his friends asked him to repeat.',
      after: { objectives: ['interview-witnesses'], story: [minimartShieldEvents.H], evidence: ['jun-pressure'] },
      minimumCorrect: 3, retryLimit: null, completeEvent: minimartShieldEvents.I,
      tasks: [
        task('source', 'Who pressured Jun?', 'friends', 'Jun names his friends as the source of pressure.', [['staff', 'The shopkeeper'], ['friends', 'Friends from his group'], ['may', 'Auntie May']]),
        task('tactic', 'How did they put pressure on him?', 'loyalty', 'They made agreement sound like a test of friendship.', [['proof', 'They showed Jun a receipt'], ['loyalty', 'They treated agreement as a test of loyalty'], ['help', 'They encouraged him to ask staff']]),
        task('belief', 'What did they want him to do?', 'repeat', 'They wanted him to endorse and repeat an accusation he could not verify.', [['repeat', 'Agree with and repeat the accusation'], ['confirm', 'Confirm the stock code'], ['time', 'Check the time of his own sighting']]),
      ],
      feedback: { met: 'You identified who was applying pressure, how they did it, and what they wanted.',
        practice: 'Read Jun’s account again. His friends’ wishes and his own sighting are different sources.' },
    },
    {
      id: 'minimart-ripple-v1', competency: 'E', kind: 'ripple', title: 'Map the ripples',
      intro: 'Build three chains from decision to immediate effect to possible longer-term effect. Each consequence card can be used once in its bank.',
      after: { objectives: ['reconstruct-incident'] }, minimumCorrect: 4, retryLimit: null, completeEvent: minimartShieldEvents.E,
      chains, tasks: [
        ripple('confront', 'immediate', 'tension', 'A direct challenge can escalate the conversation on the spot.'),
        ripple('confront', 'later', 'safety', 'A hostile encounter can make the shop feel less safe later.'),
        ripple('share', 'immediate', 'spread', 'Sharing an accusation gives it a bigger audience before it is verified.'),
        ripple('share', 'later', 'reputation', 'Wider circulation can harm someone’s reputation even if the claim is later corrected.'),
        ripple('report', 'immediate', 'compare', 'Sharing verified facts gives staff a starting point for checking records.'),
        ripple('report', 'later', 'follow-up', 'A reliable record helps staff decide what follow-up is appropriate.'),
      ],
      feedback: { met: 'You connected decisions to likely effects now and later.', practice: 'Check what happens first and what might persist over time.' },
    },
    {
      id: 'minimart-lead-v1', competency: 'L', kind: 'conversation', title: 'Guide Jun’s next step',
      intro: 'My friends still want me to back them up. What can I say without letting them down?',
      encounter: jun('Return to Jun after mapping the ripples.'), after: { story: [minimartShieldEvents.E] },
      minimumCorrect: 3, retryLimit: null, completeEvent: minimartShieldEvents.L,
      tasks: [
        task('opening', 'Respectful opening', 'listen', 'Acknowledge Jun’s concern without endorsing the accusation.', [['blame', 'This is all your fault.'], ['listen', 'I understand why you’re worried.'], ['dismiss', 'Nobody cares how you feel.']]),
        task('alternative', 'Constructive alternative', 'facts', 'Offer a clear alternative based on verified information.', [['facts', 'We can stick to what we saw and leave out guesses.'], ['rumour', 'We can repeat it if we say it might be true.'], ['silence', 'There’s nothing you can do about it.']]),
        task('next', 'Positive next action', 'private', 'Suggest one practical action that keeps everyone safe.', [['crowd', 'Let’s ask the crowd who they suspect.'], ['private', 'Let’s share what we verified with the shopkeeper privately.'], ['demand', 'Let’s ask the customer to prove they did nothing.']]),
      ],
      feedback: { met: 'I can do that. I’ll be clear about what I saw and what I heard.',
        practice: 'I’d find it easier to listen if the reply respects how I feel and gives me a safe next step.',
        story: 'Jun agrees to let the shopkeeper review the case privately.' },
    },
    {
      id: 'minimart-defend-v1', competency: 'D', kind: 'report', title: 'Prepare the investigation report',
      intro: 'Use the evidence board and timeline to brief someone who can help. Include the uncertainty about how the pin disappeared.',
      filedReport: { channel: 'Private report to the shopkeeper', followUp: 'Staff retain the records and decide what to check next.' },
      after: { objectives: ['review-findings'] }, minimumCorrect: 3, retryLimit: null, completeEvent: minimartShieldEvents.D,
      tasks: [
        task('channel', 'Reporting channel', 'shopkeeper', 'The shopkeeper can check shop records and decide whether other help is needed.', [['group', 'Post it in a neighbourhood group chat.'], ['shopkeeper', 'Tell the shopkeeper privately.'], ['customer', 'Speak to the person mentioned in the rumour.']]),
        task('wording', 'What the report says', 'uncertain', 'State what is supported and preserve the uncertainty about how it happened.', [['uncertain', 'The pin is unaccounted for. The records do not show who moved it or how it disappeared.'], ['witness', 'Jun’s friends heard about it, so we know the pin was stolen.'], ['identity', 'We can name whoever was nearest to the display.']]),
        task('follow-up', 'Safe follow-up', 'staff', 'Staff can review records and decide which next steps are appropriate.', [['watch', 'Watch anyone the group suspects.'], ['public', 'Post the accusation and ask others to look into it.'], ['staff', 'Leave the records with the shopkeeper and let staff decide what to check next.']]),
      ],
      feedback: { met: 'The report documents what you verified and leaves staff a safe way to follow up.',
        practice: 'The shopkeeper checks the report before filing it. Keep the recommendation private, factual, and safe.',
        story: 'The shopkeeper keeps the verified findings for staff review. The case is ready for its ending.' },
    },
  ],
} as const satisfies ChapterShieldDefinition
