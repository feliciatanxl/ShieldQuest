import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Radio } from 'lucide-react'
import type { ChapterDefinition } from '../chapters/definition'
import type { Location } from '../game/locations'
import { chapterPlayable, type ChapterEntryIntent, type ChapterSessionView, type ChapterStoryIntent, type PrivateChapterEntry } from '../multiplayer/chapterContract'
import { isCutsceneCue, viewedCutscene } from '../chapters/cutscene'
import { saveChapterCompletion } from '../chapters/completion'
import { isEvidenceHotspot, type ChapterHotspot, type HotspotId, type SceneStage } from '../game/events'
import type { LobbyState } from '../multiplayer/client'
import type { Intent, RoomView } from '../multiplayer/protocol'
import type { CooperationIntent } from '../multiplayer/cooperation'
import { isWorldLocation, type WorldLocation } from '../multiplayer/movement'
import { ChapterWorld, type WorldTransport } from './ChapterWorld'
import { SharedChapterCutscene } from './SharedChapterCutscene'
import { SharedChapterInvestigation, type SharedInvestigationPanel } from './SharedChapterInvestigation'
import { MissionTimer } from './MissionTimer'
import { Button } from './ui'
import { ControlledAssessment } from './ControlledAssessment'
import type { AssessmentIntent } from '../multiplayer/assessment'
import { ChapterCompletion } from './ChapterCompletion'
import { GuardianProfile, GuardianStatus } from './GuardianProgress'
import { GuardianShop } from './GuardianShop'

function rememberFirstCue(playbacks: Set<string>, playbackId: string) {
  playbacks.add(playbackId)
  try { sessionStorage.setItem(`shieldquest.cutscene-started:${playbackId}`, '1') } catch { /* Session storage is optional. */ }
}

function consumeFirstCue(playbacks: Set<string>, playbackId: string) {
  const started = playbacks.delete(playbackId)
  try {
    const key = `shieldquest.cutscene-started:${playbackId}`
    const resumed = sessionStorage.getItem(key) === '1'
    sessionStorage.removeItem(key)
    return started || resumed
  } catch {
    return started
  }
}

