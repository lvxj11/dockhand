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

type VolumePreset = 'local' | 'bind' | 'nfs' | 'cifs' | 'tmpfs' | 'block' | 'custom'

type VolumeFormValues = {
  name: string
  preset: VolumePreset
  bindDevice?: string
  nfsAddr?: string
  nfsPath?: string
  nfsVersion?: string
  cifsAddr?: string
  cifsPath?: string
  cifsUser?: string
  cifsPass?: string
  cifsVersion?: string
  tmpfsSize?: string
  fsType?: string
  blockDevice?: string
  customOpts?: string
}

function tokenizeOptArgs(text: string): { tokens?: string[]; error?: string } {
  const tokens: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === quote) {
        quote = null
      } else if (ch === '\\' && quote === '"' && i + 1 < text.length) {
        cur += text[++i]
      } else {
        cur += ch
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '\\' && i + 1 < text.length) {
      cur += text[++i]
      continue
    }
    if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur)
        cur = ''
      }
      continue
    }
    cur += ch
  }
  if (quote) return { error: '引号未闭合' }
  if (cur) tokens.push(cur)
  return { tokens }
}

function parseOptArgs(text: string): { options?: Record<string, string>; error?: string } {
  const cleaned = text
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n')
  const tokenized = tokenizeOptArgs(cleaned)
  if (tokenized.error) return { error: tokenized.error }
  const tokens = tokenized.tokens ?? []
  const options: Record<string, string> = {}
  for (let i = 0; i < tokens.length; i++) {
    let tok = tokens[i]
    if (tok === '--opt' || tok === '-o') {
      if (i + 1 >= tokens.length) return { error: `${tok} 后缺少 key=value` }
      tok = tokens[++i]
    } else if (tok.startsWith('--opt=')) {
      tok = tok.slice('--opt='.length)
    } else if (tok.startsWith('-o=')) {
      tok = tok.slice('-o='.length)
    }
    const eq = tok.indexOf('=')
    if (eq <= 0) return { error: `无法解析选项 ${tok}，应为 key=value` }
    const key = tok.slice(0, eq).trim()
    if (!key) return { error: '选项名不能为空' }
    options[key] = tok.slice(eq + 1)
  }
  return { options }
}

function buildCreateVolumeRequest(v: VolumeFormValues): CreateVolumeRequest {
  const options: Record<string, string> = {}
  switch (v.preset) {
    case 'bind':
      options.type = 'none'
      options.o = 'bind'
      options.device = (v.bindDevice ?? '').trim()
      break
    case 'nfs': {
      const addr = (v.nfsAddr ?? '').trim()
      const rawPath = (v.nfsPath ?? '').trim()
      const path = rawPath.startsWith(':')
        ? rawPath
        : ':' + (rawPath.startsWith('/') ? rawPath : '/' + rawPath)
      let o = `addr=${addr},rw`
      if (v.nfsVersion) o += `,nfsvers=${v.nfsVersion}`
      options.type = 'nfs'
      options.o = o
      options.device = path
      break
    }
    case 'cifs': {
      const addr = (v.cifsAddr ?? '').trim()
      const rawPath = (v.cifsPath ?? '').trim()
      const path = rawPath.startsWith('//') ? rawPath : '//' + rawPath.replace(/^\/+/, '')
      const parts = [`addr=${addr}`, `username=${(v.cifsUser ?? '').trim()}`]
      if ((v.cifsPass ?? '') !== '') parts.push(`password=${v.cifsPass}`)
      if (v.cifsVersion) parts.push(`vers=${v.cifsVersion}`)
      options.type = 'cifs'
      options.o = parts.join(',')
      options.device = path
      break
    }
    case 'tmpfs':
      options.type = 'tmpfs'
      options.device = 'tmpfs'
      if ((v.tmpfsSize ?? '').trim()) options.o = `size=${(v.tmpfsSize ?? '').trim()}`
      break
    case 'block':
      options.type = v.fsType ?? 'ext4'
      options.device = (v.blockDevice ?? '').trim()
      break
  }
  return { name: v.name.trim(), driver: 'local', options }
}

