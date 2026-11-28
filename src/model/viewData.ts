import { CHECKLIST_FIELDS, toLocalDateTime, withLocalOffset } from './fields'
import type { DataSet, Field, Row, Widget } from './types'

/*
 * What the data nodes of a composed view show: which rows they read, and
 * the filter, sort, totals, tree order, and calendar days they work out
 * from those rows. Pure functions, so tools, renderers, and tests agree.
 */

/** The row fields every dataset has, which some data node props may name. */
export const SYSTEM_FIELDS: Record<string, Field> = {
  _createdAt: { key: '_createdAt', label: 'Added', type: 'datetime', required: true },
  _updatedAt: { key: '_updatedAt', label: 'Last changed', type: 'datetime', required: true },
}

/** The rows and fields a widget shows: a chart with a source shows its source's. */
export function datasetOf(widget: Widget, widgets: readonly Widget[]): DataSet | null {
  if (widget.type === 'note') return null
  if (widget.type === 'chart' && widget.config.sourceWidgetId) {
    const source = widgets.find((candidate) => candidate.id === widget.config.sourceWidgetId)
    return source?.dataset ?? widget.dataset
  }
  if (widget.type === 'checklist') {
    return {
      fields: widget.dataset?.fields?.length ? widget.dataset.fields : CHECKLIST_FIELDS,
      rows: widget.dataset?.rows ?? [],
    }
  }
  return widget.dataset
}

/** Where a data node's rows come from, and whether its controls may change them. */
export type NodeData =
  | { status: 'ok'; ownerId: string; ownerTitle: string; dataset: DataSet; readOnly: boolean }
  | { status: 'missing'; sourceId: string }

export function nodeData(
  props: Record<string, unknown>,
  view: Widget,
  widgets: readonly Widget[],
): NodeData {
  const source = typeof props.source === 'string' ? props.source : undefined
  if (source === undefined) {
    return {
      status: 'ok',
      ownerId: view.id,
      ownerTitle: view.title,
      dataset: view.dataset ?? { fields: [], rows: [] },
      readOnly: false,
    }
  }
  const widget = widgets.find((candidate) => candidate.id === source)
  const dataset = widget ? datasetOf(widget, widgets) : null
  if (!widget || !dataset) return { status: 'missing', sourceId: source }
  return { status: 'ok', ownerId: widget.id, ownerTitle: widget.title, dataset, readOnly: true }
}

export function fieldFor(fields: readonly Field[], key: string | undefined): Field | undefined {
  if (key === undefined) return undefined
  return key.startsWith('_') ? SYSTEM_FIELDS[key] : fields.find((field) => field.key === key)
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** A date as local "yyyy-mm-dd". */
export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** "yyyy-mm-dd" plus some days. */
export function addDaysISO(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return isoDay(new Date(y, m - 1, d + days))
}

/** Whole days from `from` to `to`, both "yyyy-mm-dd". */
export function daysFrom(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number)
  const [y2, m2, d2] = to.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

/** The local day of a date or datetime value, or undefined when it is not one. */
export function dayOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : isoDay(date)
}

/** A date or datetime value moved by whole days. A datetime keeps its local time. */
export function shiftValue(value: unknown, field: Field, days: number): unknown {
  if (typeof value !== 'string' || days === 0) return value
  if (field.type === 'date') return addDaysISO(value, days)
  const local = toLocalDateTime(value)
  const day = addDaysISO(local.slice(0, 10), days)
  return withLocalOffset(`${day}T${local.slice(11, 16)}`) ?? value
}

/** Monday of the week that holds `day`. */
function weekStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const weekday = new Date(y, m - 1, d).getDay()
  return addDaysISO(day, -((weekday + 6) % 7))
}

export type FilterClause = { field: string; is: string; value?: string | number | boolean }

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)
}

