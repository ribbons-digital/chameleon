import { beforeEach, describe, expect, it } from 'vitest'
import { findDependents } from '../../src/model/dependents'
import { useBoardStore } from '../../src/store/boardStore'
import { humanDeleteRow } from '../../src/store/human'
import { makeMintedTool } from '../../src/webmcp/minted'
import { toDraft7Schema } from '../../src/webmcp/makeTool'
import { deriveSubmissionSchema } from '../../src/webmcp/minted'
import { addRows, bindData, deleteRows } from '../../src/webmcp/tools/data'
import { undoBoard } from '../../src/webmcp/tools/undo'
import { addWidget, removeWidget, updateWidget } from '../../src/webmcp/tools/widgets'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

const READING = { key: 'reading', label: 'Reading', type: 'number', required: true }
const CONTEXT = {
  key: 'context',
  label: 'When taken',
  type: 'select',
  required: true,
  options: ['fasting', 'after meal'],
}

function doc() {
  return useBoardStore.getState().document
}
function widget(id: string) {
  const found = doc().widgets.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`missing ${id}`)
  return found
}
function errorOf(result: Record<string, unknown>) {
  return result.error as { code: string; message: string; hint: string; details?: unknown }
}

async function formAndChart(aggregate = 'none') {
  const form = await executeTool(addWidget, {
    type: 'form',
    title: 'Log',
    fields: [READING, CONTEXT],
  })
  const chart = await executeTool(addWidget, {
    type: 'chart',
    title: 'Trend',
    config: {
      chartType: 'bar',
      xField: 'context',
      yFields: ['reading'],
      aggregate,
      sourceWidgetId: form.widgetId,
    },
  })
  await executeTool(addRows, {
    widgetId: form.widgetId,
    rows: [
      { reading: 104, context: 'after meal' },
      { reading: 90, context: 'fasting' },
    ],
  })
  return { formId: form.widgetId as string, chartId: chart.widgetId as string }
}

describe('bind_data renamedFrom', () => {
  beforeEach(() => resetBoard(emptyBoard()))

  it('fails with FIELD_NOT_FOUND when renamedFrom names no field', async () => {
    const { formId } = await formAndChart()
    const result = await executeTool(bindData, {
      widgetId: formId,
      fields: [{ ...READING, key: 'glucose', renamedFrom: 'nope' }, CONTEXT],
    })
    expect(errorOf(result).code).toBe('FIELD_NOT_FOUND')
  })

  it('refuses a key that is renamed and kept at the same time', async () => {
    const { formId } = await formAndChart()
    const result = await executeTool(bindData, {
      widgetId: formId,
      fields: [{ ...READING, key: 'glucose', renamedFrom: 'reading' }, READING, CONTEXT],
    })
    expect(errorOf(result).code).toBe('INVALID_CONFIG')
  })

  it('swaps two keys', async () => {
    const { formId, chartId } = await formAndChart()
    const result = await executeTool(bindData, {
      widgetId: formId,
      fields: [
        { ...CONTEXT, key: 'reading', renamedFrom: 'context' },
        { ...READING, key: 'context', renamedFrom: 'reading' },
      ],
    })
    expect(result.ok).toBe(true)
    const rows = widget(formId).dataset?.rows ?? []
    expect(rows[0]).toMatchObject({ reading: 'after meal', context: 104 })
    const chart = widget(chartId)
    if (chart.type !== 'chart') throw new Error('not a chart')
    expect(chart.config).toMatchObject({ xField: 'reading', yFields: ['context'] })
  })

  it('renames a field used by the widget own config', async () => {
    const table = await executeTool(addWidget, {
      type: 'kanban',
      title: 'Jobs',
      fields: [
        { key: 'title', label: 'Role', type: 'text', required: true },
        { key: 'status', label: 'Stage', type: 'select', required: true, options: ['a', 'b'] },
      ],
    })
    await executeTool(addRows, { widgetId: table.widgetId, rows: [{ title: 'X', status: 'b' }] })
    const result = await executeTool(bindData, {
      widgetId: table.widgetId,
      fields: [
        { key: 'role', label: 'Role', type: 'text', required: true, renamedFrom: 'title' },
        { key: 'stage', label: 'Stage', type: 'select', required: true, options: ['a', 'b'], renamedFrom: 'status' },
      ],
    })
    expect(result.ok).toBe(true)
    const kanban = widget(table.widgetId as string)
    if (kanban.type !== 'kanban') throw new Error('not a kanban')
    expect(kanban.config).toMatchObject({ groupByField: 'stage', cardTitleField: 'role' })
    expect(kanban.dataset.rows[0]).toMatchObject({ role: 'X', stage: 'b' })
  })

  it('one undo restores the old key, values, and the chart', async () => {
    const { formId, chartId } = await formAndChart()
    await executeTool(bindData, {
      widgetId: formId,
      fields: [{ ...READING, key: 'glucose', renamedFrom: 'reading' }, CONTEXT],
    })
    await executeTool(undoBoard, {})
    expect(widget(formId).dataset?.rows.map((row) => row.reading)).toEqual([104, 90])
    const chart = widget(chartId)
    if (chart.type !== 'chart') throw new Error('not a chart')
    expect(chart.config.yFields).toEqual(['reading'])
  })

  it('logs the rename in the activity summary', async () => {
    const { formId } = await formAndChart()
    await executeTool(bindData, {
      widgetId: formId,
      fields: [{ ...READING, key: 'glucose', renamedFrom: 'reading' }, CONTEXT],
    })
    expect(useBoardStore.getState().commands.at(-1)?.summary).toBe(
      'Bound 2 fields on “Log” (renamed reading to glucose)',
    )
  })
})

