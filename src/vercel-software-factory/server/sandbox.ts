import { readFileSync } from 'node:fs'
import { gatewayKey, sandboxOverride } from './auth.ts'
import { Sandbox } from '@vercel/sandbox'
import type { Runner, StageInput } from './pipeline.ts'

const adapter = readFileSync(new URL('./gateway.mts', import.meta.url))
const gateway = 'ai-gateway.vercel.sh'
const minute = 60_000
const port = 5173
const install = `
  cd /vercel
  curl -fsSL --max-time 90 https://releases.fx.sh/v0.0.21/fx-linux-x86_64.tar.gz -o fx.tar.gz
  echo '60aed37d851e524c262187e4b7a3403ed6a85581f0dbf735a1f71b01467a22b1  fx.tar.gz' | sha256sum -c -
  tar -xzf fx.tar.gz fx
  chmod 755 fx
  chmod 644 source.tar gateway.mts
  chmod o+x /vercel
`

const checkout = `
  mkdir repo && cd repo || exit 1
  tar -xf /vercel/source.tar
  git init -q
  git add -f -A
  git -c user.name=Factory -c user.email=factory@example.invalid commit --allow-empty -qm Snapshot
  echo 'node_modules/' >> .git/info/exclude
  if test -s ../build.patch; then
    git apply --whitespace=nowarn ../build.patch
    git add -N .
  fi
  if test -n "$1" && test -d "$1"; then cp -R "$1" node_modules; fi
`

const collect = `
  git add -N .
  git diff --binary --no-ext-diff --no-renames HEAD > ../result.patch
  test $(wc -c < ../result.patch) -le 5000000
`

// fx ask --stream-events emits JSONL. Only the result carries assistant text.
// Only use FX's masked arguments and result previews, never raw lines or stderr.
async function readEvents(logs: AsyncIterable<{ stream: string; data: string }>, emit: StageInput['emit']) {
  let pending = ''
  let output = ''
  let servedBy: string | undefined
  function consume(line: string) {
    if (!line.trim()) return
    const event = JSON.parse(line)
    switch (event.type) {
      case 'gateway_model':
        servedBy = event.model
        break
      case 'turn_start':
        emit('system', `FX started ${event.model} via ${event.provider}`)
        break
      case 'tool_start': {
        const args = event.arguments
          ? JSON.stringify(
              event.arguments,
              (key, value) =>
                /^(?:reasoning|thinking|analysis|chain_of_thought)$/i.test(key) ? undefined : value,
              2,
            )
          : ''
        emit('tool', `${event.name} ${event.target ?? ''}\n${args}`.trim())
        break
      }
      case 'tool_end': {
        const duration = Number.isFinite(event.duration_ms) ? ` (${event.duration_ms} ms)` : ''
        emit('tool', `${event.name}: ${event.status}${duration}`)
        break
      }
      case 'result': {
        if (Array.isArray(event.tool_calls)) {
          for (const call of event.tool_calls) {
            if (typeof call.result?.text === 'string' && call.result.text) {
              emit(
                'tool',
                `${call.name} result${call.result.truncated ? ' (preview)' : ''}\n${call.result.text}`,
              )
            }
          }
        }
        if (event.resolved_provider) emit('system', `Gateway routed to ${event.resolved_provider}`)
        if (event.usage) {
          emit(
            'system',
            `Tokens: ${event.usage.input_tokens ?? 'unknown'} in, ${event.usage.output_tokens ?? 'unknown'} out`,
          )
        }
        if (event.exit_code === 0 && typeof event.final_output === 'string') output = event.final_output
        const text = event.output || output
        if (typeof text === 'string' && text) emit('output', text)
        break
      }
    }
  }
  for await (const { stream, data } of logs) {
    if (stream !== 'stdout') continue
    const lines = (pending + data).split('\n')
    pending = lines.pop()!
    if (pending.length > 16_000_000) throw new Error('FX event too large')
    for (const line of lines) consume(line)
  }
  consume(pending)
  return { output, servedBy }
}

