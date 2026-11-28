import { Button as AstryxButton } from '@astryxdesign/core/Button'
import { HStack } from '@astryxdesign/core/HStack'
import { Icon } from '@astryxdesign/core/Icon'
import { RadioIndicator as AstryxRadioIndicator } from '@astryxdesign/core/Indicator'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
} from '@ui-sdk/react/autocomplete'
import {
  ColorPicker,
  ColorPickerArea,
  ColorPickerAreaThumb,
  ColorPickerInput,
  ColorPickerSlider,
  ColorPickerSliderThumb,
  ColorPickerSwatch,
} from '@ui-sdk/react/color-picker'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
} from '@ui-sdk/react/combobox'
import { Input } from '@ui-sdk/react/input'
import { Radio, RadioGroup } from '@ui-sdk/react/radio'
import { Rating, RatingItem } from '@ui-sdk/react/rating'
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  SliderValue,
} from '@ui-sdk/react/slider'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { Textarea } from '@ui-sdk/react/textarea'
import { Toggle } from '@ui-sdk/react/toggle'
import { useState, type CSSProperties } from 'react'
import type { Actor } from '../model/types'
import { AgentButton } from './AgentButton'
import { FieldFrame, type Choice, type FieldLook } from './fields'
import { boxProps } from './inputBox'
import { actorFromSource } from './source'
import { useIds } from './useIds'
import { INPUT_TEXT, POPUP, popupItem } from './styles'

/*
 * The input controls of composed views that the built-in widgets do not
 * already have. Each is a UI SDK part for the behavior, inside Astryx
 * `Field` for the label, with the Astryx look drawn from tokens. Every one
 * reports who changed it: `agent` for an `act` step, else `human`.
 */

type OnChange<T> = (value: T, actor: Actor) => void

export function TextAreaField({
  value,
  onValueChange,
  placeholder,
  ...look
}: FieldLook & { value: string; onValueChange: OnChange<string>; placeholder?: string }) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <Textarea
        id={inputId}
        aria-labelledby={labelId}
        value={value}
        placeholder={placeholder}
        autoResize
        disabled={look.isDisabled}
        required={look.isRequired}
        aria-invalid={look.error ? true : undefined}
        onValueChange={(next, details) => onValueChange(next, actorFromSource(details.source))}
        {...boxProps(look, TEXTAREA)}
      />
    </FieldFrame>
  )
}

// The textarea is its own input box, so it keeps the box's border,
// background, and focus ring; it takes only the text style.
const TEXTAREA: CSSProperties = {
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  lineHeight: 'var(--text-body-leading)',
  color: 'var(--color-text-primary)',
  display: 'block',
  width: '100%',
  minHeight: 'calc(var(--size-element-md) * 2)',
  paddingBlock: 'var(--spacing-1-5)',
  paddingInline: 'var(--spacing-2)',
  resize: 'vertical',
  boxSizing: 'border-box',
}

export function SliderField({
  value,
  onValueChange,
  min,
  max,
  step,
  ...look
}: FieldLook & {
  value: number | undefined
  onValueChange: OnChange<number | undefined>
  min: number
  max: number
  step: number
}) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <Slider
        value={value ?? min}
        min={min}
        max={max}
        step={step}
        disabled={look.isDisabled}
        aria-labelledby={labelId}
        onValueChange={(next, details) =>
          onValueChange(typeof next === 'number' ? next : next[0], actorFromSource(details.source))
        }
        style={SLIDER}
      >
        <SliderControl style={SLIDER_CONTROL}>
          <SliderTrack style={SLIDER_TRACK}>
            <SliderIndicator style={SLIDER_FILL} />
            <SliderThumb aria-labelledby={labelId} style={SLIDER_THUMB} />
          </SliderTrack>
        </SliderControl>
        <SliderValue style={SLIDER_VALUE}>
          {(state: { text?: string }) => (value === undefined ? 'Not set' : state.text)}
        </SliderValue>
      </Slider>
    </FieldFrame>
  )
}

