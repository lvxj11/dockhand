import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { App as AntApp, ConfigProvider, Result, Spin, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { Route, Routes } from 'react-router-dom'
import AppLayout, { type ThemeMode } from './layout/AppLayout'
import LoginPage from './pages/LoginPage'
import SetupPage from './pages/SetupPage'
import { authApi } from './api/auth'
import { DarkModeContext } from './theme'

const DashboardPage = lazy(() => import('./pages/dashboard/DashboardPage'))
const ContainersPage = lazy(() => import('./pages/containers/ContainersPage'))
const ContainerDetailPage = lazy(() => import('./pages/containers/ContainerDetailPage'))
const ImagesPage = lazy(() => import('./pages/images/ImagesPage'))
const StacksPage = lazy(() => import('./pages/stacks/StacksPage'))
const StackDetailPage = lazy(() => import('./pages/stacks/StackDetailPage'))
const NetworksPage = lazy(() => import('./pages/networks/NetworksPage'))
const VolumesPage = lazy(() => import('./pages/volumes/VolumesPage'))
const EventsPage = lazy(() => import('./pages/events/EventsPage'))
const SettingsPage = lazy(() => import('./pages/settings/SettingsPage'))

const THEME_KEY = 'dockhand.theme'

function loadMode(): ThemeMode {
  const saved = localStorage.getItem(THEME_KEY)
  return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system'
}

function usePrefersDark(): boolean {
  const [dark, setDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  )
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (e: MediaQueryListEvent) => setDark(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return dark
}

export default function App() {
  const [mode, setModeState] = useState<ThemeMode>(loadMode)
  const prefersDark = usePrefersDark()

  const setMode = (m: ThemeMode) => {
    setModeState(m)
    localStorage.setItem(THEME_KEY, m)
  }

  const isDark = mode === 'dark' || (mode === 'system' && prefersDark)

  const algorithm = useMemo(
    () => (isDark ? theme.darkAlgorithm : theme.defaultAlgorithm),
    [isDark],
  )

  useEffect(() => {
    document.documentElement.style.colorScheme = isDark ? 'dark' : 'light'
  }, [isDark])

  return (
    <DarkModeContext.Provider value={isDark}>
      <ConfigProvider locale={zhCN} theme={{ algorithm }}>
        <AntApp>
          <AuthGate>
            <Suspense fallback={<div style={{ padding: 64, textAlign: 'center' }}><Spin /></div>}>
              <Routes>
                <Route element={<AppLayout mode={mode} setMode={setMode} />}>
                  <Route index element={<DashboardPage />} />
                  <Route path="containers" element={<ContainersPage />} />
                  <Route path="containers/:id" element={<ContainerDetailPage />} />
                  <Route path="stacks" element={<StacksPage />} />
                  <Route path="stacks/:name" element={<StackDetailPage />} />
                  <Route path="images" element={<ImagesPage />} />
                  <Route path="networks" element={<NetworksPage />} />
                  <Route path="volumes" element={<VolumesPage />} />
                  <Route path="events" element={<EventsPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                  <Route
                    path="*"
                    element={<Result status="404" title="页面不存在" subTitle="请从左侧菜单选择功能" />}
                  />
                </Route>
              </Routes>
            </Suspense>
          </AuthGate>
        </AntApp>
      </ConfigProvider>
    </DarkModeContext.Provider>
  )
}

function AuthGate({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient()
  const status = useQuery({
    queryKey: ['auth'],
    queryFn: authApi.status,
    retry: false,
    staleTime: Infinity,
  })

  useEffect(() => {
    const onUnauthorized = () => {
      void qc.invalidateQueries({ queryKey: ['auth'] })
    }
    window.addEventListener('dockhand:unauthorized', onUnauthorized)
    return () => window.removeEventListener('dockhand:unauthorized', onUnauthorized)
  }, [qc])

  if (status.isLoading) {
    return (
      <div style={{ padding: 64, textAlign: 'center' }}>
        <Spin />
      </div>
    )
  }
  if (status.isError) {
    return (
      <Result
        status="error"
        title="无法获取登录状态"
        subTitle={(status.error as Error).message}
      />
    )
  }
  if (status.data?.setupRequired) {
    return <SetupPage />
  }
  if (!status.data?.authenticated) {
    return <LoginPage />
  }
  return <>{children}</>
}
