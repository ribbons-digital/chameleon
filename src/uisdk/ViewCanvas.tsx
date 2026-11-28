import {
  createConnect,
  createMove,
  createViewport,
  definePrimitive,
  live,
  type ConnectDraft,
  type MoveDraft,
  type MovePoint,
  type Viewport,
} from '@ui-sdk/core'
import { usePart, usePrimitive, type PrimitiveHandle } from '@ui-sdk/react/primitive'
import type { CSSProperties, ReactNode } from 'react'
import { saveThrough, type OnSave } from './save'

/** One row as a box: its key, its title, and its top-left corner in canvas units. */
export type CanvasBox = { key: string; title: string; x: number; y: number }

/** A line between two boxes. */
export type CanvasLink = { from: string; to: string }

/** What changed, for the widget to save: new places, or a line added or taken away. */
export type CanvasEdit =
  | { kind: 'move'; positions: Record<string, MovePoint> }
  | { kind: 'link'; from: string; to: string }

/**
 * A box's size in canvas units. Canvas units are the board's own
 * coordinates, saved in the rows' x and y fields, not a style value: the
 * viewport scales them on screen.
 */
export const BOX_WIDTH = 160
export const BOX_HEIGHT = 48

type Options = {
  boxes?: CanvasBox[]
  links?: CanvasLink[]
  canLink?: boolean
  readOnly?: string
  onSave?: OnSave<CanvasEdit>
}

type State = {
  positions: Record<string, MovePoint>
  moving: MoveDraft | null
  viewport: Viewport
  connecting: ConnectDraft | null
  error: string | null
}

