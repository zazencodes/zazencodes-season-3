import { useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Box, ChevronRight, FolderGit2, Inbox, Play, RefreshCw, Search, Settings2 } from 'lucide-react'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './styles.css'
import type { Job, Settings, Stage, Summary } from '../shared.ts'
import { api, usePoll } from './api'
import { Dialog, ModelEditor, Pipeline } from './Pipeline'
import { JobView, Status } from './JobView'
import { FactoryMap } from './FactoryMap'
import { ExampleTimeline } from './Timeline'

function Diagram() {
  const [example, setExample] = useState(false)
  return (
    <section className="diagram-section">
      <div className="section-head">
        <h2>Factory diagram</h2>
        <div className="tabs" role="group" aria-label="Diagram view">
          <button aria-pressed={!example} onClick={() => setExample(false)}>
            Architecture
          </button>
          <button aria-pressed={example} onClick={() => setExample(true)}>
            Example timeline
          </button>
        </div>
      </div>
      {example ? <ExampleTimeline /> : <FactoryMap />}
    </section>
  )
}

function History() {
  const { value: jobs, error, refresh } = usePoll<Summary[]>('jobs', 4000)
  const [query, setQuery] = useState('')
  const visible = jobs?.filter((j) =>
    `Job ${String(j.number).padStart(3, '0')} ${j.request} ${j.repo} ${j.status} ${j.id}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  return (
    <section className="history">
      <div className="section-head">
        <h2>Job history {jobs && <span className="count">{jobs.length}</span>}</h2>
        {!!jobs?.length && (
          <label className="search">
            <Search />
            <input
              aria-label="Search jobs"
              placeholder="Search jobs"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
      </div>
      {error && (
        <p role="alert">
          {error}{' '}
          <button className="quiet" onClick={refresh}>
            <RefreshCw />
            Retry
          </button>
        </p>
      )}
      {!jobs && !error && <p>Loading jobs…</p>}
      {jobs && (
        <div className="panel jobs">
          {jobs.length === 0 ? (
            <div className="empty">
              <Inbox />
              <strong>No jobs yet</strong>
              <span>Run your first job to see its progress and review changes here.</span>
            </div>
          ) : !visible?.length ? (
            <div className="empty">No jobs match your search.</div>
          ) : (
            visible.map((job) => (
              <a href={`/jobs/${job.id}`} className="job" key={job.id}>
                <span className="step-label">
                  <strong>{job.request}</strong>
                  <code>
                    Job {String(job.number).padStart(3, '0')} · {job.repo}
                  </code>
                </span>
                <Status job={job} />
                <time>{new Date(job.createdAt).toLocaleString()}</time>
                <ChevronRight />
              </a>
            ))
          )}
        </div>
      )}
    </section>
  )
}

function Dashboard() {
  const settings = usePoll<Settings>('settings', 0)
  const [updated, setUpdated] = useState<Settings>()
  const config = updated ?? settings.value
  const [editing, setEditing] = useState<Stage>()
  const [setup, setSetup] = useState(false)
  const [preview, setPreview] = useState(false)
  const [repo, setRepo] = useState('')
  const [request, setRequest] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const ready = config?.sandbox && config.gateway
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending || !config) return
    if (!ready) {
      setSetup(true)
      return
    }
    if (!repo.trim().startsWith('/')) {
      setError('Enter an absolute path to the root of a Git repository.')
      return
    }
    if (!request.trim()) {
      setError('Describe the change you want to make.')
      return
    }
    setPending(true)
    setError('')
    try {
      const job = await api<Job>('jobs', 'POST', {
        repo: repo.trim(),
        request: request.trim(),
        preview,
        models: config.models,
      })
      window.location.assign(`/jobs/${job.id}`)
    } catch (e) {
      setError((e as Error).message)
      setPending(false)
    }
  }
  return (
    <>
      <div className="workspace">
        <form className="composer panel" noValidate={!ready} onSubmit={submit}>
          <h1>New job</h1>
          <div>
            <label htmlFor="repo">Repository</label>
            <div className="path">
              <FolderGit2 />
              <input
                id="repo"
                value={repo}
                placeholder="/path/to/repository"
                onChange={(e) => setRepo(e.target.value)}
                spellCheck={false}
                required
              />
            </div>
            <small>Use the absolute path to a clean local Git repository.</small>
          </div>
          <div className="request">
            <label htmlFor="request">Change request</label>
            <textarea
              id="request"
              maxLength={16000}
              placeholder="Describe what you want to build or change…"
              required
              value={request}
              onChange={(e) => setRequest(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit()
              }}
            />
          </div>
          <label className="option">
            <input type="checkbox" checked={preview} onChange={(e) => setPreview(e.target.checked)} />
            <span>
              Create a public preview
              <small>Requires a Vite-compatible dev script. Anyone with the link can access the app.</small>
            </span>
          </label>
          {settings.error && (
            <div role="alert">
              {settings.error}{' '}
              <button type="button" className="quiet" onClick={settings.refresh}>
                Retry
              </button>
            </div>
          )}
          {error && <div role="alert">{error}</div>}
          <div className="actions">
            <button className="quiet setup" type="button" disabled={!config} onClick={() => setSetup(true)}>
              {ready ? <Box /> : <Settings2 />}
              {config && !ready ? 'Set up credentials' : 'Vercel Sandbox'}
              <ChevronRight />
            </button>
            <button className="primary" disabled={pending || !config} title="Run job (⌘/Ctrl + Enter)">
              <Play fill="currentColor" />
              {pending ? 'Starting…' : 'Run job'}
            </button>
          </div>
        </form>
        <Pipeline models={config?.models} onStage={setEditing} />
      </div>
      <Diagram />
      <History />
      {editing && config && (
        <ModelEditor
          initial={editing}
          models={config.models}
          close={() => setEditing(undefined)}
          saved={(data) => {
            setUpdated(data)
            setEditing(undefined)
          }}
        />
      )}
      {setup && config && (
        <Dialog title="Environment setup" close={() => setSetup(false)}>
          <p>
            Each job sends a snapshot of the committed HEAD to Vercel Sandbox. Models access code through AI
            Gateway. Only submit repositories you can share.
          </p>
          <h3>AI Gateway · {config.gateway ? 'Configured' : 'Not configured'}</h3>
          {!config.gateway && (
            <p>
              Use Vercel login or set <code>AI_GATEWAY_API_KEY</code>.
            </p>
          )}
          <h3>Vercel Sandbox · {config.sandbox ? 'Configured' : 'Not configured'}</h3>
          {!config.sandbox && (
            <p>
              Set <code>VERCEL_OIDC_TOKEN</code> or provide all three: <code>VERCEL_TOKEN</code>,{' '}
              <code>VERCEL_TEAM_ID</code> and <code>VERCEL_PROJECT_ID</code>.
            </p>
          )}
          {!ready && (
            <p>
              Run <code>vercel login</code> and <code>vercel link</code> in the factory directory, then refresh.
              Alternatively, add credentials to <code>.env</code> and restart the factory.
            </p>
          )}
        </Dialog>
      )}
    </>
  )
}

function App() {
  const id = location.pathname.match(/^\/jobs\/([^/]+)\/?$/)?.[1]
  return (
    <>
      <header>
        <div className="masthead">
          <a className="brand" href="/">
            <svg width="29" height="29" viewBox="0 0 30 30" fill="currentColor" aria-hidden="true">
              <path d="M15 1 29 8.5 15 16 1 8.5ZM1 15l4-2.1 10 5.4 10-5.4 4 2.1-14 7.5ZM1 21.5l4-2.1 10 5.4 10-5.4 4 2.1L15 29Z" />
            </svg>
            Software Factory
          </a>
          <div className="credit">
            Powered by{' '}
            <span>
              <svg viewBox="0 0 16 14" width="15" height="14" aria-hidden="true">
                <path fill="currentColor" d="M8 0 16 14H0Z" />
              </svg>
              Vercel’s AI Gateway
            </span>
          </div>
        </div>
      </header>
      <main>{id ? <JobView id={id} /> : <Dashboard />}</main>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
