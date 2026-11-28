import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import { lazy, Suspense } from 'react'
import type { ChartWidget as ChartWidgetModel } from '../model/types'
import { effectiveDataset } from '../store/selectors'
import { useBoardStore } from '../store/boardStore'
import { ChartPoints } from '../uisdk/ChartPoints'
import { chartPointsOf, chartProblem, prepareChartData, sortChartData } from './chartData'
import { widgetStyles } from './styles'

const ChartRenderer = lazy(() => import('./ChartRenderer'))

export function ChartWidgetView({
  widget,
}: {
  widget: ChartWidgetModel
}) {
  const widgets = useBoardStore(
    (state) => state.document.widgets,
  )
  const sourceMissing =
    widget.config.sourceWidgetId !== undefined &&
    !widgets.some(
      (candidate) => candidate.id === widget.config.sourceWidgetId,
    )
  if (sourceMissing) {
    return (
      <EmptyState
        isCompact
        headingLevel={3}
        title="Source widget was removed."
        description="The widget this chart showed is gone. Ask the agent to show data from another widget, or undo the delete."
      />
    )
  }

  const dataset = effectiveDataset(widget, widgets) ?? { fields: [], rows: [] }
  const problem = chartProblem(widget, dataset)
  if (problem) {
    return (
      <EmptyState
        isCompact
        headingLevel={3}
        title={problem.title}
        description={problem.description}
      />
    )
  }

  const data = sortChartData(
    prepareChartData(widget, dataset),
    widget,
    dataset,
  )
  if (data.length === 0) {
    return (
      <EmptyState
        isCompact
        headingLevel={3}
        title="Nothing to chart yet"
        description={`None of the ${dataset.rows.length} ${dataset.rows.length === 1 ? 'row has' : 'rows have'} a value in the fields this chart uses.`}
      />
    )
  }

  return (
    <VStack height="100%" xstyle={widgetStyles.chartHost}>
      <Suspense fallback={<Text color="secondary">Loading chart</Text>}>
        <ChartRenderer
          chartType={widget.config.chartType}
          data={data}
          yFields={widget.config.yFields}
          labels={Object.fromEntries(dataset.fields.map((field) => [field.key, field.label]))}
        />
      </Suspense>
      <ChartPoints
        points={chartPointsOf(data, widget, dataset)}
        caption={(label) => <Text type="supporting">{label}</Text>}
      />
    </VStack>
  )
}
