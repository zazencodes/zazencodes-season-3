import { gatewayModels } from './catalog.ts'
import { credentials } from './auth.ts'
import express, { type ErrorRequestHandler } from 'express'
import { randomUUID } from 'node:crypto'
import { resolve, isAbsolute } from 'node:path'
import type { Job, Settings } from '../shared.ts'
import { parseModels, pipeline, type Runner, type Session } from './pipeline.ts'
import { snapshot, checkPatch, applyPatch, createBranch } from './repo.ts'
import type { Store } from './store.ts'

function clean(text: string) {
  for (const key of ['AI_GATEWAY_API_KEY', 'VERCEL_TOKEN', 'VERCEL_OIDC_TOKEN']) {
    const secret = process.env[key]
    if (secret) text = text.replaceAll(secret, '[redacted]')
  }
  return text
}

export function createApp(store: Store, run: Runner, auth: () => Pick<Settings, 'gateway' | 'sandbox'> | ReturnType<typeof credentials> = credentials) {
  const app = express()
  const settings = async (): Promise<Settings> => ({ ...(await auth()), models: store.settings() })
  const active = new Map<string, AbortController>()
  const previews = new Map<string, { box: Session; timer: NodeJS.Timeout }>()
  async function closePreview(id: string) {
    const lease = previews.get(id)
    if (!lease) return
    previews.delete(id)
    clearTimeout(lease.timer)
    const job = store.get(id)
    if (job?.previewUrl) {
      delete job.previewUrl
      store.save(job, { kind: 'system', text: 'Preview closed.', at: new Date().toISOString() })
    }
    await lease.box.stop().catch(() => console.warn(`Could not confirm preview shutdown for ${id}`))
  }
  app.locals.shutdown = async () => {
    for (const controller of active.values()) controller.abort()
    await Promise.all([...previews.keys()].map(closePreview))
  }
  const applying = new Set<string>()
  let preparing = 0
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    const hosts = ['localhost', '127.0.0.1'].map((host) => `${host}:${req.socket.localPort}`)
    if (
      !hosts.includes(req.headers.host ?? '') ||
      (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    ) {
      return res.status(403).json({ error: 'Local requests only.' })
    }
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
    })
    next()
  })
  app.use(
    '/api',
    (req, res, next) => {
      res.set('Cache-Control', 'no-store')
      if (!['GET', 'HEAD'].includes(req.method) && !req.is('application/json'))
        return res.status(415).json({ error: 'JSON body required.' })
      next()
    },
    express.json({ limit: '64kb' }),
  )
  app.get('/api/models', async (_req, res) => {
    try {
      res.json(await gatewayModels())
    } catch {
      res.status(502).json({ error: 'Could not load the AI Gateway catalog.' })
    }
  })
  app.get('/api/settings', async (_req, res) => res.json(await settings()))
  app.put('/api/settings', async (req, res) => {
    store.configure(parseModels(req.body?.models))
    res.json(await settings())
  })
  app.get('/api/jobs', (_req, res) => res.json(store.list()))
  app.get('/api/jobs/:id', (req, res) => {
    const job = store.get(req.params.id)
    if (!job) return res.status(404).json({ error: 'Job not found.' })
    res.json(job)
  })

  async function execute(job: Job, archive: Buffer, signal: AbortSignal) {
    let bytes = 0
    let count = 0
    try {
      const box = await pipeline(
        job,
        archive,
        run,
        signal,
        (event) => {
          event.text = clean(event.text)
          if (event.kind === 'system') return store.save(job, event)
          if (bytes >= 4_000_000 || count >= 10000) return
          bytes += Buffer.byteLength(event.text)
          count++
          if (bytes >= 4_000_000 || count >= 10000)
            event.text = '[Activity limit reached. Final reports are still recorded.]'
          store.append(job.id, event)
        },
        () => checkPatch(job.repo, job.base, job.patch),
      )
      if (box) {
        const timer = setTimeout(
          () => void closePreview(job.id),
          Math.max(0, Date.parse(job.previewExpiresAt!) - Date.now()),
        )
        previews.set(job.id, { box, timer: timer.unref() })
        if (signal.aborted) await closePreview(job.id)
      }
      signal.throwIfAborted()
      job.status = 'ready'
      store.save(job, {
        kind: 'system',
        text: 'Patch checked. Awaiting your decision.',
        at: new Date().toISOString(),
      })
    } catch (error) {
      if (signal.aborted) return
      job.status = 'failed'
      job.error = clean(error instanceof Error ? error.message : String(error))
      store.save(job, { kind: 'error', text: job.error, at: new Date().toISOString() })
    } finally {
      active.delete(job.id)
    }
  }

  app.post('/api/jobs', async (req, res) => {
    const { repo, request, models, preview = false } = req.body ?? {}
    if (
      typeof preview !== 'boolean' ||
      typeof repo !== 'string' ||
      !isAbsolute(repo) ||
      typeof request !== 'string' ||
      !request.trim() ||
      request.length > 16000
    )
      return res
        .status(400)
        .json({ error: 'Enter an absolute repository path and a request of up to 16,000 characters.' })
    const config = models === undefined ? store.settings() : parseModels(models)
    const { gateway, sandbox } = await auth()
    if (!gateway || !sandbox)
      return res.status(503).json({
        error:
          'Run vercel login and vercel link in the factory directory, or configure credentials in .env and restart.',
      })
    if (active.size + preparing >= 3)
      return res.status(429).json({ error: 'Three jobs are already active. Try again when a slot opens.' })
    preparing++
    try {
      const source = await snapshot(repo)
      const now = new Date().toISOString()
      const job: Job = {
        id: randomUUID(),
        number: store.nextNumber(),
        preview,
        timings: {},
        repo: source.repo,
        request: request.trim(),
        models: config,
        base: source.base,
        status: 'queued',
        createdAt: now,
        updatedAt: now,
        artifacts: {},
        events: [],
        patch: '',
      }
      store.save(job)
      const controller = new AbortController()
      active.set(job.id, controller)
      res.status(202).json(job)
      void execute(job, source.archive, controller.signal).catch(() =>
        console.error(`Storage failure for ${job.id}`),
      )
    } finally {
      preparing--
    }
  })
  app.post('/api/jobs/:id/:action', async (req, res) => {
    const job = store.get(req.params.id)
    if (!job) return res.status(404).json({ error: 'Job not found.' })
    const { action } = req.params
    if (applying.has(job.repo)) return res.status(409).json({ error: 'This repository is being updated.' })
    if (action === 'accept' && job.status === 'ready') {
      applying.add(job.repo)
      try {
        const target = req.body?.target ?? 'branch'
        if (target === 'branch') {
          job.branch = `factory/job-${String(job.number).padStart(3, '0')}`
          await createBranch(job.repo, job.base, job.patch, job.branch)
        } else if (target === 'worktree') await applyPatch(job.repo, job.base, job.patch)
        else return res.status(400).json({ error: 'Choose branch or worktree.' })
        delete job.previewUrl
        job.status = 'accepted'
        store.save(job, {
          kind: 'system',
          text: job.branch ? `Created local branch ${job.branch}.` : 'Applied to the local working tree.',
          at: new Date().toISOString(),
        })
      } finally {
        applying.delete(job.repo)
      }
    } else if (action === 'discard' && !['accepted', 'discarded'].includes(job.status)) {
      active.get(job.id)?.abort()
      job.status = 'discarded'
      job.artifacts = {}
      job.patch = ''
      delete job.previewUrl
      delete job.checks
      delete job.error
      store.save(job)
    } else return res.status(409).json({ error: `Cannot ${action} a ${job.status} job.` })
    await closePreview(job.id)
    res.json(store.get(job.id))
  })
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown endpoint.' }))
  const dist = resolve(import.meta.dirname, '../dist')
  app.use(express.static(dist))
  app.get('/jobs/:id', (_req, res) => res.sendFile(resolve(dist, 'index.html')))
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    res.status(err.status || 400).json({ error: clean(err.message || 'Operation failed.') })
  }
  app.use(errors)
  return app
}
