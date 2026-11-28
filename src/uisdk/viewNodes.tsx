import { Button as AstryxButton } from '@astryxdesign/core/Button'
import { HStack } from '@astryxdesign/core/HStack'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Text } from '@astryxdesign/core/Text'
import { createSwipeActions, definePrimitive, live, type SwipeDraft, type SwipeOpen } from '@ui-sdk/core'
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
import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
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
 * Where focus goes after a row is deleted: the same control on the next
 * row, else on the row before, else the list itself. Without this, focus
 * falls to the page body when the row's element leaves the page. `from` is
 * the control the person used: a row menu, or a row that swipes.
 */
function focusAfterRow(from: HTMLElement | null): HTMLElement | null {
  const row = from?.closest<HTMLElement>('[data-row-key]')
  const holder = row?.parentElement?.closest<HTMLElement>('[role="list"], [role="grid"], [role="tree"], [role="treegrid"]')
  if (!from || !row || !holder) return null
  const rows = [...holder.querySelectorAll<HTMLElement>('[data-row-key]')]
  const at = rows.indexOf(row)
  const other = rows[at + 1] ?? rows[at - 1]
  if (other) {
    if (from === row) return other
    const sameKind = from.hasAttribute('data-row-menu') ? other.querySelector<HTMLElement>('[data-row-menu]') : null
    return sameKind ?? (other.tabIndex >= 0 ? other : other.querySelector<HTMLElement>('button, [tabindex="0"]'))
  }
  if (!holder.hasAttribute('tabindex')) holder.tabIndex = -1
  return holder
}

/** After a delete: focus the element chosen before it, or the page's widget when it is gone. */
function settleFocus(target: HTMLElement | null) {
  setTimeout(() => {
    if (target?.isConnected) target.focus()
  }, 0)
}

/**
 * The menu on one row: Edit, Duplicate, and Delete.
 *
 * Edit and Duplicate work for the agent too. Delete carries
 * `data-agent-confirm`, so `act` refuses it, and a person answers a UI SDK
 * Alert Dialog first. After a delete, focus moves to the next row.
 */
export function RowMenu({
  rowName,
  ownerTitle,
  actions,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  rowName: string
  ownerTitle: string
  actions: readonly string[]
  /** Opens the row in its edit dialog or drawer; `from` gets focus back when it closes. */
  onEdit?: (actor: Actor, from: HTMLElement | null) => void
  onDuplicate: (actor: Actor) => SaveResult
  onDelete: () => void
}) {
  const [asking, setAsking] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const after = useRef<HTMLElement | null>(null)
  const deleted = useRef(false)
  const deletes = `Deletes the row “${rowName}” from ${ownerTitle}`
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <IconButton
              ref={trigger}
              data-row-menu=""
              label={`Actions for ${rowName}`}
              icon={<Icon icon="moreHorizontal" size="sm" />}
              size="sm"
              variant="ghost"
            />
          }
        />
        <MenuContent style={POPUP}>
          {actions.includes('edit') && onEdit && (
            <MenuItem value="edit" style={popupItem} onSelect={() => onEdit(currentActor(), trigger.current)}>
              Edit
            </MenuItem>
          )}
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
              onSelect={() => {
                deleted.current = false
                setAsking(true)
              }}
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
            if (!open && details.returnValue === 'confirm') {
              // Chosen while the row is still on the page, so the next row can be found.
              after.current = focusAfterRow(trigger.current)
              deleted.current = true
              onDelete()
              settleFocus(after.current)
            }
          }}
        >
          <AlertDialogBackdrop style={BACKDROP} />
          <AlertDialogContent
            style={DIALOG}
            data-agent-confirm={deletes}
            finalFocus={() => (deleted.current ? after.current : trigger.current)}
          >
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

/**
 * A Delete button behind a swiped row. Like the row menu's Delete, it
 * carries `data-agent-confirm`, so `act` refuses it, and a person answers a
 * UI SDK Alert Dialog first. After the delete, focus moves to the next row.
 */
