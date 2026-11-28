import { CheckboxIndicator } from '@astryxdesign/core/Indicator'
import {
  createRovingFocus,
  createTreeReorder,
  definePrimitive,
  type TreeReorderDraft,
  type TreeReorderRow,
} from '@ui-sdk/core'
import { usePart, usePrimitive, type PrimitiveHandle } from '@ui-sdk/react/primitive'
import type { CSSProperties, ReactNode } from 'react'
import { saveThrough, type OnSave } from './save'

/** One row of the tree, in reading order. */
export type TreeItemRow = {
  key: string
  title: string
  depth: number
  /** The parent row's key, or null at the top. */
  parent: string | null
  checked?: boolean
}

/** What the tree asks the widget to save. */
export type TreeEdit =
  | { kind: 'move'; key: string; parent: string | null; index: number }
  | { kind: 'check'; key: string; checked: boolean }

type TreeOptions = {
  items?: TreeItemRow[]
  checkable?: boolean
  /** Shows rows of another widget: nothing moves or checks. */
  readOnly?: string
  onSave?: OnSave<TreeEdit>
}

type TreeState = {
  rows: TreeReorderRow[]
  moving: TreeReorderDraft | null
  focused: string | null
  error: string | null
}

function same(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

const rowsOf = (items: TreeItemRow[] | undefined): TreeReorderRow[] =>
  (items ?? []).map((item) => ({ key: item.key, depth: item.depth }))

/**
 * Rows nested under other rows, that a person drags to nest, or moves with
 * the keyboard, and an agent changes with `moveRow` and `setChecked`.
 *
 * UI SDK's Tree part has no reordering, so this is a custom primitive on
 * `createTreeReorder` (drag and keyboard moves of a row and the rows under
 * it) and `createRovingFocus` (one tab stop, Up and Down move). Space checks
 * a row; Enter picks it up, the arrows place it (Left and Right change its
 * level), and Enter drops it. Escape puts it back. Every change goes to the
 * widget through `onSave`.
 */
const viewTree = definePrimitive({
  name: 'view-tree',
  options: { items: 'value', checkable: 'boolean', readOnly: 'string', onSave: 'callback' },
  controlled: [],
  state: (options: TreeOptions): TreeState => ({
    rows: rowsOf(options.items),
    moving: null,
    focused: null,
    error: null,
  }),
  sync: (options) => ({ rows: rowsOf(options.items) }),
  api: (context) => {
    const items = () => context.options().items ?? []
    const itemOf = (key: string) => items().find((item) => item.key === key)
    const readOnly = () => context.options().readOnly
    const save = (edit: TreeEdit, reason: string, event?: Event) => {
      const result = saveThrough(context, edit, reason, event)
      context.store.set({ error: result.ok ? null : result.message })
      return result
    }
    const tree = createTreeReorder(context, {
      key: 'rows',
      draft: 'moving',
      indent: () => 24,
      disabled: () => readOnly() !== undefined,
      label: (key) => itemOf(key)?.title,
      set: (_rows, details) =>
        save({ kind: 'move', key: details.key, parent: details.parent, index: details.index }, details.reason, details.event).ok,
    })
    const roving = createRovingFocus(context, { slot: 'row', key: 'focused', orientation: () => 'vertical' })
    /** The name the agent and the person see: the title, and the parent for a nested row. */
    const labelOf = (item: TreeItemRow) => {
      const parent = item.parent ? itemOf(item.parent) : undefined
      return parent ? `${item.title} (in ${parent.title})` : item.title
    }
    const findRow = (row: unknown, what = 'row'): TreeItemRow => {
      if (typeof row !== 'string' || row.trim() === '') {
        throw new Error(`Name the ${what} by its name, such as "Paint (in Kitchen)" for a row inside another.`)
      }
      const list = items()
      const byKey = list.find((item) => item.key === row)
      if (byKey) return byKey
      const byLabel = list.filter((item) => same(labelOf(item), row))
      if (byLabel.length === 1) return byLabel[0]
      const byTitle = list.filter((item) => same(item.title, row))
      if (byTitle.length === 1) return byTitle[0]
      const matches = byLabel.length > 1 ? byLabel : byTitle
      if (matches.length > 1) {
        throw new Error(
          `${matches.length} rows are called "${row}". Name one with its parent: ${matches.map((item) => `"${labelOf(item)}"`).join(' or ')}.`,
        )
      }
      throw new Error(`No row is called "${row}". The rows are: ${list.map(labelOf).join(', ')}.`)
    }
    const refuseReadOnly = () => {
      const source = readOnly()
      if (source !== undefined) {
        throw new Error(`This tree shows rows of “${source}” and is read-only here. Change them in “${source}”, or use update_rows.`)
      }
    }
    const saveOrThrow = (edit: TreeEdit) => {
      const result = save(edit, 'imperative')
      if (!result.ok) throw new Error(result.message)
    }
    /** Whether `key` is `ancestor` or sits under it. */
    const within = (key: string, ancestor: string) => {
      let current: TreeItemRow | undefined = itemOf(key)
      while (current) {
        if (current.key === ancestor) return true
        current = current.parent ? itemOf(current.parent) : undefined
      }
      return false
    }
    return {
      tree,
      roving,
      checkable: () => context.options().checkable === true,
      readOnly,
      /** Whether a row is picked up now, by itself or under the row that is. */
      isMoving: (key: string) => tree.moving(context.store.get(), key),
      toggle(key: string, event?: Event) {
        if (readOnly() !== undefined || context.options().checkable !== true) return
        const item = itemOf(key)
        if (item) save({ kind: 'check', key, checked: item.checked !== true }, 'item-press', event)
      },
      items: () =>
        items().map((item) => ({
          value: item.key,
          label: context.options().checkable ? `${labelOf(item)}${item.checked ? ' (done)' : ''}` : labelOf(item),
        })),
      /** Checks or unchecks a row. `row` is its name; a nested row may add its parent, as "Paint (in Kitchen)". */
      setChecked(row: unknown, checked: unknown) {
        refuseReadOnly()
        if (context.options().checkable !== true) throw new Error('This tree has no checkboxes.')
        if (typeof checked !== 'boolean') throw new Error('setChecked takes the row name and true or false.')
        const item = findRow(row)
        if (item.checked === checked) return
        saveOrThrow({ kind: 'check', key: item.key, checked })
      },
      /**
       * Moves a row, with the rows under it, inside another row: `parent` is
       * that row's name, or "" for the top level. `position` is its place
       * among the parent's rows, from 1; without it the row goes last.
       */
      moveRow(row: unknown, parent: unknown, position?: unknown) {
        refuseReadOnly()
        const item = findRow(row)
        let parentKey: string | null = null
        if (parent !== '' && parent !== null && parent !== undefined) {
          const target = findRow(parent, 'parent row')
          if (within(target.key, item.key)) throw new Error('A row cannot move inside itself or a row under it.')
          parentKey = target.key
        }
        const siblings = items().filter((candidate) => candidate.parent === parentKey && candidate.key !== item.key)
        let index = siblings.length
        if (position !== undefined && position !== null) {
          const place = Number(position)
          if (!Number.isInteger(place) || place < 1) throw new Error('The position is a whole number from 1.')
          index = Math.min(place - 1, siblings.length)
        }
        saveOrThrow({ kind: 'move', key: item.key, parent: parentKey, index })
      },
    }
  },
  agent: { actions: ['setChecked', 'moveRow'], items: (api) => api.items() },
  slots: (slot) => ({
    root: slot<{}, { error: string | null; rows: TreeReorderRow[] }>({
      role: 'tree',
      keys: { none: 'Each row handles its own keys.' },
      // The draft's rows while a row moves, so it shows where it would land.
      state: (state, { api }) => ({ error: state.error, rows: api.tree.rows(state) }),
    }),
    row: slot<{ value: string; level: number }, { moving: boolean; dragging: boolean }>({
      props: { value: 'string', level: 'number' },
      role: 'treeitem',
      focus: 'roving',
      press: { none: 'A row does nothing when pressed. Its checkbox and its menu are their own controls.' },
      keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' ', 'Escape'],
      state: (state, { api, key }) => ({ moving: api.tree.moving(state, key), dragging: api.tree.dragging(state, key) }),
      attrs: (state, part) => ({
        tabindex: part.api.roving.tabIndex(state, part),
        'aria-level': String(part.props.level),
        'data-moving': part.api.tree.moving(state, part.key) ? '' : undefined,
      }),
      on: {
        keydown: (event, { api, key, el }) => {
          const press = event as KeyboardEvent
          if (press.target !== el || !el) return
          if (press.key === ' ' && !press.shiftKey && api.checkable() && !api.isMoving(key)) {
            press.preventDefault()
            api.toggle(key, press)
            return
          }
          if (api.readOnly() === undefined && api.tree.keydown(press, key)) return
          api.roving.keydown(press, el)
        },
        pointerdown: (event, { api, key }) => {
          // The board grid drags the whole widget on a press; a row press drags the row.
          event.stopPropagation()
          if (api.readOnly() === undefined) api.tree.pointerdown(event as PointerEvent, key)
        },
      },
      bind: (el, part) => {
        const leaveTree = part.api.tree.bind(el, part.key)
        const leaveRoving = part.api.roving.bind(el, part)
        return () => {
          leaveTree()
          leaveRoving()
        }
      },
    }),
    check: slot<{ value: string }>({
      props: { value: 'string' },
      attrs: () => ({ 'aria-hidden': 'true' }),
      on: {
        click: (event, { api, props }) => api.toggle(props.value, event),
      },
    }),
  }),
})

