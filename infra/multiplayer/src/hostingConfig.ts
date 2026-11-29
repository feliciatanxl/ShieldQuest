import { deploymentRegion, lobbyStage } from './deployment'

export function hostingConfiguration(env: NodeJS.ProcessEnv, checkout: { commit: string; dirty: boolean }) {
  const environment = env.SHIELDQUEST_ENVIRONMENT
  if (environment !== 'staging' && environment !== 'production') throw new Error('Set SHIELDQUEST_ENVIRONMENT to staging or production.')
  const expectedBranch = environment === 'staging' ? 'staging' : 'main'
  if (env.AWS_BRANCH && env.AWS_BRANCH !== expectedBranch) throw new Error('Amplify branch does not match the selected environment.')
  if (!env.SHIELDQUEST_RELEASE_COMMIT || !/^[a-f0-9]{40}$/.test(env.SHIELDQUEST_RELEASE_COMMIT) ||
    env.SHIELDQUEST_RELEASE_COMMIT !== checkout.commit || checkout.dirty ||
    env.AWS_COMMIT_ID && env.AWS_COMMIT_ID !== 'HEAD' && env.AWS_COMMIT_ID !== checkout.commit) {
    throw new Error('Build the exact approved commit from a clean checkout.')
  }
  const endpoint = env.VITE_SHIELDQUEST_LOBBY_URL
  const api = env.SHIELDQUEST_LOBBY_API_ID
  if (!api || !/^[a-z0-9]{10}$/.test(api) ||
    endpoint !== `wss://${api}.execute-api.${deploymentRegion}.amazonaws.com/${lobbyStage}`) {
    throw new Error('The public lobby URL must match the API ID from the approved Singapore stack.')
  }
  if (Object.keys(env).some(key => key.startsWith('VITE_') && key !== 'VITE_SHIELDQUEST_LOBBY_URL'))
    throw new Error('The hosted build accepts only the public lobby URL in VITE-prefixed variables.')
  return { environment, commit: checkout.commit, endpoint, region: deploymentRegion }
}
