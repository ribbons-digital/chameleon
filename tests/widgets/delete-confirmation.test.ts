import { describe, expect, it } from 'vitest'
import type { Field, Row, Widget } from '../../src/model/types'
import { formatValue } from '../../src/store/human'

describe('delete confirmation text (spec 8)', () => {
  it('lists the dependents and what they will show', async () => {
    const { deleteConfirmation } = await import('../../src/widgets/deleteConfirmation')
    const one = deleteConfirmation({ title: 'Blood sugar log' }, [
      { widgetId: 'w_chart001', widgetTitle: 'Glucose trend', uses: ['reading'] },
    ])
    expect(one).toEqual({
      title: 'Delete “Blood sugar log”?',
      description:
        '“Glucose trend” uses its data. After you delete it, that widget shows “Source widget was removed.” You can undo this.',
    })
    const three = deleteConfirmation({ title: 'People' }, [
      { widgetId: 'w_a0000001', widgetTitle: 'Tasks', uses: ['_id'] },
      { widgetId: 'w_b0000001', widgetTitle: 'Trend', uses: ['name'] },
      { widgetId: 'w_c0000001', widgetTitle: 'Teams', uses: ['_id'] },
    ])
    expect(three.description).toBe(
      '“Tasks”, “Trend”, and “Teams” use its data. After you delete it, those widgets show “Source widget was removed.” You can undo this.',
    )
  })
})

describe('new field types as people read them', () => {
  const row = (id: string, name: string): Row => ({
    _id: id,
    _createdAt: '',
    _updatedAt: '',
    _createdBy: 'agent',
    name,
  })
  const people = {
    id: 'w_people01',
    type: 'table',
    title: 'People',
    position: { x: 0, y: 0, w: 4, h: 4 },
    config: { rowNumbers: false },
    dataset: {
      fields: [{ key: 'name', label: 'Name', type: 'text', required: true }],
      rows: [row('r_ada00001', 'Ada'), row('r_grace001', 'Grace')],
    },
    createdAt: '',
    updatedAt: '',
    lastModifiedBy: 'agent',
  } as Widget
  const board = { widgets: [people], ownerId: 'w_tasks001' }
  const owner: Field = { key: 'owner', label: 'Owner', type: 'reference', required: false, target: 'w_people01', multiple: true }

  it('shows row labels for references, not ids', () => {
    expect(formatValue(owner, ['r_ada00001', 'r_grace001'], board)).toBe('Ada, Grace')
    expect(formatValue(owner, ['r_gone0001'], board)).toBe('Deleted row')
    expect(formatValue(owner, ['r_ada00001'], { widgets: [], ownerId: 'w_tasks001' })).toBe(
      'Source widget was removed',
    )
  })

  it('joins multi_select values', () => {
    const tags: Field = { key: 'tags', label: 'Tags', type: 'multi_select', required: false, options: ['a', 'b'] }
    expect(formatValue(tags, ['a', 'b'])).toBe('a, b')
  })
})
