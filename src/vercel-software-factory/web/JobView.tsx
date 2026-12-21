import { memo, useState, useMemo, useEffect } from 'react'
import { ArrowLeft, Check, GitCommitHorizontal, Trash2 } from 'lucide-react'
import { stages, type Job, type Stage, type Summary } from '../shared.ts'
import { api, usePoll } from './api'
import { Dialog, Pipeline, steps } from './Pipeline'
import { Timeline } from './Timeline'

export function Status({ job }: { job: Summary }) {
  const labels = {
    queued: 'Queued',
    running: 'Running',
    ready: 'Ready for review',
    accepted: 'Accepted',
    failed: 'Failed',
    discarded: 'Discarded',
  }
  return <span className={`status ${job.status}`}>{labels[job.status]}</span>
}

const Diff = memo(function Diff({ patch }: { patch: string }) {
  const files = useMemo(() => patch.split(/(?=^diff --git )/m), [patch])
  if (!patch) return <p>No changes to display.</p>
  return (
    <>
      {files.map((file, index) => {
        const [heading, ...lines] = file.trimEnd().split('\n')
        return (
          <details className="file" key={index} open>
            <summary>{heading}</summary>
            <pre>
              {lines.map((line, i) => (
                <span
                  key={i}
                  className={
                    line.startsWith('+')
                      ? 'plus'
                      : line.startsWith('-')
                        ? 'minus'
                        : line.startsWith('@@')
                          ? 'hunk'
                          : ''
                  }
                >
                  {line}
                  {'\n'}
                </span>
              ))}
            </pre>
          </details>
        )
      })}
    </>
  )
})

function Evidence({ job, initial }: { job: Job; initial?: Stage }) {
  const [stage, select] = useState(initial)
  const [tab, setTab] = useState(
    initial
      ? job.artifacts[initial]
        ? 'Reports'
        : 'Activity'
      : job.status === 'ready' || job.status === 'accepted'
        ? 'Diff'
        : 'Activity',
  )
  const [kind, setKind] = useState('')
  const events = job.events.filter((e) => (!stage || e.stage === stage) && (!kind || e.kind === kind))
  return (
    <section className="evidence" id="evidence">
      <div className="section-head">
        <div className="tabs">
          {['Activity', 'Reports', 'Diff'].map((name) => (
            <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
              {name}
            </button>
          ))}
        </div>
        {tab !== 'Diff' && (
          <div className="row">
            <select
              aria-label="Stage"
              value={stage ?? ''}
              onChange={(e) => select((e.target.value as Stage) || undefined)}
            >
              <option value="">All stages</option>
              {stages.map((s) => (
                <option key={s} value={s}>
                  {steps[s].name}
                </option>
              ))}
            </select>
            {tab === 'Activity' && (
              <select aria-label="Event type" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">All events</option>
                <option value="tool">Tools</option>
                <option value="output">Model output</option>
                <option value="system">System</option>
                <option value="error">Errors</option>
              </select>
            )}
          </div>
        )}
      </div>
      {tab === 'Diff' ? (
        <Diff patch={job.patch} />
      ) : tab === 'Reports' ? (
        stages
          .filter((s) => !stage || s === stage)
          .map((s) => (
            <article key={s}>
              <h3>{steps[s].name}</h3>
              <code>{job.artifacts[s]?.model || job.models[s].join(' → ')}</code>
              <pre>{job.artifacts[s]?.output || 'No report available.'}</pre>
            </article>
          ))
      ) : !events.length ? (
        <p>No matching events.</p>
      ) : (
        events.toReversed().map((event, i) => (
          <article key={events.length - i}>
            <div className="event-meta">
              <time>{new Date(event.at).toLocaleTimeString()}</time>
              <strong className={event.kind}>{event.kind}</strong>
              {event.stage && steps[event.stage].name}
              <code>{event.model}</code>
            </div>
            <pre>{event.text}</pre>
          </article>
        ))
      )}
    </section>
  )
}

function Preview({ job }: { job: Job }) {
  const expiry = job.previewExpiresAt && new Date(job.previewExpiresAt)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!job.previewExpiresAt) return
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.max(0, Date.parse(job.previewExpiresAt) - Date.now()) + 100,
    )
    return () => clearTimeout(timer)
  }, [job.previewExpiresAt])
  const expired = expiry && expiry.getTime() <= now
  if (!job.previewUrl) return <small>Public preview {isComplete(job) ? 'unavailable' : 'requested'}</small>
  return (
    <div className="preview">
      <strong>Public preview</strong>
      {!expired && job.previewUrl.startsWith('https://') ? (
        <a href={job.previewUrl} rel="noopener noreferrer" target="_blank">
          {job.previewUrl}
        </a>
      ) : (
        <code>{job.previewUrl}</code>
      )}
      {expiry && (
        <small>
          {expired ? 'Expired' : 'Expires'} {expiry.toLocaleString()}
        </small>
      )}
    </div>
  )
}

function isComplete(job: Job) {
  return job.status !== 'running' && job.status !== 'queued'
}

