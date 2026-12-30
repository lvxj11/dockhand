import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  App,
  Button,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
} from 'antd'
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { containersApi, type CreateContainerRequest } from '../../api/containers'
import { networksApi } from '../../api/networks'

interface PortRow {
  host?: string
  container?: string
  protocol?: string
}

interface EnvRow {
  entry?: string
}

interface VolumeRow {
  host?: string
  container?: string
  readOnly?: boolean
}

const NO_ADVANCED_NETWORKS = new Set(['', 'bridge', 'host', 'none'])

function supportsAdvancedNetwork(name: string | undefined, driver: string | undefined): boolean {
  if (!name || NO_ADVANCED_NETWORKS.has(name)) return false
  return driver !== 'host' && driver !== 'none'
}

function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(/[\s,]+/)
    .map((alias) => alias.trim())
    .filter(Boolean)
}

interface FormValues {
  image: string
  name?: string
  restartPolicy?: string
  network?: string
  dns?: string
  networkAliases?: string
  ipv4?: string
  ipv6?: string
  ports?: PortRow[]
  env?: EnvRow[]
  volumes?: VolumeRow[]
  command?: string
}

export default function CreateContainerModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const { message } = App.useApp()
  const [form] = Form.useForm<FormValues>()
  const [error, setError] = useState('')
  const qc = useQueryClient()
  const navigate = useNavigate()

  const networks = useQuery({
    queryKey: ['networks'],
    queryFn: ({ signal }) => networksApi.list(signal),
    enabled: open,
    staleTime: 15_000,
  })
  const networkName = Form.useWatch('network', form)
  const networkList = networks.data ?? []
  const selectedNetwork = networkList.find((n) => n.Name === networkName)
  const supportsAdvanced = supportsAdvancedNetwork(networkName, selectedNetwork?.Driver)
  const supportsIpv6 = supportsAdvanced && selectedNetwork?.IPv6 === 'true'
  const networkOptions = [
    { value: '', label: '默认（bridge）' },
    ...networkList
      .filter((n) => n.Name !== 'bridge')
      .map((n) => ({
        value: n.Name,
        label: n.Name === n.Driver ? n.Name : `${n.Name}（${n.Driver}）`,
      })),
  ]

  const create = useMutation({
    mutationFn: (req: CreateContainerRequest) => containersApi.create(req),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['containers'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
      message.success('容器已创建')
      form.resetFields()
      onClose()
      navigate(`/containers/${encodeURIComponent(res.id)}`)
    },
    onError: (err) => setError((err as Error).message),
  })

  const submit = (values: FormValues) => {
    setError('')
    const network = values.network?.trim() ?? ''
    const selected = networkList.find((n) => n.Name === network)
    const advanced = supportsAdvancedNetwork(network, selected?.Driver)
    const ipv6Enabled = advanced && selected?.IPv6 === 'true'
    const req: CreateContainerRequest = {
      image: values.image.trim(),
      name: values.name?.trim() ?? '',
      restartPolicy: (values.restartPolicy ?? '') as CreateContainerRequest['restartPolicy'],
      network,
      dns: splitList(values.dns),
      networkAliases: advanced ? splitList(values.networkAliases) : [],
      ipv4: advanced ? (values.ipv4?.trim() ?? '') : '',
      ipv6: ipv6Enabled ? (values.ipv6?.trim() ?? '') : '',
      ports: (values.ports ?? [])
        .filter((p) => p?.host && p?.container)
        .map((p) => ({
          host: p.host!.trim(),
          container: p.container!.trim(),
          protocol: (p.protocol ?? 'tcp') as 'tcp' | 'udp',
        })),
      env: (values.env ?? []).map((e) => e?.entry?.trim() ?? '').filter(Boolean),
      volumes: (values.volumes ?? [])
        .filter((v) => v?.host && v?.container)
        .map((v) => ({
          host: v.host!.trim(),
          container: v.container!.trim(),
          readOnly: !!v.readOnly,
        })),
      command: (values.command ?? '').split(/\s+/).filter(Boolean),
    }
    create.mutate(req)
  }

  return (
    <Modal
      open={open}
      title="新建容器"
      width={720}
      onCancel={() => {
        if (!create.isPending) onClose()
      }}
      onOk={() => form.submit()}
      okText="创建并启动"
      confirmLoading={create.isPending}
      mask={{ closable: false }}
      destroyOnHidden
    >
      {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 12 }} />}
      <Form<FormValues>
        form={form}
        layout="vertical"
        onFinish={submit}
        initialValues={{ restartPolicy: '', network: '', ports: [], env: [], volumes: [] }}
      >
        <Form.Item label="镜像" name="image" rules={[{ required: true, message: '请输入镜像名' }]}>
          <Input placeholder="例如 nginx:latest" />
        </Form.Item>
        <Space.Compact style={{ width: '100%' }}>
          <Form.Item label="容器名（可选）" name="name" style={{ flex: 1 }}>
            <Input placeholder="留空自动生成" />
          </Form.Item>
          <Form.Item label="重启策略" name="restartPolicy" style={{ flex: 1, marginLeft: 8 }}>
            <Select
              options={[
                { value: '', label: '不设置' },
                { value: 'no', label: 'no' },
                { value: 'on-failure', label: 'on-failure' },
                { value: 'always', label: 'always' },
                { value: 'unless-stopped', label: 'unless-stopped' },
              ]}
            />
          </Form.Item>
        </Space.Compact>
        <Form.Item
          label="网络"
          name="network"
          extra={supportsAdvanced ? undefined : '默认 bridge、host、none 网络不支持网络别名和静态 IP。'}
        >
          <Select
            loading={networks.isLoading}
            options={networkOptions}
            notFoundContent={networks.isError ? '获取网络列表失败' : undefined}
          />
        </Form.Item>
        <Form.Item label="DNS（可选）" name="dns" extra="多个 DNS 用逗号或空格分隔，留空使用 Docker 默认">
          <Input placeholder="例如 1.1.1.1, 8.8.8.8" />
        </Form.Item>
        {supportsAdvanced && (
          <>
            <Form.Item
              label="网络别名（可选）"
              name="networkAliases"
              extra="多个别名用逗号或空格分隔"
            >
              <Input placeholder="例如 web, api" />
            </Form.Item>
            <Space.Compact style={{ width: '100%' }}>
              <Form.Item label="静态 IPv4（可选）" name="ipv4" style={{ flex: 1 }} extra="留空由 Docker 自动分配">
                <Input placeholder="例如 172.30.0.10" />
              </Form.Item>
              {supportsIpv6 && (
                <Form.Item
                  label="静态 IPv6（可选）"
                  name="ipv6"
                  style={{ flex: 1, marginLeft: 8 }}
                  extra="留空由 Docker 自动分配"
                >
                  <Input placeholder="例如 fd00:1::10" />
                </Form.Item>
              )}
            </Space.Compact>
          </>
        )}

        <Form.Item label="端口映射（宿主机 → 容器）">
          <Form.List name="ports">
            {(fields, { add, remove }) => (
              <>
                {fields.map(({ key, name, ...rest }) => (
                  <Space key={key} align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
                    <Form.Item {...rest} name={[name, 'host']} noStyle>
                      <Input placeholder="宿主机端口" style={{ width: 130 }} />
                    </Form.Item>
                    <Form.Item {...rest} name={[name, 'container']} noStyle>
                      <Input placeholder="容器端口" style={{ width: 130 }} />
                    </Form.Item>
                    <Form.Item {...rest} name={[name, 'protocol']} noStyle>
                      <Select
                        style={{ width: 90 }}
                        options={[
                          { value: 'tcp', label: 'tcp' },
                          { value: 'udp', label: 'udp' },
                        ]}
                      />
                    </Form.Item>
                    <MinusCircleOutlined onClick={() => remove(name)} />
                  </Space>
                ))}
                <Button type="dashed" onClick={() => add({ protocol: 'tcp' })} icon={<PlusOutlined />}>
                  添加端口
                </Button>
              </>
            )}
          </Form.List>
        </Form.Item>

        <Form.Item label="环境变量（KEY=VALUE）">
          <Form.List name="env">
            {(fields, { add, remove }) => (
              <>
                {fields.map(({ key, name, ...rest }) => (
                  <Space key={key} align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
                    <Form.Item {...rest} name={[name, 'entry']} noStyle>
                      <Input placeholder="KEY=VALUE" style={{ width: 420 }} />
                    </Form.Item>
                    <MinusCircleOutlined onClick={() => remove(name)} />
                  </Space>
                ))}
                <Button type="dashed" onClick={() => add()} icon={<PlusOutlined />}>
                  添加环境变量
                </Button>
              </>
            )}
          </Form.List>
        </Form.Item>

        <Form.Item label="挂载（宿主机路径或卷名 → 容器路径）">
          <Form.List name="volumes">
            {(fields, { add, remove }) => (
              <>
                {fields.map(({ key, name, ...rest }) => (
                  <Space key={key} align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
                    <Form.Item {...rest} name={[name, 'host']} noStyle>
                      <Input placeholder="/data 或 卷名" style={{ width: 200 }} />
                    </Form.Item>
                    <Form.Item {...rest} name={[name, 'container']} noStyle>
                      <Input placeholder="/容器内路径" style={{ width: 200 }} />
                    </Form.Item>
                    <Form.Item {...rest} name={[name, 'readOnly']} valuePropName="checked" noStyle>
                      <Switch checkedChildren="只读" unCheckedChildren="读写" />
                    </Form.Item>
                    <MinusCircleOutlined onClick={() => remove(name)} />
                  </Space>
                ))}
                <Button type="dashed" onClick={() => add()} icon={<PlusOutlined />}>
                  添加挂载
                </Button>
              </>
            )}
          </Form.List>
        </Form.Item>

        <Form.Item label="启动命令（可选，覆盖镜像 CMD）" name="command">
          <Input placeholder="例如 nginx -g 'daemon off;'（按空格拆分）" />
        </Form.Item>
      </Form>
    </Modal>
  )
}
