import { createTransfer, definePrimitive, type TransferDraft, type TransferLists } from '@ui-sdk/core'
import { usePart, usePrimitive, type PrimitiveHandle } from '@ui-sdk/react/primitive'
import { useCallback, useState, type CSSProperties, type ReactNode } from 'react'
import { initials } from './initials'
import { saveThrough, type OnSave } from './save'

/** One row on the calendar: its key, its title, and the first and last day it covers. */
export type CalendarEvent = { key: string; title: string; start: string; end: string }

/** One day cell of the month grid. */
export type CalendarDay = { date: string; label: string; outside: boolean; today: boolean }

/** A row moved by whole days, for the widget to save. */
export type EventMove = { key: string; days: number }

type CalendarOptions = {
  /** Each visible day's event chips, as `rowKey@day`. */
  lists?: TransferLists
  events?: CalendarEvent[]
  days?: CalendarDay[]
  readOnly?: string
  onSave?: OnSave<EventMove>
  onMonth?: (month: string) => void
}

type CalendarState = { lists: TransferLists; moving: TransferDraft | null; error: string | null }

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

function same(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

/** Whole days from `from` to `to`, both "yyyy-mm-dd". */
function daysBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number)
  const [y2, m2, d2] = to.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

const chipKey = (rowKey: string, day: string) => `${rowKey}@${day}`

/** Each day's chips: every row that covers that day. */
function listsOf(events: CalendarEvent[], days: CalendarDay[]): TransferLists {
  return Object.fromEntries(
    days.map((day) => [
      day.date,
      events.filter((event) => event.start <= day.date && event.end >= day.date).map((event) => chipKey(event.key, day.date)),
    ]),
  )
}
const rowKeyOf = (chip: string) => chip.slice(0, chip.lastIndexOf('@'))

/**
 * A moved row is drawn again on its new day, as a new element. After a
 * keyboard move, focus that new element, so the person can go on from it.
 */
function refocus(event: KeyboardEvent, chip: string) {
  const root = event.target instanceof Element ? event.target.closest('[data-calendar-root]') : null
  setTimeout(() => root?.querySelector<HTMLElement>(`[data-chip="${chip}"]`)?.focus(), 0)
}
const dayOfChip = (chip: string) => chip.slice(chip.lastIndexOf('@') + 1)

/**
 * A month of days, each day a list of the rows on it, that a person drags
 * between days, or moves with the keyboard, and an agent moves with
 * `moveEvent`.
 *
 * UI SDK's Calendar part picks dates, and its days are buttons that cannot
 * hold rows, so this is a custom primitive on `createTransfer`, with one
 * list per day, as the kanban board does with columns. Space or Enter picks
 * a row up, Left and Right move it a day, Space or Enter drops it, and
 * Escape puts it back. A row that covers several days shows on each; moving
 * any of them moves the whole row. The month shown is screen state.
 */
