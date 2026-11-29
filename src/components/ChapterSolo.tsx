import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, Check, ChevronDown, Circle, Compass, Hand, Shield } from 'lucide-react'
import { playCutscene, viewedCutscene, type CutsceneDefinition, type CutscenePresentation, type CinematicStage } from '../chapters/cutscene'
import { completeChapterEnding, pendingChapterEnding, saveChapterCompletion, type ChapterCompletion as Summary } from '../chapters/completion'
import type { ChapterDefinition } from '../chapters/definition'
import { chapterConversation, type ChapterConversation } from '../chapters/dialogue'
import { applyInvestigationAction, beginCinematic, beginInvestigation, challengeContext, chapterBoardAvailable, exitChapter, filedChapterReport, objectiveStatus,
  pendingInvestigationCutscene, pendingResidentChallenge, recordCinematicObjective, recordObjectiveSignal, recordStoryEvent, startChapter,
  soloChapterReport, submitChapterChallenge } from '../chapters/progress'
import { meetsDiscoveryRequirements, milestoneProgress, sourceDefinitions, type EvidenceDefinition, type InvestigationAction,
  type WitnessDefinition, type WitnessStatement } from '../chapters/investigation'
import { challengeAvailable, type ChapterChallenge } from '../chapters/shield'
import { readChapterAssessments, saveChapterAssessments } from '../chapters/shieldHistory'
import type { Difficulty } from '../chapters/timer'
import { GameBridge, isEvidenceHotspot, type ChapterHotspot, type Hotspot } from '../game/events'
import type { Location } from '../game/locations'
import { isResident } from '../game/residentData'
import type { Point, Save } from '../state/saveGame'
import { CutsceneCue, CutsceneToolbar, type PresentedCue } from './CutsceneCue'
import { ChapterShieldActivity, ChapterShieldProgress } from './ChapterShield'
import { GameCanvas } from './GameCanvas'
import { PlayerStatus } from './GameHUD'
import { DialogueLine } from './GamePanels'
import { InvestigationNotebook } from './InvestigationNotebook'
import { EvidenceInspection, WitnessInterview } from './InvestigationPanels'
import { MissionTimer } from './MissionTimer'
import { Button, Modal } from './ui'
import { VirtualJoystick } from './VirtualJoystick'
import { ChapterCompletion } from './ChapterCompletion'
import type { ProgressionProfile, ProgressionReceipt } from '../chapters/rewards'
import { awardSoloCompletion } from '../state/guardianStorage'

type ChapterPanel =
  | { type: 'notebook'; shield?: boolean }
  | { type: 'challenge'; challenge: ChapterChallenge }
  | { type: 'inspect'; entry: EvidenceDefinition; added: boolean }
  | { type: 'witness'; entry: WitnessDefinition; reply?: { statement: WitnessStatement; added: boolean } }
  | { type: 'conversation'; entry: ChapterConversation; line: number }

