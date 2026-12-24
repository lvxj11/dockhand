import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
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

interface FormValues {
  image: string
  name?: string
  restartPolicy?: string
  network?: string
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
    const req: CreateContainerRequest = {
      image: values.image.trim(),
      name: values.name?.trim() ?? '',
      restartPolicy: (values.restartPolicy ?? '') as CreateContainerRequest['restartPolicy'],
      network: values.network?.trim() ?? '',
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
        initialValues={{ restartPolicy: '', ports: [], env: [], volumes: [] }}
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
        <Form.Item label="网络（可选）" name="network">
          <Input placeholder="默认 bridge，可填已有网络名" />
        </Form.Item>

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
