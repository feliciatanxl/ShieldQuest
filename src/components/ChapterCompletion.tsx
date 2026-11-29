import { useEffect, useRef } from 'react'
import { BookOpenCheck, Clock, Shield } from 'lucide-react'
import type { ChapterCompletion as Summary } from '../chapters/completion'
import { Button } from './ui'
import { MissionReward } from './GuardianProgress'
import type { ProgressionReceipt } from '../chapters/rewards'
import './chapterCompletion.css'

function duration(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function ChapterCompletion({ summary, onReturn, onReplay, onAssessment, disabled, notice, rewards, rewardMessage, retryReward, reducedMotion }: {
  summary: Summary
  onReturn: (destination: Summary['returnTo']) => void
  onReplay: () => void
  onAssessment?: () => void
  disabled?: boolean
  notice?: string
  rewards?: ProgressionReceipt
  rewardMessage?: string
  retryReward?: () => void
  reducedMotion?: boolean
}) {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => { title.current?.focus() }, [])
  return <section className="chapter-finale" aria-labelledby="chapter-finale-title">
    <div className="chapter-finale-card">
      <header>
        <span className="chapter-finale-icon"><BookOpenCheck aria-hidden="true" /></span>
        <div>
          <p className="eyebrow">Mission complete</p>
          <h1 id="chapter-finale-title" ref={title} tabIndex={-1}>{summary.title}</h1>
          <p>{summary.mode === 'solo' ? 'Solo' : 'Cooperative'} · {summary.difficulty}</p>
        </div>
      </header>
      <dl className="chapter-finale-stats">
        <div><dt><Clock size={16} aria-hidden="true" /> Investigation time</dt><dd>{duration(summary.elapsedMs)}</dd>
          {summary.overtimeMs > 0 && <small>Overtime +{duration(summary.overtimeMs)}</small>}</div>
        <div><dt><Shield size={16} aria-hidden="true" /> SHIELD activities</dt><dd>{summary.shieldActivities}/{summary.shieldActivityTotal}</dd>
          <small>Activity completion</small></div>
        <div><dt>Evidence recorded</dt><dd>{summary.evidenceCount}</dd><small>{summary.optionalDiscoveries} optional discoveries</small></div>
        <div><dt>Objectives finished</dt><dd>{summary.objectives}</dd>
          {summary.mode === 'cooperative' && <small>Team size {summary.initialTeamSize} at start · {summary.finalTeamSize} at finish</small>}</div>
      </dl>
      <article className="chapter-finale-report">
        <h2>Investigation report filed</h2>
        <p>{summary.report.finding}</p>
        <p><strong>{summary.report.channel}.</strong> {summary.report.followUp}</p>
        <p>{summary.outcome}</p>
      </article>
      <MissionReward receipt={rewards} message={rewardMessage} onRetry={retryReward} reducedMotion={reducedMotion} />
      {summary.contributors.length > 0 && <details>
        <summary>Recorded discoveries by teammate</summary>
        <ul>{summary.contributors.map(({ name, discoveries }, index) =>
          <li key={index}>{name} · {discoveries} {discoveries === 1 ? 'entry' : 'entries'}</li>)}</ul>
      </details>}
      <p className="chapter-finale-note">Individual competency results are recorded separately in assessment history.</p>
      {notice && <p role="status">{notice}</p>}
      <div className="chapter-finale-actions">
        <Button className="primary" disabled={disabled} onClick={() => onReturn(summary.returnTo)}>Return to {summary.returnTo}</Button>
        <Button className="secondary" disabled={disabled} onClick={onReplay}>Replay Chapter</Button>
        {onAssessment && <Button className="secondary" disabled={disabled} onClick={onAssessment}>Classroom assessment</Button>}
      </div>
    </div>
  </section>
}
