import { api } from './client'
import type { Schemas } from './client'

export type StackSummary = Schemas['StackSummary']
export type StackContainer = Schemas['StackContainer']
export type StackFile = Schemas['StackFile']
export type Ok = Schemas['Ok']

export const stacksApi = {
  list: () => api.get<StackSummary[]>('/api/stacks'),
  create: (name: string, content: string) =>
    api.post<StackSummary>('/api/stacks', { name, content }),
  reference: (name: string, dir: string) =>
    api.post<StackSummary>('/api/stacks/reference', { name, dir }),
  remove: (name: string) => api.del<Ok>(`/api/stacks/${encodeURIComponent(name)}`),
  file: (name: string) =>
    api.get<StackFile>(`/api/stacks/${encodeURIComponent(name)}/file`),
  saveFile: (name: string, content: string) =>
    api.put<Ok>(`/api/stacks/${encodeURIComponent(name)}/file`, { content }),
  ps: (name: string) =>
    api.get<StackContainer[]>(`/api/stacks/${encodeURIComponent(name)}/ps`),
  logsUrl: (name: string, tail = 200) =>
    `/api/stacks/${encodeURIComponent(name)}/logs?tail=${tail}`,
  actionPath: (
    name: string,
    action: 'up' | 'down' | 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'pull',
  ) =>
    `/api/stacks/${encodeURIComponent(name)}/${action}`,
}
