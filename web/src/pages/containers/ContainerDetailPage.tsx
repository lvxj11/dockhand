import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Descriptions,
  Popconfirm,
  Row,
  Space,
  Statistic,
  Table,
  Tabs,
  Typography,
} from 'antd'
import type { TableProps } from 'antd'
import { ArrowLeftOutlined } from '@ant-design/icons'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  containersApi,
  type ContainerStats,
  type LogLine,
} from '../../api/containers'
import StatusTag from '../../components/StatusTag'
import LogViewer, { type LogEntry } from '../../components/LogViewer'
import TrendLine from '../../components/TrendLine'
import { useBatchedLines } from '../../hooks/useBatchedLines'
import { useEventStream } from '../../hooks/useEventStream'
import type { Schemas } from '../../api/client'

type Mount = Schemas['ContainerMount']
type PortMapping = Schemas['PortMapping']
type ContainerNetwork = Schemas['ContainerNetwork']

function formatBytes(n: number): string {
  if (!n) return '0 B'
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let i = 0
  let v = n
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`
}

const mountColumns: TableProps<Mount>['columns'] = [
  { title: '类型', dataIndex: 'type', key: 'type', width: 90 },
  { title: '源', dataIndex: 'source', key: 'source', ellipsis: true },
  { title: '目标', dataIndex: 'destination', key: 'destination', ellipsis: true },
  {
    title: '读写',
    dataIndex: 'readOnly',
    key: 'readOnly',
    width: 80,
    render: (ro: boolean) => (ro ? '只读' : '读写'),
  },
]

const portColumns: TableProps<PortMapping>['columns'] = [
  { title: '宿主机 IP', dataIndex: 'hostIp', key: 'hostIp', render: (v: string) => v || '-' },
  { title: '宿主机端口', dataIndex: 'hostPort', key: 'hostPort', render: (v: string) => v || '-' },
  { title: '容器端口', dataIndex: 'containerPort', key: 'containerPort' },
  { title: '协议', dataIndex: 'protocol', key: 'protocol' },
]

const networkColumns: TableProps<ContainerNetwork>['columns'] = [
  { title: '网络', dataIndex: 'name', key: 'name' },
  { title: 'IP', dataIndex: 'ipAddress', key: 'ipAddress', render: (v: string) => v || '-' },
  { title: '网关', dataIndex: 'gateway', key: 'gateway', render: (v: string) => v || '-' },
  { title: 'MAC', dataIndex: 'macAddress', key: 'macAddress', render: (v: string) => v || '-' },
]

export default function ContainerDetailPage() {
  const { message } = App.useApp()
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState('overview')
  const logs = useBatchedLines<LogEntry>(2000)
  const [logError, setLogError] = useState('')
  const [latest, setLatest] = useState<ContainerStats | null>(null)
  const [statsHistory, setStatsHistory] = useState<
    { time: string; cpu: number; mem: number }[]
  >([])
  const lastStatsPush = useRef(0)

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['container', id] })
    void qc.invalidateQueries({ queryKey: ['containers'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
  }

  const detail = useQuery({
    queryKey: ['container', id],
    queryFn: ({ signal }) => containersApi.inspect(id, signal),
    refetchInterval: 8000,
  })

  useEffect(() => {
    logs.clear()
    setLogError('')
  }, [activeTab, id, logs.clear])

  useEffect(() => {
    setLatest(null)
    setStatsHistory([])
    lastStatsPush.current = 0
  }, [id])

  const logsConnected = useEventStream(activeTab === 'logs' ? containersApi.logsUrl(id, 200) : null, {
    log: (d) => {
      logs.append(d as LogLine)
    },
    error: (d) => setLogError((d as { error?: string }).error ?? String(d)),
  })

  const statsConnected = useEventStream(activeTab === 'stats' ? containersApi.statsUrl(id) : null, {
    stats: (d) => {
      const st = d as ContainerStats
      setLatest(st)
      const now = Date.now()
      if (now - lastStatsPush.current < 2000) return
      lastStatsPush.current = now
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
      setStatsHistory((prev) => [
        ...prev.slice(-59),
        {
          time,
          cpu: Number(st.cpuPercent.toFixed(2)),
          mem: Number((st.memUsage / 1024 / 1024).toFixed(1)),
        },
      ])
    },
  })

  const actionMutation = useMutation({
    mutationFn: (action: string) => containersApi.action(id, action),
    onSuccess: () => {
      message.success('操作成功')
      invalidate()
    },
    onError: (err) => message.error((err as Error).message),
  })

  const removeMutation = useMutation({
    mutationFn: () => containersApi.remove(id, true),
    onSuccess: () => {
      message.success('已删除')
      void qc.invalidateQueries({ queryKey: ['containers'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
      navigate('/containers')
    },
    onError: (err) => message.error((err as Error).message),
  })

  const cpuData = useMemo(
    () => statsHistory.map((h) => ({ time: h.time, value: h.cpu })),
    [statsHistory],
  )
  const memData = useMemo(
    () => statsHistory.map((h) => ({ time: h.time, value: h.mem })),
    [statsHistory],
  )

  const d = detail.data
  const state = d?.state.status ?? ''

  const overviewTab = d ? (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Descriptions size="small" column={2} bordered>
        <Descriptions.Item label="ID" span={2}>
          <Typography.Text copyable>{d.id}</Typography.Text>
        </Descriptions.Item>
        <Descriptions.Item label="镜像">{d.config.image}</Descriptions.Item>
        <Descriptions.Item label="创建时间">{d.created}</Descriptions.Item>
        <Descriptions.Item label="状态">
          <StatusTag state={d.state.status} />
        </Descriptions.Item>
        <Descriptions.Item label="退出码">{d.state.exitCode}</Descriptions.Item>
        <Descriptions.Item label="启动时间">{d.state.startedAt}</Descriptions.Item>
        <Descriptions.Item label="结束时间">{d.state.finishedAt}</Descriptions.Item>
        <Descriptions.Item label="重启策略">
          {d.restartPolicy.name || '无'}
          {d.restartPolicy.name === 'on-failure' && d.restartPolicy.maximumRetryCount > 0
            ? `（最多 ${d.restartPolicy.maximumRetryCount} 次）`
            : ''}
        </Descriptions.Item>
        <Descriptions.Item label="PID">{d.state.pid || '-'}</Descriptions.Item>
      </Descriptions>
      <Card size="small" title="端口映射">
        <Table<PortMapping>
          rowKey={(r) => `${r.hostIp}:${r.hostPort}->${r.containerPort}/${r.protocol}`}
          size="small"
          columns={portColumns}
          dataSource={d.ports}
          pagination={false}
          scroll={{ x: 600 }}
          locale={{ emptyText: '无端口映射' }}
        />
      </Card>
      <Card size="small" title="网络">
        <Table<ContainerNetwork>
          rowKey="name"
          size="small"
          columns={networkColumns}
          dataSource={d.networks}
          pagination={false}
          scroll={{ x: 520 }}
          locale={{ emptyText: '无网络' }}
        />
      </Card>
      <Card size="small" title="挂载">
        <Table<Mount>
          rowKey={(r) => `${r.source}:${r.destination}`}
          size="small"
          columns={mountColumns}
          dataSource={d.mounts}
          pagination={false}
          scroll={{ x: 480 }}
          locale={{ emptyText: '无挂载' }}
        />
      </Card>
    </Space>
  ) : null

  const logsTab = (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      {logError && <Alert type="error" showIcon title={logError} />}
      <Space>
        <Typography.Text type={logsConnected ? 'success' : 'secondary'}>
          {logsConnected ? '日志流已连接' : '日志流未连接'}
        </Typography.Text>
        <Button size="small" onClick={() => logs.clear()}>
          清空
        </Button>
      </Space>
      <LogViewer lines={logs.lines} height={480} />
    </Space>
  )

  const statsTab = (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Typography.Text type={statsConnected ? 'success' : 'secondary'}>
        {statsConnected ? '统计流已连接' : '统计流未连接'}
      </Typography.Text>
      <Row gutter={16}>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic title="CPU" value={latest?.cpuPercent ?? 0} precision={2} suffix="%" />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="内存"
              value={latest ? formatBytes(latest.memUsage) : '-'}
              suffix={latest ? `/ ${formatBytes(latest.memLimit)}` : undefined}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="网络 I/O"
              value={latest ? `↓ ${formatBytes(latest.netRx)} ↑ ${formatBytes(latest.netTx)}` : '-'}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="块 I/O"
              value={latest ? `读 ${formatBytes(latest.blockRead)} 写 ${formatBytes(latest.blockWrite)}` : '-'}
            />
          </Card>
        </Col>
      </Row>
      <Row gutter={16}>
        <Col xs={24} lg={12}>
          <Card size="small" title="CPU 使用率 (%)">
            {cpuData.length > 0 ? (
              <TrendLine data={cpuData} height={200} />
            ) : (
              <Typography.Text type="secondary">等待采样…</Typography.Text>
            )}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title="内存占用 (MiB)">
            {memData.length > 0 ? (
              <TrendLine data={memData} height={200} />
            ) : (
              <Typography.Text type="secondary">等待采样…</Typography.Text>
            )}
          </Card>
        </Col>
      </Row>
    </Space>
  )

  const configTab = d ? (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Card size="small" title="环境变量">
        <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
          {d.config.env.length ? d.config.env.join('\n') : '无'}
        </pre>
      </Card>
      <Card size="small" title="启动配置">
        <Descriptions size="small" column={1} bordered>
          <Descriptions.Item label="Entrypoint">
            {d.config.entrypoint.length ? d.config.entrypoint.join(' ') : '无'}
          </Descriptions.Item>
          <Descriptions.Item label="Cmd">
            {d.config.cmd.length ? d.config.cmd.join(' ') : '无'}
          </Descriptions.Item>
          <Descriptions.Item label="WorkingDir">{d.config.workingDir || '-'}</Descriptions.Item>
        </Descriptions>
      </Card>
      <Card size="small" title="Labels">
        <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
          {Object.keys(d.config.labels).length
            ? JSON.stringify(d.config.labels, null, 2)
            : '无'}
        </pre>
      </Card>
    </Space>
  ) : null

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Link to="/containers">
          <Button icon={<ArrowLeftOutlined />}>返回列表</Button>
        </Link>
      </Space>

      {detail.isError && (
        <Alert
          type="error"
          showIcon
          title="获取容器详情失败"
          description={(detail.error as Error).message}
        />
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Space>
          <Typography.Title level={3} style={{ margin: 0 }}>
            {d?.name ?? id}
          </Typography.Title>
          {d && <StatusTag state={state} />}
        </Space>
        {d && (
          <Space wrap>
            {state === 'running' && (
              <>
                <Button onClick={() => actionMutation.mutate('stop')}>停止</Button>
                <Button onClick={() => actionMutation.mutate('restart')}>重启</Button>
                <Button onClick={() => actionMutation.mutate('pause')}>暂停</Button>
              </>
            )}
            {state === 'paused' && (
              <>
                <Button type="primary" onClick={() => actionMutation.mutate('unpause')}>恢复</Button>
                <Button onClick={() => actionMutation.mutate('stop')}>停止</Button>
              </>
            )}
            {state !== 'running' && state !== 'paused' && (
              <Button type="primary" onClick={() => actionMutation.mutate('start')}>
                启动
              </Button>
            )}
            <Popconfirm
              title="强制终止容器？"
              onConfirm={() => actionMutation.mutate('kill')}
            >
              <Button danger>Kill</Button>
            </Popconfirm>
            <Popconfirm
              title="删除容器？"
              description="容器将被强制删除"
              okButtonProps={{ danger: true }}
              onConfirm={() => removeMutation.mutate()}
            >
              <Button danger>删除</Button>
            </Popconfirm>
          </Space>
        )}
      </div>

      <Card size="small" style={{ marginTop: 16 }} loading={detail.isLoading}>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            { key: 'overview', label: '概览', children: overviewTab },
            { key: 'logs', label: '日志', children: logsTab },
            { key: 'stats', label: '统计', children: statsTab },
            { key: 'config', label: '配置', children: configTab },
          ]}
        />
      </Card>
    </div>
  )
}
