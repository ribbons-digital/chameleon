import { EmptyState } from '@astryxdesign/core/EmptyState'
import { FieldStatus } from '@astryxdesign/core/Field'
import { CheckboxIndicator } from '@astryxdesign/core/Indicator'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import { LIMITS } from '../model/limits'
import { rowLabel } from '../model/references'
import type { Actor, Field, Row, TableWidget, Widget } from '../model/types'
import { useBoardStore } from '../store/boardStore'
import { addBlankRowAs, formatCell, humanDeleteRow, updateCellsAs } from '../store/human'
import { AgentButton, AgentIconButton } from '../uisdk/AgentButton'
import { DataGrid, type GridEdit } from '../uisdk/DataGrid'
import { SelectField } from '../uisdk/fields'
import { inputBoxLook } from '../uisdk/inputBox'
import { onSaveFrom } from '../uisdk/save'
import { useBoardDensity } from './density'
import { referenceOptions } from './referenceOptions'
import { widgetStyles } from './styles'
import { cellKind, cellText, cellValueFromText } from './tableCells'

type TableRow = Row & Record<string, unknown>

/** The summary for the log: one cell by name, or how many cells changed. */
function editSummary(
  edit: GridEdit,
  fields: Field[],
  rows: TableRow[],
  title: string,
): string {
  if (edit.changes.length === 1) {
    const change = edit.changes[0]
    const field = fields.find((candidate) => candidate.key === change.col)
    const row = rows.find((candidate) => candidate._id === change.row)
    const name = row ? rowLabel(fields, row) : 'a row'
    return `Set ${field?.label ?? change.col} for “${name}” in ${title}`
  }
  const rowCount = new Set(edit.changes.map((change) => change.row)).size
  return `Pasted ${edit.changes.length} cells into ${rowCount} ${rowCount === 1 ? 'row' : 'rows'} of ${title}`
}

/** A choice cell's open list: one choice, several, or a linked row. */
export function CellPicker({
  field,
  text,
  widgets,
  widgetId,
  label,
  choose,
  done,
}: {
  field: Field
  text: string
  widgets: readonly Widget[]
  widgetId: string
  label: string
  choose: (text: string) => void
  done: () => void
}) {
  const choices =
    field.type === 'reference'
      ? referenceOptions(field, widgets, widgetId).map((option) => ({
          value: option.label,
          label: option.label,
        }))
      : (field.options ?? []).map((option) => ({ value: option, label: option }))
  const many = field.type === 'multi_select' || (field.type === 'reference' && field.multiple)
  const closed = (open: boolean) => {
    if (!open) done()
  }
  return many ? (
    <SelectField
      label={label}
      isLabelHidden
      size="sm"
      multiple
      isDefaultOpen
      choices={choices}
      value={text === '' ? [] : text.split(',').map((part) => part.trim())}
      onValueChange={(next) => choose(next.join(', '))}
      onOpenChange={closed}
    />
  ) : (
    <SelectField
      label={label}
      isLabelHidden
      size="sm"
      isDefaultOpen
      choices={field.required ? choices : [{ value: '', label: 'None' }, ...choices]}
      value={text || undefined}
      onValueChange={(next) => choose(next ?? '')}
      onOpenChange={closed}
    />
  )
}

