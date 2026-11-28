import { Card } from '@astryxdesign/core/Card'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { FieldStatus } from '@astryxdesign/core/Field'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import { useRef, useState } from 'react'
import { columnValueOf, KANBAN_UNGROUPED } from '../model/kanbanOrder'
import { LIMITS } from '../model/limits'
import type { Actor, Field, KanbanWidget as KanbanWidgetModel, Row, Widget } from '../model/types'
import { useBoardStore } from '../store/boardStore'
import { addRowAs, formatValue, moveKanbanCardAs } from '../store/human'
import { AgentButton } from '../uisdk/AgentButton'
import { TextField } from '../uisdk/fields'
import { KanbanBoard, type BoardColumn, type CardMove } from '../uisdk/KanbanBoard'
import { onSaveFrom } from '../uisdk/save'
import { widgetStyles } from './styles'

function columnsFor(widget: KanbanWidgetModel): string[] {
  const group = widget.dataset.fields.find(
    (field) => field.key === widget.config.groupByField,
  )
  const options = group?.options ?? []
  const ordered = widget.config.columnOrder?.filter((option) => options.includes(option))
  const base = ordered && ordered.length > 0 ? ordered : options
  const extras = options.filter((option) => !base.includes(option))
  return [...base, ...extras, KANBAN_UNGROUPED]
}

function columnLabel(value: string): string {
  return value === KANBAN_UNGROUPED ? 'No status' : value
}

function cardTitle(row: Row, field: Field | undefined): string {
  if (!field) return 'Untitled'
  const value = row[field.key]
  return value === undefined || value === null || value === '' ? 'Untitled' : String(value)
}

function cardDetails(
  row: Row,
  fields: Field[],
  board: { widgets: readonly Widget[]; ownerId: string },
): string | undefined {
  const parts = fields
    .map((field) => {
      const text = formatValue(field, row[field.key], board)
      if (text === '') return undefined
      return `${field.label}: ${text}`
    })
    .filter((part): part is string => Boolean(part))
  return parts.length > 0 ? parts.join(' · ') : undefined
}

export function KanbanWidgetView({ widget }: { widget: KanbanWidgetModel }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  // The agent can fill a field and press Add card in one act call, before
  // React renders again, so the press reads the newest text from here.
  const draftsRef = useRef<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const widgets = useBoardStore((state) => state.document.widgets)
  const groupField = widget.dataset.fields.find(
    (field) => field.key === widget.config.groupByField,
  )
  const titleField = widget.dataset.fields.find(
    (field) => field.key === widget.config.cardTitleField,
  )
  const detailFields = widget.config.cardDetailFields
    .map((key) => widget.dataset.fields.find((field) => field.key === key))
    .filter((field): field is Field => Boolean(field))
  const full = widget.dataset.rows.length >= LIMITS.rowsPerWidget
  const fullMessage = `This board already has ${LIMITS.rowsPerWidget} cards.`

  if (widget.dataset.fields.length === 0 || !groupField || groupField.type !== 'select') {
    return (
      <EmptyState
        isCompact
        headingLevel={3}
        title="This board needs a status field"
        description="Ask the agent to add a status field with a few choices, such as To do, Doing, and Done. Each choice becomes a column."
      />
    )
  }

  const columns: BoardColumn[] = columnsFor(widget).map((key) => ({
    key,
    label: columnLabel(key),
  }))
  const lists: Record<string, string[]> = Object.fromEntries(
    columns.map((column) => [
      column.key,
      widget.dataset.rows
        .filter((row) => columnValueOf(row, groupField.key) === column.key)
        .map((row) => row._id),
    ]),
  )
  const rowById = new Map(widget.dataset.rows.map((row) => [row._id, row]))
  const cards = widget.dataset.rows.map((row) => ({
    key: row._id,
    title: cardTitle(row, titleField),
  }))

  const saveMove = (move: CardMove, actor: Actor) => {
    const row = rowById.get(move.key)
    if (!row) return { ok: false as const, message: 'That card is gone.' }
    const title = cardTitle(row, titleField)
    const summary =
      move.from === move.to
        ? `Reordered “${title}” in ${columnLabel(move.to)}`
        : `Moved “${title}” to ${columnLabel(move.to)}`
    const result = moveKanbanCardAs(
      actor,
      widget.id,
      row._id,
      groupField,
      move.to,
      move.index,
      summary,
    )
    return result.ok ? { ok: true as const } : result
  }

  const setDraft = (column: string, value: string) => {
    draftsRef.current = { ...draftsRef.current, [column]: value }
    setDrafts(draftsRef.current)
    setErrors((current) => ({ ...current, [column]: '' }))
  }

  const addCard = (column: string, actor: Actor) => {
    const title = (draftsRef.current[column] ?? '').trim()
    if (!title || !titleField) {
      if (actor === 'agent') {
        throw new Error(`Fill "New card in ${columnLabel(column)}" before you press Add card.`)
      }
      return
    }
    const values: Record<string, unknown> = { [titleField.key]: title }
    if (column !== KANBAN_UNGROUPED) values[groupField.key] = column
    const result = addRowAs(actor, widget.id, values, `Added “${title}”`)
    if (result.ok) {
      setDraft(column, '')
      return
    }
    if (actor === 'agent') throw new Error(result.message)
    setErrors((current) => ({ ...current, [column]: result.message }))
  }

  return (
    <KanbanBoard
      lists={lists}
      columns={columns}
      cards={cards}
      onSave={onSaveFrom(saveMove)}
      error={(message) => (
        <FieldStatus type="error" message={message} variant="detached" />
      )}
      cardElement={
        <Card padding={3} elevation="med" width="100%" xstyle={widgetStyles.kanbanCard} />
      }
      cardContent={(key) => {
        const row = rowById.get(key)
        if (!row) return null
        const details = cardDetails(row, detailFields, { widgets, ownerId: widget.id })
        return (
          <VStack gap={1}>
            <Heading level={4}>{cardTitle(row, titleField)}</Heading>
            {details && (
              <Text type="supporting" color="secondary">
                {details}
              </Text>
            )}
          </VStack>
        )
      }}
      emptyColumn={
        <Text type="supporting" color="secondary">
          Drop a card here, or add one below.
        </Text>
      }
      columnTop={(column, count) => (
        <VStack gap={1}>
          <Heading level={3}>{column.label}</Heading>
          <Text type="supporting" color="secondary">
            {count} {count === 1 ? 'card' : 'cards'}
          </Text>
        </VStack>
      )}
      columnBottom={(column) => (
        <VStack gap={2}>
          {titleField && (
            <TextField
              label={`New card in ${column.label}`}
              isLabelHidden
              size="sm"
              placeholder={full ? fullMessage : 'Add a card'}
              value={drafts[column.key] ?? ''}
              isDisabled={full}
              error={errors[column.key] || undefined}
              onValueChange={(value) => setDraft(column.key, value)}
              onEnter={() => addCard(column.key, 'human')}
            />
          )}
          <AgentButton
            label="Add card"
            name={`Add card to ${column.label}`}
            variant="secondary"
            size="sm"
            isDisabled={full}
            tooltip={full ? fullMessage : undefined}
            onPress={(actor) => addCard(column.key, actor)}
          />
        </VStack>
      )}
    />
  )
}
