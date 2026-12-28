import { api } from './client'
import type { Schemas } from './client'

export type AuthStatus = Schemas['AuthStatus']

export const authApi = {
  status: () => api.get<AuthStatus>('/api/auth/status'),
  login: (username: string, password: string) =>
    api.post<AuthStatus>('/api/auth/login', { username, password }),
  setup: (username: string, password: string) =>
    api.post<AuthStatus>('/api/auth/setup', { username, password }),
  logout: () => api.post<{ ok: boolean }>('/api/auth/logout'),
}