const SLIDER: CSSProperties = { display: 'flex', alignItems: 'center', gap: 'var(--spacing-3)', width: '100%' }
const SLIDER_CONTROL: CSSProperties = {
  flex: 1,
  display: 'flex',
  alignItems: 'center',
  minHeight: 'var(--size-element-md)',
  // Room for half the thumb at each end, so the widget edge does not clip it.
  paddingInline: 'var(--spacing-2)',
  cursor: 'pointer',
  touchAction: 'none',
}
const SLIDER_TRACK: CSSProperties = {
  position: 'relative',
  width: '100%',
  height: 'var(--spacing-1)',
  borderRadius: 'var(--radius-full)',
  backgroundColor: 'var(--color-border)',
}
const SLIDER_FILL: CSSProperties = {
  position: 'absolute',
  height: '100%',
  borderRadius: 'var(--radius-full)',
  backgroundColor: 'var(--color-accent)',
}
const SLIDER_THUMB: CSSProperties = {
  position: 'absolute',
  top: '50%',
  width: 'var(--spacing-4)',
  height: 'var(--spacing-4)',
  translate: '-50% -50%',
  borderRadius: 'var(--radius-full)',
  backgroundColor: 'var(--color-background-surface)',
  borderWidth: 'var(--border-width-thick, var(--border-width))',
  borderStyle: 'solid',
  borderColor: 'var(--color-accent)',
  boxShadow: 'var(--shadow-low)',
}
const SLIDER_VALUE: CSSProperties = {
  minWidth: 'var(--size-element-md)',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  textAlign: 'end',
  fontVariantNumeric: 'tabular-nums',
  color: 'var(--color-text-primary)',
}

export function RatingField({
  value,
  onValueChange,
  max,
  ...look
}: FieldLook & { value: number | undefined; onValueChange: OnChange<number | undefined>; max: number }) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <Rating
        aria-labelledby={labelId}
        value={value ?? null}
        max={max}
        deselectable
        disabled={look.isDisabled}
        onValueChange={(next, details) =>
          onValueChange(next ?? undefined, actorFromSource(details.source))
        }
        style={RATING}
      >
        <RatingItem style={STAR}>
          {(state: { fill?: number; highlighted?: boolean }) => (
            <span
              aria-hidden="true"
              style={{
                color:
                  (state.fill ?? 0) > 0 || state.highlighted
                    ? 'var(--color-accent)'
                    : 'var(--color-border-emphasized)',
              }}
            >
              ★
            </span>
          )}
        </RatingItem>
      </Rating>
    </FieldFrame>
  )
}

const RATING: CSSProperties = { display: 'inline-flex', gap: 'var(--spacing-1)', fontSize: 'var(--text-heading-size, 1.5em)' }
const STAR: CSSProperties = {
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 'var(--size-element-md)',
  height: 'var(--size-element-md)',
  borderRadius: 'var(--radius-inner)',
  cursor: 'pointer',
  lineHeight: 1,
}

/** A yes or no value shown as an on and off switch. */
export function SwitchField({
  value,
  onValueChange,
  ...look
}: FieldLook & { value: boolean; onValueChange: OnChange<boolean> }) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <Switch
        id={inputId}
        aria-labelledby={labelId}
        checked={value}
        disabled={look.isDisabled}
        onCheckedChange={(next, details) => onValueChange(next === true, actorFromSource(details.source))}
        style={(state: { checked?: boolean }) => ({
          ...SWITCH,
          backgroundColor: state.checked ? 'var(--color-accent)' : 'var(--color-border-emphasized)',
        })}
      >
        <SwitchThumb
          style={(state: { checked?: boolean }) => ({
            ...SWITCH_THUMB,
            translate: state.checked ? 'calc(var(--size-element-sm) * 0.75) 0' : '0 0',
          })}
        />
      </Switch>
    </FieldFrame>
  )
}

const SWITCH: CSSProperties = {
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
  flexShrink: 0,
  width: 'calc(var(--size-element-sm) * 1.75)',
  height: 'var(--size-element-sm)',
  padding: 'var(--spacing-0-5)',
  boxSizing: 'border-box',
  borderStyle: 'none',
  borderRadius: 'var(--radius-full)',
  cursor: 'pointer',
  transitionProperty: 'background-color',
  transitionDuration: 'var(--duration-fast, 120ms)',
}
const SWITCH_THUMB: CSSProperties = {
  display: 'block',
  width: 'calc(var(--size-element-sm) - var(--spacing-1))',
  height: 'calc(var(--size-element-sm) - var(--spacing-1))',
  borderRadius: 'var(--radius-full)',
  backgroundColor: 'var(--color-background-surface)',
  boxShadow: 'var(--shadow-low)',
  transitionProperty: 'translate',
  transitionDuration: 'var(--duration-fast, 120ms)',
}

