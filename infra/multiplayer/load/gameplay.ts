import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import { minimartMystery } from '../../../src/chapters/minimartMystery'
import { challengeTasks } from '../../../src/chapters/shield'
import { SHOP_DOOR, SHOP_DOOR_RADIUS, SHOP_EXIT } from '../../../src/game/locations'
import { competencies } from '../../../src/multiplayer/assessment'
import { classroomProtocol } from '../../../src/multiplayer/classroom'
import type { ChapterSessionView } from '../../../src/multiplayer/chapterContract'
import type { WorldLocation, WorldPlayer } from '../../../src/multiplayer/movement'
import type { ServerEvent } from '../../../src/multiplayer/protocol'
import type { Point } from '../../../src/state/saveGame'
import { distance, travelDistance, walkable, witnessHotspot } from '../src/worldGeometry'
import type { LoadSettings } from './config'
import { seededRandom } from './config'
import type { Wire } from './wire'

const challengeDefinitions = minimartMystery.shield.challenges
const controlledChoices = { S: [1, 3, 3, 3, 0, 4, 2], H: [2], I: [0, 1, 2], E: [2, 0, 1, 2, 0, 1], L: [1, 0, 2], D: [1, 2, 0] }
export type RoomClients = { players: Wire[]; staff: Wire; staffSecret: string; classroomId: string; seed: number; handoff?: boolean;
  verifyProgression?: boolean;
  startedInBrowser?: boolean; beforeInvestigation?: () => Promise<void>;
  endingOutside?: boolean; viewed?: (player: Wire) => Promise<string[]>;
  endingCue?: (reader: () => ChapterSessionView, cue: NonNullable<ChapterSessionView['cutscene']>, beat: number) => Promise<void> }
export const until = async <T>(check: () => T, name: string, timeout = 16_000) => {
  const deadline = performance.now() + timeout
  do {
    const result = check()
    if (result) return result as NonNullable<T>
    await sleep(40)
  } while (performance.now() < deadline)
  throw new Error(`Timed out waiting for ${name}`)
}

export function plannedPath(start: Point, location: WorldLocation, target: Point, radius: number,
  acceptable: (point: Point) => boolean = () => true) {
  const step = .24
  const queue = [{ row: 0, column: 0, point: { x: start.x, y: start.y }, previous: -1 }]
  const visited = new Set(['0,0'])
  for (let index = 0; index < queue.length; index++) {
    const node = queue[index]
    if (distance(target, node.point) <= radius && acceptable(node.point)) {
      const path = []
      for (let cursor = index; queue[cursor].previous !== -1; cursor = queue[cursor].previous) path.unshift(queue[cursor].point)
      return path
    }
    for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) {
      const row = node.row + dy
      const column = node.column + dx
      const key = row + ',' + column
      if (visited.has(key)) continue
      const point = { x: start.x + column * step, y: start.y + row * step }
      if (travelDistance(location, node.point, point) > .35) continue
      visited.add(key)
      queue.push({ row, column, point, previous: index })
    }
  }
  throw new Error('No validation-safe route to the story interaction')
}

