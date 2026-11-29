import { AsyncLocalStorage } from 'node:async_hooks'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { MemoryStore } from '../src/memory'
import type { Mutation } from '../src/model'

type Bucket = { count: number; bytes: number; maximum: number; units32KiB: number }
type Database = { reads: number; writes: number; checks: number; counterWrites: number; transactions: number;
  failed: number; readUnits: number; writeUnits: number; retryAttempts: number }
const db = (): Database => ({ reads: 0, writes: 0, checks: 0, counterWrites: 0, transactions: 0,
  failed: 0, readUnits: 0, writeUnits: 0, retryAttempts: 0 })
export const frameType = (frame: string) => {
  try { return (JSON.parse(frame) as { type?: string }).type ?? 'INVALID' } catch { return 'INVALID' }
}
export function percentile(values: number[], quantile: number) {
  if (!values.length) return null
  const sorted = values.toSorted((a, b) => a - b)
  return Number(sorted[Math.max(0, Math.ceil(sorted.length * quantile) - 1)].toFixed(2))
}
export const latencyStats = (samples: number[]) => ({ samples: samples.length, p50: percentile(samples, .5),
  p95: percentile(samples, .95), p99: percentile(samples, .99) })

export class LoadTelemetry {
  readonly context = new AsyncLocalStorage<{ category: string; attempts: number }>()
  readonly frameCounts = new Map<string, Bucket>()
  readonly database = new Map<string, Database>()
  readonly largestItem = new Map<string, number>()
  readonly latencies = new Map<string, number[]>()
  readonly expected: Record<string, number> = {}
  readonly unexpected: Record<string, number> = {}
  readonly operations: Record<string, number> = {}
  readonly peaks = { rss: 0, heapUsed: 0 }
  private readonly loop = monitorEventLoopDelay({ resolution: 20 })
  private readonly start = performance.now()
  private readonly cpu = process.cpuUsage()
  private readonly sampling = setInterval(() => this.sample(), 250).unref()
  private samplingAt = this.start
  private secondIn = 0
  private secondOut = 0
  private peakIn = 0
  private peakOut = 0

  constructor() { this.loop.enable() }

  private sample() {
    const { rss, heapUsed } = process.memoryUsage()
    this.peaks.rss = Math.max(this.peaks.rss, rss)
    this.peaks.heapUsed = Math.max(this.peaks.heapUsed, heapUsed)
    const time = performance.now()
    if (time - this.samplingAt >= 1000) {
      this.peakIn = Math.max(this.peakIn, Math.round(this.secondIn * 1000 / (time - this.samplingAt)))
      this.peakOut = Math.max(this.peakOut, Math.round(this.secondOut * 1000 / (time - this.samplingAt)))
      this.secondIn = this.secondOut = 0
      this.samplingAt = time
    }
  }

  track(direction: 'incoming' | 'outgoing', bytes: number, type: string) {
    const source = this.context.getStore()?.category
    const category = source ?? (type === 'CHAPTER_MOVE' || type === 'CHAPTER_MOTION' ? 'movement'
      : type.startsWith('FACILITATOR_') ? 'facilitator' : 'control')
    for (const key of [`${direction}:${category}`, `${direction}:${type}`]) {
      const bucket = this.frameCounts.get(key) ?? { count: 0, bytes: 0, maximum: 0, units32KiB: 0 }
      bucket.count++
      bucket.bytes += bytes
      bucket.maximum = Math.max(bucket.maximum, bytes)
      bucket.units32KiB += Math.max(1, Math.ceil(bytes / 32768))
      this.frameCounts.set(key, bucket)
    }
    if (direction === 'incoming') this.secondIn++
    else this.secondOut++
  }

  handle = (frame: string, run: () => Promise<void>) => {
    const type = frameType(frame)
    const category = type === 'CHAPTER_MOVE' ? 'movement' : type.startsWith('FACILITATOR_') ? 'facilitator' : 'control'
    return this.context.run({ category, attempts: 0 }, () => {
      this.track('incoming', Buffer.byteLength(frame), type)
      return run()
    })
  }

