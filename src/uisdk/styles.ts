import type { CSSProperties } from 'react'

/*
 * Inline styles for elements that UI SDK parts render themselves.
 * Tokens only (spec 2.6): Astryx stays the look, UI SDK the behavior.
 * These copy the Astryx input look where an Astryx input cannot be a part's
 * `render` element (see AGENTS.md, "UI SDK").
 */

/** The text inside an input, as in Astryx TextInput. */
export const INPUT_TEXT: CSSProperties = {
  display: 'block',
  flex: 1,
  minWidth: 0,
  width: '100%',
  borderWidth: 0,
  borderStyle: 'none',
  padding: 0,
  margin: 0,
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  lineHeight: 'var(--text-body-leading)',
  color: 'var(--color-text-primary)',
  backgroundColor: 'transparent',
  outlineStyle: 'none',
}

/** Size of the box around an input, as Astryx `size`. */
export function inputBoxSize(size: 'sm' | 'md'): CSSProperties {
  return {
    width: '100%',
    minHeight: size === 'sm' ? 'var(--size-element-sm)' : 'var(--size-element-md)',
  }
}

/** A button that only hosts content, so it draws nothing of its own. */
export const BARE_BUTTON: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--spacing-2)',
  margin: 0,
  padding: 0,
  borderStyle: 'none',
  backgroundColor: 'transparent',
  color: 'inherit',
  font: 'inherit',
  textAlign: 'start',
  cursor: 'pointer',
}

/** A popup list or calendar, as Astryx menus. */
export const POPUP: CSSProperties = {
  margin: 0,
  padding: 'var(--spacing-1)',
  minWidth: 'var(--anchor-width)',
  maxHeight: 'var(--available-height)',
  overflowY: 'auto',
  boxSizing: 'border-box',
  borderWidth: 'var(--border-width)',
  borderStyle: 'solid',
  borderColor: 'var(--color-border)',
  borderRadius: 'var(--radius-container)',
  backgroundColor: 'var(--color-background-popover)',
  boxShadow: 'var(--shadow-med)',
  color: 'var(--color-text-primary)',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  lineHeight: 'var(--text-body-leading)',
}

/** One choice in a popup list. */
export function popupItem(state: {
  highlighted?: boolean
  selected?: boolean
  disabled?: boolean
}): CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 'var(--spacing-2)',
    paddingBlock: 'var(--spacing-1)',
    paddingInline: 'var(--spacing-2)',
    borderRadius: 'var(--radius-inner)',
    cursor: state.disabled ? 'default' : 'pointer',
    opacity: state.disabled ? 0.5 : 1,
    fontWeight: state.selected ? 'var(--font-weight-semibold)' : undefined,
    backgroundColor: state.highlighted ? 'var(--color-overlay-hover)' : 'transparent',
    outlineStyle: 'none',
  }
}

/** A day in a calendar popup. */
export function calendarDay(state: {
  selected?: boolean
  today?: boolean
  outside?: boolean
  disabled?: boolean
  focused?: boolean
}): CSSProperties {
  return {
    width: 'var(--size-element-md)',
    height: 'var(--size-element-md)',
    padding: 0,
    borderStyle: 'none',
    borderRadius: 'var(--radius-inner)',
    font: 'inherit',
    cursor: state.disabled ? 'default' : 'pointer',
    color: state.selected
      ? 'var(--color-on-accent)'
      : state.outside
        ? 'var(--color-text-secondary)'
        : 'var(--color-text-primary)',
    backgroundColor: state.selected ? 'var(--color-accent)' : 'transparent',
    fontWeight: state.today ? 'var(--font-weight-bold)' : undefined,
    opacity: state.disabled ? 0.5 : 1,
  }
}
