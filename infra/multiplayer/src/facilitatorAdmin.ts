import { classroomIdPattern, classroomSecretPattern } from '../../../src/multiplayer/classroom'
import { classroomKey, facilitatorKey, issueFacilitator } from './classroomModel'
import { DynamoStore } from './dynamo'
import { replace } from './model'
import { readResultIndex } from './assessmentRecords'
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'

const table = process.env.ROOM_TABLE
const [action, ...args] = process.argv.slice(2)
const secureFile = process.env.SHIELDQUEST_FACILITATOR_FILE
if (!table) throw new Error('Set ROOM_TABLE to the deployed LobbyTableName.')
const store = new DynamoStore(table)

if (action === 'issue') {
  const [duration, ...scopes] = args
  const hours = Number(duration)
  if (!secureFile || !Number.isInteger(hours) || hours < 1 || hours > 24 || scopes.length > 32 ||
    new Set(scopes).size !== scopes.length || scopes.some(id => !classroomIdPattern.test(id))) {
    throw new Error('Set SHIELDQUEST_FACILITATOR_FILE to a new file in a private directory, then run facilitator issue <hours 1-24> [classroom IDs to share].')
  }
  const classrooms = await Promise.all(scopes.map(async id => {
    const result = await store.get(classroomKey(id))
    if (result?.kind === 'classroom' && result.expiresAt > Date.now()) return { id, name: result.name }
    const retained = await readResultIndex(store, id, Date.now())
    if (!retained) throw new Error('A requested classroom is unavailable.')
    return { id, name: retained.name }
  }))
  const { secret, grant } = issueFacilitator(Date.now() + hours * 60 * 60_000, classrooms)
  writeFileSync(secureFile, secret + '\n', { flag: 'wx', mode: 0o600 })
  const saved = await store.commit([replace(undefined, grant)])
  if (!saved) {
    unlinkSync(secureFile)
    throw new Error('Credential allocation did not commit.')
  }
  console.log('Facilitator credential issued in the private output file.')
} else if (action === 'revoke' && args.length === 0) {
  const secret = secureFile ? readFileSync(secureFile, 'utf8').trim() : undefined
  if (!secret || !classroomSecretPattern.test(secret)) throw new Error('Use SHIELDQUEST_FACILITATOR_FILE to supply the private credential file.')
  const grant = await store.get(facilitatorKey(secret))
  if (grant?.kind !== 'facilitator' || grant.revokedAt !== undefined) throw new Error('No active matching credential.')
  if (!await store.commit([replace(grant, { ...grant, revokedAt: Date.now() })])) throw new Error('Credential changed. Try again.')
  console.log('Facilitator credential revoked.')
} else throw new Error('Usage: facilitator issue <hours> [classroom IDs] or facilitator revoke')
