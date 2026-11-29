import { useState } from 'react'
import { chapterCatalogue, findChapter } from '../chapters/registry'
import type { ChapterDefinition } from '../chapters/definition'
import type { Difficulty } from '../chapters/timer'
import { hasChapterCredential } from '../multiplayer/client'
import { Button, Modal } from './ui'
import { chapterAvailability, mayPlayChapter } from '../chapters/availability'

export function ChapterSelection({ selectedId, multiplayerEndpoint, completedSolo, completedOnline, onSolo, onLobby, onClose, onClassroom, onFacilitator }: {
  selectedId?: string
  multiplayerEndpoint?: string
  completedSolo: ReadonlySet<string>
  completedOnline?: ReadonlySet<string>
  onSolo: (chapter: ChapterDefinition, difficulty: Difficulty) => void
  onLobby: (chapter: ChapterDefinition, mode: 'create' | 'join') => void
  onClose: () => void
  onClassroom: () => void
  onFacilitator: () => void
}) {
  const [chapter, select] = useState(() => selectedId ? findChapter(selectedId) : undefined)
  const [difficulty, setDifficulty] = useState<Difficulty>('normal')
  const multiplayerAvailable = !!multiplayerEndpoint
  const onlineState = (entry: ChapterDefinition) => chapterAvailability(entry, 'online', completedOnline ?? new Set())

  if (!chapter) return <Modal title="Story chapters" onClose={onClose}>
    <ul className="chapter-availability-list">
      {chapterCatalogue.map(entry => {
        const status = chapterAvailability(entry, 'solo', completedSolo)
        const playable = findChapter(entry.id)
        const label = entry.release === 'coming-soon' ? 'Coming soon' : status === 'completed' ? 'Completed · Replay available'
          : status === 'locked' ? 'Prerequisites required in solo mode' : status === 'unsupported' ? 'Multiplayer chapter' : 'Available'
        return <li key={entry.id}>
          {playable ? <Button className="primary" onClick={() => select(playable)}>Chapter {entry.number} — {entry.title}</Button>
            : <strong>{entry.title}</strong>}
          <p>{label}</p>
        </li>
      })}
    </ul>
    <div className="chapter-actions">
      {multiplayerAvailable && <>
        <Button className="secondary" onClick={onClassroom}>Join Classroom</Button>
        <Button className="secondary" onClick={onFacilitator}>Facilitator</Button>
      </>}
    </div>
  </Modal>

  return <Modal title={chapter.title} eyebrow={`CHAPTER ${chapter.number}`} onClose={onClose}>
    <p>{chapter.premise}</p>
    {chapterAvailability(chapter, 'solo', completedSolo) === 'completed' && <p>Completed · Replay available</p>}
    {chapterAvailability(chapter, 'solo', completedSolo) === 'locked' && <p>Finish the prerequisite chapters to play solo.</p>}
    {multiplayerAvailable && onlineState(chapter) === 'locked' && <p>Multiplayer access is checked against your online profile.</p>}
    {multiplayerAvailable && onlineState(chapter) === 'completed' && <p>Multiplayer · Completed</p>}
    <label className="chapter-difficulty">Solo practice difficulty
      <select value={difficulty} onChange={event => setDifficulty(event.target.value as Difficulty)}>
        {(Object.keys(chapter.timeLimits) as Difficulty[]).map(mode => {
          const limit = chapter.timeLimits[mode].limitMs
          return <option key={mode} value={mode}>{mode[0].toUpperCase() + mode.slice(1)} — {limit === null ? 'No time limit' : `${limit / 60_000} min`}</option>
        })}
      </select>
    </label>
    <div className="chapter-actions">
      <Button className="primary" disabled={!mayPlayChapter(chapter, 'solo', completedSolo)} onClick={() => onSolo(chapter, difficulty)}>Play Solo</Button>
      <Button className="secondary" disabled={!multiplayerAvailable || !chapter.modes.includes('online')} onClick={() => onLobby(chapter, 'create')}>Create Room</Button>
      <Button className="secondary" disabled={!multiplayerAvailable || !chapter.modes.includes('online')} onClick={() => onLobby(chapter, 'join')}>Join Room</Button>
      {multiplayerEndpoint && hasChapterCredential(multiplayerEndpoint, chapter.id) &&
        <Button className="secondary" onClick={() => onLobby(chapter, 'join')}>Resume Room</Button>}
      <Button className="secondary" onClick={() => select(undefined)}>All Chapters</Button>
    </div>
    {!multiplayerAvailable && <p className="lobby-notice" role="status">Multiplayer is unavailable. A lobby server must be configured.</p>}
  </Modal>
}
