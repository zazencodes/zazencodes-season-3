import { useRef, useState, useEffect, type ReactNode } from 'react'
import {
  FileText,
  CodeXml,
  ScanSearch,
  ShieldCheck,
  Split,
  ChevronRight,
  ChevronDown,
  SlidersHorizontal,
  Plus,
  X,
  CircleCheck,
  LoaderCircle,
  CircleAlert,
} from 'lucide-react'
import { modelId, stages, type Job, type Models, type Settings, type Stage } from '../shared.ts'
import { api, usePoll } from './api'
import { ModelPicker } from './ModelPicker'
import type { GatewayModel } from '../shared.ts'

export const steps = {
  spec: { name: 'Spec', Icon: FileText, description: 'Define the scope and acceptance criteria.' },
  build: { name: 'Build', Icon: CodeXml, description: 'Implement the specification in the sandbox.' },
  review: {
    name: 'Code review',
    Icon: ScanSearch,
    description: 'Check the code for defects and quality issues.',
  },
  security: {
    name: 'Security review',
    Icon: ShieldCheck,
    description: 'Review the changes for security risks.',
  },
  edge: {
    name: 'Edge-case review',
    Icon: Split,
    description: 'Check boundary conditions and failure paths.',
  },
}

export function Pipeline({
  job,
  models,
  onStage,
}: {
  job?: Job
  models?: Models
  onStage: (stage: Stage) => void
}) {
  return (
    <section className="pipeline panel">
      <div className="section-head">
        <h2>Pipeline</h2>
        {!job && (
          <button className="quiet" disabled={!models} onClick={() => onStage('spec')}>
            <SlidersHorizontal />
            Edit models
          </button>
        )}
      </div>
      <div className="rail">
        {stages.map((stage) => {
          const { Icon, name, description } = steps[stage]
          const artifact = job?.artifacts[stage]
          const timing = job?.timings[stage]?.status
          const status =
            job?.status === 'discarded'
              ? ''
              : artifact
                ? 'completed'
                : timing === 'running' && job?.status !== 'running'
                  ? ''
                  : timing || ''
          const model =
            artifact?.model ||
            job?.events.findLast((event) => event.stage === stage && event.model)?.model ||
            models?.[stage][0]
          return (
            <button
              className={`stage ${stage} ${status}`}
              key={stage}
              onClick={() => onStage(stage)}
              disabled={!models || job?.status === 'discarded'}
              title={description}
            >
              <span className="node">
                <Icon />
              </span>
              <span className="step-label">
                <strong>{name}</strong>
                <code>{model ?? '—'}</code>
              </span>
              {status === 'completed' ? (
                <CircleCheck aria-label="Completed" />
              ) : status === 'running' ? (
                <LoaderCircle className="spin" aria-label="Running" />
              ) : status === 'failed' ? (
                <CircleAlert aria-label="Failed" />
              ) : job?.status === 'discarded' ? null : (
                <ChevronRight />
              )}
            </button>
          )
        })}
      </div>
    </section>
  )
}

export function Dialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="section-head">
        <h2 id="dialog-title">{title}</h2>
        <button className="quiet icon" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}

export function ModelEditor({
  initial,
  models,
  close,
  saved,
}: {
  initial: Stage
  models: Models
  close: () => void
  saved: (settings: Settings) => void
}) {
  const [stage, select] = useState(initial)
  const [draft, update] = useState(models)
  const catalog = usePoll<GatewayModel[]>('models', 0)
  const [slot, pick] = useState<number>()
  const [free, setFree] = useState(false)
  function back() {
    pick(undefined)
    requestAnimationFrame(() => document.getElementById(`model-${slot}`)?.focus())
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const change = (list: string[]) => {
    update({ ...draft, [stage]: list })
    setError('')
  }
  async function save() {
    const clean = { ...draft }
    for (const key of stages) {
      const ids = draft[key].map((id) => id.trim())
      if (ids.some((id) => !modelId.test(id)) || new Set(ids).size !== ids.length) {
        select(key)
        setError('Enter a unique provider/model ID in each field.')
        return
      }
      clean[key] = ids
    }
    setBusy(true)
    try {
      saved(await api<Settings>('settings', 'PUT', { models: clean }))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  if (slot !== undefined)
    return (
      <Dialog title={`${steps[stage].name} · ${slot ? `Fallback ${slot}` : 'Primary model'}`} close={back}>
        <ModelPicker
          catalog={catalog}
          free={free}
          setFree={setFree}
          current={draft[stage][slot]}
          chain={draft[stage]}
          choose={(id) => {
            change(draft[stage].with(slot, id))
            back()
          }}
        />
      </Dialog>
    )
  return (
    <Dialog title="Pipeline models" close={close}>
      <label htmlFor="model-stage">Pipeline stage</label>
      <select id="model-stage" value={stage} onChange={(e) => select(e.target.value as Stage)}>
        {stages.map((s) => (
          <option key={s} value={s}>
            {steps[s].name}
          </option>
        ))}
      </select>
      <p>{steps[stage].description} If the primary model fails, fallbacks run in order.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {draft[stage].map((id, index) => (
          <div className="model-field" key={index}>
            <label htmlFor={`model-${index}`}>{index ? `Fallback ${index}` : 'Primary model'}</label>
            <div className="row">
              <button
                type="button"
                className="model-trigger"
                id={`model-${index}`}
                disabled={busy}
                aria-haspopup="dialog"
                onClick={() => pick(index)}
              >
                <code>{id || 'Choose a model'}</code>
                {catalog.value?.some((m) => m.id === id && m.free) && (
                  <span className="free-price">Free</span>
                )}
                <ChevronDown />
              </button>
              {index > 0 && draft[stage].length > 2 && (
                <button
                  aria-label={`Remove fallback ${index}`}
                  className="icon quiet"
                  disabled={busy}
                  type="button"
                  onClick={() => change(draft[stage].filter((_, i) => i !== index))}
                >
                  <X />
                </button>
              )}
            </div>
          </div>
        ))}
        <button
          className="quiet add"
          disabled={busy || draft[stage].length >= 12}
          type="button"
          onClick={() => change([...draft[stage], ''])}
        >
          <Plus />
          Add fallback
        </button>
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <small>Applies to new jobs</small>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
