import { useEffect, useRef, useState } from 'react'
import { classroomCodePattern, type AdmissionView, type ClassroomSeat } from '../multiplayer/classroom'
import { ClassroomClient, classroomSeat } from '../multiplayer/classroomClient'
import { Button, Modal } from './ui'

export function ClassroomEntry({ endpoint, initialCode = '', onClose, onTeam }: {
  endpoint: string
  initialCode?: string
  onClose: () => void
  onTeam: (seat: ClassroomSeat, chapterId: string) => void
}) {
  const [code, setCode] = useState(initialCode)
  const [view, setView] = useState<AdmissionView>()
  const [seat, setSeat] = useState<ClassroomSeat>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const client = useRef<ClassroomClient | undefined>(undefined)
  useEffect(() => () => client.current?.stop(), [])

  async function check() {
    if (!classroomCodePattern.test(code)) {
      setError('Enter the eight characters displayed by your facilitator.')
      return
    }
    const next = seat?.code === code ? seat : classroomSeat(endpoint, code)
    client.current?.stop()
    const lookup = new ClassroomClient(endpoint, next)
    client.current = lookup
    setBusy(true)
    setError('')
    setView(undefined)
    setSeat(next)
    try {
      const result = await lookup.call({ type: 'CLASSROOM_OPTIONS' })
      if (result.type === 'CLASSROOM_OPTIONS') setView(result.admission)
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      lookup.stop()
      setBusy(false)
    }
  }

  return <Modal title="Join Classroom" onClose={onClose}>
    <p>Enter the code from your facilitator. You’ll receive a student nickname. Keep this tab open to reconnect to your team.</p>
    <form className="lobby-form" onSubmit={event => { event.preventDefault(); void check() }}>
      <label>Classroom code
        <input autoCapitalize="characters" autoComplete="off" spellCheck={false} minLength={8} maxLength={8} required disabled={busy}
          value={code} onChange={event => { setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); setView(undefined) }} />
      </label>
      <Button className="primary" type="submit" disabled={busy}>{busy ? 'Checking…' : view ? 'Refresh teams' : 'Find classroom'}</Button>
    </form>
    {error && <p className="lobby-error" role="alert">{error}</p>}
    {view && seat && <section className="classroom-teams">
      <h3>{view.name}</h3>
      <p role="status">{view.open ? 'Admission open' : `Admission closed · ${view.status.replaceAll('-', ' ')}`}</p>
      {view.seatExpired ? <p>Your place in Team {view.assignedTeam} has expired. Ask your facilitator for help.</p>
      : view.assignedTeam ? <Button className="primary" onClick={() => onTeam({ ...seat, team: view.assignedTeam }, view.chapterId)}>
        Reconnect to Team {view.assignedTeam}
      </Button> : view.open && <>
        <p>Choose the team your facilitator asks you to join.</p>
        <div className="classroom-team-options">{view.teams.map(team => <Button key={team.number} className="secondary"
          disabled={!team.available} onClick={() => onTeam({ ...seat, team: team.number }, view.chapterId)}>
          Team {team.number} <span>{team.participants}/{view.teamSize}</span>
        </Button>)}</div>
      </>}
    </section>}
  </Modal>
}
