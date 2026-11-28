import { createRowId, createWidgetId } from '../model/ids'
import { parseRowValues, validateValue } from '../model/fields'
import { KANBAN_UNGROUPED, placeRowInColumn } from '../model/kanbanOrder'
import { clearReferences, referenceContext, rowLabel } from '../model/references'
import { autoPlace } from '../model/layout'
import { treeLoopMessage, treeParentKeys } from '../model/treeLoops'
import { moveTreeRow } from '../model/viewData'
import { LIMITS } from '../model/limits'
import type {
  Actor,
  Field,
  GridPosition,
  Row,
  Widget,
} from '../model/types'
import { createWidget, defaultConfig, defaultDataset } from '../model/widgets'
import { useBoardStore } from './boardStore'
import { mutate } from './mutate'

/** Widget types a human can create without an agent; the rest need bound fields first. */
export const HUMAN_WIDGET_TYPES = ['note', 'checklist', 'table'] as const
export type HumanWidgetType = (typeof HUMAN_WIDGET_TYPES)[number]

const HUMAN_WIDGET_TITLES: Record<HumanWidgetType, string> = {
  note: 'New note',
  checklist: 'New checklist',
  table: 'New table',
}

export const BOARD_TITLE_MAX = 60
export const WIDGET_TITLE_MAX = 80

const now = () => new Date().toISOString()

function widgetById(widgetId: string): Widget | undefined {
  return useBoardStore.getState().document.widgets.find((widget) => widget.id === widgetId)
}

/** Why these new values would put a tree row under itself or its own descendant. */
function loopIn(widget: Widget, changes: Array<{ rowId: string; key: string; value: unknown }>): string | undefined {
  if (!widget.dataset) return undefined
  const keys = treeParentKeys(useBoardStore.getState().document.widgets, widget.id)
  if (keys.size === 0) return undefined
  return treeLoopMessage(widget.dataset.rows, widget.dataset.fields, keys, changes)
}

function stamp(widget: Widget, actor: Actor, timestamp: string) {
  widget.updatedAt = timestamp
  widget.lastModifiedBy = actor
}

function samePosition(left: GridPosition, right: GridPosition): boolean {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.w === right.w &&
    left.h === right.h
  )
}

/**
 * Persist the grid layout after a human drag or resize. The grid compacts and
 * pushes neighbours while one widget moves, so every widget whose position
 * changed is written in the same command; otherwise the stored board (what
 * the agent reads) drifts from what the human sees on screen.
 */
export function humanApplyLayout(
  layout: Array<GridPosition & { widgetId: string }>,
  primaryWidgetId: string,
  action: 'move' | 'resize',
): boolean {
  const widgets = useBoardStore.getState().document.widgets
  const primary = widgets.find((widget) => widget.id === primaryWidgetId)
  if (!primary) return false
  const next = new Map(
    layout.map(({ widgetId, x, y, w, h }) => [widgetId, { x, y, w, h }]),
  )
  const changed = widgets.filter((widget) => {
    const position = next.get(widget.id)
    return position !== undefined && !samePosition(widget.position, position)
  })
  if (changed.length === 0) return false
  const timestamp = now()
  mutate(
    {
      actor: 'human',
      action: action === 'move' ? 'move_widget' : 'resize_widget',
      summary: `${action === 'move' ? 'Moved' : 'Resized'} “${primary.title}”`,
    },
    (draft) => {
      for (const widget of draft.widgets) {
        const position = next.get(widget.id)
        if (!position || samePosition(widget.position, position)) continue
        widget.position = position
        stamp(widget, 'human', timestamp)
      }
    },
  )
  return true
}

