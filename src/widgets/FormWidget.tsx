import * as stylex from '@stylexjs/stylex'
import { Banner } from '@astryxdesign/core/Banner'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { FormLayout } from '@astryxdesign/core/FormLayout'
import { List, ListItem } from '@astryxdesign/core/List'
import { Text } from '@astryxdesign/core/Text'
import { useToast } from '@astryxdesign/core/Toast'
import { VStack } from '@astryxdesign/core/VStack'
import { useRef, useState } from 'react'
import { toLocalDateTime, withLocalOffset } from '../model/fields'
import type { Actor, Field, FormWidget as FormWidgetModel, Widget } from '../model/types'
import { useBoardStore } from '../store/boardStore'
import { formatCell } from '../store/human'
import { submitFormValues } from '../store/submit'
import { AgentButton } from '../uisdk/AgentButton'
import { AgentCheckbox } from '../uisdk/AgentCheckbox'
import {
  DateField,
  DateTimeField,
  NumberField,
  SelectField,
  TextField,
  TimeField,
  type FieldLook,
} from '../uisdk/fields'
import { referenceOptions } from './referenceOptions'
import { useBoardDensity } from './density'
import {
  collectFormSubmission,
  type FormValue,
  type FormValues,
} from './formValues'

const styles = stylex.create({
  form: {
    width: '100%',
  },
})

function initialValues(fields: Field[]): FormValues {
  return Object.fromEntries(
    fields.map((field) => [
      field.key,
      field.type === 'boolean' ? false : undefined,
    ]),
  )
}

function textValue(value: FormValue): string {
  return typeof value === 'string' ? value : ''
}

function listValue(value: FormValue): string[] {
  return Array.isArray(value) ? value : []
}

/**
 * One form control, built from UI SDK parts with the Astryx look. Each one
 * tells `onChange` who changed it: `agent` for an `act` step, else `human`.
 */
function SubmissionField({
  field,
  value,
  onChange,
  defaultOptionality,
  widgets,
  ownerId,
}: {
  field: Field
  value: FormValue
  onChange: (value: FormValue, actor: Actor) => void
  defaultOptionality: 'optional' | 'required'
  widgets: readonly Widget[]
  ownerId: string
}) {
  const look: FieldLook = {
    label: field.label,
    description: field.description,
    ...(defaultOptionality === 'required'
      ? field.required
        ? {}
        : { isOptional: true }
      : field.required
        ? { isRequired: true }
        : {}),
  }
  const noChoice = field.required ? [] : [{ value: '', label: 'None' }]
  switch (field.type) {
    case 'text':
    case 'url':
      return <TextField {...look} name={field.key} value={textValue(value)} onValueChange={onChange} />
    case 'color':
      return (
        <TextField
          {...look}
          description={field.description ?? 'A hex color, such as #1a2b3c.'}
          placeholder="#1a2b3c"
          name={field.key}
          value={textValue(value)}
          onValueChange={onChange}
        />
      )
    case 'number':
      return (
        <NumberField
          {...look}
          name={field.key}
          value={typeof value === 'number' ? value : undefined}
          onValueChange={onChange}
        />
      )
    case 'date':
      return <DateField {...look} name={field.key} value={textValue(value) || undefined} onValueChange={onChange} />
    case 'time':
      return <TimeField {...look} name={field.key} value={textValue(value) || undefined} onValueChange={onChange} />
    case 'datetime':
      return (
        <DateTimeField
          {...look}
          value={typeof value === 'string' ? toLocalDateTime(value) : undefined}
          onValueChange={(next, actor) =>
            onChange(next ? (withLocalOffset(next) ?? next) : undefined, actor)
          }
        />
      )
    case 'boolean':
      return (
        <AgentCheckbox
          label={field.label}
          showLabel
          checked={value === true}
          onCheckedChange={onChange}
        />
      )
    case 'select':
      return (
        <SelectField
          {...look}
          choices={[...noChoice, ...(field.options ?? []).map((option) => ({ value: option, label: option }))]}
          value={textValue(value) || undefined}
          onValueChange={onChange}
        />
      )
    case 'multi_select':
      return (
        <SelectField
          {...look}
          multiple
          choices={(field.options ?? []).map((option) => ({ value: option, label: option }))}
          value={listValue(value)}
          onValueChange={onChange}
        />
      )
    case 'reference': {
      const options = referenceOptions(field, widgets, ownerId)
      if (field.multiple) {
        return (
          <SelectField
            {...look}
            multiple
            choices={options}
            value={listValue(value)}
            onValueChange={onChange}
          />
        )
      }
      return (
        <SelectField
          {...look}
          choices={[...noChoice, ...options]}
          value={textValue(value) || undefined}
          onValueChange={onChange}
        />
      )
    }
    default: {
      const _exhaustive: never = field.type
      return _exhaustive
    }
  }
}

