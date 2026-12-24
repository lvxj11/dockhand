import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Card,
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
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { Link, useNavigate } from 'react-router-dom'
import { stacksApi, type StackSummary } from '../../api/stacks'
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

export default function StacksPage() {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [createOpen, setCreateOpen] = useState(false)
  const [error, setError] = useState('')
  const [form] = Form.useForm<{ name: string; content: string }>()

  const stacks = useQuery({
    queryKey: ['stacks'],
    queryFn: stacksApi.list,
    refetchInterval: 10_000,
  })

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
        <Table<StackSummary>
          rowKey="name"
          size="small"
          loading={stacks.isLoading}
          columns={columns}
          dataSource={stacks.data}
          pagination={false}
          locale={{ emptyText: '暂无堆栈，点击右上角新建' }}
        />
      </Card>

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
