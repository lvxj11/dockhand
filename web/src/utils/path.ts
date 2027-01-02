export function normalizeDirPath(raw: string): string {
  const v = raw.trim()
  if (!v) return ''
  if (!v.startsWith('/')) return v
  const parts = v.split('/').filter(Boolean)
  return parts.length ? '/' + parts.join('/') : '/'
}

export function dirnameOf(path: string): string {
  const p = path.trim()
  if (!p) return ''
  const idx = p.lastIndexOf('/')
  if (idx < 0) return ''
  return idx === 0 ? '/' : p.slice(0, idx)
}

export interface PathCrumb {
  name: string
  path: string
}

export function pathCrumbs(raw: string): PathCrumb[] {
  const p = normalizeDirPath(raw)
  if (!p.startsWith('/')) return []
  const crumbs: PathCrumb[] = [{ name: '/', path: '/' }]
  const parts = p.split('/').filter(Boolean)
  let acc = ''
  for (const part of parts) {
    acc += '/' + part
    crumbs.push({ name: part, path: acc })
  }
  return crumbs
}
