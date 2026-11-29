import { presets } from '../state/avatar'
import type { CutsceneDefinition } from './cutscene'
import type { ChapterConversation } from './dialogue'

export const investigationSpawn = { x: 8.02, y: 4.55 }
export const briefingComplete = 'minimart-briefing-complete'

const shopkeeper = { resident: 'cashier', speaker: 'Shopkeeper' } as const
const briefing = {
  ...shopkeeper, id: 'briefing', requires: { beforeStory: [briefingComplete] },
  lines: [
    'Oh, you’re here! Something has gone missing from my shop.',
    'Could you help me piece together what happened?',
    'Remember, we shouldn’t jump to conclusions. Let’s find out what we actually know first.',
  ],
} satisfies ChapterConversation

export const minimartConversations = [
  { ...shopkeeper, id: 'investigation-reminder',
    requires: { story: [briefingComplete], conversations: ['investigation-guidance'] },
    lines: ['Take your time. A detail you can verify is more useful than a guess.'] },
  { ...shopkeeper, id: 'investigation-guidance',
    requires: { story: [briefingComplete], objectives: ['speak-to-shopkeeper'] },
    lines: ['Start with the shelves and the checkout area. Think about what you can verify before you draw a conclusion.'] },
  briefing,
] as const satisfies readonly ChapterConversation[]

export const minimartOpening = {
  id: 'opening', revision: 1, kind: 'opening',
  extras: [{ id: 'extra:figure', avatar: presets[0].avatar, at: { x: 4.82, y: 5.62 } }],
  actions: [
    { type: 'visibility', actor: 'player', visible: false },
    { type: 'pan', target: { point: { x: 3.6, y: 3.6 } }, ms: 0 },
    { type: 'fade', direction: 'in', ms: 480 },
    { type: 'pan', target: { point: { x: 6.5, y: 4.2 } }, ms: 1300 },
    { type: 'move', actor: 'cashier', to: { x: 8.08, y: 4.4 }, ms: 460 },
    { type: 'animate', actor: 'cashier', animation: 'idle', ms: 180 },
    { type: 'narration', text: 'It seemed like an ordinary afternoon in the neighbourhood…' },
    { type: 'pan', target: { hotspot: 'item' }, ms: 440 },
    { type: 'zoom', scale: 1.34, ms: 280 },
    { type: 'visibility', actor: 'extra:figure', visible: true, silhouette: true },
    { type: 'move', actor: 'extra:figure', to: { x: 5.9, y: 5.62 }, ms: 480 },
    { type: 'face', actor: 'extra:figure', facing: 'back' },
    { type: 'wait', ms: 380 },
    { type: 'visibility', actor: 'extra:figure', visible: false },
    { type: 'move', actor: 'cashier', to: { x: 7.0, y: 4.38 }, ms: 580 },
    { type: 'face', actor: 'cashier', facing: 'left' },
    { type: 'pan', target: { actor: 'cashier' }, ms: 460 },
    { type: 'dialogue', speaker: 'Shopkeeper', portrait: 'cashier', text: 'Eh? Something’s missing from this shelf.' },
    { type: 'face', actor: 'cashier', facing: 'right' },
    { type: 'dialogue', speaker: 'Shopkeeper', portrait: 'cashier', text: 'I remember checking the stock earlier. What could have happened?' },
    { type: 'fade', direction: 'out', ms: 420 },
    { type: 'title', eyebrow: 'CHAPTER 01', title: 'The Minimart Mystery', subtitle: 'Every clue tells a story.' },
    { type: 'section', section: 'briefing' },
    { type: 'zoom', scale: 1, ms: 0 },
    { type: 'move', actor: 'cashier', to: { x: 8.77, y: 4.32 }, ms: 0 },
    { type: 'face', actor: 'cashier', facing: 'front' },
    { type: 'move', actor: 'player', to: { x: 6.95, y: 5.65 }, ms: 0 },
    { type: 'visibility', actor: 'player', visible: true },
    { type: 'fade', direction: 'in', ms: 420 },
    { type: 'move', actor: 'player', to: { x: 7.15, y: 4.58 }, ms: 540 },
    { type: 'move', actor: 'player', to: investigationSpawn, ms: 460 },
    ...briefing.lines.map(text => ({ type: 'dialogue' as const, speaker: briefing.speaker, portrait: briefing.resident, text })),
    { type: 'story', event: briefingComplete },
  ],
} as const satisfies CutsceneDefinition
