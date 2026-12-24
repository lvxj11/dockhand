import { Tag } from 'antd'

const colors: Record<string, string> = {
  running: 'success',
  paused: 'warning',
  restarting: 'processing',
  exited: 'default',
  dead: 'error',
  created: 'default',
  removing: 'default',
}

export default function StatusTag({ state }: { state: string }) {
  return <Tag color={colors[state] ?? 'default'}>{state || '-'}</Tag>
}
