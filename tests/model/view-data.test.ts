import { describe, expect, it } from 'vitest'
import type { Field, Row } from '../../src/model/types'
import { aggregateRows, filterRows, moveTreeRow, rowDays, shiftValue, sortRows, treeRows } from '../../src/model/viewData'

/* The pure rules data nodes use: filters, totals, tree order, and days. */

const FIELDS: Field[] = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'done', label: 'Done', type: 'boolean' },
  { key: 'amount', label: 'Amount', type: 'number' },
  { key: 'due', label: 'Due', type: 'date' },
  { key: 'at', label: 'At', type: 'datetime' },
  { key: 'parent', label: 'Parent', type: 'reference', target: 'self' },
]

const row = (id: string, values: Record<string, unknown>): Row =>
  ({ _id: id, _createdAt: '2026-11-01T00:00:00.000Z', _updatedAt: '2026-11-01T00:00:00.000Z', ...values }) as Row

// Saturday 28 November 2026. Its week runs Monday 23 to Sunday 29.
const TODAY = '2026-11-28'

describe('filterRows', () => {
  const rows = [
    row('r_a00001', { due: '2026-11-22' }),
    row('r_a00002', { due: '2026-11-23' }),
    row('r_a00003', { due: '2026-11-29' }),
    row('r_a00004', { due: '2026-11-30' }),
    row('r_a00005', {}),
  ]
  const ids = (filter: Array<{ field: string; is: string; value?: unknown }>) =>
    filterRows(rows, FIELDS, filter as never, TODAY).map((entry) => entry._id)

  it('this_week runs Monday to Sunday, at both edges', () => {
    expect(ids([{ field: 'due', is: 'this_week' }])).toEqual(['r_a00002', 'r_a00003'])
  })

  it('upcoming includes today and later; past is before today; an empty date passes neither', () => {
    expect(ids([{ field: 'due', is: 'upcoming' }])).toEqual(['r_a00003', 'r_a00004'])
    expect(ids([{ field: 'due', is: 'past' }])).toEqual(['r_a00001', 'r_a00002'])
  })

  it('an unset yes-or-no field counts as no', () => {
    const flags = [row('r_b00001', { done: true }), row('r_b00002', { done: false }), row('r_b00003', {})]
    expect(filterRows(flags, FIELDS, [{ field: 'done', is: 'equals', value: false }], TODAY).map((entry) => entry._id)).toEqual([
      'r_b00002',
      'r_b00003',
    ])
  })
})

describe('aggregateRows and sortRows', () => {
  const rows = [row('r_c00001', { amount: 5, due: '2026-12-02' }), row('r_c00002', { amount: 7 }), row('r_c00003', { due: '2026-11-30' })]

  it('counts, adds, and finds the earliest date', () => {
    expect(aggregateRows(rows, FIELDS, 'count', undefined)).toBe(3)
    expect(aggregateRows(rows, FIELDS, 'sum', 'amount')).toBe(12)
    expect(aggregateRows(rows, FIELDS, 'avg', 'amount')).toBe(6)
    expect(aggregateRows(rows, FIELDS, 'min', 'due')).toBe('2026-11-30')
    expect(aggregateRows([], FIELDS, 'avg', 'amount')).toBeUndefined()
  })

  it('puts rows without a value last, in either direction', () => {
    expect(sortRows(rows, FIELDS, { field: 'due', dir: 'desc' }).map((entry) => entry._id)).toEqual(['r_c00001', 'r_c00003', 'r_c00002'])
    expect(sortRows(rows, FIELDS, { field: 'due' }).map((entry) => entry._id)).toEqual(['r_c00003', 'r_c00001', 'r_c00002'])
  })
})

describe('treeRows and moveTreeRow', () => {
  const rows = [
    row('r_room01', { name: 'Kitchen' }),
    row('r_task01', { name: 'Paint', parent: 'r_room01' }),
    row('r_room02', { name: 'Bath' }),
    row('r_task02', { name: 'Tiles', parent: 'r_room02' }),
    // A loop and a missing parent both show at the top.
    row('r_loop01', { name: 'Loop A', parent: 'r_loop02' }),
    row('r_loop02', { name: 'Loop B', parent: 'r_loop01' }),
    row('r_lost01', { name: 'Lost', parent: 'r_gone01' }),
  ]

  it('lists each row, then the rows under it', () => {
    expect(treeRows(rows, 'parent').map((entry) => [entry.row._id, entry.depth])).toEqual([
      ['r_room01', 0],
      ['r_task01', 1],
      ['r_room02', 0],
      ['r_task02', 1],
      ['r_loop01', 0],
      ['r_loop02', 0],
      ['r_lost01', 0],
    ])
  })

  it('moves a row under another at a place, and changes no other row', () => {
    const moved = moveTreeRow(rows, 'r_task02', 'parent', 'r_room01', 0)
    expect(moved.find((entry) => entry._id === 'r_task02')!.parent).toBe('r_room01')
    const order = treeRows(moved, 'parent').map((entry) => entry.row._id)
    expect(order.slice(0, 3)).toEqual(['r_room01', 'r_task02', 'r_task01'])
    for (const entry of moved) {
      if (entry._id !== 'r_task02') expect(entry).toEqual(rows.find((candidate) => candidate._id === entry._id))
    }
  })

  it('moves a row to the top by removing its parent', () => {
    const moved = moveTreeRow(rows, 'r_task01', 'parent', null, 99)
    expect('parent' in moved.find((entry) => entry._id === 'r_task01')!).toBe(false)
  })
})

describe('rowDays and shiftValue', () => {
  it('covers each day from start to end, and caps a long span at 62 days', () => {
    expect(rowDays(row('r_d00001', { due: '2026-11-30', end: '2026-12-02' }), 'due', 'end')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02'])
    expect(rowDays(row('r_d00002', { due: '2026-01-01', end: '2026-12-31' }), 'due', 'end')).toHaveLength(62)
    expect(rowDays(row('r_d00003', {}), 'due', undefined)).toEqual([])
  })

  it('moves a date across a month end, and a datetime keeps its local time', () => {
    expect(shiftValue('2026-11-30', FIELDS[3]!, 2)).toBe('2026-12-02')
    const local = new Date(2026, 10, 30, 9, 30)
    const shifted = shiftValue(local.toISOString(), FIELDS[4]!, 1) as string
    const back = new Date(shifted)
    expect([back.getDate(), back.getHours(), back.getMinutes()]).toEqual([1, 9, 30])
  })
})
