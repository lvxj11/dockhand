import { useEffect, useRef } from 'react'
import { Alert, Modal, Spin, Typography, theme } from 'antd'
import { CheckCircleFilled, CloseCircleFilled } from '@ant-design/icons'
import type { StreamStatus } from '../hooks/useCommandStream'

export default function StreamProgressModal({
  open,
  title,
  status,
  lines,
  error,
  onClose,
  onDone,
}: {
  open: boolean
  title: string
  status: StreamStatus
  lines: string[]
  error: string
  onClose: () => void
  onDone?: () => void
}) {
  const { token } = theme.useToken()
  const ref = useRef<HTMLDivElement>(null)
  const doneFired = useRef(false)

  useEffect(() => {
    const el = ref.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines])

  useEffect(() => {
    if (status === 'done' && !doneFired.current) {
      doneFired.current = true
      onDone?.()
    }
    if (status !== 'done') doneFired.current = false
  }, [status, onDone])

  return (
    <Modal
      open={open}
      title={title}
      onCancel={() => {
        if (status !== 'running') onClose()
      }}
      footer={null}
      width={760}
      mask={{ closable: false }}
      destroyOnHidden
    >
      <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
        {status === 'running' && <Spin size="small" />}
        {status === 'done' && <CheckCircleFilled style={{ color: token.colorSuccess }} />}
        {status === 'error' && <CloseCircleFilled style={{ color: token.colorError }} />}
        <Typography.Text>
          {status === 'running' && '执行中…'}
          {status === 'done' && '完成'}
          {status === 'error' && '执行失败'}
          {status === 'idle' && '未开始'}
        </Typography.Text>
      </div>
      {error && (
        <Alert type="error" showIcon title={error} style={{ marginBottom: 12 }} />
      )}
      <div
        ref={ref}
        style={{
          height: 360,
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
          <span style={{ color: '#6b7280' }}>等待输出…</span>
        ) : (
          lines.map((l, i) => <div key={i}>{l}</div>)
        )}
      </div>
    </Modal>
  )
}