export async function playRoom(group: RoomClients, settings: LoadSettings, burst?: (round: number, restore: () => Promise<void>) => Promise<void>) {
  const { players, staff, classroomId } = group
  const [host, partner] = players
  const metric = host.metrics
  const random = seededRandom(group.seed)
  let phase = 'readiness'
  try {
    for (const player of players) player.heartbeat()
    if (!group.startedInBrowser) {
      await Promise.all(players.map(player => player.request({ type: 'SET_READY', ready: true })))
      await host.request({ type: 'START_GAME' })
    }
    const runId = await until(() => host.room?.chapter?.runId, 'chapter start')
    metric.count('chapterStarted')
    const chapter = () => {
      const view = players.reduce<ChapterSessionView | undefined>((latest, player) => {
        const candidate = player.room?.chapter
        return candidate?.runId === runId && candidate.version > (latest?.version ?? -1) ? candidate : latest
      }, undefined)
      if (!view) throw new Error('Host has no authoritative room snapshot')
      return view
    }
    const action = (player: Wire, type: string, fields: Record<string, unknown> = {}, options = {}) =>
      player.request({ type, runId, ...fields }, options)
    const entry = (player: Wire) => action(player, 'GET_CHAPTER_ENTRY')
    async function confirm(player: Wire) {
      const view = player.room!.chapter!
      const pose = player.poses.get(player.playerId!)
      assert(pose)
      return action(player, 'CHAPTER_SCENE_READY', { contentRevision: view.contentRevision, expectedVersion: view.version, location: pose.location,
        ...(group.viewed && { viewed: await group.viewed(player) }) })
    }
    async function cinema(reader: () => ChapterSessionView) {
      for (let beat = 0; beat < 30; beat++) {
        const cue = reader().cutscene
        if (!cue || cue.status !== 'playing') return
        await sleep(Math.max(0, cue.cueAt - Date.now()) + 55)
        if (reader().status === 'ending' && group.endingCue) {
          await group.endingCue(reader, cue, beat)
          continue
        }
        for (const player of players) {
          const current = reader().cutscene
          if (current?.status !== 'playing' || current.actionIndex !== cue.actionIndex) break
          if (!current.readyPlayerIds.includes(player.playerId!)) {
            await action(player, 'CUTSCENE_READY', { playbackId: cue.playbackId, actionIndex: cue.actionIndex })
          }
        }
        const next = reader().cutscene
        if (next?.status === 'playing' && next.actionIndex === cue.actionIndex) await host.request({ type: 'HEARTBEAT' })
      }
      throw new Error('Cutscene failed to advance')
    }
    await Promise.all(players.map(entry))
    await Promise.all(players.map(confirm))
    await until(() => chapter().cutscene, 'opening presentation')
    await cinema(chapter)
    assert.equal(chapter().status, 'investigation')
    if (group.beforeInvestigation) {
      await group.beforeInvestigation()
      // A browser's touch input can advance a pose that the socket driver did not originate.
      await Promise.all(players.map(entry))
    }

    const self = (player: Wire) => {
      const position = player.poses.get(player.playerId!)
      assert(position, 'No authoritative motion pose')
      return position
    }
    const lastSend = new WeakMap<Wire, number>()
    async function move(player: Wire, point: Point, moving: boolean, door?: 'enter' | 'exit') {
      const current = self(player)
      const observer = door ? player : players.find(peer => peer !== player)!
      await sleep(Math.max(0, 1000 / settings.movementHz - (performance.now() - (lastSend.get(player) ?? 0))))
      const requestId = randomUUID()
      const seq = ++player.sequence
      const source = player.watch(event => event.requestId === requestId)
      const peer = observer === player ? undefined : observer.watch(event => event.type === 'CHAPTER_MOTION' &&
        event.update.player.playerId === player.playerId && event.update.player.order > current.order &&
        distance(event.update.player, point) < .001)
      const started = performance.now()
      lastSend.set(player, started)
      try {
        await player.send({ type: 'CHAPTER_MOVE', runId, sequence: seq, location: current.location, x: point.x, y: point.y,
          facing: point.x >= current.x ? 'right' : 'left', moving, ...(door && { door }) }, requestId)
        const envelope = await (peer ? Promise.race([source.promise, peer.promise]) : source.promise)
        if (envelope.type !== 'CHAPTER_MOTION' || envelope.update.correction) {
          const code = envelope.type === 'ERROR' ? envelope.code : envelope.type === 'CHAPTER_MOTION' ? envelope.update.correction! : 'MOTION_EVENT'
          if (code === 'MOVEMENT_RATE' || code === 'BUSY') {
            metric.count('movementRetry')
            await sleep(80)
            return await retryMove(player, point, moving, door)
          }
          metric.rejection(code, false)
          throw new Error(code)
        }
        player.poses.set(player.playerId!, envelope.update.player)
        metric.observation('movement', performance.now() - started)
      } finally {
        source.cancel()
        peer?.cancel()
      }
    }
    const retrying = new WeakSet<Wire>()
    async function retryMove(player: Wire, point: Point, moving: boolean, door?: 'enter' | 'exit') {
      if (retrying.has(player)) throw new Error('Movement retry exhausted')
      retrying.add(player)
      try { await move(player, point, moving, door) } finally { retrying.delete(player) }
    }
    async function walk(player: Wire, target: Point, radius: number) {
      const current = self(player)
      for (const step of plannedPath(current, current.location, target, radius * .9)) await move(player, step, true)
      if (self(player).moving) await move(player, self(player), false)
    }
    async function wander(player: Wire, index: number, untilTime: number) {
      const rand = seededRandom(group.seed + index * 3759)
      const anchor = self(player)
      while (performance.now() < untilTime) {
        const current = self(player)
        const x = (rand() - .5) * .62
        const y = (rand() - .5) * .62
        const next = { x: current.x + x, y: current.y + y }
        if (distance(anchor, next) < 1.15 && walkable(current.location, next) && travelDistance(current.location, current, next) <= .39) {
          await move(player, next, true)
        } else {
          await sleep(1000 / settings.movementHz)
        }
        if (rand() < .06) {
          if (self(player).moving) await move(player, self(player), false)
          await sleep(400 + 450 * rand())
        }
      }
      if (self(player).moving) await move(player, self(player), false)
    }

    phase = 'doorway and sustained movement'
    if (!group.startedInBrowser) {
      const traveller = players.at(-1)!
      await walk(traveller, SHOP_EXIT, SHOP_DOOR_RADIUS)
      await move(traveller, self(traveller), false, 'exit')
      assert.equal(self(traveller).location, 'Neighbourhood')
      await confirm(traveller)
      await walk(traveller, SHOP_DOOR, SHOP_DOOR_RADIUS)
      await move(traveller, self(traveller), false, 'enter')
      assert.equal(self(traveller).location, 'Minimart')
      await confirm(traveller)
      metric.count('roundTripSceneTransition')
    }
    const untilTime = performance.now() + settings.seconds * 1000
    await Promise.all(players.map((actor, index) => wander(actor, index, untilTime)))

    phase = 'records, witnesses and three early SHIELD activities'
    const activity = () => {
      const visible = chapter().team?.activity
      assert(visible, 'No current team activity')
      return visible
    }
    async function practice(index: number, actor: Wire, bad = false, attempt = 1) {
      if (settings.assessmentMs) await sleep(settings.assessmentMs)
      const challenge = challengeDefinitions[index]
      const evidence = chapter().investigation.notebook.discovered
      const responses = Object.fromEntries(challengeTasks(challenge, evidence).map(task => [task.id, task.correct]))
      if (bad) responses.stock = 'assumption'
      return action(actor, 'INDIVIDUAL_ASSESSMENT_SUBMIT', { challengeId: challenge.id, revision: 1, attempt, responses })
    }
    const practiceTeam = (index: number) => Promise.all(players.map(actor => practice(index, actor, index === 0 && actor === host)))
    function near(actor: Wire, witness: 'jun' | 'cashier') {
      const hotspot = witnessHotspot(witness)!
      return walk(actor, hotspot.at, hotspot.radius)
    }
    const interview = (actor: Wire, witness: string, question: string) => action(actor, 'CHAPTER_INTERVIEW', { witness, question })
    async function share() {
      const { id } = await until(() => chapter().team?.activity, 'shared clue activity')
      for (const actor of players) {
        const reply = await action(actor, 'GET_CHAPTER_PRIVATE')
        assert(reply.type === 'ROOM_UPDATED')
        for (const clue of reply.chapterSelf?.team?.clues ?? []) await action(actor, 'TEAM_SHARE_CLUE', { challengeId: id, clueId: clue.id })
      }
    }
    for (const [index, id] of ['stock', 'display', 'sales', 'incident'].entries()) {
      const record = minimartMystery.investigation.evidence.find(item => item.id === id)!
      const actor = players[index % players.length]
      await walk(actor, record.at, record.radius)
      await action(actor, 'CHAPTER_DISCOVER', { evidence: id })
    }
    await practiceTeam(0)
    await practice(0, host, false, 2)
    await near(host, 'jun')
    await action(host, 'TEAM_START_ENCOUNTER', { challengeId: challengeDefinitions[1].id })
    await practiceTeam(1)
    for (const question of ['observed', 'heard', 'pressure']) await interview(host, 'jun', question)
    await near(partner, 'cashier')
    await interview(partner, 'cashier', 'audit')
    await share()
    await practiceTeam(2)
    await cinema(chapter)

    phase = 'timeline placements and recovery'
    async function assignments() {
      const hands = await Promise.all(players.map(player => action(player, 'GET_CHAPTER_PRIVATE')))
      const owners = new Map<string, Wire>()
      for (const [index, event] of hands.entries()) {
        assert(event.type === 'ROOM_UPDATED')
        for (const card of event.chapterSelf?.team?.cards ?? []) owners.set(card.id, players[index])
      }
      return owners
    }
    let owners = await assignments()
    const specs = (slotId: string, cardId: string) => ({ challengeId: activity().id, expectedVersion: activity().revision, slotId, cardId,
      expectedCardId: activity().placements[slotId]?.id ?? null, expectedSourceSlot: null })
    async function place(slotId: string, cardId: string) {
      if (settings.puzzleMs) await sleep(settings.puzzleMs)
      const owner = owners.get(cardId)
      assert(owner, `Card ${cardId} missing from private hands`)
      return action(owner, 'TEAM_CHALLENGE_PLACE', specs(slotId, cardId))
    }
    const review = () => action(host, 'TEAM_CHALLENGE_REVIEW', { challengeId: activity().id, expectedVersion: activity().revision })
    const cards = ['logged', 'sale', 'seen', 'noticed', 'audited']
    const replayCard = specs('event-1', cards[0])
    const replayId = randomUUID()
    const replayActor = owners.get(cards[0])!
    const secondCard = cards.find(card => owners.get(card) !== replayActor)!
    const contenders = await Promise.all([
      action(replayActor, 'TEAM_CHALLENGE_PLACE', replayCard, { id: replayId, expected: ['BOARD_CONFLICT'] }),
      action(owners.get(secondCard)!, 'TEAM_CHALLENGE_PLACE', specs('event-1', secondCard), { expected: ['BOARD_CONFLICT'] }),
    ])
    assert.equal(contenders.filter(event => event.type === 'ERROR').length, 1)
    const accepted = activity().placements['event-1']?.id
    assert(accepted)
    assert.equal(accepted, contenders[0].type === 'ERROR' ? secondCard : cards[0])
    metric.count('concurrentPlacementPreserved')

    async function controlled(actor: Wire, competency: keyof typeof controlledChoices, incorrect = false) {
      const received = await action(actor, 'GET_CONTROLLED_ASSESSMENT', { competency })
      assert(received.type === 'CONTROLLED_ASSESSMENT')
      if (!received.assessment.form && received.assessment.submitted.includes(competency)) {
        metric.count('assessmentAccepted')
        return undefined
      }
      assert(received.assessment.form)
      assert(!JSON.stringify(received).includes('"correct"'), 'Controlled wire exposed correctness')
      const choices = controlledChoices[competency]
      const responses = Object.fromEntries(received.assessment.form.questions.map((question, index) =>
        [question.id, question.choices[incorrect && index === 0 ? 0 : choices[index]].id]))
      if (settings.assessmentMs) await sleep(settings.assessmentMs)
      const intent = { competency, revision: received.assessment.form.revision, responses }
      const id = randomUUID()
      metric.count('assessmentAttempted')
      const event = await action(actor, 'SUBMIT_CONTROLLED_ASSESSMENT', intent, { id })
      assert(event.type === 'CONTROLLED_ASSESSMENT' && event.assessment.submitted.includes(competency))
      metric.count('assessmentAccepted')
      return { intent, id }
    }
    const classroomAssessments = !!host.room?.classroom?.assessments
    const firstAssessments = classroomAssessments ? await Promise.all(players.map(actor => controlled(actor, 'S', actor === host))) : []

    if (burst) {
      for (let round = 0; round < settings.bursts; round++) {
        if (round) await sleep(settings.reconnectIntervalMs)
        await burst(round, async () => {
          const affected = players.filter(() => random() * 100 < settings.interruption)
          await Promise.all(affected.map(player => player.drop()))
          await sleep(settings.offlineMs)
          const started = performance.now()
          await Promise.all(affected.map(async player => {
            metric.count('reconnectAttempt')
            const credential = player.credential!
            const playerId = player.playerId
            await player.open([classroomProtocol, `resume.${credential.sessionId}.${credential.resumeToken}`])
            const session = await player.request({ type: 'RESUME', credential })
            assert(session.type === 'SESSION' && session.room?.chapter?.runId === runId && session.playerId === playerId)
            await entry(player)
            await confirm(player)
            player.heartbeat()
            metric.observation('reconnect', performance.now() - started)
            metric.count('recovered')
          }))
          metric.count('burstCompleted')
        })
      }
      assert.equal(activity().placements['event-1']?.id, accepted)
      const first = firstAssessments[0]
      assert(first)
      const { intent, id } = first
      const repeated = await action(host, 'SUBMIT_CONTROLLED_ASSESSMENT', intent, { id })
      assert(repeated.type === 'CONTROLLED_ASSESSMENT' && repeated.assessment.submitted.includes('S'))
      await action(host, 'SUBMIT_CONTROLLED_ASSESSMENT', { ...intent, responses: { ...intent.responses, 'lamp-bench': 'archive-note-2' } },
        { expected: ['ASSESSMENT_RECORDED'] })
      if (contenders[0].type !== 'ERROR') await action(replayActor, 'TEAM_CHALLENGE_PLACE', replayCard, { id: replayId })
      await move(host, self(host), false)
      const pose = self(host)
      const outOfOrder = await host.request({ type: 'CHAPTER_MOVE', runId, sequence: host.sequence - 1,
        location: pose.location, x: pose.x, y: pose.y, facing: pose.facing, moving: false })
      assert(outOfOrder.type === 'CHAPTER_MOTION' && outOfOrder.update.correction === 'STALE_MOVEMENT')
      assert.equal(outOfOrder.update.player.order, pose.order)
      metric.rejection('STALE_MOVEMENT', true)
      metric.count('recoveryPreservedFirstAndPlacement')
      owners = await assignments()
    }
    if (group.handoff) {
      const offline = players.at(-1)!
      await offline.drop()
      const offlineId = offline.playerId!
      await until(() => host.room?.players.some(player => player.id === offlineId && !player.connected), 'offline handoff seat')
      await staff.request({ type: 'FACILITATOR_RELEASE', classroomId, roomId: host.room!.id, participantId: offlineId, secret: group.staffSecret })
      const credential = offline.credential!
      await offline.open([classroomProtocol, `resume.${credential.sessionId}.${credential.resumeToken}`])
      await offline.request({ type: 'RESUME', credential })
      await entry(offline)
      await confirm(offline)
      offline.heartbeat()
      assert.equal(activity().placements['event-1']?.id, accepted)
      const receipt = await action(offline, 'GET_CONTROLLED_ASSESSMENT')
      assert(receipt.type === 'CONTROLLED_ASSESSMENT' && receipt.assessment.submitted.includes('S'))
      metric.count('facilitatorHandoffPreserved')
      owners = await assignments()
    }
    // Move a non-first contender out of slot one before reconstructing the accepted timeline.
    if (accepted !== cards[0]) {
      const slotId = 'event-' + (cards.indexOf(accepted) + 1)
      await action(owners.get(accepted)!, 'TEAM_CHALLENGE_PLACE', { ...specs(slotId, accepted), expectedSourceSlot: 'event-1' })
    }
    for (const [index, card] of cards.entries()) {
      if (activity().placements['event-' + (index + 1)]?.id !== card) await place('event-' + (index + 1), card)
    }
    await review()

    phase = 'Ripple, conversation and evidence board'
    await practiceTeam(3)
    owners = await assignments()
    for (const [chain, links] of Object.entries({ confront: ['tension', 'safety'], share: ['spread', 'reputation'], report: ['compare', 'follow-up'] })) {
      await place('decision:' + chain, 'decision:' + chain)
      await place(chain + ':immediate', 'immediate:' + links[0])
      await place(chain + ':later', 'later:' + links[1])
    }
    await review()
    await near(host, 'jun')
    await action(host, 'TEAM_START_ENCOUNTER', { challengeId: challengeDefinitions[4].id })
    await practiceTeam(4)
    await share()
    owners = await assignments()
    for (const [slot, card] of Object.entries({ opening: 'opening:listen', alternative: 'alternative:facts', next: 'next:private' })) await place(slot, card)
    await review()
    async function edit(edit: object) {
      if (settings.puzzleMs) await sleep(settings.puzzleMs)
      await action(host, 'TEAM_BOARD_EDIT', { challengeId: activity().id, expectedVersion: activity().revision, edit })
    }
    for (const evidence of ['display', 'stock', 'sales', 'incident']) await edit({ type: 'select', evidence, selected: true })
    for (const pair of [['display', 'stock'], ['sales', 'incident']]) await edit({ type: 'link', pair, selected: true })
    for (const claim of ['unaccounted', 'nearby', 'rumour']) await edit({ type: 'verdict', claim, verdict: claim === 'unaccounted' ? 'supported' : 'unsupported' })
    await review()
    phase = 'filing and final controlled forms'
    await practiceTeam(5)
    await share()
    owners = await assignments()
    for (const [slot, card] of Object.entries({ channel: 'channel:shopkeeper', wording: 'wording:uncertain', 'follow-up': 'follow-up:staff' })) await place(slot, card)
    if (group.endingOutside) {
      await walk(partner, SHOP_EXIT, SHOP_DOOR_RADIUS)
      await move(partner, self(partner), false, 'exit')
      assert.equal(self(partner).location, 'Neighbourhood')
      await confirm(partner)
      const receipt = minimartMystery.investigation.evidence.find(source => source.id === 'dropped-receipt')!
      await walk(partner, receipt.at, receipt.radius * .85)
      await action(partner, 'CHAPTER_DISCOVER', { evidence: receipt.id })
      const may = witnessHotspot('may')!
      await walk(partner, may.at, may.radius * .85)
      await action(partner, 'CHAPTER_INTERVIEW', { witness: 'may', question: 'outside' })
    }
    await review()
    await until(() => chapter().status === 'ending' && chapter().team?.report, 'an accepted team report and ending')
    const finalTime = chapter().clock.elapsedMs
    if (classroomAssessments) {
      for (const competency of competencies.slice(1)) await Promise.all(players.map(actor => controlled(actor, competency)))
      metric.count('roomAssessmentsComplete')
    }
    assert.equal(chapter().clock.runningSinceServerMs, null)
    phase = 'ending and completion'
    await cinema(chapter)
    const completion = await until(() => chapter().completion, 'a mission completion summary')
    assert.equal(chapter().status, 'completed')
    assert.equal(completion.elapsedMs, finalTime)
    assert.equal(completion.shieldActivities, 6)
    if (group.verifyProgression) {
      const receipts = await Promise.all(players.map(async player => {
        const start = performance.now()
        const event = await action(player, 'GET_PROGRESSION')
        assert(event.type === 'GUARDIAN_PROGRESSION' && event.progression.reward)
        const { profile, reward } = event.progression
        assert.equal(reward.id, completion.rewardHook.key)
        assert.equal(reward.profileId, profile.id)
        assert.equal(profile.xp, 200)
        assert.equal(profile.coins, 80)
        metric.observation('rewardReceipt', performance.now() - start)
        metric.count('rewardReceipts')
        return profile.id
      }))
      assert.equal(new Set(receipts).size, players.length)
    }
    assert.equal(chapter().clock.runningSinceServerMs, null)
    metric.count('chapterCompleted')
    return { classroomId, roomId: host.room!.id, runId, completion }
  } catch (error) {
    throw new Error(`${phase} — ${error instanceof Error ? error.message : 'unexpected error'}`)
  }
}