export function ChapterSolo({ chapter, save, difficulty, progression, onProgression, onExit, onReturn, onReplay }: {
  chapter: ChapterDefinition
  save: Save
  difficulty: Difficulty
  progression?: ProgressionProfile
  onProgression: (profile: ProgressionProfile) => void
  onExit: () => void
  onReturn: (destination: Summary['returnTo']) => void
  onReplay: () => void
}) {
  const bridge = useMemo(() => new GameBridge(), [])
  const definition = chapter.investigation
  const shield = chapter.shield
  const [runId] = useState(() => crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint32Array(4))].join('-'))
  const [history] = useState(() => shield ? readChapterAssessments(chapter.id, shield).map(entry => entry.assessments) : [])
  const [inProgress, setInProgress] = useState<readonly string[]>([])
  const [storageFailed, setStorageFailed] = useState(false)
  const hotspots = useMemo(() => definition?.evidence.map((entry): ChapterHotspot => ({
    id: `evidence:${entry.id}`, location: entry.location, at: entry.at, radius: entry.radius, label: entry.prompt,
  })), [definition])
  const opening = chapter.cutscenes.find(cutscene => cutscene.id === chapter.openingCutscene && cutscene.kind === 'opening')
  const playback = useRef<ReturnType<typeof playCutscene> | null>(null)
  const [skipLabel, setSkipLabel] = useState<string>()
  const [run, setRun] = useState(() => startChapter(chapter, difficulty))
  const [completion, setCompletion] = useState<Summary>()
  const [rewards, setRewards] = useState<ProgressionReceipt>()
  const [rewardFailed, setRewardFailed] = useState(false)
  const [rewardAttempt, setRewardAttempt] = useState(0)
  const [completionStorageFailed, setCompletionStorageFailed] = useState(false)
  const current = useRef(run)
  const live = useRef(false)
  const currentScene = useRef(chapter.environment.start)
  const [scene, setScene] = useState(chapter.environment.start)
  const [nearby, setNearby] = useState<Hotspot | null>(null)
  const [transitioning, setTransitioning] = useState(false)
  const [panel, setPanel] = useState<ChapterPanel | null>(null)
  const [stage, setStage] = useState<{ location: Location; open(extras?: CutsceneDefinition['extras']): CinematicStage } | null>(null)
  const [expanded, setExpanded] = useState(true)
  const [cue, setCue] = useState<PresentedCue | null>(null)
  const [failed, setFailed] = useState(false)
  const move = useCallback((direction: Point) => bridge.emit('direction', direction), [bridge])
  const dispatch = useCallback((action: InvestigationAction) => {
    const now = performance.now()
    setRun(previous => applyInvestigationAction(chapter, previous, action, now))
  }, [chapter])
  useLayoutEffect(() => { current.current = run }, [run])
  useLayoutEffect(() => {
    setStorageFailed(!saveChapterAssessments(chapter.id, runId, run.assessments))
  }, [chapter.id, runId, run.assessments])
  useLayoutEffect(() => {
    if (completion) setCompletionStorageFailed(!saveChapterCompletion(completion))
  }, [completion])
  useEffect(() => {
    if (!completion || !chapter.rewards) return
    let active = true
    setRewardFailed(false)
    void awardSoloCompletion(completion, chapter.rewards, save.coins).then(result => {
      onProgression(result.profile)
      if (active) setRewards(result)
    }, () => { if (active) setRewardFailed(true) })
    return () => { active = false }
  }, [chapter.rewards, completion, onProgression, rewardAttempt, save.coins])

  const openChallenge = useCallback((challenge: ChapterChallenge) => {
    bridge.emit('lock', true)
    setInProgress(previous => previous.includes(challenge.id) ? previous : [...previous, challenge.id])
    setPanel({ type: 'challenge', challenge })
  }, [bridge])

  useLayoutEffect(() => {
    live.current = true
    const cleanups = [
      bridge.on('stageReady', setStage),
      bridge.on('proximity', setNearby),
      bridge.on('transition', value => {
        setTransitioning(value)
        if (value) setStage(null)
      }),
      bridge.on('checkpoint', ({ scene }) => {
        currentScene.current = scene
        setScene(scene)
      }),
      bridge.on('interact', hotspot => {
        const active = current.current
        if (active.phase !== 'investigation' && active.phase !== 'preview-complete') return
        setRun(previous => recordObjectiveSignal(chapter, previous, { type: 'interact', hotspot }))
        if (isEvidenceHotspot(hotspot) && active.investigation) {
          const entry = definition?.evidence.find(item => `evidence:${item.id}` === hotspot && item.location === currentScene.current)
          if (!entry) return
          const added = !active.investigation.discovered.includes(entry.id) &&
            meetsDiscoveryRequirements(entry.requires, active.investigation, active.story)
          dispatch({ type: 'discover', evidence: entry.id, location: currentScene.current })
          bridge.emit('lock', true)
          setPanel({ type: 'inspect', entry, added })
          return
        }
        if (!isResident(hotspot)) return
        const encounter = pendingResidentChallenge(chapter, active, hotspot)
        if (encounter) {
          openChallenge(encounter)
          return
        }
        const witness = definition?.witnesses.find(entry => entry.id === hotspot)
        if (witness && active.investigation) {
          bridge.emit('lock', true)
          setPanel({ type: 'witness', entry: witness })
          return
        }
        const entry = chapterConversation(chapter.conversations, hotspot, { ...active, evidence: active.investigation?.discovered ?? [] })
        if (entry?.lines.length) {
          bridge.emit('lock', true)
          setPanel({ type: 'conversation', entry, line: 0 })
        }
      }),
    ]
    return () => {
      live.current = false
      playback.current?.cancel()
      playback.current = null
      cleanups.forEach(cleanup => cleanup())
    }
  }, [bridge, chapter, definition, dispatch, openChallenge])

  useLayoutEffect(() => {
    if (!stage || transitioning || failed || playback.current) return
    const firstScene = run.phase === 'loading' && stage.location === chapter.environment.start
    const report = soloChapterReport(chapter, run)
    const ending = pendingChapterEnding(chapter, run, report)
    if (panel && !ending) return
    const cutscene = firstScene ? opening : ending ?? pendingInvestigationCutscene(chapter, run, stage.location)

    function enterInvestigation() {
      const now = performance.now()
      setRun(previous => beginInvestigation(previous, now))
    }

    function fail(error: unknown) {
      if (!live.current) return
      console.error('Could not play the chapter cutscene', error)
      bridge.emit('lock', true)
      setFailed(true)
    }

    if (!cutscene) {
      if (firstScene && chapter.openingCutscene) fail(new Error(`Missing opening cutscene "${chapter.openingCutscene}"`))
      else if (firstScene) enterInvestigation()
      return
    }

    function present(action: CutscenePresentation, signal: AbortSignal) {
      return new Promise<void>((resolve, reject) => {
        signal.throwIfAborted()
        function clear() {
          signal.removeEventListener('abort', abort)
          if (live.current) setCue(null)
        }
        function abort() {
          clear()
          reject(signal.reason)
        }
        signal.addEventListener('abort', abort, { once: true })
        setCue({ action, advance: () => { clear(); resolve() } })
      })
    }

    try {
      if (ending) {
        setPanel(null)
        bridge.emit('lock', true)
      }
      const cinematic = ending && stage.location !== chapter.environment.start
        ? { lifetime: new AbortController().signal, perform: async () => {}, restore: () => bridge.emit('lock', false) }
        : stage.open(cutscene.extras)
      const now = performance.now()
      setRun(previous => beginCinematic(previous, cutscene.kind, now))
      const canSkip = (firstScene || !!ending) && viewedCutscene(chapter.id, cutscene)
      setSkipLabel(canSkip ? ending ? 'Skip Ending' : 'Skip Opening' : undefined)
      const sequence = playCutscene(cutscene, {
        stage: cinematic, present,
        section: section => {
          const now = performance.now()
          setRun(previous => beginCinematic(previous, section, now))
        },
        story: event => setRun(previous => recordStoryEvent(chapter, previous, event)),
        objective: id => setRun(previous => recordCinematicObjective(chapter, previous, id)),
      }, canSkip)
      playback.current = sequence
      void sequence.finished.then(result => {
        if (!live.current || playback.current !== sequence) return
        playback.current = null
        if (result === 'cancelled') {
          fail(new Error('The cinematic stage closed during playback'))
          return
        }
        if (result === 'complete') viewedCutscene(chapter.id, cutscene, true)
        setSkipLabel(undefined)
        if (ending && report) {
          const finished = completeChapterEnding(chapter, current.current, { runId, mode: 'solo', difficulty,
            report, completedAt: Date.now(), initialTeamSize: 1, finalTeamSize: 1 })
          if (finished) {
            setRun(finished.progress)
            setCompletion(finished.summary)
          }
        } else enterInvestigation()
      }).catch(fail)
    } catch (error) {
      fail(error)
    }
  }, [stage, panel, transitioning, failed, run, chapter, opening, bridge, runId, difficulty])

  const playing = !failed && (run.phase === 'investigation' || run.phase === 'preview-complete')
  useLayoutEffect(() => {
    if (!playing || transitioning || !chapter.environment.locations.includes(scene)) return
    setRun(previous => recordObjectiveSignal(chapter, previous, { type: 'arrive', location: scene }))
  }, [chapter, playing, scene, transitioning])

  function leave() {
    playback.current?.cancel()
    playback.current = null
    const now = performance.now()
    setRun(previous => exitChapter(previous, now))
    onExit()
  }

  function closePanel() {
    setPanel(null)
    bridge.emit('lock', false)
  }

  function advanceConversation() {
    if (panel?.type !== 'conversation') return
    const { entry, line } = panel
    if (line + 1 < entry.lines.length) {
      setPanel({ ...panel, line: line + 1 })
      return
    }
    setRun(previous => previous.conversations.includes(entry.id) ? previous
      : { ...previous, conversations: [...previous.conversations, entry.id] })
    closePanel()
  }

  function notebookActivity(kind: ChapterChallenge['kind']) {
    const challenge = shield?.challenges.find(entry => entry.kind === kind)
    return challenge && !run.assessments[challenge.id] && challengeAvailable(challenge, challengeContext(run))
      ? <Button className="primary chapter-shield-start" onClick={() => openChallenge(challenge)}>{challenge.title}</Button> : null
  }

  function activityReference(challenge: ChapterChallenge) {
    if (!definition || !run.investigation || (challenge.kind !== 'report' && !challenge.after?.evidence?.length)) return
    const investigation = run.investigation
    const ids = challenge.kind === 'report' ? investigation.board.draft.evidence : challenge.after?.evidence ?? []
    const filed = challenge.kind === 'report' ? filedChapterReport(chapter, run) : undefined
    return <>{filed && <section className="notebook-card">
      <h3>Report filed</h3>
      <p>{filed.finding}</p>
      <p>{filed.channel}. {filed.followUp}</p>
    </section>}<details className="notebook-references">
      <summary>{challenge.kind === 'report' ? 'Evidence and reconstructed timeline' : 'Read the witness record'}</summary>
      {sourceDefinitions(definition).filter(source => ids.includes(source.id)).map(source =>
        <p key={source.id}><strong>{source.name}</strong> · {source.description}</p>)}
      {challenge.kind === 'report' && <ol>{investigation.timeline.order.map(id =>
        <li key={id}>{definition.timeline.cards.find(card => card.id === id)?.title}</li>)}</ol>}
    </details></>
  }

  if (completion) return <main className={`game-shell ${save.reducedMotion ? 'reduce-motion' : ''}`}>
    <ChapterCompletion summary={completion} onReturn={onReturn} onReplay={onReplay}
      rewards={rewards} reducedMotion={save.reducedMotion}
      rewardMessage={rewardFailed ? 'Your rewards could not be saved in this browser.' : chapter.rewards ? undefined : 'This chapter has no rewards setting.'}
      retryReward={rewardFailed ? () => setRewardAttempt(value => value + 1) : undefined}
      notice={completionStorageFailed ? 'The completion could not be saved in this browser.' : undefined} />
  </main>

  return <main className={`game-shell ${save.reducedMotion ? 'reduce-motion' : ''} ${scene === 'Minimart' ? 'minimart-shell' : ''}`}>
    <GameCanvas launch={{ bridge, avatar: save.avatar, reducedMotion: save.reducedMotion, scene: chapter.environment.start,
      position: chapter.environment.position, chapterHotspots: hotspots,
      interactions: [...chapter.environment.interactions, ...(hotspots?.map(entry => entry.id) ?? [])], allowCinematics: true }} />
    {!playing && <>
      <CutsceneToolbar skipLabel={skipLabel} onSkip={skipLabel && !failed ? () => playback.current?.skip() : undefined}
        onExit={leave} />
      {cue && <CutsceneCue cue={cue} />}
      {failed && <p className="cutscene-dialogue" role="alert">The cutscene could not play. Return to Story Chapters to try again.</p>}
    </>}
    {playing && <div className="hud" inert={panel !== null}>
      <div className="chapter-hud-top">
        <div className="chapter-hud-stack">
          <section className="objective dark-panel" aria-label="Chapter objectives">
            <button type="button" className="objective-toggle" aria-expanded={expanded} aria-controls="chapter-objectives"
              onClick={() => setExpanded(value => !value)}>
              <Compass size={20} aria-hidden="true" />
              <span><small>CHAPTER {String(chapter.number).padStart(2, '0')}</small><strong>{chapter.title}</strong></span>
              <ChevronDown size={16} className={expanded ? 'rotated' : ''} aria-hidden="true" />
            </button>
            <div id="chapter-objectives" hidden={!expanded}>
              <ul className="chapter-objectives" aria-live="polite">
                {chapter.objectives.map(objective => {
                  const status = objectiveStatus(objective, run)
                  if (status === 'locked') return null
                  const Icon = status === 'complete' ? Check : Circle
                  const milestone = definition?.milestones.find(entry => entry.objective === objective.id)
                  const progress = status === 'active' && milestone && 'sources' in milestone && run.investigation
                    ? milestoneProgress(milestone, run.investigation) : undefined
                  return <li key={objective.id} data-status={status}><Icon size={15} aria-hidden="true" />
                    <span>{objective.title}{objective.optional && ' (optional)'}<span className="sr-only"> — {status}</span>
                      {progress && <small className="chapter-progress">{progress.current}/{progress.total} recorded</small>}
                      {status === 'active' && objective.detail && <small className="chapter-progress">{objective.detail}</small>}
                    </span>
                  </li>
                })}
              </ul>
            </div>
          </section>
          <PlayerStatus save={save} progression={progression} showCoins />
          {shield && <Button className="chapter-exit dark-panel chapter-shield-hud" onClick={() => {
            bridge.emit('lock', true)
            setPanel({ type: 'notebook', shield: true })
          }}><Shield size={17} aria-hidden="true" />SHIELD {Object.keys(run.assessments).length}/{shield.challenges.length}</Button>}
        </div>
        <div className="chapter-hud-stack chapter-hud-tools">
          <Button className="chapter-exit dark-panel" onClick={leave}>Story Chapters</Button>
          <MissionTimer clock={run.clock} rules={chapter.timeLimits[difficulty]} />
          {definition && <Button className="chapter-exit dark-panel" onClick={() => {
            bridge.emit('lock', true)
            setPanel({ type: 'notebook' })
          }}><BookOpen size={17} aria-hidden="true" />Notebook</Button>}
        </div>
      </div>
      <div className="hud-bottom">
        <VirtualJoystick blocked={transitioning || panel !== null} onMove={move} />
        {nearby && <button type="button" className="interact dark-panel" aria-label={nearby.label}
          disabled={transitioning} onClick={() => bridge.emit('action', undefined)}>
          <kbd aria-hidden="true">E</kbd><span className="touch-interact-icon" aria-hidden="true"><Hand size={20} /></span>
          <span>{nearby.label}</span>
        </button>}
      </div>
    </div>}
    {panel?.type === 'conversation' && <Modal title={panel.entry.speaker} onClose={closePanel}>
      <DialogueLine portrait={panel.entry.resident} text={panel.entry.lines[panel.line]} />
      <div className="modal-actions"><Button className="primary" onClick={advanceConversation}>
        {panel.line + 1 < panel.entry.lines.length ? 'Continue' : 'Done'}
      </Button></div>
    </Modal>}
    {definition && run.investigation && panel?.type === 'notebook' &&
      <InvestigationNotebook definition={definition} state={run.investigation} story={run.story} onAction={dispatch} onClose={closePanel}
        initialShield={panel.shield} boardReady={chapterBoardAvailable(chapter, run)}
        activities={{ Evidence: notebookActivity('sort'), Witnesses: notebookActivity('interview'),
          Timeline: notebookActivity('ripple'), 'Evidence Board': notebookActivity('report') }}
        shield={shield && <>
          {storageFailed && <p role="status">Browser storage is unavailable. Assessment records are available for this run only.</p>}
          <ChapterShieldProgress challenges={shield.challenges} context={challengeContext(run)} assessments={run.assessments}
            inProgress={inProgress} history={history} onOpen={openChallenge} />
        </>} />}
    {panel?.type === 'challenge' && <ChapterShieldActivity key={panel.challenge.id} challenge={panel.challenge}
      context={challengeContext(run)} record={run.assessments[panel.challenge.id]} reference={activityReference(panel.challenge)} onClose={closePanel}
      onSubmit={(answers, number) => {
        const now = performance.now()
        setRun(previous => submitChapterChallenge(chapter, previous, panel.challenge.id, answers, number, now, performance.timeOrigin + now))
      }} />}
    {definition && run.investigation && panel?.type === 'inspect' &&
      <EvidenceInspection entry={panel.entry} added={panel.added} definition={definition} state={run.investigation}
        story={run.story} onClose={closePanel} />}
    {run.investigation && panel?.type === 'witness' &&
      <WitnessInterview witness={panel.entry} state={run.investigation} story={run.story} reply={panel.reply} onClose={closePanel}
        onAsk={(question, statement) => {
          dispatch({ type: 'interview', witness: panel.entry.id, question, location: scene })
          setPanel({ ...panel, reply: { statement, added: !run.investigation?.discovered.includes(statement.id) } })
        }} />}
  </main>
}