describe('dependents check', () => {
  beforeEach(() => resetBoard(emptyBoard()))

  it('FIELD_IN_USE carries the fixed hint and the dependents', async () => {
    const { formId, chartId } = await formAndChart()
    const result = await executeTool(bindData, { widgetId: formId, fields: [READING] })
    const error = errorOf(result)
    expect(error.code).toBe('FIELD_IN_USE')
    expect(error.hint).toBe(
      'Another widget or view node uses this. Update or remove the dependents listed in details first, or use renamedFrom to rename a field.',
    )
    expect(error.details).toEqual({
      dependents: [{ widgetId: chartId, widgetTitle: 'Trend', uses: ['context'] }],
    })
  })

  it('refuses a type change that breaks a chart value, but not a counted one', async () => {
    const { formId } = await formAndChart()
    const asText = { ...READING, type: 'text' }
    const refused = await executeTool(bindData, { widgetId: formId, fields: [asText, CONTEXT] })
    expect(errorOf(refused).code).toBe('FIELD_IN_USE')

    resetBoard(emptyBoard())
    const counted = await formAndChart('count')
    const allowed = await executeTool(bindData, {
      widgetId: counted.formId,
      fields: [asText, CONTEXT],
    })
    expect(allowed.ok).toBe(true)
  })

  it('an already broken dependent does not block a new change', async () => {
    const { formId, chartId } = await formAndChart()
    useBoardStore.setState((state) => ({
      document: {
        ...state.document,
        widgets: state.document.widgets.map((candidate) =>
          candidate.id === chartId && candidate.type === 'chart'
            ? { ...candidate, config: { ...candidate.config, yFields: ['gone'] } }
            : candidate,
        ),
      },
    }))
    const result = await executeTool(bindData, {
      widgetId: formId,
      fields: [READING, CONTEXT, { key: 'note', label: 'Note', type: 'text' }],
    })
    expect(result.ok).toBe(true)
  })

  it('remove_widget refuses a widget a reference field targets, then allows it', async () => {
    const people = await executeTool(addWidget, {
      type: 'table',
      title: 'People',
      fields: [{ key: 'name', label: 'Name', type: 'text', required: true }],
    })
    const tasks = await executeTool(addWidget, {
      type: 'table',
      title: 'Tasks',
      fields: [
        { key: 'task', label: 'Task', type: 'text', required: true },
        { key: 'owner', label: 'Owner', type: 'reference', target: people.widgetId },
      ],
    })
    const refused = await executeTool(removeWidget, { widgetId: people.widgetId })
    expect(errorOf(refused).code).toBe('FIELD_IN_USE')
    expect(errorOf(refused).details).toEqual({
      dependents: [{ widgetId: tasks.widgetId, widgetTitle: 'Tasks', uses: ['_id'] }],
    })
    await executeTool(removeWidget, { widgetId: tasks.widgetId })
    const allowed = await executeTool(removeWidget, { widgetId: people.widgetId })
    expect(allowed.ok).toBe(true)
  })

  it('a self reference is not a dependent', async () => {
    const tree = await executeTool(addWidget, {
      type: 'table',
      title: 'Tree',
      fields: [
        { key: 'name', label: 'Name', type: 'text', required: true },
        { key: 'parent', label: 'Parent', type: 'reference', target: 'self' },
      ],
    })
    expect(findDependents(doc(), tree.widgetId as string)).toEqual([])
    expect((await executeTool(removeWidget, { widgetId: tree.widgetId })).ok).toBe(true)
  })

  it('update_widget checks a sourced chart against its source fields', async () => {
    const { formId, chartId } = await formAndChart()
    await executeTool(bindData, {
      widgetId: formId,
      fields: [{ ...READING, key: 'glucose', renamedFrom: 'reading' }, CONTEXT],
    })
    const ok = await executeTool(updateWidget, { widgetId: chartId, config: { chartType: 'line' } })
    expect(ok.ok).toBe(true)
    const missing = await executeTool(updateWidget, {
      widgetId: chartId,
      config: { yFields: ['reading'] },
    })
    expect(errorOf(missing).code).toBe('FIELD_NOT_FOUND')
  })

  it('add_widget and bind_data refuse a reference to a missing widget', async () => {
    const result = await executeTool(addWidget, {
      type: 'table',
      title: 'Tasks',
      fields: [{ key: 'owner', label: 'Owner', type: 'reference', target: 'w_nothere1' }],
    })
    expect(errorOf(result).code).toBe('WIDGET_NOT_FOUND')
  })

  it('validates the field schema rules for target, multiple, and options', async () => {
    const bad = [
      { key: 'a', label: 'A', type: 'reference' },
      { key: 'a', label: 'A', type: 'text', target: 'self' },
      { key: 'a', label: 'A', type: 'text', multiple: true },
      { key: 'a', label: 'A', type: 'multi_select' },
      { key: 'a', label: 'A', type: 'color', options: ['x'] },
      { key: 'a', label: 'A', type: 'reference', target: 'elsewhere' },
    ]
    for (const field of bad) {
      const result = await executeTool(addWidget, { type: 'table', title: 'T', fields: [field] })
      expect(errorOf(result).code, JSON.stringify(field)).toBe('INVALID_INPUT')
    }
  })
})