export function JobView({ id }: { id: string }) {
  const [finished, setFinished] = useState<Job>()
  const [selection, setSelection] = useState<{ stage?: Stage; rev: number }>({ rev: 0 })
  const [confirm, setConfirm] = useState<'accept' | 'discard'>()
  const [target, setTarget] = useState<'branch' | 'worktree'>('branch')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const path = `jobs/${id}`
  const { value, error, refresh } = usePoll<Job>(path, finished ? 0 : 2000, isComplete)
  const job = finished || value
  async function decide() {
    setBusy(true)
    setMessage('')
    try {
      setFinished(await api<Job>(`${path}/${confirm}`, 'POST', confirm === 'accept' ? { target } : {}))
      setConfirm(undefined)
    } catch (e) {
      setMessage((e as Error).message)
      refresh()
    } finally {
      setBusy(false)
    }
  }
  const accepting = confirm === 'accept'
  const action = accepting ? 'Accept changes' : 'Discard job'
  const discarded = job?.status === 'discarded'
  const number = String(job?.number).padStart(3, '0')
  return (
    <>
      <a className="back" href="/">
        <ArrowLeft />
        All jobs
      </a>
      {error && (
        <p role="alert">
          {error}{' '}
          <button className="quiet" onClick={refresh}>
            Retry
          </button>
        </p>
      )}
      {!job && !error && <p>Loading job…</p>}
      {job && (
        <>
          <div className="workspace">
            <section className="overview panel">
              <div className="section-head">
                <h1>Job {number}</h1>
                <Status job={job} />
              </div>
              <code>{job.repo}</code>
              <small>
                <GitCommitHorizontal />
                {job.base.slice(0, 10)} · {new Date(job.createdAt).toLocaleString()}
              </small>
              <p>{job.request}</p>
              {job.checks && (
                <details className="checks">
                  <summary className={job.checks.status}>Checks {job.checks.status}</summary>
                  <pre>{job.checks.output || 'No check output.'}</pre>
                </details>
              )}
              {job.preview && !discarded && <Preview job={job} />}
              {job.error && <div role="alert">{job.error}</div>}
              {job.status === 'accepted' ? (
                <small>
                  {job.branch
                    ? `Changes committed to ${job.branch}.`
                    : 'Changes applied to the working tree. No commit was created.'}
                </small>
              ) : (
                !discarded && (
                  <div className="row">
                    <button onClick={() => setConfirm('discard')}>
                      <Trash2 />
                      Discard
                    </button>
                    {job.status === 'ready' && (
                      <button className="primary" onClick={() => setConfirm('accept')}>
                        <Check />
                        Accept changes
                      </button>
                    )}
                  </div>
                )
              )}
            </section>
            <Pipeline
              job={job}
              models={job.models}
              onStage={(s) => {
                setSelection((prev) => ({ stage: s, rev: prev.rev + 1 }))
                requestAnimationFrame(() => document.getElementById('evidence')?.scrollIntoView())
              }}
            />
          </div>
          {!discarded && (
            <section className="diagram-section">
              <h2>Factory diagram</h2>
              <Timeline job={job} />
            </section>
          )}
          {!discarded && <Evidence key={selection.rev} job={job} initial={selection.stage} />}
          {confirm && (
            <Dialog
              title={`${action}?`}
              close={() => {
                if (!busy) {
                  setConfirm(undefined)
                  setMessage('')
                }
              }}
            >
              {accepting ? (
                <>
                  <p>
                    Review the diff, checks and reports before applying the patch to <code>{job.repo}</code>.
                  </p>
                  {job.checks?.status === 'failed' && (
                    <p role="alert">Checks failed. Only accept if you understand the failure.</p>
                  )}
                  <label className="option">
                    <input
                      type="radio"
                      name="target"
                      checked={target === 'branch'}
                      onChange={() => setTarget('branch')}
                      disabled={busy}
                    />
                    <span>
                      Create a local branch
                      <small>Commit the patch to factory/job-{number}. Your checkout stays unchanged.</small>
                    </span>
                  </label>
                  <label className="option">
                    <input
                      type="radio"
                      name="target"
                      checked={target === 'worktree'}
                      onChange={() => setTarget('worktree')}
                      disabled={busy}
                    />
                    <span>
                      Apply to working tree<small>Leave the changes unstaged in your current checkout.</small>
                    </span>
                  </label>
                </>
              ) : (
                <p>
                  This stops any work in progress and removes the patch, reports and activity. Your repository
                  will not change.
                </p>
              )}
              {message && <p role="alert">{message}</p>}
              <div className="actions">
                <button
                  disabled={busy}
                  onClick={() => {
                    setConfirm(undefined)
                    setMessage('')
                  }}
                >
                  Cancel
                </button>
                <button className={accepting ? 'primary' : 'danger'} disabled={busy} onClick={decide}>
                  {busy ? 'Working…' : action}
                </button>
              </div>
            </Dialog>
          )}
        </>
      )}
    </>
  )
}
