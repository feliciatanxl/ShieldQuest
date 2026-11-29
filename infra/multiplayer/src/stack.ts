import { fileURLToPath } from 'node:url'
import { App, CfnOutput, Duration, RemovalPolicy, Stack, Tags } from 'aws-cdk-lib'
import { CfnStage, WebSocketApi } from 'aws-cdk-lib/aws-apigatewayv2'
import { WebSocketLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations'
import { AttributeType, BillingMode, Table, TableEncryption } from 'aws-cdk-lib/aws-dynamodb'
import { PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam'
import { Runtime } from 'aws-cdk-lib/aws-lambda'
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs'
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs'
import { chapterRecoverySetting } from './recovery'
import { classroomRateSettings, resultRetentionDays } from './classroomModel'
import { deploymentConfig, lobbyStage as stageName } from './deployment'
import { chapterCatalogue, findChapter } from '../../../src/chapters/registry'

const app = new App()
const config = deploymentConfig(key => app.node.tryGetContext(key), process.env)
const cloud = config.environment !== 'verification'
const recoverySeconds = String(chapterRecoverySetting(app.node.tryGetContext('chapterRecoverySeconds')?.toString()) / 1000)
const classroomRates = classroomRateSettings(app.node.tryGetContext('classroomRates')?.toString())
const retentionDays = resultRetentionDays(app.node.tryGetContext('assessmentRetentionDays')?.toString() ?? (config.environment === 'staging' ? '7' : undefined))
const stack = new Stack(app, config.id, { env: { account: config.account, region: config.region }, terminationProtection: cloud })
Tags.of(stack).add('Application', 'ShieldQuest')
Tags.of(stack).add('Environment', config.environment)
if (config.sourceRevision) Tags.of(stack).add('SourceRevision', config.sourceRevision)
const retention = { '7': RetentionDays.ONE_WEEK, '14': RetentionDays.TWO_WEEKS, '30': RetentionDays.ONE_MONTH } as const
const logs = (id: string) => new LogGroup(stack, id, {
  retention: retention[config.logDays], removalPolicy: config.environment === 'production' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
})
const table = new Table(stack, 'LobbyTable', {
  partitionKey: { name: 'pk', type: AttributeType.STRING },
  billingMode: BillingMode.PAY_PER_REQUEST, timeToLiveAttribute: 'ttl',
  encryption: TableEncryption.AWS_MANAGED, removalPolicy: cloud ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
  deletionProtection: cloud, pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: config.environment === 'production' },
})

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const makeHandler = (handler: 'connect' | 'disconnect' | 'message') => {
  const logGroup = logs(handler + 'Logs')
  const role = new Role(stack, handler + 'Role', { assumedBy: new ServicePrincipal('lambda.amazonaws.com') })
  logGroup.grantWrite(role)
  return new NodejsFunction(stack, handler, {
    entry: here('./handlers.ts'), handler, runtime: Runtime.NODEJS_22_X,
    projectRoot: here('../../../'), depsLockFilePath: here('../package-lock.json'),
    bundling: { externalModules: [], minify: true, target: 'node22',
      commandHooks: {
        beforeBundling: () => [], beforeInstall: () => [],
        afterBundling: (input, output) => [
          `node -e "require('node:fs').copyFileSync(process.argv[1], process.argv[2])" "${input}/src/game/maps/neighbourhood.tmj" "${output}/neighbourhood.tmj"`,
        ],
      },
    },
    environment: { ROOM_TABLE: table.tableName, CHAPTER_RECOVERY_SECONDS: recoverySeconds, CLASSROOM_RATES: JSON.stringify(classroomRates),
      ASSESSMENT_RETENTION_DAYS: String(retentionDays),
      ...(handler === 'connect' && { ALLOWED_ORIGINS: config.origins.join(','), DEPLOYMENT_ENVIRONMENT: config.environment,
        ...(config.cidrs.length && { STAGING_SOURCE_CIDRS: config.cidrs.join(',') }) }) },
    role, logGroup, timeout: Duration.seconds(12), memorySize: 256,
  })
}
const connect = makeHandler('connect')
const disconnect = makeHandler('disconnect')
const message = makeHandler('message')
const policy = (target: NodejsFunction, actions: string[], prefixes: string[]) => target.addToRolePolicy(new PolicyStatement({
  actions: actions.map(action => 'dynamodb:' + action), resources: [table.tableArn],
  conditions: {
    Null: { 'dynamodb:LeadingKeys': 'false' },
    'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': prefixes },
  },
}))
policy(connect, ['UpdateItem'], ['RATE#IP#*', 'RATE#CLASS#*'])
policy(connect, ['GetItem'], ['CC#*', 'CL#*', 'S#*'])
policy(connect, ['PutItem'], ['CG#*'])
policy(message, ['UpdateItem'], ['RATE#MSG#*'])
policy(message, ['GetItem', 'PutItem', 'ConditionCheckItem'], ['C#*', 'R#*', 'S#*', 'M#*', 'CL#*', 'CC#*', 'CG#*', 'F#*'])
policy(disconnect, ['GetItem', 'PutItem', 'ConditionCheckItem'], ['C#*', 'R#*', 'S#*'])
policy(message, ['GetItem', 'PutItem', 'ConditionCheckItem'], ['ER#*', 'EI#*', 'ET#*'])
policy(message, ['BatchGetItem'], ['EI#*', 'ET#*'])
policy(disconnect, ['GetItem', 'PutItem'], ['EI#*', 'ET#*'])
policy(message, ['GetItem', 'PutItem'], ['GP#*', 'GR#*'])
policy(disconnect, ['GetItem', 'PutItem'], ['GP#*', 'GR#*'])
const api = new WebSocketApi(stack, 'LobbyApi', {
  routeSelectionExpression: '$request.body.type',
  connectRouteOptions: { integration: new WebSocketLambdaIntegration('Connect', connect) },
  disconnectRouteOptions: { integration: new WebSocketLambdaIntegration('Disconnect', disconnect) },
  defaultRouteOptions: { integration: new WebSocketLambdaIntegration('Messages', message) },
})
const movementRoute = api.addRoute('CHAPTER_MOVE', {
  integration: new WebSocketLambdaIntegration('ChapterMovement', message),
})
const admissionRoutes = ['CLASSROOM_OPTIONS', 'CLASSROOM_JOIN', 'RESUME']
const admissionIntegrations = admissionRoutes.map(route => api.addRoute(route, {
  integration: new WebSocketLambdaIntegration(route.toLowerCase(), message),
}))
for (const target of [disconnect, message]) {
  target.addToRolePolicy(new PolicyStatement({
    actions: ['execute-api:ManageConnections'],
    resources: [stack.formatArn({ service: 'execute-api', resource: api.apiId, resourceName: `${stageName}/POST/@connections/*` })],
  }))
}
const apiLogs = logs('GatewayLogs')
new CfnStage(stack, 'Stage', {
  apiId: api.apiId, stageName, autoDeploy: true,
  accessLogSettings: {
    destinationArn: apiLogs.logGroupArn,
    format: '{"requestId":"$context.requestId","route":"$context.routeKey","status":"$context.status"}',
  },
  defaultRouteSettings: { throttlingBurstLimit: 60, throttlingRateLimit: 30, dataTraceEnabled: false },
  routeSettings: {
    '$connect': { ThrottlingBurstLimit: 200, ThrottlingRateLimit: 150, DataTraceEnabled: false },
    ...Object.fromEntries(admissionRoutes.map(route => [route,
      { ThrottlingBurstLimit: 100, ThrottlingRateLimit: 80, DataTraceEnabled: false }])),
    CHAPTER_MOVE: { ThrottlingBurstLimit: 500, ThrottlingRateLimit: 500, DataTraceEnabled: false },
  },
}).node.addDependency(movementRoute, ...admissionIntegrations)
new CfnOutput(stack, 'LobbyWebSocketUrl', { value: `${api.apiEndpoint}/${stageName}` })
new CfnOutput(stack, 'LobbyTableName', { value: table.tableName })
new CfnOutput(stack, 'LobbyEnvironment', { value: config.environment })
new CfnOutput(stack, 'LobbyApiId', { value: api.apiId })
new CfnOutput(stack, 'LobbyGatewayLogGroup', { value: apiLogs.logGroupName })
new CfnOutput(stack, 'LobbyHandlers', { value: [connect.functionName, disconnect.functionName, message.functionName].join(',') })
new CfnOutput(stack, 'ReleasedChapterRevisions', { value: chapterCatalogue.flatMap(item => {
  const chapter = findChapter(item.id)
  return chapter ? [`${chapter.id}:${chapter.multiplayer.contentRevision}`] : []
}).join(',') })
if (config.sourceRevision) new CfnOutput(stack, 'SourceRevision', { value: config.sourceRevision })
