import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Copy, Radio, Shield } from 'lucide-react'
import type { ChapterDefinition } from '../chapters/definition'
import type { Avatar } from '../state/avatar'
import { LobbyClient, type LobbyState } from '../multiplayer/client'
import { readProfile, roomCodePattern, type Intent, type RoomPlayer } from '../multiplayer/protocol'
import type { ChapterEntryIntent, ChapterStoryIntent } from '../multiplayer/chapterContract'
import type { CooperationIntent } from '../multiplayer/cooperation'
import type { AssessmentIntent } from '../multiplayer/assessment'
import type { Difficulty } from '../chapters/timer'
import { AvatarSprite } from './AvatarSprite'
import { ChapterEntry } from './ChapterEntry'
import type { WorldTransport } from './ChapterWorld'
import { Button, Modal } from './ui'
import type { ClassroomSeat } from '../multiplayer/classroom'
import type { Location } from '../game/locations'

export function MultiplayerLobby({ mode, endpoint, avatar, chapter, onClose, onChapterScene, onChapterReturn, onChapterReplay, reducedMotion = false, classroom }: {
  mode: 'create' | 'join'; endpoint: { url: string; local: boolean }; avatar: Avatar; chapter?: ChapterDefinition; onClose: () => void
  onChapterScene?: (active: boolean) => void; reducedMotion?: boolean
  onChapterReturn?: (destination: Location) => void
  onChapterReplay?: () => void
  classroom?: ClassroomSeat
}) {
  const [state, setState] = useState<LobbyState>({ connection: 'connecting', room: null })
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [notice, setNotice] = useState('')
  const [difficulty, setDifficulty] = useState<Difficulty>('normal')
  const client = useRef<LobbyClient>(null)
  const afterLeave = useRef<() => void>(undefined)
  const codeInput = useRef<HTMLInputElement>(null)
  const chapterId = chapter?.id
  const { minPlayers, maxPlayers } = chapter?.multiplayer ?? { minPlayers: 2, maxPlayers: 2 }
  const teamSize = state.room?.classroom?.teamSize ?? maxPlayers
  useEffect(() => {
    const connection = new LobbyClient(endpoint.url, setState, () => (afterLeave.current ?? onClose)(), chapterId,
      classroom && { ...classroom, avatar })
    client.current = connection
    return () => {
      connection.stop()
      client.current = null
    }
  }, [endpoint.url, onClose, chapterId, classroom, avatar])

  const { room, connection, pending, playerId } = state
  const self = room?.players.find(player => player.id === playerId)
  const host = self?.role === 'host'
  const active = !!room && room.status !== 'CLOSED'
  const chapterScene = !!chapter && !!room?.chapter && !!self
  useLayoutEffect(() => {
    onChapterScene?.(chapterScene)
    return () => onChapterScene?.(false)
  }, [chapterScene, onChapterScene])
  const chapterIntent = useCallback((intent: ChapterEntryIntent | ChapterStoryIntent | CooperationIntent | AssessmentIntent |
    Extract<Intent, { type: 'GET_PROGRESSION' }>) =>
    client.current?.perform(intent), [])
  const transport = useMemo<WorldTransport>(() => ({
    move: (run, pose, door) => client.current?.move(run, pose, door),
    subscribe: listener => client.current?.subscribeWorld(listener) ?? (() => {}),
  }), [])
  const busy = connection !== 'online' || !!pending
  const starting = room?.players.filter(player => !room.classroom || player.connected || (player.recoveryUntil ?? Infinity) > Date.now())
  const canStart = host && room?.status === 'WAITING' && starting && starting.length >= minPlayers && starting.length <= teamSize &&
    starting.every(player => player.connected && player.ready)

  function leave(destination = onClose) {
    if (classroom) {
      client.current?.stop()
      destination()
    } else if (pending) {
      setNotice('Wait for the server to confirm your current action.')
    } else if (!active) {
      client.current?.stop(true)
      destination()
    } else if (!busy) {
      afterLeave.current = destination
      client.current?.perform({ type: 'LEAVE_ROOM' })
    } else {
      setNotice('Reconnect to leave on the server. Closing this tab starts the reconnection grace period.')
    }
  }

  async function copy() {
    if (!room) return
    try {
      await navigator.clipboard.writeText(room.code)
      setNotice('Room code copied.')
    } catch {
      codeInput.current?.focus()
      codeInput.current?.select()
      setNotice('Code selected. Copy it using your device’s copy command.')
    }
  }

  if (chapter && room?.chapter && self) return <ChapterEntry key={room.chapter.runId} chapter={chapter} room={room} run={room.chapter}
    entry={state.chapterEntry} state={state} notice={notice} reducedMotion={reducedMotion} transport={transport} onIntent={chapterIntent}
    onLeave={() => leave()} onReturn={destination => leave(onChapterReturn && (() => onChapterReturn(destination)))} onReplay={() => leave(onChapterReplay)} />

  return <Modal title={chapter?.title ?? 'The Mysterious House'} eyebrow={chapter ? `CHAPTER ${chapter.number}` : 'ESCAPE ROOM ADVENTURE'} className="lobby-modal" onClose={() => leave()}>
    <h3>{room?.status === 'IN_GAME' ? 'Multiplayer Session' : 'Multiplayer Lobby'}</h3>
    <p className="lobby-connection" role="status"><Radio size={16} aria-hidden="true" />
      {connection === 'online' ? 'Connected to lobby server' : connection === 'connecting' ? 'Connecting to lobby server…' : 'Connection lost. Reconnecting…'}
    </p>
    {endpoint.local && <p className="lobby-notice">Local development server</p>}
    {state.error && <p className="lobby-error" role="alert">{state.error}</p>}
    {!room && classroom && <p>Keep this browser tab to reconnect to your classroom team. Return to Join Classroom to check team availability.</p>}
    {!room && !classroom && <form className="lobby-form" onSubmit={event => {
      event.preventDefault()
      const profile = readProfile({ name, avatar })
      if (!profile) {
        setNotice('Enter a name of up to 24 characters. Start with a letter or number.')
        return
      }
      if (mode === 'join' && !roomCodePattern.test(code)) {
        setNotice('Enter the six characters shown on the host’s screen.')
        return
      }
      setNotice('')
      if (mode === 'create') {
        client.current?.perform(chapterId ? { type: 'CREATE_CHAPTER_ROOM', chapterId, profile } : { type: 'CREATE_ROOM', profile })
      } else {
        client.current?.perform(chapterId ? { type: 'JOIN_CHAPTER_ROOM', chapterId, profile, code } : { type: 'JOIN_ROOM', profile, code })
      }
    }}>
      <label>Display Name<input required maxLength={24} value={name} onChange={event => setName(event.target.value)} autoComplete="nickname" /></label>
      {mode === 'join' && <label>Room Code<input required value={code} maxLength={6} minLength={6}
        onChange={event => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
        autoComplete="off" autoCapitalize="characters" spellCheck={false} /></label>}
      <Button type="submit" className="primary" disabled={busy}>{mode === 'create' ? 'Create Room' : 'Join Room'}</Button>
      <Button className="secondary" onClick={() => leave()}>Back</Button>
    </form>}
    {room?.status === 'CLOSED' && <div className="house-entry-actions">
      <p role="status">This room has closed.</p>
      <Button className="secondary" onClick={() => leave()}>Back</Button>
    </div>}
    {active && room && <>
      {room.classroom ? <p>Classroom team {room.classroom.team} · {room.classroom.difficulty} difficulty</p> : <div className="lobby-code">
        <label>Room Code<input ref={codeInput} readOnly value={room.code} /></label>
        <Button className="secondary" onClick={copy}><Copy size={16} aria-hidden="true" /> Copy Room Code</Button>
      </div>}
      <ol className="lobby-roster">
        <PlayerSlot player={room.players.find(player => player.role === 'host')} role="Host" you={playerId} />
        {room.players.filter(player => player.role === 'guest').map(player =>
          <PlayerSlot key={player.id} player={player} role="Guest" you={playerId} />)}
        {room.status === 'WAITING' && Array.from({ length: Math.max(0, teamSize - room.players.length) }, (_, index) =>
          <PlayerSlot key={index} role="Guest" />)}
      </ol>
      {chapter && room.status === 'WAITING' && <p>Start with {minPlayers}–{teamSize} players once everyone is ready.</p>}
      {chapter && host && !room.classroom && room.status === 'WAITING' && <label className="chapter-difficulty">Team difficulty
        <select value={difficulty} onChange={event => setDifficulty(event.target.value as Difficulty)}>
          {(['relaxed', 'normal', 'challenge'] as const).map(mode => {
            const limit = chapter.timeLimits[mode].limitMs
            return <option key={mode} value={mode}>{mode[0].toUpperCase() + mode.slice(1)} — {limit === null ? 'No time limit' : `${limit / 60_000} min`}</option>
          })}
        </select>
      </label>}
      {room.status === 'IN_GAME' && <div className="lobby-notice" role="status">
        {chapter ? <p>The lobby has started. Waiting for a chapter session from the server.</p> : <>
          <strong>Level 1 — The Missing Evidence</strong>
          <p>Both players have started the session. Shared movement, puzzles and inventory are in development. Play Solo from the house entrance to play the full level.</p>
        </>}
      </div>}
      {room.status === 'STARTING' && <p role="status">Starting the session…</p>}
      <div className="lobby-actions">
        {room.status === 'WAITING' && self && <Button className="secondary" disabled={busy}
          onClick={() => client.current?.perform({ type: 'SET_READY', ready: !self.ready })}>{self.ready ? 'Not Ready' : 'Ready'}</Button>}
        {room.status === 'WAITING' && host && <Button className="primary" disabled={busy || !canStart}
          onClick={() => client.current?.perform({ type: 'START_GAME', ...(chapter && { difficulty }) })}>{chapter ? 'Start Session' : 'Start Game'}</Button>}
        <Button className="secondary" onClick={() => leave()}>{room.classroom ? 'Disconnect' : 'Leave Room'}</Button>
      </div>
    </>}
    {notice && <p className="lobby-notice" role="status">{notice}</p>}
  </Modal>
}

function PlayerSlot({ player, role, you }: { player?: RoomPlayer; role: string; you?: string }) {
  return <li className="lobby-player">
    <span className="lobby-avatar">{player ? <AvatarSprite avatar={player.avatar} /> : <Shield size={25} aria-hidden="true" />}</span>
    <div>
      <small>{role}{player?.id === you && !!you ? ' · You' : ''}</small>
      <strong>{player?.name ?? 'Waiting for a player'}</strong>
      {player && <p>{player.connected ? 'Connected' : 'Disconnected'} · {player.ready ? 'Ready' : 'Not ready'}</p>}
    </div>
  </li>
}
