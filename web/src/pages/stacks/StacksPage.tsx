import { useEffect, useMemo, useRef, useState } from 'react'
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
  Segmented,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd'
import type { TableProps } from 'antd'
import { DownOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { Link, useNavigate } from 'react-router-dom'
import { postSSE } from '../../api/client'
import { fsApi } from '../../api/fs'
import { stacksApi, type StackSummary } from '../../api/stacks'
import StreamProgressModal from '../../components/StreamProgressModal'
import PathPickerModal, { type PickerMode } from '../../components/PathPickerModal'
import { useBatchedLines } from '../../hooks/useBatchedLines'
import type { StreamStatus } from '../../hooks/useCommandStream'
import { PageTitle } from '../../layout/AppLayout'
import { rememberRecentDir } from '../../utils/fsPickerPrefs'
import { dirnameOf } from '../../utils/path'

const DEFAULT_COMPOSE = `services:
  web:
    image: nginx:latest
    ports:
      - "8080:80"
`

type CreateMode = 'edit' | 'dir' | 'file'

function stackNameFromPath(path: string, stripExt: boolean): string {
  const base = path.replace(/\/+$/, '').split('/').pop() || ''
  let name = base.toLowerCase()
  if (stripExt) name = name.replace(/\.ya?ml$/, '')
  name = name
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[^a-z0-9]+$/, '')
    .slice(0, 63)
  return name
}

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
  const [createMode, setCreateMode] = useState<CreateMode>('edit')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerMode, setPickerMode] = useState<PickerMode>('dir')
  const [pickerInitialPath, setPickerInitialPath] = useState('')
  const [importLoading, setImportLoading] = useState(false)
  const [error, setError] = useState('')
  const [form] = Form.useForm<{ name: string; content?: string; dir?: string; importPath?: string }>()
  const [selectedKeys, setSelectedKeys] = useState<Key[]>([])
  const [streamOpen, setStreamOpen] = useState(false)
  const [streamTitle, setStreamTitle] = useState('')
  const [streamStatus, setStreamStatus] = useState<StreamStatus>('idle')
  const streamLines = useBatchedLines<string>(2000)
  const [streamError, setStreamError] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  const stacks = useQuery({
    queryKey: ['stacks'],
    queryFn: ({ signal }) => stacksApi.list(signal),
    refetchInterval: 10_000,
  })

  const runningParents = useMemo(() => {
    const dirs = new Set<string>()
    for (const s of stacks.data ?? []) {
      if (!s.status.startsWith('running') || !s.dir) continue
      const parent = dirnameOf(s.dir)
      if (parent.startsWith('/') && parent !== '/') dirs.add(parent)
    }
    return [...dirs].sort()
  }, [stacks.data])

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

  const referenceMutation = useMutation({
    mutationFn: (v: { name: string; dir: string }) => stacksApi.reference(v.name, v.dir),
    onSuccess: (res) => {
      invalidate()
      message.success('堆栈已创建')
      setCreateOpen(false)
      form.resetFields()
      navigate(`/stacks/${encodeURIComponent(res.name)}`)
    },
    onError: (err) => setError((err as Error).message),
  })

  useEffect(() => {
    if (createOpen) {
      setCreateMode('edit')
      setError('')
      form.setFieldsValue({ name: '', content: DEFAULT_COMPOSE, dir: '', importPath: '' })
    }
  }, [createOpen, form])

  const openCreate = () => {
    setError('')
    setCreateOpen(true)
  }

  const changeCreateMode = (m: CreateMode) => {
    setCreateMode(m)
    setError('')
    form.setFieldsValue({ content: m === 'edit' ? DEFAULT_COMPOSE : '' })
  }

  const openPicker = (m: PickerMode) => {
    setPickerMode(m)
    const raw = (m === 'dir' ? form.getFieldValue('dir') : form.getFieldValue('importPath')) as
      | string
      | undefined
    let initial = raw?.trim() || ''
    if (m === 'file' && initial) initial = dirnameOf(initial)
    setPickerInitialPath(initial)
    setPickerOpen(true)
  }

  const applyDirPath = (p: string) => {
    const dir = p.trim()
    form.setFieldsValue({ dir })
    if (dir && !form.getFieldValue('name')) {
      form.setFieldsValue({ name: stackNameFromPath(dir, false) })
    }
  }

  const loadYamlFile = async (rawPath: string) => {
    const p = rawPath.trim()
    if (!p) {
      message.warning('请输入 YAML 文件路径')
      return
    }
    setImportLoading(true)
    try {
      const res = await fsApi.read(p)
      form.setFieldsValue({ importPath: res.path, content: res.content })
      rememberRecentDir(dirnameOf(res.path))
      if (!form.getFieldValue('name')) {
        form.setFieldsValue({ name: stackNameFromPath(res.path, true) })
      }
      setError('')
      message.success('已加载文件内容')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setImportLoading(false)
    }
  }

  const handlePick = (p: string) => {
    setPickerOpen(false)
    if (pickerMode === 'dir') {
      applyDirPath(p)
    } else {
      void loadYamlFile(p)
    }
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
    streamLines.clear()
    setStreamError('')
    setStreamStatus('running')
    void (async () => {
      let failed = false
      for (const n of names) {
        if (ac.signal.aborted) return
        streamLines.append(`== ${n} ==`)
        await postSSE(
          stacksApi.actionPath(n, action),
          {},
          {
            onProgress: (line) => streamLines.append(`[${n}] ${line}`),
            onError: (msg) => {
              failed = true
              streamLines.append(`[${n}] 错误: ${msg}`)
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
          {row.referenced ? <Tag color="blue">引用</Tag> : !row.managed && <Tag>外部</Tag>}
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
            description={
              row.managed
                ? '将执行 docker compose down 并删除 compose 文件目录'
                : row.referenced
                  ? '将执行 docker compose down 并移除引用，不会删除原目录文件'
                  : '将执行 docker compose down，不会删除原 compose 文件'
            }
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
            onClick={openCreate}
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
          scroll={{ x: 960 }}
          locale={{ emptyText: '暂无堆栈，点击右上角新建' }}
        />
      </Card>

      <StreamProgressModal
        open={streamOpen}
        title={streamTitle}
        status={streamStatus}
        lines={streamLines.lines}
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
        confirmLoading={createMutation.isPending || referenceMutation.isPending}
        onOk={() => form.submit()}
        onCancel={() => setCreateOpen(false)}
        destroyOnHidden
      >
        {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 12 }} />}
        <Segmented<CreateMode>
          value={createMode}
          onChange={changeCreateMode}
          options={[
            { label: '编写 compose', value: 'edit' },
            { label: '引用目录', value: 'dir' },
            { label: '导入 YAML 文件', value: 'file' },
          ]}
          style={{ marginBottom: 16 }}
        />
        <Form
          form={form}
          layout="vertical"
          onValuesChange={(changed) => {
            if (!form.getFieldValue('name')) {
              if (changed.dir) {
                form.setFieldsValue({ name: stackNameFromPath(String(changed.dir), false) })
              } else if (changed.importPath) {
                form.setFieldsValue({ name: stackNameFromPath(String(changed.importPath), true) })
              }
            }
          }}
          onFinish={(v) => {
            setError('')
            const name = v.name.trim()
            if (createMode === 'dir') {
              referenceMutation.mutate({ name, dir: (v.dir ?? '').trim() })
              return
            }
            if (createMode === 'file' && !(v.content ?? '').trim()) {
              setError('请先读取 YAML 文件')
              return
            }
            createMutation.mutate({ name, content: v.content ?? '' })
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
          {createMode === 'edit' && (
            <Form.Item
              label="compose 文件"
              name="content"
              rules={[{ required: true, message: '请输入 compose 内容' }]}
            >
              <Input.TextArea rows={14} style={{ fontFamily: 'monospace', fontSize: 12 }} />
            </Form.Item>
          )}
          {createMode === 'dir' && (
            <>
              <Form.Item label="目录" required>
                <Space.Compact style={{ width: '100%' }}>
                  <Form.Item
                    name="dir"
                    noStyle
                    rules={[{ required: true, message: '请输入或选择目录' }]}
                  >
                    <Input placeholder="/vol1/docker/myapp" />
                  </Form.Item>
                  <Button onClick={() => openPicker('dir')}>浏览</Button>
                </Space.Compact>
              </Form.Item>
              <Typography.Text type="secondary">
                直接引用原目录中的 compose 文件（优先 compose.yaml / compose.yml / docker-compose.yaml /
                docker-compose.yml），不复制文件；相对路径按原目录解析，删除堆栈不会删除原目录。
              </Typography.Text>
            </>
          )}
          {createMode === 'file' && (
            <>
              <Form.Item label="YAML 文件" required>
                <Space.Compact style={{ width: '100%' }}>
                  <Form.Item
                    name="importPath"
                    noStyle
                    rules={[{ required: true, message: '请输入或选择 YAML 文件' }]}
                  >
                    <Input placeholder="/path/to/compose.yaml" />
                  </Form.Item>
                  <Button onClick={() => openPicker('file')}>浏览</Button>
                  <Button
                    loading={importLoading}
                    onClick={() => void loadYamlFile((form.getFieldValue('importPath') as string) || '')}
                  >
                    读取
                  </Button>
                </Space.Compact>
              </Form.Item>
              <Form.Item
                label="compose 内容（读取后可继续编辑）"
                name="content"
                rules={[{ required: true, message: '请先读取 YAML 文件' }]}
              >
                <Input.TextArea
                  rows={12}
                  style={{ fontFamily: 'monospace', fontSize: 12 }}
                  placeholder="选择或输入 YAML 文件后点击“读取”"
                />
              </Form.Item>
              <Typography.Text type="secondary">
                读取文件内容到编辑器，创建时保存为受管堆栈 &lt;stacks-dir&gt;/&lt;name&gt;/compose.yaml，不修改原文件。
              </Typography.Text>
            </>
          )}
        </Form>
        {createMode === 'edit' && (
          <Typography.Text type="secondary">
            新建的堆栈保存为 &lt;stacks-dir&gt;/&lt;name&gt;/compose.yaml；宿主机上已有的 compose
            项目通过 docker compose ls 自动识别，不限于该目录
          </Typography.Text>
        )}
      </Modal>
      <PathPickerModal
        open={pickerOpen}
        mode={pickerMode}
        initialPath={pickerInitialPath}
        runningParents={runningParents}
        onCancel={() => setPickerOpen(false)}
        onSelect={handlePick}
      />
    </div>
  )
}
