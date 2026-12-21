import { useEffect, useState } from 'react'

export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await fetch('/api/' + path, {
    method,
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: JSON.stringify(data),
  })
  const result = await response.json().catch(() => {
    throw new Error('Cannot reach Software Factory. Check the local server.')
  })
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`)
  return result
}

export function usePoll<T>(path: string, interval: number, stop?: (value: T) => boolean) {
  const [value, setValue] = useState<T>()
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let closed = false
    let timer: number
    async function load() {
      try {
        const result = await api<T>(path)
        if (!closed) {
          setValue(result)
          setError('')
        }
        if (stop?.(result)) return
      } catch (e) {
        if (!closed) setError((e as Error).message)
      }
      if (!closed && interval) timer = window.setTimeout(load, interval)
    }
    load()
    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [path, version, interval, stop])
  return { value, error, refresh: () => setVersion((v) => v + 1) }
}
