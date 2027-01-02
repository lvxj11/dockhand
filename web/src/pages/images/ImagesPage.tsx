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
  Tooltip,
  Typography,
} from 'antd'
import type { TableProps } from 'antd'
import { CloudDownloadOutlined, ReloadOutlined } from '@ant-design/icons'
import {
  imagesApi,
  type ImageHistoryEntry,
  type ImageSummary,
  type ImageUpdateCheck,
} from '../../api/images'
import { PageTitle } from '../../layout/AppLayout'
import { useCommandStream } from '../../hooks/useCommandStream'
import StreamProgressModal from '../../components/StreamProgressModal'

export default function ImagesPage() {
  const { message, modal } = App.useApp()
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [pullOpen, setPullOpen] = useState(false)
  const [pullAllOpen, setPullAllOpen] = useState(false)
  const [pullRef, setPullRef] = useState('')
  const [detailId, setDetailId] = useState<string | null>(null)
  const [updateChecks, setUpdateChecks] = useState<Record<string, ImageUpdateCheck>>({})
  const [updatedRefs, setUpdatedRefs] = useState<Set<string>>(new Set())
  const [tagForm] = Form.useForm<{ repo: string; tag: string }>()
  const stream = useCommandStream()

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['images'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
  }

  const images = useQuery({
    queryKey: ['images'],
    queryFn: ({ signal }) => imagesApi.list(signal),
    refetchInterval: 15_000,
  })

  const detail = useQuery({
    queryKey: ['image', detailId],
    queryFn: ({ signal }) => imagesApi.inspect(detailId!, signal),
    enabled: !!detailId,
  })

  const history = useQuery({
    queryKey: ['image-history', detailId],
    queryFn: ({ signal }) => imagesApi.history(detailId!, signal),
    enabled: !!detailId,
  })

  const removeMutation = useMutation({
    mutationFn: (id: string) => imagesApi.remove(id, true),
    onSuccess: () => {
      message.success('已删除')
      invalidate()
    },
    onError: (err) => message.error((err as Error).message),
  })

  const prune = async (all: boolean) => {
    try {
      const res = await imagesApi.prune(all)
      modal.info({
        title: all ? '清理未使用镜像' : '清理悬空镜像',
        width: 760,
        content: (
          <pre
            style={{
              margin: 0,
              whiteSpace: 'pre-wrap',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              fontSize: 12,
              lineHeight: 1.6,
            }}
          >
            {res.output || '无输出'}
          </pre>
        ),
      })
      invalidate()
    } catch (err) {
      message.error((err as Error).message)
    }
  }

  const tagMutation = useMutation({
    mutationFn: (v: { repo: string; tag: string }) => imagesApi.tag(detailId!, v.repo, v.tag),
    onSuccess: () => {
      message.success('标签已添加')
      void qc.invalidateQueries({ queryKey: ['image', detailId] })
      void qc.invalidateQueries({ queryKey: ['images'] })
      tagForm.resetFields()
    },
    onError: (err) => message.error((err as Error).message),
  })

  const checkMutation = useMutation({
    mutationFn: imagesApi.checkUpdates,
    onSuccess: (list) => {
      const map: Record<string, ImageUpdateCheck> = {}
      for (const item of list) map[item.ref] = item
      setUpdateChecks(map)
      setUpdatedRefs(new Set())
      message.success('更新检查完成')
    },
    onError: (err) => message.error((err as Error).message),
  })

  const startPull = () => {
    const ref = pullRef.trim()
    if (!ref) {
      message.warning('请输入镜像名')
      return
    }
    setUpdateChecks((prev) => {
      if (!(ref in prev)) return prev
      const next = { ...prev }
      delete next[ref]
      return next
    })
    setPullOpen(true)
    void stream.run('/api/images/pull', { ref })
  }

  const startPullAll = () => {
    setPullAllOpen(true)
    setUpdateChecks({})
    setUpdatedRefs(new Set())
    void stream.run('/api/images/pull-all', {}, {
      onEvent: (event, data) => {
        if (event !== 'updated') return
        try {
          const res = JSON.parse(data) as { updated?: string[]; failed?: string[] }
          setUpdatedRefs(new Set(res.updated ?? []))
          invalidate()
        } catch {
          // ignore malformed event
        }
      },
    })
  }

  const confirmPullAll = () => {
    modal.confirm({
      title: '更新所有镜像？',
      content:
        '将依次拉取所有带标签的镜像。只会更新本地镜像标签，不会自动重启或重建容器；运行中的容器和堆栈需要重建后才会使用新镜像。',
      onOk: startPullAll,
    })
  }

  const data = (images.data ?? []).filter((img) => {
    const kw = search.trim().toLowerCase()
    if (!kw) return true
    return (
      img.Repository.toLowerCase().includes(kw) ||
      img.Tag.toLowerCase().includes(kw) ||
      img.ID.toLowerCase().includes(kw)
    )
  })

  const columns: TableProps<ImageSummary>['columns'] = [
    {
      title: '仓库 / 标签',
      key: 'repo',
      render: (_, row) => {
        const ref = `${row.Repository}:${row.Tag}`
        const check = updateChecks[ref]
        return (
          <Space size={6} wrap>
            <span>{row.Repository}</span>
            <Tag>{row.Tag}</Tag>
            {Number(row.Containers) <= 0 && <Tag>未使用</Tag>}
            {updatedRefs.has(ref) && <Tag color="processing">本次已更新</Tag>}
            {check?.status === 'update' && <Tag color="warning">有更新</Tag>}
            {check?.status === 'latest' && <Tag color="success">已是最新</Tag>}
            {check?.status === 'local' && <Tag>本地镜像</Tag>}
            {check?.status === 'unknown' && (
              <Tooltip title={check.error || '无法获取仓库信息'}>
                <Tag>未知</Tag>
              </Tooltip>
            )}
          </Space>
        )
      },
    },
    {
      title: 'ID',
      dataIndex: 'ID',
      key: 'ID',
      width: 140,
      render: (id: string) => (
        <Typography.Text copyable={{ text: id }} style={{ fontFamily: 'monospace' }}>
          {id.replace(/^sha256:/, '').slice(0, 12)}
        </Typography.Text>
      ),
    },
    { title: '大小', dataIndex: 'Size', key: 'Size', width: 100 },
    { title: '创建时间', dataIndex: 'CreatedSince', key: 'CreatedSince', width: 160 },
    {
      title: '操作',
      key: 'actions',
      width: 140,
      render: (_, row) => (
        <Space size={4}>
          <Button size="small" type="link" onClick={() => setDetailId(row.ID)}>
            详情
          </Button>
          <Popconfirm
            title="删除镜像？"
            description="强制删除（-f），正在使用的容器可能受影响"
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

  const historyColumns: TableProps<ImageHistoryEntry>['columns'] = [
    { title: 'ID', dataIndex: 'ID', key: 'ID', width: 110, render: (v: string) => v.slice(0, 12) },
    { title: '创建时间', dataIndex: 'CreatedSince', key: 'CreatedSince', width: 120 },
    { title: '大小', dataIndex: 'Size', key: 'Size', width: 90 },
    { title: '指令', dataIndex: 'CreatedBy', key: 'CreatedBy', ellipsis: true },
  ]

  const d = detail.data

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <PageTitle>镜像</PageTitle>
        <Space wrap>
          <Button icon={<ReloadOutlined />} onClick={() => images.refetch()}>
            刷新
          </Button>
          <Button
            loading={checkMutation.isPending}
            disabled={stream.status === 'running'}
            onClick={() => checkMutation.mutate()}
          >
            检查更新
          </Button>
          <Button
            disabled={stream.status === 'running'}
            onClick={confirmPullAll}
          >
            更新所有镜像
          </Button>
          <Popconfirm title="清理悬空镜像？" onConfirm={() => prune(false)}>
            <Button>清理悬空</Button>
          </Popconfirm>
          <Popconfirm title="清理所有未被使用的镜像？" okButtonProps={{ danger: true }} onConfirm={() => prune(true)}>
            <Button>清理未使用</Button>
          </Popconfirm>
          <Button
            type="primary"
            icon={<CloudDownloadOutlined />}
            disabled={stream.status === 'running'}
            onClick={() => setPullOpen(true)}
          >
            拉取镜像
          </Button>
        </Space>
      </div>

      {images.isError && (
        <Alert
          type="error"
          showIcon
          title="获取镜像列表失败"
          description={(images.error as Error).message}
          style={{ marginTop: 16 }}
        />
      )}

      <Card size="small" style={{ marginTop: 16 }}>
        <Input.Search
          allowClear
          placeholder="搜索仓库 / 标签 / ID"
          style={{ width: 280, marginBottom: 12 }}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Table<ImageSummary>
          rowKey={(r) => `${r.ID}-${r.Repository}-${r.Tag}`}
          size="small"
          loading={images.isLoading}
          columns={columns}
          dataSource={data}
          pagination={{ pageSize: 20, showSizeChanger: false, hideOnSinglePage: true }}
          scroll={{ x: 960 }}
          locale={{ emptyText: '暂无镜像' }}
        />
      </Card>

      <Modal
        open={pullOpen && stream.status === 'idle'}
        title="拉取镜像"
        onCancel={() => {
          setPullOpen(false)
          stream.reset()
        }}
        footer={null}
        destroyOnHidden
      >
        <Space.Compact style={{ width: '100%' }}>
          <Input
            placeholder="例如 nginx:latest"
            value={pullRef}
            onChange={(e) => setPullRef(e.target.value)}
            onPressEnter={startPull}
          />
          <Button type="primary" onClick={startPull}>
            拉取
          </Button>
        </Space.Compact>
      </Modal>

      <StreamProgressModal
        open={pullOpen && stream.status !== 'idle'}
        title={`docker pull ${pullRef}`}
        status={stream.status}
        lines={stream.lines}
        error={stream.error}
        onClose={() => {
          setPullOpen(false)
          stream.reset()
        }}
        onDone={invalidate}
      />

      <StreamProgressModal
        open={pullAllOpen && stream.status !== 'idle'}
        title="更新所有镜像"
        status={stream.status}
        lines={stream.lines}
        error={stream.error}
        onClose={() => {
          setPullAllOpen(false)
          stream.reset()
          invalidate()
        }}
        onDone={invalidate}
      />

      <Drawer
        open={!!detailId}
        onClose={() => setDetailId(null)}
        title="镜像详情"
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
              <Descriptions.Item label="标签">{d.repoTags.join(', ') || '-'}</Descriptions.Item>
              <Descriptions.Item label="摘要">{d.repoDigests.join(', ') || '-'}</Descriptions.Item>
              <Descriptions.Item label="创建时间">{d.created}</Descriptions.Item>
              <Descriptions.Item label="大小">
                {(d.size / 1024 / 1024).toFixed(1)} MiB
              </Descriptions.Item>
              <Descriptions.Item label="平台">
                {d.os}/{d.architecture}
              </Descriptions.Item>
              <Descriptions.Item label="作者">{d.author || '-'}</Descriptions.Item>
              <Descriptions.Item label="Entrypoint">
                {d.config.entrypoint.join(' ') || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="Cmd">{d.config.cmd.join(' ') || '-'}</Descriptions.Item>
              <Descriptions.Item label="暴露端口">
                {d.config.exposedPorts.join(', ') || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="环境变量">
                <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                  {d.config.env.join('\n') || '-'}
                </pre>
              </Descriptions.Item>
            </Descriptions>

            <Card size="small" title="打标签">
              <Form form={tagForm} layout="inline" onFinish={(v) => tagMutation.mutate(v)}>
                <Form.Item name="repo" rules={[{ required: true, message: '仓库名' }]}>
                  <Input placeholder="仓库，如 myapp" style={{ width: 240 }} />
                </Form.Item>
                <Form.Item name="tag" rules={[{ required: true, message: '标签' }]} initialValue="latest">
                  <Input placeholder="标签" style={{ width: 120 }} />
                </Form.Item>
                <Button htmlType="submit" loading={tagMutation.isPending}>
                  添加标签
                </Button>
              </Form>
            </Card>

            <Card size="small" title="构建历史">
              <Table<ImageHistoryEntry>
                rowKey={(r, i) => `${r.ID}-${i}`}
                size="small"
                loading={history.isLoading}
                columns={historyColumns}
                dataSource={history.data}
                pagination={{ pageSize: 10, hideOnSinglePage: true }}
                scroll={{ x: 560 }}
              />
            </Card>
          </Space>
        )}
      </Drawer>
    </div>
  )
}
