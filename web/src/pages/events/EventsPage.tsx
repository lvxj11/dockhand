import { useRef, useState } from 'react'
import { Alert, Button, Card, Select, Space, Table, Tag, Typography } from 'antd'
import type { TableProps } from 'antd'
import { PageTitle } from '../../layout/AppLayout'
import { useEventStream } from '../../hooks/useEventStream'

interface DockerEvent {
  Type?: string
  Action?: string
  time?: number
  Actor?: {
    ID?: string
    Attributes?: Record<string, string>
  }
}

interface EventRow {
  key: number
  time: string
  type: string
  action: string
  target: string
}

const typeColor: Record<string, string> = {
  container: 'blue',
  image: 'purple',
  network: 'cyan',
  volume: 'gold',
  daemon: 'default',
}

export default function EventsPage() {
  const [events, setEvents] = useState<EventRow[]>([])
  const [typeFilter, setTypeFilter] = useState('all')
  const [paused, setPaused] = useState(false)
  const [error, setError] = useState('')
  const pausedRef = useRef(false)
  pausedRef.current = paused
  const seq = useRef(0)

  const connected = useEventStream('/api/events', {
    docker: (data) => {
      if (pausedRef.current) return
      const e = data as DockerEvent
      const attrs = e.Actor?.Attributes ?? {}
      const target =
        attrs.name ||
        attrs.image ||
        e.Actor?.ID?.slice(0, 12) ||
        '-'
      const row: EventRow = {
        key: ++seq.current,
        time: e.time
          ? new Date(e.time * 1000).toLocaleString('zh-CN', { hour12: false })
          : new Date().toLocaleString('zh-CN', { hour12: false }),
        type: e.Type ?? '-',
        action: e.Action ?? '-',
        target,
      }
      setEvents((prev) => [row, ...prev.slice(0, 199)])
    },
    error: (d) => setError((d as { error?: string }).error ?? String(d)),
  })

  const data = typeFilter === 'all' ? events : events.filter((e) => e.type === typeFilter)

  const columns: TableProps<EventRow>['columns'] = [
    { title: '时间', dataIndex: 'time', key: 'time', width: 190 },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      width: 110,
      render: (t: string) => <Tag color={typeColor[t] ?? 'default'}>{t}</Tag>,
    },
    { title: '动作', dataIndex: 'action', key: 'action', width: 200 },
    { title: '对象', dataIndex: 'target', key: 'target', ellipsis: true },
  ]

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <PageTitle>事件</PageTitle>
        <Space>
          <Typography.Text type={connected ? 'success' : 'secondary'}>
            {connected ? '事件流已连接' : '事件流未连接'}
          </Typography.Text>
          <Button onClick={() => setPaused((p) => !p)}>{paused ? '继续' : '暂停'}</Button>
          <Button onClick={() => setEvents([])}>清空</Button>
        </Space>
      </div>

      {error && <Alert type="error" showIcon title={error} style={{ marginTop: 16 }} />}

      <Card size="small" style={{ marginTop: 16 }}>
        <Space style={{ marginBottom: 12 }}>
          <Select
            value={typeFilter}
            onChange={setTypeFilter}
            style={{ width: 150 }}
            options={[
              { value: 'all', label: '全部类型' },
              { value: 'container', label: '容器' },
              { value: 'image', label: '镜像' },
              { value: 'network', label: '网络' },
              { value: 'volume', label: '存储卷' },
              { value: 'daemon', label: '守护进程' },
            ]}
          />
        </Space>
        <Table<EventRow>
          rowKey="key"
          size="small"
          columns={columns}
          dataSource={data}
          pagination={{ pageSize: 50, hideOnSinglePage: true }}
          locale={{ emptyText: '暂无事件，等待 Docker 活动…' }}
        />
      </Card>
    </div>
  )
}
