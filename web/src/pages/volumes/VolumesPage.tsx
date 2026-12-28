import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Card,
  Descriptions,
  Drawer,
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
import {
  volumesApi,
  type CreateVolumeRequest,
  type VolumeSummary,
} from '../../api/volumes'
import { PageTitle } from '../../layout/AppLayout'

export default function VolumesPage() {
  const { message, modal } = App.useApp()
  const qc = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [detailName, setDetailName] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [form] = Form.useForm<CreateVolumeRequest>()

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['volumes'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
  }

  const volumes = useQuery({
    queryKey: ['volumes'],
    queryFn: volumesApi.list,
    refetchInterval: 15_000,
  })

  const detail = useQuery({
    queryKey: ['volume', detailName],
    queryFn: () => volumesApi.inspect(detailName!),
    enabled: !!detailName,
  })

  const createMutation = useMutation({
    mutationFn: (req: CreateVolumeRequest) => volumesApi.create(req),
    onSuccess: () => {
      message.success('存储卷已创建')
      setCreateOpen(false)
      form.resetFields()
      invalidate()
    },
    onError: (err) => setError((err as Error).message),
  })

  const removeMutation = useMutation({
    mutationFn: (name: string) => volumesApi.remove(name),
    onSuccess: () => {
      message.success('已删除')
      invalidate()
    },
    onError: (err) => message.error((err as Error).message),
  })

  const prune = async () => {
    try {
      const res = await volumesApi.prune()
      modal.info({
        title: '清理未使用存储卷',
        content: <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{res.output || '无输出'}</pre>,
      })
      invalidate()
    } catch (err) {
      message.error((err as Error).message)
    }
  }

  const columns: TableProps<VolumeSummary>['columns'] = [
    {
      title: '名称',
      dataIndex: 'Name',
      key: 'Name',
      render: (name: string, row) => (
        <Space size={6}>
          <Button type="link" style={{ padding: 0 }} onClick={() => setDetailName(name)}>
            {name}
          </Button>
          {row.inUse && <Tag color="processing">使用中</Tag>}
        </Space>
      ),
    },
    { title: '驱动', dataIndex: 'Driver', key: 'Driver', width: 100 },
    { title: '范围', dataIndex: 'Scope', key: 'Scope', width: 90 },
    { title: '挂载点', dataIndex: 'Mountpoint', key: 'Mountpoint', ellipsis: true },
    {
      title: '操作',
      key: 'actions',
      width: 120,
      render: (_, row) => (
        <Space size={4}>
          <Button size="small" type="link" onClick={() => setDetailName(row.Name)}>
            详情
          </Button>
          <Popconfirm
            title="删除存储卷？"
            okButtonProps={{ danger: true }}
            onConfirm={() => removeMutation.mutate(row.Name)}
          >
            <Button size="small" type="link" danger>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ]

  const d = detail.data

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <PageTitle>存储卷</PageTitle>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => volumes.refetch()}>
            刷新
          </Button>
          <Popconfirm title="清理未使用的存储卷？" onConfirm={prune}>
            <Button>清理未使用</Button>
          </Popconfirm>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setError('')
              setCreateOpen(true)
            }}
          >
            创建存储卷
          </Button>
        </Space>
      </div>

      {volumes.isError && (
        <Alert
          type="error"
          showIcon
          title="获取存储卷列表失败"
          description={(volumes.error as Error).message}
          style={{ marginTop: 16 }}
        />
      )}

      <Card size="small" style={{ marginTop: 16 }}>
        <Table<VolumeSummary>
          rowKey="Name"
          size="small"
          loading={volumes.isLoading}
          columns={columns}
          dataSource={volumes.data}
          pagination={false}
          locale={{ emptyText: '暂无存储卷' }}
        />
      </Card>

      <Modal
        open={createOpen}
        title="创建存储卷"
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
          onFinish={(v) => {
            setError('')
            createMutation.mutate({ name: v.name.trim(), driver: v.driver?.trim() ?? '' })
          }}
        >
          <Form.Item
            label="名称"
            name="name"
            rules={[
              { required: true, message: '请输入存储卷名' },
              { pattern: /^[A-Za-z0-9][A-Za-z0-9_.-]*$/, message: '名称不合法' },
            ]}
          >
            <Input placeholder="例如 mydata" />
          </Form.Item>
          <Form.Item label="驱动（可选）" name="driver">
            <Input placeholder="默认 local" />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        open={!!detailName}
        onClose={() => setDetailName(null)}
        title={d?.name ?? '存储卷详情'}
        size={680}
      >
        {detail.isError && (
          <Alert type="error" showIcon title={(detail.error as Error).message} />
        )}
        {d && (
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label="名称">{d.name}</Descriptions.Item>
            <Descriptions.Item label="驱动">{d.driver}</Descriptions.Item>
            <Descriptions.Item label="范围">{d.scope}</Descriptions.Item>
            <Descriptions.Item label="挂载点">
              <Typography.Text copyable>{d.mountpoint}</Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label="创建时间">{d.createdAt || '-'}</Descriptions.Item>
            <Descriptions.Item label="Labels">
              <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                {Object.keys(d.labels).length ? JSON.stringify(d.labels, null, 2) : '无'}
              </pre>
            </Descriptions.Item>
            <Descriptions.Item label="Options">
              <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                {Object.keys(d.options).length ? JSON.stringify(d.options, null, 2) : '无'}
              </pre>
            </Descriptions.Item>
          </Descriptions>
        )}
      </Drawer>
    </div>
  )
}
