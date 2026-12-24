import { useRef, useState } from 'react'
import type { Key } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Card,
  Dropdown,
  Form,
  Input,
  Modal,
  Popconfirm,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd'
import type { TableProps } from 'antd'
import { DownOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { Link, useNavigate } from 'react-router-dom'
import { postSSE } from '../../api/client'
import { stacksApi, type StackSummary } from '../../api/stacks'
import StreamProgressModal from '../../components/StreamProgressModal'
import type { StreamStatus } from '../../hooks/useCommandStream'
import { PageTitle } from '../../layout/AppLayout'

const DEFAULT_COMPOSE = `services:
  web:
    image: nginx:latest
    ports:
      - "8080:80"
`

function statusColor(status: string): string {
  if (status.startsWith('running')) return 'success'
  if (status.startsWith('exited') || status.startsWith('stopped')) return 'default'
  if (!status) return 'default'
  return 'processing'
}

type StackAction = 'up' | 'down' | 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'pull'

export default function StacksPage() {
  const { message, modal } = App.useApp()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [createOpen, setCreateOpen] = useState(false)
  const [error, setError] = useState('')
  const [form] = Form.useForm<{ name: string; content: string }>()
  const [selectedKeys, setSelectedKeys] = useState<Key[]>([])
  const [streamOpen, setStreamOpen] = useState(false)
  const [streamTitle, setStreamTitle] = useState('')
  const [streamStatus, setStreamStatus] = useState<StreamStatus>('idle')
  const [streamLines, setStreamLines] = useState<string[]>([])
  const [streamError, setStreamError] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  const stacks = useQuery({
    queryKey: ['stacks'],
    queryFn: stacksApi.list,
    refetchInterval: 10_000,
  })

  const selectedNames = selectedKeys
    .map(String)
    .filter((n) => stacks.data?.some((s) => s.name === n))
  const busy = streamStatus === 'running'

  const createMutation = useMutation({
    mutationFn: (v: { name: string; content: string }) => stacksApi.create(v.name, v.content),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['stacks'] })
      message.success('堆栈已创建')
      setCreateOpen(false)
      form.resetFields()
      navigate(`/stacks/${encodeURIComponent(res.name)}`)
    },
    onError: (err) => setError((err as Error).message),
  })

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['stacks'] })
    void qc.invalidateQueries({ queryKey: ['containers'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
  }

  const runBatch = (action: StackAction, names: string[]) => {
    if (!names.length) return
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setStreamTitle(
      names.length === 1
        ? `docker compose ${action} · ${names[0]}`
        : `docker compose ${action} · ${names.length} 个堆栈`,
    )
    setStreamOpen(true)
    setStreamLines([])
    setStreamError('')
    setStreamStatus('running')
    void (async () => {
      let failed = false
      for (const n of names) {
        if (ac.signal.aborted) return
        setStreamLines((prev) => [...prev.slice(-1999), `== ${n} ==`])
        await postSSE(
          stacksApi.actionPath(n, action),
          {},
          {
            onProgress: (line) =>
              setStreamLines((prev) => [...prev.slice(-1999), `[${n}] ${line}`]),
            onError: (msg) => {
              failed = true
              setStreamLines((prev) => [...prev.slice(-1999), `[${n}] 错误: ${msg}`])
              setStreamError((prev) => (prev ? `${prev}；${n}: ${msg}` : `${n}: ${msg}`))
            },
          },
          ac.signal,
        )
      }
      if (ac.signal.aborted) return
      setStreamStatus(failed ? 'error' : 'done')
      setSelectedKeys([])
      invalidate()
    })()
  }

  const confirmDown = (names: string[]) => {
    if (!names.length) return
    modal.confirm({
      title: '停止并移除选中的堆栈容器？',
      content:
        names.length === 1
          ? '将执行 docker compose down，移除该堆栈的容器和网络'
          : `将对 ${names.length} 个堆栈执行 docker compose down，移除容器和网络`,
      okButtonProps: { danger: true },
      onOk: () => runBatch('down', names),
    })
  }

  const removeSelected = async (names: string[]) => {
    if (!names.length) return
    let ok = 0
    const errs: string[] = []
    for (const n of names) {
      try {
        await stacksApi.remove(n)
        ok++
      } catch (err) {
        errs.push(`${n}: ${(err as Error).message}`)
      }
    }
    if (ok) message.success(`已删除 ${ok} 个堆栈`)
    if (errs.length) message.error(errs.join('；'))
    setSelectedKeys([])
    invalidate()
  }

  const confirmRemoveSelected = (names: string[]) => {
    if (!names.length) return
    const external = names.filter(
      (n) => stacks.data?.find((s) => s.name === n)?.managed === false,
    ).length
    modal.confirm({
      title: `删除选中的 ${names.length} 个堆栈？`,
      content:
        external > 0
          ? `将执行 docker compose down 并删除受管堆栈目录；其中 ${external} 个外部堆栈只执行 down，不会删除原 compose 文件`
          : '将执行 docker compose down 并删除 compose 文件目录',
      okButtonProps: { danger: true },
      onOk: () => removeSelected(names),
    })
  }

  const removeMutation = useMutation({
    mutationFn: (name: string) => stacksApi.remove(name),
    onSuccess: () => {
      message.success('堆栈已删除')
      void qc.invalidateQueries({ queryKey: ['stacks'] })
      void qc.invalidateQueries({ queryKey: ['containers'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
    },
    onError: (err) => message.error((err as Error).message),
  })

  const columns: TableProps<StackSummary>['columns'] = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (name: string, row) => (
        <Space size={6}>
          <Link to={`/stacks/${encodeURIComponent(name)}`}>{name}</Link>
          {!row.managed && <Tag>外部</Tag>}
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 180,
      render: (s: string) => <Tag color={statusColor(s)}>{s || '未启动'}</Tag>,
    },
    {
      title: '配置文件',
      dataIndex: 'configFiles',
      key: 'configFiles',
      ellipsis: true,
      render: (files: string[]) => files.join(', '),
    },
    {
      title: '操作',
      key: 'actions',
      width: 130,
      render: (_, row) => (
        <Space size={4}>
          <Button size="small" type="link" onClick={() => navigate(`/stacks/${encodeURIComponent(row.name)}`)}>
            详情
          </Button>
          <Popconfirm
            title="删除堆栈？"
            description="将执行 docker compose down 并删除 compose 文件目录"
            okButtonProps={{ danger: true }}
            onConfirm={() => removeMutation.mutate(row.name)}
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
        <PageTitle>堆栈</PageTitle>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => stacks.refetch()}>
            刷新
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setError('')
              setCreateOpen(true)
            }}
          >
            新建堆栈
          </Button>
        </Space>
      </div>

      {stacks.isError && (
        <Alert
          type="error"
          showIcon
          title="获取堆栈列表失败"
          description={(stacks.error as Error).message}
          style={{ marginTop: 16 }}
        />
      )}

      <Card size="small" style={{ marginTop: 16 }}>
        <Space wrap style={{ marginBottom: 12 }}>
          <Typography.Text type="secondary">
            {selectedNames.length ? `已选 ${selectedNames.length} 个堆栈` : '勾选堆栈后可批量操作'}
          </Typography.Text>
          <Button
            type="primary"
            disabled={!selectedNames.length || busy}
            onClick={() => runBatch('up', selectedNames)}
          >
            启动（up）
          </Button>
          <Button
            disabled={!selectedNames.length || busy}
            onClick={() => runBatch('stop', selectedNames)}
          >
            停止（stop）
          </Button>
          <Button
            disabled={!selectedNames.length || busy}
            onClick={() => runBatch('restart', selectedNames)}
          >
            重启（restart）
          </Button>
          <Button
            disabled={!selectedNames.length || busy}
            onClick={() => runBatch('pull', selectedNames)}
          >
            拉取（pull）
          </Button>
          <Dropdown
            disabled={!selectedNames.length || busy}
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
                  confirmDown(selectedNames)
                  return
                }
                runBatch(key as StackAction, selectedNames)
              },
            }}
          >
            <Button disabled={!selectedNames.length || busy}>
              更多 <DownOutlined />
            </Button>
          </Dropdown>
          <Button
            danger
            disabled={!selectedNames.length || busy}
            onClick={() => confirmRemoveSelected(selectedNames)}
          >
            删除
          </Button>
        </Space>
        <Table<StackSummary>
          rowKey="name"
          size="small"
          loading={stacks.isLoading}
          columns={columns}
          dataSource={stacks.data}
          rowSelection={{
            selectedRowKeys: selectedKeys,
            onChange: setSelectedKeys,
          }}
          pagination={false}
          locale={{ emptyText: '暂无堆栈，点击右上角新建' }}
        />
      </Card>

      <StreamProgressModal
        open={streamOpen}
        title={streamTitle}
        status={streamStatus}
        lines={streamLines}
        error={streamError}
        onClose={() => {
          abortRef.current?.abort()
          abortRef.current = null
          setStreamOpen(false)
          setStreamStatus('idle')
          invalidate()
        }}
        onDone={invalidate}
      />

      <Modal
        open={createOpen}
        title="新建堆栈"
        width={680}
        okText="创建"
        confirmLoading={createMutation.isPending}
        onOk={() => form.submit()}
        onCancel={() => setCreateOpen(false)}
        destroyOnHidden
      >
        {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 12 }} />}
        <Form
          form={form}
          layout="vertical"
          initialValues={{ content: DEFAULT_COMPOSE }}
          onFinish={(v) => {
            setError('')
            createMutation.mutate({ name: v.name.trim(), content: v.content })
          }}
        >
          <Form.Item
            label="堆栈名"
            name="name"
            rules={[
              { required: true, message: '请输入堆栈名' },
              { pattern: /^[a-z0-9][a-z0-9_-]*$/, message: '只能包含小写字母、数字、- 和 _' },
            ]}
          >
            <Input placeholder="例如 myapp" />
          </Form.Item>
          <Form.Item label="compose 文件" name="content" rules={[{ required: true, message: '请输入 compose 内容' }]}>
            <Input.TextArea rows={14} style={{ fontFamily: 'monospace', fontSize: 12 }} />
          </Form.Item>
        </Form>
        <Typography.Text type="secondary">
          新建的堆栈保存为 &lt;stacks-dir&gt;/&lt;name&gt;/compose.yaml；宿主机上已有的 compose 项目通过 docker compose ls 自动识别，不限于该目录
        </Typography.Text>
      </Modal>
    </div>
  )
}