/**
 * A yes or no value as a button that stays pressed. Astryx `Button`
 * forwards props and its ref, so it can draw the UI SDK Toggle.
 */
export function ToggleField({
  value,
  onValueChange,
  label,
  isDisabled,
}: { label: string; isDisabled?: boolean; value: boolean; onValueChange: OnChange<boolean> }) {
  return (
    <Toggle
      pressed={value}
      disabled={isDisabled}
      onPressedChange={(next, details) => onValueChange(next === true, actorFromSource(details.source))}
      render={
        <AstryxButton
          label={label}
          variant={value ? 'primary' : 'secondary'}
          icon={value ? <Icon icon="check" size="sm" /> : undefined}
          isDisabled={isDisabled}
        />
      }
    />
  )
}

/** One choice from a short list, all choices visible. */
export function RadioField({
  value,
  onValueChange,
  choices,
  ...look
}: FieldLook & { choices: Choice[]; value: string | undefined; onValueChange: OnChange<string | undefined> }) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <RadioGroup
        aria-labelledby={labelId}
        value={value ?? null}
        disabled={look.isDisabled}
        required={look.isRequired}
        onValueChange={(next, details) =>
          onValueChange(typeof next === 'string' && next !== '' ? next : undefined, actorFromSource(details.source))
        }
        style={RADIO_GROUP}
      >
        {choices.map((choice) => (
          <Radio key={choice.value} value={choice.value} style={RADIO}>
            {(state: { checked?: boolean }) => (
              <>
                <AstryxRadioIndicator state={state.checked ? 'checked' : 'unchecked'} size="md" />
                <span style={RADIO_LABEL}>{choice.label}</span>
              </>
            )}
          </Radio>
        ))}
      </RadioGroup>
    </FieldFrame>
  )
}

const RADIO_GROUP: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--spacing-1)' }
const RADIO: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--spacing-2)',
  minHeight: 'var(--size-element-sm)',
  margin: 0,
  padding: 0,
  borderStyle: 'none',
  backgroundColor: 'transparent',
  color: 'inherit',
  font: 'inherit',
  textAlign: 'start',
  cursor: 'pointer',
  borderRadius: 'var(--radius-inner)',
}
const RADIO_LABEL: CSSProperties = {
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  color: 'var(--color-text-primary)',
}

/** One choice from up to five, as a row of buttons. */
export function SegmentedField({
  value,
  onValueChange,
  choices,
  ...look
}: FieldLook & { choices: Choice[]; value: string | undefined; onValueChange: OnChange<string | undefined> }) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <SegmentedControl
        aria-labelledby={labelId}
        value={value ?? null}
        disabled={look.isDisabled}
        onValueChange={(next, details) =>
          onValueChange(typeof next === 'string' && next !== '' ? next : undefined, actorFromSource(details.source))
        }
        style={SEGMENTED}
      >
        {choices.map((choice) => (
          <SegmentedControlItem
            key={choice.value}
            value={choice.value}
            style={(state: { checked?: boolean }) => ({
              ...SEGMENT,
              backgroundColor: state.checked ? 'var(--color-background-surface)' : 'transparent',
              boxShadow: state.checked ? 'var(--shadow-low)' : 'none',
              fontWeight: state.checked ? 'var(--font-weight-semibold)' : 'var(--font-weight-normal)',
            })}
          >
            {choice.label}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
    </FieldFrame>
  )
}

const SEGMENTED: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 'var(--spacing-0-5)',
  padding: 'var(--spacing-0-5)',
  borderRadius: 'var(--radius-container)',
  backgroundColor: 'var(--color-background-muted)',
  width: 'fit-content',
  maxWidth: '100%',
}
const SEGMENT: CSSProperties = {
  minHeight: 'var(--size-element-sm)',
  paddingInline: 'var(--spacing-3)',
  borderStyle: 'none',
  borderRadius: 'var(--radius-inner)',
  color: 'var(--color-text-primary)',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  cursor: 'pointer',
}

