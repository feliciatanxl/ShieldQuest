import { assessmentId, assessmentRevision, type AssessmentForm } from '../../../src/multiplayer/assessment'
import { gradeChapterAttempt, type ChapterChallenge } from '../../../src/chapters/shield'
import type { ShieldCompetency } from '../../../src/state/shield'

type Task = ChapterChallenge['tasks'][number]
const choices = (form: string, labels: readonly string[]) => labels.map((text, index) => ({ id: `${form}-${index + 1}`, text }))
function task(id: string, prompt: string, labels: readonly string[], key: number, bank?: string): Task {
  const options = choices(bank ?? id, labels)
  return { id, prompt, choices: options, correct: options[key].id, feedback: '', ...(bank && { bank }) }
}

const noteLabels = ['Unrelated record', 'Firsthand observation', 'Inference', 'Relevant record', 'Unverified secondhand claim']
const noteOptions = choices('archive-note', noteLabels)
const note = (id: string, prompt: string, key: number): Task =>
  ({ id, prompt, choices: noteOptions, correct: noteOptions[key].id, feedback: '' })
const immediate = ['Other members can check a dated entry', 'More people receive the claim', 'The accused member has to respond in front of others']
const later = ['The member may stop attending meetings', 'The organisers can review how equipment is booked', 'The claim may circulate even after a correction']
const forms: Record<ShieldCompetency, { scenario: string; minimumCorrect: number; tasks: Task[]; observationRule?: ChapterChallenge['observationRule'] }> = {
  S: {
    scenario: 'An art room is trying to locate its portable lamp. Classify each note by the kind of information it contributes to this case.',
    minimumCorrect: 6,
    tasks: [
      note('lamp-bench', 'I checked the labelled bench after lunch and saw that the lamp was absent.', 1),
      note('lamp-register', 'The equipment register lists that lamp’s asset tag and regular bench.', 3),
      note('lamp-booking', 'The booking sheet shows when the lamp was last reserved.', 3),
      note('lamp-check', 'A signed inspection sheet records the time of the last equipment count.', 3),
      note('lamp-bus', 'A receipt records the cost of a bus ticket that morning.', 0),
      note('lamp-corridor', 'Somebody heard that a visitor took it. They cannot say who witnessed this.', 4),
      note('lamp-backpack', 'The person with the largest backpack probably took the lamp.', 2),
    ],
    observationRule: { observedIds: ['lamp-bench', 'lamp-register', 'lamp-booking', 'lamp-check'],
      factChoices: [noteOptions[1].id, noteOptions[3].id],
      minimumObserved: 4, maxFalseAlarms: 1 },
  },
  H: {
    scenario: 'At a sports hall, Amira thinks a team used her club’s booked time. Her teammate wants to interrupt their session immediately.',
    minimumCorrect: 1,
    tasks: [task('hall-response', 'What should Amira do first?', [
      'Tell the teams waiting outside that the other club broke the rules.',
      'Tell the other team they have to leave before anyone checks.',
      'Ask the desk to check the schedule and hold off on approaching the team until it is clear.',
      'Change the schedule herself so nobody can use the slot.',
    ], 2)],
  },
  I: {
    scenario: 'A chess club captain tells Ren, “If you want to play in the next match, sign this statement that the clock was already broken.” Ren did not see when it broke.',
    minimumCorrect: 3,
    tasks: [
      task('chess-source', 'Who is applying pressure?', ['The club captain', 'The equipment caretaker', 'The person who discovered the clock'], 0),
      task('chess-method', 'What method are they using?', ['Showing a dated record', 'Making a playing opportunity conditional', 'Inviting Ren to ask for help'], 1),
      task('chess-request', 'What action do they want Ren to take?', ['Keep the broken clock', 'Record the next match time', 'Sign a statement about when it broke'], 2),
    ],
  },
  E: {
    scenario: 'A gardening club finds a missing pair of gloves. Match each decision to one likely immediate effect and one possible later effect. Each option can be used once in its group.',
    minimumCorrect: 4,
    tasks: [
      task('garden-public-now', 'Name a suspected member at a meeting · immediate effect', immediate, 2, 'garden-now'),
      task('garden-public-later', 'Name a suspected member at a meeting · later effect', later, 0, 'garden-later'),
      task('garden-forward-now', 'Forward an unverified message · immediate effect', immediate, 1, 'garden-now'),
      task('garden-forward-later', 'Forward an unverified message · later effect', later, 2, 'garden-later'),
      task('garden-record-now', 'Give the organiser a record of the last tool booking · immediate effect', immediate, 0, 'garden-now'),
      task('garden-record-later', 'Give the organiser a record of the last tool booking · later effect', later, 1, 'garden-later'),
    ],
  },
  L: {
    scenario: 'A drama club member is anxious that their friends will be angry if they decline to back an accusation about a misplaced costume.',
    minimumCorrect: 3,
    tasks: [
      task('drama-opening', 'Choose a respectful opening.', ['You brought this on yourself.', 'It makes sense that you feel caught in the middle.', 'You should stop caring what they think.'], 1),
      task('drama-alternative', 'Choose a constructive alternative.', ['Write down the costume movements you personally observed.', 'Agree with the group if it keeps the peace.', 'Add details to make the accusation sound more convincing.'], 0),
      task('drama-next', 'Choose a safe next action.', ['Read the accusation aloud at rehearsal.', 'Tell the other club which person the group suspects.', 'Offer to speak with the wardrobe organiser together in private.'], 2),
    ],
  },
  D: {
    scenario: 'The library display key was gone at closing. The sign-out sheet has a gap. Nobody saw the key being removed.',
    minimumCorrect: 3,
    tasks: [
      task('library-channel', 'Where should you send the report?', ['A public library social media page', 'A private conversation with the librarian on duty', 'A group message naming the last visitors'], 1),
      task('library-wording', 'What should the report say?', ['The gap proves the key was stolen.', 'The last people near the display should be listed as suspects.', 'The key was missing at closing. The sheet does not establish when or why it was moved.'], 2),
      task('library-followup', 'What follow-up would help the librarian?', ['Provide the sign-out information and let the librarian decide what to check.', 'Ask visitors to confront anyone the group suspects.', 'Post a photo and invite people to identify a suspect.'], 0),
    ],
  },
}

// The wire representation has an explicit allowlist. Task keys and scoring criteria never enter it.
export function controlledForm(competency: ShieldCompetency): AssessmentForm {
  const form = forms[competency]
  return { id: assessmentId(competency), revision: assessmentRevision, competency, scenario: form.scenario,
    questions: form.tasks.map(({ id, prompt, choices, bank }) => ({ id, prompt, choices, ...(bank && { bank }) })) }
}

export function gradeControlled(competency: ShieldCompetency, responses: Record<string, string>, revision: number) {
  if (revision !== assessmentRevision) return
  const form = forms[competency]
  return gradeChapterAttempt({ id: assessmentId(competency), competency, kind: 'sort', title: '', intro: '',
    completeEvent: '', retryLimit: 0, feedback: { met: '', practice: '' }, ...form }, [], responses, 1)
}
