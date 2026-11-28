import { Icon } from '@astryxdesign/core/Icon'
import {
  visibleWaterfallRows,
  Waterfall,
  WaterfallBar,
  WaterfallColumnHeader,
  WaterfallHeaderRow,
  WaterfallIndicator,
  WaterfallRow,
  WaterfallRowHeader,
  type WaterfallData,
  type WaterfallDataItem,
} from '@ui-sdk/react/waterfall'
import { useState, type CSSProperties } from 'react'

/** One bar: start and length in milliseconds from the first start, and the rows under it. */
export type GanttItem = WaterfallDataItem

function branches(items: WaterfallData): string[] {
  return items.flatMap((item) => (item.children?.length ? [item.value, ...branches(item.children)] : []))
}

/**
 * Rows as bars on one shared date line: UI SDK's Waterfall, adapted. A
 * waterfall measures time in milliseconds, so the widget turns each date
 * into milliseconds from the first start, and `when` turns them back into
 * dates people read. Rows under a row open and close. Read only.
 */
export function ViewGantt({
  name,
  items,
  when,
  dates,
}: {
  name: string
  items: WaterfallData
  /** A moment on the line, in milliseconds from the first start, as a readable date. */
  when: (ms: number) => string
  /** Each bar's dates as people read them, by row key. */
  dates: Map<string, string>
}) {
  // Remember the rows a person closed, not the open ones, so a row that
  // gains rows under it later starts open like the others.
  const [closed, setClosed] = useState<string[]>([])
  const all = branches(items)
  const expanded = all.filter((value) => !closed.includes(value))
  const rows = visibleWaterfallRows(items, expanded)
  return (
    <Waterfall
      aria-label={name}
      items={items}
      expanded={expanded}
      onExpandedChange={(next) => setClosed(all.filter((value) => !next.includes(value)))}
      format={when}
      getBarLabel={(item) => `${item.label}: ${dates.get(item.value) ?? ''}`}
      style={GANTT}
    >
      <WaterfallHeaderRow style={ROW}>
        <WaterfallColumnHeader style={HEAD}>Name</WaterfallColumnHeader>
        <WaterfallColumnHeader style={HEAD}>Dates</WaterfallColumnHeader>
      </WaterfallHeaderRow>
      {rows.map(({ item }) => (
        <WaterfallRow key={item.value} value={item.value} style={ROW}>
          <WaterfallRowHeader style={NAME}>
            {item.children?.length ? (
              <WaterfallIndicator style={INDICATOR}>
                <Icon icon={expanded.includes(item.value) ? 'chevronDown' : 'chevronRight'} size="sm" />
              </WaterfallIndicator>
            ) : (
              <span style={INDICATOR} aria-hidden="true" />
            )}
            <span style={NAME_TEXT}>
              <span style={TITLE}>{item.label}</span>
              <span style={DATES}>{dates.get(item.value)}</span>
            </span>
          </WaterfallRowHeader>
          <WaterfallBar style={BAR} />
        </WaterfallRow>
      ))}
    </Waterfall>
  )
}

const GANTT: CSSProperties = { display: 'flex', flexDirection: 'column', width: '100%', minWidth: 0 }

const ROW: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(calc(var(--spacing-12) * 2.5), 35%) minmax(0, 1fr)',
  alignItems: 'center',
  gap: 'var(--spacing-2)',
  paddingBlock: 'var(--spacing-1)',
  borderBottomWidth: 'var(--border-width)',
  borderBottomStyle: 'solid',
  borderBottomColor: 'var(--color-border)',
  outlineOffset: 'calc(var(--spacing-0-5) * -1)',
}

const HEAD: CSSProperties = {
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  fontWeight: 'var(--font-weight-semibold)',
  color: 'var(--color-text-secondary)',
  textAlign: 'start',
}

const NAME: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--spacing-1)',
  minWidth: 0,
  paddingInlineStart: 'calc((var(--waterfall-level, 1) - 1) * var(--spacing-4))',
  fontFamily: 'var(--font-family-body)',
  fontWeight: 'var(--font-weight-normal)',
  textAlign: 'start',
}

const INDICATOR: CSSProperties = {
  display: 'inline-flex',
  flexShrink: 0,
  alignItems: 'center',
  justifyContent: 'center',
  width: 'var(--spacing-4)',
  color: 'var(--color-text-secondary)',
  cursor: 'pointer',
}

const NAME_TEXT: CSSProperties = { display: 'flex', flexDirection: 'column', minWidth: 0 }

const TITLE: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: 'var(--text-body-size)',
  color: 'var(--color-text-primary)',
}

const DATES: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: 'var(--text-supporting-size)',
  color: 'var(--color-text-secondary)',
}

const BAR: CSSProperties = {
  justifySelf: 'start',
  boxSizing: 'border-box',
  height: 'var(--spacing-4)',
  marginInlineStart: 'var(--waterfall-start)',
  width: 'max(var(--waterfall-size), var(--spacing-1))',
  borderRadius: 'var(--radius-inner)',
  backgroundColor: 'var(--color-accent)',
  outlineOffset: 'var(--spacing-0-5)',
}