export const openSandbox: Runner = async ({ archive, signal, emit, preview }) => {
  signal.throwIfAborted()
  const key = await gatewayKey()
  if (!key) throw new Error('AI Gateway authentication failed. Check your Vercel login or API key.')

  // Never forward SDK diagnostics; they can include the submitted firewall policy.
  async function guarded<T>(message: string, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted()
    try {
      return await work()
    } catch {
      signal.throwIfAborted()
      throw new Error(message)
    }
  }

  const box = await guarded('Sandbox creation failed. Check Vercel credentials and quota.', () =>
    Sandbox.create({
      ...sandboxOverride(),
      image: 'vercel/sandbox/node:24',
      architecture: 'amd64',
      persistent: false,
      timeout: 30 * minute,
      signal,
      networkPolicy: {
        allow: {
          'releases.fx.sh': [],
          'registry.npmjs.org': [],
          [gateway]: [{ transform: [{ headers: { Host: gateway, Authorization: `Bearer ${key}` } }] }],
        },
      },
    }),
  )
  const vm = box.currentSession()
  async function stop() {
    try {
      await vm.stop({ signal: AbortSignal.timeout(15_000) })
    } catch {
      emit('error', 'Could not confirm shutdown. The sandbox lifetime limit still applies.')
    }
  }

  // Whole-VM active CPU, not elapsed time multiplied by allocated vCPUs.
  async function usage() {
    try {
      const stat = await vm.runCommand({
        cmd: 'cat',
        args: ['/sys/fs/cgroup/cpu.stat'],
        signal,
        timeoutMs: 3000,
      })
      const usec = /^usage_usec (\d+)$/m.exec(await stat.stdout())
      if (usec) return Number(usec[1])
    } catch {
      /* cgroup statistics are optional */
    }
  }
  const start = await usage()
  try {
    await guarded('Could not install FX or upload the repository.', async () => {
      emit('system', 'Installing FX 0.0.21 in the job sandbox')
      await vm.writeFiles([
        { path: '/vercel/source.tar', content: archive },
        { path: '/vercel/gateway.mts', content: adapter },
      ], { signal })
      const installed = await vm.runCommand({ cmd: 'bash', args: ['-ec', install], signal })
      if (installed.exitCode !== 0) throw new Error()
    })
  } catch (error) {
    await stop()
    throw error
  }

  // A separate unprivileged account keeps FX state, prompts and mutable trees
  // private to each attempt, including concurrent reviewers in this same VM.
  let attempt = 0
  let dependencies = ''
  async function workspace(patch: string, prompt?: string, name = `task${++attempt}`) {
    const user = await box.createUser(name, { signal })
    await user.writeFiles(
      [{ path: 'build.patch', content: patch }, ...(prompt ? [{ path: 'prompt', content: prompt }] : [])],
      { signal },
    )
    const prepared = await user.runCommand({
      cmd: 'bash',
      args: ['-ec', checkout, 'checkout', dependencies],
      signal,
    })
    if (prepared.exitCode !== 0) throw new Error()
    return { user, cwd: `${user.homeDir}/repo` }
  }

  async function installDependencies(patch: string) {
    dependencies = ''
    const { user, cwd } = await workspace(patch, undefined, patch ? 'patcheddeps' : 'deps')
    const lock = await user.runCommand({
      cmd: 'bash',
      cwd,
      signal,
      args: ['-c', 'test -f package-lock.json || test -f npm-shrinkwrap.json'],
    })
    if (lock.exitCode !== 0) return 'Skipped · no npm lockfile'
    const ci = await user.runCommand({
      cmd: 'bash',
      cwd,
      signal,
      timeoutMs: 5 * minute,
      args: [
        '-ec',
        `npm ci --no-audit --no-fund
        if test -d node_modules; then
          chmod o+x "$HOME" .
          chmod -R a+rX node_modules
        fi`,
      ],
    })
    const log = (await ci.output('both', { signal })).slice(-16000)
    if (log) emit('output', log)
    if (ci.exitCode !== 0) throw new Error()
    dependencies = `${cwd}/node_modules`
    return 'npm ci'
  }

  return {
    stop,
    async cpuMs() {
      if (start === undefined) return
      const end = await usage()
      if (end !== undefined && end >= start) return Math.round((end - start) / 1000)
    },
    async run({ models, stage, prompt, patch, emit }) {
      const { user, cwd } = await guarded('Could not prepare the checkout.', () => workspace(patch, prompt))
      const report = await guarded(
        'FX did not complete. Check the model, Gateway access, and sandbox time limit.',
        async () => {
          const command = await user.runCommand({
            cmd: 'node',
            cwd,
            detached: true,
            signal,
            timeoutMs: 10 * minute,
            args: ['/vercel/gateway.mts', ...models],
            env: { AI_GATEWAY_API_KEY: 'sandbox-placeholder', FX_AUTO_UPGRADE: '0' },
          })
          try {
            const text = await readEvents(command.logs({ signal }), emit)
            if ((await command.wait({ signal })).exitCode !== 0 || !text.output) throw new Error()
            return text
          } catch (error) {
            await command.kill('SIGKILL', { abortSignal: AbortSignal.timeout(3000) }).catch(() => {})
            throw error
          }
        },
      )
      if (stage !== 'build') return report
      return guarded('Could not export the build patch (5 MB maximum).', async () => {
        const diff = await user.runCommand({ cmd: 'bash', args: ['-ec', collect], cwd, signal })
        if (diff.exitCode !== 0) throw new Error()
        const data = await user.readFileToBuffer({ path: 'result.patch' }, { signal })
        if (!data) throw new Error()
        return { ...report, patch: new TextDecoder('utf-8', { fatal: true }).decode(data) }
      })
    },
    setup: () => guarded('Dependency setup failed (npm ci).', () => installDependencies('')),
    checks: (patch) =>
      guarded('Could not prepare dependencies or run npm test in the patched checkout.', async () => {
        // The builder emits --no-renames with fixed a/ and b/ prefixes. A new
        // root lockfile needs a fresh install for checks, reviewers and preview.
        if (/^diff --git a\/(package-lock\.json|npm-shrinkwrap\.json) b\/\1$/m.test(patch)) {
          emit('system', 'Refreshing dependencies after npm lockfile change')
          await installDependencies(patch)
        }
        const { user, cwd } = await workspace(patch)
        const probe = await user.runCommand({
          cmd: 'node',
          cwd,
          signal,
          args: [
            '-e',
            `const fs = require('fs'); if (!fs.existsSync('package.json') || !JSON.parse(fs.readFileSync('package.json')).scripts?.test) process.exit(42)`,
          ],
        })
        if (probe.exitCode === 42) return { status: 'skipped', output: 'No npm test script.' }
        if (probe.exitCode !== 0) throw new Error()
        const tests = await user.runCommand({
          cmd: 'npm',
          args: ['test'],
          cwd,
          signal,
          timeoutMs: 5 * minute,
          env: { CI: 'true' },
        })
        const output = (await tests.output('both', { signal })).slice(-16000)
        return { status: tests.exitCode === 0 ? 'passed' : 'failed', output }
      }),
    preview: (patch) =>
      guarded('Preview unavailable. Expected npm run dev on port 5173.', async () => {
        if (!preview) throw new Error()
        // Fail closed: no port exists until credential brokering is disabled on this session.
        await vm.update({ networkPolicy: 'deny-all' }, { signal })
        const { user, cwd } = await workspace(patch)
        // An earlier build or test may have left a dev server on this port.
        const free = await vm.runCommand({
          cmd: 'node',
          signal,
          timeoutMs: 3000,
          args: [
            '-e',
            `const server = require('node:net').createServer(); server.listen(${port}, '0.0.0.0', () => server.close())`,
          ],
        })
        if (free.exitCode !== 0) throw new Error()
        await box.update({ ports: [port] }, { signal })
        const url = vm.domain(port)
        const expires = Math.min(Date.now() + 15 * minute, vm.createdAt.getTime() + vm.timeout)
        const previewMs = expires - Date.now()
        if (previewMs <= 0) throw new Error()
        await user.runCommand({
          cmd: 'npm',
          args: ['run', 'dev', '--', '--host', '0.0.0.0', '--port', String(port)],
          cwd,
          signal,
          detached: true,
          timeoutMs: previewMs,
          env: { PORT: String(port), __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: new URL(url).hostname },
        })
        const ready = await vm.runCommand({
          cmd: 'curl',
          timeoutMs: 30_000,
          signal,
          args: [
            '-fsS',
            '--retry',
            '20',
            '--retry-delay',
            '1',
            '--retry-connrefused',
            '-o',
            '/dev/null',
            `http://127.0.0.1:${port}/`,
          ],
        })
        if (ready.exitCode !== 0) throw new Error()
        return { url, expiresAt: new Date(expires).toISOString() }
      }),
  }
}
