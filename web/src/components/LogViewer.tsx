import { useEffect, useRef } from 'react'

export interface LogEntry {
  stream?: string
  line: string
}

export default function LogViewer({
  lines,
  height = 420,
}: {
  lines: LogEntry[]
  height?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onScroll = () => {
      stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (lines.length === 0) stickRef.current = true
    if (stickRef.current) el.scrollTop = el.scrollHeight
  }, [lines])

  return (
    <div
      ref={ref}
      style={{
        height,
        overflow: 'auto',
        background: '#0b0e14',
        color: '#d4d4d4',
        borderRadius: 8,
        padding: '10px 12px',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: 12,
        lineHeight: 1.6,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
      }}
    >
      {lines.length === 0 ? (
        <span style={{ color: '#6b7280' }}>暂无日志</span>
      ) : (
        lines.map((l, i) => (
          <div key={i} style={{ color: l.stream === 'stderr' ? '#ff7875' : undefined }}>
            {l.line}
          </div>
        ))
      )}
    </div>
  )
}