/** Search a list, then pick one choice or several. */
export function ComboboxField({
  choices,
  placeholder = 'Search...',
  ...look
}: FieldLook & { choices: Choice[]; placeholder?: string } & (
    | { multiple?: false; value: string | undefined; onValueChange: OnChange<string | undefined> }
    | { multiple: true; value: string[]; onValueChange: OnChange<string[]> }
  )) {
  const { inputId, labelId } = useIds()
  const multiple = look.multiple === true
  const chosen = multiple
    ? choices.filter((choice) => (look.value as string[]).includes(choice.value))
    : []
  const list = (
    <ComboboxContent style={POPUP}>
      <ComboboxList>
        {choices.map((choice) => (
          <ComboboxItem key={choice.value} value={choice.value} style={popupItem}>
            {choice.label}
            <ComboboxItemIndicator>
              <Icon icon="check" size="sm" />
            </ComboboxItemIndicator>
          </ComboboxItem>
        ))}
      </ComboboxList>
      <ComboboxEmpty style={EMPTY}>No matches</ComboboxEmpty>
    </ComboboxContent>
  )
  const input = (
    <span {...boxProps(look, BOX_ROW)}>
      <Icon icon="search" size="sm" color="secondary" />
      <ComboboxInput id={inputId} aria-labelledby={labelId} placeholder={placeholder} style={INPUT_TEXT} />
    </span>
  )
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <VStack gap={1} width="100%">
        {multiple ? (
          <Combobox
            items={choices}
            multiple
            value={look.value as string[]}
            disabled={look.isDisabled}
            onValueChange={(next, details) =>
              (look.onValueChange as OnChange<string[]>)(
                Array.isArray(next) ? next.map(String) : [],
                actorFromSource(details.source),
              )
            }
          >
            {input}
            {list}
          </Combobox>
        ) : (
          <Combobox
            items={choices}
            value={(look.value as string | undefined) ?? null}
            disabled={look.isDisabled}
            onValueChange={(next, details) =>
              (look.onValueChange as OnChange<string | undefined>)(
                typeof next === 'string' && next !== '' ? next : undefined,
                actorFromSource(details.source),
              )
            }
          >
            {input}
            {list}
          </Combobox>
        )}
        {multiple && (
          <Text size="sm" color="secondary">
            {chosen.length === 0 ? 'Nothing chosen yet' : `Chosen: ${chosen.map((choice) => choice.label).join(', ')}`}
          </Text>
        )}
      </VStack>
    </FieldFrame>
  )
}

const BOX_ROW: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--spacing-2)',
  paddingInline: 'var(--spacing-2)',
}
const EMPTY: CSSProperties = {
  paddingBlock: 'var(--spacing-1)',
  paddingInline: 'var(--spacing-2)',
  color: 'var(--color-text-secondary)',
}

/** Free text that suggests values already entered. */
export function AutocompleteField({
  value,
  onValueChange,
  suggestions,
  placeholder,
  ...look
}: FieldLook & {
  value: string
  onValueChange: OnChange<string>
  suggestions: string[]
  placeholder?: string
}) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <Autocomplete
        items={suggestions}
        value={value}
        disabled={look.isDisabled}
        onValueChange={(next, details) => onValueChange(next, actorFromSource(details.source))}
      >
        <span {...boxProps(look, BOX_ROW)}>
          <AutocompleteInput
            id={inputId}
            aria-labelledby={labelId}
            placeholder={placeholder}
            style={INPUT_TEXT}
          />
        </span>
        <AutocompleteContent style={POPUP}>
          <AutocompleteList>
            {suggestions.map((suggestion) => (
              <AutocompleteItem key={suggestion} value={suggestion} style={popupItem}>
                {suggestion}
              </AutocompleteItem>
            ))}
          </AutocompleteList>
        </AutocompleteContent>
      </Autocomplete>
    </FieldFrame>
  )
}

