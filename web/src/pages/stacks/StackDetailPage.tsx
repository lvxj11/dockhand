import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Card,
  Dropdown,
  Input,
  Popconfirm,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd'
import type { TableProps } from 'antd'
import { ArrowLeftOutlined, DownOutlined, SaveOutlined } from '@ant-design/icons'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { stacksApi, type StackContainer } from '../../api/stacks'
import LogViewer, { type LogEntry } from '../../components/LogViewer'
import StreamProgressModal from '../../components/StreamProgressModal'
import { useBatchedLines } from '../../hooks/useBatchedLines'
import { useCommandStream } from '../../hooks/useCommandStream'
import { useEventStream } from '../../hooks/useEventStream'

const psColumns: TableProps<StackContainer>['columns'] = [
  { title: '容器名', dataIndex: 'Name', key: 'Name', ellipsis: true },
  { title: '服务', dataIndex: 'Service', key: 'Service', width: 130 },
  {
    title: '状态',
    dataIndex: 'State',
    key: 'State',
    width: 110,
    render: (state: string, row) => (
      <Tag color={state === 'running' ? 'success' : 'default'}>
        {state || '-'}
        {row.Health ? ` (${row.Health})` : ''}
      </Tag>
    ),
  },
  { title: '详情', dataIndex: 'Status', key: 'Status', ellipsis: true },
  { title: '端口', dataIndex: 'Ports', key: 'Ports', ellipsis: true },
]