function same(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

const linked = (links: readonly CanvasLink[], a: string, b: string) =>
  links.some((link) => (link.from === a && link.to === b) || (link.from === b && link.to === a))

function positionsOf(boxes: readonly CanvasBox[]): Record<string, MovePoint> {
  return Object.fromEntries(boxes.map((box) => [box.key, { x: box.x, y: box.y }]))
}

/**
 * Rows as boxes on a board that pans and zooms, joined by lines.
 *
 * A person drags a box, or focuses it and presses Alt with an arrow. To
 * join two boxes they drag from one box's dot to another box, or focus a
 * box, press C, choose a box with the arrows, and press Enter. Joining a
 * joined pair takes the line away. Drag the empty board, or scroll, to pan;
 * + and - zoom. An agent calls `moveNode`, `connect`, and `disconnect`.
 *
 * Built on `createViewport`, `createMove`, and `createConnect`. Each move
 * or line goes to the widget through `onSave`, so it is one change in the
 * log and one undo step. The pan and zoom are screen state.
 */
const viewCanvas = definePrimitive({
  name: 'view-canvas',
  options: { boxes: 'value', links: 'value', canLink: 'boolean', readOnly: 'string', onSave: 'callback' },
  controlled: [],
  live: ['viewport'],
  state: (options: Options): State => ({
    positions: positionsOf(options.boxes ?? []),
    moving: null,
    viewport: { x: 0, y: 0, zoom: 1 },
    connecting: null,
    error: null,
  }),
  sync: (options) => ({ positions: positionsOf(options.boxes ?? []) }),
  api: (context) => {
    const options = () => context.options()
    const boxes = () => options().boxes ?? []
    const links = () => options().links ?? []
    const readOnly = () => options().readOnly
    const titleOf = (key: string) => boxes().find((box) => box.key === key)?.title ?? key
    const save = (edit: CanvasEdit, reason: string, event?: Event) => {
      const result = saveThrough(context, edit, reason, event)
      context.store.set({ error: result.ok ? null : result.message })
      return result
    }
    const viewport = createViewport(context, {
      key: 'viewport',
      surface: () => context.element('root') ?? null,
      minZoom: () => 0.25,
      maxZoom: () => 2,
      message: (zoom) => `Board at ${Math.round(zoom * 100)} percent`,
    })
    const move = createMove(context, {
      key: 'positions',
      draft: 'moving',
      step: () => 10,
      scale: () => context.store.get().viewport.zoom,
      disabled: () => readOnly() !== undefined,
      label: titleOf,
      message: ({ label, at }) => `${label} moved to ${Math.round(at.x)}, ${Math.round(at.y)}.`,
      set: (value, details) => {
        const before = context.store.get().positions
        const moved = Object.fromEntries(
          Object.entries(value).filter(([key, point]) => before[key]?.x !== point.x || before[key]?.y !== point.y),
        )
        if (Object.keys(moved).length === 0) return true
        return save({ kind: 'move', positions: moved }, details.reason, details.event).ok
      },
    })
    const connect = createConnect(context, {
      slot: 'port',
      draft: 'connecting',
      canConnect: (from, to) => from !== to,
      point: (x, y) => viewport.toCanvas(x, y),
      label: titleOf,
      message: (message, label) =>
        message.type === 'start'
          ? `Joining ${label(message.from)}. Choose a box with the arrow keys, then press Enter.`
          : message.type === 'target'
            ? `${label(message.to)}. Press Enter to ${linked(links(), message.from, message.to) ? 'take away the line to' : 'join'} it.`
            : message.type === 'connect'
              ? `${label(message.from)} and ${label(message.to)} ${linked(links(), message.from, message.to) ? 'are no longer joined' : 'are joined'}.`
              : 'Joining stopped.',
      connect: (from, to, details) => save({ kind: 'link', from, to }, details.reason, details.event).ok,
    })
    const findBox = (name: unknown): CanvasBox => {
      if (typeof name !== 'string' || name.trim() === '') throw new Error('Name the box by its title.')
      const list = boxes()
      const byKey = list.find((box) => box.key === name)
      if (byKey) return byKey
      const matches = list.filter((box) => same(box.title, name))
      if (matches.length === 1) return matches[0]
      if (matches.length > 1) throw new Error(`${matches.length} boxes are called "${name}". Rename one first.`)
      throw new Error(`No box is called "${name}". The boxes are: ${list.map((box) => box.title).join(', ') || 'none'}.`)
    }
    const writable = (what: string) => {
      const source = readOnly()
      if (source !== undefined) {
        throw new Error(`This board shows rows of “${source}” and is read-only here. Change them in “${source}”, or use update_rows.`)
      }
      if (what === 'link' && options().canLink !== true) throw new Error('This board has no lines. Ask for a linksField first.')
    }
    const bounds = () => {
      const all = boxes()
      if (all.length === 0) return { left: 0, top: 0, right: BOX_WIDTH, bottom: BOX_HEIGHT }
      const positions = context.store.get().positions
      const xs = all.map((box) => positions[box.key]?.x ?? box.x)
      const ys = all.map((box) => positions[box.key]?.y ?? box.y)
      return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs) + BOX_WIDTH, bottom: Math.max(...ys) + BOX_HEIGHT }
    }
    const toggle = (from: unknown, to: unknown, wanted: boolean) => {
      writable('link')
      const a = findBox(from)
      const b = findBox(to)
      if (a.key === b.key) throw new Error('A box cannot join itself.')
      const joined = linked(links(), a.key, b.key)
      if (joined === wanted) {
        throw new Error(wanted ? `“${a.title}” and “${b.title}” are joined already.` : `“${a.title}” and “${b.title}” are not joined.`)
      }
      const result = save({ kind: 'link', from: a.key, to: b.key }, 'imperative')
      if (!result.ok) throw new Error(result.message)
    }
    return {
      viewport,
      move,
      connect,
      readOnly,
      canLink: () => options().canLink === true && readOnly() === undefined,
      /** Shows every box. The pan and zoom are not saved. */
      fit() {
        viewport.fit(bounds(), { padding: 16, maxZoom: 1 })
      },
      items: () =>
        boxes().map((box) => {
          const joined = links()
            .filter((link) => link.from === box.key || link.to === box.key)
            .map((link) => titleOf(link.from === box.key ? link.to : link.from))
          return { value: box.key, label: joined.length > 0 ? `${box.title} (joined to ${joined.join(', ')})` : box.title }
        }),
      /** Moves a box so its top-left corner is at x, y in board units. */
      moveNode(box: unknown, x: unknown, y: unknown) {
        writable('move')
        const found = findBox(box)
        const nx = Number(x)
        const ny = Number(y)
        if (!Number.isFinite(nx) || !Number.isFinite(ny)) throw new Error('moveNode takes the box title, then x and y as numbers.')
        if (!move.moveTo(found.key, { x: nx, y: ny }, { reason: 'imperative' })) {
          throw new Error(context.store.get().error ?? 'That box cannot move there.')
        }
      },
      /** Draws a line between two boxes. */
      connectNodes(from: unknown, to: unknown) {
        toggle(from, to, true)
      },
      /** Takes away the line between two boxes. */
      disconnect(from: unknown, to: unknown) {
        toggle(from, to, false)
      },
    }
  },
  agent: { actions: ['moveNode', 'connectNodes', 'disconnect', 'fit'], items: (api) => api.items() },
  slots: (slot) => ({
    root: slot<{}, { error: string | null; positions: Record<string, MovePoint>; moving: MoveDraft | null; connecting: ConnectDraft | null }>({
      role: 'group',
      attrs: () => ({ tabindex: '0' }),
      state: (state) => ({ error: state.error, positions: state.positions, moving: state.moving, connecting: state.connecting }),
      on: {
        wheel: (event, { api }) => api.viewport.wheel(event as WheelEvent),
        pointerdown: (event, { el, api }) => {
          event.stopPropagation()
          if (event.target === el || (event.target as Element).hasAttribute?.('data-canvas-empty')) api.viewport.pointerdown(event as PointerEvent)
        },
        keydown: (event, { el, api }) => {
          if (event.target === el) api.viewport.keydown(event as KeyboardEvent)
        },
      },
      bind: (_el, { api }) => {
        // Show every box once the board has its size.
        const frame = requestAnimationFrame(() => api.fit())
        return () => cancelAnimationFrame(frame)
      },
    }),
    world: slot({
      live: live((state, { api }) => ({ style: api.viewport.style(state) })),
    }),
    box: slot<{ value: string }, { dragging: boolean; joining: boolean }>({
      props: { value: 'string' },
      role: 'listitem',
      focus: 'tab-stop',
      attrs: () => ({ tabindex: '0' }),
      state: (state, { api, key }) => ({ dragging: api.move.dragging(state, key), joining: state.connecting?.from === key }),
      on: {
        keydown: (event, { api, key }) => {
          const keyboard = event as KeyboardEvent
          if (api.connect.active()) {
            if (api.connect.keydown(keyboard)) keyboard.preventDefault()
            return
          }
          if (api.readOnly() !== undefined) return
          if ((keyboard.key === 'c' || keyboard.key === 'C') && !keyboard.altKey && !keyboard.metaKey && !keyboard.ctrlKey && api.canLink()) {
            keyboard.preventDefault()
            api.connect.start(key)
            return
          }
          if (api.move.keydown(keyboard, key)) keyboard.preventDefault()
        },
        pointerdown: (event, { el, api, key }) => {
          event.stopPropagation()
          if (api.readOnly() === undefined && el) api.move.pointerdown(event as PointerEvent, key, el)
        },
        focus: (_event, { el, api }) => {
          if (el) api.viewport.reveal(api.viewport.rectOf(el), { padding: 16 })
        },
      },
    }),
    port: slot<{ value: string }>({
      props: { value: 'string' },
      live: live((state, { api, key }) => ({ 'data-connect': api.connect.role(state, key) })),
      on: {
        pointerdown: (event, { el, api, key }) => {
          event.stopPropagation()
          if (el && api.canLink()) api.connect.pointerdown(event as PointerEvent, key, el)
        },
      },
    }),
  }),
})

