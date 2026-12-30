import { useQuery } from '@tanstack/react-query'
import { Alert, Card, Descriptions, Typography } from 'antd'
import { PageTitle } from '../../layout/AppLayout'
import { systemApi } from '../../api/system'

export default function SettingsPage() {
  const settings = useQuery({ queryKey: ['settings'], queryFn: ({ signal }) => systemApi.settings(signal) })
  const health = useQuery({ queryKey: ['health'], queryFn: ({ signal }) => systemApi.health(signal), refetchInterval: 15_000 })

  return (
    <div>
      <PageTitle>设置</PageTitle>

      {health.data && !health.data.dockerOk && (
        <Alert
          type="error"
          showIcon
          title="无法连接 Docker"
          description={health.data.error}
          style={{ marginTop: 16 }}
        />
      )}

      <Card size="small" title="面板信息" style={{ marginTop: 16 }}>
        <Descriptions size="small" column={1} bordered>
          <Descriptions.Item label="Docker">
            {health.data?.dockerOk ? `已连接 · ${health.data.dockerVersion}` : '未连接'}
          </Descriptions.Item>
          <Descriptions.Item label="堆栈目录">{settings.data?.stacksDir ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="主题">
            由浏览器本地保存（顶栏切换浅色 / 深色 / 跟随系统）
          </Descriptions.Item>
        </Descriptions>
        <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
          堆栈目录通过配置文件 程序目录下的 <code>config.toml</code> 的 <code>stacks_dir</code> 或启动参数
          <code>-stacks-dir</code> 指定；每个堆栈保存为 <code>&lt;目录&gt;/&lt;名称&gt;/compose.yaml</code>。
        </Typography.Paragraph>
      </Card>
    </div>
  )
}
