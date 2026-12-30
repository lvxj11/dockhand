import { api } from './client'
import type { Schemas } from './client'

export type Overview = Schemas['Overview']
export type DiskUsage = Schemas['DiskUsage']
export type Health = Schemas['Health']
export type Settings = Schemas['Settings']
export type CommandOutput = Schemas['CommandOutput']

export const systemApi = {
  health: (signal?: AbortSignal) => api.get<Health>('/api/health', signal),
  overview: (signal?: AbortSignal) => api.get<Overview>('/api/overview', signal),
  df: (signal?: AbortSignal) => api.get<DiskUsage[]>('/api/system/df', signal),
  prune: (all: boolean, volumes: boolean) =>
    api.post<CommandOutput>('/api/system/prune', { all, volumes }),
  settings: (signal?: AbortSignal) => api.get<Settings>('/api/settings', signal),
}
