import { dispatch } from '@ui-sdk/core'
import type { Actor } from '../model/types'

/**
 * A UI SDK change callback reports `details.source`. `"agent"` means the
 * agent bridge made the change through `act`; every other source (mouse,
 * keyboard, touch, and so on) is the human.
 */
export function actorFromSource(source: string | undefined): Actor {
  return source === 'agent' ? 'agent' : 'human'
}

/**
 * Who is acting right now: `agent` while an `act` step runs, else `human`.
 *
 * For a UI SDK callback that reports no `details.source`, such as a menu
 * item's `onSelect`. The agent bridge runs each step inside the agent
 * source, and `dispatch` reports that source to the callback it runs.
 */
export function currentActor(): Actor {
  let actor: Actor = 'human'
  const probe = { onProbe: (_value: null, details: { source?: string }) => (actor = actorFromSource(details.source)) }
  dispatch({ options: () => probe }, 'onProbe', null, { reason: 'imperative' })
  return actor
}
