export const modelId = /^[a-z0-9-]+\/[a-z0-9][a-z0-9._:-]{0,119}$/i
export type GatewayModel = { id: string; name: string; free: boolean }
export const stages = ['spec', 'build', 'review', 'security', 'edge'] as const
export type Stage = (typeof stages)[number]
export const steps = [
  'clone',
  'spec',
  'setup',
  'build',
  'checks',
  'review',
  'security',
  'edge',
  'preview',
] as const
export type Step = (typeof steps)[number]
export type Timing = {
  start: string
  end?: string
  label: string
  status: 'running' | 'done' | 'failed' | 'skipped'
}
export type Models = Record<Stage, string[]>
export type Status = 'queued' | 'running' | 'ready' | 'failed' | 'accepted' | 'discarded'
export type Activity = {
  at: string
  stage?: Stage
  model?: string
  kind: 'system' | 'output' | 'tool' | 'error'
  text: string
}
export type Artifact = { model: string; output: string; completedAt: string }
export type Job = {
  id: string
  number: number
  repo: string
  request: string
  base: string
  createdAt: string
  updatedAt: string
  status: Status
  stage?: Stage
  models: Models
  artifacts: Partial<Record<Stage, Artifact>>
  error?: string
  patch: string
  events: Activity[]
  timings: Partial<Record<Step, Timing>>
  cpuMs?: number
  preview: boolean
  previewUrl?: string
  previewExpiresAt?: string
  checks?: { status: 'passed' | 'failed' | 'skipped'; output: string }
  branch?: string
}
export type Summary = Omit<Job, 'artifacts' | 'events' | 'patch' | 'checks' | 'timings'>
export type Settings = { models: Models; gateway: boolean; sandbox: boolean }
