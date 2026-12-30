import { api } from './client'
import type { Schemas } from './client'

export type FsEntry = Schemas['FsEntry']
export type FsList = Schemas['FsList']
export type FsFile = Schemas['FsFile']

export const fsApi = {
  list: (path: string, signal?: AbortSignal) =>
    api.get<FsList>(`/api/fs/list?path=${encodeURIComponent(path)}`, signal),
  read: (path: string, signal?: AbortSignal) =>
    api.get<FsFile>(`/api/fs/read?path=${encodeURIComponent(path)}`, signal),
}