const viewCalendar = definePrimitive({
  name: 'view-calendar',
  options: {
    lists: 'value',
    events: 'value',
    days: 'value',
    readOnly: 'string',
    onSave: 'callback',
    onMonth: 'callback',
  },
  controlled: [],
  state: (options: CalendarOptions): CalendarState => ({ lists: options.lists ?? {}, moving: null, error: null }),
  sync: (options) => ({ lists: options.lists ?? {} }),
  api: (context) => {
    const events = () => context.options().events ?? []
    const eventOf = (key: string) => events().find((event) => event.key === key)
    const days = () => context.options().days ?? []
    const readOnly = () => context.options().readOnly
    const save = (move: EventMove, reason: string, event?: Event) => {
      const result = saveThrough(context, move, reason, event)
      context.store.set({ error: result.ok ? null : result.message })
      return result
    }
    const transfer = createTransfer(context, {
      key: 'lists',
      draft: 'moving',
      order: () => days().map((day) => day.date),
      disabled: () => readOnly() !== undefined,
      label: (chip) => eventOf(rowKeyOf(chip))?.title,
      listLabel: (date) => days().find((day) => day.date === date)?.label,
      set: (_lists, details) => {
        const days = daysBetween(dayOfChip(details.key), details.to)
        if (days === 0) return true
        const saved = save({ key: rowKeyOf(details.key), days }, details.reason, details.event).ok
        if (saved && details.event instanceof KeyboardEvent) refocus(details.event, chipKey(rowKeyOf(details.key), details.to))
        return saved
      },
    })
    const labelOf = (event: CalendarEvent) =>
      event.end === event.start ? `${event.title} (on ${event.start})` : `${event.title} (${event.start} to ${event.end})`
    const findEvent = (name: unknown): CalendarEvent => {
      if (typeof name !== 'string' || name.trim() === '') throw new Error('Name the row by its title.')
      const list = events()
      const byKey = list.find((event) => event.key === name)
      if (byKey) return byKey
      const byLabel = list.filter((event) => same(labelOf(event), name))
      if (byLabel.length === 1) return byLabel[0]
      const byTitle = list.filter((event) => same(event.title, name))
      if (byTitle.length === 1) return byTitle[0]
      const matches = byLabel.length > 1 ? byLabel : byTitle
      if (matches.length > 1) {
        throw new Error(`${matches.length} rows are called "${name}". Name one with its date: ${matches.map((event) => `"${labelOf(event)}"`).join(' or ')}.`)
      }
      throw new Error(`No row is called "${name}". The rows are: ${list.map(labelOf).join(', ') || 'none'}.`)
    }
    return {
      transfer,
      readOnly,
      items: () => events().map((event) => ({ value: event.key, label: labelOf(event) })),
      /**
       * Moves a row so it starts on `date` ("yyyy-mm-dd"). A row that covers
       * several days keeps its length. Works for any month, shown or not.
       */
      moveEvent(event: unknown, date: unknown) {
        const source = readOnly()
        if (source !== undefined) {
          throw new Error(`This calendar shows rows of “${source}” and is read-only here. Change them in “${source}”, or use update_rows.`)
        }
        if (typeof date !== 'string' || !ISO_DAY.test(date)) throw new Error('moveEvent takes the row title and a date as "yyyy-mm-dd".')
        const found = findEvent(event)
        const shift = daysBetween(found.start, date)
        if (shift === 0) return
        const result = save({ key: found.key, days: shift }, 'imperative')
        if (!result.ok) throw new Error(result.message)
      },
      /** Shows a month, as "yyyy-mm". The month shown is not saved. */
      setMonth(month: unknown) {
        if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) throw new Error('setMonth takes a month as "yyyy-mm".')
        context.options().onMonth?.(month)
      },
    }
  },
  agent: { actions: ['moveEvent', 'setMonth'], items: (api) => api.items() },
  slots: (slot) => ({
    root: slot<{}, { error: string | null; lists: TransferLists; moving: string | null }>({
      role: 'group',
      attrs: () => ({ 'data-calendar-root': '' }),
      state: (state, { api }) => ({ error: state.error, lists: api.transfer.lists(state), moving: state.moving?.key ?? null }),
    }),
    day: slot<{ value: string }>({
      props: { value: 'string' },
      role: 'list',
      bind: (el, { api, key }) => api.transfer.bindList(el, key),
    }),
    chip: slot<{ value: string }, { moving: boolean; dragging: boolean }>({
      props: { value: 'string' },
      role: 'listitem',
      focus: 'tab-stop',
      state: (state, { api, key }) => ({ moving: api.transfer.moving(state, key), dragging: api.transfer.dragging(state, key) }),
      attrs: (state, { api, key }) => ({
        tabindex: '0',
        'data-chip': key,
        'data-moving': api.transfer.moving(state, key) ? '' : undefined,
      }),
      on: {
        keydown: (event, { api, key }) => {
          if (api.readOnly() === undefined) api.transfer.keydown(event as KeyboardEvent, key)
        },
        pointerdown: (event, { api, key }) => {
          event.stopPropagation()
          if (api.readOnly() === undefined) api.transfer.pointerdown(event as PointerEvent, key)
        },
      },
      bind: (el, { api, key }) => api.transfer.bindItem(el, key),
    }),
  }),
})

type Handle = PrimitiveHandle<typeof viewCalendar>