export default function VolumesPage() {
  const { message, modal } = App.useApp()
  const qc = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [pruneOpen, setPruneOpen] = useState(false)
  const [pruneAll, setPruneAll] = useState(false)
  const [detailName, setDetailName] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [form] = Form.useForm<VolumeFormValues>()
  const preset = (Form.useWatch('preset', form) ?? 'local') as VolumePreset

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['volumes'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
  }

  const volumes = useQuery({
    queryKey: ['volumes'],
    queryFn: ({ signal }) => volumesApi.list(signal),
    refetchInterval: 15_000,
  })

  const detail = useQuery({
    queryKey: ['volume', detailName],
    queryFn: ({ signal }) => volumesApi.inspect(detailName!, signal),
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

  const prune = async (all: boolean) => {
    try {
      const res = await volumesApi.prune(all)
      modal.info({
        title: all ? '清理未使用存储卷（含命名卷）' : '清理未使用存储卷',
        content: <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{res.output || '无输出'}</pre>,
      })
      invalidate()
    } catch (err) {
      message.error((err as Error).message)
    }
  }

  const unusedNames = (volumes.data ?? []).filter((v) => !v.inUse).map((v) => v.Name)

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
          {!row.inUse && <Tag>未使用</Tag>}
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
          <Button
            onClick={() => {
              setPruneAll(false)
              setPruneOpen(true)
            }}
          >
            清理未使用
          </Button>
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
          scroll={{ x: 900 }}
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
          initialValues={{ preset: 'local', tmpfsSize: '100m', fsType: 'ext4' }}
          onFinish={(v) => {
            setError('')
            if (v.preset === 'custom') {
              const parsed = parseOptArgs(v.customOpts ?? '')
              if (parsed.error) {
                setError(parsed.error)
                return
              }
              if (!parsed.options || Object.keys(parsed.options).length === 0) {
                setError('请输入至少一个 --opt 选项')
                return
              }
              createMutation.mutate({
                name: v.name.trim(),
                driver: 'local',
                options: parsed.options,
              })
              return
            }
            createMutation.mutate(buildCreateVolumeRequest(v))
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
          <Form.Item label="挂载类型" name="preset" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'local', label: '本地默认（local）' },
                { value: 'bind', label: '绑定宿主机目录' },
                { value: 'nfs', label: 'NFS 共享' },
                { value: 'cifs', label: 'CIFS / SMB 共享' },
                { value: 'tmpfs', label: 'tmpfs（内存卷）' },
                { value: 'block', label: '已有块设备 / 文件系统' },
                { value: 'custom', label: '自定义（手动输入 --opt）' },
              ]}
            />
          </Form.Item>

          {preset === 'bind' && (
            <>
              <Form.Item
                label="宿主机目录"
                name="bindDevice"
                rules={[{ required: true, message: '请输入宿主机目录绝对路径' }]}
              >
                <Input placeholder="/mnt/data" />
              </Form.Item>
              <Typography.Text type="secondary">
                使用 local 驱动以 bind 方式挂载已有目录，目录需提前创建。
              </Typography.Text>
            </>
          )}

          {preset === 'nfs' && (
            <>
              <Form.Item
                label="NFS 服务器地址"
                name="nfsAddr"
                rules={[{ required: true, message: '请输入 NFS 服务器地址' }]}
              >
                <Input placeholder="192.168.1.10" />
              </Form.Item>
              <Form.Item
                label="远程路径"
                name="nfsPath"
                rules={[{ required: true, message: '请输入 NFS 远程路径' }]}
              >
                <Input placeholder="/volume1/docker" />
              </Form.Item>
              <Form.Item label="NFS 版本" name="nfsVersion">
                <Select
                  allowClear
                  placeholder="默认"
                  options={[
                    { value: '3', label: 'NFSv3' },
                    { value: '4', label: 'NFSv4' },
                    { value: '4.1', label: 'NFSv4.1' },
                  ]}
                />
              </Form.Item>
              <Typography.Text type="secondary">
                将使用：type=nfs，o=addr=...,rw[,nfsvers=...]，device=:/路径
              </Typography.Text>
            </>
          )}

          {preset === 'cifs' && (
            <>
              <Form.Item
                label="服务器地址"
                name="cifsAddr"
                rules={[{ required: true, message: '请输入服务器地址' }]}
              >
                <Input placeholder="192.168.1.10" />
              </Form.Item>
              <Form.Item
                label="共享路径"
                name="cifsPath"
                rules={[{ required: true, message: '请输入共享路径' }]}
              >
                <Input placeholder="//server/share 或 server/share" />
              </Form.Item>
              <Form.Item
                label="用户名"
                name="cifsUser"
                rules={[{ required: true, message: '请输入用户名' }]}
              >
                <Input autoComplete="off" />
              </Form.Item>
              <Form.Item label="密码" name="cifsPass">
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Form.Item label="SMB 版本" name="cifsVersion">
                <Select
                  allowClear
                  placeholder="默认"
                  options={[
                    { value: '2.0', label: 'SMB 2.0' },
                    { value: '2.1', label: 'SMB 2.1' },
                    { value: '3.0', label: 'SMB 3.0' },
                    { value: '3.1.1', label: 'SMB 3.1.1' },
                  ]}
                />
              </Form.Item>
              <Alert
                type="warning"
                showIcon
                title="CIFS 密码会保存在 Docker 卷的 Options 中，可在卷详情查看"
                style={{ marginBottom: 8 }}
              />
            </>
          )}

          {preset === 'tmpfs' && (
            <>
              <Form.Item
                label="大小"
                name="tmpfsSize"
                rules={[{ required: true, message: '请输入大小' }]}
              >
                <Input placeholder="100m" />
              </Form.Item>
              <Typography.Text type="secondary">
                tmpfs 为内存卷，容器停止或宿主机重启后数据不保留。
              </Typography.Text>
            </>
          )}

          {preset === 'block' && (
            <>
              <Form.Item
                label="文件系统类型"
                name="fsType"
                rules={[{ required: true, message: '请选择文件系统类型' }]}
              >
                <Select
                  options={[
                    { value: 'ext4', label: 'ext4' },
                    { value: 'xfs', label: 'xfs' },
                    { value: 'btrfs', label: 'btrfs' },
                    { value: 'zfs', label: 'zfs' },
                  ]}
                />
              </Form.Item>
              <Form.Item
                label="设备路径 / 数据集"
                name="blockDevice"
                rules={[{ required: true, message: '请输入设备路径或数据集' }]}
              >
                <Input placeholder="/dev/sdb1 或 pool/dataset" />
              </Form.Item>
              <Typography.Text type="secondary">
                挂载宿主机已有的块设备、LVM 逻辑卷或 ZFS 数据集；Docker 不会自动创建它们。
              </Typography.Text>
            </>
          )}

          {preset === 'local' && (
            <Typography.Text type="secondary">
              使用内置 local 驱动，数据保存在 Docker 数据目录下的 volumes 中。
            </Typography.Text>
          )}

          {preset === 'custom' && (
            <>
              <Form.Item
                label="--opt 选项"
                name="customOpts"
                rules={[{ required: true, message: '请输入 --opt 选项' }]}
              >
                <Input.TextArea
                  rows={5}
                  style={{ fontFamily: 'monospace', fontSize: 12 }}
                  placeholder={
                    '--opt type=nfs --opt o=addr=192.168.1.10,rw --opt device=:/volume1/docker'
                  }
                />
              </Form.Item>
              <Typography.Text type="secondary">
                支持直接粘贴完整 --opt 参数（空格分隔），或每行写一个 key=value；引号可包裹含空格的值；使用内置 local 驱动。
              </Typography.Text>
            </>
          )}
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

      <Modal
        open={pruneOpen}
        title="清理未使用存储卷"
        okText="清理"
        okButtonProps={{ danger: pruneAll }}
        onOk={() => {
          setPruneOpen(false)
          void prune(pruneAll)
        }}
        onCancel={() => setPruneOpen(false)}
        destroyOnHidden
      >
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <Checkbox
            checked={pruneAll}
            onChange={(e) => setPruneAll(e.target.checked)}
          >
            同时清理未使用的命名卷（docker volume prune -a）
          </Checkbox>
          {pruneAll ? (
            <>
              <Alert
                type="warning"
                showIcon
                title="将同时删除未使用的命名卷，删除后不可恢复"
              />
              {unusedNames.length > 0 && (
                <div>
                  <Typography.Text type="secondary">当前未使用的卷：</Typography.Text>
                  <div style={{ maxHeight: 160, overflow: 'auto', marginTop: 4 }}>
                    {unusedNames.slice(0, 20).map((n) => (
                      <div key={n} style={{ fontFamily: 'monospace', fontSize: 12 }}>
                        {n}
                      </div>
                    ))}
                    {unusedNames.length > 20 && (
                      <Typography.Text type="secondary">
                        … 等共 {unusedNames.length} 个
                      </Typography.Text>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <Typography.Text type="secondary">
              仅清理未使用的匿名卷，未使用的命名卷会保留。
            </Typography.Text>
          )}
        </Space>
      </Modal>
    </div>
  )
}
