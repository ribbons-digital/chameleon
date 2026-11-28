import { EmptyState } from '@astryxdesign/core/EmptyState'
import { FieldStatus } from '@astryxdesign/core/Field'
import { Heading } from '@astryxdesign/core/Heading'
import { HStack } from '@astryxdesign/core/HStack'
import { Icon } from '@astryxdesign/core/Icon'
import { CheckboxIndicator } from '@astryxdesign/core/Indicator'
import { Markdown } from '@astryxdesign/core/Markdown'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import { lazy, Suspense, useState, type ReactNode } from 'react'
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
import { duplicateRowAs, formatCell, formatValue, humanDeleteRowNamed, moveTreeRowAs, updateCellsAs } from '../store/human'
import { AgentIconButton } from '../uisdk/AgentButton'
import { DataGrid, type GridEdit } from '../uisdk/DataGrid'
import { inputBoxLook } from '../uisdk/inputBox'
import { onSaveFrom, type SaveResult } from '../uisdk/save'
import { ViewCalendar, type CalendarDay, type CalendarEvent, type EventMove } from '../uisdk/ViewCalendar'
import { searchEntries } from '../uisdk/listSearch'
import {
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

/** The row menu of a list, grid_table, or tree, when it has one. */
function rowMenuFor(read: Read): ((rowId: string) => ReactNode) | undefined {
  const menu = childOf(read.node, 'row_menu')
  if (!menu || read.sourceTitle !== undefined) return undefined
  const actions = prop<string[]>(menu, 'actions') ?? ['duplicate', 'delete']
  return (rowId) => {
    const row = read.dataset.rows.find((candidate) => candidate._id === rowId)
    if (!row) return null
    return (
      <RowMenu
        rowName={rowLabel(read.dataset.fields, row)}
        ownerTitle={read.ownerTitle}
        actions={actions}
        onDuplicate={(actor) => duplicateRowAs(actor, read.ownerId, rowId)}
        onDelete={() => humanDeleteRowNamed(read.ownerId, rowId)}
      />
    )
  }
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
        rowEnd={rowMenuFor(read)}
        empty={query.trim() !== '' ? <Text color="secondary">Nothing matches “{query.trim()}”.</Text> : <NoRows read={read} what="rows" />}
      />
      {pager && paging.pageCount > 1 && (
        <ViewPagination name={`Pages of ${name}`} page={paging.page} pageCount={paging.pageCount} onPage={paging.setPage} />
      )}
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
  const name = prop<string>(node, 'title') ?? `Rows of ${read.ownerTitle}`
  const editable = prop<boolean>(node, 'editable') !== false
  const readOnly = readOnlyMessage(read, 'table') ?? (editable ? undefined : `This table shows cells without editing. Use update_rows to change “${read.ownerTitle}”.`)
  if (columnsOf.length === 0) return <Text color="secondary">This table has no columns yet.</Text>
  if (shown.length === 0) return <NoRows read={read} what="rows" />
  const gridRows = shown.map((row) => ({ key: row._id, label: rowLabel(fields, row) }))
  const columns = columnsOf.map((field) => ({ key: field.key, label: field.label, kind: cellKind(field) }))
  const cells = shown.map((row) => columnsOf.map((field) => cellText(field, row[field.key], read.board)))
  const menu = rowMenuFor(read)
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
      {pager && paging.pageCount > 1 && (
        <ViewPagination name={`Pages of ${name}`} page={paging.page} pageCount={paging.pageCount} onPage={paging.setPage} />
      )}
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
  const menu = rowMenuFor(read)
  return (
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
      rowEnd={menu}
      error={(message) => <FieldStatus type="error" message={message} variant="detached" />}
    />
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
          <ChartRenderer chartType={chart.config.chartType} data={data} yFields={yFields} />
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
