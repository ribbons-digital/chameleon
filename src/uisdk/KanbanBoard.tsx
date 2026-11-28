import { createTransfer, definePrimitive, type TransferDraft, type TransferLists } from '@ui-sdk/core'
import { usePart, usePrimitive, type PrimitiveHandle } from '@ui-sdk/react/primitive'
import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { saveThrough, type OnSave } from './save'

/** A column of the board: its key in `lists` and the name people see. */
export type BoardColumn = { key: string; label: string }

/** A card the agent can name: its row id and its title. */
export type BoardCard = { key: string; title: string }

/** What moved, from where to where, for the widget to save. */
export type CardMove = {
  key: string
  from: string
  to: string
  /** The card's place in its new column, from 0, among the other cards. */
  index: number
}

type KanbanOptions = {
  lists?: TransferLists
  columns?: BoardColumn[]
  cards?: BoardCard[]
  disabled?: boolean
  onSave?: OnSave<CardMove>
}

type KanbanState = {
  lists: TransferLists
  moving: TransferDraft | null
  error: string | null
}

function same(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

/**
 * Cards in columns that a person drags or moves with the keyboard, and that
 * an agent moves with `moveCard`.
 *
 * Built on `createTransfer`. A pointer drags a card. With the keyboard, Space
 * or Enter picks a card up, the arrows move it, Space or Enter drops it, and
 * Escape puts it back. Every move goes to the widget through `onSave`.
 */
const kanbanBoard = definePrimitive({
  name: 'kanban',
  options: {
    lists: 'value',
    columns: 'value',
    cards: 'value',
    disabled: 'boolean',
    onSave: 'callback',
  },
  controlled: [],
  state: (options: KanbanOptions): KanbanState => ({
    lists: options.lists ?? {},
    moving: null,
    error: null,
  }),
  sync: (options) => ({ lists: options.lists ?? {} }),
  api: (context) => {
    const columns = () => context.options().columns ?? []
    const cards = () => context.options().cards ?? []
    const titleOf = (key: string) => cards().find((card) => card.key === key)?.title
    const columnLabel = (key: string) =>
      columns().find((column) => column.key === key)?.label
    const transfer = createTransfer(context, {
      key: 'lists',
      draft: 'moving',
      order: () => columns().map((column) => column.key),
      disabled: () => context.options().disabled === true,
      label: titleOf,
      listLabel: columnLabel,
      set: (_lists, details) => {
        const move: CardMove = {
          key: details.key,
          from: details.from,
          to: details.to,
          index: details.index,
        }
        const result = saveThrough(context, move, details.reason, details.event)
        context.store.set({ error: result.ok ? null : result.message })
        return result.ok
      },
    })
    const columnOfCard = (key: string) =>
      Object.keys(context.store.get().lists).find((list) =>
        context.store.get().lists[list]?.includes(key),
      )
    return {
      transfer,
      /** The cards the agent sees, each with the column it is in. */
      items: () =>
        cards().map((card) => {
          const column = columnOfCard(card.key)
          const label = column === undefined ? undefined : columnLabel(column)
          return { value: card.key, label: label ? `${card.title} (in ${label})` : card.title }
        }),
      /**
       * Moves a card to a column. The agent's way to move one. `card` is the
       * card's title, `column` the column's name, and `position` its place
       * in that column, from 1. Without a position, the card goes last.
       */
      moveCard(card: unknown, column: unknown, position?: unknown) {
        if (context.options().disabled === true) {
          throw new Error('These cards cannot move now.')
        }
        if (typeof card !== 'string' || typeof column !== 'string') {
          throw new Error('moveCard takes the card title and the column name.')
        }
        const matches = cards().filter(
          (candidate) => candidate.key === card || same(candidate.title, card),
        )
        if (matches.length === 0) {
          throw new Error(
            `No card is called "${card}". The cards are: ${cards()
              .map((candidate) => candidate.title)
              .join(', ')}.`,
          )
        }
        if (matches.length > 1) {
          throw new Error(`${matches.length} cards are called "${card}". Rename one first.`)
        }
        const target = columns().find(
          (candidate) => same(candidate.label, column) || candidate.key === column,
        )
        if (!target) {
          throw new Error(
            `No column is called "${column}". The columns are: ${columns()
              .map((candidate) => candidate.label)
              .join(', ')}.`,
          )
        }
        const key = matches[0].key
        const others = (context.store.get().lists[target.key] ?? []).filter(
          (candidate) => candidate !== key,
        )
        let index = others.length
        if (position !== undefined && position !== null) {
          const place = Number(position)
          if (!Number.isInteger(place) || place < 1) {
            throw new Error('The position is a whole number from 1.')
          }
          index = Math.min(place - 1, others.length)
        }
        const from = columnOfCard(key)
        const current = from === undefined ? -1 : context.store.get().lists[from].indexOf(key)
        if (from === target.key && current === index) return
        if (!transfer.move(key, target.key, index)) {
          throw new Error(context.store.get().error ?? 'That card cannot move there.')
        }
      },
    }
  },
  agent: { actions: ['moveCard'], items: (api) => api.items() },
  slots: (slot) => ({
    root: slot<{}, { error: string | null; lists: TransferLists }>({
      role: 'group',
      // The draft's lists while a card moves, so the card shows where it would land.
      state: (state, { api }) => ({ error: state.error, lists: api.transfer.lists(state) }),
    }),
    column: slot<{ value: string }>({
      props: { value: 'string' },
      role: 'list',
      bind: (el, { api, key }) => api.transfer.bindList(el, key),
    }),
    card: slot<{ value: string }, { moving: boolean; dragging: boolean }>({
      props: { value: 'string' },
      role: 'listitem',
      focus: 'tab-stop',
      state: (state, { api, key }) => ({
        moving: api.transfer.moving(state, key),
        dragging: api.transfer.dragging(state, key),
      }),
      attrs: (state, { api, key }) => ({
        tabindex: '0',
        'data-moving': api.transfer.moving(state, key) ? '' : undefined,
      }),
      on: {
        keydown: (event, { api, key }) => {
          api.transfer.keydown(event as KeyboardEvent, key)
        },
        pointerdown: (event, { api, key }) => {
          // The board grid drags the whole widget on a press; a card press drags the card.
          event.stopPropagation()
          api.transfer.pointerdown(event as PointerEvent, key)
        },
      },
      bind: (el, { api, key }) => api.transfer.bindItem(el, key),
    }),
  }),
})

type Handle = PrimitiveHandle<typeof kanbanBoard>

/**
 * Renders the board. The widget draws each column's top and bottom and each
 * card's content; this component wires the moves.
 */
export function KanbanBoard({
  name = 'Cards',
  lists,
  columns,
  cards,
  disabled = false,
  onSave,
  columnTop,
  columnBottom,
  emptyColumn,
  cardContent,
  cardElement,
  error,
}: {
  /** The board's name for screen readers and agents. */
  name?: string
  lists: TransferLists
  columns: BoardColumn[]
  cards: BoardCard[]
  disabled?: boolean
  onSave: OnSave<CardMove>
  columnTop: (column: BoardColumn, count: number) => ReactNode
  columnBottom: (column: BoardColumn) => ReactNode
  emptyColumn: ReactNode
  cardContent: (key: string) => ReactNode
  /** The element that draws a card, such as an Astryx `Card`. It must forward props and ref. */
  cardElement: ReactElement
  /** Shows a refused move, such as a validation message. */
  error: (message: string) => ReactNode
}) {
  const handle = usePrimitive(kanbanBoard, { lists, columns, cards, disabled, onSave })
  return usePart(
    handle,
    'root',
    {},
    {
      'aria-label': name,
      style: ROOT,
      children: (state: { error: string | null; lists: TransferLists }) => (
        <>
          {state.error ? error(state.error) : null}
          <span style={COLUMNS}>
            {columns.map((column) => (
              <Column
                key={column.key || 'ungrouped'}
                handle={handle}
                column={column}
                keys={state.lists[column.key] ?? []}
                top={columnTop}
                bottom={columnBottom}
                empty={emptyColumn}
                cardContent={cardContent}
                cardElement={cardElement}
              />
            ))}
          </span>
        </>
      ),
    },
    'span',
  )
}

function Column({
  handle,
  column,
  keys,
  top,
  bottom,
  empty,
  cardContent,
  cardElement,
}: {
  handle: Handle
  column: BoardColumn
  keys: string[]
  top: (column: BoardColumn, count: number) => ReactNode
  bottom: (column: BoardColumn) => ReactNode
  empty: ReactNode
  cardContent: (key: string) => ReactNode
  cardElement: ReactElement
}) {
  return (
    <span style={COLUMN}>
      {top(column, keys.length)}
      {usePart(
        handle,
        'column',
        { value: column.key },
        {
          'aria-label': column.label,
          style: CARDS,
          children:
            keys.length === 0
              ? empty
              : keys.map((key) => (
                  <Card key={key} handle={handle} cardKey={key} element={cardElement}>
                    {cardContent(key)}
                  </Card>
                )),
        },
        'span',
      )}
      {bottom(column)}
    </span>
  )
}

function Card({
  handle,
  cardKey,
  element,
  children,
}: {
  handle: Handle
  cardKey: string
  element: ReactElement
  children: ReactNode
}) {
  return usePart(
    handle,
    'card',
    { value: cardKey },
    { className: 'kanban-card', ...{ 'data-row-key': cardKey }, render: element, children },
    'span',
  )
}

const ROOT: CSSProperties = { display: 'block', width: '100%', minWidth: 0 }

const COLUMNS: CSSProperties = {
  display: 'flex',
  gap: 'var(--spacing-3)',
  alignItems: 'flex-start',
  width: '100%',
  minHeight: 0,
  overflowX: 'auto',
}

/** The narrowest a column gets, about 144 CSS pixels with the default tokens. */
const COLUMN_MIN_WIDTH = 'calc(var(--spacing-12) * 3)'

const COLUMN: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-2)',
  flexGrow: 1,
  flexShrink: 1,
  // Wide enough for a column name and its Add card button. On a phone the
  // row of columns scrolls sideways instead of squeezing them, like a table.
  flexBasis: COLUMN_MIN_WIDTH,
  minWidth: COLUMN_MIN_WIDTH,
  minHeight: 0,
  padding: 'var(--spacing-2)',
  backgroundColor: 'var(--color-background-muted)',
  borderRadius: 'var(--radius-container)',
}

const CARDS: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-2)',
  minHeight: 'var(--spacing-8)',
}
