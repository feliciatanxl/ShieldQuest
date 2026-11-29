import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChapterDefinition } from './chapters/definition'
import type { Difficulty } from './chapters/timer'
import { ChapterSelection } from './components/ChapterSelection'
import { ClassroomEntry } from './components/ClassroomEntry'
import { chapters, findChapter } from './chapters/registry'
import { mayPlayChapter } from './chapters/availability'
import { hasSoloCompletion } from './chapters/completion'
import { withEquipment } from './chapters/cosmetics'
import type { ClassroomSeat } from './multiplayer/classroom'
import { CharacterCustomizer } from './components/CharacterCustomizer'
import { CluePanel, EvidenceBoard } from './components/EvidenceBoard'
import { DefendYourCommunityChallenge } from './components/DefendYourCommunityChallenge'
import { EvaluateConsequencesChallenge } from './components/EvaluateConsequencesChallenge'
import { HouseCompletion, HouseEntry, HouseInspection, HouseInventory } from './components/EscapeRoomPanels'
import { GameCanvas } from './components/GameCanvas'
import { GameHUD } from './components/GameHUD'
import { HoldBeforeActingChallenge } from './components/HoldBeforeActingChallenge'
import { IdentifyTheInfluenceChallenge } from './components/IdentifyTheInfluenceChallenge'
import { LeadTheRightChoiceChallenge } from './components/LeadTheRightChoiceChallenge'
import { lobbyEndpoint } from './multiplayer/endpoint'
import { DialogueBox, GamePanel, type GamePanelView } from './components/GamePanels'
import { GuardianProfile } from './components/GuardianProgress'
import type { ProgressionProfile } from './chapters/rewards'
import { readOnlineProgression, soloProgression } from './state/guardianStorage'
import { MainMenu } from './components/MainMenu'
import { QuickMenu } from './components/QuickMenu'
import { SpotTheRiskChallenge } from './components/SpotTheRiskChallenge'
import { Button, Modal } from './components/ui'
import { GameBridge, type Hotspot, type ResidentId } from './game/events'
import { isResident } from './game/residentData'
import { houseObject, type HouseObject } from './game/houseLayout'
import { HOUSE_DOOR, HOUSE_SPAWN, SHOP_DOOR, SHOP_SPAWN, type Location } from './game/locations'
import { applyEscapeAction, newEscapeRoom, type EscapeAction } from './state/escapeRoom'
import { presets, type Avatar } from './state/avatar'
import { newSave, readSave, START, WALK_GOAL, writeSave, type Point, type Save } from './state/saveGame'
import { EXPLORE_GOAL, isClue, type ClueId, type JunChoice } from './state/investigation'
import { canStartSpot, scoreSpot, type SpotResponse } from './state/spotTheRisk'
import { scoreHold, type HoldResponse } from './state/holdBeforeActing'
import { scoreInfluence, type InfluenceAnswers } from './state/identifyTheInfluence'
import { scoreConsequences, type ConsequenceMatch } from './state/evaluateConsequences'
import { scoreLead, type LeadAnswers } from './state/leadTheRightChoice'
import { scoreDefend, type DefendAnswers } from './state/defendYourCommunity'
import { guardians, type GuardianId } from './state/guardians'
import type { AvailableAssessment } from './state/shield'

const FacilitatorDashboard = lazy(() => import('./components/FacilitatorDashboard').then(module => ({ default: module.FacilitatorDashboard })))
const ChapterSolo = lazy(() => import('./components/ChapterSolo').then(module => ({ default: module.ChapterSolo })))
const MultiplayerLobby = lazy(() => import('./components/MultiplayerLobby').then(module => ({ default: module.MultiplayerLobby })))
const GuardianShop = lazy(() => import('./components/GuardianShop').then(module => ({ default: module.GuardianShop })))

function LoadingPanel({ title, onClose }: { title: string; onClose: () => void }) {
  return <Modal title={title} onClose={onClose}><p role="status">Loading…</p></Modal>
}

