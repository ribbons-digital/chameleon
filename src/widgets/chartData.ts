import type {
  ChartWidget,
  DataSet,
  Row,
} from '../model/types'

export type ChartDatum = Record<string, string | number>

function xValue(row: Row, key: string): string | undefined {
  const value = row[key]
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return String(value)
  }
  return undefined
}

function numericValue(row: Row, key: string): number | undefined {
  const value = row[key]
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined
}

export function prepareChartData(
  widget: ChartWidget,
  dataset: DataSet,
): ChartDatum[] {
  const { xField, yFields, aggregate } = widget.config
  if (aggregate === 'none') {
    return dataset.rows
      .map((row) => {
        const label = xValue(row, xField)
        if (label === undefined) return undefined
        const datum: ChartDatum = { __label: label }
        for (const key of yFields) {
          const value = numericValue(row, key)
          if (value !== undefined) datum[key] = value
        }
        return datum
      })
      .filter((datum): datum is ChartDatum => Boolean(datum))
  }

  const groups = new Map<
    string,
    { count: number; sums: Record<string, number> }
  >()
  for (const row of dataset.rows) {
    const label = xValue(row, xField)
    if (label === undefined) continue
    const group = groups.get(label) ?? { count: 0, sums: {} }
    group.count += 1
    for (const key of yFields) {
      group.sums[key] =
        (group.sums[key] ?? 0) + (numericValue(row, key) ?? 0)
    }
    groups.set(label, group)
  }

  return [...groups].map(([label, group]) => {
    const datum: ChartDatum = { __label: label }
    for (const key of yFields) {
      if (aggregate === 'count') {
        datum[key] = group.count
      } else if (aggregate === 'avg') {
        datum[key] = (group.sums[key] ?? 0) / group.count
      } else {
        datum[key] = group.sums[key] ?? 0
      }
    }
    return datum
  })
}

/**
 * Why a chart cannot draw, in the words its empty state uses, or undefined
 * when it can. Each cause is checked in order, so the message names the
 * thing to fix first (spec 4.3).
 */
export function chartProblem(
  widget: ChartWidget,
  dataset: DataSet,
): { title: string; description: string } | undefined {
  if (dataset.fields.length === 0) {
    return {
      title: 'No fields yet',
      description: 'Ask the agent which data this chart should show.',
    }
  }
  const byKey = new Map(dataset.fields.map((field) => [field.key, field]))
  const used = [widget.config.xField, ...widget.config.yFields]
  for (const key of used) {
    if (key.startsWith('_') || byKey.has(key)) continue
    if (widget.config.aggregate === 'count' && key !== widget.config.xField) continue
    return {
      title: `This chart uses field ${key}, which no longer exists.`,
      description: 'Ask the agent to chart a field that still exists.',
    }
  }
  if (widget.config.aggregate !== 'count') {
    for (const key of widget.config.yFields) {
      const field = byKey.get(key)
      if (field && field.type !== 'number') {
        return {
          title: `This chart needs a number field, but ${field.label} is ${field.type}.`,
          description: 'Ask the agent to chart a number field, or to count rows instead.',
        }
      }
    }
  }
  if (dataset.rows.length === 0) {
    return {
      title: 'No data yet',
      description: 'Add rows to draw this chart.',
    }
  }
  return undefined
}

/** Date-like x values read in time order; other charts keep the data order. */
export function sortChartData(
  data: ChartDatum[],
  widget: ChartWidget,
  dataset: DataSet,
): ChartDatum[] {
  const xField = dataset.fields.find(
    (field) => field.key === widget.config.xField,
  )
  if (
    xField?.type !== 'date' &&
    widget.config.xField !== '_createdAt' &&
    widget.config.xField !== '_updatedAt'
  ) {
    return data
  }
  return [...data].sort((left, right) =>
    String(left.__label).localeCompare(String(right.__label)),
  )
}

/** A full date and time, as rows store them, such as 2026-11-28T07:36:59.806Z. */
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

/**
 * An x value as a person reads it. A date and time, such as a row's
 * creation time, shows in local time ("Nov 28, 3:36 PM"); other values show
 * as they are.
 */
export function readableLabel(value: unknown): string {
  const text = String(value ?? '')
  if (!MOMENT.test(text)) return text
  const date = new Date(text)
  return Number.isNaN(date.getTime())
    ? text
    : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export type ChartPoint = { value: string; label: string }

/**
 * Each point of the chart in words, such as "2026-11-26: Blood sugar 132".
 * The agent reads these; a keyboard user hears them one by one.
 */
export function chartPointsOf(
  data: ChartDatum[],
  widget: ChartWidget,
  dataset: DataSet,
): ChartPoint[] {
  const labelOf = (key: string) =>
    dataset.fields.find((field) => field.key === key)?.label ?? key
  return data.map((datum, index) => {
    const values = Object.keys(datum)
      .filter((key) => key !== '__label')
      .map((key) => `${labelOf(key)} ${datum[key]}`)
    return {
      value: String(index),
      label: `${readableLabel(datum.__label)}: ${values.join(', ') || 'no value'}${widget.config.aggregate === 'none' ? '' : ` (${widget.config.aggregate})`}`,
    }
  })
}
