import { App, Button, Layout, Menu, Segmented, Space, Typography, theme } from 'antd'
import type { MenuProps } from 'antd'
import {
  AppstoreOutlined,
  BlockOutlined,
  ContainerOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  DesktopOutlined,
  GlobalOutlined,
  MoonOutlined,
  SettingOutlined,
  SunOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LogoutOutlined } from '@ant-design/icons'
import { authApi } from '../api/auth'
import { withBase } from '../api/client'

export type ThemeMode = 'system' | 'light' | 'dark'

const menuItems: MenuProps['items'] = [
  { key: '/', icon: <DashboardOutlined />, label: '总览' },
  { key: '/containers', icon: <ContainerOutlined />, label: '容器' },
  { key: '/stacks', icon: <AppstoreOutlined />, label: '堆栈' },
  { key: '/images', icon: <BlockOutlined />, label: '镜像' },
  { key: '/networks', icon: <GlobalOutlined />, label: '网络' },
  { key: '/volumes', icon: <DatabaseOutlined />, label: '存储卷' },
  { key: '/events', icon: <ThunderboltOutlined />, label: '事件' },
  { key: '/settings', icon: <SettingOutlined />, label: '设置' },
]

function selectedKey(pathname: string): string {
  if (pathname === '/') return '/'
  const first = '/' + pathname.split('/')[1]
  return menuItems?.some((item) => item && 'key' in item && item.key === first)
    ? first
    : '/'
}

export default function AppLayout({
  mode,
  setMode,
}: {
  mode: ThemeMode
  setMode: (m: ThemeMode) => void
}) {
  const { token } = theme.useToken()
  const { message } = App.useApp()
  const navigate = useNavigate()
  const location = useLocation()
  const qc = useQueryClient()
  const auth = useQuery({ queryKey: ['auth'], queryFn: authApi.status, staleTime: Infinity })

  const logout = async () => {
    try {
      await authApi.logout()
      await qc.invalidateQueries({ queryKey: ['auth'] })
    } catch (err) {
      message.error((err as Error).message)
    }
  }

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider
        width={200}
        theme="light"
        style={{
          background: token.colorBgContainer,
          borderRight: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        <div
          style={{
            position: 'relative',
            height: 56,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            paddingInline: 18,
            fontSize: 18,
            fontWeight: 600,
            letterSpacing: 0.5,
          }}
        >
          <img src={withBase('/logo.png')} alt="dockhand" width={28} height={28} style={{ display: 'block' }} />
          dockhand
          <span
            style={{
              position: 'absolute',
              right: 12,
              bottom: 2,
              fontSize: 11,
              fontWeight: 400,
              letterSpacing: 0,
              color: token.colorTextTertiary,
            }}
          >
            v0.2.1
          </span>
        </div>
        <Menu
          mode="inline"
          selectedKeys={[selectedKey(location.pathname)]}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
          style={{ borderInlineEnd: 'none', background: 'transparent' }}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            paddingInline: 24,
            height: 56,
            lineHeight: '56px',
            background: token.colorBgContainer,
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
          }}
        >
          <Space>
            <Segmented<ThemeMode>
              value={mode}
              onChange={setMode}
              options={[
                { value: 'light', icon: <SunOutlined />, label: '浅色' },
                { value: 'dark', icon: <MoonOutlined />, label: '深色' },
                { value: 'system', icon: <DesktopOutlined />, label: '跟随系统' },
              ]}
            />
            {auth.data?.authEnabled && (
              <Button icon={<LogoutOutlined />} onClick={() => void logout()}>
                {auth.data.username || '退出'}
              </Button>
            )}
          </Space>
        </Layout.Header>
        <Layout.Content style={{ padding: 24, maxWidth: 1440, width: '100%', margin: '0 auto' }}>
          <Outlet />
        </Layout.Content>
      </Layout>
    </Layout>
  )
}

export function PageTitle({ children }: { children: React.ReactNode }) {
  return (
    <Typography.Title level={3} style={{ margin: 0 }}>
      {children}
    </Typography.Title>
  )
}