type Screen = 'menu' | 'customise' | 'play'
type PanelOverlay = { type: 'panel'; panel: GamePanelView | 'menu'; fromMenu?: boolean }
type EvidenceOverlay = { type: 'evidence'; parent?: PanelOverlay }
type Overlay =
  | { type: 'guardian-profile' }
  | { type: 'guardian-shop'; view: 'shop' | 'wardrobe' }
  | PanelOverlay
  | { type: 'dialogue'; id: ResidentId }
  | { type: 'clue'; id: ClueId }
  | { type: 'house-entry' }
  | { type: 'house-lobby'; mode: 'create' | 'join' }
  | { type: 'chapters'; selectedId?: string }
  | { type: 'chapter-lobby'; mode: 'create' | 'join'; chapter: ChapterDefinition; classroom?: ClassroomSeat }
  | { type: 'classroom'; code?: string }
  | { type: 'facilitator' }
  | { type: 'house-inspect'; object: HouseObject }
  | { type: 'house-inventory'; fromMenu?: boolean; fromCompletion?: boolean }
  | { type: 'house-complete' }
  | EvidenceOverlay
  | { type: 'assessment'; competency: AvailableAssessment; parent?: EvidenceOverlay }

export default function App() {
  const [screen, setScreen] = useState<Screen>('menu')
  const [save, setSave] = useState(readSave)
  const [guardian, setGuardian] = useState<ProgressionProfile>()
  const current = useRef(save)
  const [storageAvailable, setStorageAvailable] = useState(true)
  const [confirm, setConfirm] = useState(false)
  const [overlay, setOverlay] = useState<Overlay | null>(null)
  const [soloChapter, setSoloChapter] = useState<{ chapter: ChapterDefinition; difficulty: Difficulty } | null>(null)
  const [soloAttempt, setSoloAttempt] = useState(0)
  const [chapterScene, setChapterScene] = useState(false)
  const classroomFromChapters = useRef(false)
  const locked = useRef(false)
  const houseClock = useRef<number | undefined>(undefined)
  const [nearby, setNearby] = useState<Hotspot | null>(null)
  const [transitioning, setTransitioning] = useState(false)
  const bridge = useMemo(() => new GameBridge(), [])
  const multiplayer = useMemo(lobbyEndpoint, [])
  const soloAvatar = useMemo(() => withEquipment(save?.avatar ?? presets[0].avatar, guardian), [save?.avatar, guardian])
  const initialCoins = save?.coins
  useEffect(() => {
    if (initialCoins === undefined) return
    let active = true
    void soloProgression(initialCoins).then(profile => { if (active) setGuardian(profile) }, () => {})
    return () => { active = false }
  }, [initialCoins])
  const closeLobby = useCallback(() => setOverlay({ type: 'house-entry' }), [])
  const closeChapterLobby = useCallback(() => setOverlay(previous => previous?.type === 'chapter-lobby'
    ? previous.classroom ? { type: 'classroom', code: previous.classroom.code }
      : { type: 'chapters', selectedId: previous.chapter.id } : previous), [])
  const move = useCallback((direction: Point) => bridge.emit('direction', direction), [bridge])

  function persist(next: Save) {
    current.current = next
    setSave(next)
    const saved = writeSave(next)
    setStorageAvailable(saved)
    return saved
  }

  function accountHouseTime(previous: Save): Save {
    if (houseClock.current === undefined || previous.scene !== 'House' || previous.escapeRoom.completedAt) return previous
    const now = performance.now()
    const elapsed = Math.floor(now - houseClock.current)
    if (elapsed < 1) return previous
    houseClock.current += elapsed
    return { ...previous, escapeRoom: { ...previous.escapeRoom, elapsedMs: previous.escapeRoom.elapsedMs + elapsed } }
  }

  const timingHouse = screen === 'play' && !soloChapter && !chapterScene && save?.scene === 'House' && !save.escapeRoom.completedAt
  useEffect(() => {
    if (!timingHouse) {
      houseClock.current = undefined
      return
    }
    if (!document.hidden) houseClock.current = performance.now()
    function checkpointTime() {
      const previous = current.current
      if (!previous) return
      const next = accountHouseTime(previous)
      if (next !== previous) persist(next)
    }
    function onVisibility() {
      if (document.hidden) {
        checkpointTime()
        houseClock.current = undefined
      } else {
        houseClock.current = performance.now()
      }
    }
    const interval = window.setInterval(checkpointTime, 5000)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', checkpointTime)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', checkpointTime)
    }
  }, [timingHouse])

  useLayoutEffect(() => {
    locked.current = !!overlay
    bridge.emit('lock', locked.current)
  }, [bridge, overlay])

  useEffect(() => {
    const cleanup = [
      bridge.on('proximity', setNearby),
      bridge.on('transition', setTransitioning),
      bridge.on('ready', () => bridge.emit('lock', locked.current)),
      bridge.on('checkpoint', ({ scene, position, distance }) => {
        const previous = current.current
        if (!previous) return
        if (scene === 'House') {
          const timed = accountHouseTime(previous)
          persist({ ...timed, scene, position, escapeRoom: { ...timed.escapeRoom, position } })
        } else if (scene === 'Minimart') {
          persist({ ...previous, scene, position, investigation: {
            ...previous.investigation, entered: true,
            walked: Math.min(EXPLORE_GOAL, previous.investigation.walked + distance),
          } })
        } else {
          persist({ ...previous, scene, position, walked: Math.min(WALK_GOAL, previous.walked + distance) })
        }
      }),
      bridge.on('interact', id => {
        const previous = current.current
        if (locked.current || !previous) return
        const investigation = previous.investigation
        if (id === 'house-entrance' && previous.scene === 'Neighbourhood') {
          locked.current = true
          setOverlay({ type: 'house-entry' })
        } else if (previous.scene === 'House') {
          const object = houseObject(id)
          if (!object) return
          locked.current = true
          setOverlay(object.type === 'door' && previous.escapeRoom.completedAt
            ? { type: 'house-complete' } : { type: 'house-inspect', object })
        } else if (isClue(id)) {
          locked.current = true
          if (!investigation.clues.includes(id)) {
            persist({ ...previous, investigation: { ...investigation, clues: [...investigation.clues, id] } })
          }
          setOverlay({ type: 'clue', id })
        } else if (isResident(id)) {
          locked.current = true
          if (id === 'jun' && !investigation.spokeToJun) {
            persist({ ...previous, investigation: { ...investigation, spokeToJun: true } })
          }
          setOverlay({ type: 'dialogue', id })
        }
      }),
    ]
    return () => cleanup.forEach(remove => remove())
  }, [bridge])

  function createSave(avatar: Avatar) {
    const fresh = newSave(avatar)
    fresh.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    persist(fresh)
  }

  function startNeighbourhood(avatar: Avatar) {
    createSave(avatar)
    setScreen('play')
  }

  function update(changes: Partial<Save>) {
    if (!current.current) return
    persist({ ...current.current, ...changes })
    if (changes.reducedMotion !== undefined) bridge.emit('motion', changes.reducedMotion)
  }

  function saveCheckpoint() {
    return current.current ? persist(accountHouseTime(current.current)) : false
  }

  function chooseResponse(choice: JunChoice) {
    const previous = current.current
    if (!previous || previous.investigation.choice) return
    persist({ ...previous, investigation: { ...previous.investigation, choice } })
  }

  function openAssessment(competency: AvailableAssessment, parent?: EvidenceOverlay) {
    const previous = current.current
    if (!previous) return
    const available = previous.shield[competency] || {
      S: canStartSpot(previous.investigation), H: !!previous.shield.S, I: !!previous.shield.H, E: !!previous.shield.I,
      L: !!previous.shield.E, D: !!previous.shield.L,
    }[competency]
    if (available) setOverlay({ type: 'assessment', competency, parent })
  }

  function submitSpot(responses: SpotResponse[]) {
    const previous = current.current
    if (!previous || previous.shield.S || !canStartSpot(previous.investigation)) return
    const result = scoreSpot(responses, new Date().toISOString())
    if (result) persist({ ...previous, shield: { ...previous.shield, S: result } })
  }

  function submitHold(response: HoldResponse) {
    const previous = current.current
    if (!previous?.shield.S || previous.shield.H) return
    const result = scoreHold(response, new Date().toISOString())
    persist({ ...previous, shield: { ...previous.shield, H: result } })
  }

  function submitInfluence(answers: InfluenceAnswers) {
    const previous = current.current
    if (!previous?.shield.H || previous.shield.I) return
    const result = scoreInfluence(answers, new Date().toISOString())
    persist({ ...previous, shield: { ...previous.shield, I: result } })
  }

  function submitConsequences(matches: ConsequenceMatch[]) {
    const previous = current.current
    if (!previous?.shield.I || previous.shield.E) return
    const result = scoreConsequences(matches, new Date().toISOString())
    if (result) persist({ ...previous, shield: { ...previous.shield, E: result } })
  }

  function submitLead(answers: LeadAnswers) {
    const previous = current.current
    if (!previous?.shield.E || previous.shield.L) return
    const result = scoreLead(answers, new Date().toISOString())
    if (result) persist({ ...previous, shield: { ...previous.shield, L: result } })
  }

  function submitDefend(answers: DefendAnswers) {
    const previous = current.current
    if (!previous?.shield.L || previous.shield.D) return
    const result = scoreDefend(answers, new Date().toISOString())
    if (result) persist({ ...previous, shield: { ...previous.shield, D: result } })
  }

  function returnToMenu() {
    saveCheckpoint()
    setOverlay(null)
    setNearby(null)
    setTransitioning(false)
    setScreen('menu')
  }

  function collectGuardian(id: GuardianId) {
    const previous = current.current
    const guardian = guardians.find(candidate => candidate.id === id)
    if (!previous || !guardian || !previous.shield[guardian.competency] || previous.collectedGuardians.includes(id)) return
    persist({ ...previous, collectedGuardians: [...previous.collectedGuardians, id] })
  }

  function travelHouse(target: 'House' | 'Neighbourhood', replay = false) {
    const previous = current.current
    if (!previous || transitioning) return
    if (target === 'Neighbourhood' && previous.scene !== 'House') {
      setOverlay(null)
      return
    }
    if (replay) persist({ ...previous, escapeRoom: newEscapeRoom() })
    else if (previous.scene === 'House') persist(accountHouseTime(previous))
    bridge.emit('houseTravel', {
      target, position: target === 'House' ? (replay ? HOUSE_SPAWN : previous.escapeRoom.position ?? HOUSE_SPAWN) : HOUSE_DOOR,
    })
    setOverlay(null)
  }

  function applyHouseAction(action: EscapeAction) {
    const previous = current.current
    if (previous?.scene !== 'House' || overlay?.type !== 'house-inspect') return false
    const { object } = overlay
    const allowed = {
      COLLECT_ITEM: action.type === 'COLLECT_ITEM' && object.pickup?.objectId === action.objectId,
      REVEAL_HINT: action.type === 'REVEAL_HINT' && object.puzzleId === action.puzzleId,
      SUBMIT_SEQUENCE: action.type === 'SUBMIT_SEQUENCE' && object.puzzleId === action.puzzleId,
      UNLOCK_DRAWER: object.type === 'drawer',
      REVIEW_EVIDENCE: object.puzzleId === 'board',
      SUBMIT_SAFE_CODE: object.puzzleId === 'study-safe',
      UNLOCK_EXIT: object.type === 'door',
    }[action.type]
    if (!allowed) return false
    const timed = accountHouseTime(previous)
    const progress = applyEscapeAction(timed.escapeRoom, action)
    if (progress === timed.escapeRoom) {
      if (timed !== previous) persist(timed)
      return false
    }
    persist({ ...timed, escapeRoom: progress })
    if (progress.completedAt) setOverlay({ type: 'house-complete' })
    return true
  }

  function openPanel(panel: GamePanelView | 'menu', fromMenu = false) {
    setOverlay(panel === 'pack' && current.current?.scene === 'House'
      ? { type: 'house-inventory', fromMenu }
      : { type: 'panel', panel, fromMenu })
  }

  function openClassroomPanel(type: 'classroom' | 'facilitator', fromChapters: boolean) {
    classroomFromChapters.current = fromChapters
    setOverlay({ type })
  }

  const closeClassroom = () => setOverlay(classroomFromChapters.current ? { type: 'chapters' } : null)
  function leaveCompletedChapter(destination: Location, selectedId?: string) {
    const previous = current.current ?? newSave(presets[0].avatar)
    const position = destination === 'House' ? previous.escapeRoom.position ?? HOUSE_SPAWN
      : destination === 'Minimart' ? SHOP_SPAWN : previous.scene === 'House' ? HOUSE_DOOR : SHOP_DOOR
    if (previous.scene !== destination) persist({ ...accountHouseTime(previous), scene: destination, position })
    else if (!current.current) persist(previous)
    setNearby(null)
    setTransitioning(false)
    setSoloChapter(null)
    setScreen('play')
    setOverlay(selectedId ? { type: 'chapters', selectedId } : null)
  }
  const classroomOverlay = multiplayer && (overlay?.type === 'classroom'
    ? <ClassroomEntry endpoint={multiplayer.url} initialCode={overlay.code} onClose={closeClassroom}
      onTeam={(classroom, chapterId) => {
        const chapter = findChapter(chapterId)
        if (chapter?.modes.includes('classroom')) setOverlay({ type: 'chapter-lobby', mode: 'join', chapter, classroom })
      }} />
    : overlay?.type === 'facilitator'
      ? <Suspense fallback={<LoadingPanel title="Facilitator" onClose={closeClassroom} />}>
        <FacilitatorDashboard endpoint={multiplayer.url} onClose={closeClassroom} />
      </Suspense>
      : overlay?.type === 'chapter-lobby' && overlay.classroom
        ? <Suspense fallback={<LoadingPanel title="Classroom lobby" onClose={closeChapterLobby} />}>
          <MultiplayerLobby mode="join" endpoint={multiplayer} classroom={overlay.classroom}
          avatar={save?.avatar ?? presets[0].avatar} chapter={overlay.chapter} onClose={closeChapterLobby}
          onChapterScene={setChapterScene} reducedMotion={save?.reducedMotion}
          onChapterReturn={leaveCompletedChapter} onChapterReplay={() => leaveCompletedChapter('Neighbourhood', overlay.chapter.id)} />
        </Suspense>
        : null)

  const completedSolo = new Set(overlay?.type === 'chapters'
    ? chapters.filter(chapter => guardian?.chapters[chapter.id]?.completions || hasSoloCompletion(chapter.id)).map(chapter => chapter.id)
    : [])
  const chapterSelection = overlay?.type === 'chapters' && <ChapterSelection selectedId={overlay.selectedId} multiplayerEndpoint={multiplayer?.url}
    completedSolo={completedSolo}
    completedOnline={new Set(Object.keys(readOnlineProgression(multiplayer?.url)?.chapters ?? {}))}
    onClassroom={() => openClassroomPanel('classroom', true)} onFacilitator={() => openClassroomPanel('facilitator', true)}
    onSolo={(chapter, difficulty) => {
      if (!mayPlayChapter(chapter, 'solo', completedSolo)) return
      if (current.current) saveCheckpoint()
      else createSave(presets[0].avatar)
      setNearby(null)
      setOverlay({ type: 'chapters', selectedId: chapter.id })
      setSoloChapter({ chapter, difficulty })
    }} onLobby={(chapter, mode) => setOverlay({ type: 'chapter-lobby', chapter, mode })}
    onClose={() => screen === 'play' ? openPanel('menu') : setOverlay(null)} />
  const ordinaryChapterLobby = overlay?.type === 'chapter-lobby' && !overlay.classroom && multiplayer &&
    <Suspense fallback={<LoadingPanel title="Chapter lobby" onClose={closeChapterLobby} />}>
      <MultiplayerLobby mode={overlay.mode} endpoint={multiplayer} avatar={save?.avatar ?? presets[0].avatar} chapter={overlay.chapter} onClose={closeChapterLobby}
        onChapterScene={setChapterScene} reducedMotion={save?.reducedMotion}
        onChapterReturn={leaveCompletedChapter} onChapterReplay={() => leaveCompletedChapter('Neighbourhood', overlay.chapter.id)} />
    </Suspense>

  if (save && soloChapter) return <Suspense fallback={<LoadingPanel title={soloChapter.chapter.title} onClose={() => setSoloChapter(null)} />}>
    <ChapterSolo key={soloAttempt} {...soloChapter} save={{ ...save, avatar: soloAvatar }} progression={guardian} onProgression={setGuardian} onExit={() => setSoloChapter(null)}
      onReturn={leaveCompletedChapter} onReplay={() => setSoloAttempt(attempt => attempt + 1)} />
  </Suspense>

  if (screen === 'play' && save) return <main className={`game-shell ${save.reducedMotion ? 'reduce-motion' : ''} ${save.scene === 'Minimart' ? 'minimart-shell' : ''}`}>
    {!chapterScene && <><GameCanvas launch={{ bridge, avatar: soloAvatar, scene: save.scene, position: save.position, reducedMotion: save.reducedMotion }} />
    <GameHUD save={{ ...save, avatar: soloAvatar }} progression={guardian} nearby={nearby} transitioning={transitioning} blocked={!!overlay}
      onAction={() => { if (!locked.current && !transitioning) bridge.emit('action', undefined) }}
      onMove={move} onPanel={openPanel}
      onTutorial={tutorial => update({ tutorial })} onOpenAssessment={openAssessment} /></>}
    {overlay?.type === 'house-entry' && <HouseEntry onPlay={() => travelHouse('House')} onClose={() => setOverlay(null)}
      onMultiplayer={multiplayer ? mode => setOverlay({ type: 'house-lobby', mode }) : undefined}
      onReview={save.escapeRoom.completedAt ? () => setOverlay({ type: 'house-complete' }) : undefined} />}
    {overlay?.type === 'house-lobby' && multiplayer &&
      <Suspense fallback={<LoadingPanel title="House lobby" onClose={closeLobby} />}>
        <MultiplayerLobby mode={overlay.mode} endpoint={multiplayer} avatar={save.avatar} onClose={closeLobby} />
      </Suspense>}
    {chapterSelection}
    {classroomOverlay}
    {ordinaryChapterLobby}
    {overlay?.type === 'house-inspect' && <HouseInspection object={overlay.object} progress={save.escapeRoom}
      onAction={applyHouseAction} onClose={() => setOverlay(null)} />}
    {overlay?.type === 'house-inventory' && <HouseInventory progress={save.escapeRoom}
      onClose={() => setOverlay(overlay.fromCompletion ? { type: 'house-complete' }
        : overlay.fromMenu ? { type: 'panel', panel: 'menu' } : null)} />}
    {overlay?.type === 'house-complete' && <HouseCompletion progress={save.escapeRoom}
      onReturn={() => travelHouse('Neighbourhood')} onReview={() => setOverlay({ type: 'house-inventory', fromCompletion: true })}
      onReplay={() => travelHouse('House', true)} onClose={() => setOverlay(null)} />}
    {overlay?.type === 'dialogue' && <DialogueBox id={overlay.id} choice={save.investigation.choice}
      onChoice={chooseResponse} onClose={() => setOverlay(null)} />}
    {overlay?.type === 'clue' && <CluePanel id={overlay.id} onClose={() => setOverlay(null)} onOpenBoard={() => setOverlay({ type: 'evidence' })} />}
    {overlay?.type === 'evidence' && <EvidenceBoard discovered={save.investigation.clues} spotComplete={!!save.shield.S}
      onOpenSpot={() => openAssessment('S', overlay)} onClose={() => setOverlay(overlay.parent ?? null)} />}
    {overlay?.type === 'assessment' && <>
      {overlay.competency === 'S' && <SpotTheRiskChallenge result={save.shield.S} onSubmit={submitSpot} onClose={() => setOverlay(overlay.parent ?? null)} />}
      {overlay.competency === 'H' && <HoldBeforeActingChallenge result={save.shield.H} onSubmit={submitHold} onClose={() => setOverlay(overlay.parent ?? null)} />}
      {overlay.competency === 'I' && <IdentifyTheInfluenceChallenge result={save.shield.I} onSubmit={submitInfluence} onClose={() => setOverlay(overlay.parent ?? null)} />}
      {overlay.competency === 'E' && <EvaluateConsequencesChallenge result={save.shield.E} onSubmit={submitConsequences} onClose={() => setOverlay(overlay.parent ?? null)} />}
      {overlay.competency === 'L' && <LeadTheRightChoiceChallenge result={save.shield.L} onSubmit={submitLead} onClose={() => setOverlay(overlay.parent ?? null)} />}
      {overlay.competency === 'D' && <DefendYourCommunityChallenge result={save.shield.D} onSubmit={submitDefend} onClose={() => setOverlay(overlay.parent ?? null)} />}
    </>}
    {overlay?.type === 'guardian-profile' && <GuardianProfile avatar={save.avatar}
      profiles={[guardian, readOnlineProgression(multiplayer?.url)].filter(profile => profile !== undefined)}
      onShop={() => setOverlay({ type: 'guardian-shop', view: 'shop' })}
      onWardrobe={() => setOverlay({ type: 'guardian-shop', view: 'wardrobe' })}
      onClose={() => setOverlay({ type: 'panel', panel: 'menu' })} />}
    {overlay?.type === 'guardian-shop' && <Suspense fallback={<LoadingPanel title="Guardian Shop" onClose={() => setOverlay(null)} />}>
      <GuardianShop avatar={save.avatar} solo={guardian} initialView={overlay.view} endpoint={multiplayer?.url}
        onSolo={setGuardian} onClose={() => setOverlay({ type: 'panel', panel: 'menu' })} />
    </Suspense>}
    {overlay?.type === 'panel' && (overlay.panel === 'menu'
      ? <QuickMenu save={save} onClose={() => setOverlay(null)} onCheckpoint={saveCheckpoint} onReturn={returnToMenu}
        onProfile={() => setOverlay({ type: 'guardian-profile' })}
        onShop={() => setOverlay({ type: 'guardian-shop', view: 'shop' })}
        onChapters={() => setOverlay({ type: 'chapters' })}
        onReturnToNeighbourhood={() => travelHouse('Neighbourhood')} onOpen={panel => openPanel(panel, true)} />
      : <GamePanel panel={overlay.panel} save={save} onUpdate={update}
        onCollectGuardian={collectGuardian}
        onOpenBoard={() => setOverlay({ type: 'evidence', parent: overlay })}
        onRestart={() => { update({ tutorial: 'active', walked: 0 }); setOverlay(null) }}
        onClose={() => setOverlay(overlay.fromMenu ? { type: 'panel', panel: 'menu' } : null)} />)}
    {!storageAvailable && <p className="storage-warning" role="status">Browser storage is unavailable. Progress will last for this session.</p>}
  </main>

  return <div className={'game-shell' + (!chapterScene ? ' menu-shell' : '') + (screen === 'customise' ? ' character-shell' : '')}>
    {!chapterScene && <>
      {!classroomOverlay && !ordinaryChapterLobby && <GameCanvas launch={{ bridge, avatar: presets[0].avatar, position: START, preview: true, reducedMotion: true }} />}
      <div className="menu-veil" aria-hidden="true" />
      {screen === 'menu' ? <MainMenu canContinue={!!save} storageAvailable={storageAvailable}
        onClassroom={multiplayer ? () => openClassroomPanel('classroom', false) : undefined}
        onFacilitator={multiplayer ? () => openClassroomPanel('facilitator', false) : undefined}
        onChapters={() => setOverlay({ type: 'chapters' })}
        onNewNeighbourhood={() => save ? setConfirm(true) : setScreen('customise')}
        onContinue={() => save && setScreen('play')} />
        : <main className="custom-main"><CharacterCustomizer initial={presets[0].avatar} onBack={() => setScreen('menu')} onConfirm={startNeighbourhood} /></main>}
    </>}
    {chapterSelection}
    {classroomOverlay}
    {ordinaryChapterLobby}
    {confirm && <Modal title="Start a new game?" onClose={() => setConfirm(false)}>
      <p>Your saved adventure will be replaced when you confirm a new character.</p>
      <div className="modal-actions">
        <Button className="secondary" onClick={() => setConfirm(false)}>Cancel</Button>
        <Button className="primary" onClick={() => { setConfirm(false); setScreen('customise') }}>Create new character</Button>
      </div>
    </Modal>}
  </div>
}
