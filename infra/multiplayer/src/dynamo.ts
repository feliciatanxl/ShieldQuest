import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { BatchGetCommand, DynamoDBDocumentClient, GetCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import { setTimeout as delay } from 'node:timers/promises'
import type { ReportRow } from './assessmentRecords'
import type { Entity, Mutation, Room, Store } from './model'

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
})
const operationalPaths = [
  'pk', 'kind', 'id', 'classroom', 'status', 'expiresAt', 'members', 'departed', 'chapterId',
  'chapter.status', 'chapter.recoveryMs', 'chapter.clock', 'chapter.progress.clock', 'chapter.progress.completed',
  'chapter.cutscene', 'chapter.investigation.completedObjectiveIds', 'chapter.team.completed', 'chapter.team.report.filedAt',
  'chapter.team.activity.id', 'chapter.team.activity.phase', 'chapter.team.activity.owners', 'chapter.team.activity.shared',
  'chapter.team.activity.placements',
]
const resultProjection = [
  'pk', 'kind', 'classroomId', 'participantId', 'roomId', 'runId', 'chapterId', 'chapterRevision', 'assessmentRevision',
  'mode', 'stage', 'startedAt', 'attempts', 'practiceAttempts', 'difficulty', 'missionStartedAt', 'completedAt', 'initialCount',
  'finalCount', 'elapsedMs', 'limitMs', 'completedActivities', 'reportFiled', 'disconnects', 'reconnects', 'handoffs',
]

function projection(paths: string[]) {
  const names = [...new Set(paths.flatMap(path => path.split('.')))]
  return { ProjectionExpression: paths.map(path => path.split('.').map(key => '#a' + names.indexOf(key)).join('.')).join(', '),
    ExpressionAttributeNames: Object.fromEntries(names.map((name, index) => ['#a' + index, name])) }
}

export class DynamoStore implements Store {
  constructor(private readonly tableName: string) {}

  async get(pk: string) {
    const response = await client.send(new GetCommand({ TableName: this.tableName, Key: { pk }, ConsistentRead: true }))
    return response.Item as Entity | undefined
  }

  async getReportRows(keys: string[]) {
    let request = { [this.tableName]: { Keys: keys.map(pk => ({ pk })), ConsistentRead: true, ...projection(resultProjection) } }
    const rows: ReportRow[] = []
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await client.send(new BatchGetCommand({ RequestItems: request }))
      rows.push(...(result.Responses?.[this.tableName] ?? []) as ReportRow[])
      const pending = result.UnprocessedKeys?.[this.tableName]?.Keys as { pk: string }[] | undefined
      if (!pending?.length) return rows
      request = { [this.tableName]: { ...request[this.tableName], Keys: pending } }
      await delay(20 * 2 ** attempt)
    }
    throw new Error('Incomplete classroom results read.')
  }

  async getOperationalRoom(pk: string, detail = false) {
    const response = await client.send(new GetCommand({ TableName: this.tableName, Key: { pk }, ConsistentRead: true,
      ...projection(operationalPaths),
    }))
    const room = response.Item as Room | undefined
    if (!detail || room?.chapter?.status !== 'loading' || !room.members.length) return room
    const paths = room.members.map(member => `chapter.seats.${member.id}.readyConnection`)
    const seats = await client.send(new GetCommand({ TableName: this.tableName, Key: { pk }, ConsistentRead: true,
      ...projection(paths),
    }))
    return { ...room, chapter: { ...room.chapter, seats: seats.Item?.chapter?.seats ?? {} } }
  }

  async commit(mutations: Mutation[]) {
    const rewardCount = mutations.filter(item => item.after?.kind === 'guardian-reward').length
    const purchaseCount = mutations.filter(item => item.after?.kind === 'guardian-purchase').length
    const progression = rewardCount ? 'reward' : purchaseCount ? 'purchase'
      : mutations.some(item => item.after?.kind === 'guardian-profile') ? 'equipment' : undefined
    const started = performance.now()
    try {
      await client.send(new TransactWriteCommand({
        TransactItems: mutations.map(({ pk, before, after, check }) => {
          const condition = {
            TableName: this.tableName,
            ConditionExpression: before ? '#rev = :rev' : 'attribute_not_exists(pk)',
            ...(before && { ExpressionAttributeNames: { '#rev': 'rev' }, ExpressionAttributeValues: { ':rev': before.rev } }),
          }
          if (check) return { ConditionCheck: { ...condition, Key: { pk } } }
          if (!after) throw new Error('Missing post-transaction record')
          return { Put: { ...condition, Item: after } }
        }),
      }))
      if (rewardCount || purchaseCount) console.info(JSON.stringify({ event: 'progression.committed', progression,
        awards: rewardCount + purchaseCount, durationMs: Math.round(performance.now() - started) }))
      return true
    } catch (error) {
      if (error instanceof Error && (error.name === 'TransactionCanceledException' || error.name === 'TransactionConflictException')) {
        if (progression) console.warn(JSON.stringify({ event: 'progression.transaction_retry', progression, reason: error.name }))
        return false
      }
      if (progression) console.error(JSON.stringify({ event: 'progression.transaction_failed', progression }))
      throw error
    }
  }

  async allow(key: string, now: number, limit: number) {
    const window = Math.floor(now / 60_000)
    try {
      await client.send(new UpdateCommand({
        TableName: this.tableName,
        Key: { pk: `RATE#${key}#${window}` },
        UpdateExpression: 'SET #ttl = :expiry ADD #count :one',
        ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
        ExpressionAttributeNames: { '#count': 'count', '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':one': 1, ':limit': limit, ':expiry': (window + 3) * 60 },
      }))
      return true
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false
      throw error
    }
  }
}
