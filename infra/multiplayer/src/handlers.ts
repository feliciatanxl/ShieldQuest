import { ApiGatewayManagementApiClient, PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi'
import { DynamoStore } from './dynamo'
import { LobbyService } from './service'
import { chapterRecoverySetting } from './recovery'
import { classroomProtocol } from '../../../src/multiplayer/classroom'
import { classroomRateSettings, resultRetentionDays } from './classroomModel'
import { sourceAddressPolicy } from './deployment'

type GatewayEvent = {
  headers?: Record<string, string | undefined>
  body?: string
  isBase64Encoded?: boolean
  requestContext: {
    connectionId: string
    domainName: string
    stage: string
    identity?: { sourceIp?: string }
  }
}

const store = new DynamoStore(process.env.ROOM_TABLE!)
const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean))
const recoveryMs = chapterRecoverySetting(process.env.CHAPTER_RECOVERY_SECONDS)
const rates = classroomRateSettings(process.env.CLASSROOM_RATES)
const retentionDays = resultRetentionDays(process.env.ASSESSMENT_RETENTION_DAYS)

function lobby(event: GatewayEvent) {
  const { domainName, stage } = event.requestContext
  const api = new ApiGatewayManagementApiClient({ endpoint: `https://${domainName}/${stage}` })
  return new LobbyService(store, async (connectionId, envelope) => {
    await api.send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: Buffer.from(JSON.stringify(envelope)) }))
  }, undefined, undefined, undefined, recoveryMs, rates, (event, fields) => console.info(JSON.stringify({ event, ...fields })), retentionDays)
}

export function gatewayHandlers(serviceFor: (event: GatewayEvent) => LobbyService, origins: ReadonlySet<string>,
  allowSource: (source: string) => boolean = () => true) {
  return {
    async connect(event: GatewayEvent) {
      const headers = new Map(Object.entries(event.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]))
      const origin = headers.get('origin')
      const ip = event.requestContext.identity?.sourceIp
      if (!ip || !allowSource(ip)) return { statusCode: 403 }
      const protocols = headers.get('sec-websocket-protocol')
      if (protocols !== undefined) {
        const allowed = await serviceFor(event).allowClassroomConnect(origin, ip, origins, event.requestContext.connectionId, protocols)
        return allowed ? { statusCode: 200, headers: { 'Sec-WebSocket-Protocol': classroomProtocol } } : { statusCode: 403 }
      }
      return { statusCode: await serviceFor(event).allowConnect(origin, ip, origins) ? 200 : 403 }
    },
    async disconnect(event: GatewayEvent) {
      await serviceFor(event).disconnect(event.requestContext.connectionId)
      return { statusCode: 200 }
    },
    async message(event: GatewayEvent) {
      const body = event.isBase64Encoded ? '' : event.body ?? ''
      try {
        await serviceFor(event).message(event.requestContext.connectionId, body)
        return { statusCode: 200 }
      } catch (error) {
        if (error instanceof Error && error.name === 'GoneException') return { statusCode: 200 }
        // Avoid logging the event body, room code, display name or resume credential.
        console.error('Lobby request failed', { name: error instanceof Error ? error.name : 'Unknown' })
        return { statusCode: 500 }
      }
    },
  }
}

const stagingSources = (process.env.STAGING_SOURCE_CIDRS ?? '').split(',').filter(Boolean)
export const { connect, disconnect, message } = gatewayHandlers(lobby, allowedOrigins,
  sourceAddressPolicy(stagingSources, process.env.DEPLOYMENT_ENVIRONMENT === 'staging'))
