import { Button as AstryxButton } from '@astryxdesign/core/Button'
import { HStack } from '@astryxdesign/core/HStack'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Text } from '@astryxdesign/core/Text'
import { definePrimitive } from '@ui-sdk/core'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { Avatar, AvatarFallback, AvatarImage } from '@ui-sdk/react/avatar'
import { Input } from '@ui-sdk/react/input'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { Meter, MeterIndicator, MeterLabel, MeterTrack, MeterValue } from '@ui-sdk/react/meter'
import {
  Pagination,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationList,
  PaginationNext,
  PaginationPrevious,
} from '@ui-sdk/react/pagination'
import { usePart, usePrimitive, type PrimitiveHandle } from '@ui-sdk/react/primitive'
import {
  Timeline,
  TimelineConnector,
  TimelineDescription,
  TimelineItem,
  TimelineMarker,
  TimelineTime,
  TimelineTitle,
} from '@ui-sdk/react/timeline'
import { useState, type CSSProperties, type ReactNode } from 'react'
import type { Actor } from '../model/types'
import { AgentButton } from './AgentButton'
import { initials } from './initials'
import { boxProps } from './inputBox'
import type { SaveResult } from './save'
import { actorFromSource, currentActor } from './source'
import { INPUT_TEXT, POPUP, popupItem } from './styles'
import { useIds } from './useIds'

/*
 * UI SDK parts for the data nodes of a composed view. Astryx is the look:
 * tokens only. Each part is one the agent can see in `snapshot` and use
 * through `act`, except the delete answer, which needs a person.
 */

// ---------------------------------------------------------------- row menu

/**
 * The menu on one row: Duplicate and Delete.
 *
 * Duplicate works for the agent too. Delete carries `data-agent-confirm`,
 * so `act` refuses it, and a person answers a UI SDK Alert Dialog first.
 */
