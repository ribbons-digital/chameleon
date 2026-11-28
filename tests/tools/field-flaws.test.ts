import { beforeEach, describe, expect, it } from 'vitest'
import { useBoardStore } from '../../src/store/boardStore'
import { makeMintedTool } from '../../src/webmcp/minted'
import { addRows, bindData } from '../../src/webmcp/tools/data'
import { createFormTool } from '../../src/webmcp/tools/mint'
import { addWidget, removeWidget } from '../../src/webmcp/tools/widgets'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

const FORM_FIELDS = [
  { key: 'reading', label: 'Blood sugar (mg/dL)', type: 'number', required: true },
  {
    key: 'context',
    label: 'When taken',
    type: 'select',
    required: true,
    options: ['fasting', 'before meal', 'after meal', 'bedtime'],
  },
  { key: 'note', label: 'Note', type: 'text', required: false },
]

async function healthBoard() {
  const form = await executeTool(addWidget, {
    type: 'form',
    title: 'Blood sugar log',
    fields: FORM_FIELDS,
  })
  const chart = await executeTool(addWidget, {
    type: 'chart',
    title: 'Glucose trend',
    fields: [{ key: 'reading', label: 'Reading', type: 'number', required: true }],
    config: {
      chartType: 'line',
      xField: '_createdAt',
      yFields: ['reading'],
      aggregate: 'none',
      sourceWidgetId: form.widgetId,
    },
  })
  await executeTool(createFormTool, {
    widgetId: form.widgetId,
    toolName: 'log_blood_sugar',
    description:
      'Records one blood-glucose reading in mg/dL with meal context. Example: reading 104, context after meal.',
  })
  await executeTool(addRows, {
    widgetId: form.widgetId,
    rows: [
      { reading: 104, context: 'after meal' },
      { reading: 96, context: 'fasting', note: 'early' },
    ],
  })
  return { formId: form.widgetId as string, chartId: chart.widgetId as string }
}

function widget(id: string) {
  const found = useBoardStore.getState().document.widgets.find((w) => w.id === id)
  if (!found) throw new Error(`missing ${id}`)
  return found
}

describe('flaw A: a field rename keeps its values', () => {
  beforeEach(() => resetBoard(emptyBoard()))

  it('moves values to the new key and every reference follows', async () => {
    const { formId, chartId } = await healthBoard()
    const result = await executeTool(bindData, {
      widgetId: formId,
      fields: [
        {
          key: 'glucose',
          label: 'Glucose (mg/dL)',
          type: 'number',
          required: true,
          renamedFrom: 'reading',
        },
        FORM_FIELDS[1],
        FORM_FIELDS[2],
      ],
    })
    expect(result.ok).toBe(true)
    const rows = widget(formId).dataset?.rows ?? []
    expect(rows.map((row) => row.glucose)).toEqual([104, 96])
    expect(rows.every((row) => !('reading' in row))).toBe(true)

    const chart = widget(chartId)
    if (chart.type !== 'chart') throw new Error('not a chart')
    expect(chart.config.yFields).toEqual(['glucose'])

    const form = widget(formId)
    const record = useBoardStore.getState().document.mintedTools[0]
    const minted = makeMintedTool(record, form.dataset?.fields ?? [])
    expect(Object.keys((minted.inputSchema as { properties: object }).properties)).toContain(
      'glucose',
    )
    const logged = await executeTool(minted, { glucose: 120, context: 'bedtime' })
    expect(logged.ok).toBe(true)
  })
})

describe('flaw B: removing a field another widget uses is refused', () => {
  beforeEach(() => resetBoard(emptyBoard()))

  it('bind_data returns FIELD_IN_USE for a field a chart reads', async () => {
    const { formId, chartId } = await healthBoard()
    const before = useBoardStore.getState().document
    const result = await executeTool(bindData, {
      widgetId: formId,
      fields: [FORM_FIELDS[1], FORM_FIELDS[2]],
    })
    expect(result.ok).toBe(false)
    const error = result.error as { code: string; details: { dependents: unknown[] } }
    expect(error.code).toBe('FIELD_IN_USE')
    expect(error.details.dependents).toEqual([
      { widgetId: chartId, widgetTitle: 'Glucose trend', uses: ['reading'] },
    ])
    expect(useBoardStore.getState().document).toBe(before)
  })

  it('remove_widget returns FIELD_IN_USE for a widget a chart reads', async () => {
    const { formId } = await healthBoard()
    const result = await executeTool(removeWidget, { widgetId: formId })
    expect(result.ok).toBe(false)
    expect((result.error as { code: string }).code).toBe('FIELD_IN_USE')
    expect(useBoardStore.getState().document.widgets).toHaveLength(2)
  })
})