export function humanAddWidget(
  type: HumanWidgetType,
): { ok: true; widgetId: string } | { ok: false; message: string } {
  const widgets = useBoardStore.getState().document.widgets
  if (widgets.length >= LIMITS.widgetsPerBoard) {
    return {
      ok: false,
      message: `The board already has ${LIMITS.widgetsPerBoard} widgets.`,
    }
  }
  const widgetId = createWidgetId()
  const title = HUMAN_WIDGET_TITLES[type]
  const timestamp = now()
  mutate(
    {
      actor: 'human',
      action: 'add_widget',
      summary: `Added ${type} “${title}”`,
    },
    (draft) => {
      draft.widgets.push(
        createWidget({
          id: widgetId,
          type,
          title,
          position: autoPlace(draft.widgets, type),
          config: defaultConfig(type),
          dataset: defaultDataset(type),
          createdAt: timestamp,
          updatedAt: timestamp,
          lastModifiedBy: 'human',
        }),
      )
    },
  )
  return { ok: true, widgetId }
}

export function humanRenameBoard(
  title: string,
): { ok: true } | { ok: false; message: string } {
  const next = title.trim()
  if (!next) return { ok: false, message: 'Give the board a name.' }
  if (next.length > BOARD_TITLE_MAX) {
    return {
      ok: false,
      message: `Keep the name to ${BOARD_TITLE_MAX} characters.`,
    }
  }
  if (next === useBoardStore.getState().document.title) return { ok: true }
  mutate(
    {
      actor: 'human',
      action: 'rename_board',
      summary: `Renamed board to “${next}”`,
    },
    (draft) => {
      draft.title = next
    },
  )
  return { ok: true }
}

export function humanRenameWidget(
  widgetId: string,
  title: string,
): { ok: true } | { ok: false; message: string } {
  const widget = widgetById(widgetId)
  if (!widget) return { ok: false, message: 'This widget is no longer on the board.' }
  const next = title.trim()
  if (!next) return { ok: false, message: 'Give the widget a name.' }
  if (next.length > WIDGET_TITLE_MAX) {
    return {
      ok: false,
      message: `Keep the name to ${WIDGET_TITLE_MAX} characters.`,
    }
  }
  if (next === widget.title) return { ok: true }
  const timestamp = now()
  mutate(
    {
      actor: 'human',
      action: 'update_widget',
      summary: `Renamed “${widget.title}” to “${next}”`,
    },
    (draft) => {
      const target = draft.widgets.find(
        (candidate) => candidate.id === widgetId,
      )
      if (!target) return
      target.title = next
      stamp(target, 'human', timestamp)
    },
  )
  return { ok: true }
}

export function humanDeleteWidget(widgetId: string): void {
  const widget = widgetById(widgetId)
  if (!widget) return
  mutate(
    {
      actor: 'human',
      action: 'remove_widget',
      summary: `Removed “${widget.title}”`,
    },
    (draft) => {
      draft.widgets = draft.widgets.filter((candidate) => candidate.id !== widgetId)
      draft.mintedTools = draft.mintedTools.filter((tool) => tool.widgetId !== widgetId)
    },
  )
}

export function humanAddBlankRow(widgetId: string): { ok: true; rowId: string } | { ok: false; message: string } {
  return addBlankRowAs('human', widgetId)
}

/** Add one empty row for whichever actor made the change (see `addRowAs`). */
export function addBlankRowAs(
  actor: Actor,
  widgetId: string,
): { ok: true; rowId: string } | { ok: false; message: string } {
  const widget = widgetById(widgetId)
  if (!widget || widget.type === 'note' || !widget.dataset) {
    return { ok: false, message: 'This widget has no dataset.' }
  }
  if (widget.dataset.rows.length >= LIMITS.rowsPerWidget) {
    return {
      ok: false,
      message: `This widget already has ${LIMITS.rowsPerWidget} rows.`,
    }
  }
  const rowId = createRowId()
  const timestamp = now()
  mutate(
    {
      actor,
      action: 'add_rows',
      summary: `Added a row to “${widget.title}”`,
      viaAct: actor === 'agent',
    },
    (draft) => {
      const target = draft.widgets.find((candidate) => candidate.id === widgetId)
      if (!target || target.type === 'note' || !target.dataset) return
      target.dataset.rows.push({
        _id: rowId,
        _createdAt: timestamp,
        _updatedAt: timestamp,
        _createdBy: actor,
      })
      stamp(target, actor, timestamp)
    },
  )
  return { ok: true, rowId }
}

