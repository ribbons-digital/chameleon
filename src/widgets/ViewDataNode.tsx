import { Card } from '@astryxdesign/core/Card'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { FieldStatus } from '@astryxdesign/core/Field'
import { Heading } from '@astryxdesign/core/Heading'
import { HStack } from '@astryxdesign/core/HStack'
import { Icon } from '@astryxdesign/core/Icon'
import { CheckboxIndicator } from '@astryxdesign/core/Indicator'
import { Markdown } from '@astryxdesign/core/Markdown'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import { lazy, Suspense, useContext, useState, type ReactNode } from 'react'
import { withLocalOffset } from '../model/fields'
import { columnValueOf, KANBAN_UNGROUPED } from '../model/kanbanOrder'
import { overlayMode } from '../model/view'
import { rowLabel } from '../model/references'
import type { Actor, ChartWidget, DataSet, Field, Row, ViewNode, ViewWidget, Widget } from '../model/types'
import {
  addDaysISO,
  aggregateRows,
  dayOf,
  fieldFor,
  filterRows,
  isoDay,
  nodeData,
  rowDays,
  shiftValue,
  sortRows,
  treeRows,
  type Aggregate,
  type FilterClause,
} from '../model/viewData'
import {
  duplicateRowAs,
  formatCell,
  formatValue,
  humanDeleteRowNamed,
  moveKanbanCardAs,
  moveTreeRowAs,
  updateCellsAs,
} from '../store/human'
import { AgentButton, AgentIconButton } from '../uisdk/AgentButton'
import { DataGrid, type GridEdit } from '../uisdk/DataGrid'
import { inputBoxLook } from '../uisdk/inputBox'
import { onSaveFrom, type SaveResult } from '../uisdk/save'
import { ViewCalendar, type CalendarDay, type CalendarEvent, type EventMove } from '../uisdk/ViewCalendar'
import { searchEntries } from '../uisdk/listSearch'
import { KanbanBoard, type BoardColumn, type CardMove } from '../uisdk/KanbanBoard'
import { BOX_HEIGHT, BOX_WIDTH, ViewCanvas, type CanvasBox, type CanvasEdit, type CanvasLink } from '../uisdk/ViewCanvas'
import { ViewGantt, type GanttItem } from '../uisdk/ViewGantt'
import { FieldList, LinkHoverCard, RowPopover, ViewWindow } from '../uisdk/viewOverlays'
import { clock } from '../uisdk/clock'
import { ViewSchedule, type BlockEdit, type ScheduleBlock, type ScheduleTrack } from '../uisdk/ViewSchedule'
import {
  DeleteRowButton,
  ListSearch,
  RowMenu,
  ViewAvatars,
  ViewList,
  ViewMeter,
  ViewPagination,
  ViewTimeline,
  type ListEntry,
} from '../uisdk/viewNodes'
import { ViewTree, type TreeEdit, type TreeItemRow } from '../uisdk/ViewTree'
import { ChartPoints } from '../uisdk/ChartPoints'
import { chartPointsOf, prepareChartData, sortChartData } from './chartData'
import { CellPicker } from './TableWidget'
import { RowWindowsContext, type RowWindows } from './rowWindows'
import { widgetStyles } from './styles'
import { cellKind, cellText, cellValueFromText } from './tableCells'

const ChartRenderer = lazy(() => import('./ChartRenderer'))

/*
 * The data nodes of a composed view: text, numbers, lists, tables, trees,
 * calendars, timelines, charts, and people. Each reads the view's own rows,
 * or with `source` another widget's rows, which it never changes. Filters,
 * the search text, the page, and the month shown are screen state.
 */

type Sort = { field: string; dir?: 'asc' | 'desc' }

type Board = { widgets: readonly Widget[]; ownerId: string }

type Read = {
  node: ViewNode
  ownerId: string
  ownerTitle: string
  dataset: DataSet
  /** The source widget's title, when the rows belong to another widget. */
  sourceTitle: string | undefined
  board: Board
  today: string
  windows: RowWindows | null
}


function prop<T>(node: ViewNode, key: string): T | undefined {
  return node.props[key] as T | undefined
}

function childOf(node: ViewNode, kind: string): ViewNode | undefined {
  return node.children?.find((child) => child.kind === kind)
}

/** A date as people read it, such as "Sat, Nov 28". The year shows when it is not this year. */
function readableDay(day: string, today: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  })
}

/** One value of a row as people read it. */
function readable(field: Field | undefined, row: Row, read: Read): string {
  if (!field) return ''
  const value = row[field.key]
  if (field.type === 'date' && typeof value === 'string') return readableDay(value, read.today)
  return field.key.startsWith('_') ? formatValue(field, value) : formatCell(field, row, read.board)
}

function titleOf(row: Row, key: string | undefined, read: Read): string {
  const text = readable(fieldFor(read.dataset.fields, key), row, read)
  return text.trim() === '' ? rowLabel(read.dataset.fields, row) : text
}

function detailsOf(row: Row, keys: string[] | undefined, read: Read): string[] {
  return (keys ?? [])
    .map((key) => readable(fieldFor(read.dataset.fields, key), row, read))
    .filter((text) => text.trim() !== '')
}

/** The rows that pass the node's filter. */
function filtered(read: Read): Row[] {
  return filterRows(read.dataset.rows, read.dataset.fields, prop<FilterClause[]>(read.node, 'filter'), read.today)
}

function readOnlyMessage(read: Read, what: string): string | undefined {
  if (read.sourceTitle === undefined) return undefined
  return `This ${what} shows rows of “${read.sourceTitle}” and is read-only here. Change them in “${read.sourceTitle}”, or use update_rows.`
}

function childrenOf(node: ViewNode, kind: string): ViewNode[] {
  return node.children?.filter((child) => child.kind === kind) ?? []
}

/** The edit_row dialog or drawer of a list, grid_table, or tree, when it has one. */
function editOverlayOf(node: ViewNode): ViewNode | undefined {
  return node.children?.find((child) => (child.kind === 'dialog' || child.kind === 'drawer') && overlayMode(child) === 'edit_row')
}

type Viewing = { overlay: ViewNode; rowId: string; from: HTMLElement | null }

/**
 * What a list, grid_table, or tree shows at the end of each row and behind
 * a swiped row: links, details, view and edit buttons, and the row menu.
 */