describe('references to deleted rows', () => {
  beforeEach(() => resetBoard(emptyBoard()))

  async function peopleAndTasks() {
    const people = await executeTool(addWidget, {
      type: 'table',
      title: 'People',
      fields: [{ key: 'name', label: 'Name', type: 'text', required: true }],
    })
    const added = await executeTool(addRows, {
      widgetId: people.widgetId,
      rows: [{ name: 'Ada' }, { name: 'Grace' }],
    })
    const [ada, grace] = added.rowIds as string[]
    const tasks = await executeTool(addWidget, {
      type: 'table',
      title: 'Tasks',
      fields: [
        { key: 'task', label: 'Task', type: 'text', required: true },
        { key: 'owner', label: 'Owner', type: 'reference', target: people.widgetId },
        { key: 'helpers', label: 'Helpers', type: 'reference', target: people.widgetId, multiple: true },
      ],
    })
    await executeTool(addRows, {
      widgetId: tasks.widgetId,
      rows: [
        { task: 'Book venue', owner: ada, helpers: [ada, grace] },
        { task: 'Send invites', owner: grace, helpers: [grace] },
      ],
    })
    return {
      peopleId: people.widgetId as string,
      tasksId: tasks.widgetId as string,
      ada,
      grace,
    }
  }

  it('delete_rows clears references in the same change, and one undo restores both', async () => {
    const { peopleId, tasksId, ada, grace } = await peopleAndTasks()
    const commandsBefore = useBoardStore.getState().commands.length
    const result = await executeTool(deleteRows, { widgetId: peopleId, rowIds: [ada] })
    expect(result).toMatchObject({ ok: true, deletedCount: 1, clearedReferences: 2 })
    expect(useBoardStore.getState().commands.length).toBe(commandsBefore + 1)
    const rows = widget(tasksId).dataset?.rows ?? []
    expect(rows[0].owner).toBeUndefined()
    expect(rows[0].helpers).toEqual([grace])
    expect(rows[1]).toMatchObject({ owner: grace, helpers: [grace] })

    await executeTool(undoBoard, {})
    expect(widget(peopleId).dataset?.rows).toHaveLength(2)
    expect(widget(tasksId).dataset?.rows[0]).toMatchObject({ owner: ada, helpers: [ada, grace] })
  })

  it('a human row delete clears references too', async () => {
    const { peopleId, tasksId, grace } = await peopleAndTasks()
    humanDeleteRow(peopleId, grace)
    const rows = widget(tasksId).dataset?.rows ?? []
    expect(rows[1].owner).toBeUndefined()
    expect(rows[1].helpers).toBeUndefined()
    expect(rows[0].helpers).toHaveLength(1)
  })

  it('a reference to a missing row is refused with INVALID_ROWS', async () => {
    const { tasksId } = await peopleAndTasks()
    const result = await executeTool(addRows, {
      widgetId: tasksId,
      rows: [{ task: 'X', owner: 'r_missing01' }],
    })
    expect(errorOf(result).code).toBe('INVALID_ROWS')
  })
})

