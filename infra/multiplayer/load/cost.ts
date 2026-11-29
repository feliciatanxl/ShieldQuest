import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { metrics: { type: 'string' }, config: { type: 'string' }, purchases: { type: 'string' } } })
if (!values.metrics || !values.config) throw new Error('Usage: npm run cost -- --metrics <scenario-C.json> --config <pricing.json> [--purchases <purchase.json>]')
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const measurement = read(values.metrics)
const config = read(values.config)
const purchase = values.purchases && read(values.purchases)
if (values.purchases && (!purchase.purchaseRecovered || purchase.committedPurchases !== 1))
  throw new Error('Provide a successful focused purchase measurement.')
if (measurement.expectedStudents !== 40 || measurement.settings.classrooms !== 1 || !measurement.targets.roomsCompleted) {
  throw new Error('Provide a completed one-classroom, 40-participant measurement.')
}
if (config.region !== 'ap-southeast-1') throw new Error('Fill the Singapore rate sheet, or update the model with the intended deployment region.')
const inputs = config.assumptions as Record<string, number>
const rates = config.usdPerUnit as Record<string, number | null>
function input(key: string, fallback?: number) {
  const value = inputs[key] ?? fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('Invalid assumption: ' + key)
  return value
}
const gigabyte = 1e9
const outgoing = (type: string, metric: string) => measurement.frames['outgoing:' + type]?.[metric] ?? 0
const incoming = (type: string, metric: string) => measurement.frames['incoming:' + type]?.[metric] ?? 0
const database = Object.values(measurement.database) as { readUnits: number; writeUnits: number }[]
const sizes = measurement.largestSerialisedItem as Record<string, number>
const purchaseSizes = (purchase?.largestSerialisedItem ?? {}) as Record<string, number>
const count = measurement.operations.connectionOpened as number
const sessionMinutes = input('connectedMinutesPerStudent')
const dataDays = input('resultRetentionDays')
const movementCalls = incoming('movement', 'count')
const controlCalls = incoming('control', 'count') + incoming('facilitator', 'count')
const connectionCalls = count * 2 + (measurement.operations.connectionFailed ?? 0)
const invocations = movementCalls + controlCalls + connectionCalls
const resultStorage = 40 * (sizes['individual-result'] ?? 0) + 10 * (sizes['team-result'] ?? 0) + (sizes['result-index'] ?? 0)
const transientStorage = 40 * ((sizes.session ?? 0) + (sizes.binding ?? 0) + (sizes.motion ?? 0)) +
  10 * (sizes.room ?? 0) + count * (sizes['classroom-gate'] ?? 0) + (sizes.classroom ?? 0) + (sizes['classroom-code'] ?? 0)
const classroomProgression = 40 * ((sizes['guardian-profile'] ?? 0) + (sizes['guardian-reward'] ?? 0))
const lagDays = input('ttlDeletionLagDays', 0)
const ordinaryPurchases = input('ordinaryPurchasesPerMonth', 0)
const persistentBytes = input('ordinaryProfilesRetained', 0) * Math.max(sizes['guardian-profile'] ?? 0, purchaseSizes['guardian-profile'] ?? 0) +
  input('ordinaryRewardReceiptsRetained', 0) * (sizes['guardian-reward'] ?? 0) +
  input('ordinaryPurchaseReceiptsRetained', 0) * (purchaseSizes['guardian-purchase'] ?? 0)
if ((ordinaryPurchases || input('ordinaryPurchaseReceiptsRetained', 0)) && !purchase)
  throw new Error('Use --purchases with the latest focused run for ordinary purchase assumptions.')
const purchaseReads = 6 // Four strongly consistent gets plus one transactional session condition check.
const purchaseWrites = (2 * Math.ceil((purchaseSizes['guardian-profile'] ?? 0) / 1024)) +
  (2 * Math.ceil((purchaseSizes['guardian-purchase'] ?? 0) / 1024)) + 1 // Message rate counter.
