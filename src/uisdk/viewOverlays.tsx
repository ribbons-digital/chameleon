import { Button as AstryxButton } from '@astryxdesign/core/Button'
import { HStack } from '@astryxdesign/core/HStack'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Text } from '@astryxdesign/core/Text'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog'
import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerDescription, DrawerTitle } from '@ui-sdk/react/drawer'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@ui-sdk/react/hover-card'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { Textarea } from '@ui-sdk/react/textarea'
import { Toast, ToastClose, ToastRegion, ToastTitle } from '@ui-sdk/react/toast'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuEmpty,
  TriggerMenuInput,
  TriggerMenuItem,
  TriggerMenuList,
  type TriggerMenuDataItem,
} from '@ui-sdk/react/trigger-menu'
import { Fragment, useState, type CSSProperties, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { FieldFrame, type FieldLook } from './fields'
import { boxProps } from './inputBox'
import { siteOf, viewToaster, type Mentionable } from './overlayParts'
import { INPUT_TEXT, POPUP, popupItem } from './styles'
import { useIds } from './useIds'

/*
 * Overlays of a composed view: dialog, drawer, popover, hover card,
 * tooltip, command search, toast, and the mention box. Each is a UI SDK
 * part, drawn with Astryx tokens.
 */

// ---------------------------------------------------------------- dialog and drawer

/**
 * A UI SDK Dialog, or a Drawer, that holds a draft or shows a row. It is
 * controlled: the view opens it, and closing it by any means calls
 * `onOpenChange(false)`. Focus goes back to `finalFocus` when it closes.
 */
export function ViewWindow({
  kind,
  side,
  open,
  onOpenChange,
  title,
  description,
  closeLabel,
  finalFocus,
  children,
}: {
  kind: 'dialog' | 'drawer'
  /** Where a drawer comes from: the end side on a wide screen, the bottom on a phone. */
  side: 'end' | 'bottom'
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  /** The text of the button that closes it without saving. */
  closeLabel: string
  finalFocus?: () => HTMLElement | null
  children: ReactNode
}) {
  const close = <AstryxButton label={closeLabel} variant="secondary" />
  const cross = <IconButton label={`Close ${title}`} icon={<Icon icon="close" size="sm" />} size="sm" variant="ghost" />
  if (kind === 'drawer') {
    return (
      <Drawer open={open} side={side} onOpenChange={(next) => onOpenChange(next)}>
        <DrawerBackdrop style={BACKDROP} />
        <DrawerContent style={side === 'end' ? DRAWER_END : DRAWER_BOTTOM} finalFocus={finalFocus}>
          <HStack gap={2} hAlign="between" vAlign="center" width="100%">
            <DrawerTitle style={TITLE}>{title}</DrawerTitle>
            <DrawerClose render={cross} />
          </HStack>
          {description && <DrawerDescription style={TEXT}>{description}</DrawerDescription>}
          {children}
          <HStack gap={2} hAlign="end" wrap="wrap">
            <DrawerClose render={close} />
          </HStack>
        </DrawerContent>
      </Drawer>
    )
  }
  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogBackdrop style={BACKDROP} />
      <DialogContent style={DIALOG} finalFocus={finalFocus}>
        <HStack gap={2} hAlign="between" vAlign="center" width="100%">
          <DialogTitle style={TITLE}>{title}</DialogTitle>
          <DialogClose render={cross} />
        </HStack>
        {description && <DialogDescription style={TEXT}>{description}</DialogDescription>}
        {children}
        <HStack gap={2} hAlign="end" wrap="wrap">
          <DialogClose render={close} />
        </HStack>
      </DialogContent>
    </Dialog>
  )
}

/** A row's fields as label and value pairs, for a view_row window or a popover. */
export function FieldList({ entries }: { entries: Array<{ label: string; value: string }> }) {
  return (
    <dl style={DL}>
      {entries.map((entry) => (
        <Fragment key={entry.label}>
          <dt style={DT}>{entry.label}</dt>
          <dd style={DD}>{entry.value.trim() === '' ? 'Not set' : entry.value}</dd>
        </Fragment>
      ))}
    </dl>
  )
}

