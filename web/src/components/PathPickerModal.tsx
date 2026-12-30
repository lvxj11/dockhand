import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Space, Spin, Typography } from 'antd'
import { ArrowUpOutlined, FileOutlined, FolderOutlined } from '@ant-design/icons'
import { fsApi } from '../api/fs'

export type PickerMode = 'dir' | 'file'

export default function PathPickerModal({
  open,
  mode,
  initialPath,
  onCancel,
  onSelect,
}: {
  open: boolean
  mode: PickerMode
  initialPath?: string
  onCancel: () => void
  onSelect: (path: string) => void
}) {
  const [current, setCurrent] = useState('')
  const [pathInput, setPathInput] = useState('')

  useEffect(() => {
    if (open) {
      const p = initialPath?.trim() || ''
      setCurrent(p)
      setPathInput(p)
    }
  }, [open, initialPath])

  const list = useQuery({
    queryKey: ['fs-list', current],
    queryFn: ({ signal }) => fsApi.list(current, signal),
    enabled: open,
    retry: false,
  })

  const go = (p: string) => {
    const v = p.trim()
    if (!v) return
    setCurrent(v)
    setPathInput(v)
  }

  const data = list.data
  const currentPath = data?.path || current
  const rowStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 10px',
    cursor: 'pointer',
    borderRadius: 4,
  }

  return (
    <Modal
      open={open}
      title={mode === 'dir' ? '选择目录' : '选择 YAML 文件'}
      width={640}
      onCancel={onCancel}
      destroyOnHidden
      footer={[
        <Button key="cancel" onClick={onCancel}>
          取消
        </Button>,
        ...(mode === 'dir'
          ? [
              <Button
                key="select"
                type="primary"
                disabled={!data}
                onClick={() => onSelect(currentPath)}
              >
                选择当前目录
              </Button>,
            ]
          : []),
      ]}
    >
      <Space.Compact style={{ width: '100%', marginBottom: 8 }}>
        <Input
          value={pathInput}
          placeholder="输入绝对路径后点击“前往”"
          onChange={(e) => setPathInput(e.target.value)}
          onPressEnter={() => go(pathInput)}
        />
        <Button onClick={() => go(pathInput)}>前往</Button>
      </Space.Compact>
      <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
        当前目录：{currentPath || '默认目录'}
      </Typography.Text>
      {list.isError && (
        <Alert
          type="error"
          showIcon
          title={(list.error as Error).message}
          style={{ marginBottom: 8 }}
        />
      )}
      <div
        style={{
          maxHeight: 360,
          minHeight: 160,
          overflow: 'auto',
          border: '1px solid #f0f0f0',
          borderRadius: 6,
          padding: 4,
        }}
      >
        {list.isLoading ? (
          <div style={{ padding: 48, textAlign: 'center' }}>
            <Spin />
          </div>
        ) : data ? (
          <>
            {data.parent && (
              <div style={rowStyle} onClick={() => go(data.parent)}>
                <ArrowUpOutlined />
                <span>..</span>
              </div>
            )}
            {data.dirs.map((d) => (
              <div key={d.path} style={rowStyle} onClick={() => go(d.path)}>
                <FolderOutlined />
                <span>{d.name}</span>
              </div>
            ))}
            {mode === 'file' &&
              data.files.map((f) => (
                <div key={f.path} style={rowStyle} onClick={() => onSelect(f.path)}>
                  <FileOutlined />
                  <span>{f.name}</span>
                </div>
              ))}
            {data.dirs.length === 0 && (mode === 'dir' || data.files.length === 0) && (
              <div style={{ padding: 32, textAlign: 'center', color: '#999' }}>空目录</div>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  )
}
