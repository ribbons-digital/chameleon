import { VisuallyHidden } from '@astryxdesign/core/VisuallyHidden'
import {
  byCell,
  byCellRange,
  createCellRange,
  createGridFocus,
  createInlineEdit,
  definePrimitive,
  selects,
  textToCells,
  type CellRange,
  type GridCell,
} from '@ui-sdk/core'
import { usePart, usePrimitive, type PrimitiveHandle } from '@ui-sdk/react/primitive'
import type { CSSProperties, ReactNode } from 'react'
import { saveThrough, type OnSave } from './save'

/** How a person edits a column's cells: see `CellKind` in the table widget. */
export type GridColumn = { key: string; label: string; kind: 'toggle' | 'pick' | 'text' }

/** A row: its id and the name people and the agent know it by. */
export type GridRow = { key: string; label: string }

/** One cell to change, with the new value as text. */
export type GridChange = { row: string; col: string; text: string }

/** What the grid asks the widget to save. */
export type GridEdit = { changes: GridChange[]; kind: 'edit' | 'paste' | 'toggle' }

type GridOptions = {
  rows?: GridRow[]
  columns?: GridColumn[]
  /** Each cell's text, by row then column, as `cellText` gives it. */
  cells?: string[][]
  onSave?: OnSave<GridEdit>
  /** Why nothing here can change, for a grid that shows another widget's rows. */
  readOnly?: string
}

type GridState = {
  active: GridCell | null
  range: CellRange | null
  editing: string | null
  error: string | null
}

const cellId = (cell: GridCell) => `${cell.row}:${cell.col}`

function cellOf(id: string): GridCell {
  const [row, col] = id.split(':').map(Number)
  return { row, col }
}

function same(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
}

/**
 * A table whose cells a person edits like a spreadsheet, and an agent edits
 * with `setCell` and `paste`.
 *
 * Built on `createGridFocus` (one tab stop, arrows move), `createCellRange`
 * (Shift and drag select a block, copy and paste), and `createInlineEdit`
 * (Enter, F2, typing, or a double click edits a text cell). Space or Enter
 * flips a yes-or-no cell; Enter opens a choice cell's list. Every change
 * goes to the widget through `onSave`, which can refuse it with a message.
 */