// ---------------------------------------------------------------- popover

/** A button on a row that shows the row's fields beside it, in a UI SDK Popover. */
export function RowPopover({
  label,
  rowName,
  entries,
}: {
  label: string
  rowName: string
  entries: Array<{ label: string; value: string }>
}) {
  return (
    <Popover>
      <PopoverTrigger aria-label={`${label} for ${rowName}`} render={<AstryxButton label={label} size="sm" variant="ghost" />} />
      <PopoverContent style={POPOVER}>
        <PopoverTitle style={TITLE}>{rowName}</PopoverTitle>
        <FieldList entries={entries} />
      </PopoverContent>
    </Popover>
  )
}

// ---------------------------------------------------------------- hover card

/** A link that shows a card with its full address when people point at it or focus it. */
export function LinkHoverCard({ href, text }: { href: string; text?: string }) {
  return (
    <HoverCard>
      <HoverCardTrigger href={href} target="_blank" rel="noreferrer" style={LINK}>
        {text ?? siteOf(href)}
      </HoverCardTrigger>
      <HoverCardContent style={POPOVER}>
        <Text weight="semibold">{siteOf(href)}</Text>
        <span style={URL_TEXT}>{href}</span>
        <Text size="sm" color="secondary">
          Opens in a new tab.
        </Text>
      </HoverCardContent>
    </HoverCard>
  )
}

// ---------------------------------------------------------------- tooltip

/** A small help button that shows a hint, in a UI SDK Tooltip. */
export function InfoTooltip({ label, text }: { label: string; text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-description={text}
        render={<IconButton label={label} icon={<Icon icon="info" size="sm" />} size="sm" variant="ghost" />}
      />
      <TooltipContent style={TIP}>{text}</TooltipContent>
    </Tooltip>
  )
}

// ---------------------------------------------------------------- command

export type FinderRow = { value: string; label: string; detail: string }

/**
 * A search box over the rows of a view, in a UI SDK Command. Choosing a
 * row runs `onPick`, which scrolls to the row and focuses it. The list
 * shows once people type.
 */