/** A hex color, picked from an area and a hue slider, or typed. */
export function ColorField({
  value,
  onValueChange,
  ...look
}: FieldLook & { value: string | undefined; onValueChange: OnChange<string | undefined> }) {
  const { inputId, labelId } = useIds()
  if (value === undefined) {
    // Unset shows no color at all, so the agent and people see the same
    // empty value that a submit saves.
    return <UnsetColor look={look} inputId={inputId} labelId={labelId} onValueChange={onValueChange} />
  }
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <ColorPicker
        aria-labelledby={labelId}
        value={value}
        format="hex"
        disabled={look.isDisabled}
        onValueChange={(next, details) => onValueChange(next, actorFromSource(details.source))}
        style={COLOR}
      >
        <ColorPickerArea style={COLOR_AREA}>
          <ColorPickerAreaThumb aria-label={`${look.label} shade`} style={COLOR_THUMB} />
        </ColorPickerArea>
        <ColorPickerSlider channel="hue" style={COLOR_SLIDER}>
          <ColorPickerSliderThumb aria-label={`${look.label} hue`} style={COLOR_SLIDER_THUMB} />
        </ColorPickerSlider>
        <HStack gap={2} vAlign="center" width="100%">
          <ColorPickerSwatch style={COLOR_SWATCH} />
          <span {...boxProps(look, BOX_ROW)}>
            <ColorPickerInput id={inputId} aria-label={`${look.label} hex code`} style={INPUT_TEXT} />
          </span>
          <AgentButton
            label="Clear"
            name={`Clear ${look.label}`}
            variant="ghost"
            size="sm"
            isDisabled={look.isDisabled}
            onPress={(actor) => onValueChange(undefined, actor)}
          />
        </HStack>
      </ColorPicker>
    </FieldFrame>
  )
}

/**
 * An unset color: an empty hex code box and a Choose a color button. The
 * typed text lives here, so it starts empty each time the color is unset.
 */
function UnsetColor({
  look,
  inputId,
  labelId,
  onValueChange,
}: {
  look: FieldLook
  inputId: string
  labelId: string
  onValueChange: OnChange<string | undefined>
}) {
  const [typed, setTyped] = useState('')
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <VStack gap={2} width="100%">
        <span {...boxProps(look, BOX_ROW)}>
          <Input
            id={inputId}
            aria-label={`${look.label} hex code`}
            placeholder="#RRGGBB"
            value={typed}
            disabled={look.isDisabled}
            style={INPUT_TEXT}
            onValueChange={(next, details) => {
              setTyped(next)
              const hex = wholeHex(next)
              if (hex) onValueChange(hex, actorFromSource(details.source))
            }}
          />
        </span>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <AgentButton
            label="Choose a color"
            name={`Choose a color for ${look.label}`}
            variant="secondary"
            size="sm"
            isDisabled={look.isDisabled}
            onPress={(actor) => onValueChange(UNSET_START, actor)}
          />
          <Text size="sm" color="secondary">
            Not set yet.
          </Text>
        </HStack>
      </VStack>
    </FieldFrame>
  )
}

/** A whole hex color such as `#3366cc` or `3366CC`, as `#3366cc`; else undefined. */
function wholeHex(text: string): string | undefined {
  const match = /^#?([0-9a-f]{6})$/i.exec(text.trim())
  return match ? `#${match[1].toLowerCase()}` : undefined
}

/** Where the picker starts when a person presses Choose a color. */
const UNSET_START = '#3366cc'

const COLOR: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--spacing-3)', width: '100%' }
// The margins leave room for half a thumb at each edge, so it is not clipped.
const COLOR_AREA: CSSProperties = {
  position: 'relative',
  marginInline: 'var(--spacing-2)',
  height: 'calc(var(--size-element-md) * 3)',
  borderRadius: 'var(--radius-inner)',
  background: 'var(--color-area-background)',
  touchAction: 'none',
}
const COLOR_SLIDER: CSSProperties = {
  position: 'relative',
  marginInline: 'var(--spacing-2)',
  height: 'var(--spacing-3)',
  borderRadius: 'var(--radius-full)',
  background: 'var(--color-slider-background)',
  touchAction: 'none',
}
const COLOR_THUMB: CSSProperties = {
  position: 'absolute',
  width: 'var(--spacing-4)',
  height: 'var(--spacing-4)',
  translate: '-50% -50%',
  borderRadius: 'var(--radius-full)',
  borderWidth: 'var(--border-width-thick, var(--border-width))',
  borderStyle: 'solid',
  borderColor: 'var(--color-background-surface)',
  boxShadow: 'var(--shadow-med)',
  background: 'var(--color-picker-color)',
}
const COLOR_SLIDER_THUMB: CSSProperties = { ...COLOR_THUMB, top: '50%' }
const COLOR_SWATCH: CSSProperties = {
  flexShrink: 0,
  width: 'var(--size-element-md)',
  height: 'var(--size-element-md)',
  borderRadius: 'var(--radius-inner)',
  borderWidth: 'var(--border-width)',
  borderStyle: 'solid',
  borderColor: 'var(--color-border)',
  background: 'var(--color-picker-color)',
}
