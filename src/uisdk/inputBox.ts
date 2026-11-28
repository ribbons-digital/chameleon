import { inputStatusBorderStyles, inputWrapperStyles } from '@astryxdesign/core/Field'
import * as stylex from '@stylexjs/stylex'
import type { CSSProperties } from 'react'
import { inputBoxSize } from './styles'

/** What decides the input box look: its size, and whether it is disabled or wrong. */
type BoxLook = { size?: 'sm' | 'md'; isDisabled?: boolean; error?: string }

/** The Astryx input box: class from `inputWrapperStyles`, size from tokens. */
export function boxProps(look: BoxLook, extra?: CSSProperties) {
  const box = stylex.props(
    inputWrapperStyles.base,
    look.isDisabled && inputWrapperStyles.disabled,
    look.error !== undefined && inputStatusBorderStyles.error,
  )
  return {
    className: box.className,
    style: { ...box.style, ...inputBoxSize(look.size ?? 'md'), ...extra },
  }
}

/**
 * The Astryx input box look for an input element that is its own box, such
 * as the input of an inline edit.
 */
export function inputBoxLook(
  size: 'sm' | 'md',
  extra?: CSSProperties,
): { className?: string; style: CSSProperties } {
  return boxProps({ size }, { ...INPUT_FONT, ...extra })
}

const INPUT_FONT: CSSProperties = {
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  lineHeight: 'var(--text-body-leading)',
  color: 'var(--color-text-primary)',
}

