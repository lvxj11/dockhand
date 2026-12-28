import { useCallback, useRef, useState } from 'react'
import { postSSE } from '../api/client'

export type StreamStatus = 'idle' | 'running' | 'done' | 'error'

/** Runs a POST SSE command and collects its progress lines. */
export function useCommandStream() {
  const [lines, setLines] = useState<string[]>([])
  const [status, setStatus] = useState<StreamStatus>('idle')
  const [error, setError] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  const run = useCallback(
    async (
      path: string,
      body: unknown,
      handlers?: { onEvent?: (event: string, data: string) => void },
    ) => {
      abortRef.current?.abort()
      const ac = new AbortController()
      abortRef.current = ac
      setLines([])
      setError('')
      setStatus('running')
      await postSSE(
        path,
        body,
        {
          onProgress: (line) => setLines((prev) => [...prev.slice(-999), line]),
          onDone: () => setStatus('done'),
          onError: (msg) => {
            setError(msg)
            setStatus('error')
          },
          onEvent: handlers?.onEvent,
        },
        ac.signal,
      )
    },
    [],
  )

  const reset = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setLines([])
    setError('')
    setStatus('idle')
  }, [])

  return { lines, status, error, run, reset }
}