type Handle = PrimitiveHandle<typeof viewTree>

/**
 * Renders the tree. The widget draws each row's details and what ends the
 * row, such as its menu.
 */
export function ViewTree({
  name,
  items,
  checkable,
  readOnly,
  onSave,
  detail,
  rowEnd,
  error,
}: {
  name: string
  items: TreeItemRow[]
  checkable: boolean
  readOnly?: string
  onSave: OnSave<TreeEdit>
  detail?: (key: string) => ReactNode
  rowEnd?: (key: string) => ReactNode
  error: (message: string) => ReactNode
}) {
  const handle = usePrimitive(viewTree, { items, checkable, readOnly, onSave })
  const byKey = new Map(items.map((item) => [item.key, item]))
  return usePart(
    handle,
    'root',
    {},
    {
      'aria-label': name,
      style: ROOT,
      children: (state: { error: string | null; rows: TreeReorderRow[] }) => (
        <>
          {state.error ? error(state.error) : null}
          {state.rows.map((row) => {
            const item = byKey.get(row.key)
            if (!item) return null
            return (
              <Row
                key={row.key}
                handle={handle}
                item={item}
                depth={row.depth}
                checkable={checkable}
                readOnly={readOnly !== undefined}
                detail={detail?.(row.key)}
                end={rowEnd?.(row.key)}
              />
            )
          })}
        </>
      ),
    },
    'ul',
  )
}

