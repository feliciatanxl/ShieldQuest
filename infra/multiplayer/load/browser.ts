import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { loadSettings } from './config'
import { playRoom, until } from './gameplay'
import { LoadTelemetry } from './telemetry'
import { noDelay, Wire, type Outgoing } from './wire'
import { issueFacilitator } from '../src/classroomModel'
import { openLocalLobby } from '../src/localServer'
import { MemoryStore } from '../src/memory'
import { replace, type Mutation } from '../src/model'
import { minimartMystery } from '../../../src/chapters/minimartMystery'
import { isCutsceneCue } from '../../../src/chapters/cutscene'

type Cdp = (method: string, params?: object, context?: string) => Promise<any>
const origin = 'http://127.0.0.1:5180'
const soloOnly = ['solo', 'solo-resume'].includes(process.argv.slice(2).join(','))
const persistentSolo = soloOnly ? process.env.SHIELDQUEST_BROWSER_PROFILE : undefined
const separateBrowser = soloOnly || process.argv.slice(2).join(',') === 'picker'
const lobbyPort = soloOnly ? 8792 : 8791
const debugPort = separateBrowser ? 9238 : 9237
const url = 'ws://127.0.0.1:' + lobbyPort
const telemetry = new LoadTelemetry()
class ProgressionMetricsStore extends MemoryStore {
  override async get(key: string) {
    if (key.startsWith('GP#') || key.startsWith('GR#')) telemetry.count('progressionReads')
    if (key.includes('#cosmetic-purchase:')) telemetry.count('purchaseReceiptReads')
    return super.get(key)
  }

  override async commit(mutations: Mutation[]) {
    const rewards = mutations.filter(item => item.after?.kind === 'guardian-reward').length
    const purchases = mutations.filter(item => item.after?.kind === 'guardian-purchase').length
    const start = performance.now()
    const result = await super.commit(mutations)
    if (rewards && result) {
      telemetry.count('progressionAwards', rewards)
      telemetry.count('progressionWrites', rewards * 2)
      telemetry.count('progressionCompletionCommits')
      telemetry.observation('progressionCommit', performance.now() - start)
    }
    if (purchases && result) {
      telemetry.count('purchaseWrites', mutations.filter(item => item.after).length)
      telemetry.observation('purchaseCommit', performance.now() - start)
    }
    return result
  }
}
const store = new ProgressionMetricsStore()
const results: object[] = []
const server = openLocalLobby({ store, origins: new Set([origin]), port: lobbyPort })
await once(server, 'listening')
const workspace = await mkdtemp(join(tmpdir(), 'shieldquest-browser-'))
const downloads = join(workspace, 'downloads')
await mkdir(downloads)
const chromium = spawn(process.env.SHIELDQUEST_CHROME ?? (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'chromium'), [
  '--headless=new', '--remote-debugging-port=' + debugPort, '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-webgl', '--no-first-run',
  '--disable-extensions', '--window-size=1200,940', '--user-data-dir=' + (persistentSolo ?? join(workspace, 'profile')), 'about:blank',
], { stdio: 'ignore', windowsHide: true })
let startError: Error | undefined
chromium.on('error', error => { startError = error })
let bus: WebSocket | undefined
let current = 'launch'
const messages = new Map<number, (message: any) => void>()
const pages = new Map<string, { wire: BrowserWire; exceptions: string[] }>()
let request = 0
const cdp: Cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++request
  const timeout = setTimeout(() => { messages.delete(id); reject(new Error('CDP timeout: ' + method)) }, 15_000)
  messages.set(id, response => {
    clearTimeout(timeout)
    if (response.error) reject(new Error(response.error.message))
    else resolve(response.result)
  })
  bus!.send(JSON.stringify({ id, method, params, sessionId }))
})

class BrowserWire extends Wire {
  constructor(readonly evaluate: (code: string) => Promise<any>, private readonly focus: () => Promise<unknown>) {
    // The real browser client also sends readiness, private refresh and heartbeat traffic on this socket.
    super(url, origin, telemetry, noDelay, 40)
    this.sequence = 1_000
  }

  override heartbeat() { /* The mounted lobby client sends its own heartbeats. */ }