function useRowParts(read: Read) {
  const [viewing, setViewing] = useState<Viewing | null>(null)
  const [lastFrom, setLastFrom] = useState<HTMLElement | null>(null)
  const node = read.node
  const owned = read.sourceTitle === undefined
  const menu = owned ? childOf(node, 'row_menu') : undefined
  const swipe = owned && node.kind === 'list' ? childOf(node, 'swipe_actions') : undefined
  const menuActions = menu ? (prop<string[]>(menu, 'actions') ?? ['edit', 'duplicate', 'delete']) : []
  const swipeActions = swipe ? (prop<string[]>(swipe, 'actions') ?? ['edit', 'delete']) : []
  const edit = owned ? editOverlayOf(node) : undefined
  const views = (node.children ?? []).filter(
    (child) => (child.kind === 'dialog' || child.kind === 'drawer') && overlayMode(child) === 'view_row',
  )
  const popovers = childrenOf(node, 'popover')
  const cards = childrenOf(node, 'hover_card')
  const byId = new Map(read.dataset.rows.map((row) => [row._id, row]))
  const nameOf = (row: Row) => rowLabel(read.dataset.fields, row)
  const openEdit = (rowId: string, actor: Actor, from: HTMLElement | null) => {
    if (!edit || !read.windows) throw new Error('This row has no edit window.')
    read.windows.openEdit(edit.id, rowId, from, actor)
  }
  const entriesOf = (row: Row, keys: string[] | undefined) =>
    (keys?.length ? keys : read.dataset.fields.map((field) => field.key))
      .map((key) => fieldFor(read.dataset.fields, key))
      .filter((field): field is Field => field !== undefined)
      .map((field) => ({ label: field.label, value: readable(field, row, read) }))
  const buttonEdit = edit !== undefined && !menuActions.includes('edit') && !swipeActions.includes('edit')
  const anyEnd = menu || buttonEdit || views.length > 0 || popovers.length > 0 || cards.length > 0
  const rowEnd = anyEnd
    ? (rowId: string): ReactNode => {
        const row = byId.get(rowId)
        if (!row) return null
        const rowName = nameOf(row)
        return (
          <HStack gap={1} vAlign="center" wrap="wrap" hAlign="end">
            {cards.map((card) => {
              const href = row[prop<string>(card, 'urlField') ?? '']
              return typeof href === 'string' && href ? (
                <LinkHoverCard key={card.id} href={href} text={prop<string>(card, 'label')} />
              ) : null
            })}
            {popovers.map((popover) => (
              <RowPopover
                key={popover.id}
                label={prop<string>(popover, 'label') ?? 'Details'}
                rowName={rowName}
                entries={entriesOf(row, prop<string[]>(popover, 'fields'))}
              />
            ))}
            {views.map((overlay) => {
              const label = prop<string>(overlay, 'triggerLabel') ?? 'View'
              return (
                <AgentButton
                  key={overlay.id}
                  label={label}
                  name={`${label} ${rowName}`}
                  size="sm"
                  variant="ghost"
                  onPress={(_actor, event) => {
                    setLastFrom(event.currentTarget)
                    setViewing({ overlay, rowId, from: event.currentTarget })
                  }}
                />
              )
            })}
            {buttonEdit && (
              <AgentButton
                label="Edit"
                name={`Edit ${rowName}`}
                size="sm"
                variant="ghost"
                onPress={(actor, event) => openEdit(rowId, actor, event.currentTarget)}
              />
            )}
            {menu && (
              <RowMenu
                rowName={rowName}
                ownerTitle={read.ownerTitle}
                actions={menuActions}
                onEdit={edit ? (actor, from) => openEdit(rowId, actor, from) : undefined}
                onDuplicate={(actor) => duplicateRowAs(actor, read.ownerId, rowId)}
                onDelete={() => humanDeleteRowNamed(read.ownerId, rowId)}
              />
            )}
          </HStack>
        )
      }
    : undefined
  const behind =
    swipeActions.length > 0
      ? (rowId: string): ReactNode => {
          const row = byId.get(rowId)
          if (!row) return null
          const rowName = nameOf(row)
          return (
            <HStack gap={1} vAlign="center">
              {swipeActions.includes('edit') && edit && (
                <AgentButton
                  label="Edit"
                  name={`Edit ${rowName}`}
                  size="sm"
                  variant="secondary"
                  onPress={(actor, event) =>
                    openEdit(rowId, actor, event.currentTarget.closest<HTMLElement>('[data-row-key]'))
                  }
                />
              )}
              {swipeActions.includes('delete') && (
                <DeleteRowButton rowName={rowName} ownerTitle={read.ownerTitle} onDelete={() => humanDeleteRowNamed(read.ownerId, rowId)} />
              )}
            </HStack>
          )
        }
      : undefined
  const shownRow = viewing ? byId.get(viewing.rowId) : undefined
  const viewWindow = viewing ? (
    <ViewWindow
      kind={viewing.overlay.kind === 'drawer' ? 'drawer' : 'dialog'}
      side={read.windows?.isPhone ? 'bottom' : 'end'}
      open
      onOpenChange={(open) => {
        if (!open) setViewing(null)
      }}
      title={`${prop<string>(viewing.overlay, 'title') ?? 'Row'}${shownRow ? `: ${nameOf(shownRow)}` : ''}`}
      description={prop<string>(viewing.overlay, 'description')}
      closeLabel="Close"
      finalFocus={() => (lastFrom?.isConnected ? lastFrom : null)}
    >
      {shownRow ? (
        <FieldList entries={entriesOf(shownRow, prop<string[]>(viewing.overlay, 'fields'))} />
      ) : (
        <Text color="secondary">This row is no longer here.</Text>
      )}
    </ViewWindow>
  ) : null
  return { rowEnd, behind, viewWindow }
}

