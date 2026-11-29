import { useLayoutEffect, useRef } from 'react'
import type { CutscenePresentation } from '../chapters/cutscene'
import { DialogueLine } from './GamePanels'
import { Button } from './ui'

export interface PresentedCue {
  action: CutscenePresentation
  advance: () => void
}

export function CutsceneCue({ cue, unavailable = false, waiting }: { cue: PresentedCue; unavailable?: boolean; waiting?: string }) {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { if (!unavailable) button.current?.focus() }, [cue.action, unavailable])
  const { action, advance } = cue
  const title = action.type === 'title'
  return <section className={title ? 'cutscene-title' : 'cutscene-dialogue'} aria-label={title ? action.eyebrow : 'Story dialogue'}>
    <div id="cutscene-line" aria-live="polite">
      {action.type === 'title' ? <>
        <p className="eyebrow">{action.eyebrow}</p>
        <h1>{action.title}</h1>
        {action.subtitle && <p>{action.subtitle}</p>}
      </> : <>
        {action.type === 'dialogue' && <h2>{action.speaker}</h2>}
        <DialogueLine portrait={action.type === 'dialogue' ? action.portrait : undefined} text={action.text} />
      </>}
    </div>
    {waiting && <p role="status">{waiting}</p>}
    <button ref={button} type="button" className="button primary" disabled={unavailable}
      aria-describedby="cutscene-line" onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        if (!event.repeat) advance()
      }} onClick={advance}>Continue</button>
  </section>
}

export function CutsceneToolbar({ onSkip, onExit, skipLabel = 'Skip Opening' }: { onSkip?: () => void; onExit: () => void; skipLabel?: string }) {
  return <div className="cutscene-toolbar">
    {onSkip && <Button className="chapter-exit dark-panel" onClick={onSkip}>{skipLabel}</Button>}
    <Button className="chapter-exit dark-panel" onClick={onExit}>Story Chapters</Button>
  </div>
}
