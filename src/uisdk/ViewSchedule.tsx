import { createSpans, definePrimitive, stackSpans, type Span, type SpansDraft } from '@ui-sdk/core'
import { usePart, usePrimitive, type PrimitiveHandle } from '@ui-sdk/react/primitive'
import type { CSSProperties, ReactNode } from 'react'
import { clock } from './clock'
import { saveThrough, type OnSave } from './save'

/** One line of the schedule: a day of the week, or a choice such as a room. */
export type ScheduleTrack = { key: string; label: string }

/** One row as a block: minutes from midnight on its line. */
export type ScheduleBlock = Span & { title: string; time: string }

/** A moved or resized block, for the widget to save. */
export type BlockEdit = { id: string; track: string; start: number; end: number }

type Options = {
  blocks?: ScheduleBlock[]
  tracks?: ScheduleTrack[]
  min?: number
  max?: number
  step?: number
  readOnly?: string
  onSave?: OnSave<BlockEdit>
  onShow?: (date: string) => void
}

type State = { blocks: ScheduleBlock[]; draft: SpansDraft<ScheduleBlock> | null; error: string | null }

const TIME = /^(\d{1,2}):(\d{2})$/
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

function same(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function minutesOf(text: unknown, what: string): number {
  const match = typeof text === 'string' ? TIME.exec(text.trim()) : null
  if (!match || Number(match[1]) > 24 || Number(match[2]) > 59) throw new Error(`${what} is a time as "HH:mm", such as "09:30".`)
  return Number(match[1]) * 60 + Number(match[2])
}

/**
 * Rows as blocks of time on lines: the days of a week, or the choices of a
 * field on one day. A person drags a block to move it, or its edge to
 * change its length. With the keyboard, Left and Right move a focused
 * block, Shift with them changes its end, and Up and Down move it to the
 * line above or below. An agent calls `moveEvent` and `setEnd`.
 *
 * Built on `createSpans`. Each change goes to the widget through `onSave`,
 * so it is one change in the log and one undo step. Blocks do not draw or
 * delete here: a row is added or removed with the view's other controls.
 */
const viewSchedule = definePrimitive({
  name: 'view-schedule',
  options: {
    blocks: 'value',
    tracks: 'value',
    min: 'number',
    max: 'number',
    step: 'number',
    readOnly: 'string',
    onSave: 'callback',
    onShow: 'callback',
  },
  controlled: [],
  state: (options: Options): State => ({ blocks: options.blocks ?? [], draft: null, error: null }),
  sync: (options) => ({ blocks: options.blocks ?? [] }),
  api: (context) => {
    const options = () => context.options()
    const tracks = () => options().tracks ?? []
    const readOnly = () => options().readOnly
    const spans = createSpans<State, ScheduleBlock>(context, {
      key: 'blocks',
      draft: 'draft',
      axis: 'x',
      min: () => options().min ?? 0,
      max: () => options().max ?? 24 * 60,
      step: () => options().step ?? 30,
      minSize: () => options().step ?? 30,
      tracks: () => tracks().map((track) => track.key),
      overlap: true,
      disabled: () => readOnly() !== undefined,
      label: (block) => block.title,
      createAutoScroll: false,
      set: (value, details) => {
        if (details.action === 'delete' || details.action === 'draw') return false
        const next = value.find((block) => block.id === details.id)
        if (!next) return false
        const before = context.store.get().blocks.find((block) => block.id === details.id)
        if (before && before.start === next.start && before.end === next.end && before.track === next.track) return true
        const edit: BlockEdit = { id: next.id, track: next.track, start: next.start, end: next.end }
        const result = saveThrough(context, edit, details.reason, details.event)
        context.store.set({ error: result.ok ? null : result.message })
        return result.ok
      },
    })
    const labelOf = (block: ScheduleBlock) => {
      const track = tracks().find((candidate) => candidate.key === block.track)
      return `${block.title} (${block.time}${track ? `, ${track.label}` : ''})`
    }
    const findBlock = (name: unknown): ScheduleBlock => {
      if (typeof name !== 'string' || name.trim() === '') throw new Error('Name the block by its title.')
      const blocks = context.store.get().blocks
      const byId = blocks.find((block) => block.id === name)
      if (byId) return byId
      const byLabel = blocks.filter((block) => same(labelOf(block), name))
      if (byLabel.length === 1) return byLabel[0]
      const byTitle = blocks.filter((block) => same(block.title, name))
      if (byTitle.length === 1) return byTitle[0]
      const matches = byLabel.length > 1 ? byLabel : byTitle
      if (matches.length > 1) {
        throw new Error(`${matches.length} blocks are called "${name}". Name one by its full label: ${matches.map((block) => `"${labelOf(block)}"`).join(' or ')}.`)
      }
      throw new Error(`No block is called "${name}" in the shown days. The blocks are: ${blocks.map(labelOf).join(', ') || 'none'}. Use showDate to show other days.`)
    }
    const writable = () => {
      const source = readOnly()
      if (source !== undefined) {
        throw new Error(`This schedule shows rows of “${source}” and is read-only here. Change them in “${source}”, or use update_rows.`)
      }
    }
    const apply = (block: ScheduleBlock, patch: Partial<Omit<ScheduleBlock, 'id'>>) => {
      const min = options().min ?? 0
      const max = options().max ?? 24 * 60
      const start = patch.start ?? block.start
      const end = patch.end ?? block.end
      // The spans behavior would pull an outside time to the edge; say so instead of saving another time.
      if (start < min || end > max) throw new Error(`That block cannot go there. The schedule shows ${clock(min)} to ${clock(max)}.`)
      if (end <= start) throw new Error(`The end must be after the start, ${clock(start)}.`)
      if (!spans.update(block.id, patch)) {
        throw new Error(context.store.get().error ?? `That block cannot go there. The schedule shows ${clock(min)} to ${clock(max)}.`)
      }
    }
    return {
      spans,
      readOnly,
      items: () => context.store.get().blocks.map((block) => ({ value: block.id, label: labelOf(block) })),
      /**
       * Moves a block so it starts at `start` ("HH:mm"), keeping its length.
       * `line` names the day or track to move it to; leave it out to stay.
       */
      moveEvent(event: unknown, start: unknown, line?: unknown) {
        writable()
        const block = findBlock(event)
        const from = minutesOf(start, 'The start')
        let track = block.track
        if (line !== undefined && line !== null && line !== '') {
          const found = tracks().find((candidate) => candidate.key === line || (typeof line === 'string' && same(candidate.label, line)))
          if (!found) throw new Error(`No line is called "${String(line)}". The lines are: ${tracks().map((candidate) => candidate.label).join(', ')}.`)
          track = found.key
        }
        apply(block, { track, start: from, end: from + (block.end - block.start) })
      },
      /** Changes when a block ends, as "HH:mm" on its own day. */
      setEnd(event: unknown, end: unknown) {
        writable()
        const block = findBlock(event)
        apply(block, { end: minutesOf(end, 'The end') })
      },
      /** Shows the day, or the week, that holds `date` ("yyyy-mm-dd"). It is not saved. */
      showDate(date: unknown) {
        if (typeof date !== 'string' || !ISO_DAY.test(date)) throw new Error('showDate takes a date as "yyyy-mm-dd".')
        options().onShow?.(date)
      },
    }
  },
  agent: { actions: ['moveEvent', 'setEnd', 'showDate'], items: (api) => api.items() },
  slots: (slot) => ({
    root: slot<{}, { error: string | null; blocks: ScheduleBlock[] }>({
      role: 'group',
      // The draft's blocks while one moves, so it shows where it would land.
      state: (state, { api }) => ({ error: state.error, blocks: api.spans.spans(state) }),
    }),
    track: slot<{ value: string }>({
      props: { value: 'string' },
      role: 'list',
      bind: (el, { api, key }) => api.spans.bindTrack(el, key),
    }),
    block: slot<{ value: string }, { dragging: boolean; resizing: boolean }>({
      props: { value: 'string' },
      role: 'listitem',
      focus: 'tab-stop',
      state: (state, { api, key }) => ({
        dragging: api.spans.action(state, key) === 'move',
        resizing: api.spans.action(state, key) === 'resize',
      }),
      attrs: (state, { api, key }) => ({ tabindex: '0', ...api.spans.spanAttrs(state, key) }),
      on: {
        keydown: (event, { api, key }) => {
          const keyboard = event as KeyboardEvent
          // Rows are removed with the view's other controls, never by a key here.
          if (keyboard.key === 'Delete' || keyboard.key === 'Backspace') return
          if (api.readOnly() === undefined && api.spans.keydown(keyboard, key)) keyboard.preventDefault()
        },
        pointerdown: (event, { api, key }) => {
          // The board grid drags the whole widget on a press; a block press moves the block.
          event.stopPropagation()
          if (api.readOnly() === undefined) api.spans.spanPointerdown(event as PointerEvent, key)
        },
      },
      bind: (el, { api, key }) => api.spans.bindSpan(el, key),
    }),
  }),
})

type Handle = PrimitiveHandle<typeof viewSchedule>

export function ViewSchedule({
  name,
  tracks,
  blocks,
  min,
  max,
  step,
  readOnly,
  onSave,
  onShow,
  header,
  error,
}: {
  name: string
  tracks: ScheduleTrack[]
  blocks: ScheduleBlock[]
  /** The first and last minute shown on each line. */
  min: number
  max: number
  step: number
  readOnly?: string
  onSave: OnSave<BlockEdit>
  onShow: (date: string) => void
  /** The days shown and the buttons that change them. */
  header: ReactNode
  error: (message: string) => ReactNode
}) {
  const handle = usePrimitive(viewSchedule, { blocks, tracks, min, max, step, readOnly, onSave, onShow })
  const hours: number[] = []
  const every = max - min > 8 * 60 ? 120 : 60
  for (let at = Math.ceil(min / every) * every; at < max; at += every) hours.push(at)
  return usePart(
    handle,
    'root',
    {},
    {
      'aria-label': name,
      style: ROOT,
      children: (state: { error: string | null; blocks: ScheduleBlock[] }) => (
        <>
          {header}
          {state.error ? error(state.error) : null}
          <span style={LINE} aria-hidden="true">
            <span style={LABEL} />
            <span style={HOURS}>
              {hours.map((hour) => (
                <span key={hour} style={{ ...HOUR, insetInlineStart: `${((hour - min) / (max - min)) * 100}%` }}>
                  {clock(hour).slice(0, 2)}
                </span>
              ))}
            </span>
          </span>
          {tracks.map((track) => (
            <Track
              key={track.key}
              handle={handle}
              track={track}
              blocks={state.blocks.filter((block) => block.track === track.key)}
              min={min}
              max={max}
              hours={hours}
              readOnly={readOnly !== undefined}
            />
          ))}
        </>
      ),
    },
    'span',
  )
}

function Track({
  handle,
  track,
  blocks,
  min,
  max,
  hours,
  readOnly,
}: {
  handle: Handle
  track: ScheduleTrack
  blocks: ScheduleBlock[]
  min: number
  max: number
  hours: number[]
  readOnly: boolean
}) {
  const lanes = stackSpans(blocks)
  const lines = Math.max(1, ...[...lanes.values()].map((lane) => lane.lanes))
  return (
    <span style={LINE}>
      <span style={LABEL}>{track.label}</span>
      {usePart(
        handle,
        'track',
        { value: track.key },
        {
          'aria-label': track.label,
          style: { ...TRACK, minHeight: `calc(var(--size-element-md) * ${lines})` },
          children: (
            <>
              {hours.map((hour) => (
                <span key={hour} aria-hidden="true" style={{ ...GRIDLINE, insetInlineStart: `${((hour - min) / (max - min)) * 100}%` }} />
              ))}
              {blocks.map((block) => (
                <Block key={block.id} handle={handle} block={block} min={min} max={max} lane={lanes.get(block.id)} readOnly={readOnly} />
              ))}
            </>
          ),
        },
        'span',
      )}
    </span>
  )
}

function Block({
  handle,
  block,
  min,
  max,
  lane,
  readOnly,
}: {
  handle: Handle
  block: ScheduleBlock
  min: number
  max: number
  lane: { lane: number; lanes: number } | undefined
  readOnly: boolean
}) {
  const span = max - min
  const start = Math.max(block.start, min)
  const end = Math.min(block.end, max)
  const lanes = lane?.lanes ?? 1
  const place: CSSProperties = {
    insetInlineStart: `${((start - min) / span) * 100}%`,
    width: `${(Math.max(end - start, 0) / span) * 100}%`,
    top: `${((lane?.lane ?? 0) / lanes) * 100}%`,
    height: `calc(${100 / lanes}% - var(--spacing-0-5))`,
  }
  const text = `${block.title}, ${block.time}`
  return usePart(
    handle,
    'block',
    { value: block.id },
    {
      'aria-label': text,
      title: text,
      style: (state: { dragging: boolean; resizing: boolean }) => ({
        ...BLOCK,
        ...place,
        cursor: readOnly ? 'default' : state.dragging ? 'grabbing' : 'grab',
        opacity: state.dragging || state.resizing ? 0.7 : 1,
      }),
      children: (
        <>
          <span style={BLOCK_TEXT}>{block.title}</span>
          {!readOnly && <span data-span-edge="start" aria-hidden="true" style={{ ...EDGE, insetInlineStart: 0 }} />}
          {!readOnly && <span data-span-edge="end" aria-hidden="true" style={{ ...EDGE, insetInlineEnd: 0 }} />}
        </>
      ),
    },
    'span',
  )
}

const ROOT: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--spacing-1)', minWidth: 0 }

