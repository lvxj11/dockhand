import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Card,
  Input,
  Popconfirm,
  Select,
  Space,
  Table,
  Typography,
} from 'antd'
import type { TableProps } from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { Link, useNavigate } from 'react-router-dom'
import { containersApi, type ContainerSummary } from '../../api/containers'
import { PageTitle } from '../../layout/AppLayout'
import StatusTag from '../../components/StatusTag'
import { useEventStream } from '../../hooks/useEventStream'
import CreateContainerModal from './CreateContainerModal'

export default function ContainersPage() {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [stateFilter, setStateFilter] = useState('all')
  const [selected, setSelected] = useState<React.Key[]>([])
  const [createOpen, setCreateOpen] = useState(false)

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['containers'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
  }

  useEventStream('/api/events', {
    docker: () => invalidate(),
  })

  const containers = useQuery({
    queryKey: ['containers'],
    queryFn: containersApi.list,
    refetchInterval: 10_000,
  })

  const actionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) =>
      containersApi.action(id, action),
    onSuccess: () => {
      message.success('操作成功')
      invalidate()
    },
    onError: (err) => message.error((err as Error).message),
  })

  const removeMutation = useMutation({
    mutationFn: (id: string) => containersApi.remove(id, true),
    onSuccess: () => {
      message.success('已删除')
      invalidate()
    },
    onError: (err) => message.error((err as Error).message),
  })

  const data = useMemo(() => {
    const list = containers.data ?? []
    const kw = search.trim().toLowerCase()
    return list.filter((c) => {
      if (stateFilter !== 'all') {
        if (stateFilter === 'stopped' && c.State === 'running') return false
        if (stateFilter !== 'stopped' && c.State !== stateFilter) return false
      }
      if (!kw) return true
      return (
        c.Names.toLowerCase().includes(kw) ||
        c.Image.toLowerCase().includes(kw) ||
        c.ID.toLowerCase().includes(kw)
      )
    })
  }, [containers.data, search, stateFilter])

  const batch = async (action: 'start' | 'stop' | 'remove') => {
    const ids = selected.map(String)
    const results = await Promise.allSettled(
      ids.map((id) => (action === 'remove' ? containersApi.remove(id, true) : containersApi.action(id, action))),
    )
    const failed = results.filter((r) => r.status === 'rejected').length
    if (failed === 0) message.success(`已处理 ${ids.length} 个容器`)
    else message.warning(`${ids.length - failed} 个成功，${failed} 个失败`)
    setSelected([])
    invalidate()
  }

  const columns: TableProps<ContainerSummary>['columns'] = [
    {
      title: '名称',
      dataIndex: 'Names',
      key: 'Names',
      ellipsis: true,
      render: (name: string, row) => (
        <Link to={`/containers/${encodeURIComponent(row.ID)}`}>{name}</Link>
      ),
    },
    { title: '镜像', dataIndex: 'Image', key: 'Image', ellipsis: true },
    {
      title: '状态',
      dataIndex: 'State',
      key: 'State',
      width: 110,
      render: (state: string) => <StatusTag state={state} />,
    },
    { title: '详情', dataIndex: 'Status', key: 'Status', ellipsis: true },
    { title: '端口', dataIndex: 'Ports', key: 'Ports', ellipsis: true, width: 200 },
    { title: '创建时间', dataIndex: 'CreatedAt', key: 'CreatedAt', width: 180, ellipsis: true },
    {
      title: '操作',
      key: 'actions',
      width: 280,
      render: (_, row) => (
        <Space size={4} wrap>
          {row.State === 'running' && (
            <>
              <Button size="small" type="link" onClick={() => actionMutation.mutate({ id: row.ID, action: 'stop' })}>
                停止
              </Button>
              <Button size="small" type="link" onClick={() => actionMutation.mutate({ id: row.ID, action: 'restart' })}>
                重启
              </Button>
              <Button size="small" type="link" onClick={() => actionMutation.mutate({ id: row.ID, action: 'pause' })}>
                暂停
              </Button>
            </>
          )}
          {row.State === 'paused' && (
            <>
              <Button size="small" type="link" onClick={() => actionMutation.mutate({ id: row.ID, action: 'unpause' })}>
                恢复
              </Button>
              <Button size="small" type="link" onClick={() => actionMutation.mutate({ id: row.ID, action: 'stop' })}>
                停止
              </Button>
            </>
          )}
          {row.State !== 'running' && row.State !== 'paused' && (
            <Button size="small" type="link" onClick={() => actionMutation.mutate({ id: row.ID, action: 'start' })}>
              启动
            </Button>
          )}
          <Button size="small" type="link" onClick={() => navigate(`/containers/${encodeURIComponent(row.ID)}`)}>
            详情
          </Button>
          <Popconfirm
            title="删除容器？"
            description="运行中的容器会被强制停止并删除"
            okButtonProps={{ danger: true }}
            onConfirm={() => removeMutation.mutate(row.ID)}
          >
            <Button size="small" type="link" danger>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ]

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <PageTitle>容器</PageTitle>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => containers.refetch()}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            新建容器
          </Button>
        </Space>
      </div>

      {containers.isError && (
        <Alert
          type="error"
          showIcon
          title="获取容器列表失败"
          description={(containers.error as Error).message}
          style={{ marginTop: 16 }}
        />
      )}

      <Card size="small" style={{ marginTop: 16 }}>
        <Space wrap style={{ marginBottom: 12, width: '100%', justifyContent: 'space-between' }}>
          <Space wrap>
            <Input.Search
              allowClear
              placeholder="搜索名称 / 镜像 / ID"
              style={{ width: 260 }}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              value={stateFilter}
              onChange={setStateFilter}
              style={{ width: 130 }}
              options={[
                { value: 'all', label: '全部状态' },
                { value: 'running', label: '运行中' },
                { value: 'paused', label: '已暂停' },
                { value: 'exited', label: '已停止' },
                { value: 'restarting', label: '重启中' },
              ]}
            />
          </Space>
          {selected.length > 0 && (
            <Space>
              <Typography.Text type="secondary">已选 {selected.length} 项</Typography.Text>
              <Button size="small" onClick={() => batch('start')}>批量启动</Button>
              <Button size="small" onClick={() => batch('stop')}>批量停止</Button>
              <Popconfirm title={`删除选中的 ${selected.length} 个容器？`} okButtonProps={{ danger: true }} onConfirm={() => batch('remove')}>
                <Button size="small" danger>批量删除</Button>
              </Popconfirm>
            </Space>
          )}
        </Space>
        <Table<ContainerSummary>
          rowKey="ID"
          size="small"
          loading={containers.isLoading}
          columns={columns}
          dataSource={data}
          rowSelection={{ selectedRowKeys: selected, onChange: setSelected }}
          pagination={{ pageSize: 20, showSizeChanger: false, hideOnSinglePage: true }}
          locale={{ emptyText: '暂无容器' }}
        />
      </Card>

      <CreateContainerModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  )
}
