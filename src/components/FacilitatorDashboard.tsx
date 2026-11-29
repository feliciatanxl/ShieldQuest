import { useEffect, useRef, useState } from 'react'
import { chapters, findChapter } from '../chapters/registry'
import { classroomSecretPattern, dashboardRefreshMs, type ClassroomConfig, type ClassroomRef, type ClassroomSummary,
  type FacilitatorIntent, type TeamDetails } from '../multiplayer/classroom'
import { ClassroomClient, ClassroomError } from '../multiplayer/classroomClient'
import { Button, Modal } from './ui'
import { AssessmentReporting } from './AssessmentReporting'
import type { AssessmentSummary, ExportKind } from '../multiplayer/assessment'

const initialConfig: ClassroomConfig = {
  name: '', chapterId: chapters[0].id, difficulty: 'normal', participantLimit: 40, teamLimit: 10, teamSize: 4, admissionMinutes: 20,
}
const words = (value: string) => value.replaceAll('-', ' ').replace(/^./, first => first.toUpperCase())
const time = (ms: number) => {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function FacilitatorDashboard({ endpoint, onClose }: { endpoint: string; onClose: () => void }) {
  const api = useRef<ClassroomClient | undefined>(undefined)
  const secret = useRef('')
  const serializedCreation = useRef<{ config: string; id: string } | undefined>(undefined)
  const inflight = useRef(false)
  const [input, setInput] = useState('')
  const [authenticated, setAuthenticated] = useState(false)
  const [classrooms, setClassrooms] = useState<ClassroomRef[]>([])
  const [config, setConfig] = useState(initialConfig)
  const [selected, setSelected] = useState('')
  const [dashboard, setDashboard] = useState<ClassroomSummary>()
  const [reporting, setReporting] = useState(false)
  const [assessments, setAssessments] = useState<AssessmentSummary>()
  const [selectedTeam, setSelectedTeam] = useState('')
  const [team, setTeam] = useState<TeamDetails>()
  const [projection, setProjection] = useState(false)
  const [confirmation, setConfirmation] = useState<{ label: string; action: FacilitatorIntent }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => () => { api.current?.stop(); secret.current = '' }, [])

  async function call(intent: FacilitatorIntent, requestId?: string) {
    api.current ??= new ClassroomClient(endpoint)
    return api.current.call({ ...intent, secret: secret.current }, requestId)
  }

  function showError(failure: unknown) {
    if (failure instanceof ClassroomError && failure.code === 'FACILITATOR_REQUIRED') {
      secret.current = ''
      setInput('')
      setAuthenticated(false)
      setDashboard(undefined)
      setReporting(false)
      setAssessments(undefined)
      setTeam(undefined)
      setSelected('')
      setSelectedTeam('')
      setProjection(false)
      setConfirmation(undefined)
    }
    setError((failure as Error).message)
  }

  async function perform(intent: FacilitatorIntent, requestId?: string) {
    if (inflight.current) return
    inflight.current = true
    setBusy(true)
    setError('')
    try {
      const result = await call(intent, requestId)
      if (result.type === 'CLASSROOM_LIST') {
        setClassrooms(result.classrooms)
        setAuthenticated(true)
        setInput('')
      }
      if (result.type === 'CLASSROOM_SUMMARY') {
        setDashboard(result.classroom)
        if (intent.type === 'FACILITATOR_CREATE') {
          serializedCreation.current = undefined
          setSelected(result.classroom.id)
          setClassrooms(current => [...current.filter(item => item.id !== result.classroom.id),
            { id: result.classroom.id, name: result.classroom.name }])
        }
      }
      if (result.type === 'ASSESSMENT_SUMMARY') setAssessments(result.summary)
      if (result.type === 'CLASSROOM_TEAM') {
        setSelectedTeam(result.team.summary.id)
        setTeam(result.team)
      }
    } catch (failure) {
      showError(failure)
    } finally {
      inflight.current = false
      setBusy(false)
    }
  }

  async function download(kind: ExportKind) {
    if (inflight.current || !selected || !assessments) return
    inflight.current = true
    setBusy(true)
    setError('')
    try {
      const pages: string[] = []
      let offset: number | undefined = 0
      while (offset !== undefined) {
        const result = await call({ type: 'FACILITATOR_EXPORT', classroomId: selected, kind, offset })
        if (result.type !== 'ASSESSMENT_EXPORT' || result.next !== undefined && (result.next <= offset || result.next > 120)) {
          throw new Error('The server returned an incomplete export.')
        }
        pages.push(result.csv)
        offset = result.next
      }
      const href = URL.createObjectURL(new Blob(pages, { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = href
      link.download = `shieldquest-${selected}-${kind}.csv`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(href), 1000)
    } catch (failure) {
      showError(failure)
    } finally {
      inflight.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!selected || !authenticated || reporting) return
    let stopped = false
    let refreshing = false
    const refresh = async () => {
      if (document.hidden || refreshing || inflight.current) return
      refreshing = true
      try {
        const summary = await call({ type: 'FACILITATOR_CLASSROOM', classroomId: selected })
        if (stopped || inflight.current || summary.type !== 'CLASSROOM_SUMMARY') return
        setDashboard(summary.classroom)
        if (selectedTeam && !projection) {
          const detail = await call({ type: 'FACILITATOR_TEAM', classroomId: selected, roomId: selectedTeam })
          if (!stopped && !inflight.current && detail.type === 'CLASSROOM_TEAM') setTeam(detail.team)
        }
      } catch (failure) {
        if (!stopped) showError(failure)
      } finally {
        refreshing = false
      }
    }
    const interval = window.setInterval(() => { void refresh() }, dashboardRefreshMs)
    return () => { stopped = true; clearInterval(interval) }
  // The connection and credential stay in refs during a dashboard session.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, selectedTeam, projection, authenticated, reporting])

  function selectClassroom(id: string) {
    setSelected(id)
    setDashboard(undefined)
    setReporting(false)
    setAssessments(undefined)
    setSelectedTeam('')
    setTeam(undefined)
    setConfirmation(undefined)
    if (id) void perform({ type: 'FACILITATOR_CLASSROOM', classroomId: id })
  }

  const details = selectedTeam && team?.summary.id === selectedTeam ? team : undefined
  const finished = dashboard?.status === 'completed' || dashboard?.status === 'expired'
  const now = Date.now()
  const numberField = (label: string, name: 'participantLimit' | 'teamLimit' | 'teamSize' | 'admissionMinutes', max: number, min = 1) =>
    <label>{label}<input type="number" required min={min} max={max} value={config[name] || ''}
      onChange={event => setConfig({ ...config, [name]: event.target.valueAsNumber })} /></label>

  return <Modal title={projection ? 'Classroom join instructions' : 'Facilitator dashboard'}
    className="facilitator-modal" onClose={projection ? () => setProjection(false) : onClose}>
    {!authenticated && <form className="lobby-form" onSubmit={event => {
      event.preventDefault()
      if (!classroomSecretPattern.test(input.trim())) { setError('Enter the facilitator credential issued by your organiser.'); return }
      secret.current = input.trim()
      void perform({ type: 'FACILITATOR_LIST' })
    }}>
      <label>Facilitator credential<input type="password" required autoComplete="off" value={input}
        onChange={event => setInput(event.target.value)} /></label>
      <Button className="primary" type="submit" disabled={busy}>Sign in</Button>
    </form>}
    {authenticated && !projection && <label className="facilitator-switch">Classroom
      <select value={selected} disabled={busy} onChange={event => selectClassroom(event.target.value)}>
        <option value="">Create a classroom</option>
        {classrooms.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select>
    </label>}
    {authenticated && !selected && <form className="lobby-form" onSubmit={event => {
      event.preventDefault()
      const serialized = JSON.stringify(config)
      if (serializedCreation.current?.config !== serialized) serializedCreation.current = { config: serialized, id: crypto.randomUUID() }
      void perform({ type: 'FACILITATOR_CREATE', config }, serializedCreation.current.id)
    }}>
      <label>Classroom name<input required maxLength={48} value={config.name}
        onChange={event => setConfig({ ...config, name: event.target.value })} /></label>
      <label>Story chapter<select value={config.chapterId} onChange={event => setConfig({ ...config, chapterId: event.target.value })}>
        {chapters.filter(chapter => chapter.release === 'released' && chapter.modes.includes('classroom'))
          .map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}
      </select></label>
      <label>Difficulty<select value={config.difficulty} onChange={event => setConfig({ ...config, difficulty: event.target.value as ClassroomConfig['difficulty'] })}>
        <option value="relaxed">Relaxed</option><option value="normal">Normal</option><option value="challenge">Challenge</option>
      </select></label>
      <div className="facilitator-config">
        {numberField('Participants', 'participantLimit', Math.min(120, config.teamLimit * config.teamSize), 2)}
        {numberField('Teams', 'teamLimit', 30)}
        {numberField('Players per team', 'teamSize', 4, 2)}
        {numberField('Admission minutes', 'admissionMinutes', 90)}
      </div>
      <Button className="primary" type="submit" disabled={busy}>Create classroom</Button>
    </form>}
    {authenticated && selected && !projection && <div className="lobby-actions">
      <Button className="secondary" aria-pressed={!reporting} disabled={busy} onClick={() => {
        setReporting(false)
        void perform({ type: 'FACILITATOR_CLASSROOM', classroomId: selected })
      }}>Classroom operations</Button>
      <Button className="secondary" aria-pressed={reporting} disabled={busy} onClick={() => {
        setReporting(true)
        void perform({ type: 'FACILITATOR_ASSESSMENTS', classroomId: selected })
      }}>Assessment results</Button>
    </div>}
    {reporting && selected && <AssessmentReporting summary={assessments} busy={busy}
      onRefresh={() => void perform({ type: 'FACILITATOR_ASSESSMENTS', classroomId: selected })} onExport={kind => void download(kind)} />}
    {!reporting && dashboard && dashboard.id === selected && <>
      <section className={projection ? 'classroom-projector is-projected' : 'classroom-projector'}>
        <h3>{dashboard.name}</h3>
        <p>{dashboard.admissionOpen ? 'Admission open' : 'Admission closed'} · {dashboard.admitted}/{dashboard.participantLimit} admitted · {dashboard.connected} connected</p>
        <strong className="classroom-join-code" aria-label={`Classroom code ${dashboard.code}`}>{dashboard.code}</strong>
        <p>Open ShieldQuest and choose Join Classroom. Enter this code and select your team.</p>
        {!projection && <Button className="secondary" onClick={() => setProjection(true)}>Show join screen</Button>}
      </section>
      {!projection && <>
        <p>{findChapter(dashboard.chapterId)?.title} · {words(dashboard.difficulty)} · {words(dashboard.status)}</p>
        <p className="classroom-id">Classroom ID {dashboard.id}</p>
        {dashboard.admissionUntil !== null && <p>Admission closes at {new Date(dashboard.admissionUntil).toLocaleTimeString()}</p>}
        <div className="lobby-actions">
          <Button className="secondary" disabled={busy || finished} onClick={() => {
            void perform({ type: 'FACILITATOR_LIFECYCLE', classroomId: selected, action: dashboard.admissionOpen ? 'close' : 'open' })
          }}>{dashboard.admissionOpen ? 'Close admission' : 'Open admission'}</Button>
          <Button className="secondary" disabled={busy || finished} onClick={() => setConfirmation({
            label: 'End this classroom? Admission and new team starts will close. Active teams can finish within the session window.',
            action: { type: 'FACILITATOR_LIFECYCLE', classroomId: selected, action: 'end' },
          })}>End classroom</Button>
        </div>
        <h3>Teams</h3>
        <p>{dashboard.teams.length}/{dashboard.teamLimit} formed · {dashboard.activeTeams} active · {dashboard.completedReports} reports filed · {dashboard.teamsNeedingHelp} need attention</p>
        <div className="facilitator-room-list">
          {dashboard.teams.map(room => <article key={room.id} className="facilitator-room">
            <div><strong>Team {room.number}</strong> <span>· {room.code}</span></div>
            <p>{words(room.stage)} · {room.connected}/{room.participants} connected · {time(room.elapsedMs)}{room.overtime ? ' · Overtime' : ''}</p>
            <p>SHIELD {room.shieldCompleted.length}/6 · {room.reportFiled ? 'Report filed' : 'Report pending'}</p>
            {!!room.issues.length && <p className="lobby-notice">{room.issues.join(' · ')}</p>}
            <Button className="secondary" disabled={busy} onClick={() => void perform({
              type: 'FACILITATOR_TEAM', classroomId: selected, roomId: room.id,
            })}>Inspect Team {room.number}</Button>
          </article>)}
        </div>
        {details && <section className="facilitator-detail">
          <h3>Team {details.summary.number} details</h3>
          {details.objective && <p>Objective · {details.objective}</p>}
          {details.activity && <p>Challenge · {words(details.activity)} · {details.progress}</p>}
          <ul>{details.participants.map(participant => <li key={participant.id}>
            <strong>{participant.name}</strong> · {participant.connected ? 'Connected' : 'Disconnected'}
            {participant.waitingForReady && ' · Awaiting readiness'}
            {participant.recoveryUntil !== undefined && (participant.recoveryUntil <= now
              ? ' · Recovery expired' : ` · Recovery until ${new Date(participant.recoveryUntil).toLocaleTimeString()}`)}
            {participant.outstandingRoles > 0 && ` · ${participant.outstandingRoles} outstanding roles`}
            {participant.rolesReleased && ' · Roles released'}
            {participant.canRelease && <Button className="secondary" disabled={busy} onClick={() => setConfirmation({
              label: `Release ${participant.name}’s outstanding roles for their team?`,
              action: { type: 'FACILITATOR_RELEASE', classroomId: selected, roomId: selectedTeam, participantId: participant.id },
            })}>Release roles for {participant.name}</Button>}
          </li>)}</ul>
          {details.canClose && <Button className="secondary" disabled={busy || dashboard.status === 'expired'} onClick={() => setConfirmation({
            label: 'Close this abandoned team room?',
            action: { type: 'FACILITATOR_CLOSE_TEAM', classroomId: selected, roomId: selectedTeam },
          })}>Close abandoned room</Button>}
        </section>}
        {confirmation && <div className="lobby-notice" role="alert">
          <p>{confirmation.label}</p>
          <Button className="primary" disabled={busy} onClick={() => {
            void perform(confirmation.action)
            setConfirmation(undefined)
          }}>Confirm</Button>
          <Button className="secondary" onClick={() => setConfirmation(undefined)}>Cancel</Button>
        </div>}
      </>}
    </>}
    {error && <p className="lobby-error" role="alert">{error}</p>}
  </Modal>
}
