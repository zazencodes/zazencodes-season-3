import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from './app.ts'
import { Store } from './store.ts'
import { defaults, type Runner, type Session, type StageInput } from './pipeline.ts'
import { stages, type Job } from '../shared.ts'

const patch = `diff --git a/example b/example
--- a/example
+++ b/example
@@ -1 +1 @@
-old
+new
`

async function fixture(
  t: TestContext,
  run: Session['run'],
  configured = true,
  overrides: Partial<Session> = {},
) {
  const repo = mkdtempSync(join(tmpdir(), 'factory-app-'))
  const file = join(repo, 'example')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-q')
  writeFileSync(file, 'old\n')
  git('add', 'example')
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'fixture',
  )
  const store = new Store(':memory:')
  let opened = 0,
    stopped = 0
  const open: Runner = async () => {
    opened++
    return {
      run,
      setup: async () => 'npm ci',
      checks: async () => ({ status: 'passed', output: 'checks passed' }),
      preview: async () => ({
        url: 'https://example.invalid',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      }),
      cpuMs: async () => 2345,
      stop: async () => {
        stopped++
      },
      ...overrides,
    }
  }
  const server = createApp(store, open, () => ({ gateway: configured, sandbox: configured })).listen(
    0,
    '127.0.0.1',
  )
  await once(server, 'listening')
  t.after(() => {
    server.close()
    store.db.close()
    rmSync(repo, { recursive: true, force: true })
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}/api/`
  const request = (path: string, body?: unknown, method = body ? 'POST' : 'GET') =>
    fetch(url + path, {
      method,
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    })
  const submit = (preview = false) => request('jobs', { repo, preview, request: 'Change old to new' })
  async function wait(id: string) {
    for (let i = 0; i < 200; i++) {
      const job: Job = await (await request('jobs/' + id)).json()
      if (!['queued', 'running'].includes(job.status)) return job
      await delay(10)
    }
    throw new Error('Job did not finish')
  }
  return { request, submit, file, wait, url, store, git, counts: () => ({ opened, stopped }) }
}

test('HTTP → Git snapshot → Gateway fallbacks → exact patch review → explicit acceptance', async (t) => {
  const calls: StageInput[] = []
  const { request, submit, file, wait } = await fixture(t, async (input) => {
    calls.push(input)
    input.emit('tool', 'read_file example')
    if (input.stage === 'build') return { output: 'build report', patch, servedBy: 'test/last' }
    return { output: input.stage + ' report', patch: 'not a build' }
  })
  const models = { ...defaults, build: ['test/first', 'test/next', 'test/last'] }
  assert.equal((await request('settings', { models }, 'PUT')).status, 200)
  const response = await submit()
  assert.equal(response.status, 202)
  const { id } = await response.json()
  const job = await wait(id)
  assert.equal(job.status, 'ready', job.error)
  assert.deepEqual(
    calls.map((c) => c.stage),
    ['spec', 'build', 'review', 'security', 'edge'],
  )
  assert.deepEqual(calls[1].models, models.build)
  assert.equal(calls[1].archive, calls[3].archive)
  assert.deepEqual(
    calls.map((c) => c.patch),
    ['', '', patch, patch, patch],
  )
  assert.match(calls[3].prompt, /checks passed/)
  assert.doesNotMatch(calls[3].prompt, /review report/)
  assert.equal(job.timings.build?.label, 'first ✗ → next ✗ → last')
  assert.equal(job.timings.preview?.status, 'skipped')
  assert.equal(job.cpuMs, 2345)
  assert.deepEqual(Object.keys(job.artifacts), stages)
  assert.equal(job.artifacts.build?.model, 'test/last')
  assert.equal(job.events.filter((e) => e.kind === 'tool').length, 5)
  assert.equal(job.patch, patch)
  assert.equal(readFileSync(file, 'utf8'), 'old\n')
  const summary = (await (await request('jobs')).json())[0]
  assert(!('patch' in summary) && !('events' in summary))
  writeFileSync(file, 'local\n')
  assert.equal((await request(`jobs/${id}/accept`, { target: 'worktree' })).status, 400)
  assert.equal(readFileSync(file, 'utf8'), 'local\n')
  writeFileSync(file, 'old\n')
  const accepted = await request(`jobs/${id}/accept`, { target: 'worktree' })
  const result = await accepted.json()
  assert.equal(result.status, 'accepted', result.error)
  assert.equal(readFileSync(file, 'utf8'), 'new\n')
  assert.equal((await request(`jobs/${id}/accept`, { target: 'worktree' })).status, 409)
})

test('discard cancels in-flight work and a late result cannot resurrect it', async (t) => {
  let aborted = false
  const { submit, request, file, wait } = await fixture(t, async ({ signal, emit }) => {
    await once(signal, 'abort')
    aborted = true
    emit('output', 'late')
    return { output: 'late' }
  })
  const { id } = await (await submit()).json()
  assert.equal((await request(`jobs/${id}/discard`, {})).status, 200)
  const job = await wait(id)
  assert(aborted)
  assert.equal(job.status, 'discarded')
  assert.deepEqual(job.events, [])
  assert.equal(readFileSync(file, 'utf8'), 'old\n')
})

test('stage errors fail without rerunning FX; discarding removes the patch and reports', async (t) => {
  let reviews = 0
  const { submit, wait, request, file } = await fixture(t, async ({ stage }) => {
    if (stage === 'review') {
      reviews++
      throw new Error('unavailable')
    }
    return { output: 'report', patch }
  })
  const { id } = await (await submit()).json()
  const failed = await wait(id)
  assert.equal(failed.status, 'failed')
  assert.equal(reviews, 1)
  assert.match(failed.error!, /review: unavailable/)
  assert.equal((await request(`jobs/${id}/accept`, { target: 'worktree' })).status, 409)
  const discarded = await (await request(`jobs/${id}/discard`, {})).json()
  assert.equal(discarded.patch, '')
  assert.deepEqual(discarded.artifacts, {})
  assert.equal(readFileSync(file, 'utf8'), 'old\n')
})

test('restart preserves settings and finished jobs, and never automatically replays interrupted jobs', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-restart-'))
  const path = join(dir, 'state.db')
  const first = new Store(path)
  const models = { ...defaults, spec: ['test/spec', 'test/second'] }
  first.configure(models)
  const now = new Date().toISOString()
  for (const status of ['running', 'queued', 'ready'] as const) {
    first.save({
      id: status,
      number: first.nextNumber(),
      preview: false,
      timings: {},
      repo: dir,
      base: 'abc',
      request: 'example',
      models,
      createdAt: now,
      updatedAt: now,
      status,
      artifacts: {},
      events: [],
      patch: status === 'ready' ? patch : '',
    })
  }
  first.db.close()
  const second = new Store(path)
  t.after(() => {
    second.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  second.recover()
  assert.deepEqual(second.settings(), models)
  assert.equal(second.get('running')?.status, 'failed')
  assert.equal(second.get('queued')?.status, 'failed')
  assert.equal(second.get('ready')?.status, 'ready')
  assert.equal(second.get('ready')?.patch, patch)
})

test('missing credentials, invalid model chains and cross-origin requests are rejected', async (t) => {
  const { url, submit, request } = await fixture(t, async () => assert.fail('no runner expected'), false)
  assert.equal((await submit()).status, 503)
  assert.equal(
    (await request('settings', { models: { ...defaults, edge: ['only/primary'] } }, 'PUT')).status,
    400,
  )
  assert.equal((await fetch(url + 'jobs', { headers: { Origin: 'https://example.org' } })).status, 403)
  assert.equal((await fetch(url + 'jobs', { method: 'POST', body: '{}' })).status, 415)
})

test('one sandbox, three concurrent reviews, preview lease, and branch approval', async (t) => {
  const barrier = Promise.withResolvers<void>()
  const arrived: string[] = []
  const { submit, wait, request, file, counts, git } = await fixture(t, async ({ stage }) => {
    if (stage !== 'spec' && stage !== 'build') {
      arrived.push(stage)
      if (arrived.length === 3) barrier.resolve()
      await barrier.promise
    }
    return { output: stage, patch }
  })
  const { id } = await (await submit(true)).json()
  const job = await wait(id)
  assert.equal(job.status, 'ready', job.error)
  assert.deepEqual(arrived, ['review', 'security', 'edge'])
  assert.equal(job.previewUrl, 'https://example.invalid')
  assert.deepEqual(counts(), { opened: 1, stopped: 0 })
  const result = await (await request(`jobs/${id}/accept`, { target: 'branch' })).json()
  assert.equal(result.branch, 'factory/job-001', result.error)
  assert.equal(result.previewUrl, undefined)
  assert.deepEqual(counts(), { opened: 1, stopped: 1 })
  assert.equal(git('show', `${result.branch}:example`).toString(), 'new\n')
  assert.equal(readFileSync(file, 'utf8'), 'old\n')
})

test('discarding a preview stops the sandbox and removes its address, checks and reports', async (t) => {
  const { submit, wait, request, counts, file } = await fixture(t, async ({ stage }) => ({
    output: stage,
    patch,
  }))
  const { id } = await (await submit(true)).json()
  const ready = await wait(id)
  assert(ready.previewUrl)
  const discarded = await (await request(`jobs/${id}/discard`, {})).json()
  assert.equal(discarded.status, 'discarded')
  assert.equal(discarded.previewUrl, undefined)
  assert.equal(discarded.checks, undefined)
  assert.deepEqual(discarded.events, [])
  assert.deepEqual(counts(), { opened: 1, stopped: 1 })
  assert.equal(readFileSync(file, 'utf8'), 'old\n')
})

test('failed checks and unavailable previews are visible without discarding review evidence', async (t) => {
  const { submit, wait, counts } = await fixture(t, async ({ stage }) => ({ output: stage, patch }), true, {
    checks: async () => ({ status: 'failed', output: 'broken' }),
    preview: async () => {
      throw new Error('no dev script')
    },
  })
  const { id } = await (await submit(true)).json()
  const job = await wait(id)
  assert.equal(job.status, 'ready')
  assert.equal(job.timings.checks?.status, 'failed')
  assert.equal(job.timings.preview?.status, 'failed')
  assert.equal(job.artifacts.edge?.output, 'edge')
  assert.deepEqual(counts(), { opened: 1, stopped: 1 })
})