export function DataNode({
  node,
  view,
  widgets,
}: {
  node: ViewNode
  view: ViewWidget
  widgets: readonly Widget[]
}) {
  const windows = useContext(RowWindowsContext)
  if (node.kind === 'text') {
    return (
      <Markdown headingLevelStart={4} contentWidth="100%">
        {prop<string>(node, 'markdown') ?? ''}
      </Markdown>
    )
  }
  const data = nodeData(node.props, view, widgets)
  if (data.status === 'missing') {
    return (
      <EmptyState
        isCompact
        headingLevel={4}
        title="Source widget was removed."
        description="The widget this part showed is gone. Ask the agent to show data from another widget, or undo the delete."
      />
    )
  }
  const read: Read = {
    node,
    ownerId: data.ownerId,
    ownerTitle: data.ownerTitle,
    dataset: data.dataset,
    sourceTitle: data.readOnly ? data.ownerTitle : undefined,
    board: { widgets, ownerId: data.ownerId },
    today: isoDay(new Date()),
    windows,
  }
  const title = prop<string>(node, 'title')
  const body = renderKind(read)
  if (node.kind === 'stat' || node.kind === 'meter') return body
  return (
    <VStack gap={2} width="100%">
      {(title || read.sourceTitle) && (
        <VStack gap={0}>
          {title && <Heading level={4}>{title}</Heading>}
          {read.sourceTitle && (
            <Text size="sm" color="secondary">
              Shows “{read.sourceTitle}”. Change these rows there.
            </Text>
          )}
        </VStack>
      )}
      {body}
    </VStack>
  )
}

function renderKind(read: Read): ReactNode {
  switch (read.node.kind) {
    case 'stat':
      return <StatNode read={read} />
    case 'meter':
      return <MeterNode read={read} />
    case 'list':
      return <ListNode read={read} />
    case 'grid_table':
      return <GridNode read={read} />
    case 'tree':
      return <TreeNode read={read} />
    case 'calendar':
      return <CalendarNode read={read} />
    case 'timeline':
      return <TimelineNode read={read} />
    case 'chart':
      return <ChartNode read={read} />
    case 'avatar':
      return <AvatarNode read={read} />
    case 'schedule':
      return <ScheduleNode read={read} />
    case 'gantt':
      return <GanttNode read={read} />
    case 'lanes':
      return <LanesNode read={read} />
    case 'canvas':
      return <CanvasNode read={read} />
    default:
      return null
  }
}

function NoRows({ read, what }: { read: Read; what: string }) {
  const any = read.dataset.rows.length > 0
  return (
    <Text color="secondary">
      {any ? `No ${what} match right now.` : read.sourceTitle ? `“${read.sourceTitle}” has no rows yet.` : `No ${what} yet.`}
    </Text>
  )
}

// ---------------------------------------------------------------- numbers

function numberText(value: number): string {
  return Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 1 })
}

function aggregateText(value: number | string | undefined, field: Field | undefined, read: Read): string {
  if (value === undefined) return 'None yet'
  if (typeof value === 'number') return numberText(value)
  if (field?.type === 'date') return readableDay(value, read.today)
  return field ? formatValue(field, value) : value
}

function StatNode({ read }: { read: Read }) {
  const aggregate = prop<Aggregate>(read.node, 'aggregate') ?? 'count'
  const key = prop<string>(read.node, 'field')
  const field = fieldFor(read.dataset.fields, key)
  const value = aggregateRows(filtered(read), read.dataset.fields, aggregate, key)
  return (
    <VStack gap={1}>
      <Text color="secondary">{prop<string>(read.node, 'label')}</Text>
      {/* A number shows large; a date or name is longer, so it shows smaller and still fits a phone. */}
      {typeof value === 'number' || value === undefined ? (
        <Text type="display-3">{aggregateText(value, field, read)}</Text>
      ) : (
        <Text size="xl" weight="semibold">
          {aggregateText(value, field, read)}
        </Text>
      )}
      {read.sourceTitle && (
        <Text size="sm" color="secondary">
          From “{read.sourceTitle}”
        </Text>
      )}
    </VStack>
  )
}

function MeterNode({ read }: { read: Read }) {
  const aggregate = prop<Aggregate>(read.node, 'aggregate') ?? 'count'
  const key = prop<string>(read.node, 'field')
  const min = prop<number>(read.node, 'min') ?? 0
  const given = prop<number>(read.node, 'max')
  const rows = filtered(read)
  const raw = aggregateRows(rows, read.dataset.fields, aggregate, key)
  const value = typeof raw === 'number' ? raw : 0
  // Without max, a count is out of every row: "3 of 8 tasks done".
  const max = given ?? Math.max(read.dataset.rows.length, min + 1)
  const text = given === undefined ? `${numberText(value)} of ${numberText(read.dataset.rows.length)}` : `${numberText(value)} of ${numberText(given)}`
  return <ViewMeter label={prop<string>(read.node, 'label') ?? ''} value={value} min={min} max={max} text={text} />
}

// ---------------------------------------------------------------- list

function usePage(pageSize: number | undefined, count: number) {
  const [page, setPage] = useState(1)
  if (!pageSize) return { page: 1, pageCount: 1, slice: <T,>(items: T[]) => items, setPage }
  const pageCount = Math.max(1, Math.ceil(count / pageSize))
  const current = Math.min(page, pageCount)
  return {
    page: current,
    pageCount,
    slice: <T,>(items: T[]) => items.slice((current - 1) * pageSize, current * pageSize),
    setPage,
  }
}

function ListNode({ read }: { read: Read }) {
  const node = read.node
  const name = prop<string>(node, 'title') ?? `Rows of ${read.ownerTitle}`
  const [query, setQuery] = useState('')
  const sorted = sortRows(filtered(read), read.dataset.fields, prop<Sort>(node, 'sort'))
  const limit = prop<number>(node, 'limit')
  const limited = limit ? sorted.slice(0, limit) : sorted
  const all: ListEntry[] = limited.map((row) => ({
    key: row._id,
    title: titleOf(row, prop<string>(node, 'titleField'), read),
    details: detailsOf(row, prop<string[]>(node, 'detailFields'), read),
  }))
  const found = searchEntries(all, query)
  const pager = childOf(node, 'pagination')
  const paging = usePage(pager ? (prop<number>(pager, 'pageSize') ?? 10) : undefined, found.length)
  const shown = paging.slice(found)
  const parts = useRowParts(read)
  return (
    <VStack gap={2} width="100%">
      {prop<boolean>(node, 'search') && (
        <ListSearch
          label={`Search ${name}`}
          value={query}
          onValueChange={(next) => {
            setQuery(next)
            paging.setPage(1)
          }}
        />
      )}
      <ViewList
        name={name}
        entries={shown}
        rowEnd={parts.rowEnd}
        swipeActions={parts.behind}
        empty={query.trim() !== '' ? <Text color="secondary">Nothing matches “{query.trim()}”.</Text> : <NoRows read={read} what="rows" />}
      />
      {pager && paging.pageCount > 1 && (
        <ViewPagination name={`Pages of ${name}`} page={paging.page} pageCount={paging.pageCount} onPage={paging.setPage} />
      )}
      {parts.viewWindow}
    </VStack>
  )
}

