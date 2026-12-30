import { api } from './client'
import type { Schemas } from './client'

export type NetworkSummary = Schemas['NetworkSummary']
export type NetworkDetail = Schemas['NetworkDetail']
export type CreateNetworkRequest = Schemas['CreateNetworkRequest']
export type Ok = Schemas['Ok']
export type CommandOutput = Schemas['CommandOutput']

export const networksApi = {
  list: (signal?: AbortSignal) => api.get<NetworkSummary[]>('/api/networks', signal),
  interfaces: (signal?: AbortSignal) => api.get<string[]>('/api/networks/interfaces', signal),
  inspect: (id: string, signal?: AbortSignal) =>
    api.get<NetworkDetail>(`/api/networks/${encodeURIComponent(id)}`, signal),
  create: (req: CreateNetworkRequest) => api.post<{ id: string }>('/api/networks', req),
  remove: (id: string) => api.del<Ok>(`/api/networks/${encodeURIComponent(id)}`),
  connect: (id: string, container: string) =>
    api.post<Ok>(`/api/networks/${encodeURIComponent(id)}/connect`, { container }),
  disconnect: (id: string, container: string) =>
    api.post<Ok>(`/api/networks/${encodeURIComponent(id)}/disconnect`, { container }),
  prune: () => api.post<CommandOutput>('/api/networks/prune'),
}