export function ChapterEntry({ chapter, room, run, entry, state, notice, reducedMotion, transport, onIntent, onLeave, onReturn, onReplay }: {
  chapter: ChapterDefinition
  room: RoomView
  run: ChapterSessionView
  entry?: PrivateChapterEntry
  state: LobbyState
  notice: string
  reducedMotion: boolean
  transport: WorldTransport
  onIntent: (intent: ChapterEntryIntent | ChapterStoryIntent | CooperationIntent | AssessmentIntent |
    Extract<Intent, { type: 'GET_PROGRESSION' }>) => void
  onLeave: () => void
  onReturn: (destination: Location) => void
  onReplay: () => void
}) {
  const self = room.players.find(player => player.id === state.playerId)
  const compatible = run.contentRevision === chapter.multiplayer.contentRevision
  const online = state.connection === 'online'
  const canSend = online && !state.pending
  const [stage, setStage] = useState<SceneStage | null>(null)
  const scene = stage?.location
  const [panel, setPanel] = useState<SharedInvestigationPanel>()
  const [release, setRelease] = useState<string>()
  const [assessmentOpen, setAssessmentOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [shopOpen, setShopOpen] = useState(false)
  const [completionStorageFailed, setCompletionStorageFailed] = useState(false)
  const [locations, setLocations] = useState<Record<string, WorldLocation>>({})
  const startedPlaybacks = useRef(new Set<string>())
  const noteLocation = useCallback((id: string, location: WorldLocation) => {
    setLocations(previous => previous[id] === location ? previous : { ...previous, [id]: location })
  }, [])
  const initial = state.worldSelf
  const { cutscene, runId } = run
  const activity = useRef(run.team?.activity)
  activity.current = run.team?.activity
  const privateRequested = useRef<string>(undefined)
  const definition = chapter.investigation
  const cinematic = chapter.cutscenes.find(item => item.id === cutscene?.cutsceneId && item.revision === cutscene.cutsceneRevision)
  const sendCinematicIntent = (intent: ChapterStoryIntent) => {
    if (intent.type === 'CUTSCENE_READY' && cinematic && intent.actionIndex === cinematic.actions.findIndex(isCutsceneCue)) {
      rememberFirstCue(startedPlaybacks.current, intent.playbackId)
    }
    onIntent(intent)
  }
  const hotspots = useMemo(() => definition?.evidence.map((item): ChapterHotspot => ({
    id: `evidence:${item.id}`, label: item.prompt, at: item.at, radius: item.radius, location: item.location,
  })) ?? [], [definition])
  const interactions = useMemo(() => [...chapter.environment.interactions, ...hotspots.map(item => item.id)],
    [chapter.environment.interactions, hotspots])
  const blocked = useRef(false)
  blocked.current = !!state.pending
  const interact = useCallback((id: HotspotId) => {
    if (blocked.current) return
    if (isEvidenceHotspot(id)) {
      const evidence = id.slice('evidence:'.length)
      onIntent({ type: 'CHAPTER_DISCOVER', runId, evidence })
      setPanel({ type: 'evidence', id: evidence })
    } else if (definition?.witnesses.some(witness => witness.id === id)) {
      const current = activity.current
      if (current?.phase === 'encounter' && chapter.shield?.challenges.some(item => item.id === current.id && item.encounter?.resident === id)) {
        onIntent({ type: 'TEAM_START_ENCOUNTER', runId, challengeId: current.id })
        setPanel({ type: 'cooperation' })
      } else setPanel({ type: 'witness', id })
    }
  }, [chapter.shield, definition, onIntent, runId])

  function confirmScene() {
    if (!initial || !scene) return
    onIntent({ type: 'CHAPTER_SCENE_READY', runId: run.runId, contentRevision: run.contentRevision,
      expectedVersion: run.version, location: scene, viewed: chapter.cutscenes.flatMap(item =>
        viewedCutscene(chapter.id, item) ? [`${item.id}:${item.revision}`] : []) })
  }

  const acknowledged = !!self && run.readyPlayerIds.includes(self.id)
  const playable = chapterPlayable(run.status)
  const caseAvailable = playable || run.status === 'ending-ready'
  const exploring = online && acknowledged && playable
  const playing = cutscene?.status === 'playing'
  const completion = run.completion
  const progression = state.progression
  const rewardReceipt = progression?.runId === runId ? progression : undefined
  const requestedProgression = useRef<string>(undefined)
  const progressionKey = completion ? runId : 'profile'
  useEffect(() => {
    if (!online) { requestedProgression.current = undefined; return }
    if (!canSend || !chapter.rewards || (!completion && (!acknowledged || !playable)) ||
      (completion ? !!rewardReceipt : !!progression) || requestedProgression.current === progressionKey) return
    requestedProgression.current = progressionKey
    onIntent({ type: 'GET_PROGRESSION', ...(completion && { runId }) })
  }, [acknowledged, canSend, chapter.rewards, completion, online, onIntent, playable, progression, progressionKey, rewardReceipt, runId])
  useEffect(() => { if (!playable) { setProfileOpen(false); setShopOpen(false) } }, [playable])
  useEffect(() => {
    if (completion) setCompletionStorageFailed(!saveChapterCompletion(completion))
  }, [completion])
  useEffect(() => { if (!entry) setStage(null) }, [entry])
  useEffect(() => { if (!caseAvailable || !online) setPanel(undefined) }, [online, caseAvailable])
  const teamActivity = run.team?.activity
  const privateKey = run.team && `${teamActivity?.id}:${teamActivity?.phase}:${teamActivity?.assignmentRevision}:${run.team.completed.length}`
  useEffect(() => {
    if (!online || panel?.type !== 'cooperation') { privateRequested.current = undefined; return }
    if (!acknowledged || !canSend || !privateKey || privateRequested.current === privateKey) return
    privateRequested.current = privateKey
    onIntent({ type: 'GET_CHAPTER_PRIVATE', runId })
  }, [acknowledged, canSend, online, onIntent, panel?.type, privateKey, runId])
  useEffect(() => {
    if (!cutscene || !cinematic || !self) return
    if (cutscene.status === 'playing' && cutscene.actionIndex === cinematic.actions.findIndex(isCutsceneCue) &&
      cutscene.readyPlayerIds.includes(self.id)) rememberFirstCue(startedPlaybacks.current, cutscene.playbackId)
    if (cutscene.status !== 'playing') {
      const started = consumeFirstCue(startedPlaybacks.current, cutscene.playbackId)
      if (started && cutscene.status === 'complete') viewedCutscene(chapter.id, cinematic, true)
    }
  }, [chapter.id, cinematic, cutscene, self])
  useEffect(() => {
    if (!compatible || !canSend || state.error) return
    if (!entry) onIntent({ type: 'GET_CHAPTER_ENTRY', runId: run.runId })
    else if (scene && initial && !acknowledged) confirmScene()
  }, [acknowledged, canSend, compatible, entry, initial, run, scene, state.error, onIntent])

  const sceneStatus = !compatible ? 'This client has a different chapter revision. Reload to update it, or leave the room.'
    : !entry ? 'Retrieving your scene entry…'
      : !initial ? 'The server did not provide a world position.' : !scene ? 'Loading chapter scene…' : !acknowledged ? 'Confirming scene readiness…'
        : run.status === 'opening' ? 'Shared opening' : run.status === 'mid-story' ? 'Jun’s clarification'
          : run.status === 'ending' ? 'Shared ending · report filed' : run.status === 'completed' ? 'Mission complete'
          : run.status === 'ending-ready' ? 'Investigation report filed'
            : run.status === 'shield-checkpoint' ? 'Investigation checkpoint reached'
            : playable ? 'Team investigation' : `Waiting for teammates · ${run.readyPlayerIds.length}/${room.players.length} ready`

  return <section className="chapter-entry-scene" aria-label="Cooperative chapter" data-run-id={run.runId} data-chapter-status={run.status}>
    {(!completion || !acknowledged) && compatible && entry && initial && isWorldLocation(initial.location) && self &&
      <ChapterWorld runId={run.runId} initial={initial} players={room.players} readyIds={run.readyPlayerIds} self={self}
        transport={transport} enabled={exploring} inputBlocked={!!panel || assessmentOpen || profileOpen || shopOpen} reducedMotion={reducedMotion}
        hotspots={hotspots} interactions={interactions} onStage={setStage} onInteract={interact} onLocation={noteLocation} />}
    {playing && cutscene && cinematic && stage && self && <SharedChapterCutscene key={cutscene.playbackId}
      definition={cinematic} playback={cutscene} stage={stage} playerId={self.id} online={online && acknowledged}
      pending={!!state.pending} clock={run.clock} receivedAt={state.clockReceivedAt ?? performance.now()} onIntent={sendCinematicIntent} />}
    {(run.status === 'mid-story' || run.status === 'ending') && <div className="shared-case-hud">
      <MissionTimer clock={{ elapsedMs: run.clock.elapsedMs, runningSince: null }} rules={run.clock} />
      <small className="dark-panel chapter-clock-paused">{run.status === 'ending' ? 'Final investigation time' : 'Paused for story'}</small>
    </div>}
    {caseAvailable && stage && self && <SharedChapterInvestigation chapter={chapter} run={run} playerId={self.id}
      players={room.players} personal={entry?.team}
      panel={online ? panel : undefined} pending={!!state.pending} error={state.error}
      receivedAt={state.clockReceivedAt ?? performance.now()} onPanel={setPanel} onIntent={onIntent} />}
    {completion ? <ChapterCompletion summary={completion} onReturn={onReturn} onReplay={onReplay} disabled={!canSend}
      reducedMotion={reducedMotion} rewards={rewardReceipt}
      rewardMessage={!chapter.rewards ? 'This chapter has no rewards setting.' : !rewardReceipt && !online
        ? 'Reconnecting to retrieve your saved rewards…' : !rewardReceipt && state.error ? 'Your reward receipt could not be retrieved.' : undefined}
      retryReward={!rewardReceipt && state.error && canSend ? () => onIntent({ type: 'GET_PROGRESSION', runId }) : undefined}
      notice={state.error ?? (!online ? 'Reconnecting to your team…' : completionStorageFailed
        ? 'The completion could not be saved in this browser.' : notice)}
      onAssessment={room.classroom?.assessments && acknowledged ? () => {
        setAssessmentOpen(true)
        onIntent({ type: 'GET_CONTROLLED_ASSESSMENT', runId })
      } : undefined} /> : <div className="chapter-entry-overlay">
      <section className="dark-panel chapter-entry-status" aria-label="Room and scene status">
        <header><h2>{chapter.title}</h2><span>ROOM <strong>{room.code}</strong></span></header>
        <p role="status"><Radio size={15} aria-hidden="true" />{!online ? 'Connection interrupted. Reconnecting…'
          : state.recovery === 'restoring' ? 'Restoring your position and team activity…' : sceneStatus}</p>
        {state.recovery === 'restored' && <p className="chapter-entry-scope" role="status">Connection restored.</p>}
        {exploring && progression && <GuardianStatus profile={progression.profile} onOpen={() => {
          setPanel(undefined)
          setProfileOpen(true)
        }} />}
        {run.status === 'shield-checkpoint' && !run.investigation.story.includes(definition?.midStory.completedBy ?? '') &&
          <p className="chapter-entry-scope">Complete the team’s SHIELD activities through Trace the pressure to hear Jun’s clarification.</p>}
        <details className="chapter-team"><summary>Team · {room.players.filter(player => player.connected).length}/{room.players.length} connected</summary>
        <ul aria-label="Teammates">
          {room.players.map(player => <li key={player.id}>
            <strong>{player.name}{player.id === self?.id ? ' (you)' : ''}{player.role === 'host' ? ' · Host' : ''}</strong>
            <span>{!player.connected ? player.rolesReleased ? 'Roles released' : 'Reconnecting'
              : !run.readyPlayerIds.includes(player.id) ? player.recoveryUntil ? 'Restoring' : 'Loading'
                : locations[player.id] === 'Neighbourhood' ? 'Neighbourhood' : 'Sunshine Minimart'}</span>
            {self?.role === 'host' && online && acknowledged && !player.connected && !player.rolesReleased &&
              player.recoveryUntil !== undefined && <div className="chapter-role-release">
              {release === player.id ? <>
                <p>Release outstanding responsibilities while keeping this seat’s assessment records?</p>
                <Button className="secondary" disabled={!canSend} onClick={() => {
                  onIntent({ type: 'CHAPTER_RELEASE_ROLES', runId, participantId: player.id })
                  setRelease(undefined)
                }}>Confirm Release</Button>
                <Button className="secondary" onClick={() => setRelease(undefined)}>Cancel</Button>
              </> : <Button className="secondary" onClick={() => setRelease(player.id)}
                aria-label={`Release roles for ${player.name}`}>Release Roles</Button>}
            </div>}
          </li>)}
        </ul>
        </details>
        {(state.error || notice) && <p role="alert">{state.error ?? notice}</p>}
        <div className="chapter-actions">
          {compatible && ((state.error && !entry) || (entry && !initial)) && <Button className="secondary" disabled={!canSend}
            onClick={() => onIntent({ type: 'GET_CHAPTER_ENTRY', runId: run.runId })}>Retry Entry</Button>}
          {compatible && state.error && scene && !acknowledged &&
            <Button className="secondary" disabled={!canSend} onClick={confirmScene}>Confirm Scene</Button>}
          {room.classroom?.assessments && acknowledged && <Button className="secondary" disabled={!canSend} onClick={() => {
            setPanel(undefined)
            setAssessmentOpen(true)
            onIntent({ type: 'GET_CONTROLLED_ASSESSMENT', runId })
          }}>Classroom assessment</Button>}
          <Button className="secondary" onClick={onLeave}>{room.classroom ? 'Disconnect' : 'Leave Room'}</Button>
        </div>
      </section>
    </div>}
    {assessmentOpen && <ControlledAssessment runId={runId} receipt={state.assessment} pending={!canSend || !acknowledged} error={state.error}
      onIntent={onIntent} onClose={() => setAssessmentOpen(false)} />}
    {profileOpen && self && progression && <GuardianProfile avatar={self.avatar} profiles={[progression.profile]}
      onShop={room.classroom ? () => { setProfileOpen(false); setShopOpen(true) } : undefined}
      onClose={() => setProfileOpen(false)} />}
    {shopOpen && self && progression && <GuardianShop avatar={self.avatar} solo={progression.profile} initialView="shop" readOnly
      onClose={() => { setShopOpen(false); setProfileOpen(true) }} />}
  </section>
}
