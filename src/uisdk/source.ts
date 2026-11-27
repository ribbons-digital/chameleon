import type { Actor } from '../model/types'

/**
 * A UI SDK change callback reports `details.source`. `"agent"` means the
 * agent bridge made the change through `act`; every other source (mouse,
 * keyboard, touch, and so on) is the human.
 */
export function actorFromSource(source: string | undefined): Actor {
  return source === 'agent' ? 'agent' : 'human'
}