export function RowMenu({
  rowName,
  ownerTitle,
  actions,
  onDuplicate,
  onDelete,
}: {
  rowName: string
  ownerTitle: string
  actions: readonly string[]
  onDuplicate: (actor: Actor) => SaveResult
  onDelete: () => void
}) {
  const [asking, setAsking] = useState(false)
  const deletes = `Deletes the row “${rowName}” from ${ownerTitle}`
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <IconButton
              label={`Actions for ${rowName}`}
              icon={<Icon icon="moreHorizontal" size="sm" />}
              size="sm"
              variant="ghost"
            />
          }
        />
        <MenuContent style={POPUP}>
          {actions.includes('duplicate') && (
            <MenuItem
              value="duplicate"
              style={popupItem}
              onSelect={() => {
                const result = onDuplicate(currentActor())
                if (!result.ok) throw new Error(result.message)
              }}
            >
              Duplicate
            </MenuItem>
          )}
          {actions.includes('delete') && (
            <MenuItem
              value="delete"
              destructive
              data-agent-confirm={deletes}
              style={(state: { highlighted?: boolean }) => ({ ...popupItem(state), color: 'var(--color-text-red)' })}
              onSelect={() => setAsking(true)}
            >
              Delete
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
      {actions.includes('delete') && (
        <AlertDialog
          open={asking}
          onOpenChange={(open, details) => {
            setAsking(open)
            if (!open && details.returnValue === 'confirm') onDelete()
          }}
        >
          <AlertDialogBackdrop style={BACKDROP} />
          <AlertDialogContent style={DIALOG} data-agent-confirm={deletes}>
            <AlertDialogTitle style={DIALOG_TITLE}>Delete “{rowName}”?</AlertDialogTitle>
            <AlertDialogDescription style={DIALOG_TEXT}>
              This removes the row from {ownerTitle}. You can undo it.
            </AlertDialogDescription>
            <HStack gap={2} hAlign="end" wrap="wrap">
              <AlertDialogClose render={<AstryxButton label="Cancel" variant="secondary" />} />
              <AlertDialogClose
                value="confirm"
                data-agent-confirm={deletes}
                render={<AstryxButton label="Delete" variant="destructive" />}
              />
            </HStack>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  )
}

// ---------------------------------------------------------------- confirm

/**
 * Wraps a submit so a person confirms it first. The button carries
 * `data-agent-confirm`, so `act` refuses it.
 */
export function ConfirmGate({
  buttonLabel,
  title,
  description,
  confirmLabel,
  inToolbar,
  onConfirm,
}: {
  buttonLabel: string
  title: string
  description?: string
  confirmLabel: string
  inToolbar: boolean
  onConfirm: (actor: Actor) => void
}) {
  const [asking, setAsking] = useState(false)
  const sentence = `${title} A person must confirm this.`
  return (
    <>
      <AgentButton
        label={buttonLabel}
        variant={inToolbar ? 'secondary' : 'primary'}
        size={inToolbar ? 'sm' : undefined}
        confirm={sentence}
        onPress={() => setAsking(true)}
      />
      <AlertDialog
        open={asking}
        onOpenChange={(open, details) => {
          setAsking(open)
          if (!open && details.returnValue === 'confirm') onConfirm('human')
        }}
      >
        <AlertDialogBackdrop style={BACKDROP} />
        <AlertDialogContent style={DIALOG} data-agent-confirm={sentence}>
          <AlertDialogTitle style={DIALOG_TITLE}>{title}</AlertDialogTitle>
          {description && <AlertDialogDescription style={DIALOG_TEXT}>{description}</AlertDialogDescription>}
          <HStack gap={2} hAlign="end" wrap="wrap">
            <AlertDialogClose render={<AstryxButton label="Cancel" variant="secondary" />} />
            <AlertDialogClose value="confirm" render={<AstryxButton label={confirmLabel} variant="primary" />} />
          </HStack>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

// ---------------------------------------------------------------- meter

/** A UI SDK Meter drawn with Astryx tokens. `text` is the value people read. */
export function ViewMeter({
  label,
  value,
  min,
  max,
  text,
}: {
  label: string
  value: number
  min: number
  max: number
  text: string
}) {
  return (
    <Meter value={value} min={min} max={max} format={() => text} style={METER}>
      <HStack gap={2} hAlign="between" vAlign="center" width="100%">
        <MeterLabel style={METER_LABEL}>{label}</MeterLabel>
        <MeterValue style={METER_VALUE}>{text}</MeterValue>
      </HStack>
      <MeterTrack style={METER_TRACK}>
        <MeterIndicator style={METER_FILL} />
      </MeterTrack>
    </Meter>
  )
}

// ---------------------------------------------------------------- pagination

/**
 * UI SDK Pagination for a list or grid_table. The agent pages with its
 * `setPage`, `next`, and `previous` actions. The page is screen state.
 */
export function ViewPagination({
  name,
  page,
  pageCount,
  onPage,
}: {
  name: string
  page: number
  pageCount: number
  onPage: (page: number) => void
}) {
  return (
    <Pagination aria-label={name} page={page} pageCount={pageCount} onPageChange={(next) => onPage(next)}>
      <PaginationList style={PAGES}>
        {({ items }: { items: Array<number | string> }) => (
          <>
            <PaginationItem style={PAGE_ITEM}>
              <PaginationPrevious aria-label="Previous page" style={pageButton}>
                <Icon icon="chevronLeft" size="sm" />
              </PaginationPrevious>
            </PaginationItem>
            {items.map((item) => (
              <PaginationItem key={item} style={PAGE_ITEM}>
                {typeof item === 'number' ? (
                  <PaginationLink page={item} style={pageButton} />
                ) : (
                  <PaginationEllipsis style={PAGE_GAP} />
                )}
              </PaginationItem>
            ))}
            <PaginationItem style={PAGE_ITEM}>
              <PaginationNext aria-label="Next page" style={pageButton}>
                <Icon icon="chevronRight" size="sm" />
              </PaginationNext>
            </PaginationItem>
          </>
        )}
      </PaginationList>
    </Pagination>
  )
}

// ---------------------------------------------------------------- timeline

export type TimelineEntry = { key: string; title: string; dateTime: string; time: string; detail?: string }

/** A UI SDK Timeline: one tab stop, and the arrow keys move between events. */
export function ViewTimeline({ name, entries }: { name: string; entries: TimelineEntry[] }) {
  return (
    <Timeline aria-label={name} style={TIMELINE}>
      {entries.map((entry, index) => (
        <TimelineItem key={entry.key} style={TIMELINE_ITEM}>
          <TimelineMarker style={MARKER} />
          {index < entries.length - 1 && <TimelineConnector style={CONNECTOR} />}
          <TimelineTitle style={TIMELINE_TITLE}>{entry.title}</TimelineTitle>
          <TimelineTime dateTime={entry.dateTime} style={TIMELINE_TIME}>
            {entry.time}
          </TimelineTime>
          {entry.detail && <TimelineDescription style={TIMELINE_TEXT}>{entry.detail}</TimelineDescription>}
        </TimelineItem>
      ))}
    </Timeline>
  )
}

// ---------------------------------------------------------------- avatar

export type Person = { key: string; name: string; image?: string; detail?: string }

/** UI SDK Avatars: a picture, or initials while it loads or when it fails. */
export function ViewAvatars({ name, people }: { name: string; people: Person[] }) {
  return (
    <ul aria-label={name} style={PEOPLE}>
      {people.map((person) => (
        <li key={person.key} style={PERSON}>
          <Avatar style={AVATAR}>
            {person.image && <AvatarImage src={person.image} alt="" style={AVATAR_IMAGE} />}
            <AvatarFallback style={AVATAR_FALLBACK}>{initials(person.name)}</AvatarFallback>
          </Avatar>
          <span style={PERSON_TEXT}>
            <Text weight="medium">{person.name}</Text>
            {person.detail && (
              <Text size="sm" color="secondary">
                {person.detail}
              </Text>
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}

// ---------------------------------------------------------------- list

export type ListEntry = { key: string; title: string; details: string[] }

type ListOptions = { entries?: ListEntry[] }
type ListState = { entries: ListEntry[] }

/**
 * Rows as a list. The agent reads the rows as items, and `query({within})`
 * reaches every row of a long list. Nothing here changes data: the row
 * menu and the search box are their own UI SDK parts.
 */
const viewList = definePrimitive({
  name: 'view-list',
  options: { entries: 'value' },
  controlled: [],
  state: (options: ListOptions): ListState => ({ entries: options.entries ?? [] }),
  sync: (options) => ({ entries: options.entries ?? [] }),
  api: (context) => ({
    items: () =>
      context.store.get().entries.map((entry) => ({
        value: entry.key,
        label: entry.details.length > 0 ? `${entry.title} (${entry.details.join(', ')})` : entry.title,
      })),
  }),
  agent: { actions: [], items: (api) => api.items() },
  slots: (slot) => ({
    root: slot({ role: 'list' }),
    row: slot<{ value: string }>({ props: { value: 'string' }, role: 'listitem' }),
  }),
})

type ListHandle = PrimitiveHandle<typeof viewList>

export function ViewList({
  name,
  entries,
  empty,
  rowEnd,
}: {
  name: string
  entries: ListEntry[]
  /** Shown when no entry passes. */
  empty: ReactNode
  rowEnd?: (key: string) => ReactNode
}) {
  const handle = usePrimitive(viewList, { entries })
  const list = usePart(
    handle,
    'root',
    {},
    {
      'aria-label': name,
      style: LIST,
      children: entries.map((entry) => <ListRow key={entry.key} handle={handle} entry={entry} end={rowEnd?.(entry.key)} />),
    },
    'ul',
  )
  return entries.length === 0 ? <>{empty}</> : list
}

function ListRow({ handle, entry, end }: { handle: ListHandle; entry: ListEntry; end: ReactNode }) {
  return usePart(
    handle,
    'row',
    { value: entry.key },
    {
      style: LIST_ROW,
      children: (
        <>
          <span style={LIST_TEXT}>
            <Text weight="medium">{entry.title}</Text>
            {entry.details.length > 0 && (
              <Text size="sm" color="secondary">
                {entry.details.join(' · ')}
              </Text>
            )}
          </span>
          {end}
        </>
      ),
    },
    'li',
  )
}

/** The search box above a list: a UI SDK Input in the Astryx input look. */
export function ListSearch({
  label,
  value,
  onValueChange,
}: {
  label: string
  value: string
  onValueChange: (value: string, actor: Actor) => void
}) {
  const { inputId } = useIds()
  return (
    <span {...boxProps({}, SEARCH_ROW)}>
      <Icon icon="search" size="sm" color="secondary" />
      <Input
        id={inputId}
        type="search"
        aria-label={label}
        placeholder="Search"
        value={value}
        style={INPUT_TEXT}
        onValueChange={(next, details) => onValueChange(next, actorFromSource(details.source))}
      />
    </span>
  )
}

// ---------------------------------------------------------------- styles

const BACKDROP: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 50,
  backgroundColor: 'var(--color-overlay)',
}
const DIALOG: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 51,
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-4)',
  width: 'min(28rem, calc(100% - var(--spacing-8)))',
  height: 'fit-content',
  maxHeight: 'calc(100dvh - var(--spacing-8))',
  margin: 'auto',
  padding: 'var(--spacing-6)',
  overflowY: 'auto',
  boxSizing: 'border-box',
  borderWidth: 'var(--border-width)',
  borderStyle: 'solid',
  borderColor: 'var(--color-border)',
  borderRadius: 'var(--radius-container)',
  backgroundColor: 'var(--color-background-popover)',
  boxShadow: 'var(--shadow-high, var(--shadow-med))',
  color: 'var(--color-text-primary)',
  fontFamily: 'var(--font-family-body)',
}
const DIALOG_TITLE: CSSProperties = {
  margin: 0,
  fontSize: 'var(--text-heading-4-size, var(--text-body-size))',
  fontWeight: 'var(--font-weight-semibold)',
}
const DIALOG_TEXT: CSSProperties = {
  margin: 0,
  fontSize: 'var(--text-body-size)',
  lineHeight: 'var(--text-body-leading)',
  color: 'var(--color-text-secondary)',
}

const METER: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--spacing-1)', width: '100%' }
const METER_LABEL: CSSProperties = { fontFamily: 'var(--font-family-body)', fontSize: 'var(--text-body-size)', color: 'var(--color-text-primary)' }
const METER_VALUE: CSSProperties = {
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  fontWeight: 'var(--font-weight-semibold)',
  fontVariantNumeric: 'tabular-nums',
  color: 'var(--color-text-primary)',
}
const METER_TRACK: CSSProperties = {
  position: 'relative',
  height: 'var(--spacing-2)',
  overflow: 'hidden',
  borderRadius: 'var(--radius-full)',
  backgroundColor: 'var(--color-background-muted, var(--color-overlay-hover))',
}
const METER_FILL: CSSProperties = {
  height: '100%',
  borderRadius: 'var(--radius-full)',
  backgroundColor: 'var(--color-accent)',
}

const PAGES: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 'var(--spacing-1)',
  margin: 0,
  padding: 0,
  listStyle: 'none',
}
const PAGE_ITEM: CSSProperties = { display: 'flex' }
function pageButton(state: { current?: boolean; disabled?: boolean }): CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 'var(--size-element-sm)',
    height: 'var(--size-element-sm)',
    paddingInline: 'var(--spacing-2)',
    boxSizing: 'border-box',
    borderWidth: 'var(--border-width)',
    borderStyle: 'solid',
    borderColor: state.current ? 'var(--color-accent)' : 'transparent',
    borderRadius: 'var(--radius-inner)',
    backgroundColor: state.current ? 'var(--color-accent)' : 'transparent',
    color: state.current ? 'var(--color-on-accent)' : 'var(--color-text-primary)',
    fontFamily: 'var(--font-family-body)',
    fontSize: 'var(--text-body-size)',
    fontVariantNumeric: 'tabular-nums',
    cursor: state.disabled ? 'default' : 'pointer',
    opacity: state.disabled ? 0.5 : 1,
  }
}
const PAGE_GAP: CSSProperties = { paddingInline: 'var(--spacing-1)', color: 'var(--color-text-secondary)' }

const TIMELINE: CSSProperties = { display: 'flex', flexDirection: 'column', margin: 0, padding: 0, listStyle: 'none' }
const TIMELINE_ITEM: CSSProperties = {
  position: 'relative',
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-0-5)',
  paddingInlineStart: 'var(--spacing-6)',
  paddingBlockEnd: 'var(--spacing-4)',
  outlineOffset: 'var(--spacing-0-5)',
  borderRadius: 'var(--radius-inner)',
}
const MARKER: CSSProperties = {
  position: 'absolute',
  insetInlineStart: 'var(--spacing-1)',
  top: 'var(--spacing-1)',
  width: 'var(--spacing-3)',
  height: 'var(--spacing-3)',
  boxSizing: 'border-box',
  borderRadius: 'var(--radius-full)',
  backgroundColor: 'var(--color-accent)',
}
const CONNECTOR: CSSProperties = {
  position: 'absolute',
  insetInlineStart: 'calc(var(--spacing-1) + var(--spacing-1-5, var(--spacing-1)) - var(--border-width))',
  top: 'calc(var(--spacing-1) + var(--spacing-3))',
  bottom: 0,
  width: 'var(--border-width-thick, var(--border-width))',
  backgroundColor: 'var(--color-border)',
}
const TIMELINE_TITLE: CSSProperties = {
  margin: 0,
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-body-size)',
  fontWeight: 'var(--font-weight-medium, var(--font-weight-semibold))',
  color: 'var(--color-text-primary)',
}
const TIMELINE_TIME: CSSProperties = {
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  color: 'var(--color-text-secondary)',
}
const TIMELINE_TEXT: CSSProperties = { ...TIMELINE_TIME, margin: 0 }

const PEOPLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, calc(var(--size-element-md) * 5)), 1fr))',
  gap: 'var(--spacing-3)',
  margin: 0,
  padding: 0,
  listStyle: 'none',
}
const PERSON: CSSProperties = { display: 'flex', alignItems: 'center', gap: 'var(--spacing-2)', minWidth: 0 }
const PERSON_TEXT: CSSProperties = { display: 'flex', flexDirection: 'column', minWidth: 0 }
const AVATAR: CSSProperties = {
  position: 'relative',
  display: 'inline-flex',
  flexShrink: 0,
  alignItems: 'center',
  justifyContent: 'center',
  width: 'var(--size-element-lg, var(--size-element-md))',
  height: 'var(--size-element-lg, var(--size-element-md))',
  overflow: 'hidden',
  borderRadius: 'var(--radius-full)',
  backgroundColor: 'var(--color-accent)',
  color: 'var(--color-on-accent)',
}
const AVATAR_IMAGE: CSSProperties = { width: '100%', height: '100%', objectFit: 'cover' }
const AVATAR_FALLBACK: CSSProperties = {
  fontFamily: 'var(--font-family-body)',
  fontSize: 'var(--text-supporting-size)',
  fontWeight: 'var(--font-weight-semibold)',
}

const LIST: CSSProperties = { display: 'flex', flexDirection: 'column', margin: 0, padding: 0, listStyle: 'none' }
const LIST_ROW: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 'var(--spacing-2)',
  minWidth: 0,
  paddingBlock: 'var(--spacing-2)',
  borderBottomWidth: 'var(--border-width)',
  borderBottomStyle: 'solid',
  borderBottomColor: 'var(--color-border)',
}
const LIST_TEXT: CSSProperties = { display: 'flex', flexDirection: 'column', minWidth: 0, gap: 'var(--spacing-0-5)' }
const SEARCH_ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 'var(--spacing-2)' }
