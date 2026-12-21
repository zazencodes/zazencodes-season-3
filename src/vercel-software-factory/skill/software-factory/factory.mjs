#!/usr/bin/env node
import { isAbsolute } from 'node:path'

const origin = 'http://127.0.0.1:4317'
const usage = `node factory.mjs settings | list | status ID | inspect ID
node factory.mjs submit /absolute/git/repo 'request' ['models JSON'] [--preview]
--preview exposes the sandbox app publicly. Use only on explicit user request.`

async function api(path, body) {
  const response = await fetch(`${origin}/api/${path}`, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return data
}

async function run(command, ...args) {
  if (!command || command === '--help') return usage
  if (command === 'settings' && !args.length) return api('settings')
  if (command === 'list' && !args.length) return api('jobs')

  let job
  if (command === 'submit') {
    const [repo, request, ...options] = args
    if (!repo || !isAbsolute(repo) || !request?.trim()) throw new Error(usage)
    const body = { repo, request }
    for (const option of options) {
      if (option === '--preview' && !body.preview) body.preview = true
      else if (!option.startsWith('--') && !('models' in body)) body.models = JSON.parse(option)
      else throw new Error(usage)
    }
    job = await api('jobs', body)
  } else if (['status', 'inspect'].includes(command) && args.length === 1 && /^[\w-]+$/.test(args[0])) {
    job = await api(`jobs/${args[0]}`)
  } else {
    throw new Error(usage)
  }

  const { artifacts, events, patch, ...summary } = job
  return { ...(command === 'inspect' ? job : summary), dashboard: `${origin}/jobs/${job.id}` }
}

try {
  const result = await run(...process.argv.slice(2))
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2))
} catch (error) {
  console.error(error.cause?.code === 'ECONNREFUSED' ? `Factory not reachable at ${origin}` : error.message)
  process.exitCode = 1
}
