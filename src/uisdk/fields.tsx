import { Field } from '@astryxdesign/core/Field'
import { HStack } from '@astryxdesign/core/HStack'
import { Icon } from '@astryxdesign/core/Icon'
import {
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
  DatePicker,
  DatePickerContent,
  DatePickerInput,
  DatePickerTrigger,
} from '@ui-sdk/react/date-picker'
import { Input } from '@ui-sdk/react/input'
import { NumberInput, NumberInputControl, NumberInputGroup } from '@ui-sdk/react/number-input'
import {
  createSelectController,
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { TimeInput, TimeInputSegment, type TimeInputSegmentData } from '@ui-sdk/react/time-input'
import { useEffect, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import type { Actor } from '../model/types'
import { actorFromSource } from './source'
import { useIds } from './useIds'
import { boxProps } from './inputBox'
import { BARE_BUTTON, calendarDay, INPUT_TEXT, POPUP, popupItem } from './styles'

/*
 * Form controls: UI SDK parts for the behavior, Astryx for the look.
 *
 * Astryx TextInput, NumberInput, Selector, DateInput, TimeInput and TextArea
 * cannot be a part's `render` element: each puts its ref on an inner element
 * and its class and style on an outer one, and overrides change and ARIA
 * props after the ones passed in. So each UI SDK part renders its own
 * element, inside Astryx `Field` (label, description, status message) and
 * the Astryx input box style (`inputWrapperStyles`).
 */

export type FieldLook = {
  label: string
  description?: string
  isLabelHidden?: boolean
  isRequired?: boolean
  isOptional?: boolean
  isDisabled?: boolean
  size?: 'sm' | 'md'
  /** An error shows a red border and the message under the field. */
  error?: string
}

/** Runs with the new value and who asked: `agent` for an `act` step, else `human`. */
type OnChange<T> = (value: T, actor: Actor) => void

export function FieldFrame({
  look,
  inputId,
  labelId,
  children,
}: {
  look: FieldLook
  inputId: string
  labelId: string
  children: ReactNode
}) {
  // The controls are named by `labelId`, which holds only the label text.
  // Astryx adds the visible "Required" mark inside its label element, and a
  // name read from that element would end with "Required".
  const name = <span id={labelId}>{look.label}</span>
  return (
    <Field
      label={name as unknown as string}
      isLabelHidden={look.isLabelHidden}
      description={look.description}
      inputID={inputId}
      labelID={`${labelId}-label`}
      isRequired={look.isRequired}
      isOptional={look.isOptional}
      isDisabled={look.isDisabled}
      status={look.error ? { type: 'error', message: look.error } : undefined}
      width="100%"
    >
      {children}
    </Field>
  )
}

export function TextField({
  value,
  onValueChange,
  placeholder,
  onEnter,
  name,
  ...look
}: FieldLook & {
  value: string
  onValueChange: OnChange<string>
  placeholder?: string
  /** Runs when the person presses Enter in the field. */
  onEnter?: () => void
  name?: string
}) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <span {...boxProps(look)}>
        <Input
          id={inputId}
          aria-labelledby={labelId}
          name={name}
          value={value}
          placeholder={placeholder}
          disabled={look.isDisabled}
          required={look.isRequired}
          aria-invalid={look.error ? true : undefined}
          style={INPUT_TEXT}
          onValueChange={(next, details) =>
            onValueChange(next, actorFromSource(details.source))
          }
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === 'Enter' && onEnter) {
              event.preventDefault()
              onEnter()
            }
          }}
        />
      </span>
    </FieldFrame>
  )
}

export function NumberField({
  value,
  onValueChange,
  name,
  ...look
}: FieldLook & {
  value: number | undefined
  onValueChange: OnChange<number | undefined>
  name?: string
}) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <NumberInput
        value={value ?? null}
        name={name}
        disabled={look.isDisabled}
        required={look.isRequired}
        onValueChange={(next, details) =>
          onValueChange(next ?? undefined, actorFromSource(details.source))
        }
      >
        <NumberInputGroup {...boxProps(look)}>
          <NumberInputControl
            id={inputId}
            aria-labelledby={labelId}
            style={INPUT_TEXT}
          />
        </NumberInputGroup>
      </NumberInput>
    </FieldFrame>
  )
}

export type Choice = { value: string; label: string }