/** Compares two values of one field: numbers by size, dates and times as text. */
function compare(field: Field | undefined, left: unknown, right: unknown): number {
  if (field?.type === 'number') return Number(left) - Number(right)
  if (field?.type === 'datetime') {
    return new Date(String(left)).getTime() - new Date(String(right)).getTime()
  }
  return String(left).localeCompare(String(right))
}

function passes(row: Row, fields: readonly Field[], clause: FilterClause, today: string): boolean {
  const field = fieldFor(fields, clause.field)
  const value = row[clause.field]
  switch (clause.is) {
    case 'is_set':
      return !isEmpty(value)
    case 'is_empty':
      return isEmpty(value)
    case 'equals':
    case 'not_equals': {
      const same = Array.isArray(value) ? value.includes(clause.value) : value === clause.value
      // A yes-or-no field that was never set counts as no.
      const unsetNo = field?.type === 'boolean' && value === undefined && clause.value === false
      return clause.is === 'equals' ? same || unsetNo : !(same || unsetNo)
    }
    case 'contains': {
      if (isEmpty(value)) return false
      if (Array.isArray(value)) return value.includes(clause.value)
      return String(value).toLowerCase().includes(String(clause.value).toLowerCase())
    }
    case 'at_least':
    case 'at_most': {
      if (isEmpty(value)) return false
      const order = compare(field, value, clause.value)
      return clause.is === 'at_least' ? order >= 0 : order <= 0
    }
    default: {
      const day = dayOf(value)
      if (day === undefined) return false
      if (clause.is === 'today') return day === today
      if (clause.is === 'upcoming') return day >= today
      if (clause.is === 'past') return day < today
      if (clause.is === 'this_month') return day.slice(0, 7) === today.slice(0, 7)
      const start = weekStart(today)
      return day >= start && day <= addDaysISO(start, 6)
    }
  }
}

/** The rows that pass every test. `today` is the local "yyyy-mm-dd". */
export function filterRows(
  rows: readonly Row[],
  fields: readonly Field[],
  filter: readonly FilterClause[] | undefined,
  today: string,
): Row[] {
  if (!filter || filter.length === 0) return [...rows]
  return rows.filter((row) => filter.every((clause) => passes(row, fields, clause, today)))
}

/** Rows in order of one field. Rows without a value go last. */
export function sortRows(
  rows: readonly Row[],
  fields: readonly Field[],
  sort: { field: string; dir?: 'asc' | 'desc' } | undefined,
): Row[] {
  if (!sort) return [...rows]
  const field = fieldFor(fields, sort.field)
  const direction = sort.dir === 'desc' ? -1 : 1
  return [...rows].sort((left, right) => {
    const a = left[sort.field]
    const b = right[sort.field]
    if (isEmpty(a) && isEmpty(b)) return 0
    if (isEmpty(a)) return 1
    if (isEmpty(b)) return -1
    return compare(field, a, b) * direction
  })
}

export type Aggregate = 'count' | 'sum' | 'avg' | 'min' | 'max'

/**
 * One number (or, for min and max of a date, one date) from the rows.
 * Undefined when there is nothing to add up, such as the average of no rows.
 */
export function aggregateRows(
  rows: readonly Row[],
  fields: readonly Field[],
  aggregate: Aggregate,
  key: string | undefined,
): number | string | undefined {
  if (aggregate === 'count') {
    return key === undefined ? rows.length : rows.filter((row) => !isEmpty(row[key])).length
  }
  if (key === undefined) return undefined
  const field = fieldFor(fields, key)
  const values = rows.map((row) => row[key]).filter((value) => !isEmpty(value))
  if (field?.type === 'number' || aggregate === 'sum' || aggregate === 'avg') {
    const numbers = values.map(Number).filter((value) => Number.isFinite(value))
    if (aggregate === 'sum') return numbers.reduce((sum, value) => sum + value, 0)
    if (numbers.length === 0) return undefined
    if (aggregate === 'avg') return numbers.reduce((sum, value) => sum + value, 0) / numbers.length
    return aggregate === 'min' ? Math.min(...numbers) : Math.max(...numbers)
  }
  if (values.length === 0) return undefined
  const sorted = [...values].sort((a, b) => compare(field, a, b))
  return String(aggregate === 'min' ? sorted[0] : sorted[sorted.length - 1])
}

