import type { ChapterDefinition } from './definition'
import { briefingComplete, investigationSpawn, minimartConversations, minimartOpening } from './minimartOpening'
import { minimartInvestigation, minimartReview, missingCollectible, newInformationReviewed } from './minimartInvestigation'
import { minimartShield, minimartShieldEvents } from './minimartShield'
import { minimartEnding } from './minimartEnding'

export const minimartMystery = {
  id: 'minimart-mystery',
  release: 'released',
  prerequisites: [],
  modes: ['solo', 'online', 'classroom'],
  number: 1,
  title: 'The Minimart Mystery',
  premise: `A limited-edition ${missingCollectible} has gone missing at Sunshine Minimart. Help the shopkeeper establish what happened using records and eyewitness accounts.`,
  environment: {
    start: 'Minimart',
    position: investigationSpawn,
    locations: ['Neighbourhood', 'Minimart'],
    interactions: ['enter', 'exit', 'cashier', 'jun', 'may'],
  },
  multiplayer: {
    minPlayers: 2, maxPlayers: 4, contentRevision: 2,
    entrySpawns: [investigationSpawn, { x: 7.58, y: 4.54 }, { x: 7.12, y: 4.54 }, { x: 6.66, y: 4.52 }],
  },
  cutscenes: [minimartOpening, minimartReview, minimartEnding],
  openingCutscene: minimartOpening.id,
  ending: {
    cutsceneId: minimartEnding.id, revision: minimartEnding.revision,
    objectives: ['review-findings', 'submit-report'], requiredEvents: [newInformationReviewed, minimartShieldEvents.D],
    completionEvent: 'minimart-chapter-completed', returnTo: 'Neighbourhood',
    summary: { optionalDiscoveries: ['dropped-receipt', 'may-impression'] },
    outcome: 'Sunshine Minimart staff will follow up on the missing pin. Jun has a plan to check what he hears before sharing it.',
  },
  conversations: minimartConversations,
  rewards: { revision: 1, first: { xp: 200, coins: 80 }, replay: { xp: 50, coins: 20 },
    bonuses: { 'optional-evidence': { xp: 30, coins: 10 } } },
  investigation: minimartInvestigation,
  shield: minimartShield,
  timeLimits: {
    relaxed: { limitMs: null },
    normal: { limitMs: 15 * 60_000, warningMs: 60_000 },
    challenge: { limitMs: 10 * 60_000, warningMs: 60_000 },
  },
  objectives: [
    { id: 'speak-to-shopkeeper', title: 'Speak to the shopkeeper', completeOn: { type: 'story', event: briefingComplete } },
    { id: 'investigate-minimart', title: 'Investigate Sunshine Minimart', after: ['speak-to-shopkeeper'],
      completeOn: { type: 'story', event: 'minimart-records-reviewed' } },
    { id: 'interview-witnesses', title: 'Interview Witnesses', after: ['speak-to-shopkeeper'],
      completeOn: { type: 'story', event: 'minimart-witnesses-interviewed' } },
    { id: 'review-new-information', title: 'Review New Information', after: ['investigate-minimart', 'interview-witnesses'],
      detail: 'Ask Jun about the pressure, then review his account in the notebook.',
      completeOn: { type: 'story', event: newInformationReviewed } },
    { id: 'reconstruct-incident', title: 'Reconstruct the Incident', after: ['review-new-information'], detail: 'Open the notebook timeline.',
      completeOn: { type: 'story', event: 'minimart-timeline-solved' } },
    { id: 'review-findings', title: 'Review Investigation Findings', after: ['reconstruct-incident'],
      detail: 'Review the ripples, guide Jun, then link evidence in the notebook.',
      completeOn: { type: 'story', event: 'minimart-findings-supported' } },
    { id: 'submit-report', title: 'Submit the Investigation Report', after: ['review-findings'], detail: 'Prepare a private report in your notebook.',
      completeOn: { type: 'story', event: minimartShieldEvents.D } },
  ],
} as const satisfies ChapterDefinition