  override async send(intent: Outgoing, requestId: string) {
    const frame = JSON.stringify({ ...intent, v: 1, requestId })
    assert(await this.evaluate(`(() => {
      const socket = window.testSockets.findLast(s => s.readyState === WebSocket.OPEN);
      if (!socket) return false;
      socket.send(${JSON.stringify(frame)}); return true;
    })()`), 'No connected browser lobby')
  }

  override async drop() {
    await this.evaluate('window.holdLobby = true; window.testSockets.at(-1)?.close(); true')
  }

  override async open() {
    await this.focus()
    await this.evaluate("window.holdLobby = false; window.dispatchEvent(new Event('online')); true")
    const deadline = performance.now() + 12_000
    do {
      if (await this.evaluate("window.testSockets.at(-1)?.readyState === WebSocket.OPEN")) return
      await sleep(100)
    } while (performance.now() < deadline)
    throw new Error('Browser socket did not reconnect')
  }
}

async function openPage(width?: number) {
  const browserContextId = persistentSolo ? undefined : (await cdp('Target.createBrowserContext')).browserContextId
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', ...(browserContextId && { browserContextId }), newWindow: true })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  const send = (method: string, params?: object) => cdp(method, params, sessionId)
  const evaluate = async (code: string) => {
    const result = await send('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value
  }
  const wire = new BrowserWire(evaluate, () => send('Page.bringToFront'))
  pages.set(sessionId, { wire, exceptions: [] })
  await Promise.all(['Network.enable', 'Runtime.enable', 'Page.enable', 'Performance.enable'].map(method => send(method)))
  const viewport = (widthValue: number, height = 760) => send('Emulation.setDeviceMetricsOverride', {
    width: widthValue, height, deviceScaleFactor: 1, mobile: true,
  })
  if (width) {
    await viewport(width)
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  }
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.testSockets = [];
    const capTextures = new WeakSet();
    const painter = CanvasRenderingContext2D.prototype;
    const fill = painter.fillRect;
    const draw = painter.drawImage;
    painter.fillRect = function(...args) {
      if (window.capturePeerTexture && this.canvas.width === 32 && this.canvas.height === 40 &&
          !this.canvas.isConnected && this.fillStyle === '#28786d') {
        capTextures.add(this.canvas);
        window.capSourceRendered = true;
      }
      return fill.apply(this, args);
    };
    painter.drawImage = function(source, ...args) {
      if (window.capturePeerTexture && capTextures.has(source) && this.canvas.closest('.game-canvas')) window.capTextureDrawnInGame = true;
      return draw.call(this, source, ...args);
    };
    const Original = window.WebSocket;
    window.WebSocket = class extends Original {
      constructor(...args) {
        const lobby = String(args[0]).startsWith(${JSON.stringify(url)});
        if (lobby && window.holdLobby) throw new Error('Simulated transport interruption');
        super(...args);
        if (lobby) {
          window.testSockets.push(this);
          this.addEventListener('message', event => {
            const frame = JSON.parse(event.data);
            if (frame.type !== 'GUARDIAN_PROGRESSION') return;
            if (window.dropNextGuardianReceipt && frame.progression.reward) {
              window.dropNextGuardianReceipt = false;
              window.lostGuardianReceipt = frame.progression.reward.id;
            } else if (window.dropNextPurchase && frame.progression.purchase) {
              window.dropNextPurchase = false;
              window.lostPurchase = frame.progression.purchase.id;
            } else return;
            window.holdLobby = true;
            event.stopImmediatePropagation();
            this.close();
          });
        }
      }
    };
  ` })
  const eventually = async <T>(check: () => Promise<T>, name: string) => {
    const deadline = performance.now() + 18_000
    do {
      const result = await check()
      if (result) return result as NonNullable<T>
      await sleep(100)
    } while (performance.now() < deadline)
    throw new Error('Browser control unavailable: ' + name)
  }
  const click = async (label: string, useTouch = !!width) => {
    const bounds = await eventually(() => evaluate(`(() => {
      const b=Array.from((document.querySelector('dialog[open]') ?? document).querySelectorAll('button'))
        .find(x => !x.disabled && x.getClientRects().length && (x.getAttribute('aria-label') ?? x.textContent.trim().replace(/(Team \\d+)(\\d+\\/\\d+)$/,'$1 $2')) === ${JSON.stringify(label)});
      if(!b)return false;
      if (!${useTouch}) {b.click();return true;}
      b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};
    })()`), label)
    if (useTouch) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [bounds] })
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
  }
  const fill = (label: string, value: string) => eventually(() => evaluate(`(() => {
    const n=Array.from(document.querySelectorAll('label')).find(l=>l.firstChild?.textContent.trim()===${JSON.stringify(label)})?.querySelector('input');
    if(!n)return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,${JSON.stringify(value)});
    n.dispatchEvent(new Event('input',{bubbles:true})); return true;
  })()`), label)
  const visible = (text: string) => eventually(() => evaluate(`document.body?.innerText.includes(${JSON.stringify(text)})`), text)
  await send('Page.navigate', { url: origin })
  await visible('Join Classroom')
  await eventually(() => evaluate("performance.getEntriesByName('first-contentful-paint').length > 0"), 'first contentful paint')
  const initial = await evaluate(`({ firstPaintMs: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0),
    scripts: performance.getEntriesByType('resource').filter(r => r.initiatorType==='script').length, width: innerWidth })`)
  return { wire, send, evaluate, click, fill, visible, eventually, viewport, browserContextId, initial,
    close: () => browserContextId ? cdp('Target.disposeBrowserContext', { browserContextId }) : cdp('Target.closeTarget', { targetId }) }
}

async function run(size: number) {
  current = `${size}-player facilitator UI`
  const operator = issueFacilitator(Date.now() + 3_600_000)
  await store.commit([replace(undefined, operator.grant)])
  const facilitator = await openPage(size === 4 ? 820 : undefined)
  const { wire: staff } = facilitator
  await facilitator.click('Facilitator', false)
  await facilitator.fill('Facilitator credential', operator.secret)
  await facilitator.click('Sign in', false)
  await facilitator.fill('Classroom name', 'Chrome test group ' + size)
  const created = staff.watch(event => event.type === 'CLASSROOM_RESPONSE' && event.result.type === 'CLASSROOM_SUMMARY')
  await facilitator.click('Create classroom', false)
  const draft = await created.promise
  assert(draft.type === 'CLASSROOM_RESPONSE' && draft.result.type === 'CLASSROOM_SUMMARY')
  const { id, code } = draft.result.classroom
  const opened = staff.watch(event => event.type === 'CLASSROOM_RESPONSE' && event.result.type === 'CLASSROOM_SUMMARY' &&
    event.result.classroom.admissionOpen)
  await facilitator.click('Open admission', false)
  await opened.promise
  await facilitator.click('Show join screen', false)
  await facilitator.visible(code)
  await facilitator.click('Close', false)
  await cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, browserContextId: facilitator.browserContextId })
  const students: Awaited<ReturnType<typeof openPage>>[] = []
  const widths = [undefined, 320, 375, 430]
  for (let index = 0; index < size; index++) {
    current = `${size}-player student UI ${index + 1}`
    const page = await openPage(widths[index])
    await page.click('Join Classroom')
    await page.fill('Classroom code', code)
    await page.click('Find classroom')
    await page.click(`Team 1 ${index}/4`)
    await until(() => page.wire.room?.classroom, 'classroom admission')
    if (widths[index]) assert.equal(await page.evaluate('innerWidth'), widths[index])
    assert(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Mobile entry overflows horizontally')
    students.push(page)
  }
  for (const student of students) await student.click('Ready')
  await students[0].click('Start Session')
  await until(() => students[0].wire.room?.chapter?.runId, 'browser team start')

  current = `${size}-player valid chapter progression`
  const settings = loadSettings(['--scenario', 'A', '--players', String(size), '--seconds', '4', '--puzzle-delay', '50'])
  const state = await playRoom({ players: students.map(student => student.wire), staff, staffSecret: operator.secret, classroomId: id,
    seed: 47000 + size, handoff: size === 4, startedInBrowser: true, endingOutside: size === 4,
    beforeInvestigation: async () => {
      const touch = students[1]
      await touch.send('Page.bringToFront')
      await touch.click('Notebook')
      await touch.click('Close')
      for (const mobile of students.slice(1)) {
        await mobile.send('Page.bringToFront')
        await mobile.click('Guardian Profile')
        await mobile.visible('This classroom seat')
        await mobile.visible('Guardian Recruit')
        assert(await mobile.evaluate('document.querySelector(".guardian-profile").scrollWidth <= innerWidth'))
        await mobile.click('Guardian Shop')
        await mobile.click('Preview Neighbourhood Cap')
        assert(await mobile.evaluate('document.querySelector(".guardian-shop").scrollWidth <= innerWidth'))
        await mobile.visible('Classroom seats can preview items')
        assert.equal(await mobile.evaluate("Array.from(document.querySelectorAll('dialog[open] button')).some(button => button.textContent.startsWith('Buy for'))"), false)
        await mobile.click('Wardrobe')
        await mobile.visible('Headwear · Default appearance')
        await mobile.click('Close')
        await mobile.click('Close')
      }
      await touch.send('Page.bringToFront')
      if (size === 4) {
        await touch.viewport(750, 320)
        assert(await touch.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        await touch.viewport(320)
        telemetry.count('orientationLayoutChecked')
      }
      const joystick = await touch.evaluate(`(() => {
        const r=document.querySelector('[aria-label="Movement joystick"]').getBoundingClientRect();
        return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width};
      })()`)
      assert(joystick.w > 0)
      const before = students[0].wire.poses.get(touch.wire.playerId!)?.order ?? 0
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: joystick.x, y: joystick.y }] })
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: joystick.x, y: joystick.y + joystick.w * .39 }] })
      await sleep(380)
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      const moved = await until(() => (students[0].wire.poses.get(touch.wire.playerId!)?.order ?? 0) > before, 'touch joystick peer pose')
      assert(moved)
      await touch.click('Classroom assessment')
      await touch.click('S · Spot the Risk')
      await touch.visible('An art room is trying to locate its portable lamp.')
      await touch.click('Close')
    },
    endingCue: async (reader, cue, beat) => {
      const touch = students[1]
      if (size === 3 && beat === 1) {
        current = 'ending reconnect'
        await touch.wire.drop()
        await touch.visible('Connection interrupted')
        await touch.wire.open()
        await touch.visible('Connection restored')
        await touch.evaluate('window.dropNextGuardianReceipt = true')
      }
      if (size === 4 && beat === 1) {
        current = 'ending role release'
        const leaving = students[3].wire
        await leaving.drop()
        await until(() => students[0].wire.room?.players.some(player => player.id === leaving.playerId && !player.connected), 'departed ending seat')
        await staff.request({ type: 'FACILITATOR_RELEASE', classroomId: id, roomId: students[0].wire.room!.id,
          participantId: leaving.playerId!, secret: operator.secret })
        await until(() => !reader().cutscene?.activePlayerIds.includes(leaving.playerId!), 'released ending seat')
      }
      for (const student of students) {
        if (!reader().cutscene?.activePlayerIds.includes(student.wire.playerId!) ||
          reader().cutscene?.readyPlayerIds.includes(student.wire.playerId!)) continue
        await student.send('Page.bringToFront')
        await student.click('Continue')
      }
      await until(() => reader().cutscene?.status !== 'playing' || reader().cutscene?.actionIndex !== cue.actionIndex, 'shared ending cue')
    },
  }, settings)
  let lostReward: string | undefined
  if (size === 3) {
    current = 'reconnect after lost reward receipt'
    const touch = students[1]
    lostReward = await touch.eventually(() => touch.evaluate('window.lostGuardianReceipt'), 'lost reward receipt')
    await touch.visible('Reconnecting to retrieve your saved rewards')
    await touch.wire.open()
  }
  if (size === 4) {
    assert.equal(state.completion.finalTeamSize, 3)
    current = 'return to completed summary'
    await students[3].wire.open()
  }
  const expectedXp = size === 4 ? 230 : 200
  const expectedCoins = size === 4 ? 90 : 80
  const profileIds = new Set<string>()
  for (const [index, student] of students.entries()) {
    await student.visible('Mission complete')
    await student.visible('6/6')
    await student.visible(`+${expectedXp} XP · +${expectedCoins} coins`)
    const first = await student.wire.request({ type: 'GET_PROGRESSION', runId: state.runId })
    const duplicate = await student.wire.request({ type: 'GET_PROGRESSION', runId: state.runId })
    assert(first.type === 'GUARDIAN_PROGRESSION' && duplicate.type === 'GUARDIAN_PROGRESSION')
    assert.deepEqual(duplicate.progression, first.progression)
    assert.equal(first.progression.profile.xp, expectedXp)
    assert.equal(first.progression.profile.coins, expectedCoins)
    assert.equal(first.progression.reward?.id, state.completion.rewardHook.key)
    assert.equal(first.progression.reward?.profileId, first.progression.profile.id)
    assert.doesNotMatch(JSON.stringify(first.progression), /"answers"|"correct"|"resumeToken"|"mastered"/)
    profileIds.add(first.progression.profile.id)
    assert(await student.evaluate('document.querySelector(".chapter-finale").scrollWidth <= innerWidth'))
    if (widths[index]) assert.equal(await student.evaluate('innerWidth'), widths[index])
  }
  assert.equal(profileIds.size, size)
  if (lostReward) assert.equal(lostReward, state.completion.rewardHook.key)
  if (size === 4) {
    await students[0].viewport(820)
    assert(await students[0].evaluate('document.querySelector(".chapter-finale").scrollWidth <= innerWidth'))
  }
  await students[0].send('Page.bringToFront')
  await students[0].click('Return to Neighbourhood', size === 4)
  await students[0].eventually(() => students[0].evaluate(`!!document.querySelector('.game-canvas canvas') &&
    document.querySelector('.world-label')?.textContent.includes('SUNSHINE ESTATE') &&
    !document.querySelector('.chapter-finale')`), 'restored neighbourhood canvas')
  await students[1].visible('Mission complete')
  await students[1].send('Page.bringToFront')
  await students[1].click('Replay Chapter')
  await students[1].visible('Play Solo')
  current = `${size}-player exports`
  const summary = staff.watch(event => event.type === 'CLASSROOM_RESPONSE' && event.result.type === 'ASSESSMENT_SUMMARY')
  await facilitator.click('Assessment results', false)
  const reported = await summary.promise
  assert(reported.type === 'CLASSROOM_RESPONSE' && reported.result.type === 'ASSESSMENT_SUMMARY')
  assert.equal(reported.result.summary.reportsFiled, 1)
  assert.equal(reported.result.summary.completedAll, size)
  for (const kind of ['individual', 'team']) {
    const file = join(downloads, `shieldquest-${id}-${kind}.csv`)
    await facilitator.click(`Download ${kind} CSV`, false)
    let csv = ''
    for (let tries = 0; tries < 40 && !csv; tries++) {
      try { csv = await readFile(file, 'utf8') } catch { await sleep(125) }
    }
    assert.equal(csv.trimEnd().split('\r\n').length, kind === 'team' ? 2 : 1 + size * 6)
    assert.doesNotMatch(csv, /archive-note-|resumeToken/)
    if (kind === 'team') assert(csv.includes(state.runId) && csv.includes(',complete,true,'))
  }
  let ordinaryReplay = false
  let recoveredPurchase = false
  let appearanceBytes: number | undefined
  let inventoryBytes: number | undefined
  let inventoryFrameBytes: number | undefined
  if (size === 2) {
    current = 'ordinary replay room'
    const [host, guest] = students
    for (const { wire } of students) {
      wire.room = undefined
      wire.poses.clear()
    }
    await host.click('Menu')
    await host.click('Story Chapters')
    await host.click('Chapter 1 — The Minimart Mystery')
    await host.click('Create Room')
    await host.fill('Display Name', 'Replay Host')
    await host.click('Create Room')
    const replay = await until(() => host.wire.room?.status === 'WAITING' ? host.wire.room : undefined, 'ordinary replay room')
    await guest.send('Page.bringToFront')
    await guest.click('Join Room')
    await guest.fill('Display Name', 'Replay Guest')
    await guest.fill('Room Code', replay.code)
    await guest.click('Join Room')
    await guest.click('Ready')
    await host.click('Ready')
    await host.click('Start Session')
    await until(() => host.wire.room?.chapter?.runId && host.wire.room.chapter.runId !== state.runId, 'new replay run')
    const again = await playRoom({ players: [host.wire, guest.wire], staff, staffSecret: operator.secret, classroomId: id,
      seed: 88421, startedInBrowser: true,
      viewed: wire => (wire as BrowserWire).evaluate(JSON.stringify(minimartMystery.cutscenes.map(scene => `${scene.id}:${scene.revision}`)) +
        `.filter(key => localStorage.getItem('shieldquest.cutscene:${minimartMystery.id}:' + key) === 'viewed')`),
      endingCue: async (reader) => {
        current = 'unanimous replay skip'
        assert.equal(reader().cutscene?.replayEligible, true)
        await host.click('Vote to Skip')
        await host.visible('1/2 votes to skip')
        assert.equal(reader().status, 'ending')
        await guest.send('Page.bringToFront')
        await guest.click('Vote to Skip')
        await until(() => reader().cutscene?.status === 'skipped' && reader().completion, 'unanimously skipped ending')
      },
    }, settings)
    assert.notEqual(again.runId, state.runId)
    await host.visible('Mission complete')
    await guest.visible('Mission complete')
    await host.visible('+200 XP · +80 coins')
    await guest.visible('+200 XP · +80 coins')
    const privateProfile = await host.wire.request({ type: 'GET_PROGRESSION', runId: state.runId })
    assert(privateProfile.type === 'GUARDIAN_PROGRESSION')
    assert.equal(privateProfile.progression.profile.scope, 'online')
    assert.equal(privateProfile.progression.reward, undefined)
    ordinaryReplay = true
    current = 'ordinary purchase with interrupted receipt'
    await host.click('Return to Neighbourhood')
    await host.visible('SUNSHINE ESTATE')
    await host.click('Menu')
    await host.click('Guardian Shop')
    await host.eventually(() => host.evaluate(`(() => {
      const choice = document.querySelector('.guardian-shop select');
      if (!choice) return false;
      choice.value = 'online';
      choice.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`), 'online coin wallet')
    await host.visible('80 Guardian Coins')
    await host.click('Preview Neighbourhood Cap')
    await host.click('Buy for 40 coins')
    await host.evaluate('window.dropNextPurchase = true')
    const buyStart = performance.now()
    await host.click('Confirm purchase')
    const lost = await host.eventually(() => host.evaluate('window.lostPurchase'), 'lost purchase receipt') as string
    await host.visible('Connecting to your multiplayer wallet')
    await host.wire.open()
    await host.visible('Purchased Neighbourhood Cap.')
    telemetry.observation('purchaseRecovered', performance.now() - buyStart)
    const duplicate = await host.wire.request({ type: 'BUY_COSMETIC', itemId: 'neighbourhood-cap' }, { id: lost.slice('cosmetic-purchase:'.length) })
    assert(duplicate.type === 'GUARDIAN_PROGRESSION' && duplicate.progression.purchase?.id === lost)
    assert.equal(duplicate.progression.profile.coins, 40)
    recoveredPurchase = true
    await host.click('Wardrobe')
    await host.click('Preview Neighbourhood Cap')
    await host.click('Equip item')
    await host.visible('Headwear · Neighbourhood Cap')
    const owned = await host.wire.request({ type: 'GET_PROGRESSION' })
    assert(owned.type === 'GUARDIAN_PROGRESSION' && owned.progression.profile.inventory?.equipped.headwear === 'neighbourhood-cap')
    inventoryBytes = Buffer.byteLength(JSON.stringify(owned.progression.profile.inventory))
    inventoryFrameBytes = Buffer.byteLength(JSON.stringify(owned))
    await host.click('Close')
    await guest.send('Page.bringToFront')
    await guest.click('Replay Chapter')
    await guest.visible('Play Solo')
    current = 'cosmetic appearance in a new room'
    for (const { wire } of students) {
      wire.room = undefined
      wire.poses.clear()
    }
    await host.click('Story Chapters')
    await host.click('Chapter 1 — The Minimart Mystery')
    await host.click('Create Room')
    await host.fill('Display Name', 'Cap Host')
    await host.click('Create Room')
    const equippedRoom = await until(() => host.wire.room?.status === 'WAITING' ? host.wire.room : undefined, 'equipped ordinary room')
    await guest.send('Page.bringToFront')
    await guest.click('Join Room')
    await guest.fill('Display Name', 'Cap Guest')
    await guest.fill('Room Code', equippedRoom.code)
    await guest.click('Join Room')
    const peerLook = await until(() => guest.wire.room?.players.find(player => player.name === 'Cap Host')?.avatar, 'remote appearance')
    assert.deepEqual(peerLook.cosmetics, { headwear: 'neighbourhood-cap' })
    appearanceBytes = Buffer.byteLength(JSON.stringify(peerLook.cosmetics))
    await guest.evaluate('window.capturePeerTexture = true')
    await guest.click('Ready')
    await host.click('Ready')
    await host.click('Start Session')
    await until(() => guest.wire.room?.chapter?.runId, 'appearance chapter start')
    await guest.wire.drop()
    await guest.visible('Connection interrupted')
    await guest.wire.open()
    await guest.visible('Connection restored')
    const retained = guest.wire.room?.players.find(player => player.name === 'Cap Host')?.avatar.cosmetics
    assert.deepEqual(retained, peerLook.cosmetics)
    current = 'remote cosmetic during exploration'
    const opening = await until(() => guest.wire.room?.chapter?.cutscene, 'equipped room opening')
    if (opening.replayEligible) {
      await host.click('Vote to Skip')
      await guest.send('Page.bringToFront')
      await guest.click('Vote to Skip')
    } else {
      for (const _ of minimartMystery.cutscenes[0].actions.filter(isCutsceneCue)) {
        const cue = guest.wire.room?.chapter?.cutscene?.actionIndex
        await host.click('Continue')
        await guest.send('Page.bringToFront')
        await guest.click('Continue')
        await until(() => guest.wire.room?.chapter?.cutscene?.actionIndex !== cue ||
          guest.wire.room?.chapter?.status === 'investigation', 'equipped room opening cue')
      }
    }
    await until(() => guest.wire.room?.chapter?.status === 'investigation', 'equipped room exploration')
    await guest.wire.request({ type: 'HEARTBEAT' })
    await guest.send('Page.bringToFront')
    try {
      await guest.eventually(() => guest.evaluate('window.capTextureDrawnInGame'), 'equipped remote player on Phaser canvas')
    } catch (error) {
      const render = await guest.evaluate(`(() => {
        const container = document.querySelector('.chapter-entry-scene .game-canvas');
        const key = container && Object.keys(container).find(key => key.startsWith('__reactFiber$'));
        let node = key && container[key];
        while (node && !node.memoizedProps?.launch) node = node.return;
        const peers = node?.memoizedProps.launch.remotePlayers?.(performance.now()).map(({name, avatar, pose}) =>
          ({name, equipped: avatar.cosmetics, location: pose.location, moving: pose.moving}));
        return { sourceRendered: !!window.capSourceRendered, peers, canvas: !!container?.querySelector('canvas') };
      })()`)
      throw new Error(`${error} · ${JSON.stringify(render)}`)
    }
  }
  const browserPerformance = []
  for (const [index, page] of students.entries()) {
    await page.send('Page.bringToFront')
    const memory = await page.send('Runtime.getHeapUsage')
    const frameMs = await page.evaluate(`new Promise(resolve => {
      const frames=[];
      const sample=t=>{ frames.push(t); if(frames.length<13)requestAnimationFrame(sample);
        else resolve(Math.round((frames.at(-1)-frames[0])/12*10)/10); };
      requestAnimationFrame(sample);
    })`)
    browserPerformance.push({ viewport: widths[index] ?? 'desktop', ...page.initial, heapBytes: memory.usedSize, frameMs })
  }
  const errors = [...pages.values()].flatMap(page => page.exceptions)
  assert.deepEqual(errors, [])
  results.push({ players: size, browserPerformance, facilitatorViewport: facilitator.initial.width,
    filed: true, completed: true, elapsedMs: state.completion.elapsedMs, downloads: 2, handoff: size === 4,
    endingReconnect: size === 3, endingRoleRelease: size === 4, ordinaryReplay, recoveredReward: !!lostReward,
    rewards: { recipients: profileIds.size, xp: expectedXp, coins: expectedCoins },
    recoveredPurchase, appearanceBytes, inventoryBytes, inventoryFrameBytes })
  await Promise.all([...students, facilitator].map(page => page.close()))
  pages.clear()
  console.error(`${size} browser students completed Chapter 1 and downloaded both facilitator reports.`)
}

try {
  const { webSocketDebuggerUrl } = await new Promise<{ webSocketDebuggerUrl: string }>(async (resolve, reject) => {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (startError) { reject(startError); return }
      try {
        const version = await (await fetch('http://127.0.0.1:' + debugPort + '/json/version')).json() as { webSocketDebuggerUrl?: string }
        if (typeof version.webSocketDebuggerUrl === 'string') { resolve({ webSocketDebuggerUrl: version.webSocketDebuggerUrl }); return }
      } catch { /* Chrome can take a moment to open the debugging socket. */ }
      await sleep(200)
    }
    reject(new Error('Could not launch the isolated browser.'))
  })
  bus = new WebSocket(webSocketDebuggerUrl)
  await new Promise<void>((resolve, reject) => { bus!.onopen = () => resolve(); bus!.onerror = reject })
  bus.onmessage = ({ data }) => {
    const message = JSON.parse(data as string)
    if (messages.has(message.id)) {
      messages.get(message.id)!(message)
      messages.delete(message.id)
      return
    }
    const page = pages.get(message.sessionId)
    if (!page) return
    if (message.method === 'Runtime.exceptionThrown') page.exceptions.push(message.params.exceptionDetails.text)
    if (message.method === 'Network.webSocketFrameReceived') {
      const raw = message.params.response.payloadData
      let event
      try { event = JSON.parse(raw) } catch { return }
      if (event.v === 1) {
        try { page.wire.receive(event) } catch (error) { page.exceptions.push(String(error)) }
      }
    }
  }
  const sizes = process.argv.slice(2).length ? process.argv.slice(2) : ['2', '3', '4']
  for (const group of sizes) {
    if (group === 'picker') {
      for (const width of [320, 375, 430]) {
        current = `chapter picker and wardrobe at ${width}px`
        const page = await openPage(width)
        await page.send('Page.bringToFront')
        await page.click('Play Chapters', false)
        await page.eventually(() => page.evaluate('document.querySelector(".chapter-availability-list")?.textContent.includes("Coming soon")'), 'coming-soon chapter list')
        assert(await page.evaluate('document.querySelector("dialog").scrollWidth <= innerWidth'))
        await page.click('Chapter 1 — The Minimart Mystery')
        await page.visible('Play Solo')
        current = `chapter picker opens multiplayer at ${width}px`
        await page.click('Create Room', false)
        current = `title-screen host connects at ${width}px`
        await page.visible('Connected to lobby server')
        await page.fill('Display Name', 'Chapter Host')
        await page.click('Create Room', false)
        await page.visible('Copy Room Code')
        await page.click('Leave Room', false)
        await page.visible('Play Solo')
        current = `neighbourhood wardrobe at ${width}px`
        await page.click('Close', false)
        await page.click('Explore Neighbourhood', false)
        await page.click('Confirm character', false)
        await page.click('Skip tutorial', false)
        await page.click('Menu', false)
        await page.click('Guardian Shop', false)
        await page.click('Preview Trail Satchel')
        await page.eventually(() => page.evaluate('document.querySelector("[aria-label=\'Preview Trail Satchel\']")?.getAttribute("aria-pressed") === "true"'), 'selected satchel preview')
        assert(await page.evaluate('document.querySelector(".guardian-shop").scrollWidth <= innerWidth'))
        await page.click('Wardrobe')
        await page.visible('Headwear · Default appearance')
        results.push({ pickerViewport: width, shopAndWardrobe: true })
        await page.close()
      }
      continue
    }
    if (group === 'solo-resume') {
      assert(persistentSolo, 'Provide the persistent profile directory used by the solo run.')
      const { verifyPersistedWardrobe } = await import('./soloBrowser')
      current = 'solo wardrobe after restarting Chrome'
      results.push(await verifyPersistedWardrobe(await openPage()))
      continue
    }
    if (group === 'solo') {
      const { verifySolo } = await import('./soloBrowser')
      results.push(await verifySolo(await openPage(), phase => { current = 'solo ' + phase }))
      continue
    }
    const size = Number(group)
    assert([2, 3, 4].includes(size), 'Use browser group sizes 2, 3 or 4.')
    await run(size)
  }
  console.log(JSON.stringify({ results, ...telemetry.finish() }))
} catch (error) {
  console.error('Browser verification stopped at', current, String(error))
  console.log(JSON.stringify({ results, ...telemetry.finish() }))
  process.exitCode = 1
} finally {
  if (bus?.readyState === WebSocket.OPEN) {
    try { await cdp('Browser.close') } catch { /* Chromium may have already exited. */ }
    bus.close()
  }
  if (chromium.exitCode === null) {
    await Promise.race([once(chromium, 'exit').catch(() => {}), sleep(3000)])
    if (chromium.exitCode === null) chromium.kill()
  }
  for (const socket of server.clients) socket.terminate()
  server.close()
}