export function humanAddRow(
  widgetId: string,
  values: Record<string, unknown>,
  summary?: string,
): { ok: true; rowId: string } | { ok: false; message: string } {
  return addRowAs('human', widgetId, values, summary)
}

/**
 * Add one row for whichever actor made the change. Actor `agent` comes only
 * from a UI SDK control during an `act` step, so the change joins the act group.
 */
export function addRowAs(
  actor: Actor,
  widgetId: string,
  values: Record<string, unknown>,
  summary?: string,
): { ok: true; rowId: string } | { ok: false; message: string } {
  const widget = widgetById(widgetId)
  if (!widget || widget.type === 'note' || !widget.dataset) {
    return { ok: false, message: 'This widget has no dataset.' }
  }
  if (widget.dataset.rows.length >= LIMITS.rowsPerWidget) {
    return {
      ok: false,
      message: `This widget already has ${LIMITS.rowsPerWidget} rows.`,
    }
  }
  const parsed = parseRowValues(widget.dataset.fields, values, {
    index: 0,
    partial: false,
    context: referenceContext(useBoardStore.getState().document.widgets, widgetId),
  })
  if (!parsed.ok) {
    return { ok: false, message: parsed.issues[0]?.issue ?? 'Invalid row.' }
  }
  const rowId = createRowId()
  const timestamp = now()
  mutate(
    {
      actor,
      action: 'add_rows',
      summary: summary ?? `Added a row to “${widget.title}”`,
      viaAct: actor === 'agent',
    },
    (draft) => {
      const target = draft.widgets.find((candidate) => candidate.id === widgetId)
      if (!target || target.type === 'note' || !target.dataset) return
      target.dataset.rows.push({
        _id: rowId,
        _createdAt: timestamp,
        _updatedAt: timestamp,
        _createdBy: actor,
        ...parsed.values,
      })
      stamp(target, actor, timestamp)
    },
  )
  return { ok: true, rowId }
}

export function humanUpdateCell(
  widgetId: string,
  rowId: string,
  field: Field,
  value: unknown,
  summary?: string,
): { ok: true } | { ok: false; message: string } {
  return updateCellAs('human', widgetId, rowId, field, value, summary)
}

/**
 * Edit one cell for whichever actor made the change. Only a UI SDK control's
 * change callback calls this with actor `agent`: there `source: "agent"`
 * means an `act` step (see src/uisdk/source.ts), so the change is marked
 * `viaAct` and joins the open act group.
 */
export function updateCellAs(
  actor: Actor,
  widgetId: string,
  rowId: string,
  field: Field,
  value: unknown,
  summary?: string,
): { ok: true } | { ok: false; message: string } {
  const widget = widgetById(widgetId)
  if (!widget || widget.type === 'note' || !widget.dataset) {
    return { ok: false, message: 'This widget has no dataset.' }
  }
  const result = validateValue(
    field,
    value,
    referenceContext(useBoardStore.getState().document.widgets, widgetId),
  )
  if (!result.ok) return { ok: false, message: result.message }
  const loop = loopIn(widget, [{ rowId, key: field.key, value: result.value }])
  if (loop) return { ok: false, message: loop }
  const timestamp = now()
  mutate(
    {
      actor,
      action: 'update_rows',
      summary: summary ?? `Edited “${widget.title}”`,
      viaAct: actor === 'agent',
    },
    (draft) => {
      const target = draft.widgets.find((candidate) => candidate.id === widgetId)
      if (!target || target.type === 'note' || !target.dataset) return
      const row = target.dataset.rows.find((candidate) => candidate._id === rowId)
      if (!row) return
      if (result.value === undefined) delete row[field.key]
      else row[field.key] = result.value
      row._updatedAt = timestamp
      stamp(target, actor, timestamp)
    },
  )
  return { ok: true }
}

