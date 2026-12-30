import { api, postSSE, type SSEHandlers } from './client'
import type { Schemas } from './client'

export type ContainerSummary = Schemas['ContainerSummary']
export type ContainerDetail = Schemas['ContainerDetail']
export type CreateContainerRequest = Schemas['CreateContainerRequest']
export type ContainerStats = Schemas['ContainerStats']
export type Ok = Schemas['Ok']

export const containersApi = {
  list: (signal?: AbortSignal) => api.get<ContainerSummary[]>('/api/containers', signal),
  inspect: (id: string, signal?: AbortSignal) =>
    api.get<ContainerDetail>(`/api/containers/${encodeURIComponent(id)}`, signal),
  create: (req: CreateContainerRequest) =>
    api.post<{ id: string }>('/api/containers', req),
  action: (id: string, action: string) =>
    api.post<Ok>(`/api/containers/${encodeURIComponent(id)}/${action}`),
  remove: (id: string, force = false) =>
    api.del<Ok>(`/api/containers/${encodeURIComponent(id)}${force ? '?force=true' : ''}`),
  logsUrl: (id: string, tail = 200) =>
    `/api/containers/${encodeURIComponent(id)}/logs?tail=${tail}`,
  statsUrl: (id: string) => `/api/containers/${encodeURIComponent(id)}/stats`,
}

export type LogLine = { stream: string; line: string }

export function pullImage(ref: string, handlers: SSEHandlers, signal?: AbortSignal) {
  return postSSE('/api/images/pull', { ref }, handlers, signal)
}
