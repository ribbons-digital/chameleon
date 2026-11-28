import { rowLabel } from '../model/references'
import type { Widget } from '../model/types'
import { effectiveDataset } from '../store/selectors'
import {
  chartPointsOf,
  chartProblem,
  prepareChartData,
  sortChartData,
  type ChartPoint,
} from './chartData'

/** A chart's points in words, or none when it has nothing to draw. */
export function chartPoints(widget: Widget, widgets: Widget[]): ChartPoint[] {
  if (widget.type !== 'chart') return []
  const sourceId = widget.config.sourceWidgetId
  if (sourceId !== undefined && !widgets.some((candidate) => candidate.id === sourceId)) {
    return []
  }
  const dataset = effectiveDataset(widget, widgets) ?? { fields: [], rows: [] }
  if (chartProblem(widget, dataset)) return []
  const data = sortChartData(prepareChartData(widget, dataset), widget, dataset)
  return chartPointsOf(data, widget, dataset)
}

/**
 * What a widget's root offers the agent as items: its rows by their label,
 * or a chart's points. `query({ within: "<widget title>" })` lists them.
 */
export function sectionItems(
  widget: Widget,
  widgets: Widget[],
): Array<{ value: string; label: string }> {
  if (widget.type === 'note') return []
  if (widget.type === 'chart') return chartPoints(widget, widgets)
  const dataset = effectiveDataset(widget, widgets)
  if (!dataset) return []
  return dataset.rows.map((row) => ({
    value: row._id,
    label: rowLabel(dataset.fields, row),
  }))
}
