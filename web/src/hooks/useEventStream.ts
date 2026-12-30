import { useEffect, useRef, useState } from 'react'
import { withBase } from '../api/client'

/**
 * Subscribes to a GET SSE endpoint. `events` maps event names to handlers
 * (e.g. { log: fn, error: fn }). Returns whether the stream is connected.
 * Server-sent `done` / `error` events are terminal: the stream is closed
 * instead of letting EventSource reconnect in a loop.
 */
export function useEventStream(
  url: string | null,
  events: Record<string, (data: unknown) => void>,
): boolean {
  const [connected, setConnected] = useState(false)
  const handlers = useRef(events)
  handlers.current = events
  const keys = Object.keys(events).sort().join(',')

  useEffect(() => {
    if (!url) {
      setConnected(false)
      return
    }
    const es = new EventSource(withBase(url))
    es.onopen = () => setConnected(true)
    es.onerror = () => setConnected(false)
    const closeStream = () => {
      es.close()
      setConnected(false)
    }
    const names = keys.split(',').filter(Boolean)
    const listeners = names.map((name) => {
      const fn = (e: Event) => {
        const msg = e as MessageEvent
        if (name === 'error' && typeof msg.data !== 'string') {
          // Native connection error; EventSource handles reconnecting.
          return
        }
        const raw = msg.data as string
        let data: unknown = raw
        try {
          data = JSON.parse(raw)
        } catch {
          // keep raw string
        }
        handlers.current[name]?.(data)
      }
      es.addEventListener(name, fn)
      return [name, fn] as const
    })
    const onDone = () => closeStream()
    const onServerError = (e: Event) => {
      if (e instanceof MessageEvent) closeStream()
    }
    es.addEventListener('done', onDone)
    es.addEventListener('error', onServerError)
    return () => {
      for (const [name, fn] of listeners) es.removeEventListener(name, fn)
      es.removeEventListener('done', onDone)
      es.removeEventListener('error', onServerError)
      es.close()
      setConnected(false)
    }
  }, [url, keys])

  return connected
}