const dataGrid = definePrimitive({
  name: 'data-grid',
  options: {
    rows: 'value',
    columns: 'value',
    cells: 'value',
    onSave: 'callback',
    readOnly: 'value',
  },
  controlled: [],
  state: (_options: GridOptions): GridState => ({ active: null, range: null, editing: null, error: null }),
  api: (context) => {
    const rows = () => context.options().rows ?? []
    const columns = () => context.options().columns ?? []
    const textAt = (cell: GridCell) => context.options().cells?.[cell.row]?.[cell.col] ?? ''
    const kindAt = (col: number) => columns()[col]?.kind ?? 'text'
    const changeAt = (cell: GridCell, text: string): GridChange | undefined => {
      const row = rows()[cell.row]
      const col = columns()[cell.col]
      return row && col ? { row: row.key, col: col.key, text } : undefined
    }
    const readOnly = () => context.options().readOnly
    const save = (edit: GridEdit, reason: string, event?: Event) => {
      const refused = readOnly()
      const result = refused ? { ok: false as const, message: refused } : saveThrough(context, edit, reason, event)
      context.store.set({ error: result.ok ? null : result.message })
      return result
    }
    const grid = createGridFocus(context, {
      key: 'active',
      rows: () => rows().length,
      cols: () => columns().length,
    })
    const range = createCellRange(context, {
      key: 'range',
      grid,
      rows: () => rows().length,
      cols: () => columns().length,
    })
    const edit = createInlineEdit(context, {
      key: 'editing',
      value: (id) => textAt(cellOf(id)),
      disabled: (id) => readOnly() !== undefined || kindAt(cellOf(id).col) !== 'text',
      commit: (id, text, details) => {
        const change = changeAt(cellOf(id), text)
        if (!change || text === textAt(cellOf(id))) return true
        return save({ changes: [change], kind: 'edit' }, details.reason, details.event).ok
      },
    })
    /** The changes that put a block of text at a cell, cut at the grid's edges. */
    const pasteChanges = (at: GridCell, text: string) => {
      const block = textToCells(text)
      const changes: GridChange[] = []
      block.forEach((line, r) => {
        line.forEach((value, c) => {
          const change = changeAt({ row: at.row + r, col: at.col + c }, value)
          if (change) changes.push(change)
        })
      })
      return changes
    }
    const findRow = (row: unknown): number => {
      const list = rows()
      if (typeof row === 'number') {
        if (Number.isInteger(row) && row >= 1 && row <= list.length) return row - 1
        throw new Error(`The table has rows 1 to ${list.length}.`)
      }
      if (typeof row !== 'string') throw new Error('Name the row by its name or its number from 1.')
      const byKey = list.findIndex((candidate) => candidate.key === row)
      if (byKey >= 0) return byKey
      const matches = list.flatMap((candidate, index) => (same(candidate.label, row) ? [index] : []))
      if (matches.length === 1) return matches[0]
      if (matches.length > 1) {
        throw new Error(
          `${matches.length} rows are called "${row}". Name the row by its number: ${matches
            .map((index) => index + 1)
            .join(' or ')}.`,
        )
      }
      if (/^\d+$/.test(row.trim())) return findRow(Number(row))
      throw new Error(
        `No row is called "${row}". The rows are: ${list.map((candidate) => candidate.label).join(', ')}.`,
      )
    }
    const findColumn = (column: unknown): number => {
      const list = columns()
      const index =
        typeof column === 'string'
          ? list.findIndex((candidate) => same(candidate.label, column) || candidate.key === column)
          : -1
      if (index < 0) {
        throw new Error(
          `No column is called "${String(column)}". The columns are: ${list
            .map((candidate) => candidate.label)
            .join(', ')}.`,
        )
      }
      return index
    }
    const saveOrThrow = (edit: GridEdit) => {
      const result = save(edit, 'imperative')
      if (!result.ok) throw new Error(result.message)
    }
    return {
      grid,
      range,
      edit,
      kindAt,
      /** Whether a cell is the active one now, read when a press starts. */
      activeNow: (cell: GridCell) => grid.isActive(context.store.get(), cell),
      /** Flips a yes-or-no cell. */
      toggle(cell: GridCell, event?: Event) {
        const change = changeAt(cell, textAt(cell) === 'Yes' ? 'No' : 'Yes')
        if (change) save({ changes: [change], kind: 'toggle' }, 'item-press', event)
      },
      /** Opens a choice cell's list, which the widget draws. */
      pick(cell: GridCell) {
        if (kindAt(cell.col) !== 'pick') return
        const refused = readOnly()
        if (refused) {
          context.store.set({ error: refused })
          return
        }
        context.store.set({ editing: cellId(cell), error: null })
      },
      /** Whether a choice cell's list is open. */
      picking: (cell: GridCell) => context.store.get().editing === cellId(cell),
      /** Closes a choice cell's list and puts focus back on the cell. */
      endPick() {
        const editing = context.store.get().editing
        context.store.set({ editing: null })
        if (editing) grid.focus(cellOf(editing), { reason: 'imperative' })
      },
      /** Saves a choice cell's new text, from the list the widget draws. */
      savePick(cell: GridCell, text: string) {
        const change = changeAt(cell, text)
        return change ? save({ changes: [change], kind: 'edit' }, 'item-press') : undefined
      },
      copyText: () => range.text(context.store.get(), textAt),
      pasteAt(text: string, event?: Event) {
        const state = context.store.get()
        const bounds = range.bounds(state)
        if (!bounds) return
        const changes = pasteChanges({ row: bounds.top, col: bounds.left }, text)
        if (changes.length > 0) save({ changes, kind: 'paste' }, 'paste', event)
      },
      items: () => rows().map((row) => ({ value: row.key, label: row.label })),
      /**
       * Sets one cell. The agent's way to edit the table. `row` is the row's
       * name or its number from 1, `column` the column's name, and `value`
       * the new value; an empty string clears the cell.
       */
      setCell(row: unknown, column: unknown, value: unknown) {
        const cell = { row: findRow(row), col: findColumn(column) }
        const text =
          value === null || value === undefined
            ? ''
            : typeof value === 'boolean'
              ? value
                ? 'Yes'
                : 'No'
              : Array.isArray(value)
                ? value.map(String).join(', ')
                : String(value)
        const change = changeAt(cell, text)
        if (change) saveOrThrow({ changes: [change], kind: 'edit' })
      },
      /**
       * Pastes a block of text, with tabs between columns and new lines
       * between rows, starting at a cell. Cells past the table's edges are
       * left out. One bad value changes nothing.
       */
      paste(row: unknown, column: unknown, text: unknown) {
        if (typeof text !== 'string') throw new Error('paste takes the block as one string.')
        const changes = pasteChanges({ row: findRow(row), col: findColumn(column) }, text)
        if (changes.length === 0) throw new Error('There was nothing to paste.')
        saveOrThrow({ changes, kind: 'paste' })
      },
    }
  },
  agent: { actions: ['setCell', 'paste'], items: (api) => api.items() },
  slots: (slot) => ({
    root: slot<{}, { error: string | null }>({
      role: 'grid',
      keys: { none: 'Each cell handles its own keys.' },
      state: (state) => ({ error: state.error }),
      on: {
        copy: (event, { api }) => {
          const clip = event as ClipboardEvent
          if (isTyping(clip.target)) return
          clip.preventDefault()
          clip.clipboardData?.setData('text/plain', api.copyText())
        },
        paste: (event, { api }) => {
          const clip = event as ClipboardEvent
          if (isTyping(clip.target)) return
          clip.preventDefault()
          api.pasteAt(clip.clipboardData?.getData('text/plain') ?? '', clip)
        },
      },
    }),
    cell: slot<{ id: string; row: number; col: number }, { editing: boolean }>({
      props: { id: 'string', row: 'number', col: 'number' },
      role: 'gridcell',
      focus: 'roving',
      selects: selects({ active: byCell, range: byCellRange, editing: ({ key }) => [key] }),
      state: (state, { key }) => ({ editing: state.editing === key }),
      attrs: (state, { props, api }) => ({
        tabindex: api.grid.tabIndex(state, props),
        'data-active': api.grid.isActive(state, props) ? '' : undefined,
        ...api.range.cellAttrs(state, props),
      }),
      on: {
        keydown: (event, { api, props, el }) => {
          const key = event as KeyboardEvent
          if (key.target !== el) return
          const kind = api.kindAt(props.col)
          const plain = !key.shiftKey && !key.ctrlKey && !key.metaKey && !key.altKey
          if (kind === 'pick' && key.key === 'Escape' && api.picking(props)) {
            key.preventDefault()
            api.endPick()
            return
          }
          if (kind === 'toggle' && plain && (key.key === ' ' || key.key === 'Enter')) {
            key.preventDefault()
            api.toggle(props, key)
            return
          }
          if (kind === 'pick' && plain && (key.key === 'Enter' || key.key === 'F2')) {
            key.preventDefault()
            api.pick(props)
            return
          }
          if (kind === 'text' && api.edit.keydown(key, props.id)) return
          api.range.keydown(key)
        },
        pointerdown: (event, { api, props, el }) => {
          if (isTyping(event.target)) return
          // A press on the cell that is already active edits it.
          if (el) el.dataset.pressedActive = api.activeNow(props) ? 'true' : ''
          api.range.pointerdown(event as PointerEvent, props)
        },
        click: (event, { api, props, el }) => {
          if (isTyping(event.target) || (event as MouseEvent).shiftKey) return
          const kind = api.kindAt(props.col)
          if (kind === 'toggle') {
            api.toggle(props, event)
            return
          }
          if (el?.dataset.pressedActive !== 'true') return
          if (kind === 'pick') api.pick(props)
          else api.edit.start(props.id, { reason: 'imperative', event })
        },
        dblclick: (event, { api, props }) => {
          if (isTyping(event.target)) return
          if (api.kindAt(props.col) === 'pick') api.pick(props)
          else api.edit.dblclick(event as MouseEvent, props.id)
        },
      },
      bind: (el, { api, props }) => api.range.bind(el, props),
    }),
    input: slot<{ id: string }>({
      props: { id: 'string' },
      present: (state, { key }) => state.editing === key,
      on: {
        keydown: (event, { api }) => {
          api.edit.inputKeydown(event as KeyboardEvent)
        },
        focusout: (event, { api }) => {
          api.edit.end('focus-out', event)
        },
      },
      bind: (el, { api }) => api.edit.bindInput(el as HTMLInputElement),
    }),
  }),
})