describe('minted JSON Schema for the new types (spec 4.1)', () => {
  it('matches the spec forms', () => {
    const schema = toDraft7Schema(
      deriveSubmissionSchema([
        { key: 'at', label: 'At', type: 'time', required: true },
        { key: 'starts', label: 'Starts', type: 'datetime', required: false },
        { key: 'tags', label: 'Tags', type: 'multi_select', required: false, options: ['a', 'b'] },
        { key: 'shade', label: 'Shade', type: 'color', required: false },
        { key: 'owner', label: 'Owner', type: 'reference', required: false, target: 'self' },
        { key: 'links', label: 'Links', type: 'reference', required: false, target: 'self', multiple: true },
      ]),
    ) as { properties: Record<string, unknown>; required: string[] }
    expect(schema.required).toEqual(['at'])
    expect(schema.properties).toEqual({
      at: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description: 'At' },
      starts: { type: 'string', format: 'date-time', description: 'Starts' },
      tags: { type: 'array', items: { enum: ['a', 'b'] }, uniqueItems: true, description: 'Tags' },
      shade: { type: 'string', pattern: '^#[0-9a-f]{6}$', description: 'Shade' },
      owner: { type: 'string', description: 'Owner' },
      links: { type: 'array', items: { type: 'string' }, uniqueItems: true, description: 'Links' },
    })
  })

  it('a minted tool refuses an invalid new-type value with INVALID_INPUT', async () => {
    resetBoard(emptyBoard())
    const form = await executeTool(addWidget, {
      type: 'form',
      title: 'Shifts',
      fields: [{ key: 'at', label: 'At', type: 'time', required: true }],
    })
    const tool = makeMintedTool(
      { toolName: 'log_shift', widgetId: form.widgetId as string, description: 'x', createdAt: '' },
      widget(form.widgetId as string).dataset?.fields ?? [],
    )
    const result = await executeTool(tool, { at: '25:00' })
    expect(errorOf(result).code).toBe('INVALID_INPUT')
  })
})
