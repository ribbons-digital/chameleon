import { AlertDialog } from '@astryxdesign/core/AlertDialog'
import { Banner } from '@astryxdesign/core/Banner'
import { Card } from '@astryxdesign/core/Card'
import { HStack } from '@astryxdesign/core/HStack'
import { Text } from '@astryxdesign/core/Text'
import { Token } from '@astryxdesign/core/Token'
import { VStack } from '@astryxdesign/core/VStack'
import { useState, type ReactNode } from 'react'
import { findDependents, type Dependent } from '../model/dependents'
import { deleteConfirmation } from './deleteConfirmation'
import type { Widget } from '../model/types'
import { useBoardStore } from '../store/boardStore'
import { humanDeleteWidget } from '../store/human'
import { AgentIconButton } from '../uisdk/AgentButton'
import { WidgetSection } from '../uisdk/WidgetSection'
import { sectionItems } from './sectionItems'
import { widgetStyles } from './styles'
import { WidgetTitle } from './WidgetTitle'

const typeColor: Record<
  Widget['type'],
  'default' | 'blue' | 'teal' | 'purple' | 'gray' | 'green' | 'pink'
> = {
  note: 'blue',
  table: 'teal',
  kanban: 'purple',
  checklist: 'green',
  chart: 'gray',
  form: 'default',
  view: 'pink',
}

/** Reference fields of `widget` whose target widget no longer exists. */
function removedSources(widget: Widget, widgets: readonly Widget[]): string[] {
  return (widget.dataset?.fields ?? [])
    .filter(
      (field) =>
        field.type === 'reference' &&
        field.target !== undefined &&
        field.target !== 'self' &&
        !widgets.some((candidate) => candidate.id === field.target),
    )
    .map((field) => field.label)
}

export function WidgetShell({
  widget,
  children,
}: {
  widget: Widget
  children: ReactNode
}) {
  const mintedTools = useBoardStore(
    (state) => state.document.mintedTools,
  ).filter((record) => record.widgetId === widget.id)
  const widgets = useBoardStore((state) => state.document.widgets)
  const [pendingDelete, setPendingDelete] = useState<Dependent[]>()
  const missingSources = widget.type === 'chart' ? [] : removedSources(widget, widgets)
  const confirmation = pendingDelete
    ? deleteConfirmation(widget, pendingDelete)
    : undefined
  return (
    <>
      <WidgetSection title={widget.title} items={sectionItems(widget, widgets)}>
        <Card height="100%" padding={4} elevation="low" xstyle={widgetStyles.shell}>
          <VStack gap={3} height="100%">
            <header className="widget-drag-handle">
              <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
                <WidgetTitle widget={widget} />
                <HStack gap={1} vAlign="center">
                  {(widget.type === 'form' || widget.type === 'view') &&
                    mintedTools.map((record) => (
                      <Token
                        key={record.toolName}
                        size="sm"
                        color="yellow"
                        label={`⚡ ${record.toolName}`}
                      />
                    ))}
                  <Token
                    size="sm"
                    color={typeColor[widget.type]}
                    label={widget.type}
                  />
                  <AgentIconButton
                    label="Delete widget"
                    tooltip="Delete widget"
                    size="sm"
                    variant="ghost"
                    icon={<Text>×</Text>}
                    confirm={`Deletes the widget “${widget.title}” and its data`}
                    onPress={(_actor, event) => {
                      event.stopPropagation()
                      const dependents = findDependents(
                        useBoardStore.getState().document,
                        widget.id,
                      )
                      if (dependents.length > 0) setPendingDelete(dependents)
                      else humanDeleteWidget(widget.id)
                    }}
                  />
                </HStack>
              </HStack>
            </header>
            <VStack gap={2} height="100%" xstyle={widgetStyles.body}>
              {missingSources.length > 0 && (
                <Banner
                  status="warning"
                  container="card"
                  title="Source widget was removed."
                  description={`${missingSources.join(', ')} pointed to rows in it. Undo the delete, or ask the agent to change ${missingSources.length === 1 ? 'this field' : 'these fields'}.`}
                />
              )}
              {children}
            </VStack>
          </VStack>
        </Card>
      </WidgetSection>
      {confirmation && (
        <AlertDialog
          isOpen
          onOpenChange={(isOpen) => {
            if (!isOpen) setPendingDelete(undefined)
          }}
          title={confirmation.title}
          description={confirmation.description}
          actionLabel="Delete widget"
          onAction={() => {
            setPendingDelete(undefined)
            humanDeleteWidget(widget.id)
          }}
        />
      )}
    </>
  )
}