export type CellChange = { rowId: string; field: Field; value: unknown }

/**
 * Edit several cells as one change, such as a pasted block. Every value is
 * checked first; one bad value changes nothing.
 */
export function updateCellsAs(
  actor: Actor,
  widgetId: string,
  changes: CellChange[],
  summary: string,
): { ok: true } | { ok: false; message: string } {
  const widget = widgetById(widgetId)
  if (!widget || widget.type === 'note' || !widget.dataset) {
    return { ok: false, message: 'This widget has no dataset.' }
  }
  const context = referenceContext(useBoardStore.getState().document.widgets, widgetId)
  const checked: Array<{ rowId: string; key: string; value: unknown }> = []
  for (const change of changes) {
    const result = validateValue(change.field, change.value, context)
    if (!result.ok) {
      return { ok: false, message: result.message }
    }
    checked.push({ rowId: change.rowId, key: change.field.key, value: result.value })
  }
  if (checked.length === 0) return { ok: true }
  const loop = loopIn(widget, checked)
  if (loop) return { ok: false, message: loop }
  const timestamp = now()
  mutate(
    { actor, action: 'update_rows', summary, viaAct: actor === 'agent' },
    (draft) => {
      const target = draft.widgets.find((candidate) => candidate.id === widgetId)
      if (!target || target.type === 'note' || !target.dataset) return
      for (const change of checked) {
        const row = target.dataset.rows.find((candidate) => candidate._id === change.rowId)
        if (!row) continue
        if (change.value === undefined) delete row[change.key]
        else row[change.key] = change.value
        row._updatedAt = timestamp
      }
      stamp(target, actor, timestamp)
    },
  )
  return { ok: true }
}

/** Replace a note's markdown for whichever actor made the change. */
export function updateNoteAs(
  actor: Actor,
  widgetId: string,
  markdown: string,
): { ok: true } | { ok: false; message: string } {
  const widget = widgetById(widgetId)
  if (!widget || widget.type !== 'note') {
    return { ok: false, message: 'This note is no longer on the board.' }
  }
  if (markdown.length > LIMITS.noteMarkdown) {
    return {
      ok: false,
      message: `Keep the note to ${LIMITS.noteMarkdown} characters.`,
    }
  }
  if (markdown === (widget.config.markdown ?? '')) return { ok: true }
  const timestamp = now()
  mutate(
    {
      actor,
      action: 'update_widget',
      summary: `Edited note “${widget.title}”`,
      viaAct: actor === 'agent',
    },
    (draft) => {
      const target = draft.widgets.find((candidate) => candidate.id === widgetId)
      if (!target || target.type !== 'note') return
      target.config = {
        markdown,
        variant: target.config.variant ?? 'plain',
      }
      stamp(target, actor, timestamp)
    },
  )
  return { ok: true }
}

export function humanMoveKanbanCard(
  widgetId: string,
  rowId: string,
  groupField: Field,
  column: string,
  index: number,
  summary: string,
): { ok: true; changed: boolean } | { ok: false; message: string } {
  return moveKanbanCardAs('human', widgetId, rowId, groupField, column, index, summary)
}

