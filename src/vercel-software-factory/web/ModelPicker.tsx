import { useEffect, useRef, useState } from 'react'
import { Check, RefreshCw, Search } from 'lucide-react'
import { modelId, type GatewayModel } from '../shared.ts'
import type { usePoll } from './api'

export function ModelPicker({
  catalog,
  free,
  setFree,
  current,
  chain,
  choose,
}: {
  catalog: ReturnType<typeof usePoll<GatewayModel[]>>
  free: boolean
  setFree: (value: boolean) => void
  current: string
  chain: string[]
  choose: (id: string) => void
}) {
  const [query, search] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    input.current?.focus()
  }, [])
  useEffect(() => {
    list.current?.scrollTo(0, 0)
  }, [query, free])
  const key = query.trim()
  const terms = key.toLowerCase().split(/\s+/)
  const models = catalog.value ?? []
  const matches = models.filter(
    (m) => (!free || m.free) && terms.every((term) => `${m.name} ${m.id}`.toLowerCase().includes(term)),
  )
  const manual = !free && modelId.test(key) && !models.some((m) => m.id === key)
  const used = (id: string) => id !== current && chain.includes(id)
  const available = () => [...list.current!.querySelectorAll<HTMLButtonElement>('button:enabled')]
  return (
    <div
      className="model-picker"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === input.current) {
          e.preventDefault()
          available()[0]?.click()
        }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const buttons = available()
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        if (e.key === 'ArrowDown') buttons[index + 1]?.focus()
        else if (index > 0) buttons[index - 1].focus()
        else input.current?.focus()
      }}
    >
      <div className="search">
        <Search />
        <input
          ref={input}
          type="search"
          aria-label="Search models"
          placeholder="Search models or paste provider/model"
          spellCheck={false}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <div className="picker-tools">
        <label>
          <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} />
          Free only
        </label>
        <span role="status">
          {catalog.error
            ? 'Catalog unavailable'
            : !catalog.value
              ? 'Loading…'
              : `${matches.length} model${matches.length === 1 ? '' : 's'}`}
        </span>
        <button className="quiet icon" aria-label="Refresh catalog" onClick={catalog.refresh}>
          <RefreshCw />
        </button>
      </div>
      <div className="model-results" ref={list}>
        {catalog.error && <p role="alert">{catalog.error} Retry or paste a model ID with Free only off.</p>}
        {manual && (
          <button disabled={used(key)} onClick={() => choose(key)}>
            Use custom ID <code>{key}</code>
          </button>
        )}
        {!matches.length && !manual && catalog.value && !catalog.error && (
          <p>No matching models. Try another search{free ? ' or turn off Free only' : ''}.</p>
        )}
        {matches.map((m) => (
          <button
            key={m.id}
            disabled={used(m.id)}
            onClick={() => choose(m.id)}
            aria-pressed={current === m.id}
          >
            <span>
              <strong>{m.name}</strong>
              <code>{m.id}</code>
            </span>
            {used(m.id) && <small>In use</small>}
            {m.free && <span className="free-price">Free</span>}
            {current === m.id && <Check />}
          </button>
        ))}
      </div>
      <small>
        {free
          ? 'Zero model rates. Sandbox usage and paid fallbacks can still cost money.'
          : 'AI Gateway language models with tool support.'}
      </small>
    </div>
  )
}
