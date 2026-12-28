import { api } from './client'
import type { Schemas } from './client'

export type VolumeSummary = Schemas['VolumeSummary']
export type VolumeDetail = Schemas['VolumeDetail']
export type CreateVolumeRequest = Schemas['CreateVolumeRequest']
export type Ok = Schemas['Ok']
export type CommandOutput = Schemas['CommandOutput']

export const volumesApi = {
  list: () => api.get<VolumeSummary[]>('/api/volumes'),
  inspect: (name: string) =>
    api.get<VolumeDetail>(`/api/volumes/${encodeURIComponent(name)}`),
  create: (req: CreateVolumeRequest) => api.post<VolumeDetail>('/api/volumes', req),
  remove: (name: string) => api.del<Ok>(`/api/volumes/${encodeURIComponent(name)}`),
  prune: (all: boolean) => api.post<CommandOutput>('/api/volumes/prune', { all }),
}
