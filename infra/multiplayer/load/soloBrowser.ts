import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { minimartMystery as chapter } from '../../../src/chapters/minimartMystery'
import type { ChapterCompletion } from '../../../src/chapters/completion'
import { isCutsceneCue } from '../../../src/chapters/cutscene'
import { challengeTasks, type ChapterChallenge } from '../../../src/chapters/shield'
import type { Point } from '../../../src/state/saveGame'
import { plannedPath } from './gameplay'
import { distance, witnessHotspot } from '../src/worldGeometry'

type BrowserPage = {
  click(label: string): Promise<void>
  visible(text: string): Promise<unknown>
  evaluate(code: string): Promise<any>
  send(method: string, params?: object): Promise<unknown>
  eventually<T>(check: () => Promise<T>, name: string): Promise<NonNullable<T>>
  close(): Promise<unknown>
}

const [spot, hold, influence, ripple, lead, defend] = chapter.shield.challenges
const records = chapter.investigation.evidence.filter(item => item.location === 'Minimart')
const cashier = { ...witnessHotspot('cashier')!, prompt: 'Talk to the cashier' }
const jun = { ...witnessHotspot('jun')!, prompt: 'Talk to Jun' }

export async function verifySolo(page: BrowserPage, status: (phase: string) => void) {
  const { click, visible, evaluate, eventually } = page
  const clickWithin = (selector: string, label: string) => eventually(() => evaluate(`(() => {
    const button = Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(node =>
      !node.disabled && node.getClientRects().length && node.textContent.trim() === ${JSON.stringify(label)});
    if (!button) return false;
    button.click();
    return true;
  })()`), label)
  async function begin() {
    const opening = chapter.cutscenes[0]
    const skip = await evaluate("Array.from(document.querySelectorAll('button')).some(b => b.textContent === 'Skip Opening')")
    if (skip) await click('Skip Opening')
    else for (const _ of opening.actions.filter(isCutsceneCue)) await click('Continue')
    await visible('Investigate Sunshine Minimart')
    // Read coordinates from the same checkpoint event the normal save uses. Movement is sent through the joystick port.
    await eventually(() => evaluate(`(() => {
      const element = document.querySelector('.game-canvas');
      if (!element?.querySelector('canvas')) return false;
      const key = Object.keys(element).find(key => key.startsWith('__reactFiber$'));
      let node = element[key];
      while (node && !node.memoizedProps?.launch) node = node.return;
      if (!node) return false;
      const bridge = node.memoizedProps.launch.bridge;
      window.soloMovement = { bridge, position: node.memoizedProps.launch.position };
      bridge.on('checkpoint', ({position}) => { window.soloMovement.position = position; });
      return true;
    })()`), 'chapter movement port')
  }
  async function moveTo(target: { at: Point; radius: number; prompt: string }) {
    const position = () => evaluate('window.soloMovement.position') as Promise<Point>
    const exists = () => evaluate(`document.querySelector('.interact')?.getAttribute('aria-label') === ${JSON.stringify(target.prompt)}`)
    const walk = async (point: Point) => {
      await evaluate(`new Promise(resolve => {
        const {bridge, position} = window.soloMovement;
        const dx = ${point.x} - position.x, dy = ${point.y} - position.y;
        const x = (dx - dy) * 2, y = dx + dy, norm = Math.hypot(x,y) || 1;
        bridge.emit('direction', {x: x / norm * 0.42, y: y / norm * 0.42});
        setTimeout(() => {
          bridge.emit('direction', {x: 0, y: 0});
          setTimeout(() => resolve(true), 40);
        }, Math.min(95, Math.max(16, Math.hypot(dx,dy) * 255)));
      })`)
    }
    for (let attempt = 0; attempt < 6 && !await exists(); attempt++) {
      const path = plannedPath(await position(), 'Minimart', target.at, target.radius - .09, point =>
        [...records, cashier, jun].every(neighbour => neighbour.prompt === target.prompt ||
          distance(point, neighbour.at) > neighbour.radius || distance(point, target.at) + .12 < distance(point, neighbour.at)))
      for (const point of path) {
        for (let pulse = 0; pulse < 4 && distance(await position(), point) > .09; pulse++) await walk(point)
        if (await exists()) break
      }
    }
    await click(target.prompt)
  }
  async function activity(definition: ChapterChallenge, encountered = false) {
    if (!encountered) {
      await click('Notebook')
      await click('SHIELD')
      await click(definition.title)
    }
    for (const [index, task] of challengeTasks(definition, records.map(record => record.id)).entries()) {
      const choice = task.choices.find(choice => choice.id === task.correct)!
      if (definition.kind !== 'encounter') {
        await eventually(() => evaluate(`(() => {
          const slot = document.querySelectorAll('dialog[open] .chapter-shield-task .ripple-slot')[${index}];
          if (slot?.querySelector('strong')?.textContent !== ${JSON.stringify(task.prompt)}) return false;
          slot.click();
          return true;
        })()`), task.prompt)
      }
      const scope = `dialog[open] [role="group"][aria-label=${JSON.stringify(task.prompt)}] button`
      await clickWithin(scope, choice.text)
    }
    await click('Submit response')
    if (definition.kind !== 'report') await click('Continue investigation')
  }
  async function playReport() {
    for (const id of ['stock', 'display', 'sales', 'incident']) {
      status('discovery ' + id)
      await moveTo(records.find(record => record.id === id)!)
      await click('Done')
    }
    status('SHIELD evidence sort')
    await activity(spot)
    status('Jun and shopkeeper interviews')
    await moveTo(jun)
    await activity(hold, true)
    await moveTo(jun)
    for (const question of chapter.investigation.witnesses[1].questions) await click(question.text)
    await click('Finish Interview')
    await moveTo(cashier)
    await click(chapter.investigation.witnesses[0].questions[1].text)
    await click('Finish Interview')
    status('source clarification')
    await activity(influence)
    for (const _ of chapter.cutscenes[1].actions.filter(isCutsceneCue)) await click('Continue')
    status('timeline')
    await click('Notebook')
    await click('Timeline')
    for (const [index, id] of chapter.investigation.timeline.acceptedOrders[0].entries()) {
      const title = chapter.investigation.timeline.cards.find(card => card.id === id)!.title
      const order: string[] = await evaluate("Array.from(document.querySelectorAll('.case-timeline button')).map(b => b.children[1].textContent)")
      if (order[index] === title) continue
      await clickWithin('.case-timeline button > span:nth-child(2)', title)
      await clickWithin('.case-timeline button > span:nth-child(2)', order[index])
    }
    await click('Check Order')
    await visible('The sources support this order.')
    await click('Close')
    status('consequences')
    await activity(ripple)
    status('conversation')
    await moveTo(jun)
    await activity(lead, true)
    status('evidence board and report')
    await click('Notebook')
    await click('Evidence Board')
    const name = (id: string) => records.find(record => record.id === id)!.name
    for (const id of chapter.investigation.board.requiredEvidence) await click(name(id))
    for (const [left, right] of chapter.investigation.board.requiredLinks) {
      await click('Link ' + name(left))
      await click('Link ' + name(right))
    }
    for (const [index, claim] of chapter.investigation.board.claims.entries()) {
      await clickWithin(`dialog[open] .board-claim:nth-of-type(${index + 1}) button`, claim.verdict === 'supported' ? 'Supported' : 'Unproven')
    }
    await click('Review Findings')
    await visible('Preliminary finding recorded')
    await click('Close')
    await activity(defend)
  }
  const completionHistory = () => evaluate(`Object.keys(localStorage).filter(key => key.startsWith('shieldquest.chapter-completion.v1:'))
    .map(key => JSON.parse(localStorage.getItem(key)))`) as Promise<ChapterCompletion[]>

  status('new game')
  await click('Start new game')
  await click('Confirm character')
  await click('Skip tutorial')
  await click('Menu')
  await click('Story Chapters')
  await visible('Coming soon')
  assert.equal(await evaluate("Array.from(document.querySelectorAll('button')).some(button => button.textContent.trim() === 'Chapter 2')"), false)
  await click('Chapter 1 — The Minimart Mystery')
  await click('Play Solo')
  await begin()
  await playReport()
  status('first ending')
  assert.equal(await evaluate("Array.from(document.querySelectorAll('button')).some(b => b.textContent === 'Skip Ending')"), false)
  for (const [index] of chapter.cutscenes[2].actions.filter(isCutsceneCue).entries()) {
    if (index >= 2) {
      await click('Continue')
      continue
    }
    await eventually(() => evaluate("document.activeElement?.matches('.cutscene-dialogue button') && document.activeElement.textContent === 'Continue'"), 'focused ending dialogue')
    const key = index === 0 ? { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
      : { key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
  }
  await visible('Mission complete')
  await eventually(() => evaluate("document.activeElement?.id === 'chapter-finale-title'"), 'focused completion heading')
  await visible('+200 XP · +80 coins')
  await visible('320 Guardian Coins in your balance')
  const [first] = await completionHistory()
  assert.equal(first.shieldActivities, 6)
  assert.equal(first.completedAt >= first.report.filedAt, true)
  status('solo purchase and equipment')
  await click('Return to Neighbourhood')
  await visible('SUNSHINE ESTATE')
  await click('Menu')
  await click('Guardian Shop')
  await click('Preview Neighbourhood Cap')
  await click('Buy for 40 coins')
  await click('Confirm purchase')
  await visible('280 Guardian Coins')
  await click('Wardrobe')
  await click('Preview Neighbourhood Cap')
  await click('Equip item')
  await visible('Headwear · Neighbourhood Cap')
  await click('Close')
  await click('Close')
  const capOnCanvas = () => evaluate(`(() => {
    const canvas = document.querySelector('.game-canvas canvas');
    const data = canvas?.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
    if (!data) return false;
    for (let i = 0; i < data.length; i += 4) if (data[i] === 40 && data[i+1] === 120 && data[i+2] === 109) return true;
    return false;
  })()`)
  await eventually(capOnCanvas, 'equipped cap on neighbourhood canvas')
  await page.send('Page.reload')
  await click('Continue')
  await eventually(capOnCanvas, 'persisted cap on neighbourhood canvas')
  await click('Menu')
  await click('Guardian Profile')
  await visible('200 total XP')
  await visible('280 Guardian Coins')
  await click('Cosmetic Wardrobe')
  await visible('Headwear · Neighbourhood Cap')
  await click('Preview Neighbourhood Cap')
  await click('Unequip item')
  await visible('Headwear · Default appearance')
  await click('Preview Neighbourhood Cap')
  await click('Equip item')
  await visible('Headwear · Neighbourhood Cap')
  await click('Close')
  await click('Story Chapters')
  await visible('Completed · Replay available')
  await click('Chapter 1 — The Minimart Mystery')
  await click('Play Solo')
  await begin()
  await click('Notebook')
  await click('SHIELD')
  await visible('Previous solo assessments')
  await click('Close')
  await playReport()
  status('replay ending')
  await click('Skip Ending')
  await visible('Mission complete')
  await visible('+50 XP · +20 coins')
  await visible('Level up! Neighbourhood Scout')
  await visible('300 Guardian Coins in your balance')
  const history = await completionHistory()
  assert.equal(history.length, 2)
  assert.notEqual(history[0].runId, history[1].runId)
  await click('Return to Neighbourhood')
  await visible('SUNSHINE ESTATE')
  await page.close()
  return { players: 1, completed: true, replayCompleted: true, priorAssessments: true, elapsedMs: first.elapsedMs,
    xp: 250, coins: 300, persistentProfile: true, cosmeticPersisted: true }
}

export async function verifyPersistedWardrobe(page: BrowserPage) {
  await page.click('Continue')
  await page.click('Menu')
  await page.click('Guardian Profile')
  await page.visible('250 total XP')
  await page.visible('300 Guardian Coins')
  await page.click('Cosmetic Wardrobe')
  await page.visible('Headwear · Neighbourhood Cap')
  await page.click('Preview Neighbourhood Cap')
  await page.visible('Equipped')
  await page.close()
  return { browserRestart: true, retainedItem: 'neighbourhood-cap', balance: 300 }
}
