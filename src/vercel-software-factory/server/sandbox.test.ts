import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Sandbox, parseNetworkPolicy } from '@vercel/sandbox'
import type { StageInput } from './pipeline.ts'
import { openSandbox } from './sandbox.ts'

const secret = 'fake-gateway-secret'
const patch = 'diff --git a/new b/new\n'
const result = JSON.stringify({
  type: 'result',
  exit_code: 0,
  output: 'progress\nfinal',
  final_output: 'final',
  usage: { input_tokens: 10, output_tokens: 8 },
  resolved_provider: 'provider-a',
  tool_calls: [{ name: 'shell', result: { text: 'tests passed', truncated: true }, reasoning: 'private' }],
})

function fixture(t: TestContext) {
  const prior = process.env.AI_GATEWAY_API_KEY
  process.env.AI_GATEWAY_API_KEY = secret
  t.after(() => {
    if (prior === undefined) delete process.env.AI_GATEWAY_API_KEY
    else process.env.AI_GATEWAY_API_KEY = prior
  })
  const events: string[] = []
  const input: StageInput = {
    stage: 'build',
    models: ['provider/model', 'provider/second', 'provider/last'],
    archive: Buffer.from('tar'),
    patch: '',
    prompt: 'untrusted $(exit 1)',
    signal: new AbortController().signal,
    emit: (kind, text) => events.push(`${kind}: ${text}`),
  }
  const logs = [
    {
      stream: 'stdout',
      data: '{"type":"turn_start","model":"provider/model","provider":"gateway"}\n{"type":"tool_',
    },
    { stream: 'stderr', data: 'private diagnostic' },
    {
      stream: 'stdout',
      data: 'start","name":"shell","target":"npm test","arguments":{"command":"npm test","reasoning":"private"}}\n',
    },
    {
      stream: 'stdout',
      data: '{"type":"reasoning","text":"private"}\n{"type":"tool_end","name":"shell","status":"completed","duration_ms":125}\n',
    },
    { stream: 'stdout', data: result }, // final line without LF
  ]
  const stop = t.mock.fn(async () => {})
  const writeFiles = t.mock.fn(async (_files: { path: string; content: Buffer | string }[]) => {})
  const order: string[] = []
  let cpu = 1_000_000
  const code = { npm: 0, node: 0, lock: 0 }
  const runCommand = t.mock.fn(
    async (options: { cmd: string; cwd?: string; detached?: boolean; args: string[] }) => {
      order.push(options.cmd)
      if (options.detached)
        return {
          async *logs() {
            yield* logs
          },
          wait: async () => ({ exitCode: 0 }),
          kill: async () => {},
        }
      const exitCode =
        options.cmd === 'npm'
          ? code.npm
          : options.cmd === 'node'
            ? code.node
            : options.args.join(' ').includes('package-lock.json')
              ? code.lock
              : 0
      return {
        exitCode,
        output: async () => 'test report',
        stdout: async () => `usage_usec ${(cpu += 123000)}\n`,
      }
    },
  )
  const createUser = t.mock.fn(async (name: string) => ({
    homeDir: `/home/${name}`,
    writeFiles,
    runCommand,
    readFileToBuffer: async () => Buffer.from(patch),
  }))
  const update = t.mock.fn(async (params: object) => {
    order.push(JSON.stringify(params))
  })
  const vm = {
    stop,
    writeFiles,
    runCommand,
    update,
    createdAt: new Date(),
    timeout: 1800000,
    domain: () => 'https://demo.vercel.run',
  }
  const box = { currentSession: () => vm, createUser, update }
  const create = t.mock.method(Sandbox, 'create', async () => box as unknown as Sandbox)
  const open = (preview = false) => openSandbox({ ...input, preview })
  return { input, events, logs, create, stop, writeFiles, runCommand, createUser, order, open, code, update }
}

