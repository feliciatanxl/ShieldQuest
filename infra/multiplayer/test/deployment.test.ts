import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deploymentConfig, sourceAddressPolicy } from '../src/deployment'
import { hostingConfiguration } from '../src/hostingConfig'
import { gatewayHandlers } from '../src/handlers'

const commit = '1'.repeat(40)
const fixture = {
  deploymentEnvironment: 'staging', targetAccount: '111122223333', sourceRevision: commit,
  allowedOrigins: 'https://staging.shieldquest.org', stagingSourceCidrs: '192.0.2.0/24,2001:db8:1200::/48',
}
const settings = (overrides = {}, env = {}) => deploymentConfig(key => ({ ...fixture, ...overrides } as Record<string, unknown>)[key], env)

test('staging validates the account, Singapore region, source revision, allowed origins and approved networks', () => {
  assert.equal(settings().id, 'ShieldQuestLobbyStaging')
  assert.equal(settings().region, 'ap-southeast-1')
  assert.throws(() => settings({}, { CDK_DEFAULT_ACCOUNT: '000000000001' }), /deployment target/)
  assert.throws(() => settings({}, { CDK_DEFAULT_REGION: 'us-east-1' }), /deployment target/)
  assert.throws(() => settings({ sourceRevision: 'HEAD' }), /sourceRevision/)
  assert.throws(() => settings({ stagingSourceCidrs: '' }), /stagingSourceCidrs/)
  assert.throws(() => settings({ stagingSourceCidrs: '0.0.0.0/0' }), /restricted prefix/)
  assert.throws(() => settings({ allowedOrigins: 'https://shieldquest.org' }), /environment boundary|staging and production/)
  assert.throws(() => settings({ allowedOrigins: 'https://staging.shieldquest.org/test' }), /exact HTTPS/)
  assert.equal(settings({ deploymentEnvironment: 'production', stagingSourceCidrs: '', allowedOrigins: 'https://shieldquest.org' }).id,
    'ShieldQuestLobbyProduction')
})

test('the staging IP gate rejects spoofed headers and unapproved networks before lobby allocation', async () => {
  const policy = sourceAddressPolicy(settings().cidrs)
  assert(policy('192.0.2.4'))
  assert(policy('2001:db8:1200::42'))
  assert.equal(policy('2001:db8:1300::42'), false)
  assert.equal(policy('203.0.113.42'), false)
  assert.equal(policy('not-an-address'), false)
  assert.equal(sourceAddressPolicy([], true)('192.0.2.4'), false)
  const routes = gatewayHandlers(() => { throw new Error('Rejected traffic must not touch the lobby.') },
    new Set(settings().origins), policy)
  const result = await routes.connect({ headers: { Origin: settings().origins[0], 'X-Forwarded-For': '192.0.2.4' },
    requestContext: { connectionId: 'unapproved', domainName: 'example.invalid', stage: 'lobby', identity: { sourceIp: '203.0.113.42' } } })
  assert.equal(result.statusCode, 403)
})

test('hosting locks a clean approved checkout to its branch and Singapore lobby output', () => {
  const env = { SHIELDQUEST_ENVIRONMENT: 'staging', SHIELDQUEST_LOBBY_API_ID: 'abc123def4',
    VITE_SHIELDQUEST_LOBBY_URL: 'wss://abc123def4.execute-api.ap-southeast-1.amazonaws.com/lobby',
    AWS_BRANCH: 'staging', AWS_COMMIT_ID: commit, SHIELDQUEST_RELEASE_COMMIT: commit }
  const checkout = { commit, dirty: false }
  assert.equal(hostingConfiguration(env, checkout).endpoint, env.VITE_SHIELDQUEST_LOBBY_URL)
  assert.throws(() => hostingConfiguration({ ...env, AWS_BRANCH: 'main' }, checkout), /branch/)
  assert.throws(() => hostingConfiguration(env, { ...checkout, dirty: true }), /clean checkout/)
  assert.throws(() => hostingConfiguration({ ...env, SHIELDQUEST_LOBBY_API_ID: 'abd123def4' }, checkout), /API ID/)
  assert.throws(() => hostingConfiguration({ ...env, VITE_EXAMPLE: 'invalid' }, checkout), /VITE-prefixed/)
})
