import { useTheme } from '@astryxdesign/core/theme'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { ChartConfig } from '../model/types'
import { readableLabel, type ChartDatum } from './chartData'

/*
 * A chart waits this long after its box changes size before it draws again.
 * Without the wait, a large window resize can make the chart measure and
 * redraw in a loop until React stops the page.
 */
const RESIZE_WAIT_MS = 50

/**
 * The chart's least height. On a phone a widget grows to fit its content,
 * so its box has no set height and "100%" alone would draw nothing.
 */
const CHART_MIN_HEIGHT = 'calc(var(--spacing-10) * 4)'

/** The longest x-axis label, in characters. The tooltip and the chart points list (for screen readers and agents) give each value in full. */
const LABEL_CHARS = 12

function shortLabel(value: unknown): string {
  const text = readableLabel(value)
  if (text !== String(value ?? '')) return text
  return text.length > LABEL_CHARS ? `${text.slice(0, LABEL_CHARS - 1)}…` : text
}

type ChartRendererProps = {
  chartType: ChartConfig['chartType']
  data: ChartDatum[]
  yFields: string[]
  /** Field labels by key, for the legend and tooltip. A key with no label shows as it is. */
  labels?: Record<string, string>
}

export default function ChartRenderer({
  chartType,
  data,
  yFields,
  labels,
}: ChartRendererProps) {
  const { token } = useTheme()
  const colors = [
    token('--color-accent'),
    token('--color-icon-green'),
    token('--color-icon-purple'),
    token('--color-icon-orange'),
  ]
  const axisColor = token('--color-text-secondary')
  const gridColor = token('--color-border')
  // Recharts skips a label that would touch its neighbour, so on a phone
  // the axis shows every other label instead of a row of overlapping text.
  // The first and last labels always show; tap a mark to read its full label.
  const xAxis = {
    dataKey: '__label',
    stroke: axisColor,
    tickFormatter: shortLabel,
    interval: 'preserveStartEnd' as const,
    minTickGap: parseFloat(token('--spacing-3')) || 0,
  }
  const tooltipStyle = {
    backgroundColor: token('--color-background-popover'),
    borderColor: token('--color-border'),
    borderRadius: token('--radius-element'),
    color: token('--color-text-primary'),
  }

  if (chartType === 'pie') {
    const dataKey = yFields[0]
    return (
      <ResponsiveContainer width="100%" height="100%" minHeight={CHART_MIN_HEIGHT} debounce={RESIZE_WAIT_MS}>
        <PieChart>
          <Pie
            data={data}
            dataKey={dataKey}
            nameKey="__label"
            fill={colors[0]}
          >
            {data.map((entry, index) => (
              <Cell
                key={String(entry.__label)}
                fill={colors[index % colors.length]}
              />
            ))}
          </Pie>
          <Tooltip contentStyle={tooltipStyle} labelFormatter={readableLabel} />
          <Legend />
        </PieChart>
      </ResponsiveContainer>
    )
  }

  if (chartType === 'line') {
    return (
      <ResponsiveContainer width="100%" height="100%" minHeight={CHART_MIN_HEIGHT} debounce={RESIZE_WAIT_MS}>
        <LineChart data={data}>
          <CartesianGrid stroke={gridColor} />
          <XAxis {...xAxis} />
          <YAxis stroke={axisColor} />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={readableLabel} />
          <Legend />
          {yFields.map((key, index) => (
            <Line
              key={key}
              name={labels?.[key] ?? key}
              type="monotone"
              dataKey={key}
              stroke={colors[index % colors.length]}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    )
  }

  if (chartType === 'area') {
    return (
      <ResponsiveContainer width="100%" height="100%" minHeight={CHART_MIN_HEIGHT} debounce={RESIZE_WAIT_MS}>
        <AreaChart data={data}>
          <CartesianGrid stroke={gridColor} />
          <XAxis {...xAxis} />
          <YAxis stroke={axisColor} />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={readableLabel} />
          <Legend />
          {yFields.map((key, index) => (
            <Area
              key={key}
              name={labels?.[key] ?? key}
              type="monotone"
              dataKey={key}
              stroke={colors[index % colors.length]}
              fill={colors[index % colors.length]}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    )
  }

  return (
    <ResponsiveContainer width="100%" height="100%" minHeight={CHART_MIN_HEIGHT} debounce={RESIZE_WAIT_MS}>
      <BarChart data={data}>
        <CartesianGrid stroke={gridColor} />
        <XAxis {...xAxis} />
        <YAxis stroke={axisColor} />
        <Tooltip contentStyle={tooltipStyle} labelFormatter={readableLabel} />
        <Legend />
        {yFields.map((key, index) => (
          <Bar
            key={key}
            name={labels?.[key] ?? key}
            dataKey={key}
            fill={colors[index % colors.length]}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  )
}