export default function StackDetailPage() {
  const { message, modal } = App.useApp()
  const { name = '' } = useParams()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [content, setContent] = useState('')
  const [dirty, setDirty] = useState(false)
  const [activeTab, setActiveTab] = useState('ps')
  const logs = useBatchedLines<LogEntry>(2000)
  const [logError, setLogError] = useState('')
  const [streamOpen, setStreamOpen] = useState(false)
  const [streamTitle, setStreamTitle] = useState('')
  const stream = useCommandStream()

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['stack-ps', name] })
    void qc.invalidateQueries({ queryKey: ['stacks'] })
    void qc.invalidateQueries({ queryKey: ['containers'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
  }

  const file = useQuery({
    queryKey: ['stack-file', name],
    queryFn: ({ signal }) => stacksApi.file(name, signal),
  })

  const ps = useQuery({
    queryKey: ['stack-ps', name],
    queryFn: ({ signal }) => stacksApi.ps(name, signal),
    refetchInterval: 5000,
  })

  const stacks = useQuery({
    queryKey: ['stacks'],
    queryFn: ({ signal }) => stacksApi.list(signal),
    refetchInterval: 10_000,
  })
  const stackInfo = stacks.data?.find((s) => s.name === name)
  const status = stackInfo?.status ?? ''

  useEffect(() => {
    setDirty(false)
    setContent('')
    setLogError('')
  }, [name])

  useEffect(() => {
    if (file.data && !dirty) setContent(file.data.content)
  }, [file.data, dirty])

  useEffect(() => {
    logs.clear()
    setLogError('')
  }, [activeTab, name, logs.clear])

  const logsConnected = useEventStream(activeTab === 'logs' ? stacksApi.logsUrl(name, 200) : null, {
    progress: (d) => {
      const line = (d as { line?: string }).line ?? String(d)
      logs.append({ line })
    },
    error: (d) => setLogError((d as { error?: string }).error ?? String(d)),
  })

  const saveMutation = useMutation({
    mutationFn: () => stacksApi.saveFile(name, content),
    onSuccess: () => {
      message.success('已保存')
      setDirty(false)
      void qc.invalidateQueries({ queryKey: ['stack-file', name] })
    },
    onError: (err) => message.error((err as Error).message),
  })

  const removeMutation = useMutation({
    mutationFn: () => stacksApi.remove(name),
    onSuccess: () => {
      message.success('堆栈已删除')
      void qc.invalidateQueries({ queryKey: ['stacks'] })
      void qc.invalidateQueries({ queryKey: ['containers'] })
      navigate('/stacks')
    },
    onError: (err) => message.error((err as Error).message),
  })

  type StackAction = 'up' | 'down' | 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'pull'

  const runAction = (action: StackAction) => {
    setStreamTitle(`docker compose ${action} · ${name}`)
    setStreamOpen(true)
    void stream.run(stacksApi.actionPath(name, action), {})
  }

  const psTab = (
    <Table<StackContainer>
      rowKey={(r) => r.Name || r.Service}
      size="small"
      loading={ps.isLoading}
      columns={psColumns}
      dataSource={ps.data}
      pagination={false}
      scroll={{ x: 820 }}
      locale={{ emptyText: '暂无服务实例' }}
    />
  )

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

  const fileTab = (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      {file.data?.path && (
        <Typography.Text type="secondary">文件路径：{file.data.path}</Typography.Text>
      )}
      <Input.TextArea
        rows={20}
        value={content}
        onChange={(e) => {
          setContent(e.target.value)
          setDirty(true)
        }}
        style={{ fontFamily: 'monospace', fontSize: 12 }}
      />
      <Space>
        <Button
          type="primary"
          icon={<SaveOutlined />}
          loading={saveMutation.isPending}
          disabled={!dirty}
          onClick={() => saveMutation.mutate()}
        >
          保存文件
        </Button>
        {dirty && <Typography.Text type="warning">有未保存的修改</Typography.Text>}
      </Space>
    </Space>
  )

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Link to="/stacks">
          <Button icon={<ArrowLeftOutlined />}>返回列表</Button>
        </Link>
      </Space>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Space>
          <Typography.Title level={3} style={{ margin: 0 }}>
            {name}
          </Typography.Title>
          <Tag color={status.startsWith('running') ? 'success' : 'default'}>
            {status || '未启动'}
          </Tag>
          {stackInfo && !stackInfo.managed && <Tag>外部</Tag>}
        </Space>
        <Space wrap>
          <Button type="primary" onClick={() => runAction('up')}>
            启动（up）
          </Button>
          <Button onClick={() => runAction('stop')}>停止（stop）</Button>
          <Button onClick={() => runAction('restart')}>重启（restart）</Button>
          <Button onClick={() => runAction('pull')}>拉取（pull）</Button>
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                { key: 'start', label: '启动已停止服务（start）' },
                { key: 'pause', label: '暂停（pause）' },
                { key: 'unpause', label: '恢复（unpause）' },
                { type: 'divider' },
                { key: 'down', label: '停止并移除（down）', danger: true },
              ],
              onClick: ({ key }) => {
                if (key === 'down') {
                  modal.confirm({
                    title: '停止并移除堆栈容器？',
                    content: '将执行 docker compose down，移除该堆栈的容器和网络',
                    okButtonProps: { danger: true },
                    onOk: () => runAction('down'),
                  })
                  return
                }
                runAction(key as StackAction)
              },
            }}
          >
            <Button>
              更多 <DownOutlined />
            </Button>
          </Dropdown>
          <Popconfirm
            title="删除堆栈？"
            description={
              stackInfo?.managed === false
                ? '将执行 docker compose down；外部堆栈不会删除原 compose 文件'
                : '将执行 docker compose down 并删除 compose 文件目录'
            }
            okButtonProps={{ danger: true }}
            onConfirm={() => removeMutation.mutate()}
          >
            <Button danger>删除</Button>
          </Popconfirm>
        </Space>
      </div>

      {ps.isError && (
        <Alert
          type="error"
          showIcon
          title="获取服务状态失败"
          description={(ps.error as Error).message}
          style={{ marginTop: 16 }}
        />
      )}

      <Card size="small" style={{ marginTop: 16 }}>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            { key: 'ps', label: '服务', children: psTab },
            { key: 'logs', label: '日志', children: logsTab },
            { key: 'file', label: 'compose 文件', children: fileTab },
          ]}
        />
      </Card>

      <StreamProgressModal
        open={streamOpen}
        title={streamTitle}
        status={stream.status}
        lines={stream.lines}
        error={stream.error}
        onClose={() => {
          setStreamOpen(false)
          stream.reset()
        }}
        onDone={invalidate}
      />
    </div>
  )
}
