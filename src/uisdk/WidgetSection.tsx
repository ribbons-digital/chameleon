import { definePrimitive } from '@ui-sdk/core'
import { usePart, usePrimitive } from '@ui-sdk/react/primitive'
import type { CSSProperties, ReactNode } from 'react'

export type SectionItem = { value: string; label: string }

type WidgetSectionOptions = { items?: SectionItem[] }

/**
 * A widget's root, named by its title.
 *
 * The agent bridge names a section only from a labelled region around a
 * control, so every control inside reads as "Title > control". The bridge's
 * `query({ within })` takes one component, not a section, so the root is
 * also a component, named by the title, whose items are the widget's rows
 * or points. On a board past the 100-entry snapshot limit,
 * `query({ within: "<title>" })` still lists them, 50 at a time.
 */
const widgetSection = definePrimitive({
  name: 'widget',
  options: { items: 'value' },
  state: (options: WidgetSectionOptions) => ({ items: options.items ?? [] }),
  sync: (options) => ({ items: options.items ?? [] }),
  api: (context) => ({
    items: () => context.store.get().items,
  }),
  agent: { actions: [], items: (api) => api.items() },
  slots: (slot) => ({
    root: slot({ role: 'region' }),
  }),
})

export function WidgetSection({
  title,
  items,
  children,
}: {
  title: string
  items: SectionItem[]
  children: ReactNode
}) {
  const handle = usePrimitive(widgetSection, { items })
  return usePart(
    handle,
    'root',
    {},
    { 'aria-label': title, style: ROOT, children },
    'section',
  )
}

const ROOT: CSSProperties = { display: 'block', height: '100%', minWidth: 0 }