export function ViewCalendar({
  name,
  events,
  days,
  weekdays,
  readOnly,
  onSave,
  onMonth,
  header,
  error,
}: {
  name: string
  events: CalendarEvent[]
  days: CalendarDay[]
  /** The weekday names over the columns, Monday first. */
  weekdays: string[]
  readOnly?: string
  onSave: OnSave<EventMove>
  onMonth: (month: string) => void
  /** The month name and the buttons that change it. */
  header: ReactNode
  error: (message: string) => ReactNode
}) {
  const lists = listsOf(events, days)
  const handle = usePrimitive(viewCalendar, { lists, events, days, readOnly, onSave, onMonth })
  const titles = new Map(events.map((event) => [event.key, event.title]))
  // A narrow month shows initials on each row, so a name still reads at phone width.
  const [narrow, setNarrow] = useState(false)
  const measure = useCallback((node: HTMLSpanElement | null) => {
    if (!node || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setNarrow((entry?.contentRect.width ?? NARROW_WIDTH) < NARROW_WIDTH))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return usePart(
    handle,
    'root',
    {},
    {
      'aria-label': name,
      style: ROOT,
      children: (state: { error: string | null; lists: TransferLists; moving: string | null }) => (
        <>
          {header}
          {state.error ? error(state.error) : null}
          <span style={GRID} aria-hidden="true">
            {weekdays.map((weekday) => (
              <span key={weekday} style={WEEKDAY}>
                {weekday}
              </span>
            ))}
          </span>
          <span style={GRID} ref={measure}>
            {days.map((day) => (
              <Day
                key={day.date}
                handle={handle}
                day={day}
                chips={state.lists[day.date] ?? []}
                moving={state.moving}
                titles={titles}
                narrow={narrow}
                readOnly={readOnly !== undefined}
              />
            ))}
          </span>
        </>
      ),
    },
    'span',
  )
}

function Day({
  handle,
  day,
  chips,
  titles,
  narrow,
  readOnly,
  moving,
}: {
  handle: Handle
  day: CalendarDay
  chips: string[]
  titles: Map<string, string>
  narrow: boolean
  readOnly: boolean
  moving: string | null
}) {
  // A busy day shows its first rows and how many more. The row being moved always shows.
  const shown =
    chips.length <= MAX_CHIPS ? chips : chips.filter((chip, index) => index < MAX_CHIPS - 1 || chip === moving)
  const more = chips.length - shown.length
  return (
    <span
      style={{
        ...DAY,
        backgroundColor: day.outside ? 'var(--color-background-muted)' : 'var(--color-background-surface)',
        borderColor: day.today ? 'var(--color-accent)' : 'var(--color-border)',
      }}
    >
      <span
        style={{
          ...DATE,
          color: day.outside ? 'var(--color-text-secondary)' : 'var(--color-text-primary)',
          fontWeight: day.today ? 'var(--font-weight-bold)' : 'var(--font-weight-normal)',
        }}
        aria-hidden="true"
      >
        {Number(day.date.slice(8))}
      </span>
      {usePart(
        handle,
        'day',
        { value: day.date },
        {
          'aria-label': day.label,
          style: CHIPS,
          children: (
            <>
              {shown.map((chip) => (
                <Chip key={chip} handle={handle} chip={chip} title={titles.get(rowKeyOf(chip)) ?? ''} narrow={narrow} readOnly={readOnly} />
              ))}
              {more > 0 && <span style={MORE}>{narrow ? `+${more}` : `+${more} more`}</span>}
            </>
          ),
        },
        'span',
      )}
    </span>
  )
}

function Chip({
  handle,
  chip,
  title,
  narrow,
  readOnly,
}: {
  handle: Handle
  chip: string
  title: string
  narrow: boolean
  readOnly: boolean
}) {
  return usePart(
    handle,
    'chip',
    { value: chip },
    {
      'aria-label': title,
      title,
      style: (state: { moving: boolean; dragging: boolean }) => ({
        ...CHIP,
        cursor: readOnly ? 'default' : state.dragging ? 'grabbing' : 'grab',
        outlineStyle: state.moving ? 'dashed' : undefined,
        opacity: state.dragging ? 0.6 : 1,
      }),
      children: narrow ? initials(title) : title,
    },
    'span',
  )
}

/** Below this grid width in CSS pixels, a day cell is too small for a name. */
const NARROW_WIDTH = 504

/** The most rows a day shows before "+N more". */
const MAX_CHIPS = 3

const MORE: CSSProperties = {
  paddingInline: 'var(--spacing-1)',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  color: 'var(--color-text-secondary)',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
}

const ROOT: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--spacing-2)', minWidth: 0 }

const GRID: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
  gap: 'var(--spacing-0-5)',
}

const WEEKDAY: CSSProperties = {
  textAlign: 'center',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  color: 'var(--color-text-secondary)',
}

const DAY: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-0-5)',
  minHeight: 'calc(var(--size-element-md) * 1.75)',
  minWidth: 0,
  padding: 'var(--spacing-0-5)',
  borderWidth: 'var(--border-width)',
  borderStyle: 'solid',
  borderRadius: 'var(--radius-inner)',
}

const DATE: CSSProperties = {
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  lineHeight: 1,
}

const CHIPS: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--spacing-0-5)', flex: 1, minHeight: 'var(--spacing-4)' }

const CHIP: CSSProperties = {
  display: 'block',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  paddingInline: 'var(--spacing-1)',
  borderRadius: 'var(--radius-inner)',
  backgroundColor: 'var(--color-accent)',
  color: 'var(--color-on-accent)',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  lineHeight: 'var(--text-supporting-leading, 1.4)',
  touchAction: 'none',
  userSelect: 'none',
  outlineOffset: 'var(--spacing-0-5)',
}
