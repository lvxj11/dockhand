import { api } from './client'
import type { Schemas } from './client'

export type ImageSummary = Schemas['ImageSummary']
export type ImageDetail = Schemas['ImageDetail']
export type ImageHistoryEntry = Schemas['ImageHistoryEntry']
export type ImageUpdateCheck = Schemas['ImageUpdateCheck']
export type Ok = Schemas['Ok']
export type CommandOutput = Schemas['CommandOutput']

export const imagesApi = {
  list: (signal?: AbortSignal) => api.get<ImageSummary[]>('/api/images', signal),
  inspect: (id: string, signal?: AbortSignal) =>
    api.get<ImageDetail>(`/api/images/${encodeURIComponent(id)}`, signal),
  history: (id: string, signal?: AbortSignal) =>
    api.get<ImageHistoryEntry[]>(`/api/images/${encodeURIComponent(id)}/history`, signal),
  remove: (id: string, force = false) =>
    api.del<Ok>(`/api/images/${encodeURIComponent(id)}${force ? '?force=true' : ''}`),
  prune: (all: boolean) => api.post<CommandOutput>('/api/images/prune', { all }),
  checkUpdates: () => api.post<ImageUpdateCheck[]>('/api/images/check-updates'),
  tag: (source: string, repo: string, tag: string) =>
    api.post<Ok>('/api/images/tag', { source, repo, tag }),
}