export function RowFinder({
  label,
  placeholder,
  rows,
  onPick,
}: {
  label: string
  placeholder?: string
  rows: FinderRow[]
  onPick: (value: string) => void
}) {
  const [query, setQuery] = useState('')
  const typed = query.trim() !== ''
  return (
    <Command
      query={query}
      // Drawn at once, so an agent's run in the same act call finds the rows the query shows.
      onQueryChange={(next) => flushSync(() => setQuery(next))}
      onAction={(value) => {
        setQuery('')
        onPick(value)
      }}
      style={FINDER}
    >
      <span {...boxProps({}, SEARCH_ROW)}>
        <Icon icon="search" size="sm" color="secondary" />
        <CommandInput aria-label={label} placeholder={placeholder ?? label} style={INPUT_TEXT} />
      </span>
      {typed && (
        <CommandEmpty style={EMPTY}>
          Nothing matches “{query.trim()}”.
        </CommandEmpty>
      )}
      <CommandList aria-label={`Rows that match`} style={typed ? RESULTS : HIDDEN}>
        {rows.map((row) => (
          <CommandItem key={row.value} value={row.value} label={row.label} keywords={[row.detail]} style={popupItem}>
            <span style={RESULT}>
              <span>{row.label}</span>
              {row.detail && <span style={RESULT_DETAIL}>{row.detail}</span>}
            </span>
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  )
}

// ---------------------------------------------------------------- toast

/** Where view toasts show. Mount it once, in the app. */
export function ViewToastRegion() {
  return (
    <ToastRegion toaster={viewToaster} style={REGION}>
      {() => (
        <Toast style={TOAST}>
          <ToastTitle style={TOAST_TITLE} />
          <ToastClose render={<IconButton label="Dismiss" icon={<Icon icon="close" size="sm" />} size="sm" variant="ghost" />} />
        </Toast>
      )}
    </ToastRegion>
  )
}

// ---------------------------------------------------------------- mention text

/**
 * A textarea where typing @ suggests rows, in a UI SDK Trigger Menu.
 * Choosing one inserts "@" and its label. The text is the field's value;
 * the view works out which rows the text mentions.
 */
export function MentionTextField({
  value,
  onValueChange,
  placeholder,
  choices,
  ...look
}: FieldLook & {
  value: string
  onValueChange: (value: string) => void
  placeholder?: string
  choices: Mentionable[]
}) {
  const { inputId, labelId } = useIds()
  return (
    <FieldFrame look={look} inputId={inputId} labelId={labelId}>
      <TriggerMenu triggers={[{ char: '@', type: 'mention', items: choices }]}>
        {/*
          The input is a UI SDK Textarea inside the Trigger Menu's input
          part: the menu suggests rows at @, and the Textarea gives the
          agent setValue, which the menu input alone does not.
        */}
        <TriggerMenuInput
          render={
            <Textarea
              id={inputId}
              aria-labelledby={labelId}
              value={value}
              placeholder={placeholder ?? 'Type @ to mention someone'}
              required={look.isRequired}
              onValueChange={(next) => onValueChange(next)}
              {...boxProps(look, TEXTAREA)}
            />
          }
        />
        <TriggerMenuContent style={POPUP}>
          <TriggerMenuEmpty style={EMPTY}>No one matches.</TriggerMenuEmpty>
          <TriggerMenuList>
            {(state: { items: unknown[] }) =>
              (state.items as TriggerMenuDataItem[]).map((item) => (
                <TriggerMenuItem key={item.value} value={item.value} label={item.label} style={popupItem}>
                  {item.label}
                </TriggerMenuItem>
              ))
            }
          </TriggerMenuList>
        </TriggerMenuContent>
      </TriggerMenu>
    </FieldFrame>
  )
}

// ---------------------------------------------------------------- styles

const BACKDROP: CSSProperties = { position: 'fixed', inset: 0, zIndex: 50, backgroundColor: 'var(--color-overlay)' }

const SURFACE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-4)',
  boxSizing: 'border-box',
  padding: 'var(--spacing-6)',
  overflowY: 'auto',
  borderWidth: 'var(--border-width)',
  borderStyle: 'solid',
  borderColor: 'var(--color-border)',
  backgroundColor: 'var(--color-background-popover)',
  boxShadow: 'var(--shadow-high)',
  color: 'var(--color-text-primary)',
  fontFamily: 'var(--font-family-body)',
}

const DIALOG: CSSProperties = {
  ...SURFACE,
  position: 'fixed',
  inset: 0,
  zIndex: 51,
  width: 'min(32rem, calc(100% - var(--spacing-8)))',
  height: 'fit-content',
  maxHeight: 'calc(100dvh - var(--spacing-8))',
  margin: 'auto',
  borderRadius: 'var(--radius-container)',
}

const DRAWER_END: CSSProperties = {
  ...SURFACE,
  position: 'fixed',
  insetBlock: 0,
  insetInlineEnd: 0,
  zIndex: 51,
  width: 'min(28rem, 100%)',
  maxHeight: '100dvh',
  borderStartStartRadius: 'var(--radius-container)',
  borderEndStartRadius: 'var(--radius-container)',
}

const DRAWER_BOTTOM: CSSProperties = {
  ...SURFACE,
  position: 'fixed',
  insetInline: 0,
  bottom: 0,
  zIndex: 51,
  maxHeight: '85dvh',
  borderStartStartRadius: 'var(--radius-container)',
  borderStartEndRadius: 'var(--radius-container)',
}

const TITLE: CSSProperties = {
  margin: 0,
  fontSize: 'var(--text-heading-4-size)',
  fontWeight: 'var(--font-weight-semibold)',
  color: 'var(--color-text-primary)',
}

const TEXT: CSSProperties = {
  margin: 0,
  fontSize: 'var(--text-body-size)',
  lineHeight: 'var(--text-body-leading)',
  color: 'var(--color-text-secondary)',
}

const DL: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, max-content) minmax(0, 1fr)',
  columnGap: 'var(--spacing-3)',
  rowGap: 'var(--spacing-1)',
  margin: 0,
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
}