function Row({
  handle,
  item,
  depth,
  checkable,
  readOnly,
  detail,
  end,
}: {
  handle: Handle
  item: TreeItemRow
  depth: number
  checkable: boolean
  readOnly: boolean
  detail?: ReactNode
  end?: ReactNode
}) {
  return usePart(
    handle,
    'row',
    { value: item.key, level: depth + 1 },
    {
      'aria-label': item.title,
      ...{ 'data-row-key': item.key },
      'aria-checked': checkable ? (item.checked ? 'true' : 'false') : undefined,
      style: (state: { moving: boolean; dragging: boolean }) => ({
        ...ROW,
        paddingInlineStart: `calc(var(--spacing-2) + ${depth} * var(--spacing-6))`,
        cursor: readOnly ? 'default' : state.dragging ? 'grabbing' : 'grab',
        backgroundColor: state.moving ? 'var(--color-overlay-hover)' : 'transparent',
        outlineStyle: state.moving ? 'dashed' : undefined,
        opacity: state.dragging ? 0.6 : 1,
      }),
      children: (
        <>
          {checkable ? <Check handle={handle} rowKey={item.key} checked={item.checked === true} /> : null}
          <span style={TEXT}>
            <span style={{ ...TITLE, textDecoration: item.checked ? 'line-through' : undefined }}>{item.title}</span>
            {detail ? <span style={DETAIL}>{detail}</span> : null}
          </span>
          {end ? <span style={END}>{end}</span> : null}
        </>
      ),
    },
    'li',
  )
}

function Check({ handle, rowKey, checked }: { handle: Handle; rowKey: string; checked: boolean }) {
  return usePart(
    handle,
    'check',
    { value: rowKey },
    { style: CHECK, children: <CheckboxIndicator state={checked ? 'checked' : 'unchecked'} size="md" /> },
    'span',
  )
}

const ROOT: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-0-5)',
  margin: 0,
  padding: 0,
  listStyle: 'none',
  minWidth: 0,
}

const ROW: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--spacing-2)',
  minHeight: 'var(--size-element-md)',
  paddingBlock: 'var(--spacing-1)',
  paddingInlineEnd: 'var(--spacing-1)',
  borderRadius: 'var(--radius-inner)',
  outlineOffset: 'calc(var(--spacing-0-5) * -1)',
  touchAction: 'none',
  userSelect: 'none',
}

const CHECK: CSSProperties = { display: 'inline-flex', flexShrink: 0, cursor: 'pointer' }

const TEXT: CSSProperties = { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }

const TITLE: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  color: 'var(--color-text-primary)',
}

const DETAIL: CSSProperties = {
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  color: 'var(--color-text-secondary)',
}

const END: CSSProperties = { display: 'inline-flex', flexShrink: 0, marginInlineStart: 'auto' }
