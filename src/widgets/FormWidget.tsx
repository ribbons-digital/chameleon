import * as stylex from '@stylexjs/stylex'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { DateInput } from '@astryxdesign/core/DateInput'
import {
  DateTimeInput,
  type ISODateTimeString,
} from '@astryxdesign/core/DateTimeInput'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { FormLayout } from '@astryxdesign/core/FormLayout'
import { List, ListItem } from '@astryxdesign/core/List'
import { MultiSelector } from '@astryxdesign/core/MultiSelector'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { Selector } from '@astryxdesign/core/Selector'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { TimeInput, type ISOTimeString } from '@astryxdesign/core/TimeInput'
import { useToast } from '@astryxdesign/core/Toast'
import { VStack } from '@astryxdesign/core/VStack'
import { useState, type FormEvent } from 'react'
import { toLocalDateTime, withLocalOffset } from '../model/fields'
import type { Field, FormWidget as FormWidgetModel, Widget } from '../model/types'
import { useBoardStore } from '../store/boardStore'
import { formatCell } from '../store/human'
import { submitFormValues } from '../store/submit'
import { referenceOptions } from './referenceOptions'
import { useBoardDensity } from './density'
import {
  collectFormSubmission,
  type FormValue,
  type FormValues,
} from './formValues'

type ISODate = `${number}${number}${number}${number}-${number}${number}-${number}${number}`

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

function numberValue(value: FormValue): number | undefined {
  return typeof value === 'number' ? value : undefined
}

function booleanValue(value: FormValue): boolean {
  return typeof value === 'boolean' ? value : false
}

function isISODate(value: string): value is ISODate {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function dateValue(value: FormValue): ISODate | undefined {
  return typeof value === 'string' && isISODate(value)
    ? value
    : undefined
}

function listValue(value: FormValue): string[] {
  return Array.isArray(value) ? value : []
}

function localDateTime(value: FormValue): ISODateTimeString | undefined {
  return typeof value === 'string'
    ? (toLocalDateTime(value) as ISODateTimeString)
    : undefined
}

function timeValue(value: FormValue): ISOTimeString | undefined {
  return typeof value === 'string' && /^\d{2}:\d{2}$/.test(value)
    ? (value as ISOTimeString)
    : undefined
}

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
  onChange: (value: FormValue) => void
  defaultOptionality: 'optional' | 'required'
  widgets: readonly Widget[]
  ownerId: string
}) {
  const optionality =
    defaultOptionality === 'required'
      ? field.required
        ? {}
        : { isOptional: true as const }
      : field.required
        ? { isRequired: true as const }
        : {}
  switch (field.type) {
    case 'text':
    case 'url':
      return (
        <TextInput
          label={field.label}
          description={field.description}
          value={textValue(value)}
          onChange={onChange}
          htmlName={field.key}
          width="100%"
          {...optionality}
        />
      )
    case 'number':
      return (
        <NumberInput
          label={field.label}
          description={field.description}
          value={numberValue(value)}
          onChange={(next) => onChange(next ?? undefined)}
          htmlName={field.key}
          hasClear
          width="100%"
          {...optionality}
        />
      )
    case 'date':
      return (
        <>
          <DateInput
            label={field.label}
            description={field.description}
            value={dateValue(value)}
            onChange={onChange}
            format="system_date"
            hasClear
            width="100%"
            {...optionality}
          />
          <input type="hidden" name={field.key} value={textValue(value)} />
        </>
      )
    case 'select':
      if (field.required) {
        return (
          <Selector
            label={field.label}
            description={field.description}
            options={field.options ?? []}
            value={textValue(value) || undefined}
            onChange={onChange}
            htmlName={field.key}
            width="100%"
            {...optionality}
          />
        )
      }
      return (
        <Selector
          label={field.label}
          description={field.description}
          options={field.options ?? []}
          value={textValue(value) || null}
          onChange={(next: string | null) =>
            onChange(next ?? undefined)
          }
          htmlName={field.key}
          hasClear
          width="100%"
          {...optionality}
        />
      )
    case 'boolean':
      return (
        <CheckboxInput
          label={field.label}
          description={field.description}
          value={booleanValue(value)}
          onChange={onChange}
          htmlName={field.key}
          width="100%"
          {...optionality}
        />
      )
    case 'time':
      return (
        <TimeInput
          label={field.label}
          description={field.description}
          value={timeValue(value)}
          onChange={(next) => onChange(next ?? undefined)}
          hourFormat="24h"
          hasClear
          width="100%"
          {...optionality}
        />
      )
    case 'datetime':
      return (
        <DateTimeInput
          label={field.label}
          description={field.description}
          value={localDateTime(value)}
          onChange={(next) =>
            onChange(next ? withLocalOffset(next) ?? next : undefined)
          }
          hourFormat="24h"
          hasClear
          width="100%"
          {...optionality}
        />
      )
    case 'color':
      return (
        <TextInput
          label={field.label}
          description={field.description ?? 'A hex color, such as #1a2b3c.'}
          placeholder="#1a2b3c"
          value={textValue(value)}
          onChange={onChange}
          htmlName={field.key}
          width="100%"
          {...optionality}
        />
      )
    case 'multi_select':
      return (
        <MultiSelector
          label={field.label}
          description={field.description}
          options={field.options ?? []}
          value={listValue(value)}
          onChange={onChange}
          triggerDisplay="labels"
          hasClear
          width="100%"
          {...optionality}
        />
      )
    case 'reference': {
      const options = referenceOptions(field, widgets, ownerId)
      if (field.multiple) {
        return (
          <MultiSelector
            label={field.label}
            description={field.description}
            options={options}
            value={listValue(value)}
            onChange={onChange}
            triggerDisplay="labels"
            hasSearch={options.length > 15}
            hasClear
            width="100%"
            {...optionality}
          />
        )
      }
      return (
        <Selector
          label={field.label}
          description={field.description}
          options={options}
          value={textValue(value) || null}
          onChange={(next: string | null) => onChange(next ?? undefined)}
          htmlName={field.key}
          hasSearch={options.length > 15}
          hasClear
          width="100%"
          {...optionality}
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
  const [error, setError] = useState<string>()
  const showToast = useToast()

  if (fields.length === 0) {
    return (
      <EmptyState
        isCompact
        headingLevel={3}
        title="No columns yet"
        description="Ask the agent to call bind_data and define this form's fields."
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

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const result = submitFormValues(
      widget.id,
      collectFormSubmission(fields, values, event.currentTarget),
    )
    if (!result.ok) {
      setError(result.message)
      return
    }
    setError(undefined)
    setValues(initialValues(fields))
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
        onSubmit={submit}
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
                setValues((current) => ({
                  ...current,
                  [field.key]: value,
                }))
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
          <Button
            label={widget.config.submitLabel}
            type="submit"
            variant="primary"
            width="100%"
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
