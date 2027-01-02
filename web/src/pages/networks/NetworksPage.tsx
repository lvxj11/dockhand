import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Drawer,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Typography,
} from 'antd'
import type { TableProps } from 'antd'
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import {
  networksApi,
  type CreateNetworkRequest,
  type NetworkDetail,
  type NetworkSummary,
} from '../../api/networks'
import { PageTitle } from '../../layout/AppLayout'

const BUILTIN = new Set(['bridge', 'host', 'none'])

export default function NetworksPage() {
  const { message, modal } = App.useApp()
  const qc = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [containerRef, setContainerRef] = useState('')
  const [error, setError] = useState('')
  const [form] = Form.useForm<CreateNetworkRequest>()
  const driver = Form.useWatch('driver', form)
  const enableIpv6 = Form.useWatch('enableIpv6', form)

  const interfaces = useQuery({
    queryKey: ['network-interfaces'],
    queryFn: ({ signal }) => networksApi.interfaces(signal),
    enabled: createOpen,
    staleTime: 30_000,
  })

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['networks'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
  }

  const networks = useQuery({
    queryKey: ['networks'],
    queryFn: ({ signal }) => networksApi.list(signal),
    refetchInterval: 15_000,
  })

  const detail = useQuery({
    queryKey: ['network', detailId],
    queryFn: ({ signal }) => networksApi.inspect(detailId!, signal),
    enabled: !!detailId,
  })

  const createMutation = useMutation({
    mutationFn: (req: CreateNetworkRequest) => networksApi.create(req),
    onSuccess: () => {
      message.success('网络已创建')
      setCreateOpen(false)
      form.resetFields()
      invalidate()
    },
    onError: (err) => setError((err as Error).message),
  })

  const removeMutation = useMutation({
    mutationFn: (id: string) => networksApi.remove(id),
    onSuccess: () => {
      message.success('已删除')
      invalidate()
    },
    onError: (err) => message.error((err as Error).message),
  })

  const prune = async () => {
    try {
      const res = await networksApi.prune()
      modal.info({
        title: '清理未使用网络',
        content: <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{res.output || '无输出'}</pre>,
      })
      invalidate()
    } catch (err) {
      message.error((err as Error).message)
    }
  }

  const connectMutation = useMutation({
    mutationFn: (container: string) => networksApi.connect(detailId!, container),
    onSuccess: () => {
      message.success('已连接')
      setContainerRef('')
      void qc.invalidateQueries({ queryKey: ['network', detailId] })
    },
    onError: (err) => message.error((err as Error).message),
  })

  const disconnectMutation = useMutation({
    mutationFn: (container: string) => networksApi.disconnect(detailId!, container),
    onSuccess: () => {
      message.success('已断开')
      void qc.invalidateQueries({ queryKey: ['network', detailId] })
    },
    onError: (err) => message.error((err as Error).message),
  })

  const columns: TableProps<NetworkSummary>['columns'] = [
    {
      title: '名称',
      dataIndex: 'Name',
      key: 'Name',
      render: (name: string, row) => (
        <Button type="link" style={{ padding: 0 }} onClick={() => setDetailId(row.ID)}>
          {name}
        </Button>
      ),
    },
    { title: 'ID', dataIndex: 'ID', key: 'ID', width: 150, render: (v: string) => v.slice(0, 12) },
    { title: '驱动', dataIndex: 'Driver', key: 'Driver', width: 100 },
    { title: '范围', dataIndex: 'Scope', key: 'Scope', width: 90 },
    { title: '创建时间', dataIndex: 'CreatedAt', key: 'CreatedAt', width: 160, ellipsis: true },
    {
      title: '操作',
      key: 'actions',
      width: 120,
      render: (_, row) => (
        <Space size={4}>
          <Button size="small" type="link" onClick={() => setDetailId(row.ID)}>
            详情
          </Button>
          {!BUILTIN.has(row.Name) && (
            <Popconfirm
              title="删除网络？"
              okButtonProps={{ danger: true }}
              onConfirm={() => removeMutation.mutate(row.ID)}
            >
              <Button size="small" type="link" danger>
                删除
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ]

  const detailColumns: TableProps<NetworkDetail['containers'][number]>['columns'] = [
    { title: '容器名', dataIndex: 'name', key: 'name' },
    { title: 'IPv4', dataIndex: 'ipv4', key: 'ipv4' },
    { title: 'MAC', dataIndex: 'mac', key: 'mac' },
    {
      title: '操作',
      key: 'action',
      width: 90,
      render: (_, row) => (
        <Popconfirm title={`断开 ${row.name}？`} onConfirm={() => disconnectMutation.mutate(row.name)}>
          <Button size="small" type="link" danger>
            断开
          </Button>
        </Popconfirm>
      ),
    },
  ]

  const d = detail.data

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <PageTitle>网络</PageTitle>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => networks.refetch()}>
            刷新
          </Button>
          <Popconfirm title="清理未使用的网络？" onConfirm={prune}>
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
            创建网络
          </Button>
        </Space>
      </div>

      {networks.isError && (
        <Alert
          type="error"
          showIcon
          title="获取网络列表失败"
          description={(networks.error as Error).message}
          style={{ marginTop: 16 }}
        />
      )}

      <Card size="small" style={{ marginTop: 16 }}>
        <Table<NetworkSummary>
          rowKey="ID"
          size="small"
          loading={networks.isLoading}
          columns={columns}
          dataSource={networks.data}
          pagination={false}
          scroll={{ x: 900 }}
          locale={{ emptyText: '暂无网络' }}
        />
      </Card>

      <Modal
        open={createOpen}
        title="创建网络"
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
          initialValues={{ driver: 'bridge', enableIpv6: false, internal: false }}
          onFinish={(v) => {
            setError('')
            createMutation.mutate({
              name: v.name.trim(),
              driver: v.driver ?? '',
              subnet: v.subnet?.trim() ?? '',
              enableIpv6: !!v.enableIpv6,
              ipv6Subnet: v.enableIpv6 ? (v.ipv6Subnet?.trim() ?? '') : '',
              internal: !!v.internal,
              parent:
                v.driver === 'macvlan' || v.driver === 'ipvlan' ? (v.parent?.trim() ?? '') : '',
            })
          }}
        >
          <Form.Item
            label="名称"
            name="name"
            rules={[
              { required: true, message: '请输入网络名' },
              { pattern: /^[A-Za-z0-9][A-Za-z0-9_.-]*$/, message: '名称不合法' },
            ]}
          >
            <Input placeholder="例如 mynet" />
          </Form.Item>
          <Form.Item label="驱动" name="driver">
            <Select
              options={[
                { value: 'bridge', label: 'bridge' },
                { value: 'overlay', label: 'overlay' },
                { value: 'macvlan', label: 'macvlan' },
                { value: 'ipvlan', label: 'ipvlan' },
              ]}
            />
          </Form.Item>
          <Form.Item label="子网（可选）" name="subnet">
            <Input placeholder="例如 172.30.0.0/16" />
          </Form.Item>
          <Form.Item name="enableIpv6" valuePropName="checked" style={{ marginBottom: 8 }}>
            <Checkbox>启用 IPv6</Checkbox>
          </Form.Item>
          {enableIpv6 && (
            <Form.Item
              label="IPv6 子网（可选）"
              name="ipv6Subnet"
              extra="留空由 Docker 自动分配"
              rules={[
                {
                  validator: (_, value?: string) => {
                    const v = value?.trim()
                    if (!v) return Promise.resolve()
                    const ok = /^[0-9a-fA-F:]+\/[0-9]{1,3}$/.test(v) && v.includes(':')
                    return ok ? Promise.resolve() : Promise.reject(new Error('请输入合法的 IPv6 CIDR，例如 fd00:1::/64'))
                  },
                },
              ]}
            >
              <Input placeholder="例如 fd00:1::/64" />
            </Form.Item>
          )}
          {(driver === 'macvlan' || driver === 'ipvlan') && (
            <Form.Item
              label="绑定网卡（parent，可选）"
              name="parent"
              extra="macvlan/ipvlan 绑定的宿主机网卡；留空由 Docker 自动选择"
            >
              <Select
                allowClear
                showSearch
                loading={interfaces.isLoading}
                placeholder="选择宿主机网卡"
                options={(interfaces.data ?? []).map((name) => ({ value: name, label: name }))}
                notFoundContent={interfaces.isError ? '获取网卡失败' : '未找到网卡'}
              />
            </Form.Item>
          )}
          <Form.Item
            name="internal"
            valuePropName="checked"
            style={{ marginBottom: 0 }}
            extra="内部网络仅允许本网络内的容器互相访问，不对外路由"
          >
            <Checkbox>内部网络</Checkbox>
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        open={!!detailId}
        onClose={() => setDetailId(null)}
        title={d?.name ?? '网络详情'}
        size={760}
      >
        {detail.isError && (
          <Alert type="error" showIcon title={(detail.error as Error).message} />
        )}
        {d && (
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="ID">
                <Typography.Text copyable>{d.id}</Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="驱动">{d.driver}</Descriptions.Item>
              <Descriptions.Item label="范围">{d.scope}</Descriptions.Item>
              <Descriptions.Item label="子网">
                {d.subnets.length
                  ? d.subnets.map((s) => `${s.subnet}${s.gateway ? ` (网关 ${s.gateway})` : ''}`).join('；')
                  : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="内部网络">{d.internal ? '是' : '否'}</Descriptions.Item>
              <Descriptions.Item label="IPv6">{d.enableIpv6 ? '是' : '否'}</Descriptions.Item>
              {d.options.parent && (
                <Descriptions.Item label="绑定网卡">{d.options.parent}</Descriptions.Item>
              )}
              <Descriptions.Item label="Labels">
                <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                  {Object.keys(d.labels).length ? JSON.stringify(d.labels, null, 2) : '无'}
                </pre>
              </Descriptions.Item>
            </Descriptions>

            <Card size="small" title="已连接容器">
              <Space.Compact style={{ width: '100%', marginBottom: 12 }}>
                <Input
                  placeholder="输入容器名或 ID 接入该网络"
                  value={containerRef}
                  onChange={(e) => setContainerRef(e.target.value)}
                />
                <Button
                  type="primary"
                  loading={connectMutation.isPending}
                  onClick={() => {
                    const v = containerRef.trim()
                    if (!v) {
                      message.warning('请输入容器名或 ID')
                      return
                    }
                    connectMutation.mutate(v)
                  }}
                >
                  接入
                </Button>
              </Space.Compact>
              <Table<NetworkDetail['containers'][number]>
                rowKey="id"
                size="small"
                columns={detailColumns}
                dataSource={d.containers}
                pagination={false}
                scroll={{ x: 520 }}
                locale={{ emptyText: '暂无容器接入' }}
              />
            </Card>
          </Space>
        )}
      </Drawer>
    </div>
  )
}