  db() {
    const category = this.context.getStore()?.category ?? 'connection/setup'
    if (!this.database.has(category)) this.database.set(category, db())
    return this.database.get(category)!
  }

  observation(category: string, ms: number) {
    if (!this.latencies.has(category)) this.latencies.set(category, [])
    this.latencies.get(category)!.push(ms)
  }

  count(key: string, amount = 1) { this.operations[key] = (this.operations[key] ?? 0) + amount }

  rejection(code: string, expected: boolean) {
    const target = expected ? this.expected : this.unexpected
    target[code] = (target[code] ?? 0) + 1
  }

  finish() {
    clearInterval(this.sampling)
    this.sample()
    this.loop.disable()
    const seconds = (performance.now() - this.start) / 1000
    const cpu = process.cpuUsage(this.cpu)
    return { seconds: Number(seconds.toFixed(2)), operations: this.operations, expected: this.expected, unexpected: this.unexpected,
      latencyMs: Object.fromEntries([...this.latencies].map(([name, samples]) => [name, latencyStats(samples)])),
      frames: Object.fromEntries([...this.frameCounts].map(([key, value]) => [key,
        { ...value, average: Math.round(value.bytes / value.count), averagePerSecond: Number((value.count / seconds).toFixed(2)) }])),
      database: Object.fromEntries(this.database), largestSerialisedItem: Object.fromEntries(this.largestItem),
      process: { ...this.peaks, cpuSeconds: Number(((cpu.user + cpu.system) / 1e6).toFixed(2)), eventLoopP95Ms: Number((this.loop.percentile(95) / 1e6).toFixed(2)),
        peakIncomingPerSecond: this.peakIn, peakOutgoingPerSecond: this.peakOut } }
  }
}

const size = (value: unknown) => value ? Buffer.byteLength(JSON.stringify(value)) : 0
export class LoadStore extends MemoryStore {
  constructor(private readonly telemetry: LoadTelemetry) { super() }

  override async get(pk: string) {
    const row = await super.get(pk)
    const stats = this.telemetry.db()
    stats.reads++
    stats.readUnits += Math.max(1, Math.ceil(size(row) / 4096))
    return row
  }

  override async commit(items: Mutation[]) {
    const stats = this.telemetry.db()
    const context = this.telemetry.context.getStore()
    if (context && ++context.attempts > 1) stats.retryAttempts++
    stats.transactions++
    const started = performance.now()
    const accepted = await super.commit(items)
    const rewardRows = items.filter(item => item.after?.kind === 'guardian-reward').length
    const purchaseRows = items.filter(item => item.after?.kind === 'guardian-purchase').length
    if (accepted && rewardRows) {
      this.telemetry.count('rewardGrants', rewardRows)
      this.telemetry.observation('rewardCommit', performance.now() - started)
    }
    if (accepted && purchaseRows) {
      this.telemetry.count('purchaseGrants', purchaseRows)
      this.telemetry.observation('purchaseCommit', performance.now() - started)
    }
    if (!accepted) stats.failed++
    for (const mutation of items) {
      if (mutation.check) {
        stats.checks++
        stats.readUnits += 2 * Math.max(1, Math.ceil(size(mutation.before) / 4096))
      } else if (mutation.after) {
        stats.writes++
        stats.writeUnits += 2 * Math.max(1, Math.ceil(Math.max(size(mutation.after), size(mutation.before)) / 1024))
        if (accepted) {
          const kind = mutation.after.kind
          const largest = this.telemetry.largestItem.get(kind) ?? 0
          this.telemetry.largestItem.set(kind, Math.max(largest, size(mutation.after)))
        }
      }
    }
    return accepted
  }

  override async allow(key: string, now: number, limit: number) {
    const stats = this.telemetry.db()
    stats.counterWrites++
    stats.writeUnits++
    return super.allow(key, now, limit)
  }
}