/** Move a card for whichever actor made the change (see `addRowAs`). */
export function moveKanbanCardAs(
  actor: Actor,
  widgetId: string,
  rowId: string,
  groupField: Field,
  column: string,
  index: number,
  summary: string,
): { ok: true; changed: boolean } | { ok: false; message: string } {
  const widget = widgetById(widgetId)
  // A kanban widget, or a lanes node of a composed view.
  if (!widget || (widget.type !== 'kanban' && widget.type !== 'view') || !widget.dataset) {
    return { ok: false, message: 'These cards are no longer on the board.' }
  }
  if (column !== KANBAN_UNGROUPED) {
    const result = validateValue(groupField, column)
    if (!result.ok) return { ok: false, message: result.message }
  }
  const placed = placeRowInColumn(
    widget.dataset.rows,
    rowId,
    groupField.key,
    column,
    index,
  )
  if (!placed) return { ok: true, changed: false }

  const timestamp = now()
  mutate(
    {
      actor,
      action: 'update_rows',
      summary,
      viaAct: actor === 'agent',
    },
    (draft) => {
      const target = draft.widgets.find((candidate) => candidate.id === widgetId)
      if (!target || (target.type !== 'kanban' && target.type !== 'view') || !target.dataset) return
      const next = placeRowInColumn(
        target.dataset.rows,
        rowId,
        groupField.key,
        column,
        index,
      )
      if (!next) return
      const moved = next.find((candidate) => candidate._id === rowId)
      if (moved) moved._updatedAt = timestamp
      target.dataset.rows = next
      stamp(target, actor, timestamp)
    },
  )
  return { ok: true, changed: true }
}

/**
 * Move a tree row under another row (or to the top when `parentId` is null),
 * at `index` among that parent's children, for whichever actor made the
 * change. One `update_rows` change: the row's parent value and its place in
 * the rows, so one undo puts both back.
 */
export function moveTreeRowAs(
  actor: Actor,
  widgetId: string,
  rowId: string,
  parentField: Field,
  parentId: string | null,
  index: number,
  summary: string,
): { ok: true; changed: boolean } | { ok: false; message: string } {
  const widget = widgetById(widgetId)
  if (!widget || widget.type === 'note' || !widget.dataset) {
    return { ok: false, message: 'This widget has no dataset.' }
  }
  if (!widget.dataset.rows.some((row) => row._id === rowId)) {
    return { ok: false, message: 'That row is no longer here.' }
  }
  if (parentId !== null) {
    const result = validateValue(
      parentField,
      parentId,
      referenceContext(useBoardStore.getState().document.widgets, widgetId),
    )
    if (!result.ok) return { ok: false, message: result.message }
  }
  // Checked for every tree, even when no tree node binds this field yet.
  const loop = treeLoopMessage(widget.dataset.rows, widget.dataset.fields, new Set([parentField.key]), [
    { rowId, key: parentField.key, value: parentId ?? undefined },
  ])
  if (loop) return { ok: false, message: loop }
  const before = widget.dataset.rows
  const next = moveTreeRow(before, rowId, parentField.key, parentId, index)
  const same =
    next.length === before.length &&
    next.every((row, at) => row._id === before[at]._id && row[parentField.key] === before[at][parentField.key])
  if (same) return { ok: true, changed: false }
  const timestamp = now()
  mutate(
    { actor, action: 'update_rows', summary, viaAct: actor === 'agent' },
    (draft) => {
      const target = draft.widgets.find((candidate) => candidate.id === widgetId)
      if (!target || target.type === 'note' || !target.dataset) return
      const moved = moveTreeRow(target.dataset.rows, rowId, parentField.key, parentId, index)
      const row = moved.find((candidate) => candidate._id === rowId)
      if (row) row._updatedAt = timestamp
      target.dataset.rows = moved
      stamp(target, actor, timestamp)
    },
  )
  return { ok: true, changed: true }
}

/** Add a copy of one row's values, for whichever actor made the change (see `addRowAs`). */
export function duplicateRowAs(
  actor: Actor,
  widgetId: string,
  rowId: string,
): { ok: true; rowId: string } | { ok: false; message: string } {
  const widget = widgetById(widgetId)
  if (!widget || widget.type === 'note' || !widget.dataset) {
    return { ok: false, message: 'This widget has no dataset.' }
  }
  const row = widget.dataset.rows.find((candidate) => candidate._id === rowId)
  if (!row) return { ok: false, message: 'That row is no longer here.' }
  const values = Object.fromEntries(
    widget.dataset.fields.filter((field) => row[field.key] !== undefined).map((field) => [field.key, row[field.key]]),
  )
  return addRowAs(
    actor,
    widgetId,
    structuredClone(values),
    `Duplicated “${rowLabel(widget.dataset.fields, row)}” in “${widget.title}”`,
  )
}

