import { describe, expect, it } from 'vitest'
import type {
  ChartWidget,
  DataSet,
} from '../../src/model/types'
import { chartPointsOf, prepareChartData, readableLabel } from '../../src/widgets/chartData'

function chart(
  aggregate: ChartWidget['config']['aggregate'],
): ChartWidget {
  return {
    id: 'w_chart01',
    type: 'chart',
    title: 'Revenue',
    position: { x: 0, y: 0, w: 6, h: 6 },
    config: {
      chartType: 'bar',
      xField: 'month',
      yFields: ['amount'],
      aggregate,
    },
    dataset: { fields: [], rows: [] },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastModifiedBy: 'agent',
  }
}

const dataset: DataSet = {
  fields: [
    {
      key: 'month',
      label: 'Month',
      type: 'select',
      required: true,
      options: ['Jan', 'Feb'],
    },
    {
      key: 'amount',
      label: 'Amount',
      type: 'number',
      required: true,
    },
  ],
  rows: [
    {
      _id: 'r_1',
      _createdAt: '2026-01-01T00:00:00.000Z',
      _updatedAt: '2026-01-01T00:00:00.000Z',
      _createdBy: 'agent',
      month: 'Jan',
      amount: 10,
    },
    {
      _id: 'r_2',
      _createdAt: '2026-01-02T00:00:00.000Z',
      _updatedAt: '2026-01-02T00:00:00.000Z',
      _createdBy: 'agent',
      month: 'Jan',
      amount: 30,
    },
  ],
}

describe('chart data preparation', () => {
  it('groups sum, count, and average aggregates by xField', () => {
    expect(prepareChartData(chart('sum'), dataset)).toEqual([
      { __label: 'Jan', amount: 40 },
    ])
    expect(prepareChartData(chart('count'), dataset)).toEqual([
      { __label: 'Jan', amount: 2 },
    ])
    expect(prepareChartData(chart('avg'), dataset)).toEqual([
      { __label: 'Jan', amount: 20 },
    ])
  })

  it('keeps one chart datum per row without aggregation', () => {
    expect(prepareChartData(chart('none'), dataset)).toEqual([
      { __label: 'Jan', amount: 10 },
      { __label: 'Jan', amount: 30 },
    ])
  })
})

describe('chart empty states tell the true cause (spec 4.3)', () => {
  it('says "No data yet" only when there are no rows', async () => {
    const { chartProblem } = await import('../../src/widgets/chartData')
    expect(chartProblem(chart('none'), { ...dataset, rows: [] })?.title).toBe('No data yet')
    expect(chartProblem(chart('none'), dataset)).toBeUndefined()
  })

  it('names a missing field, even when rows exist', async () => {
    const { chartProblem } = await import('../../src/widgets/chartData')
    const renamed = { ...chart('none'), config: { ...chart('none').config, yFields: ['total'] } }
    expect(chartProblem(renamed, dataset)?.title).toBe(
      'This chart uses field total, which no longer exists.',
    )
    expect(chartProblem(renamed, { ...dataset, rows: [] })?.title).toBe(
      'This chart uses field total, which no longer exists.',
    )
  })

  it('names a value field that is no longer a number', async () => {
    const { chartProblem } = await import('../../src/widgets/chartData')
    const asText: DataSet = {
      ...dataset,
      fields: dataset.fields.map((field) =>
        field.key === 'amount' ? { ...field, type: 'text' } : field,
      ),
    }
    expect(chartProblem(chart('sum'), asText)?.title).toBe(
      'This chart needs a number field, but Amount is text.',
    )
    expect(chartProblem(chart('count'), asText)).toBeUndefined()
  })

  it('says when no fields are bound', async () => {
    const { chartProblem } = await import('../../src/widgets/chartData')
    expect(chartProblem(chart('none'), { fields: [], rows: [] })?.title).toBe('No fields yet')
  })
})

describe('chart labels people read', () => {
  it('shows a creation time as a local date and time, not raw text', () => {
    const moment = '2026-11-28T07:36:59.806Z'
    const label = readableLabel(moment)
    expect(label).not.toContain('T07')
    expect(label).toBe(new Date(moment).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))
    const widget = { ...chart('none'), config: { ...chart('none').config, xField: '_createdAt' } }
    const rows = { fields: dataset.fields, rows: [{ _id: 'r_reading1', _createdAt: moment, _updatedAt: moment, amount: 112 }] }
    const [point] = chartPointsOf(prepareChartData(widget, rows), widget, rows)
    expect(point?.label).toBe(`${label}: Amount 112`)
  })

  it('leaves plain text and plain dates as they are', () => {
    expect(readableLabel('Venue and catering')).toBe('Venue and catering')
    expect(readableLabel('2026-11-28')).toBe('2026-11-28')
  })
})