// ---------------------------------------------------------------- grid_table

function GridNode({ read }: { read: Read }) {
  const node = read.node
  const fields = read.dataset.fields
  const keys = prop<string[]>(node, 'columns')
  const columnsOf = keys ? keys.map((key) => fields.find((field) => field.key === key)).filter((field): field is Field => !!field) : fields
  const rows = sortRows(filtered(read), fields, prop<Sort>(node, 'sort'))
  const pager = childOf(node, 'pagination')
  const paging = usePage(pager ? (prop<number>(pager, 'pageSize') ?? 10) : undefined, rows.length)
  const shown = paging.slice(rows)
  const parts = useRowParts(read)
  const name = prop<string>(node, 'title') ?? `Rows of ${read.ownerTitle}`
  const editable = prop<boolean>(node, 'editable') !== false
  const readOnly = readOnlyMessage(read, 'table') ?? (editable ? undefined : `This table shows cells without editing. Use update_rows to change “${read.ownerTitle}”.`)
  if (columnsOf.length === 0) return <Text color="secondary">This table has no columns yet.</Text>
  if (shown.length === 0) return <NoRows read={read} what="rows" />
  const gridRows = shown.map((row) => ({ key: row._id, label: rowLabel(fields, row) }))
  const columns = columnsOf.map((field) => ({ key: field.key, label: field.label, kind: cellKind(field) }))
  const cells = shown.map((row) => columnsOf.map((field) => cellText(field, row[field.key], read.board)))
  const menu = parts.rowEnd
  const saveEdit = (edit: GridEdit, actor: Actor): SaveResult => {
    const changes = edit.changes.map((change) => {
      const field = fields.find((candidate) => candidate.key === change.col)!
      return { rowId: change.row, field, value: cellValueFromText(field, change.text, read.board) }
    })
    const summary =
      edit.changes.length === 1
        ? `Set ${changes[0].field.label} for “${gridRows.find((row) => row.key === edit.changes[0].row)?.label ?? 'a row'}” in ${read.ownerTitle}`
        : `Changed ${edit.changes.length} cells in ${read.ownerTitle}`
    return updateCellsAs(actor, read.ownerId, changes, summary)
  }
  return (
    <VStack gap={2} width="100%">
      <VStack xstyle={widgetStyles.gridScroll}>
      <DataGrid
        name={name}
        rows={gridRows}
        columns={columns}
        cells={cells}
        readOnly={readOnly}
        compact
        onSave={onSaveFrom(saveEdit)}
        inputLook={inputBoxLook('sm')}
        error={(message) => <FieldStatus type="error" message={message} variant="detached" />}
        display={(r, c) => {
          const field = columnsOf[c]
          const row = shown[r]
          if (field.type === 'boolean') {
            return <CheckboxIndicator state={row[field.key] === true ? 'checked' : 'unchecked'} size="md" />
          }
          return readable(field, row, read)
        }}
        picker={(r, c, choose, done) => (
          <CellPicker
            field={columnsOf[c]}
            text={cells[r][c]}
            widgets={read.board.widgets}
            widgetId={read.ownerId}
            label={`${columnsOf[c].label} for ${gridRows[r].label}`}
            choose={choose}
            done={done}
          />
        )}
        rowEnd={menu ? (r) => menu(shown[r]._id) : undefined}
      />
      </VStack>
      {pager && paging.pageCount > 1 && (
        <ViewPagination name={`Pages of ${name}`} page={paging.page} pageCount={paging.pageCount} onPage={paging.setPage} />
      )}
      {parts.viewWindow}
    </VStack>
  )
}

// ---------------------------------------------------------------- tree

function TreeNode({ read }: { read: Read }) {
  const node = read.node
  const fields = read.dataset.fields
  const parentKey = prop<string>(node, 'parentField') ?? ''
  const parentField = fields.find((field) => field.key === parentKey)
  const checkKey = prop<string>(node, 'checkField')
  const checkField = checkKey ? fields.find((field) => field.key === checkKey) : undefined
  const name = prop<string>(node, 'title') ?? `Rows of ${read.ownerTitle}`
  const parts = useRowParts(read)
  const ordered = treeRows(read.dataset.rows, parentKey)
  const byId = new Map(read.dataset.rows.map((row) => [row._id, row]))
  const titleFor = (row: Row) => titleOf(row, prop<string>(node, 'titleField'), read)
  const items: TreeItemRow[] = ordered.map((entry) => ({
    key: entry.row._id,
    title: titleFor(entry.row),
    depth: entry.depth,
    parent: entry.parentId,
    ...(checkField ? { checked: entry.row[checkField.key] === true } : {}),
  }))
  if (items.length === 0) return <NoRows read={read} what="rows" />
  const save = (edit: TreeEdit, actor: Actor): SaveResult => {
    const row = byId.get(edit.key)
    if (!row) return { ok: false, message: 'That row is no longer here.' }
    if (edit.kind === 'check') {
      if (!checkField) return { ok: false, message: 'This tree has no checkboxes.' }
      return updateCellsAs(
        actor,
        read.ownerId,
        [{ rowId: edit.key, field: checkField, value: edit.checked }],
        `${edit.checked ? 'Checked' : 'Unchecked'} “${titleFor(row)}” in ${read.ownerTitle}`,
      )
    }
    if (!parentField) return { ok: false, message: 'This tree lost its parent field.' }
    const parent = edit.parent ? byId.get(edit.parent) : undefined
    const result = moveTreeRowAs(
      actor,
      read.ownerId,
      edit.key,
      parentField,
      edit.parent,
      edit.index,
      parent ? `Moved “${titleFor(row)}” under “${titleFor(parent)}” in ${read.ownerTitle}` : `Moved “${titleFor(row)}” to the top of ${read.ownerTitle}`,
    )
    return result.ok ? { ok: true } : result
  }
  const detailKeys = prop<string[]>(node, 'detailFields')
  return (
    <>
    <ViewTree
      name={name}
      items={items}
      checkable={checkField !== undefined}
      readOnly={read.sourceTitle}
      onSave={onSaveFrom(save)}
      detail={
        detailKeys?.length
          ? (key) => {
              const row = byId.get(key)
              const details = row ? detailsOf(row, detailKeys, read) : []
              return details.length ? (
                <Text size="sm" color="secondary">
                  {details.join(' · ')}
                </Text>
              ) : null
            }
          : undefined
      }
      rowEnd={parts.rowEnd}
      error={(message) => <FieldStatus type="error" message={message} variant="detached" />}
    />
    {parts.viewWindow}
    </>
  )
}