type Handle = PrimitiveHandle<typeof dataGrid>

/**
 * Renders the grid as a table. The widget draws each cell's content, the
 * choice list of a `pick` cell while it is open, and what ends each row,
 * such as a Delete button.
 */
export function DataGrid({
  rows,
  columns,
  cells,
  onSave,
  display,
  picker,
  rowStart,
  rowEnd,
  inputLook,
  error,
  compact,
  name = 'Cells',
  readOnly,
}: {
  rows: GridRow[]
  columns: GridColumn[]
  cells: string[][]
  onSave: OnSave<GridEdit>
  /** A cell's content when it is not being edited. */
  display: (row: number, col: number) => ReactNode
  /** The open list of a `pick` cell. Call `done` when the choice is made. */
  picker: (
    row: number,
    col: number,
    choose: (text: string) => void,
    done: () => void,
  ) => ReactNode
  /** Content before each row's cells, such as its number. */
  rowStart?: (row: number) => ReactNode
  rowEnd?: (row: number) => ReactNode
  /** Class and style of a text cell's input while editing. */
  inputLook?: { className?: string; style?: CSSProperties }
  /** Shows the last refused change, such as a validation message. */
  error: (message: string) => ReactNode
  compact?: boolean
  /** The grid's name for screen readers and the agent. */
  name?: string
  /** Why nothing here can change. Every edit is refused with this message. */
  readOnly?: string
}) {
  const handle = usePrimitive(dataGrid, { rows, columns, cells, onSave, readOnly })
  const pad = compact ? PAD_COMPACT : PAD
  return usePart(
    handle,
    'root',
    {},
    {
      'aria-label': name,
      'aria-readonly': readOnly ? true : undefined,
      'aria-rowcount': rows.length + 1,
      className: 'data-grid',
      // Each column keeps a readable width; a narrow widget scrolls the table sideways.
      style: { ...TABLE, minWidth: tableMinWidth(columns.length, rowStart !== undefined) },
      children: (state: { error: string | null }) => (
        <>
          {state.error ? (
            <caption style={CAPTION}>{error(state.error)}</caption>
          ) : null}
          <thead>
            <tr role="row">
              {rowStart ? <th role="columnheader" style={{ ...HEAD, ...pad, ...NARROW }} /> : null}
              {columns.map((column) => (
                <th key={column.key} role="columnheader" scope="col" style={{ ...HEAD, ...pad }}>
                  {column.label}
                </th>
              ))}
              <th role="columnheader" style={{ ...HEAD, ...pad, ...ACTIONS }}>
                <VisuallyHidden>Actions</VisuallyHidden>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={row.key} role="row" data-row-key={row.key}>
                {rowStart ? (
                  <td role="gridcell" style={{ ...BODY, ...pad, ...NARROW }}>
                    {rowStart(r)}
                  </td>
                ) : null}
                {columns.map((column, c) => (
                  <Cell
                    key={column.key}
                    handle={handle}
                    row={r}
                    col={c}
                    kind={column.kind}
                    pad={pad}
                    display={display}
                    picker={picker}
                    inputLook={inputLook}
                    label={`${column.label} for ${row.label}`}
                  />
                ))}
                <td role="gridcell" style={{ ...BODY, ...pad, ...ACTIONS }}>
                  {rowEnd?.(r)}
                </td>
              </tr>
            ))}
          </tbody>
        </>
      ),
    },
    'table',
  )
}

