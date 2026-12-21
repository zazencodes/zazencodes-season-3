import { useEffect, useState } from 'react'
import { stages, steps, type Job, type Step } from '../shared.ts'
import './diagrams.css'

const names: Record<Step, string> = {
  clone: 'Clone', spec: 'Spec', setup: 'Setup', build: 'Build', checks: 'Checks',
  review: 'Code review', security: 'Security review', edge: 'Edge-case review', preview: 'Preview',
}
const origin = 210
const width = 820

function duration(ms: number) {
  if (ms < 120_000) return ms < 100 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`
  const seconds = Math.round(ms / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  return `${hours ? `${hours}h ` : ''}${minutes}m ${seconds % 60}s`
}

function shorten(text: string, limit: number) {
  if (text.length <= limit) return text
  const half = Math.floor((limit - 1) / 2)
  return `${text.slice(0, half)}…${text.slice(-half)}`
}

// Use round tick intervals without rounding any of the bar positions.
function ticks(span: number) {
  const [unit, suffix] = span >= 6 * 3_600_000 ? [3_600_000, 'h'] : span >= 6 * 60_000 ? [60_000, 'm'] : [1000, 's']
  const magnitude = 10 ** Math.floor(Math.log10(span / unit / 6))
  const interval = [1, 2, 5, 10].map(n => Math.round(n * magnitude * unit)).find(n => span / n <= 9)!
  return Array.from({ length: Math.floor(span / interval) + 1 }, (_, i) => ({
    ms: interval * i, label: `${interval * i / unit}${suffix}`,
  }))
}

type TimelineJob = Pick<Job, 'number' | 'repo' | 'preview' | 'status' | 'updatedAt' | 'timings' | 'cpuMs'>

function sample(start: number, end: number, label: string) {
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString(), label, status: 'done' as const }
}

// Presentation only. This example never enters job history or the API.
export function ExampleTimeline() {
  return <Timeline exampleCpuWindow={61_500} job={{
    number: 2, repo: 'The Bell Keeper', preview: true, status: 'ready',
    updatedAt: new Date(63_000).toISOString(), cpuMs: 7900,
    timings: {
      clone: sample(0, 1700, 'git clone into the sandbox'),
      spec: sample(1700, 14000, 'gemini-helium'),
      setup: sample(14000, 15700, 'npm ci'),
      build: sample(15800, 33100, 'claude-fable-5.2'),
      checks: sample(34000, 34500, 'npm test'),
      review: sample(34600, 60300, 'deepseek ✗ → mistral-5-flash'),
      security: sample(34600, 59200, 'kimi-k3.1-pro'),
      edge: sample(34600, 53800, 'gemini-helium'),
      preview: sample(60300, 63000, 'Public sandbox URL'),
    },
  }}/>
}

export function Timeline({ job, exampleCpuWindow }: { job: TimelineJob; exampleCpuWindow?: number }) {
  const running = job.status === 'running'
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])

  const rows = steps.map(step => {
    const timing = job.timings?.[step]
    if (!timing) return { step }
    const start = Date.parse(timing.start)
    const end = timing.end ? Date.parse(timing.end) : running ? now : Date.parse(job.updatedAt)
    return { step, timing, start, end: Math.max(start, end) }
  })
  const recorded = rows.filter(row => row.timing && row.timing.status !== 'skipped')
  const first = Math.min(...recorded.map(row => row.start!))
  const last = Math.max(...recorded.map(row => row.end!))
  const elapsed = Math.max(0, last - first)
  const span = Math.max(1000, elapsed)
  const scale = (ms: number) => ms / span * width
  const repo = job.repo.split('/').filter(Boolean).at(-1) || job.repo
  const waiting = running || job.status === 'queued'
  const cpu = job.cpuMs
  const cpuWindow = exampleCpuWindow ?? elapsed
  const example = exampleCpuWindow != null

  return <div className="factory-diagram" role="region" aria-label={example ? 'Example job timeline' : 'Job timeline'} tabIndex={0}>
    <svg className="timeline" viewBox="0 0 1440 560" role="group" aria-label="Elapsed time by step">
      <text x="194" y="34" fontSize="20" fontWeight="600" textAnchor="end">Job {String(job.number).padStart(3, '0')}</text>
      <g className="diagram-muted">
        <text x={origin} y="34"><title>{job.repo}</title>{example
          ? 'One real job in The Bell Keeper, from request to preview · Example'
          : `${shorten(repo, 32)} · From request to ${job.preview ? 'preview' : 'review'}`}</text>
        <g>
          <title>FX step wall time includes checkout preparation, tool calls and fallback attempts.</title>
          <rect x="880" y="22" width="14" height="14" rx="4" fill="var(--gateway)"/>
          <text x="902" y="34">{example ? 'Waiting on a model, through AI Gateway' : 'FX step with AI Gateway · wall time'}</text>
        </g>
        <rect x="1250" y="22" width="14" height="14" rx="4" fill="#6b6b6b"/>
        <text x="1272" y="34">Factory step</text>
      </g>
      {recorded.length > 0 && ticks(span).map(({ ms, label }) => <g key={ms} transform={`translate(${origin + scale(ms)} 0)`}>
        <text className="diagram-mono diagram-muted" y="74" textAnchor="middle">{label}</text>
        <path d="M0 82V456" stroke="#333"/>
      </g>)}
      {rows.map(({ step, timing, start, end }, i) => {
        const model = stages.some(stage => stage === step)
        const active = timing && timing.status !== 'skipped'
        const x = active ? origin + scale(start - first) : origin
        const bar = active ? Math.max(2, scale(end - start)) : 0
        const label = timing?.label || (step === 'preview' && !job.preview ? 'Not requested' : waiting ? 'Pending' : 'Not run')
        const status = timing?.status === 'done' ? '' : timing?.status || ''
        const info = [status, active && duration(end - start)].filter(Boolean).join(' · ')
        const available = Math.floor((1400 - x - bar) / 8.5) - info.length - 2
        return <g key={step} transform={`translate(0 ${116 + i * 40})`}>
          <title>{`${names[step]}: ${label} ${info}`}</title>
          <text className="diagram-label" x="194" y="5" textAnchor="end">{names[step]}</text>
          {active && <rect x={x} y="-9" width={bar} height="18" rx="4" fill={model ? 'var(--gateway)' : '#6b6b6b'}/>}
          <text className="diagram-mono" x={active ? x + bar + 10 : origin} y="5" fill={active ? '#eee' : '#a1a1a1'}>
            {shorten(label, available)}<tspan className="diagram-muted"> {info}</tspan>
          </text>
        </g>
      })}
      <g className="diagram-label" textAnchor="end">
        <text x="194" y="490">Vercel Sandbox</text>
        <text x="194" y="536">Active CPU</text>
      </g>
      {recorded.length > 0 && <g transform={`translate(${origin} 0)`}>
        <rect y="482" width={scale(elapsed)} height="8" rx="4" fill="#464646"/>
        <rect y="528" width={scale(cpuWindow)} height="8" rx="4" fill="#303030"/>
        {cpu != null && <rect y="528" width={scale(Math.min(cpuWindow, cpu))} height="8" rx="4"/>}
      </g>}
      <g className="diagram-mono" transform={`translate(${origin + 10} 0)`}>
        <text x={scale(elapsed)} y="490">{recorded.length ? 'One sandbox for the whole job' : waiting ? 'Waiting for sandbox' : 'No timing data'}</text>
        <text x={scale(cpuWindow)} y="536">{cpu == null ? 'CPU usage unavailable' : Math.max(cpu, cpuWindow) >= 120_000
          ? `${duration(cpu)} CPU in ${duration(cpuWindow)}`
          : `${duration(cpu)} of Active CPU in ${duration(cpuWindow)} running`}</text>
      </g>
    </svg>
  </div>
}
