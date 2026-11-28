import {
  CheckboxIndicator,
  indicatorScope,
} from '@astryxdesign/core/Indicator'
import { useIndicatorFocusRing } from '@astryxdesign/core/hooks'
import * as stylex from '@stylexjs/stylex'
import { Checkbox } from '@ui-sdk/react/checkbox'
import { useRef, type CSSProperties } from 'react'
import type { Actor } from '../model/types'
import { actorFromSource } from './source'

/**
 * A UI SDK Checkbox with the Astryx checkbox look.
 *
 * Astryx `CheckboxInput` cannot be a UI SDK `render` element: it puts the
 * ref and extra props on an inner `<input>`, its class and style on an outer
 * `<div>`, and owns its own checked state. So the UI SDK part renders its
 * own `<button role="checkbox">`, and Astryx supplies the visual (its
 * checkbox indicator) and the focus ring drawn on it, the same pieces
 * `CheckboxInput` uses.
 *
 * `CheckboxInput` resolves the indicator through `useIndicator`, so a theme
 * could replace it. None of the seven installed themes does, so this uses
 * the default `CheckboxIndicator` directly.
 */
export function AgentCheckbox({
  label,
  checked,
  onCheckedChange,
  isDisabled = false,
  size = 'md',
  showLabel = false,
}: {
  /** The accessible name. The agent finds the control by it. */
  label: string
  checked: boolean
  /** Runs with the requested value and who asked for it. */
  onCheckedChange: (checked: boolean, actor: Actor) => void
  isDisabled?: boolean
  size?: 'sm' | 'md'
  /** Shows the label beside the box, inside the control, so a click on it toggles too. */
  showLabel?: boolean
}) {
  const indicatorRef = useRef<HTMLSpanElement>(null)
  const { focusProps } = useIndicatorFocusRing(indicatorRef, isDisabled)
  // The marker lets the Astryx indicator tint on hover of this button.
  const scope = stylex.props(!isDisabled && indicatorScope)

  return (
    <Checkbox
      aria-label={showLabel ? undefined : label}
      checked={checked}
      disabled={isDisabled}
      onCheckedChange={(next, details) => {
        onCheckedChange(next === true, actorFromSource(details.source))
      }}
      className={scope.className}
      style={{
        ...(isDisabled ? DISABLED_STYLE : BUTTON_STYLE),
        ...(showLabel ? WITH_LABEL_STYLE : undefined),
      }}
      {...focusProps}
    >
      <span ref={indicatorRef} style={INDICATOR_SLOT_STYLE}>
        <CheckboxIndicator
          state={checked ? 'checked' : 'unchecked'}
          size={size}
          isDisabled={isDisabled}
        />
      </span>
      {showLabel ? <span style={LABEL_STYLE}>{label}</span> : null}
    </Checkbox>
  )
}

// The button only hosts the indicator, so it draws nothing of its own.
const BUTTON_STYLE: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  margin: 0,
  padding: 0,
  borderStyle: 'none',
  backgroundColor: 'transparent',
  color: 'inherit',
  borderRadius: 'var(--radius-inner)',
  outlineStyle: 'none',
  cursor: 'pointer',
}

// With its label, the control sits at the start of its row, as Astryx CheckboxInput does.
const WITH_LABEL_STYLE: CSSProperties = { alignSelf: 'flex-start', justifyContent: 'flex-start' }

const LABEL_STYLE: CSSProperties = {
  marginInlineStart: 'var(--spacing-2)',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  lineHeight: 'var(--text-body-leading)',
  color: 'var(--color-text-primary)',
  textAlign: 'start',
}

const DISABLED_STYLE: CSSProperties = { ...BUTTON_STYLE, cursor: 'default' }

// Holds only the indicator, so the focus ring has one target (as in CheckboxInput).
const INDICATOR_SLOT_STYLE: CSSProperties = { display: 'contents' }