type Handle = PrimitiveHandle<typeof viewCanvas>

export function ViewCanvas({
  name,
  boxes,
  links,
  canLink,
  readOnly,
  onSave,
  error,
  controls,
}: {
  name: string
  boxes: CanvasBox[]
  links: CanvasLink[]
  canLink: boolean
  readOnly?: string
  onSave: OnSave<CanvasEdit>
  error: (message: string) => ReactNode
  /** The zoom buttons, given the board's own zoom and fit. */
  controls: (board: { zoomIn: () => void; zoomOut: () => void; fit: () => void }) => ReactNode
}) {
  const handle = usePrimitive(viewCanvas, { boxes, links, canLink, readOnly, onSave })
  const titles = new Map(boxes.map((box) => [box.key, box.title]))
  return (
    <>
      {controls({
        zoomIn: () => handle.api.viewport.zoomBy(1.25),
        zoomOut: () => handle.api.viewport.zoomBy(0.8),
        fit: () => handle.api.fit(),
      })}
      {usePart(
        handle,
        'root',
        {},
        {
          'aria-label': name,
          'aria-description': canLink && !readOnly ? 'Drag the board to pan. On a box, Alt with an arrow moves it, and C starts a line.' : 'Drag the board to pan.',
          style: FRAME,
          children: (state: { error: string | null; positions: Record<string, MovePoint>; moving: MoveDraft | null; connecting: ConnectDraft | null }) => {
            const at = (key: string): MovePoint => {
              const base = state.positions[key] ?? { x: 0, y: 0 }
              return state.moving?.keys.includes(key) ? { x: base.x + state.moving.dx, y: base.y + state.moving.dy } : base
            }
            const center = (key: string) => {
              const point = at(key)
              return { x: point.x + BOX_WIDTH / 2, y: point.y + BOX_HEIGHT / 2 }
            }
            const draft = state.connecting
            const loose = draft ? (draft.to ? center(draft.to) : { x: draft.x, y: draft.y }) : undefined
            return (
              <>
                {state.error ? <span style={ERROR}>{error(state.error)}</span> : null}
                <span data-canvas-empty="" style={EMPTY} aria-hidden="true" />
                <World handle={handle}>
                  <svg style={LINES} aria-hidden="true" overflow="visible">
                    {links.map((link) => {
                      if (!titles.has(link.from) || !titles.has(link.to)) return null
                      const a = center(link.from)
                      const b = center(link.to)
                      return <line key={`${link.from}-${link.to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} style={LINE} />
                    })}
                    {draft && loose && (
                      <line x1={center(draft.from).x} y1={center(draft.from).y} x2={loose.x} y2={loose.y} style={DRAFT_LINE} />
                    )}
                  </svg>
                  <BoxList name={name}>
                    {boxes.map((box) => (
                      <Box
                        key={box.key}
                        handle={handle}
                        box={box}
                        at={at(box.key)}
                        joinedTo={links
                          .filter((link) => link.from === box.key || link.to === box.key)
                          .map((link) => titles.get(link.from === box.key ? link.to : link.from))
                          .filter((title): title is string => title !== undefined)}
                        canLink={canLink && !readOnly}
                        readOnly={readOnly !== undefined}
                      />
                    ))}
                  </BoxList>
                </World>
              </>
            )
          },
        },
        'span',
      )}
    </>
  )
}

function World({ handle, children }: { handle: Handle; children: ReactNode }) {
  return usePart(handle, 'world', {}, { style: WORLD, children }, 'span')
}

/** The boxes as a list, so a screen reader hears how many there are. */
function BoxList({ name, children }: { name: string; children: ReactNode }) {
  return (
    <span role="list" aria-label={`Boxes of ${name}`} style={BOXES}>
      {children}
    </span>
  )
}

function Box({
  handle,
  box,
  at,
  joinedTo,
  canLink,
  readOnly,
}: {
  handle: Handle
  box: CanvasBox
  at: MovePoint
  joinedTo: string[]
  canLink: boolean
  readOnly: boolean
}) {
  const port = usePart(handle, 'port', { value: box.key }, { style: PORT, 'aria-hidden': 'true' }, 'span')
  return usePart(
    handle,
    'box',
    { value: box.key },
    {
      'aria-label': box.title,
      'aria-description': joinedTo.length > 0 ? `Joined to ${joinedTo.join(', ')}.` : undefined,
      style: (state: { dragging: boolean; joining: boolean }) => ({
        ...BOX,
        transform: `translate(${at.x}px, ${at.y}px)`,
        cursor: readOnly ? 'default' : state.dragging ? 'grabbing' : 'grab',
        borderColor: state.joining ? 'var(--color-accent)' : 'var(--color-border)',
        zIndex: state.dragging ? 1 : undefined,
      }),
      children: (
        <>
          <span style={BOX_TEXT}>{box.title}</span>
          {canLink && port}
        </>
      ),
    },
    'span',
  )
}

const FRAME: CSSProperties = {
  position: 'relative',
  display: 'block',
  width: '100%',
  height: 'calc(var(--size-element-md) * 10)',
  overflow: 'clip',
  touchAction: 'none',
  borderWidth: 'var(--border-width)',
  borderStyle: 'solid',
  borderColor: 'var(--color-border)',
  borderRadius: 'var(--radius-inner)',
  backgroundColor: 'var(--color-background-muted)',
  outlineOffset: 'var(--spacing-0-5)',
}

const EMPTY: CSSProperties = { position: 'absolute', inset: 0 }

const ERROR: CSSProperties = { position: 'absolute', insetInline: 'var(--spacing-2)', top: 'var(--spacing-2)', zIndex: 2 }

const WORLD: CSSProperties = { position: 'absolute', left: 0, top: 0, transformOrigin: '0 0' }

const BOXES: CSSProperties = { display: 'block' }

const LINES: CSSProperties = { position: 'absolute', left: 0, top: 0, width: 1, height: 1, overflow: 'visible', pointerEvents: 'none' }

const LINE: CSSProperties = { stroke: 'var(--color-border-emphasized)', strokeWidth: 'calc(var(--border-width) * 2)' }

const DRAFT_LINE: CSSProperties = { stroke: 'var(--color-accent)', strokeWidth: 'calc(var(--border-width) * 2)', strokeDasharray: 'var(--spacing-1-5) var(--spacing-1)' }

const BOX: CSSProperties = {
  position: 'absolute',
  left: 0,
  top: 0,
  display: 'flex',
  alignItems: 'center',
  boxSizing: 'border-box',
  width: BOX_WIDTH,
  height: BOX_HEIGHT,
  paddingInline: 'var(--spacing-3)',
  borderWidth: 'var(--border-width)',
  borderStyle: 'solid',
  borderRadius: 'var(--radius-inner)',
  backgroundColor: 'var(--color-background-card)',
  boxShadow: 'var(--shadow-low)',
  color: 'var(--color-text-primary)',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  touchAction: 'none',
  userSelect: 'none',
  outlineOffset: 'var(--spacing-0-5)',
}

const BOX_TEXT: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }

const PORT: CSSProperties = {
  position: 'absolute',
  insetInlineEnd: 'calc(var(--spacing-1-5) * -1)',
  top: '50%',
  width: 'var(--spacing-3)',
  height: 'var(--spacing-3)',
  transform: 'translateY(-50%)',
  boxSizing: 'border-box',
  borderWidth: 'var(--border-width)',
  borderStyle: 'solid',
  borderColor: 'var(--color-background-card)',
  borderRadius: 'var(--radius-full)',
  backgroundColor: 'var(--color-accent)',
  cursor: 'crosshair',
  touchAction: 'none',
}
