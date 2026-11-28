import { dispatch } from '@ui-sdk/core'
import type { Actor } from '../model/types'
import { actorFromSource } from './source'

/** What a widget answers when a control asks it to save a change. */
export type SaveResult = { ok: true } | { ok: false; message: string }

/** Saves a value for the actor that asked: `agent` for an `act` step, else `human`. */
export type Save<T> = (value: T, actor: Actor) => SaveResult

/** The request a custom primitive hands to its `onSave` option. */
export type SaveRequest<T> = { value: T; result?: SaveResult }

/** The `onSave` option a custom primitive calls through `dispatch`. */
export type OnSave<T> = (
  request: SaveRequest<T>,
  details: { source?: string },
) => void

/**
 * Asks the widget to save `value`, and returns its answer.
 *
 * `dispatch` runs the `onSave` option with `details.source`, which is
 * `"agent"` while an `act` step runs. So the widget learns who made the
 * change, as a value change callback does, and can still refuse it.
 */
export function saveThrough<T>(
  context: { options: () => unknown },
  value: T,
  reason: string,
  event?: Event,
): SaveResult {
  const request: SaveRequest<T> = { value }
  dispatch(context, 'onSave', request, { reason, event })
  return request.result ?? { ok: false, message: 'This control is not connected.' }
}

/** Turns a widget's `save` function into the `onSave` option of a primitive. */
export function onSaveFrom<T>(save: Save<T>): OnSave<T> {
  return (request, details) => {
    request.result = save(request.value, actorFromSource(details.source))
  }
}
