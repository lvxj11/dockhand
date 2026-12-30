import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Buffers appended items and flushes them to state in batches (~100ms), so
 * high-rate streams (logs, progress lines) don't re-render on every item.
 * Keeps at most `limit` most recent items.
 */
export function useBatchedLines<T>(limit: number) {
  const [lines, setLines] = useState<T[]>([])
  const bufRef = useRef<T[]>([])
  const timerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const limitRef = useRef(limit)
  limitRef.current = limit

  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const batch = bufRef.current
    if (batch.length === 0) return
    bufRef.current = []
    setLines((prev) => {
      const next = [...prev, ...batch]
      return next.length > limitRef.current ? next.slice(-limitRef.current) : next
    })
  }, [])

  const append = useCallback(
    (item: T) => {
      if (!mountedRef.current) return
      bufRef.current.push(item)
      if (timerRef.current === null) {
        timerRef.current = window.setTimeout(flush, 100)
      }
    },
    [flush],
  )

  const clear = useCallback(() => {
    bufRef.current = []
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setLines([])
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [])

  return { lines, append, clear }
}
