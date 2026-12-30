import type { components } from './schema'

export type Schemas = components['schemas']

async function parseError(res: Response): Promise<string> {
  let message = `${res.status} ${res.statusText}`
  try {
    const body = (await res.json()) as { error?: string }
    if (body.error) message = body.error
  } catch {
    // non-JSON error body
  }
  return message
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** Runtime base path injected by the Go server (e.g. /app/io-github-lvxj11-dockhand in fnOS gateway mode). */
export function basePath(): string {
  return document.querySelector('meta[name="dockhand-base"]')?.getAttribute('content') ?? ''
}

/** Prefix an app-absolute path with the runtime base path. */
export function withBase(path: string): string {
  const base = basePath()
  if (!base || !path.startsWith('/')) return path
  return base + path
}

function notifyUnauthorized(path: string) {
  if (path.startsWith('/api/auth/')) return
  window.dispatchEvent(new CustomEvent('dockhand:unauthorized'))
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (init?.body) headers['Content-Type'] = 'application/json'
  const res = await fetch(withBase(path), {
    ...init,
    headers: { ...headers, ...init?.headers },
  })
  if (res.status === 401) notifyUnauthorized(path)
  if (!res.ok) throw new ApiError(await parseError(res), res.status)
  return (await res.json()) as T
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, {
      method: 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
}

export interface SSEHandlers {
  onProgress?: (line: string) => void
  onDone?: () => void
  onError?: (message: string) => void
  onEvent?: (event: string, data: string) => void
}

/** POST a JSON body and consume the text/event-stream response. */
export async function postSSE(
  path: string,
  body: unknown,
  handlers: SSEHandlers,
  signal?: AbortSignal,
): Promise<void> {
  let res: Response
  try {
    res = await fetch(withBase(path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal,
    })
  } catch (err) {
    if ((err as Error).name === 'AbortError') return
    handlers.onError?.((err as Error).message)
    return
  }
  if (res.status === 401) notifyUnauthorized(path)
  if (!res.ok || !res.body) {
    handlers.onError?.(await parseError(res))
    return
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let finished = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let pos = 0
      let idx: number
      while ((idx = buf.indexOf('\n\n', pos)) >= 0) {
        const chunk = buf.slice(pos, idx)
        pos = idx + 2
        let event = 'message'
        let data = ''
        for (const line of chunk.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim()
          else if (line.startsWith('data:')) data += line.slice(5).trim()
        }
        if (event === 'progress') {
          try {
            handlers.onProgress?.((JSON.parse(data) as { line: string }).line)
          } catch {
            handlers.onProgress?.(data)
          }
        } else if (event === 'done') {
          finished = true
          handlers.onDone?.()
        } else if (event === 'error') {
          finished = true
          let msg = data
          try {
            msg = (JSON.parse(data) as { error: string }).error
          } catch {
            // keep raw
          }
          handlers.onError?.(msg)
        } else {
          handlers.onEvent?.(event, data)
        }
      }
      if (pos > 0) buf = buf.slice(pos)
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') return
    handlers.onError?.((err as Error).message)
    return
  }
  if (!finished) handlers.onError?.('连接意外中断')
}
