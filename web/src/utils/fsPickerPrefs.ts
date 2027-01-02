import { normalizeDirPath } from './path'

export interface PickerPrefs {
  pins: string[]
  recent: string[]
}

const STORAGE_KEY = 'dockhand.fsPicker.v1'
export const MAX_PINS = 24
export const MAX_RECENT = 12

function cleanList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const p = normalizeDirPath(item)
    if (!p.startsWith('/') || out.includes(p)) continue
    out.push(p)
    if (out.length >= max) break
  }
  return out
}

export function loadPickerPrefs(): PickerPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { pins: [], recent: [] }
    const parsed = JSON.parse(raw) as { version?: unknown; pins?: unknown; recent?: unknown }
    if (!parsed || parsed.version !== 1) return { pins: [], recent: [] }
    return {
      pins: cleanList(parsed.pins, MAX_PINS),
      recent: cleanList(parsed.recent, MAX_RECENT),
    }
  } catch {
    return { pins: [], recent: [] }
  }
}

export function savePickerPrefs(prefs: PickerPrefs): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: 1, pins: prefs.pins, recent: prefs.recent }),
    )
  } catch {
    // localStorage unavailable or full: preferences are best-effort only
  }
}

export function addRecent(prefs: PickerPrefs, dir: string): PickerPrefs {
  const p = normalizeDirPath(dir)
  if (!p.startsWith('/')) return prefs
  const recent = [p, ...prefs.recent.filter((item) => item !== p)].slice(0, MAX_RECENT)
  return { ...prefs, recent }
}

export function rememberRecentDir(dir: string): PickerPrefs {
  const current = loadPickerPrefs()
  const next = addRecent(current, dir)
  savePickerPrefs(next)
  return next
}

export function togglePinDir(
  prefs: PickerPrefs,
  dir: string,
): { prefs: PickerPrefs; pinned: boolean; limitReached: boolean } {
  const p = normalizeDirPath(dir)
  if (!p.startsWith('/')) return { prefs, pinned: false, limitReached: false }
  if (prefs.pins.includes(p)) {
    return { prefs: { ...prefs, pins: prefs.pins.filter((item) => item !== p) }, pinned: false, limitReached: false }
  }
  if (prefs.pins.length >= MAX_PINS) {
    return { prefs, pinned: false, limitReached: true }
  }
  return { prefs: { ...prefs, pins: [...prefs.pins, p] }, pinned: true, limitReached: false }
}