export function DeleteRowButton({
  rowName,
  ownerTitle,
  onDelete,
}: {
  rowName: string
  ownerTitle: string
  onDelete: () => void
}) {
  const [asking, setAsking] = useState(false)
  const opener = useRef<HTMLElement | null>(null)
  const after = useRef<HTMLElement | null>(null)
  const deleted = useRef(false)
  const deletes = `Deletes the row “${rowName}” from ${ownerTitle}`
  return (
    <>
      <AgentButton
        label="Delete"
        name={`Delete ${rowName}`}
        size="sm"
        variant="destructive"
        confirm={deletes}
        onPress={(_actor, event) => {
          opener.current = event.currentTarget
          deleted.current = false
          setAsking(true)
        }}
      />
      <AlertDialog
        open={asking}
        onOpenChange={(open, details) => {
          setAsking(open)
          if (!open && details.returnValue === 'confirm') {
            after.current = focusAfterRow(opener.current?.closest<HTMLElement>('[data-row-key]') ?? null)
            deleted.current = true
            onDelete()
            settleFocus(after.current)
          }
        }}
      >
        <AlertDialogBackdrop style={BACKDROP} />
        <AlertDialogContent
          style={DIALOG}
          data-agent-confirm={deletes}
          finalFocus={() => (deleted.current ? after.current : opener.current)}
        >
          <AlertDialogTitle style={DIALOG_TITLE}>Delete “{rowName}”?</AlertDialogTitle>
          <AlertDialogDescription style={DIALOG_TEXT}>
            This removes the row from {ownerTitle}. You can undo it.
          </AlertDialogDescription>
          <HStack gap={2} hAlign="end" wrap="wrap">
            <AlertDialogClose render={<AstryxButton label="Cancel" variant="secondary" />} />
            <AlertDialogClose value="confirm" data-agent-confirm={deletes} render={<AstryxButton label="Delete" variant="destructive" />} />
          </HStack>
        </AlertDialogContent>
      </AlertDialog>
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

type ListOptions = { entries?: ListEntry[]; swipe?: boolean }
type ListState = { entries: ListEntry[]; open: SwipeOpen | null; swiping: SwipeDraft | null }

function sameText(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

/**
 * Rows as a list. The agent reads the rows as items, and `query({within})`
 * reaches every row of a long list. Nothing here changes data: the row
 * menu and the search box are their own UI SDK parts.
 *
 * With `swipe`, a row swipes aside to show its actions (`createSwipeActions`):
 * swipe it left, or focus it and press Left; Escape closes it. The agent
 * calls `showActions` and then presses an action.
 */
const viewList = definePrimitive({
  name: 'view-list',
  options: { entries: 'value', swipe: 'boolean' },
  controlled: [],
  live: ['swiping'],
  state: (options: ListOptions): ListState => ({ entries: options.entries ?? [], open: null, swiping: null }),
  sync: (options) => ({ entries: options.entries ?? [] }),
  api: (context) => {
    const swipe = createSwipeActions(context, {
      key: 'open',
      draft: 'swiping',
      disabled: () => context.options().swipe !== true,
    })
    const labelOf = (entry: ListEntry) => (entry.details.length > 0 ? `${entry.title} (${entry.details.join(', ')})` : entry.title)
    return {
      swipe,
      swipes: () => context.options().swipe === true,
      items: () => context.store.get().entries.map((entry) => ({ value: entry.key, label: labelOf(entry) })),
      /** Shows a row's swipe actions, such as Edit and Delete, so they can be pressed. */
      showActions(row: unknown) {
        if (context.options().swipe !== true) throw new Error('These rows have no swipe actions.')
        const entries = context.store.get().entries
        const found =
          entries.find((entry) => entry.key === row) ??
          entries.find((entry) => typeof row === 'string' && (sameText(labelOf(entry), row) || sameText(entry.title, row)))
        if (!found) throw new Error(`No row is called "${String(row)}". The rows are: ${entries.map(labelOf).join(', ')}.`)
        swipe.show(found.key, 'end')
      },
      /** Closes the open row's swipe actions. */
      hideActions() {
        swipe.close()
      },
    }
  },
  agent: { actions: ['showActions', 'hideActions'], items: (api) => api.items() },
  slots: (slot) => ({
    root: slot({ role: 'list' }),
    row: slot<{ value: string }>({
      props: { value: 'string' },
      role: 'listitem',
      attrs: (_state, { api }) => (api.swipes() ? { tabindex: '0' } : {}),
      on: {
        pointerdown: (event, { el, api, key }) => {
          if (!api.swipes() || !el) return
          // A swipe moves the row aside; the board grid must not drag the widget.
          event.stopPropagation()
          api.swipe.pointerdown(event as PointerEvent, key, el)
        },
        keydown: (event, { el, api, key }) => {
          // Keys on the row, or on its open actions (Escape closes them), go
          // to the swipe. Keys on the row's other buttons stay theirs.
          const actions = (event.target as Element).closest?.('[data-slot="view-list-actions"]')
          const own = event.target === el || (actions != null && el?.contains(actions) === true)
          if (api.swipes() && own && api.swipe.keydown(event as KeyboardEvent, key)) event.preventDefault()
        },
      },
      bind: (el, { api, key }) => (api.swipes() ? api.swipe.bindRow(el, key) : undefined),
    }),
    content: slot<{ value: string }>({
      props: { value: 'string' },
      live: live((state, { api, key }) => api.swipe.contentAttrs(state, key)),
    }),
    actions: slot<{ value: string }>({
      props: { value: 'string' },
      attrs: (state, { api, key }) => api.swipe.actionsAttrs(state, key, 'end'),
      bind: (el, { api, key }) => api.swipe.bindActions(el, key, 'end'),
    }),
  }),
})

type ListHandle = PrimitiveHandle<typeof viewList>

export function ViewList({
  name,
  entries,
  empty,
  rowEnd,
  swipeActions,
}: {
  name: string
  entries: ListEntry[]
  /** Shown when no entry passes. */
  empty: ReactNode
  rowEnd?: (key: string) => ReactNode
  /** The buttons behind each row, shown when it swipes aside. */
  swipeActions?: (key: string) => ReactNode
}) {
  const handle = usePrimitive(viewList, { entries, swipe: swipeActions !== undefined })
  const list = usePart(
    handle,
    'root',
    {},
    {
      'aria-label': name,
      style: LIST,
      children: entries.map((entry) => (
        <ListRow key={entry.key} handle={handle} entry={entry} end={rowEnd?.(entry.key)} behind={swipeActions?.(entry.key)} />
      )),
    },
    'ul',
  )
  return entries.length === 0 ? <>{empty}</> : list
}

function ListRow({ handle, entry, end, behind }: { handle: ListHandle; entry: ListEntry; end: ReactNode; behind: ReactNode }) {
  const text = (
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
  )
  const content = usePart(handle, 'content', { value: entry.key }, { style: SWIPE_CONTENT, children: text }, 'span')
  const actions = usePart(handle, 'actions', { value: entry.key }, { style: SWIPE_ACTIONS, children: behind }, 'span')
  return usePart(
    handle,
    'row',
    { value: entry.key },
    {
      ...{ 'data-row-key': entry.key },
      'aria-label': behind ? entry.title : undefined,
      style: behind ? SWIPE_ROW : LIST_ROW,
      children: behind ? (
        <>
          {actions}
          {content}
        </>
      ) : (
        text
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
  width: 'calc(var(--border-width) * 2)',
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
const SWIPE_ROW: CSSProperties = {
  position: 'relative',
  display: 'block',
  overflow: 'hidden',
  touchAction: 'pan-y',
  borderBottomWidth: 'var(--border-width)',
  borderBottomStyle: 'solid',
  borderBottomColor: 'var(--color-border)',
  outlineOffset: 'calc(var(--spacing-0-5) * -1)',
}
const SWIPE_CONTENT: CSSProperties = {
  position: 'relative',
  zIndex: 1,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 'var(--spacing-2)',
  minWidth: 0,
  paddingBlock: 'var(--spacing-2)',
  backgroundColor: 'var(--color-background-card)',
  transform: 'translateX(var(--swipe-x, 0))',
}
const SWIPE_ACTIONS: CSSProperties = {
  position: 'absolute',
  insetBlock: 0,
  insetInlineEnd: 0,
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--spacing-1)',
  paddingInline: 'var(--spacing-2)',
}
const SEARCH_ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 'var(--spacing-2)' }
