import type { CutsceneDefinition } from './cutscene'

export const minimartEnding = {
  id: 'case-filed', revision: 1, kind: 'ending',
  actions: [
    { type: 'pan', target: { actor: 'cashier' }, ms: 520 },
    { type: 'dialogue', speaker: 'Shopkeeper', portrait: 'cashier',
      text: 'I’ve accepted your report. We know the Sunshine Tram pin is missing, but we still don’t know how it went missing. I’ll log it so the shop team can follow up.' },
    { type: 'pan', target: { actor: 'jun' }, ms: 460 },
    { type: 'dialogue', speaker: 'Jun', portrait: 'jun',
      text: 'When my friends repeated the story, I felt like I had to go along with it. Next time I’ll pause and ask what we actually saw before I pass it on.' },
    { type: 'pan', target: { point: { x: 6.6, y: 4.9 } }, ms: 520 },
    { type: 'narration', text: 'The shop returned to its usual bustle. The team left the follow-up with the staff, and Jun helped keep the rumour from spreading.' },
    { type: 'fade', direction: 'out', ms: 460 },
    { type: 'title', eyebrow: 'CHAPTER 01 COMPLETE', title: 'The Minimart Mystery', subtitle: 'The report is filed. The neighbourhood can move forward.' },
  ],
} as const satisfies CutsceneDefinition
