import { createContext } from 'react'
import type { Actor } from '../model/types'

/**
 * Opens a row in its holder's edit_row dialog or drawer. The view draws
 * those windows, because their inputs and draft belong to the view.
 */
export type RowWindows = {
  openEdit: (overlayId: string, rowId: string, from: HTMLElement | null, actor: Actor) => void
  isPhone: boolean
}

export const RowWindowsContext = createContext<RowWindows | null>(null)
