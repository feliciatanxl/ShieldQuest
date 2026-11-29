import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { viewedCutscene } from '../../../src/chapters/cutscene'
import { minimartOpening } from '../../../src/chapters/minimartOpening'
import { presets } from '../../../src/state/avatar'
import { scoreHold } from '../../../src/state/holdBeforeActing'
import { canStartSpot, scoreSpot, spotItems } from '../../../src/state/spotTheRisk'
import { clueIds } from '../../../src/state/investigation'

test('viewed-cutscene revisions are stored independently of legacy saves and SHIELD results', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
  })
  try {
    const server = await createServer({
      root: fileURLToPath(new URL('../../../', import.meta.url)), configFile: false,
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { middlewareMode: true, hmr: false, watch: null },
    })
    try {
      const { newSave, readSave, SAVE_KEY } = await server.ssrLoadModule('/src/state/saveGame.ts') as typeof import('../../../src/state/saveGame')
      const base = newSave(presets[0].avatar)
      const result = scoreHold('B', '2026-10-01T00:00:00Z')
      const spot = scoreSpot(spotItems.map(item => ({ itemId: item.id, answer: item.correctResponse })), result.submittedAt)
      assert.equal(spot?.passed, true)
      for (const version of [1, 2, 3]) {
        values.set(SAVE_KEY, JSON.stringify({ ...base, version, coins: 345,
          investigation: { ...base.investigation, clues: clueIds }, shield: { H: result, S: spot } }))
        const original = values.get(SAVE_KEY)
        const playback = { ...minimartOpening, revision: version }
        assert.equal(viewedCutscene('minimart-mystery', playback), false)
        assert.equal(viewedCutscene('minimart-mystery', playback, true), true)
        assert.equal(viewedCutscene('minimart-mystery', playback), true)
        assert.equal(values.get(SAVE_KEY), original)
        const restored = readSave()
        assert.equal(restored?.version, 3)
        assert.equal(restored?.coins, 345)
        assert.deepEqual(restored?.avatar, base.avatar)
        if (version === 3) {
          assert.ok(restored)
          assert.deepEqual(restored.shield.H, result)
          assert.deepEqual(restored.shield.S, spot)
          assert.equal(canStartSpot(restored.investigation), true)
        }
      }
    } finally {
      await server.close()
    }
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
