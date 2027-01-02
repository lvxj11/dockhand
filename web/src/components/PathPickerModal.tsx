import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, App, Button, Input, Modal, Space, Spin, Tooltip, Typography, theme } from 'antd'
import {
  ArrowUpOutlined,
  FileOutlined,
  FolderOutlined,
  PushpinFilled,
  PushpinOutlined,
} from '@ant-design/icons'
import { ApiError } from '../api/client'
import { fsApi } from '../api/fs'
import { systemApi } from '../api/system'
import {
  addRecent,
  loadPickerPrefs,
  MAX_PINS,
  savePickerPrefs,
  togglePinDir,
  type PickerPrefs,
} from '../utils/fsPickerPrefs'
import { normalizeDirPath, pathCrumbs } from '../utils/path'

export type PickerMode = 'dir' | 'file'

export default function PathPickerModal({
  open,
  mode,
  initialPath,
  runningParents,
  onCancel,
  onSelect,
}: {
  open: boolean
  mode: PickerMode
  initialPath?: string
  runningParents?: string[]
  onCancel: () => void
  onSelect: (path: string) => void
}) {
  const { message } = App.useApp()
  const { token } = theme.useToken()
  const [current, setCurrent] = useState('')
  const [pathInput, setPathInput] = useState('')
  const [prefs, setPrefs] = useState<PickerPrefs>(() => loadPickerPrefs())
  const pendingRecordRef = useRef(false)

  useEffect(() => {
    if (!open) return
    const stored = loadPickerPrefs()
    setPrefs(stored)
    const p = normalizeDirPath(initialPath?.trim() || stored.recent[0] || '')
    setCurrent(p)
    setPathInput(p)
    pendingRecordRef.current = false
  }, [open, initialPath])

  const list = useQuery({
    queryKey: ['fs-list', current],
    queryFn: ({ signal }) => fsApi.list(current, signal),
    enabled: open,
    retry: false,
  })

  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: ({ signal }) => systemApi.settings(signal),
    enabled: open,
    staleTime: 60_000,
  })

  const remember = (dir: string) => {
    setPrefs((prev) => {
      const next = addRecent(prev, dir)
      if (next !== prev) savePickerPrefs(next)
      return next
    })
  }

  useEffect(() => {
    if (open && list.data && pendingRecordRef.current) {
      pendingRecordRef.current = false
      remember(list.data.path)
    }
  }, [open, list.data])

  const go = (raw: string, record = false) => {
    const v = normalizeDirPath(raw)
    if (!v) return
    pendingRecordRef.current = record
    if (v === current) {
      if (record && list.data?.path) {
        pendingRecordRef.current = false
        remember(list.data.path)
      }
      setPathInput(list.data?.path || v)
      return
    }
    setCurrent(v)
    setPathInput(v)
  }

  const handleTogglePin = (path: string) => {
    const res = togglePinDir(prefs, path)
    if (res.limitReached) {
      void message.warning(`最多固定 ${MAX_PINS} 个目录`)
      return
    }
    savePickerPrefs(res.prefs)
    setPrefs(res.prefs)
  }

  const running = useMemo(() => {
    const set = new Set<string>()
    for (const raw of runningParents ?? []) {
      const p = normalizeDirPath(raw)
      if (p.startsWith('/') && p !== '/') set.add(p)
    }
    return [...set].sort()
  }, [runningParents])

  const builtins = useMemo(() => {
    const out = ['/']
    const stacksDir = normalizeDirPath(settings.data?.stacksDir || '')
    if (stacksDir.startsWith('/') && stacksDir !== '/') out.push(stacksDir)
    return out
  }, [settings.data?.stacksDir])

  const sections = useMemo(() => {
    const seen = new Set(prefs.pins)
    const take = (items: string[]) => {
      const out: string[] = []
      for (const p of items) {
        if (seen.has(p)) continue
        seen.add(p)
        out.push(p)
      }
      return out
    }
    return [
      { key: 'pins', title: '固定', items: prefs.pins, pinned: true },
      { key: 'running', title: '运行中堆栈', items: take(running), pinned: false },
      { key: 'recent', title: '最近使用', items: take(prefs.recent), pinned: false },
      { key: 'builtin', title: '常用', items: take(builtins), pinned: false },
    ].filter((s) => s.items.length > 0)
  }, [prefs, running, builtins])

  const data = list.data
  const displayPath = normalizeDirPath(data?.path || current || '')
  const crumbs = pathCrumbs(displayPath)
  const error = list.error as Error | null
  const errorStatus = error instanceof ApiError ? error.status : 0
  const errorTitle =
    errorStatus === 403
      ? '无权限访问该目录'
      : errorStatus === 404
        ? '目录不存在或已被移除'
        : (error?.message ?? '')

  const rowStyle: CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 10px',
    cursor: 'pointer',
    borderRadius: 4,
  }

  const placeRow = (path: string, pinned: boolean) => {
    const active = displayPath === path
    return (
      <div
        key={path}
        style={{
          display: 'flex',
          alignItems: 'center',
          borderRadius: 4,
          background: active ? token.colorPrimaryBg : 'transparent',
        }}
      >
        <button
          type="button"
          title={path}
          onClick={() => go(path, true)}
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '5px 6px',
            border: 0,
            background: 'transparent',
            color: token.colorText,
            cursor: 'pointer',
            font: 'inherit',
            textAlign: 'left',
          }}
        >
          <FolderOutlined style={{ flexShrink: 0, color: token.colorTextSecondary }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {path}
          </span>
        </button>
        <Tooltip title={pinned ? '取消固定' : '固定到顶部'}>
          <Button
            type="text"
            size="small"
            aria-label={pinned ? '取消固定' : '固定到顶部'}
            icon={pinned ? <PushpinFilled /> : <PushpinOutlined />}
            onClick={(e) => {
              e.stopPropagation()
              handleTogglePin(path)
            }}
            style={{
              flexShrink: 0,
              color: pinned ? token.colorPrimary : token.colorTextTertiary,
            }}
          />
        </Tooltip>
      </div>
    )
  }

  return (
    <Modal
      open={open}
      title={mode === 'dir' ? '选择目录' : '选择 YAML 文件'}
      width={820}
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
                onClick={() => {
                  if (!data) return
                  remember(data.path)
                  onSelect(data.path)
                }}
              >
                选择当前目录
              </Button>,
            ]
          : []),
      ]}
    >
      <div style={{ display: 'flex', gap: 12 }}>
        <aside
          style={{
            width: 220,
            flexShrink: 0,
            borderRight: `1px solid ${token.colorBorderSecondary}`,
            paddingRight: 12,
            maxHeight: 440,
            overflowY: 'auto',
          }}
        >
          {sections.map((sec) => (
            <div key={sec.key} style={{ marginBottom: 12 }}>
              <Typography.Text
                type="secondary"
                style={{ display: 'block', fontSize: 12, marginBottom: 4 }}
              >
                {sec.title}
              </Typography.Text>
              {sec.items.map((p) => placeRow(p, sec.pinned))}
            </div>
          ))}
        </aside>

        <section style={{ flex: 1, minWidth: 0 }}>
          <nav
            aria-label="当前路径"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 2,
              marginBottom: 8,
              fontSize: 13,
              minHeight: 22,
            }}
          >
            {crumbs.length === 0 ? (
              <Typography.Text type="secondary">{current ? current : '默认目录'}</Typography.Text>
            ) : (
              crumbs.map((c, i) => (
                <Fragment key={c.path}>
                  {i > 0 && <span style={{ color: token.colorTextTertiary }}>›</span>}
                  {i === crumbs.length - 1 ? (
                    <Typography.Text strong>{c.name}</Typography.Text>
                  ) : (
                    <button
                      type="button"
                      onClick={() => go(c.path)}
                      style={{
                        border: 0,
                        background: 'none',
                        padding: '0 2px',
                        color: token.colorPrimary,
                        cursor: 'pointer',
                        font: 'inherit',
                      }}
                    >
                      {c.name}
                    </button>
                  )}
                </Fragment>
              ))
            )}
          </nav>

          <Space.Compact style={{ width: '100%', marginBottom: 8 }}>
            <Input
              value={pathInput}
              placeholder="输入绝对路径后点击“前往”"
              onChange={(e) => setPathInput(e.target.value)}
              onPressEnter={() => go(pathInput, true)}
            />
            <Button onClick={() => go(pathInput, true)}>前往</Button>
          </Space.Compact>

          {error && (
            <Alert
              type="error"
              showIcon
              title={errorTitle}
              description={errorStatus === 403 || errorStatus === 404 ? error?.message : undefined}
              action={
                <Button size="small" onClick={() => void list.refetch()}>
                  重试
                </Button>
              }
              style={{ marginBottom: 8 }}
            />
          )}

          <div
            style={{
              maxHeight: 360,
              minHeight: 160,
              overflow: 'auto',
              border: `1px solid ${token.colorBorderSecondary}`,
              background: token.colorBgContainer,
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
                    <ArrowUpOutlined style={{ color: token.colorTextSecondary }} />
                    <span>..</span>
                  </div>
                )}
                {data.dirs.map((d) => (
                  <div key={d.path} style={rowStyle} onClick={() => go(d.path)}>
                    <FolderOutlined style={{ color: token.colorTextSecondary }} />
                    <span>{d.name}</span>
                  </div>
                ))}
                {mode === 'file' &&
                  data.files.map((f) => (
                    <div key={f.path} style={rowStyle} onClick={() => onSelect(f.path)}>
                      <FileOutlined style={{ color: token.colorTextSecondary }} />
                      <span>{f.name}</span>
                    </div>
                  ))}
                {(mode === 'dir'
                  ? data.dirs.length === 0
                  : data.dirs.length === 0 && data.files.length === 0) && (
                  <div style={{ padding: 32, textAlign: 'center', color: token.colorTextTertiary }}>
                    {mode === 'dir' ? '没有子目录，可直接选择当前目录' : '没有可导入的 YAML 文件'}
                  </div>
                )}
                {mode === 'file' && data.files.length === 0 && data.dirs.length > 0 && (
                  <div
                    style={{
                      padding: '8px 10px',
                      fontSize: 12,
                      color: token.colorTextTertiary,
                    }}
                  >
                    当前目录没有 .yaml / .yml 文件
                  </div>
                )}
              </>
            ) : null}
          </div>
        </section>
      </div>
    </Modal>
  )
}