export function TableWidgetView({ widget }: { widget: TableWidget }) {
  const density = useBoardDensity()
  const widgets = useBoardStore((state) => state.document.widgets)
  const config = widget.config
  const fields = widget.dataset.fields
  const rows = widget.dataset.rows as TableRow[]
  const full = rows.length >= LIMITS.rowsPerWidget
  const fullMessage = `This table already has ${LIMITS.rowsPerWidget} rows.`
  const orderedFields = orderFields(fields, config.columnOrder)
  const sortedRows = sortRows(rows, orderedFields, config.sort)
  const board = { widgets, ownerId: widget.id }

  if (fields.length === 0) {
    return (
      <EmptyState
        isCompact
        headingLevel={3}
        title="No columns yet"
        description="Ask the agent to add columns to this table."
      />
    )
  }

  const gridRows = sortedRows.map((row) => ({ key: row._id, label: rowLabel(fields, row) }))
  const columns = orderedFields.map((field) => ({
    key: field.key,
    label: field.label,
    kind: cellKind(field),
  }))
  const cells = sortedRows.map((row) =>
    orderedFields.map((field) => cellText(field, row[field.key], board)),
  )

  const saveEdit = (edit: GridEdit, actor: Actor) => {
    const changes = edit.changes.map((change) => {
      const field = fields.find((candidate) => candidate.key === change.col)!
      return { rowId: change.row, field, value: cellValueFromText(field, change.text, board) }
    })
    return updateCellsAs(actor, widget.id, changes, editSummary(edit, fields, rows, widget.title))
  }

  const addRow = (actor: Actor) => {
    const result = addBlankRowAs(actor, widget.id)
    if (!result.ok && actor === 'agent') throw new Error(result.message)
  }

  return (
    <VStack gap={2} paddingBlockStart={4} xstyle={widgetStyles.tableStack}>
      {sortedRows.length === 0 ? (
        <EmptyState
          isCompact
          headingLevel={3}
          title="No rows yet"
          description="Add a row, or ask the agent to fill this table."
        />
      ) : (
        <VStack xstyle={widgetStyles.gridScroll}>
        <DataGrid
          rows={gridRows}
          columns={columns}
          cells={cells}
          compact={density.rows === 'compact'}
          onSave={onSaveFrom(saveEdit)}
          inputLook={inputBoxLook('sm')}
          error={(message) => <FieldStatus type="error" message={message} variant="detached" />}
          rowStart={config.rowNumbers ? (r) => <Text color="secondary">{r + 1}</Text> : undefined}
          display={(r, c) => {
            const field = orderedFields[c]
            const row = sortedRows[r]
            if (field.type === 'boolean') {
              return (
                <CheckboxIndicator
                  state={row[field.key] === true ? 'checked' : 'unchecked'}
                  size="md"
                />
              )
            }
            return formatCell(field, row, board)
          }}
          picker={(r, c, choose, done) => (
            <CellPicker
              field={orderedFields[c]}
              text={cells[r][c]}
              widgets={widgets}
              widgetId={widget.id}
              label={`${orderedFields[c].label} for ${gridRows[r].label}`}
              choose={choose}
              done={done}
            />
          )}
          rowEnd={(r) => (
            <AgentIconButton
              label={`Delete ${gridRows[r].label}`}
              tooltip="Delete row"
              size="sm"
              variant="ghost"
              icon={<Text>×</Text>}
              confirm={`Deletes the row “${gridRows[r].label}” from ${widget.title}`}
              onPress={() => humanDeleteRow(widget.id, sortedRows[r]._id)}
            />
          )}
        />
        </VStack>
      )}
      <AgentButton
        label="Add row"
        variant="secondary"
        size="sm"
        isDisabled={full}
        tooltip={full ? fullMessage : undefined}
        onPress={(actor) => addRow(actor)}
      />
    </VStack>
  )
}

function orderFields(fields: Field[], columnOrder?: string[]): Field[] {
  if (!columnOrder?.length) return fields
  const lookup = new Map(fields.map((field) => [field.key, field]))
  const ordered = columnOrder
    .map((key) => lookup.get(key))
    .filter((field): field is Field => Boolean(field))
  for (const field of fields) {
    if (!columnOrder.includes(field.key)) ordered.push(field)
  }
  return ordered
}

function sortRows(
  rows: TableRow[],
  fields: Field[],
  sort?: TableWidget['config']['sort'],
): TableRow[] {
  if (!sort) return rows
  const field = fields.find((candidate) => candidate.key === sort.field)
  if (!field) return rows
  const direction = sort.dir === 'desc' ? -1 : 1
  return [...rows].sort((left, right) => {
    const a = left[sort.field]
    const b = right[sort.field]
    if (a === b) return 0
    if (a === undefined || a === null) return 1
    if (b === undefined || b === null) return -1
    if (field.type === 'number') {
      return (Number(a) - Number(b)) * direction
    }
    return String(a).localeCompare(String(b)) * direction
  })
}