// ---------------------------------------------------------------- calendar

function monthOf(day: string): string {
  return day.slice(0, 7)
}

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number)
  const date = new Date(y, m - 1 + by, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

/** The days of a month grid: whole weeks from Monday, around the month. */
function monthDays(month: string, today: string): CalendarDay[] {
  const [y, m] = month.split('-').map(Number)
  const first = `${month}-01`
  const weekday = (new Date(y, m - 1, 1).getDay() + 6) % 7
  const start = addDaysISO(first, -weekday)
  const lastDay = new Date(y, m, 0).getDate()
  const cells = Math.ceil((weekday + lastDay) / 7) * 7
  return Array.from({ length: cells }, (_, offset) => {
    const date = addDaysISO(start, offset)
    return {
      date,
      label: readableDay(date, today),
      outside: monthOf(date) !== month,
      today: date === today,
    }
  })
}

const WEEKDAYS = Array.from({ length: 7 }, (_, index) =>
  new Date(2024, 0, 1 + index).toLocaleDateString(undefined, { weekday: 'short' }),
)

function CalendarNode({ read }: { read: Read }) {
  const node = read.node
  const fields = read.dataset.fields
  const dateKey = prop<string>(node, 'dateField') ?? ''
  const endKey = prop<string>(node, 'endField')
  const dateField = fields.find((field) => field.key === dateKey)
  const endField = endKey ? fields.find((field) => field.key === endKey) : undefined
  const [month, setMonth] = useState(() => monthOf(read.today))
  const name = prop<string>(node, 'title') ?? `Calendar of ${read.ownerTitle}`
  const rows = filtered(read)
  const titleFor = (row: Row) => titleOf(row, prop<string>(node, 'titleField'), read)
  const events: CalendarEvent[] = []
  for (const row of rows) {
    const days = rowDays(row, dateKey, endKey)
    if (days.length === 0) continue
    events.push({ key: row._id, title: titleFor(row), start: days[0], end: days[days.length - 1] })
  }
  const days = monthDays(month, read.today)
  const save = (move: EventMove, actor: Actor): SaveResult => {
    const row = rows.find((candidate) => candidate._id === move.key)
    if (!row || !dateField) return { ok: false, message: 'That row is no longer here.' }
    const changes = [{ rowId: row._id, field: dateField, value: shiftValue(row[dateKey], dateField, move.days) }]
    if (endField && row[endField.key] !== undefined) {
      changes.push({ rowId: row._id, field: endField, value: shiftValue(row[endField.key], endField, move.days) })
    }
    const start = dayOf(changes[0].value)
    return updateCellsAs(
      actor,
      read.ownerId,
      changes,
      `Moved “${titleFor(row)}” to ${start ? readableDay(start, read.today) : 'another day'} in ${read.ownerTitle}`,
    )
  }
  const [y, m] = month.split('-').map(Number)
  const monthName = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const inMonth = events.filter((event) => monthOf(event.start) <= month && monthOf(event.end) >= month).length
  return (
    <VStack gap={2} width="100%">
      <ViewCalendar
        name={name}
        events={events}
        days={days}
        weekdays={WEEKDAYS}
        readOnly={read.sourceTitle}
        onSave={onSaveFrom(save)}
        onMonth={setMonth}
        header={
          <HStack gap={2} vAlign="center" hAlign="between" width="100%">
            <Text weight="semibold">{monthName}</Text>
            <HStack gap={1}>
              <AgentIconButton
                label="Previous month"
                size="sm"
                variant="ghost"
                icon={<Icon icon="chevronLeft" size="sm" />}
                onPress={() => setMonth(shiftMonth(month, -1))}
              />
              <AgentIconButton
                label="Next month"
                size="sm"
                variant="ghost"
                icon={<Icon icon="chevronRight" size="sm" />}
                onPress={() => setMonth(shiftMonth(month, 1))}
              />
            </HStack>
          </HStack>
        }
        error={(message) => <FieldStatus type="error" message={message} variant="detached" />}
      />
      {inMonth === 0 && (
        <Text size="sm" color="secondary">
          {events.length === 0 ? 'Nothing on the calendar yet.' : `Nothing in ${monthName}.`}
        </Text>
      )}
    </VStack>
  )
}

// ---------------------------------------------------------------- timeline

function TimelineNode({ read }: { read: Read }) {
  const node = read.node
  const dateKey = prop<string>(node, 'dateField') ?? ''
  const dateField = fieldFor(read.dataset.fields, dateKey)
  const dated = filtered(read).filter((row) => dayOf(row[dateKey]) !== undefined)
  const sorted = sortRows(dated, read.dataset.fields, { field: dateKey, dir: prop<'asc' | 'desc'>(node, 'dir') ?? 'asc' })
  const limit = prop<number>(node, 'limit')
  const rows = limit ? sorted.slice(0, limit) : sorted
  if (rows.length === 0) return <NoRows read={read} what="events" />
  const name = prop<string>(node, 'title') ?? `Timeline of ${read.ownerTitle}`
  return (
    <ViewTimeline
      name={name}
      entries={rows.map((row) => {
        const details = detailsOf(row, prop<string[]>(node, 'detailFields'), read)
        return {
          key: row._id,
          title: titleOf(row, prop<string>(node, 'titleField'), read),
          dateTime: String(row[dateKey]),
          time: readable(dateField, row, read),
          ...(details.length ? { detail: details.join(' · ') } : {}),
        }
      })}
    />
  )
}

// ---------------------------------------------------------------- chart

/** The name of the count series, which is no field's key. */
const COUNT_KEY = 'Rows'

function ChartNode({ read }: { read: Read }) {
  const node = read.node
  const aggregate = prop<'none' | 'sum' | 'count' | 'avg'>(node, 'aggregate') ?? 'none'
  const yFields = prop<string[]>(node, 'yFields') ?? (aggregate === 'count' ? [COUNT_KEY] : [])
  const chart = {
    config: {
      chartType: prop<ChartWidget['config']['chartType']>(node, 'chartType') ?? 'bar',
      xField: prop<string>(node, 'xField') ?? '',
      yFields,
      aggregate,
    },
  } as ChartWidget
  const dataset: DataSet = { fields: read.dataset.fields, rows: filtered(read) }
  const data = sortChartData(prepareChartData(chart, dataset), chart, dataset)
  if (data.length === 0) return <NoRows read={read} what="rows to chart" />
  return (
    <VStack gap={1} width="100%">
      <VStack width="100%" style={{ height: 'calc(var(--spacing-10) * 6)' }}>
        <Suspense fallback={<Text color="secondary">Loading chart</Text>}>
          <ChartRenderer chartType={chart.config.chartType} data={data} yFields={yFields} labels={Object.fromEntries(read.dataset.fields.map((field) => [field.key, field.label]))} />
        </Suspense>
      </VStack>
      <ChartPoints
        points={chartPointsOf(data, chart, dataset)}
        caption={(label) => <Text type="supporting">{label}</Text>}
      />
    </VStack>
  )
}

// ---------------------------------------------------------------- avatar

function AvatarNode({ read }: { read: Read }) {
  const node = read.node
  const limit = prop<number>(node, 'limit')
  const rows = filtered(read)
  const shown = limit ? rows.slice(0, limit) : rows
  if (shown.length === 0) return <NoRows read={read} what="people" />
  const imageKey = prop<string>(node, 'imageField')
  const detailKey = prop<string>(node, 'detailField')
  return (
    <ViewAvatars
      name={prop<string>(node, 'title') ?? `People of ${read.ownerTitle}`}
      people={shown.map((row) => {
        const image = imageKey ? row[imageKey] : undefined
        const detail = detailKey ? readable(fieldFor(read.dataset.fields, detailKey), row, read) : ''
        return {
          key: row._id,
          name: titleOf(row, prop<string>(node, 'nameField'), read),
          ...(typeof image === 'string' && image ? { image } : {}),
          ...(detail ? { detail } : {}),
        }
      })}
    />
  )
}

// ---------------------------------------------------------------- schedule

function mondayOf(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return addDaysISO(day, -((new Date(y, m - 1, d).getDay() + 6) % 7))
}

/** A datetime value as its local day and minutes after midnight. */
function localTime(value: unknown): { day: string; minutes: number } | undefined {
  if (typeof value !== 'string' || !value.includes('T')) return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return { day: isoDay(date), minutes: date.getHours() * 60 + date.getMinutes() }
}

/** A local day and minutes after midnight as a datetime value with the local offset. 24:00 is the next day. */
function atLocal(day: string, minutes: number): string {
  const extra = Math.floor(minutes / (24 * 60))
  const date = extra ? addDaysISO(day, extra) : day
  return withLocalOffset(`${date}T${clock(minutes - extra * 24 * 60)}`) ?? `${date}T${clock(minutes - extra * 24 * 60)}`
}

/** The line of rows that have no choice in the track field. */
const NO_TRACK = '~none'

function ScheduleNode({ read }: { read: Read }) {
  const node = read.node
  const fields = read.dataset.fields
  const range = prop<'day' | 'week'>(node, 'range') ?? 'week'
  const step = prop<number>(node, 'step') ?? 30
  const min = (prop<number>(node, 'dayStart') ?? 8) * 60
  const max = (prop<number>(node, 'dayEnd') ?? 18) * 60
  const startField = fieldFor(fields, prop<string>(node, 'startField'))
  const endField = fieldFor(fields, prop<string>(node, 'endField'))
  const trackKey = range === 'day' ? prop<string>(node, 'trackField') : undefined
  const trackField = trackKey ? fieldFor(fields, trackKey) : undefined
  const [shown, setShown] = useState(read.today)
  const first = range === 'week' ? mondayOf(shown) : shown
  const days = range === 'week' ? Array.from({ length: 7 }, (_, offset) => addDaysISO(first, offset)) : [shown]
  const name = prop<string>(node, 'title') ?? `Schedule of ${read.ownerTitle}`
  const rows = filtered(read)
  const titleFor = (row: Row) => titleOf(row, prop<string>(node, 'titleField'), read)
  const trackOf = (row: Row): string => {
    if (!trackField) return ''
    const value = row[trackField.key]
    return typeof value === 'string' && (trackField.options ?? []).includes(value) ? value : NO_TRACK
  }
  const blocks: Array<ScheduleBlock & { row: Row }> = []
  for (const row of rows) {
    const start = localTime(startField ? row[startField.key] : undefined)
    if (!start || !days.includes(start.day)) continue
    const end = localTime(endField ? row[endField.key] : undefined)
    const endMinutes = !end ? start.minutes + step : end.day === start.day ? end.minutes : end.day > start.day ? max : start.minutes + step
    // A block outside the hours shown sits at the edge, so it can still be moved into them.
    const from = Math.min(Math.max(start.minutes, min), max - step)
    const to = Math.min(Math.max(endMinutes, from + step), max)
    blocks.push({
      id: row._id,
      track: trackField ? trackOf(row) : start.day,
      start: from,
      end: to,
      title: titleFor(row),
      time: `${clock(start.minutes)} to ${end ? clock(end.minutes) : clock(endMinutes)}`,
      row,
    })
  }
  const tracks: ScheduleTrack[] = trackField
    ? [
        ...(trackField.options ?? []).map((option) => ({ key: option, label: option })),
        ...(blocks.some((block) => block.track === NO_TRACK) ? [{ key: NO_TRACK, label: 'No value' }] : []),
      ]
    : days.map((day) => ({ key: day, label: readableDay(day, read.today) }))
  const save = (edit: BlockEdit, actor: Actor): SaveResult => {
    const block = blocks.find((candidate) => candidate.id === edit.id)
    if (!block || !startField || !endField) return { ok: false, message: 'That row is no longer here.' }
    const day = range === 'week' ? edit.track : shown
    const changes: Array<{ rowId: string; field: Field; value: unknown }> = [
      { rowId: block.id, field: startField, value: atLocal(day, edit.start) },
      { rowId: block.id, field: endField, value: atLocal(day, edit.end) },
    ]
    const moved = edit.track !== block.track
    if (trackField && moved) {
      changes.push({ rowId: block.id, field: trackField, value: edit.track === NO_TRACK ? undefined : edit.track })
    }
    const summary =
      !moved && edit.start === block.start
        ? `Changed “${block.title}” to end at ${clock(edit.end)} in ${read.ownerTitle}`
        : `Moved “${block.title}” to ${readableDay(day, read.today)} at ${clock(edit.start)}${trackField && moved ? `, ${edit.track === NO_TRACK ? 'No value' : edit.track}` : ''} in ${read.ownerTitle}`
    return updateCellsAs(actor, read.ownerId, changes, summary)
  }
  const span = range === 'week' ? 7 : 1
  const heading = range === 'week' ? `Week of ${readableDay(first, read.today)}` : readableDay(shown, read.today)
  const what = range === 'week' ? 'week' : 'day'
  return (
    <VStack gap={2} width="100%">
      <ViewSchedule
        name={name}
        tracks={tracks}
        blocks={blocks}
        min={min}
        max={max}
        step={step}
        readOnly={read.sourceTitle}
        onSave={onSaveFrom(save)}
        onShow={(date) => setShown(date)}
        header={
          <HStack gap={2} vAlign="center" hAlign="between" width="100%" wrap="wrap">
            <Text weight="semibold">{heading}</Text>
            <HStack gap={1} vAlign="center">
              <AgentButton label="Today" size="sm" variant="secondary" onPress={() => setShown(read.today)} />
              <AgentIconButton
                label={`Previous ${what}`}
                size="sm"
                variant="ghost"
                icon={<Icon icon="chevronLeft" size="sm" />}
                onPress={() => setShown(addDaysISO(shown, -span))}
              />
              <AgentIconButton
                label={`Next ${what}`}
                size="sm"
                variant="ghost"
                icon={<Icon icon="chevronRight" size="sm" />}
                onPress={() => setShown(addDaysISO(shown, span))}
              />
            </HStack>
          </HStack>
        }
        error={(message) => <FieldStatus type="error" message={message} variant="detached" />}
      />
      {blocks.length === 0 && (
        <Text size="sm" color="secondary">
          {rows.length === 0 ? 'Nothing on the schedule yet.' : `Nothing on this ${what}.`}
        </Text>
      )}
    </VStack>
  )
}

// ---------------------------------------------------------------- gantt

const DAY_MS = 24 * 60 * 60 * 1000

/** A date or datetime value as milliseconds. A date is its local midnight. */
function momentOf(value: unknown, field: Field | undefined): number | undefined {
  if (typeof value !== 'string') return undefined
  if (field?.type === 'date' || /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const day = dayOf(value)
    if (!day) return undefined
    const [y, m, d] = day.split('-').map(Number)
    return new Date(y, m - 1, d).getTime()
  }
  const time = new Date(value).getTime()
  return Number.isNaN(time) ? undefined : time
}

function GanttNode({ read }: { read: Read }) {
  const node = read.node
  const fields = read.dataset.fields
  const startField = fieldFor(fields, prop<string>(node, 'startField'))
  const endField = fieldFor(fields, prop<string>(node, 'endField'))
  const parentKey = prop<string>(node, 'parentField')
  const byDate = startField?.type === 'date'
  const name = prop<string>(node, 'title') ?? `Plan of ${read.ownerTitle}`
  type Bar = { row: Row; start: number; end: number }
  const bars: Bar[] = []
  for (const row of filtered(read)) {
    const start = momentOf(startField ? row[startField.key] : undefined, startField)
    if (start === undefined) continue
    const endAt = momentOf(endField ? row[endField.key] : undefined, endField)
    // A date bar runs to the end of its last day.
    const end = endAt === undefined || endAt < start ? start + (byDate ? DAY_MS : 60 * 60 * 1000) : endAt + (byDate ? DAY_MS : 0)
    bars.push({ row, start, end })
  }
  if (bars.length === 0) return <NoRows read={read} what="rows with dates" />
  bars.sort((a, b) => a.start - b.start)
  const origin = bars[0].start
  const shownIds = new Set(bars.map((bar) => bar.row._id))
  const parentOf = (row: Row): string | undefined => {
    const value = parentKey ? row[parentKey] : undefined
    return typeof value === 'string' && shownIds.has(value) && value !== row._id ? value : undefined
  }
  const placed = new Set<string>()
  const build = (parent: string | undefined): GanttItem[] =>
    bars
      .filter((bar) => parentOf(bar.row) === parent && !placed.has(bar.row._id))
      .map((bar) => {
        placed.add(bar.row._id)
        const children = build(bar.row._id)
        return {
          value: bar.row._id,
          label: titleOf(bar.row, prop<string>(node, 'titleField'), read),
          start: bar.start - origin,
          duration: Math.max(bar.end - bar.start, 1),
          ...(children.length ? { children } : {}),
        }
      })
  const items = build(undefined)
  // Rows in a loop of parents have no top; they show at the top level.
  for (const bar of bars) {
    if (!placed.has(bar.row._id)) items.push(...build(parentOf(bar.row)).filter((item) => item.value === bar.row._id))
  }
  const dates = new Map(
    bars.map((bar) => [
      bar.row._id,
      `${readable(startField, bar.row, read)} to ${readable(endField?.key && bar.row[endField.key] !== undefined ? endField : startField, bar.row, read)}`,
    ]),
  )
  const when = (ms: number) => {
    const date = new Date(origin + ms)
    return byDate
      ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  }
  return <ViewGantt name={name} items={items} when={when} dates={dates} />
}

// ---------------------------------------------------------------- lanes

function LanesNode({ read }: { read: Read }) {
  const node = read.node
  const fields = read.dataset.fields
  const groupField = fieldFor(fields, prop<string>(node, 'groupByField'))
  const name = prop<string>(node, 'title') ?? `Lanes of ${read.ownerTitle}`
  if (!groupField || groupField.type !== 'select') {
    return <Text color="secondary">These lanes lost their field. Ask the agent to fix the layout.</Text>
  }
  const rows = filtered(read)
  const label = (key: string) => (key === KANBAN_UNGROUPED ? 'No value' : key)
  const columns: BoardColumn[] = [...(groupField.options ?? []), KANBAN_UNGROUPED].map((key) => ({ key, label: label(key) }))
  const lists = Object.fromEntries(
    columns.map((column) => [column.key, rows.filter((row) => columnValueOf(row, groupField.key) === column.key).map((row) => row._id)]),
  )
  const byId = new Map(rows.map((row) => [row._id, row]))
  const titleFor = (row: Row) => titleOf(row, prop<string>(node, 'titleField'), read)
  const readOnly = readOnlyMessage(read, 'board')
  const save = (move: CardMove, actor: Actor): SaveResult => {
    if (readOnly) return { ok: false, message: readOnly }
    const row = byId.get(move.key)
    if (!row) return { ok: false, message: 'That card is gone.' }
    const summary =
      move.from === move.to
        ? `Reordered “${titleFor(row)}” in ${label(move.to)} in ${read.ownerTitle}`
        : `Moved “${titleFor(row)}” to ${label(move.to)} in ${read.ownerTitle}`
    const result = moveKanbanCardAs(actor, read.ownerId, row._id, groupField, move.to, move.index, summary)
    return result.ok ? { ok: true } : result
  }
  return (
    <KanbanBoard
      name={name}
      lists={lists}
      columns={columns}
      cards={rows.map((row) => ({ key: row._id, title: titleFor(row) }))}
      disabled={readOnly !== undefined}
      onSave={onSaveFrom(save)}
      error={(message) => <FieldStatus type="error" message={message} variant="detached" />}
      cardElement={<Card padding={3} elevation="med" width="100%" xstyle={widgetStyles.kanbanCard} />}
      cardContent={(key) => {
        const row = byId.get(key)
        if (!row) return null
        const details = detailsOf(row, prop<string[]>(node, 'detailFields'), read)
        return (
          <VStack gap={1}>
            <Text weight="semibold">{titleFor(row)}</Text>
            {details.length > 0 && (
              <Text type="supporting" color="secondary">
                {details.join(' · ')}
              </Text>
            )}
          </VStack>
        )
      }}
      emptyColumn={
        <Text type="supporting" color="secondary">
          {readOnly ? 'No cards.' : 'Drop a card here.'}
        </Text>
      }
      columnTop={(column, count) => (
        <VStack gap={0}>
          <Text weight="semibold">{column.label}</Text>
          <Text type="supporting" color="secondary">
            {count} {count === 1 ? 'card' : 'cards'}
          </Text>
        </VStack>
      )}
      columnBottom={() => null}
    />
  )
}

// ---------------------------------------------------------------- canvas

/** Room between boxes placed in free spots, in canvas units. */
const CANVAS_GAP = 40

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function CanvasNode({ read }: { read: Read }) {
  const node = read.node
  const fields = read.dataset.fields
  const xField = fieldFor(fields, prop<string>(node, 'xField'))
  const yField = fieldFor(fields, prop<string>(node, 'yField'))
  const linksField = fieldFor(fields, prop<string>(node, 'linksField'))
  const name = prop<string>(node, 'title') ?? `Board of ${read.ownerTitle}`
  const rows = read.dataset.rows
  const titleFor = (row: Row) => titleOf(row, prop<string>(node, 'titleField'), read)
  if (rows.length === 0) return <NoRows read={read} what="boxes" />
  const placedRows = rows.filter((row) => numberOf(xField && row[xField.key]) !== undefined && numberOf(yField && row[yField.key]) !== undefined)
  const below = placedRows.reduce((bottom, row) => Math.max(bottom, (row[yField!.key] as number) + BOX_HEIGHT + CANVAS_GAP), 0)
  let free = 0
  const boxes: CanvasBox[] = rows.map((row) => {
    const x = numberOf(xField && row[xField.key])
    const y = numberOf(yField && row[yField.key])
    if (x !== undefined && y !== undefined) return { key: row._id, title: titleFor(row), x, y }
    const spot = free++
    return {
      key: row._id,
      title: titleFor(row),
      x: (spot % 4) * (BOX_WIDTH + CANVAS_GAP),
      y: below + Math.floor(spot / 4) * (BOX_HEIGHT + CANVAS_GAP),
    }
  })
  const byId = new Map(rows.map((row) => [row._id, row]))
  const linksOf = (row: Row): string[] => {
    const value = linksField ? row[linksField.key] : undefined
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && byId.has(id) && id !== row._id) : []
  }
  const links: CanvasLink[] = []
  for (const row of rows) {
    for (const to of linksOf(row)) {
      if (!links.some((link) => (link.from === to && link.to === row._id) || (link.from === row._id && link.to === to))) {
        links.push({ from: row._id, to })
      }
    }
  }
  const readOnly = readOnlyMessage(read, 'board')
  const save = (edit: CanvasEdit, actor: Actor): SaveResult => {
    if (readOnly) return { ok: false, message: readOnly }
    if (edit.kind === 'move') {
      if (!xField || !yField) return { ok: false, message: 'This board lost its place fields.' }
      const keys = Object.keys(edit.positions).filter((key) => byId.has(key))
      const changes = keys.flatMap((key) => [
        { rowId: key, field: xField, value: Math.round(edit.positions[key].x) },
        { rowId: key, field: yField, value: Math.round(edit.positions[key].y) },
      ])
      const summary =
        keys.length === 1 ? `Moved “${titleFor(byId.get(keys[0])!)}” in ${read.ownerTitle}` : `Moved ${keys.length} boxes in ${read.ownerTitle}`
      return updateCellsAs(actor, read.ownerId, changes, summary)
    }
    if (!linksField) return { ok: false, message: 'This board has no lines.' }
    const from = byId.get(edit.from)
    const to = byId.get(edit.to)
    if (!from || !to) return { ok: false, message: 'That box is no longer here.' }
    const joined = linksOf(from).includes(to._id) || linksOf(to).includes(from._id)
    if (joined) {
      return updateCellsAs(
        actor,
        read.ownerId,
        [
          { rowId: from._id, field: linksField, value: linksOf(from).filter((id) => id !== to._id) },
          { rowId: to._id, field: linksField, value: linksOf(to).filter((id) => id !== from._id) },
        ],
        `Took away the line between “${titleFor(from)}” and “${titleFor(to)}” in ${read.ownerTitle}`,
      )
    }
    return updateCellsAs(
      actor,
      read.ownerId,
      [{ rowId: from._id, field: linksField, value: [...linksOf(from), to._id] }],
      `Joined “${titleFor(from)}” to “${titleFor(to)}” in ${read.ownerTitle}`,
    )
  }
  return (
    <ViewCanvas
      name={name}
      boxes={boxes}
      links={links}
      canLink={linksField !== undefined && readOnly === undefined}
      readOnly={readOnly}
      onSave={onSaveFrom(save)}
      error={(message) => <FieldStatus type="error" message={message} variant="detached" />}
      controls={(board) => (
        <HStack gap={1} wrap="wrap">
          <AgentButton label="Zoom in" size="sm" variant="secondary" onPress={() => board.zoomIn()} />
          <AgentButton label="Zoom out" size="sm" variant="secondary" onPress={() => board.zoomOut()} />
          <AgentButton label="Fit" size="sm" variant="secondary" onPress={() => board.fit()} />
        </HStack>
      )}
    />
  )
}