function Cell({
  handle,
  row,
  col,
  kind,
  pad,
  display,
  picker,
  inputLook,
  label,
}: {
  handle: Handle
  row: number
  col: number
  kind: GridColumn['kind']
  pad: CSSProperties
  display: (row: number, col: number) => ReactNode
  picker: (row: number, col: number, choose: (text: string) => void, done: () => void) => ReactNode
  inputLook?: { className?: string; style?: CSSProperties }
  label: string
}) {
  const id = cellId({ row, col })
  return usePart(
    handle,
    'cell',
    { id, row, col },
    {
      className: 'data-grid-cell',
      style: { ...BODY, ...pad },
      children: (state: { editing: boolean }) => {
        if (state.editing && kind === 'pick') {
          return picker(
            row,
            col,
            (text) => {
              const result = handle.api.savePick({ row, col }, text)
              if (result?.ok) handle.api.endPick()
            },
            () => handle.api.endPick(),
          )
        }
        if (state.editing) return <CellInput handle={handle} id={id} label={label} look={inputLook} />
        return <span style={CONTENT}>{display(row, col)}</span>
      },
    },
    'td',
  )
}

function CellInput({
  handle,
  id,
  label,
  look,
}: {
  handle: Handle
  id: string
  label: string
  look?: { className?: string; style?: CSSProperties }
}) {
  return usePart(
    handle,
    'input',
    { id },
    { 'aria-label': label, className: look?.className, style: look?.style },
    'input',
  )
}