const DT: CSSProperties = { color: 'var(--color-text-secondary)' }

const DD: CSSProperties = { margin: 0, minWidth: 0, overflowWrap: 'anywhere', color: 'var(--color-text-primary)' }

const POPOVER: CSSProperties = {
  ...SURFACE,
  gap: 'var(--spacing-2)',
  padding: 'var(--spacing-3)',
  zIndex: 52,
  maxWidth: 'min(22rem, calc(100vw - var(--spacing-8)))',
  borderRadius: 'var(--radius-container)',
  boxShadow: 'var(--shadow-med)',
}

const LINK: CSSProperties = {
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  color: 'var(--color-text-accent)',
  textDecorationLine: 'underline',
  whiteSpace: 'nowrap',
}

const URL_TEXT: CSSProperties = {
  fontFamily: 'var(--font-family-code)',
  fontSize: 'var(--text-code-size)',
  overflowWrap: 'anywhere',
  color: 'var(--color-text-secondary)',
}

const TIP: CSSProperties = {
  zIndex: 52,
  maxWidth: 'min(18rem, calc(100vw - var(--spacing-8)))',
  paddingBlock: 'var(--spacing-1)',
  paddingInline: 'var(--spacing-2)',
  borderWidth: 'var(--border-width)',
  borderStyle: 'solid',
  borderColor: 'var(--color-border)',
  borderRadius: 'var(--radius-inner)',
  backgroundColor: 'var(--color-background-popover)',
  boxShadow: 'var(--shadow-med)',
  color: 'var(--color-text-primary)',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  lineHeight: 'var(--text-supporting-leading)',
}

const FINDER: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--spacing-1)', width: '100%' }

const SEARCH_ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 'var(--spacing-2)' }

const RESULTS: CSSProperties = {
  ...POPUP,
  display: 'flex',
  flexDirection: 'column',
  minWidth: 0,
  maxHeight: 'calc(var(--size-element-md) * 6)',
}

const HIDDEN: CSSProperties = { display: 'none' }

const RESULT: CSSProperties = { display: 'flex', flexDirection: 'column', minWidth: 0 }

const RESULT_DETAIL: CSSProperties = { fontSize: 'var(--text-supporting-size)', color: 'var(--color-text-secondary)' }

const EMPTY: CSSProperties = {
  padding: 'var(--spacing-2)',
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  color: 'var(--color-text-secondary)',
}

const REGION: CSSProperties = {
  position: 'fixed',
  insetInlineEnd: 'var(--spacing-4)',
  bottom: 'var(--spacing-4)',
  zIndex: 60,
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-2)',
  maxWidth: 'calc(100vw - var(--spacing-8))',
  margin: 0,
  padding: 0,
  listStyle: 'none',
}

const TOAST: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--spacing-2)',
  paddingBlock: 'var(--spacing-2)',
  paddingInlineStart: 'var(--spacing-4)',
  paddingInlineEnd: 'var(--spacing-1)',
  borderWidth: 'var(--border-width)',
  borderStyle: 'solid',
  borderColor: 'var(--color-border)',
  borderRadius: 'var(--radius-container)',
  backgroundColor: 'var(--color-background-popover)',
  boxShadow: 'var(--shadow-med)',
  color: 'var(--color-text-primary)',
  fontFamily: 'var(--font-family-body)',
}

const TOAST_TITLE: CSSProperties = { margin: 0, fontSize: 'var(--text-body-size)', fontWeight: 'var(--font-weight-medium)' }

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