export function SelectField({
  choices,
  value,
  onValueChange,
  placeholder = 'Select...',
  isDefaultOpen = false,
  onOpenChange,
  ...look
}: FieldLook & {
  choices: Choice[]
  placeholder?: string
  /** Opens the list and focuses the field when it first shows, as in a table cell. */
  isDefaultOpen?: boolean
  /** Runs when the list opens or closes. */
  onOpenChange?: (open: boolean) => void
} & (
    | { multiple?: false; value: string | undefined; onValueChange: OnChange<string | undefined> }
    | { multiple: true; value: string[]; onValueChange: OnChange<string[]> }
  )) {
  const { inputId, labelId } = useIds()
  const multiple = 'multiple' in look && look.multiple === true
  // Opened through a controller, not `defaultOpen`, so the current choice
  // gets the highlight and the arrow keys move on from it.
  const [controller] = useState(() => (isDefaultOpen ? createSelectController() : undefined))
  useEffect(() => {
    controller?.setOpen(true)
  }, [controller])
  const parts = (
    <>
      <SelectTrigger
        id={inputId}
        aria-labelledby={labelId}
        autoFocus={isDefaultOpen}
        {...boxProps(look, TRIGGER)}
      >
        <SelectValue
          style={(state: { placeholder?: boolean }) => ({
            ...INPUT_TEXT,
            textAlign: 'start',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            color: state.placeholder
              ? 'var(--color-text-secondary)'
              : 'var(--color-text-primary)',
          })}
        />
        <Icon icon="chevronDown" size="sm" color="secondary" />
      </SelectTrigger>
      <SelectContent style={POPUP}>
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value} style={popupItem}>
            {choice.label}
            <SelectItemIndicator>
              <Icon icon="check" size="sm" />
            </SelectItemIndicator>
          </SelectItem>
        ))}
      </SelectContent>
    </>
  )
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      {multiple ? (
        <Select
          items={choices}
          multiple
          value={value as string[]}
          placeholder={placeholder}
          controller={controller}
          virtualFocus={isDefaultOpen}
          onOpenChange={onOpenChange}
          disabled={look.isDisabled}
          required={look.isRequired}
          onValueChange={(next, details) =>
            (onValueChange as OnChange<string[]>)(
              Array.isArray(next) ? next.map(String) : [],
              actorFromSource(details.source),
            )
          }
        >
          {parts}
        </Select>
      ) : (
        <Select
          items={choices}
          // No value means the "None" choice, when the list has one.
          value={(value as string | undefined) ?? (choices.some((choice) => choice.value === '') ? '' : null)}
          placeholder={placeholder}
          controller={controller}
          virtualFocus={isDefaultOpen}
          onOpenChange={onOpenChange}
          disabled={look.isDisabled}
          required={look.isRequired}
          onValueChange={(next, details) =>
            (onValueChange as OnChange<string | undefined>)(
              typeof next === 'string' && next !== '' ? next : undefined,
              actorFromSource(details.source),
            )
          }
        >
          {parts}
        </Select>
      )}
    </FieldFrame>
  )
}

// The trigger is its own input box, so it keeps the box's border and background.
const TRIGGER: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--spacing-2)',
  justifyContent: 'space-between',
  paddingInline: 'var(--spacing-2)',
  font: 'inherit',
  color: 'inherit',
  textAlign: 'start',
  cursor: 'pointer',
}

export function DateField({
  value,
  onValueChange,
  name,
  ...look
}: FieldLook & {
  value: string | undefined
  onValueChange: OnChange<string | undefined>
  name?: string
}) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <DatePicker
        value={value ?? null}
        name={name}
        disabled={look.isDisabled}
        required={look.isRequired}
        onValueChange={(next, details) =>
          onValueChange(
            typeof next === 'string' ? next : undefined,
            actorFromSource(details.source),
          )
        }
      >
        <span {...boxProps(look)}>
          <DatePickerTrigger aria-label={`Open calendar for ${look.label}`} style={BARE_BUTTON}>
            <Icon icon="calendar" size="sm" color="secondary" />
          </DatePickerTrigger>
          <DatePickerInput
            id={inputId}
            aria-labelledby={labelId}
            placeholder="Select a date"
            style={INPUT_TEXT}
          />
        </span>
        <DatePickerContent style={POPUP}>
          <HStack hAlign="between" vAlign="center" gap={2}>
            <CalendarPrevious aria-label="Previous month" style={NAV_BUTTON}>
              <Icon icon="chevronLeft" size="sm" />
            </CalendarPrevious>
            <CalendarHeading style={HEADING} />
            <CalendarNext aria-label="Next month" style={NAV_BUTTON}>
              <Icon icon="chevronRight" size="sm" />
            </CalendarNext>
          </HStack>
          <CalendarGrid style={GRID}>
            <CalendarWeekdays>
              {(index: number) => <CalendarWeekday index={index} style={WEEKDAY} />}
            </CalendarWeekdays>
            <CalendarWeeks>
              {(cell: { date: string }) => (
                <CalendarDay value={cell.date} style={calendarDay} />
              )}
            </CalendarWeeks>
          </CalendarGrid>
        </DatePickerContent>
      </DatePicker>
    </FieldFrame>
  )
}

