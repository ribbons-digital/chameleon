import { Button as AstryxButton, type ButtonProps } from '@astryxdesign/core/Button'
import { IconButton, type IconButtonProps } from '@astryxdesign/core/IconButton'
import { Button } from '@ui-sdk/react/button'
import type { MouseEvent } from 'react'
import type { Actor } from '../model/types'
import { actorFromSource } from './source'

type PressProps = {
  /** Runs with who pressed: `agent` for an `act` step, else `human`. */
  onPress: (actor: Actor, event: MouseEvent<HTMLElement>) => unknown
  /**
   * A sentence that says what the button does, for a button that needs a
   * person (a delete). The agent bridge refuses an `act` step on it.
   */
  confirm?: string
  isDisabled?: boolean
  type?: 'button' | 'submit'
  /** The name people with screen readers and the agent use, when the visible label repeats on the page. */
  name?: string
}

/**
 * A UI SDK Button drawn by Astryx `Button`.
 *
 * Astryx `Button` forwards its props and ref to its `<button>`, so it can be
 * the part's `render` element (checked in Stage 0). The agent sees the button
 * by its label and can `press` it.
 */
export function AgentButton({
  onPress,
  confirm,
  isDisabled = false,
  type = 'button',
  name,
  ...look
}: PressProps & Omit<ButtonProps, 'onClick' | 'isDisabled' | 'type' | 'ref'>) {
  return (
    <Button
      type={type}
      disabled={isDisabled}
      focusableWhenDisabled={look.tooltip !== undefined}
      data-agent-confirm={confirm}
      aria-label={name}
      onClick={(event, { source }) => onPress(actorFromSource(source), event)}
      render={<AstryxButton {...look} isDisabled={isDisabled} type={type} />}
    />
  )
}

/** An icon-only UI SDK Button drawn by Astryx `IconButton`, named by `label`. */
export function AgentIconButton({
  onPress,
  confirm,
  isDisabled = false,
  type = 'button',
  ...look
}: PressProps & Omit<IconButtonProps, 'onClick' | 'isDisabled' | 'type' | 'ref'>) {
  return (
    <Button
      type={type}
      disabled={isDisabled}
      focusableWhenDisabled={look.tooltip !== undefined}
      data-agent-confirm={confirm}
      onClick={(event, { source }) => onPress(actorFromSource(source), event)}
      render={<IconButton {...look} isDisabled={isDisabled} type={type} />}
    />
  )
}
