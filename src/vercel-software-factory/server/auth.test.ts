import { test } from 'node:test'
import assert from 'node:assert/strict'
import { credentials, gatewayKey, sandboxOverride } from './auth.ts'

test('linked project authenticates both services without exposing the token in settings', async () => {
  const linked = async () => 'project-token'
  assert.deepEqual(await credentials({}, linked), { gateway: true, sandbox: true })
  assert.equal(await gatewayKey({}, linked), 'project-token')
  assert.deepEqual(await credentials({}, async () => undefined), { gateway: false, sandbox: false })
})

test('explicit credentials bypass project login and keep the Sandbox token out of Gateway', async () => {
  const env = { VERCEL_TOKEN: 'sandbox', VERCEL_PROJECT_ID: 'project', VERCEL_TEAM_ID: 'team' }
  assert.deepEqual(sandboxOverride(env), { token: 'sandbox', projectId: 'project', teamId: 'team' })
  assert.deepEqual(await credentials(env, async () => undefined), { gateway: false, sandbox: true })
  const both = { ...env, AI_GATEWAY_API_KEY: 'gateway' }
  const unused = async () => assert.fail('unexpected project login')
  assert.equal(await gatewayKey(both, unused), 'gateway')
  assert.deepEqual(await credentials(both, unused), { gateway: true, sandbox: true })
})
