import { MemoryStore } from './memory'
import { chapterRecoverySetting } from './recovery'
import { classroomRateSettings, issueFacilitator, resultRetentionDays } from './classroomModel'
import { classroomSecretPattern } from '../../../src/multiplayer/classroom'
import { replace } from './model'
import { openLocalLobby } from './localServer'

const origins = new Set((process.env.LOCAL_LOBBY_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173').split(','))
const fixture = process.env.LOCAL_CHAPTER_FIXTURE || undefined
if (fixture !== undefined && fixture !== 'clarification' && fixture !== 'clarification-overtime') throw new Error('Unknown local chapter fixture.')
const store = new MemoryStore()
for (const secret of (process.env.LOCAL_FACILITATOR_TOKENS ?? '').split(',').filter(Boolean)) {
  if (!classroomSecretPattern.test(secret)) throw new Error('Each local facilitator token must be a 32-byte base64url secret.')
  const { grant } = issueFacilitator(Date.now() + 3 * 60 * 60_000, [], secret)
  if (!await store.commit([replace(undefined, grant)])) throw new Error('Duplicate local facilitator token.')
}
const server = openLocalLobby({
  store, origins, fixture, port: Number(process.env.LOCAL_LOBBY_PORT ?? 8787),
  recoveryMs: chapterRecoverySetting(process.env.CHAPTER_RECOVERY_SECONDS),
  rates: classroomRateSettings(process.env.CLASSROOM_RATES),
  audit: (event, fields) => console.info(JSON.stringify({ event, ...fields })),
  retentionDays: resultRetentionDays(process.env.ASSESSMENT_RETENTION_DAYS),
})
const cleanup = setInterval(() => {
  const removed = store.sweepExpired()
  if (Object.keys(removed).length) console.info(JSON.stringify({ event: 'local.ttl.swept', at: Date.now(), removed }))
}, 30_000).unref()
server.on('close', () => clearInterval(cleanup))
server.on('listening', () => {
  console.log(`Local-only lobby server on ws://127.0.0.1:${(server.address() as { port: number }).port}`)
})
