import { api } from './client'
import type { Schemas } from './client'

export type Overview = Schemas['Overview']
export type DiskUsage = Schemas['DiskUsage']
export type Health = Schemas['Health']
export type Settings = Schemas['Settings']
export type CommandOutput = Schemas['CommandOutput']

export const systemApi = {
  health: () => api.get<Health>('/api/health'),
  overview: () => api.get<Overview>('/api/overview'),
  df: () => api.get<DiskUsage[]>('/api/system/df'),
  prune: (all: boolean, volumes: boolean) =>
    api.post<CommandOutput>('/api/system/prune', { all, volumes }),
  settings: () => api.get<Settings>('/api/settings'),
}
