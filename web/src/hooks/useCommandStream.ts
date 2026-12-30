import { useCallback, useRef, useState } from 'react'
import { postSSE } from '../api/client'
import { useBatchedLines } from './useBatchedLines'

export type StreamStatus = 'idle' | 'running' | 'done' | 'error'

/** Runs a POST SSE command and collects its progress lines. */
export function useCommandStream() {
  const { lines, append, clear } = useBatchedLines<string>(1000)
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
      clear()
      setError('')
      setStatus('running')
      await postSSE(
        path,
        body,
        {
          onProgress: append,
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
    [append, clear],
  )

  const reset = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    clear()
    setError('')
    setStatus('idle')
  }, [clear])

  return { lines, status, error, run, reset }
}
