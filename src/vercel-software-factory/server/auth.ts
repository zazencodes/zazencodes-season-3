import { getVercelOidcToken } from '@vercel/oidc'

// The firewall holds a fixed bearer for the full 30-minute sandbox lifetime.
async function projectToken() {
  return getVercelOidcToken({ expirationBufferMs: 35 * 60_000 }).catch(() => undefined)
}

export function sandboxOverride(env = process.env) {
  const token = env.VERCEL_TOKEN
  const projectId = env.VERCEL_PROJECT_ID
  const teamId = env.VERCEL_TEAM_ID || env.VERCEL_ORG_ID
  return token && projectId && teamId ? { token, projectId, teamId } : undefined
}

export async function gatewayKey(env = process.env, oidc = projectToken) {
  return env.AI_GATEWAY_API_KEY?.trim() || (await oidc())
}

export async function credentials(env = process.env, oidc = projectToken) {
  const sandbox = Boolean(sandboxOverride(env))
  const gateway = Boolean(env.AI_GATEWAY_API_KEY?.trim())
  const linked = !(sandbox && gateway) && Boolean(await oidc())
  return { gateway: gateway || linked, sandbox: sandbox || linked }
}