const LINE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'calc(var(--spacing-12) * 1.5) minmax(0, 1fr)',
  alignItems: 'stretch',
  gap: 'var(--spacing-2)',
}

const LABEL: CSSProperties = {
  alignSelf: 'center',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  color: 'var(--color-text-secondary)',
}

const HOURS: CSSProperties = { position: 'relative', height: 'var(--spacing-4)' }

const HOUR: CSSProperties = {
  position: 'absolute',
  transform: 'translateX(-50%)',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  fontVariantNumeric: 'tabular-nums',
  color: 'var(--color-text-secondary)',
}

const TRACK: CSSProperties = {
  position: 'relative',
  display: 'block',
  borderRadius: 'var(--radius-inner)',
  backgroundColor: 'var(--color-background-muted)',
  touchAction: 'none',
}

const GRIDLINE: CSSProperties = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  width: 'var(--border-width)',
  backgroundColor: 'var(--color-border)',
}

const BLOCK: CSSProperties = {
  position: 'absolute',
  display: 'flex',
  alignItems: 'center',
  boxSizing: 'border-box',
  minWidth: 'var(--spacing-2)',
  paddingInline: 'var(--spacing-1)',
  overflow: 'hidden',
  borderRadius: 'var(--radius-inner)',
  backgroundColor: 'var(--color-accent)',
  color: 'var(--color-on-accent)',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  touchAction: 'none',
  userSelect: 'none',
  outlineOffset: 'var(--spacing-0-5)',
}

const BLOCK_TEXT: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }

const EDGE: CSSProperties = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  width: 'var(--spacing-1-5)',
  cursor: 'ew-resize',
}