export function FormWidgetView({
  widget,
}: {
  widget: FormWidgetModel
}) {
  const fields = widget.dataset.fields
  const widgets = useBoardStore((state) => state.document.widgets)
  const density = useBoardDensity()
  const [values, setValues] = useState<FormValues>(() =>
    initialValues(fields),
  )
  // The agent can fill fields and press submit in one act call, before React
  // renders again, so the submit reads the newest values from here.
  const valuesRef = useRef(values)
  const updateValues = (next: FormValues) => {
    valuesRef.current = next
    setValues(next)
  }
  const [error, setError] = useState<string>()
  const showToast = useToast()

  if (fields.length === 0) {
    return (
      <EmptyState
        isCompact
        headingLevel={3}
        title="No columns yet"
        description="Ask the agent to add the fields this form should ask for."
      />
    )
  }

  const requiredCount = fields.filter((field) => field.required).length
  const defaultOptionality =
    requiredCount > fields.length / 2 ? 'required' : 'optional'
  const recent =
    widget.config.showRecentSubmissions > 0
      ? widget.dataset.rows
          .slice(-widget.config.showRecentSubmissions)
          .reverse()
      : []

  const submit = (actor: Actor) => {
    const result = submitFormValues(
      widget.id,
      collectFormSubmission(fields, valuesRef.current, null),
      actor,
    )
    if (!result.ok) {
      setError(result.message)
      if (actor === 'agent') throw new Error(result.message)
      return
    }
    setError(undefined)
    updateValues(initialValues(fields))
    showToast({
      type: 'info',
      body: (
        <Text>
          Logged to “{widget.title}” ({result.rowCount}{' '}
          {result.rowCount === 1 ? 'entry' : 'entries'})
        </Text>
      ),
      uniqueID: `form-${widget.id}-${result.rowIds[0]}`,
      isAutoHide: true,
    })
  }

  return (
    <VStack gap={4}>
      {widget.config.description && (
        <Text color="secondary">{widget.config.description}</Text>
      )}
      <form
        noValidate
        // The submit button saves; Enter in a field presses it.
        onSubmit={(event) => event.preventDefault()}
        {...stylex.props(styles.form)}
      >
        <FormLayout
          direction="vertical"
          defaultOptionality={defaultOptionality}
        >
          {fields.map((field) => (
            <SubmissionField
              key={field.key}
              field={field}
              value={values[field.key]}
              defaultOptionality={defaultOptionality}
              widgets={widgets}
              ownerId={widget.id}
              onChange={(value) =>
                updateValues({ ...valuesRef.current, [field.key]: value })
              }
            />
          ))}
          {error && (
            <Banner
              status="error"
              container="card"
              title="Could not submit"
              description={error}
            />
          )}
          <AgentButton
            label={widget.config.submitLabel}
            type="submit"
            variant="primary"
            width="100%"
            onPress={(actor, event) => {
              event.preventDefault()
              submit(actor)
            }}
          />
        </FormLayout>
      </form>
      {recent.length > 0 && (
        <List
          density={density.rows}
          hasDividers
          header={<Text weight="semibold">Recent submissions</Text>}
        >
          {recent.map((row) => (
            <ListItem
              key={row._id}
              label={
                fields
                  .map((field) =>
                    formatCell(field, row, { widgets, ownerId: widget.id }),
                  )
                  .filter(Boolean)
                  .join(' · ') || 'Empty submission'
              }
              description={new Date(row._createdAt).toLocaleString()}
            />
          ))}
        </List>
      )}
    </VStack>
  )
}
