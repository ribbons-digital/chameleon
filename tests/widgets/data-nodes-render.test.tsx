import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIMITS } from '../../src/model/limits'
import type { Row, Widget } from '../../src/model/types'
import { useBoardStore } from '../../src/store/boardStore'
import { composeView } from '../../src/webmcp/tools/view'
import { ViewWidgetView } from '../../src/widgets/ViewWidget'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/*
 * Every data node kind renders its empty, small, and full-limit datasets
 * (Stage 4). Full limit is the most rows a widget can hold. The checks read
 * the text a person sees.
 */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
Element.prototype.getAnimations ??= () => []

const FIELDS = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'status', label: 'Status', type: 'select', options: ['Open', 'Done'] },
  { key: 'amount', label: 'Amount', type: 'number' },
  { key: 'done', label: 'Done', type: 'boolean' },
  { key: 'due', label: 'Due', type: 'date' },
  { key: 'parent', label: 'Parent', type: 'reference', target: 'self' },
]

/** Each kind, with the text its small dataset shows. */
const KINDS: Array<{ kind: string; props: Record<string, unknown>; small: string[]; empty: string }> = [
  { kind: 'text', props: { markdown: '**Hello** there' }, small: ['Hello there'], empty: 'Hello there' },
  { kind: 'stat', props: { label: 'Total amount', aggregate: 'sum', field: 'amount' }, small: ['Total amount', '60'], empty: '0' },
  { kind: 'meter', props: { label: 'Done tasks', filter: [{ field: 'done', is: 'equals', value: true }] }, small: ['Done tasks', '1 of 3'], empty: '0 of 0' },
  { kind: 'list', props: { title: 'Things', titleField: 'name', detailFields: ['status'] }, small: ['Alpha', 'Open'], empty: 'No rows yet.' },
  { kind: 'grid_table', props: { title: 'Cells', columns: ['name', 'amount'] }, small: ['Alpha', '10'], empty: 'No rows yet.' },
  { kind: 'tree', props: { title: 'Outline', titleField: 'name', parentField: 'parent', checkField: 'done' }, small: ['Alpha', 'Beta'], empty: 'No rows yet.' },
  { kind: 'calendar', props: { title: 'Days', dateField: 'due', titleField: 'name' }, small: ['November 2026', 'Alpha'], empty: 'Nothing on the calendar yet.' },
  { kind: 'timeline', props: { title: 'When', dateField: 'due', titleField: 'name', detailFields: ['status'] }, small: ['Alpha', 'Gamma'], empty: 'No events yet.' },
  { kind: 'chart', props: { title: 'By status', xField: 'status', aggregate: 'count' }, small: ['Open: Rows 2'], empty: 'No rows to chart yet.' },
  { kind: 'avatar', props: { title: 'Team', nameField: 'name', detailField: 'status' }, small: ['Alpha', 'Open'], empty: 'No people yet.' },
]

const STAMP = { _createdAt: '2026-11-01T09:00:00.000Z', _updatedAt: '2026-11-01T09:00:00.000Z' }

function smallRows(): Row[] {
  return [
    { _id: 'r_alpha01', name: 'Alpha', status: 'Open', amount: 10, done: true, due: '2026-11-03', ...STAMP },
    { _id: 'r_beta001', name: 'Beta', status: 'Open', amount: 20, parent: 'r_alpha01', due: '2026-11-12', ...STAMP },
    { _id: 'r_gamma01', name: 'Gamma', status: 'Done', amount: 30, due: '2026-11-25', ...STAMP },
  ] as Row[]
}

function fullRows(): Row[] {
  return Array.from({ length: LIMITS.rowsPerWidget }, (_, index) => ({
    _id: `r_full${String(index).padStart(5, '0')}`,
    name: `Row ${index + 1}`,
    status: index % 2 ? 'Open' : 'Done',
    amount: index,
    done: index % 3 === 0,
    due: `2026-11-${String((index % 28) + 1).padStart(2, '0')}`,
    // Every tenth row sits under the row before it.
    ...(index % 10 === 9 ? { parent: `r_full${String(index - 1).padStart(5, '0')}` } : {}),
    ...STAMP,
  })) as Row[]
}

let root: Root | undefined

async function renderKind(entry: (typeof KINDS)[number], rows: Row[]) {
  const result = await executeTool(composeView, {
    title: 'Render check',
    fields: FIELDS,
    tree: { kind: entry.kind, props: entry.props },
  })
  expect(result.error).toBeUndefined()
  useBoardStore.setState((state) => {
    const document = structuredClone(state.document)
    const widget = document.widgets[0] as Widget
    if (widget.type !== 'view') throw new Error('no view')
    widget.dataset.rows = rows
    return { document }
  })
  const widget = useBoardStore.getState().document.widgets[0]
  if (widget.type !== 'view') throw new Error('no view')
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root?.render(<ViewWidgetView widget={widget} />))
  return host.textContent ?? ''
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 28, 12, 0))
  resetBoard(emptyBoard())
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe.each(KINDS)('$kind', (entry) => {
  it('renders an empty dataset with a plain message', async () => {
    const text = await renderKind(entry, [])
    expect(text).toContain(entry.empty)
  })

  it('renders a small dataset', async () => {
    const text = await renderKind(entry, smallRows())
    for (const part of entry.small) expect(text).toContain(part)
  })

  it(`renders ${LIMITS.rowsPerWidget} rows`, async () => {
    const started = performance.now()
    const text = await renderKind(entry, fullRows())
    expect(text.length).toBeGreaterThan(0)
    if (entry.kind === 'stat') expect(text).toContain((((LIMITS.rowsPerWidget - 1) * LIMITS.rowsPerWidget) / 2).toLocaleString())
    if (entry.kind === 'list' || entry.kind === 'grid_table') expect(text).toContain(`Row ${LIMITS.rowsPerWidget}`)
    expect(performance.now() - started).toBeLessThan(20_000)
  }, 30_000)
})

describe('calendar at phone width', () => {
  it('shows initials on each row, and keeps the full name as its label', async () => {
    const original = globalThis.ResizeObserver
    // A grid 300 CSS pixels wide, as on a phone.
    globalThis.ResizeObserver = class {
      constructor(private readonly report: (entries: Array<{ contentRect: { width: number } }>) => void) {}
      observe() {
        this.report([{ contentRect: { width: 300 } }])
      }
      disconnect() {}
    } as unknown as typeof ResizeObserver
    try {
      const calendar = KINDS.find((entry) => entry.kind === 'calendar')!
      const rows = smallRows().map((row, index) => ({ ...row, name: ['Ana Ruiz', 'Ben Okafor', 'Chen'][index] }))
      await renderKind(calendar, rows as Row[])
      const chip = document.querySelector('[aria-label="Ana Ruiz"]')!
      expect(chip.textContent).toBe('AR')
      expect(chip.getAttribute('title')).toBe('Ana Ruiz')
      expect(document.querySelector('[aria-label="Chen"]')!.textContent).toBe('C')
    } finally {
      globalThis.ResizeObserver = original
    }
  })
})
