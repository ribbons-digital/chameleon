import { VisuallyHidden } from '@astryxdesign/core/VisuallyHidden'
import { createRovingFocus, definePrimitive } from '@ui-sdk/core'
import { usePart, usePrimitive, type PrimitiveHandle } from '@ui-sdk/react/primitive'
import type { ReactNode } from 'react'

/** One point of a chart in words, such as "2026-11-26: Blood sugar 132". */
export type ChartPointItem = { value: string; label: string }

type ChartPointsOptions = { points?: ChartPointItem[] }

type ChartPointsState = {
  points: ChartPointItem[]
  focused: string | null
  /** Whether keyboard focus is on a point now. */
  reading: boolean
}

/**
 * A chart's points as a list a keyboard user reads one at a time, and an
 * agent reads as items. Nothing here changes data, so the agent has no
 * actions on it.
 *
 * Built on `createRovingFocus`: Tab reaches the list, the arrow keys, Home,
 * and End move between points, and Tab leaves it.
 */
const chartPoints = definePrimitive({
  name: 'chart-points',
  options: { points: 'value' },
  controlled: [],
  state: (options: ChartPointsOptions): ChartPointsState => ({
    points: options.points ?? [],
    focused: null,
    reading: false,
  }),
  sync: (options) => ({ points: options.points ?? [] }),
  api: (context) => ({
    roving: createRovingFocus(context, {
      slot: 'point',
      key: 'focused',
      orientation: () => 'both',
    }),
    items: () => context.store.get().points,
    setReading: (reading: boolean) => context.store.set({ reading }),
  }),
  agent: { actions: [], items: (api) => api.items() },
  slots: (slot) => ({
    root: slot<{}, { focused: string | null; reading: boolean }>({
      role: 'list',
      state: (state) => ({ focused: state.focused, reading: state.reading }),
      on: {
        focusin: (_event, { api }) => api.setReading(true),
        focusout: (event, { api, el }) => {
          const next = (event as FocusEvent).relatedTarget
          if (!(next instanceof Node && el?.contains(next))) api.setReading(false)
        },
      },
    }),
    point: slot<{ value: string }>({
      props: { value: 'string' },
      role: 'listitem',
      attrs: (state, part) => ({ tabindex: part.api.roving.tabIndex(state, part) }),
      on: {
        keydown: (event, { api, el }) => {
          if (el) api.roving.keydown(event as KeyboardEvent, el)
        },
      },
      bind: (el, part) => part.api.roving.bind(el, part),
    }),
  }),
})

type Handle = PrimitiveHandle<typeof chartPoints>

/**
 * Renders the points out of sight, and `caption` shows the point that has
 * keyboard focus, so a sighted keyboard user sees it too.
 */
export function ChartPoints({
  points,
  caption,
}: {
  points: ChartPointItem[]
  caption: (label: string) => ReactNode
}) {
  const handle = usePrimitive(chartPoints, { points })
  return usePart(
    handle,
    'root',
    {},
    {
      'aria-label': 'Chart points',
      style: { display: 'block' },
      children: (state: { focused: string | null; reading: boolean }) => {
        const focused = points.find((point) => point.value === state.focused)
        return (
          <>
            <VisuallyHidden>
              {points.map((point) => (
                <Point key={point.value} handle={handle} point={point} />
              ))}
            </VisuallyHidden>
            {state.reading && focused ? caption(focused.label) : null}
          </>
        )
      },
    },
    'span',
  )
}

function Point({ handle, point }: { handle: Handle; point: ChartPointItem }) {
  return usePart(handle, 'point', { value: point.value }, { children: point.label }, 'span')
}