test('brokers the key outside a fresh VM and streams only public FX events', async (t) => {
  const { input, events, create, stop, runCommand, writeFiles, open, logs } = fixture(t)
  const session = await open()
  logs.push({ stream: 'stdout', data: '\n{"type":"gateway_model","model":"provider/last"}\n' })
  assert.deepEqual(await session.run(input), { output: 'final', servedBy: 'provider/last', patch })
  assert.equal(await session.cpuMs(), 123)
  await session.stop()
  const options = create.mock.calls[0].arguments[0]!
  assert.equal(options.persistent, false)
  const policy = parseNetworkPolicy(options.networkPolicy)
  assert.match(JSON.stringify(policy), /Bearer fake-gateway-secret/)
  assert.match(JSON.stringify(policy), /ai-gateway\.vercel\.sh/)
  assert(!JSON.stringify([runCommand.mock.calls, writeFiles.mock.calls, events]).includes(secret))
  const [, setup, , fx, diff] = runCommand.mock.calls.map((call) => call.arguments[0].args?.join(' '))
  assert.match(setup, /v0\.0\.21/)
  assert.equal(fx, ['/vercel/gateway.mts', ...input.models].join(' '))
  assert(!fx.includes(input.prompt))
  assert.match(diff, /git add -N/)
  assert.match(diff, /git diff --binary --no-ext-diff --no-renames HEAD/)
  assert.equal(stop.mock.callCount(), 1)
  const activity = events.join('\n')
  assert.doesNotMatch(activity, /private/)
  assert.match(activity, /tool: shell npm test\n\{\n  "command": "npm test"/)
  assert.match(activity, /completed \(125 ms\)/)
  assert.match(activity, /result \(preview\)\ntests passed/)
  assert.match(activity, /Tokens: 10 in, 8 out/)
  assert.match(activity, /Gateway routed to provider-a/)
  assert.match(activity, /output: progress\nfinal/)
})

test('one VM, one installation, distinct clean checkouts per stage, checks and parallel reviewer', async (t) => {
  const { input, open, create, createUser, runCommand, writeFiles, code } = fixture(t)
  const session = await open()
  await session.run({ ...input, stage: 'spec' })
  assert.equal(await session.setup(), 'npm ci')
  await session.run(input)
  code.npm = 1
  assert.deepEqual(await session.checks(patch), { status: 'failed', output: 'test report' })
  const reviewers = ['review', 'security', 'edge'] as const
  const results = await Promise.all(reviewers.map((stage) => session.run({ ...input, stage, patch })))
  assert.deepEqual(
    results,
    reviewers.map(() => ({ output: 'final', servedBy: undefined })),
  )
  assert.equal(create.mock.callCount(), 1)
  assert.equal(new Set(createUser.mock.calls.map((c) => c.arguments[0])).size, 7)
  assert.equal(writeFiles.mock.calls.filter((c) => c.arguments[0][0].content === patch).length, 4)
  const commands = runCommand.mock.calls.map((c) => c.arguments[0])
  assert.equal(commands.filter((c) => c.args?.join(' ').includes('npm ci')).length, 1)
  assert.equal(new Set(commands.filter((c) => c.detached).map((c) => c.cwd)).size, 5)
  assert.equal(commands.filter((c) => c.args?.join(' ').includes('git diff')).length, 1)
  await session.stop()
})

test('a changed lockfile gets a new install shared by checks, reviews and preview', async (t) => {
  const { open, runCommand, input } = fixture(t)
  const session = await open(true)
  const changed = 'diff --git a/package-lock.json b/package-lock.json\n'
  await session.setup()
  assert.equal((await session.checks(changed)).status, 'passed')
  await session.run({ ...input, stage: 'security', patch: changed })
  await session.preview(changed)
  const args = runCommand.mock.calls.map((c) => c.arguments[0].args.join(' '))
  assert.equal(args.filter((arg) => arg.includes('npm ci')).length, 2)
  assert.equal(args.filter((arg) => arg.endsWith('/home/patcheddeps/repo/node_modules')).length, 3)
})

test('missing lockfile and test script are reported as skips, not passes', async (t) => {
  const { code, open } = fixture(t)
  code.lock = 1
  code.node = 42
  const session = await open()
  assert.match(await session.setup(), /^Skipped/)
  assert.equal((await session.checks(patch)).status, 'skipped')
})

test('only explicit previews expose a port, after removing Gateway credentials', async (t) => {
  const { open, order, create } = fixture(t)
  const session = await open(true)
  const preview = await session.preview(patch)
  assert.equal(create.mock.calls[0].arguments[0]?.ports, undefined)
  assert.equal(preview.url, 'https://demo.vercel.run')
  assert(Date.parse(preview.expiresAt) <= Date.now() + 900000)
  assert.match(order.join(' '), /deny-all.*ports.*npm curl/)
})

test('never exposes a leftover server from a build or test', async (t) => {
  const { open, code, order } = fixture(t)
  code.node = 1
  await assert.rejects((await open(true)).preview(patch), /Preview unavailable/)
  assert.doesNotMatch(order.join(' '), /ports|npm/)
})

test('preview fails closed if not requested or firewall removal fails', async (t) => {
  const { open, update, order } = fixture(t)
  await assert.rejects((await open()).preview(patch), /Preview unavailable/)
  assert.equal(update.mock.callCount(), 0)
  update.mock.mockImplementation(async () => {
    throw new Error(secret)
  })
  await assert.rejects((await open(true)).preview(patch), /Preview unavailable/)
  assert.equal(update.mock.callCount(), 1)
  assert(!order.includes('npm'))
})

test('actual checkout and diff scripts round-trip modified, new and binary files', async (t) => {
  const { input, runCommand, open } = fixture(t)
  await (await open()).run(input)
  // Rebase VM paths into each fixture; skip only the network installer.
  const checkout = runCommand.mock.calls[2].arguments[0].args[1].replaceAll(
    '/vercel/source.tar',
    '../source.tar',
  )
  const collect = runCommand.mock.calls[4].arguments[0].args[1]
  const root = mkdtempSync(join(tmpdir(), 'factory-vm-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const deps = join(root, 'deps')
  mkdirSync(deps)
  writeFileSync(join(deps, 'dependency'), 'installed')
  writeFileSync(join(root, 'source'), 'before\n')
  const archive = execFileSync('tar', ['cf', '-', 'source'], { cwd: root })
  function prepare(stage: string, patch: Buffer | string) {
    const home = join(root, stage)
    const repo = join(home, 'repo')
    mkdirSync(home)
    writeFileSync(join(home, 'source.tar'), archive)
    writeFileSync(join(home, 'build.patch'), patch)
    const env = { HOME: home, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' }
    execFileSync('bash', ['-ec', checkout, 'checkout', deps], { cwd: home, env })
    assert.equal(readFileSync(join(repo, 'node_modules', 'dependency'), 'utf8'), 'installed')
    writeFileSync(join(repo, 'node_modules', 'dependency'), 'changed in this checkout')
    return {
      repo,
      diff() {
        execFileSync('bash', ['-ec', collect], { cwd: repo, env })
        return readFileSync(join(home, 'result.patch'))
      },
    }
  }
  const build = prepare('build', '')
  assert.equal(build.diff().length, 0)
  writeFileSync(join(build.repo, 'source'), 'after\n')
  writeFileSync(join(build.repo, 'new file'), 'added\n')
  writeFileSync(join(build.repo, 'binary'), Buffer.from([0, 1, 255]))
  const changes = build.diff()
  assert.match(changes.toString(), /GIT binary patch/)
  const review = prepare('review', changes)
  assert.deepEqual(readFileSync(join(review.repo, 'binary')), Buffer.from([0, 1, 255]))
  assert.equal(readFileSync(join(review.repo, 'source'), 'utf8'), 'after\n')
  assert.equal(readFileSync(join(review.repo, 'new file'), 'utf8'), 'added\n')
  assert.deepEqual(review.diff(), changes)
})

test('an interrupted stream fails the attempt but leaves shutdown to the pipeline', async (t) => {
  const { input, logs, stop, open } = fixture(t)
  logs.pop()
  const session = await open()
  await assert.rejects(session.run(input), /FX did not complete/)
  assert.equal(stop.mock.callCount(), 0)
  await session.stop()
  assert.equal(stop.mock.callCount(), 1)
})

test('never forwards SDK errors that could include the policy', async (t) => {
  const { input, create } = fixture(t)
  create.mock.mockImplementation(async () => {
    throw new Error(secret)
  })
  await assert.rejects(openSandbox({ ...input, preview: false }), {
    message: 'Sandbox creation failed. Check Vercel credentials and quota.',
  })
})

test('a pre-cancelled attempt does not allocate a VM', async (t) => {
  const { input, create } = fixture(t)
  await assert.rejects(openSandbox({ ...input, preview: false, signal: AbortSignal.abort() }), {
    name: 'AbortError',
  })
  assert.equal(create.mock.callCount(), 0)
})