/** One row of a tree in reading order: the row, how deep it is (from 0), and its parent. */
export type TreeRow = { row: Row; depth: number; parentId: string | null }

/**
 * The rows as a tree, in reading order: each row, then the rows under it.
 * Siblings keep the dataset's order. A row whose parent is missing, or whose
 * parents loop, shows at the top.
 */
export function treeRows(rows: readonly Row[], parentKey: string): TreeRow[] {
  const byId = new Map(rows.map((row) => [row._id, row]))
  const parentOf = (row: Row): string | null => {
    const parent = row[parentKey]
    return typeof parent === 'string' && byId.has(parent) && parent !== row._id ? parent : null
  }
  // A row joins the tree under its parent only when its chain of parents reaches the top.
  const rootsUp = new Map<string, boolean>()
  const reachesTop = (row: Row): boolean => {
    const seen = new Set<string>()
    let current: Row | undefined = row
    while (current) {
      const known = rootsUp.get(current._id)
      if (known !== undefined) return known
      if (seen.has(current._id)) return false
      seen.add(current._id)
      const parent = parentOf(current)
      if (parent === null) return true
      current = byId.get(parent)
    }
    return true
  }
  for (const row of rows) rootsUp.set(row._id, reachesTop(row))
  const effectiveParent = (row: Row) => (rootsUp.get(row._id) ? parentOf(row) : null)
  const children = new Map<string | null, Row[]>()
  for (const row of rows) {
    const parent = effectiveParent(row)
    const list = children.get(parent) ?? []
    list.push(row)
    children.set(parent, list)
  }
  const out: TreeRow[] = []
  const visit = (parent: string | null, depth: number) => {
    for (const row of children.get(parent) ?? []) {
      out.push({ row, depth, parentId: parent })
      visit(row._id, depth + 1)
    }
  }
  visit(null, 0)
  return out
}

/**
 * The rows after moving `rowId` under `parentId` (null: the top), at `index`
 * among that parent's other children. Only the moved row changes: its
 * parent value and its place in the list. Rows under it keep their parents,
 * so they move with it.
 */
export function moveTreeRow(
  rows: readonly Row[],
  rowId: string,
  parentKey: string,
  parentId: string | null,
  index: number,
): Row[] {
  const moving = rows.find((row) => row._id === rowId)
  if (!moving) return [...rows]
  const rest = rows.filter((row) => row._id !== rowId)
  const order = treeRows(rest, parentKey)
  const siblings = order.filter((entry) => entry.parentId === parentId).map((entry) => entry.row._id)
  const moved: Row = { ...moving }
  if (parentId === null) delete moved[parentKey]
  else moved[parentKey] = parentId
  let at: number
  if (index < siblings.length) {
    at = rest.findIndex((row) => row._id === siblings[index])
  } else if (siblings.length > 0) {
    at = rest.findIndex((row) => row._id === siblings[siblings.length - 1]) + 1
  } else {
    at = parentId === null ? rest.length : rest.findIndex((row) => row._id === parentId) + 1
  }
  return [...rest.slice(0, at), moved, ...rest.slice(at)]
}

/** The days a row covers on a calendar: from its date to its end, at most 62 days. */
export function rowDays(row: Row, dateKey: string, endKey: string | undefined): string[] {
  const start = dayOf(row[dateKey])
  if (start === undefined) return []
  const end = endKey ? dayOf(row[endKey]) : undefined
  const span = end && end > start ? Math.min(daysFrom(start, end), 61) : 0
  return Array.from({ length: span + 1 }, (_, offset) => addDaysISO(start, offset))
}