const NAV_BUTTON: CSSProperties = {
  ...BARE_BUTTON,
  justifyContent: 'center',
  width: 'var(--size-element-md)',
  height: 'var(--size-element-md)',
  borderRadius: 'var(--radius-inner)',
}

const HEADING: CSSProperties = {
  fontWeight: 'var(--font-weight-semibold)',
}

const GRID: CSSProperties = {
  borderCollapse: 'collapse',
  marginBlockStart: 'var(--spacing-1)',
}

const WEEKDAY: CSSProperties = {
  fontSize: 'var(--text-supporting-size)',
  fontWeight: 'var(--font-weight-normal)',
  color: 'var(--color-text-secondary)',
  paddingBlock: 'var(--spacing-1)',
}

export function TimeField({
  value,
  onValueChange,
  name,
  ...look
}: FieldLook & {
  value: string | undefined
  onValueChange: OnChange<string | undefined>
  name?: string
}) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <TimeInput
        id={inputId}
        aria-labelledby={labelId}
        value={value ?? null}
        name={name}
        hourCycle={24}
        disabled={look.isDisabled}
        required={look.isRequired}
        onValueChange={(next, details) =>
          onValueChange(next ?? undefined, actorFromSource(details.source))
        }
        {...boxProps(look, TIME_TEXT)}
      >
        {({ segments }: { segments: TimeInputSegmentData[] }) =>
          segments.map((segment) => (
            <TimeInputSegment
              key={segment.key}
              segment={segment}
              style={segment.editable ? TIME_SEGMENT : TIME_LITERAL}
            />
          ))
        }
      </TimeInput>
    </FieldFrame>
  )
}

/*
 * Each part of a time (hours, minutes) is a native input. Without a style
 * the browser draws it with its own box, which shows as a gray box in dark
 * mode. These draw it as plain text inside the Astryx input box.
 */
const TIME_SEGMENT: CSSProperties = {
  width: 'calc(2ch + var(--spacing-1))',
  margin: 0,
  paddingBlock: 0,
  paddingInline: 'var(--spacing-0-5)',
  borderWidth: 0,
  borderStyle: 'none',
  borderRadius: 'var(--radius-inner)',
  backgroundColor: 'transparent',
  color: 'inherit',
  font: 'inherit',
  fontVariantNumeric: 'tabular-nums',
  textAlign: 'center',
  caretColor: 'transparent',
}

const TIME_LITERAL: CSSProperties = {
  paddingInline: 'var(--spacing-0-5)',
  color: 'var(--color-text-secondary)',
  whiteSpace: 'pre',
}

const TIME_TEXT: CSSProperties = {
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  color: 'var(--color-text-primary)',
  gap: 0,
}

/**
 * A date and a time side by side, for one date-and-time value. The value is
 * local time as `yyyy-mm-ddTHH:mm`; a time without a date waits for the date.
 */
export function DateTimeField({
  value,
  onValueChange,
  ...look
}: FieldLook & {
  value: string | undefined
  onValueChange: OnChange<string | undefined>
}) {
  const [pendingTime, setPendingTime] = useState<string>()
  const date = value?.slice(0, 10)
  const time = value?.slice(11, 16) ?? pendingTime
  return (
    <HStack gap={2} vAlign="end" width="100%">
      <DateField
        {...look}
        value={date}
        onValueChange={(next, actor) =>
          onValueChange(next ? `${next}T${time ?? '00:00'}` : undefined, actor)
        }
      />
      <TimeField
        label={`${look.label} time`}
        isDisabled={look.isDisabled}
        size={look.size}
        value={time}
        onValueChange={(next, actor) => {
          setPendingTime(next)
          if (date) onValueChange(`${date}T${next ?? '00:00'}`, actor)
        }}
      />
    </HStack>
  )
}