const logBytes = invocations * input('gatewayLogBytesPerInvocation') + input('applicationLogBytesPerSession')
const units: Record<string, number> = {
  websocketMessagesMillion: ['movement', 'control', 'facilitator'].reduce((sum, type) =>
    sum + incoming(type, 'units32KiB') + outgoing(type, 'units32KiB'), 0) / 1_000_000,
  websocketConnectionMinutesMillion: (40 * sessionMinutes + input('facilitatorMinutes') + Math.max(0, count - 41)) / 1_000_000,
  lambdaRequestsMillion: invocations / 1_000_000,
  lambdaGBSeconds: input('lambdaMemoryGB') * (movementCalls * Math.ceil(input('movementMeanBilledMs')) +
    controlCalls * Math.ceil(input('controlMeanBilledMs')) + connectionCalls * Math.ceil(input('connectionMeanBilledMs'))) / 1000,
  dynamodbReadUnitsMillion: database.reduce((sum, part) => sum + part.readUnits, 0) / 1_000_000,
  dynamodbWriteUnitsMillion: database.reduce((sum, part) => sum + part.writeUnits, 0) / 1_000_000,
  dynamodbStorageGBMonth: (resultStorage * (dataDays + lagDays) / 30 +
    (transientStorage + classroomProgression) * (input('transientRetentionHours') / 24 + lagDays) / 30) / gigabyte,
  cloudwatchIngestGB: logBytes / gigabyte,
  cloudwatchStorageGBMonth: logBytes * input('logStorageFraction') * input('logRetentionDays') / (gigabyte * 30),
  internetTransferOutGB: ['movement', 'control', 'facilitator'].reduce((sum, type) => sum + outgoing(type, 'bytes'), 0) / gigabyte,
  frontendTransferGB: input('frontendTransferGBPerSession'),
  frontendBuildMinutes: input('frontendBuildMinutesPerSession'),
  frontendStorageGBMonth: input('frontendStorageGBMonthPerSession'),
}
const monthly: Record<string, number> = {
  frontendBuildMinutes: input('frontendBuildMinutesPerMonth', 0),
  frontendStorageGBMonth: input('frontendStorageGBPerMonth', 0),
  dynamodbStorageGBMonth: persistentBytes / gigabyte,
  dynamodbReadUnitsMillion: ordinaryPurchases * purchaseReads / 1_000_000,
  dynamodbWriteUnitsMillion: ordinaryPurchases * purchaseWrites / 1_000_000,
  websocketMessagesMillion: ordinaryPurchases * 2 / 1_000_000,
  lambdaRequestsMillion: ordinaryPurchases / 1_000_000,
  lambdaGBSeconds: ordinaryPurchases * input('lambdaMemoryGB') * input('controlMeanBilledMs') / 1000,
  cloudwatchIngestGB: ordinaryPurchases * (input('gatewayLogBytesPerInvocation') + 110) / gigabyte,
  cloudwatchStorageGBMonth: ordinaryPurchases * (input('gatewayLogBytesPerInvocation') + 110) *
    input('logStorageFraction') * input('logRetentionDays') / (30 * gigabyte),
  internetTransferOutGB: ordinaryPurchases * input('ordinaryPurchaseResponseBytes', 1400) / gigabyte,
}
const estimates = [1, 5, 20, 100].map(sessions => {
  const rows = Object.fromEntries(Object.entries(units).map(([key, value]) => {
    const rate = rates[key]
    if (rate !== undefined && rate !== null && (typeof rate !== 'number' || rate < 0 || !Number.isFinite(rate))) throw new Error('Invalid unit price: ' + key)
    const usage = value * sessions + (monthly[key] ?? 0)
    return [key, { usage, usd: rate == null ? null : usage * rate }]
  }))
  const missingRates = Object.entries(rows).filter(([, row]) => row.usd === null && row.usage > 0).map(([key]) => key)
  return { sessions, rows, missingRates, totalUSD: missingRates.length ? null : Object.values(rows).reduce((sum, row) => sum + (row.usd ?? 0), 0) }
})
console.log(JSON.stringify({ region: config.region, currency: 'USD', priceListChecked: config.priceListChecked,
  measurement: measurement.settings, assumptions: inputs, estimates }, null, 2))
