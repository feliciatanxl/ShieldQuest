import { BlockList, isIP } from 'node:net'

export const deploymentRegion = 'ap-southeast-1'
export const lobbyStage = 'lobby'

export function sourceAddressPolicy(cidrs: readonly string[], requireRanges = false) {
  const ranges = new BlockList()
  for (const cidr of cidrs) {
    const [address, prefix, extra] = cidr.split('/')
    const version = isIP(address)
    const bits = Number(prefix)
    if (extra !== undefined || !version || !/^\d+$/.test(prefix ?? '') ||
      (version === 4 ? bits < 8 || bits > 32 : bits < 32 || bits > 128)) {
      throw new Error('Provide approved IPv4 or IPv6 CIDRs with an explicit, restricted prefix.')
    }
    ranges.addSubnet(address, bits, version === 4 ? 'ipv4' : 'ipv6')
  }
  return (source: string) => {
    const version = isIP(source)
    return !!version && (cidrs.length ? ranges.check(source, version === 4 ? 'ipv4' : 'ipv6') : !requireRanges)
  }
}

export function deploymentConfig(context: (key: string) => unknown, env: NodeJS.ProcessEnv) {
  const value = (key: string) => String(context(key) ?? '').trim()
  const environment = value('deploymentEnvironment') || 'verification'
  if (environment !== 'verification' && environment !== 'staging' && environment !== 'production')
    throw new Error('Choose verification, staging or production for deploymentEnvironment.')
  const cloud = environment !== 'verification'
  const account = value('targetAccount')
  const revision = value('sourceRevision')
  if (cloud && (!/^\d{12}$/.test(account) || !/^[a-f0-9]{40}$/.test(revision)))
    throw new Error('Set the approved 12-digit targetAccount and full 40-character sourceRevision.')
  if (cloud && (env.CDK_DEFAULT_ACCOUNT && env.CDK_DEFAULT_ACCOUNT !== account ||
    env.CDK_DEFAULT_REGION && env.CDK_DEFAULT_REGION !== deploymentRegion))
    throw new Error('CDK credentials or region differ from the explicit deployment target.')
  const origins = [...new Set(value('allowedOrigins').split(',').map(origin => origin.trim()).filter(Boolean))]
  if (!origins.length || origins.some(origin => {
    try { return new URL(origin).origin !== origin || !origin.startsWith('https://') } catch { return true }
  })) throw new Error('Pass allowedOrigins as a comma-separated list of exact HTTPS origins.')
  if (environment === 'staging' && origins.some(origin => ['https://shieldquest.org', 'https://www.shieldquest.org'].includes(origin)) ||
    environment === 'production' && origins.includes('https://staging.shieldquest.org'))
    throw new Error('The origin list crosses the staging and production boundary.')
  const cidrs = [...new Set(value('stagingSourceCidrs').split(',').map(cidr => cidr.trim()).filter(Boolean))]
  if (environment === 'staging' && !cidrs.length || environment !== 'staging' && cidrs.length)
    throw new Error('Set approved stagingSourceCidrs for staging only.')
  sourceAddressPolicy(cidrs)
  const logDays = value('logRetentionDays') || (environment === 'production' ? '30' : '14')
  if (logDays !== '7' && logDays !== '14' && logDays !== '30') throw new Error('Choose 7, 14 or 30 logRetentionDays.')
  return { environment, account: cloud ? account : undefined, region: deploymentRegion, sourceRevision: revision,
    id: environment === 'staging' ? 'ShieldQuestLobbyStaging' : environment === 'production' ? 'ShieldQuestLobbyProduction' : 'ShieldQuestLobby',
    origins, cidrs, logDays: Number(logDays) as 7 | 14 | 30 }
}
