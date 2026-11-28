import { useEffect, useState } from 'react'
import type { StateStorage } from 'zustand/middleware'

export type PersistHealth = 'ok' | 'quota'

let health: PersistHealth = 'ok'
const listeners = new Set<(next: PersistHealth) => void>()

function isQuotaError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === 'QuotaExceededError' || error.code === 22)
  )
}

function setHealth(next: PersistHealth): void {
  if (next === health) return
  health = next
  for (const listener of listeners) listener(next)
}

export function getPersistHealth(): PersistHealth {
  return health
}

export function subscribePersistHealth(
  listener: (next: PersistHealth) => void,
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePersistHealth(): PersistHealth {
  const [current, setCurrent] = useState(getPersistHealth)
  useEffect(() => subscribePersistHealth(setCurrent), [])
  return current
}

export const BOARD_STORAGE_KEY = 'chameleon-board-v1'
export const BOARD_BACKUP_KEY = 'chameleon-board-v1-backup'

/**
 * Set when the saved board could not be opened. The raw saved text was copied
 * to BOARD_BACKUP_KEY (when `backedUp`), and the app started an empty board.
 */
export type LoadIssue = { backedUp: boolean }

let loadIssue: LoadIssue | undefined
const loadIssueListeners = new Set<(next: LoadIssue | undefined) => void>()
/** The last raw text read from storage, so a failed conversion can back it up. */
let lastRawRead: string | null = null

function setLoadIssue(next: LoadIssue | undefined): void {
  loadIssue = next
  for (const listener of loadIssueListeners) listener(next)
}

export function getLoadIssue(): LoadIssue | undefined {
  return loadIssue
}

export function dismissLoadIssue(): void {
  setLoadIssue(undefined)
}

export function useLoadIssue(): LoadIssue | undefined {
  const [current, setCurrent] = useState(getLoadIssue)
  useEffect(() => {
    loadIssueListeners.add(setCurrent)
    return () => {
      loadIssueListeners.delete(setCurrent)
    }
  }, [])
  return current
}

/**
 * Copies the saved text that could not be opened to the backup key, before
 * the empty board replaces it. If the browser is full, the unreadable board
 * is moved instead of copied. Records the issue for the page message.
 */
export function backUpUnreadableBoard(raw: string | null = lastRawRead): void {
  let backedUp = false
  if (raw !== null) {
    try {
      localStorage.setItem(BOARD_BACKUP_KEY, raw)
      backedUp = true
    } catch {
      try {
        localStorage.removeItem(BOARD_STORAGE_KEY)
        localStorage.setItem(BOARD_BACKUP_KEY, raw)
        backedUp = true
      } catch {
        backedUp = false
      }
    }
  }
  setLoadIssue({ backedUp })
}

export function boardPersistStorage(): StateStorage {
  return {
    getItem: (name) => {
      const raw = localStorage.getItem(name)
      lastRawRead = raw
      if (raw === null) return null
      try {
        JSON.parse(raw)
      } catch {
        // Unreadable text: keep it, then load as if nothing was saved.
        backUpUnreadableBoard(raw)
        return null
      }
      return raw
    },
    setItem: (name, value) => {
      try {
        localStorage.setItem(name, value)
        setHealth('ok')
      } catch (error) {
        if (isQuotaError(error)) {
          setHealth('quota')
          return
        }
        throw error
      }
    },
    removeItem: (name) => localStorage.removeItem(name),
  }
}