function tableMinWidth(columnCount: number, hasRowStart: boolean) {
  const start = hasRowStart ? ' + var(--spacing-8)' : ''
  return `calc(var(--spacing-12) * ${columnCount * 2} + var(--spacing-10)${start})`
}

const TABLE: CSSProperties = {
  width: '100%',
  tableLayout: 'fixed',
  borderCollapse: 'collapse',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  lineHeight: 'var(--text-body-leading)',
  color: 'var(--color-text-primary)',
}

const PAD: CSSProperties = {
  paddingBlock: 'var(--spacing-3)',
  paddingInline: 'var(--spacing-3)',
}

const PAD_COMPACT: CSSProperties = {
  paddingBlock: 'var(--spacing-1)',
  paddingInline: 'var(--spacing-2)',
}

const HEAD: CSSProperties = {
  textAlign: 'start',
  fontSize: 'var(--text-label-size)',
  lineHeight: 'var(--text-label-leading)',
  fontWeight: 'var(--font-weight-medium)',
  color: 'var(--color-text-secondary)',
  borderBlockEnd: 'var(--border-width) solid var(--color-border)',
}

const BODY: CSSProperties = {
  textAlign: 'start',
  verticalAlign: 'middle',
  borderBlockEnd: 'var(--border-width) solid var(--color-border)',
  overflow: 'hidden',
}

const NARROW: CSSProperties = { width: 'var(--spacing-8)', color: 'var(--color-text-secondary)' }

const ACTIONS: CSSProperties = { width: 'var(--spacing-10)', textAlign: 'end' }

const CONTENT: CSSProperties = {
  display: 'block',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  minHeight: 'var(--text-body-leading)',
}

const CAPTION: CSSProperties = { captionSide: 'bottom', textAlign: 'start' }

