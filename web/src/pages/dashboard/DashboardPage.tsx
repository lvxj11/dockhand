import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Card, Col, Descriptions, Empty, Row, Statistic, Table, Typography } from 'antd'
import type { TableProps } from 'antd'
import { BlockOutlined, ContainerOutlined, DatabaseOutlined, GlobalOutlined } from '@ant-design/icons'
import { systemApi, type DiskUsage } from '../../api/system'
import type { Schemas } from '../../api/client'
import { PageTitle } from '../../layout/AppLayout'
import TrendLine from '../../components/TrendLine'

type StatRow = Schemas['ContainerStats']
interface Point {
  time: string
  cpu: number
  mem: number
}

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

const diskColumns: TableProps<DiskUsage>['columns'] = [
  { title: '类型', dataIndex: 'Type', key: 'Type' },
  { title: '总数', dataIndex: 'TotalCount', key: 'TotalCount', width: 80 },
  { title: '活跃', dataIndex: 'Active', key: 'Active', width: 80 },
  { title: '占用', dataIndex: 'Size', key: 'Size', width: 100 },
  { title: '可回收', dataIndex: 'Reclaimable', key: 'Reclaimable' },
]

const statsColumns: TableProps<StatRow>['columns'] = [
  { title: '名称', dataIndex: 'name', key: 'name', ellipsis: true },
  {
    title: 'CPU',
    dataIndex: 'cpuPercent',
    key: 'cpuPercent',
    width: 110,
    render: (v: number) => `${v.toFixed(2)}%`,
  },
  {
    title: '内存',
    dataIndex: 'memUsage',
    key: 'memUsage',
    render: (v: number, row) => `${formatBytes(v)} / ${formatBytes(row.memLimit)} (${row.memPercent.toFixed(1)}%)`,
  },
  {
    title: '网络 I/O',
    key: 'net',
    render: (_, row) => `↓ ${formatBytes(row.netRx)} ↑ ${formatBytes(row.netTx)}`,
  },
  {
    title: '块 I/O',
    key: 'block',
    render: (_, row) => `读 ${formatBytes(row.blockRead)} 写 ${formatBytes(row.blockWrite)}`,
  },
  { title: 'PID', dataIndex: 'pids', key: 'pids', width: 70 },
]

export default function DashboardPage() {
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: ({ signal }) => systemApi.overview(signal),
    refetchInterval: 4000,
  })

  const [history, setHistory] = useState<Point[]>([])
  const lastSample = useRef(0)
  const dataUpdatedAt = overview.dataUpdatedAt

  useEffect(() => {
    const data = overview.data
    if (!data) return
    const now = Date.now()
    if (now - lastSample.current < 10_000) return
    lastSample.current = now
    const cpu = data.stats.reduce((sum, s) => sum + s.cpuPercent, 0)
    const mem = data.stats.reduce((sum, s) => sum + s.memUsage, 0) / 1024 / 1024
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    setHistory((prev) => [...prev.slice(-59), { time, cpu, mem }])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataUpdatedAt])

  const cpuData = useMemo(
    () => history.map((h) => ({ time: h.time, value: Number(h.cpu.toFixed(2)) })),
    [history],
  )
  const memData = useMemo(
    () => history.map((h) => ({ time: h.time, value: Number(h.mem.toFixed(1)) })),
    [history],
  )

  const data = overview.data
  const latest = history[history.length - 1]

  return (
    <div>
      <PageTitle>总览</PageTitle>

      {overview.isError && (
        <Alert
          type="error"
          showIcon
          title="获取监控数据失败"
          description={(overview.error as Error).message}
          style={{ marginTop: 16 }}
        />
      )}

      {(data?.volumesError || data?.networksError || data?.diskError) && (
        <Alert
          type="warning"
          showIcon
          title="部分资源统计失败"
          description={[data?.volumesError, data?.networksError, data?.diskError]
            .filter(Boolean)
            .join('；')}
          style={{ marginTop: 16 }}
        />
      )}

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="容器（运行 / 全部）"
              value={data?.containers.running ?? 0}
              suffix={`/ ${data?.containers.total ?? 0}`}
              prefix={<ContainerOutlined />}
              loading={overview.isLoading}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="镜像"
              value={data?.images.total ?? 0}
              prefix={<BlockOutlined />}
              loading={overview.isLoading}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="存储卷"
              value={data?.volumes.total ?? 0}
              prefix={<DatabaseOutlined />}
              loading={overview.isLoading}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="网络"
              value={data?.networks.total ?? 0}
              prefix={<GlobalOutlined />}
              loading={overview.isLoading}
            />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={12}>
          <Card
            size="small"
            title="CPU 总占用（运行中容器合计）"
            extra={<Typography.Text type="secondary">{latest ? `${latest.cpu.toFixed(2)}%` : '-'}</Typography.Text>}
          >
            {cpuData.length > 0 ? (
              <TrendLine data={cpuData} height={220} />
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="等待采样…" style={{ height: 220 }} />
            )}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card
            size="small"
            title="内存总占用（运行中容器合计）"
            extra={<Typography.Text type="secondary">{latest ? `${latest.mem.toFixed(1)} MiB` : '-'}</Typography.Text>}
          >
            {memData.length > 0 ? (
              <TrendLine data={memData} height={220} />
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="等待采样…" style={{ height: 220 }} />
            )}
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={12}>
          <Card size="small" title="Docker 服务">
            <Descriptions size="small" column={2}>
              <Descriptions.Item label="版本">{data?.server.version ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="主机名">{data?.server.name ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="系统">{data?.server.os ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="内核">{data?.server.kernel ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="CPU">{data ? `${data.server.cpus} 核` : '-'}</Descriptions.Item>
              <Descriptions.Item label="内存">{data ? formatBytes(data.server.memTotal) : '-'}</Descriptions.Item>
              <Descriptions.Item label="存储驱动">{data?.server.driver ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="数据目录">{data?.server.dockerRootDir ?? '-'}</Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title="磁盘占用（docker system df）">
            <Table<DiskUsage>
              rowKey="Type"
              size="small"
              loading={overview.isLoading}
              columns={diskColumns}
              dataSource={data?.disk}
              pagination={false}
              scroll={{ x: 520 }}
            />
          </Card>
        </Col>
      </Row>

      <Card size="small" title="运行中容器资源" style={{ marginTop: 16 }}>
        {data?.statsError && (
          <Alert type="warning" showIcon title={data.statsError} style={{ marginBottom: 12 }} />
        )}
        <Table<StatRow>
          rowKey="id"
          size="small"
          loading={overview.isLoading}
          columns={statsColumns}
          dataSource={data?.stats}
          pagination={false}
          scroll={{ x: 760 }}
          locale={{ emptyText: '暂无运行中的容器' }}
        />
      </Card>
    </div>
  )
}