/**
 * Delete one row. Only a person does this from a control: every control that
 * deletes is marked `data-agent-confirm`, so `act` cannot press it.
 */
export function humanDeleteRowNamed(widgetId: string, rowId: string): void {
  const widget = widgetById(widgetId)
  if (!widget || widget.type === 'note' || !widget.dataset) return
  const row = widget.dataset.rows.find((candidate) => candidate._id === rowId)
  if (!row) return
  mutate(
    {
      actor: 'human',
      action: 'delete_rows',
      summary: `Removed “${rowLabel(widget.dataset.fields, row)}” from “${widget.title}”`,
    },
    (draft) => {
      const target = draft.widgets.find((candidate) => candidate.id === widgetId)
      if (!target || target.type === 'note' || !target.dataset) return
      target.dataset.rows = target.dataset.rows.filter((candidate) => candidate._id !== rowId)
      stamp(target, 'human', now())
      clearReferences(draft.widgets as Widget[], widgetId, new Set([rowId]))
    },
  )
}

export function humanDeleteRow(widgetId: string, rowId: string): void {
  const widget = widgetById(widgetId)
  if (!widget || widget.type === 'note' || !widget.dataset) return
  const row = widget.dataset.rows.find((candidate) => candidate._id === rowId)
  const label =
    row && typeof row.text === 'string'
      ? row.text
      : row && typeof row.title === 'string'
        ? row.title
        : 'a row'
  mutate(
    {
      actor: 'human',
      action: 'delete_rows',
      summary: `Removed ${label} from “${widget.title}”`,
    },
    (draft) => {
      const target = draft.widgets.find((candidate) => candidate.id === widgetId)
      if (!target || target.type === 'note' || !target.dataset) return
      target.dataset.rows = target.dataset.rows.filter((candidate) => candidate._id !== rowId)
      stamp(target, 'human', now())
      // Same change as the delete, so one undo restores the row and the references.
      clearReferences(draft.widgets as Widget[], widgetId, new Set([rowId]))
    },
  )
}

/**
 * A cell value as a person reads it. `widgets` and `ownerId` let a reference
 * show the target row's label instead of its id.
 */
export function formatCell(
  field: Field,
  row: Row,
  board?: { widgets: readonly Widget[]; ownerId: string },
): string {
  return formatValue(field, row[field.key], board)
}

export function formatValue(
  field: Field,
  value: unknown,
  board?: { widgets: readonly Widget[]; ownerId: string },
): string {
  if (value === undefined || value === null || value === '') return ''
  switch (field.type) {
    case 'boolean':
      return value ? 'Yes' : 'No'
    case 'multi_select':
      return Array.isArray(value) ? value.join(', ') : String(value)
    case 'datetime': {
      const date = new Date(String(value))
      return Number.isNaN(date.getTime())
        ? String(value)
        : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    }
    case 'reference': {
      const ids = Array.isArray(value) ? value.map(String) : [String(value)]
      if (!board) return ids.length === 1 ? '1 linked row' : `${ids.length} linked rows`
      const targetId = field.target === 'self' ? board.ownerId : field.target
      const target = board.widgets.find((widget) => widget.id === targetId)
      if (!target?.dataset) return 'Source widget was removed'
      const dataset = target.dataset
      return ids
        .map((id) => {
          const row = dataset.rows.find((candidate) => candidate._id === id)
          return row ? rowLabel(dataset.fields, row) : 'Deleted row'
        })
        .join(', ')
    }
    default:
      return String(value)
  }
}
