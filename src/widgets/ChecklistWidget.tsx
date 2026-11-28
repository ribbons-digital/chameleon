import { EmptyState } from '@astryxdesign/core/EmptyState'
import { FieldStatus } from '@astryxdesign/core/Field'
import { List, ListItem } from '@astryxdesign/core/List'
import { ProgressBar } from '@astryxdesign/core/ProgressBar'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import { useRef, useState } from 'react'
import { LIMITS } from '../model/limits'
import type { Actor, ChecklistWidget as ChecklistWidgetModel, Row } from '../model/types'
import { addRowAs, humanDeleteRow, updateCellAs } from '../store/human'
import { AgentButton, AgentIconButton } from '../uisdk/AgentButton'
import { AgentCheckbox } from '../uisdk/AgentCheckbox'
import { TextField } from '../uisdk/fields'
import { inputBoxLook } from '../uisdk/inputBox'
import { InlineText } from '../uisdk/InlineText'
import { onSaveFrom } from '../uisdk/save'
import { useBoardDensity } from './density'

function sortItems(rows: Row[], sortBy: ChecklistWidgetModel['config']['sortBy']): Row[] {
  if (sortBy === 'manual') return rows
  return [...rows].sort((left, right) => {
    if (sortBy === 'created') {
      return String(left._createdAt).localeCompare(String(right._createdAt))
    }
    const a = typeof left.due === 'string' ? left.due : '9999-12-31'
    const b = typeof right.due === 'string' ? right.due : '9999-12-31'
    return a.localeCompare(b)
  })
}

export function ChecklistWidgetView({ widget }: { widget: ChecklistWidgetModel }) {
  const [draft, setDraft] = useState('')
  // The agent can fill the field and press Add item in one act call, before
  // React renders again, so the press reads the newest text from here.
  const draftRef = useRef('')
  const density = useBoardDensity()
  const fields = widget.dataset.fields
  const textField = fields.find((field) => field.key === 'text')
  const doneField = fields.find((field) => field.key === 'done')
  if (!textField || !doneField) return null

  const visible = sortItems(widget.dataset.rows, widget.config.sortBy).filter((row) => {
    if (widget.config.showCompleted) return true
    return row.done !== true
  })
  const doneCount = widget.dataset.rows.filter((row) => row.done === true).length
  const total = widget.dataset.rows.length
  const full = total >= LIMITS.rowsPerWidget

  const updateDraft = (next: string) => {
    draftRef.current = next
    setDraft(next)
  }

  const addItem = (actor: Actor) => {
    const text = draftRef.current.trim()
    if (!text) {
      if (actor === 'agent') throw new Error('Fill "New item" before you press Add item.')
      return
    }
    const result = addRowAs(
      actor,
      widget.id,
      { text, done: false },
      `Added “${text}”`,
    )
    if (!result.ok) {
      if (actor === 'agent') throw new Error(result.message)
      return
    }
    updateDraft('')
  }

  return (
    <VStack gap={3}>
      {widget.config.showProgress && total > 0 && (
        <ProgressBar
          label="Progress"
          value={doneCount}
          max={total}
          hasValueLabel
          formatValueLabel={(value, max) => `${value} of ${max} done`}
          variant="success"
        />
      )}
      {visible.length === 0 ? (
        <EmptyState
          isCompact
          headingLevel={3}
          title="No items yet"
          description="Add a checklist item, or ask the agent to fill this list."
        />
      ) : (
        <List density={density.rows} hasDividers header={<Text type="label">Items</Text>}>
          {visible.map((row) => {
            const label = typeof row.text === 'string' ? row.text : 'Untitled'
            const due = typeof row.due === 'string' ? row.due : undefined
            return (
              <ListItem
                key={row._id}
                label={
                  <InlineText
                    label={label}
                    inputLabel={`Rename ${label}`}
                    value={label}
                    display={label}
                    inputLook={inputBoxLook('sm')}
                    error={(message) => (
        <FieldStatus type="error" message={message} variant="detached" />
      )}
                    onSave={onSaveFrom((text, actor) => {
                      const next = text.trim()
                      if (!next) return { ok: false, message: 'Give the item a name.' }
                      return updateCellAs(
                        actor,
                        widget.id,
                        row._id,
                        textField,
                        next,
                        `Renamed “${label}” to “${next}” in ${widget.title}`,
                      )
                    })}
                  />
                }
                description={due ? `Due ${due}` : undefined}
                startContent={
                  <AgentCheckbox
                    label={`Mark ${label} done`}
                    checked={row.done === true}
                    onCheckedChange={(isChecked, actor) => {
                      updateCellAs(
                        actor,
                        widget.id,
                        row._id,
                        doneField,
                        isChecked,
                        isChecked
                          ? `Checked off “${label}” in ${widget.title}`
                          : `Reopened “${label}” in ${widget.title}`,
                      )
                    }}
                  />
                }
                endContent={
                  <AgentIconButton
                    label={`Delete ${label}`}
                    tooltip="Delete item"
                    size="sm"
                    variant="ghost"
                    icon={<Text>×</Text>}
                    confirm={`Deletes “${label}” from ${widget.title}`}
                    onPress={() => humanDeleteRow(widget.id, row._id)}
                  />
                }
              />
            )
          })}
        </List>
      )}
      <TextField
        label="New item"
        isLabelHidden
        placeholder={full ? `This checklist already has ${LIMITS.rowsPerWidget} items.` : 'Add an item'}
        value={draft}
        isDisabled={full}
        onValueChange={(next) => updateDraft(next)}
        onEnter={() => addItem('human')}
      />
      <AgentButton
        label="Add item"
        variant="secondary"
        size="sm"
        isDisabled={full}
        tooltip={
          full
            ? `This checklist already has ${LIMITS.rowsPerWidget} items.`
            : undefined
        }
        onPress={(actor) => addItem(actor)}
      />
    </VStack>
  )
}
