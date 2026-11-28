import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withLocalOffset } from '../../src/model/fields'
import type { Row, ViewWidget, Widget } from '../../src/model/types'
import { isoDay } from '../../src/model/viewData'
import { useBoardStore } from '../../src/store/boardStore'
import { getAgentBridge } from '../../src/uisdk/agent'
import { ViewToastRegion } from '../../src/uisdk/viewOverlays'
import { OPERATE_TOOLS } from '../../src/webmcp/tools/operate'
import { composeView } from '../../src/webmcp/tools/view'
import { ViewWidgetView } from '../../src/widgets/ViewWidget'
import { WidgetShell } from '../../src/widgets/WidgetShell'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/*
 * The Stage 5 nodes driven through `act` and the keyboard. Each change is
 * one log entry and one undo step; an agent change ends "(via act)".
 * Dialog and drawer input stays a draft until its submit. Deletes need a
 * person, so act refuses them.
 */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const reactTest = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
// jsdom has no getAnimations; popups wait on it when they close.
Element.prototype.getAnimations ??= () => []
Element.prototype.scrollIntoView ??= () => {}

const actTool = OPERATE_TOOLS.find((tool) => tool.name === 'act')!
const queryTool = OPERATE_TOOLS.find((tool) => tool.name === 'query')!
const snapshotTool = OPERATE_TOOLS.find((tool) => tool.name === 'snapshot')!

let root: Root | undefined

function Board() {
  const widgets = useBoardStore((state) => state.document.widgets)
  return (
    <>
      {widgets.map((widget) =>
        widget.type === 'view' ? (
          <WidgetShell key={widget.id} widget={widget}>
            <ViewWidgetView widget={widget} />
          </WidgetShell>
        ) : null,
      )}
      <ViewToastRegion />
    </>
  )
}

function render() {
  getAgentBridge()
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(<Board />))
}

async function untracked<T>(run: () => Promise<T>): Promise<T> {
  reactTest.IS_REACT_ACT_ENVIRONMENT = false
  try {
    return await run()
  } finally {
    reactTest.IS_REACT_ACT_ENVIRONMENT = true
    await act(async () => {})
  }
}

const runAct = (steps: unknown[]) => untracked(() => executeTool(actTool, { steps }))
const query = (input: Record<string, unknown>) => untracked(() => executeTool(queryTool, input))
const snapshot = () => untracked(() => executeTool(snapshotTool, {}))

const STAMP = { _createdAt: '2026-11-01T09:00:00.000Z', _updatedAt: '2026-11-01T09:00:00.000Z' }

function seed(widgetId: string, rows: Array<Record<string, unknown>>) {
  useBoardStore.setState((state) => {
    const document = structuredClone(state.document)
    const widget = document.widgets.find((candidate) => candidate.id === widgetId) as Widget
    if (widget.type === 'note' || !widget.dataset) throw new Error('no dataset')
    widget.dataset.rows = rows.map((row) => ({ ...STAMP, ...row }) as Row)
    return { document }
  })
}

function rowsOf(widgetId: string): Row[] {
  const widget = useBoardStore.getState().document.widgets.find((candidate) => candidate.id === widgetId)
  return (widget as ViewWidget).dataset.rows
}

function rowById(widgetId: string, id: string): Row {
  return rowsOf(widgetId).find((row) => row._id === id)!
}

function commands() {
  return useBoardStore.getState().commands
}

function undo() {
  act(() => {
    useBoardStore.getState().undo('human')
  })
}

function key(element: Element, name: string, extra: KeyboardEventInit = {}) {
  act(() => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra }))
  })
}

async function compose(input: Record<string, unknown>): Promise<string> {
  const result = await executeTool(composeView, input)
  expect(result.error).toBeUndefined()
  return result.widgetId as string
}

function byLabel(label: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  if (!found) throw new Error(`Nothing is labelled ${label}`)
  return found
}

const today = isoDay(new Date())
const at = (time: string) => withLocalOffset(`${today}T${time}`)!

beforeEach(() => {
  resetBoard(emptyBoard())
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

// ---------------------------------------------------------------- schedule

async function composeRooms(): Promise<string> {
  const id = await compose({
    title: 'Rooms',
    fields: [
      { key: 'event', label: 'Event', type: 'text', required: true },
      { key: 'starts_at', label: 'Starts', type: 'datetime', required: true },
      { key: 'ends_at', label: 'Ends', type: 'datetime', required: true },
      { key: 'room', label: 'Room', type: 'select', options: ['Oak', 'Pine'] },
    ],
    tree: {
      kind: 'stack',
      children: [
        { kind: 'schedule', props: { title: 'Today', titleField: 'event', startField: 'starts_at', endField: 'ends_at', trackField: 'room', range: 'day' } },
      ],
    },
  })
  seed(id, [
    { _id: 'r_standup', event: 'Standup', starts_at: at('09:00'), ends_at: at('09:30'), room: 'Oak' },
    { _id: 'r_review', event: 'Review', starts_at: at('11:00'), ends_at: at('12:00'), room: 'Pine' },
  ])
  return id
}

describe('schedule', () => {
  it('act moveEvent moves a block to another time and room as one update_rows "(via act)", and one undo puts it back', async () => {
    const id = await composeRooms()
    render()
    const before = commands().length
    const result = await runAct([{ ref: 'Today', action: 'moveEvent', args: ['Standup', '13:00', 'Pine'] }])
    expect(result.error).toBeUndefined()
    expect(commands()).toHaveLength(before + 1)
    expect(commands().at(-1)).toMatchObject({ actor: 'agent', action: 'update_rows' })
    expect(commands().at(-1)?.summary).toMatch(/^Moved “Standup” to .* at 13:00, Pine in Rooms \(via act\)$/)
    expect(rowById(id, 'r_standup')).toMatchObject({ starts_at: at('13:00'), ends_at: at('13:30'), room: 'Pine' })
    undo()
    expect(rowById(id, 'r_standup')).toMatchObject({ starts_at: at('09:00'), ends_at: at('09:30'), room: 'Oak' })
  })

  it('act setEnd changes only the end', async () => {
    const id = await composeRooms()
    render()
    await runAct([{ ref: 'Today', action: 'setEnd', args: ['Review', '12:30'] }])
    expect(rowById(id, 'r_review')).toMatchObject({ starts_at: at('11:00'), ends_at: at('12:30') })
    expect(commands().at(-1)?.summary).toBe('Changed “Review” to end at 12:30 in Rooms (via act)')
  })

  it('refuses a time outside the hours shown, and nothing changes', async () => {
    const id = await composeRooms()
    render()
    const before = commands().length
    const result = await runAct([{ ref: 'Today', action: 'moveEvent', args: ['Standup', '23:00'] }])
    expect(result.ok).toBe(false)
    expect(commands()).toHaveLength(before)
    expect(rowById(id, 'r_standup').starts_at).toBe(at('09:00'))
  })

  it('keyboard: Right moves a block one step, Shift+Right moves its end, Down moves it to the next room; each is one undoable change', async () => {
    const id = await composeRooms()
    render()
    const block = () => document.querySelector<HTMLElement>('[aria-label^="Standup"]')!
    act(() => block().focus())
    key(block(), 'ArrowRight')
    expect(rowById(id, 'r_standup')).toMatchObject({ starts_at: at('09:30'), ends_at: at('10:00') })
    expect(commands().at(-1)).toMatchObject({ actor: 'human', action: 'update_rows' })
    key(block(), 'ArrowRight', { shiftKey: true })
    expect(rowById(id, 'r_standup')).toMatchObject({ starts_at: at('09:30'), ends_at: at('10:30') })
    key(block(), 'ArrowDown')
    expect(rowById(id, 'r_standup').room).toBe('Pine')
    // Delete never removes a row here.
    key(block(), 'Delete')
    expect(rowsOf(id)).toHaveLength(2)
    undo()
    expect(rowById(id, 'r_standup').room).toBe('Oak')
    undo()
    expect(rowById(id, 'r_standup').ends_at).toBe(at('10:00'))
  })
})

// ---------------------------------------------------------------- lanes

async function composeTasks(): Promise<string> {
  const id = await compose({
    title: 'Tasks',
    fields: [
      { key: 'task', label: 'Task', type: 'text', required: true },
      { key: 'status', label: 'Status', type: 'select', options: ['To do', 'Doing', 'Done'] },
    ],
    tree: { kind: 'lanes', props: { title: 'By status', groupByField: 'status', titleField: 'task' } },
  })
  seed(id, [
    { _id: 'r_a', task: 'Alpha', status: 'To do' },
    { _id: 'r_b', task: 'Bravo', status: 'To do' },
    { _id: 'r_c', task: 'Charlie', status: 'To do' },
  ])
  return id
}

describe('lanes', () => {
  it('act moveCard moves a card to another lane as one update_rows "(via act)", and one undo puts it back', async () => {
    const id = await composeTasks()
    render()
    const result = await runAct([{ ref: 'By status', action: 'moveCard', args: ['Bravo', 'Done'] }])
    expect(result.error).toBeUndefined()
    expect(rowById(id, 'r_b').status).toBe('Done')
    expect(commands().at(-1)).toMatchObject({ actor: 'agent', action: 'update_rows', summary: 'Moved “Bravo” to Done in Tasks (via act)' })
    undo()
    expect(rowById(id, 'r_b').status).toBe('To do')
  })

  it('after a reorder, act on a card title targets the right row', async () => {
    const id = await composeTasks()
    render()
    await runAct([{ ref: 'By status', action: 'moveCard', args: ['Charlie', 'To do', 1] }])
    expect(rowsOf(id).filter((row) => row.status === 'To do').map((row) => row.task)).toEqual(['Charlie', 'Alpha', 'Bravo'])
    await runAct([{ ref: 'By status', action: 'moveCard', args: ['Alpha', 'Doing'] }])
    expect(rowById(id, 'r_a').status).toBe('Doing')
    expect(rowById(id, 'r_c').status).toBe('To do')
    expect(rowById(id, 'r_b').status).toBe('To do')
  })

  it('keyboard: Space picks a card up, Right moves it a lane, Space drops it, as one undoable change', async () => {
    const id = await composeTasks()
    render()
    const card = () => document.querySelector<HTMLElement>('[data-row-key="r_a"]')!
    act(() => card().focus())
    const before = commands().length
    key(card(), ' ')
    key(card(), 'ArrowRight')
    key(card(), ' ')
    expect(rowById(id, 'r_a').status).toBe('Doing')
    expect(commands()).toHaveLength(before + 1)
    expect(commands().at(-1)).toMatchObject({ actor: 'human', summary: 'Moved “Alpha” to Doing in Tasks' })
    undo()
    expect(rowById(id, 'r_a').status).toBe('To do')
  })
})

// ---------------------------------------------------------------- canvas

async function composeIdeas(): Promise<string> {
  const id = await compose({
    title: 'Ideas',
    fields: [
      { key: 'idea', label: 'Idea', type: 'text', required: true },
      { key: 'x', label: 'X', type: 'number' },
      { key: 'y', label: 'Y', type: 'number' },
      { key: 'links', label: 'Links', type: 'reference', target: 'self', multiple: true },
    ],
    tree: { kind: 'canvas', props: { title: 'Map', titleField: 'idea', xField: 'x', yField: 'y', linksField: 'links' } },
  })
  seed(id, [
    { _id: 'r_launch1', idea: 'Launch', x: 0, y: 0 },
    { _id: 'r_adsrow', idea: 'Ads', x: 240, y: 0 },
    { _id: 'r_freebox', idea: 'Free spot' },
  ])
  return id
}

describe('canvas', () => {
  it('act moveNode saves the place as one update_rows "(via act)", and one undo puts it back', async () => {
    const id = await composeIdeas()
    render()
    const result = await runAct([{ ref: 'Map', action: 'moveNode', args: ['Ads', 300, 120] }])
    expect(result.error).toBeUndefined()
    expect(rowById(id, 'r_adsrow')).toMatchObject({ x: 300, y: 120 })
    expect(commands().at(-1)).toMatchObject({ actor: 'agent', summary: 'Moved “Ads” in Ideas (via act)' })
    undo()
    expect(rowById(id, 'r_adsrow')).toMatchObject({ x: 240, y: 0 })
  })

  it('a row with no place shows in a free spot and saves nothing until it moves', async () => {
    const id = await composeIdeas()
    render()
    expect(document.querySelector('[data-row-key="r_freebox"], [aria-label^="Free spot"]')).not.toBeNull()
    expect(rowById(id, 'r_freebox').x).toBeUndefined()
  })

  it('act connectNodes and disconnect each write one update_rows', async () => {
    const id = await composeIdeas()
    render()
    const joined = await runAct([{ ref: 'Map', action: 'connectNodes', args: ['Launch', 'Ads'] }])
    expect(joined.error).toBeUndefined()
    expect(rowById(id, 'r_launch1').links).toEqual(['r_adsrow'])
    expect(commands().at(-1)?.summary).toBe('Joined “Launch” to “Ads” in Ideas (via act)')
    const again = await runAct([{ ref: 'Map', action: 'connectNodes', args: ['Ads', 'Launch'] }])
    expect(again.ok).toBe(false)
    await runAct([{ ref: 'Map', action: 'disconnect', args: ['Ads', 'Launch'] }])
    expect(rowById(id, 'r_launch1').links ?? []).toEqual([])
    undo()
    expect(rowById(id, 'r_launch1').links).toEqual(['r_adsrow'])
  })

  // Choosing the box to join uses where boxes sit on screen, which jsdom
  // does not lay out; the browser check covers C, an arrow, and Enter.
  it('keyboard: Alt+Right moves a box as one undoable change, and C then Escape joins nothing', async () => {
    const id = await composeIdeas()
    render()
    const box = () => document.querySelector<HTMLElement>('[aria-label^="Launch"]')!
    act(() => box().focus())
    key(box(), 'ArrowRight', { altKey: true })
    expect((rowById(id, 'r_launch1').x as number) > 0).toBe(true)
    expect(commands().at(-1)).toMatchObject({ actor: 'human', summary: 'Moved “Launch” in Ideas' })
    const before = commands().length
    key(box(), 'c')
    key(box(), 'Escape')
    expect(commands()).toHaveLength(before)
    undo()
    expect(rowById(id, 'r_launch1').x).toBe(0)
  })
})

// ---------------------------------------------------------------- dialog, row edit, swipe

const GUEST_FIELDS = [
  { key: 'name', label: 'Name', type: 'text', required: true },
  { key: 'meal', label: 'Meal', type: 'select', options: ['Fish', 'Veg'] },
]

describe('a new_row dialog', () => {
  it('keeps its input as a draft until Save, and one act call adds one row "(via act)" with its toast', async () => {
    const id = await compose({
      title: 'Guests',
      fields: GUEST_FIELDS,
      tree: {
        kind: 'stack',
        children: [
          { kind: 'dialog', props: { title: 'New guest', triggerLabel: 'Add guest' }, children: [{ kind: 'toast', props: { message: 'Guest added' } }] },
          { kind: 'list', props: { titleField: 'name' } },
        ],
      },
    })
    render()
    // A person types, then closes the window: nothing is saved, and the draft goes.
    await runAct([
      { ref: 'Add guest', action: 'press' },
      { ref: 'Name', action: 'setValue', args: ['Draft only'] },
    ])
    expect(rowsOf(id)).toHaveLength(0)
    act(() => byLabel('Close New guest').click())
    await act(async () => {})
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(rowsOf(id)).toHaveLength(0)
    const before = commands().length
    const result = await runAct([
      { ref: 'Add guest', action: 'press' },
      { ref: 'Name', action: 'setValue', args: ['Ann'] },
      { ref: 'Save', action: 'press' },
    ])
    expect(result.error).toBeUndefined()
    expect(rowsOf(id).map((row) => row.name)).toEqual(['Ann'])
    expect(commands()).toHaveLength(before + 1)
    expect(commands().at(-1)).toMatchObject({ actor: 'agent', action: 'add_rows' })
    expect(commands().at(-1)?.summary).toMatch(/\(via act\)$/)
    expect(document.body.textContent).toContain('Guest added')
    await act(async () => {})
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('the reopened window starts empty after a close', async () => {
    await compose({
      title: 'Guests',
      fields: GUEST_FIELDS,
      tree: { kind: 'dialog', props: { title: 'New guest', triggerLabel: 'Add guest' } },
    })
    render()
    await runAct([
      { ref: 'Add guest', action: 'press' },
      { ref: 'Name', action: 'setValue', args: ['Gone'] },
    ])
    act(() => byLabel('Close New guest').click())
    await act(async () => {})
    await runAct([{ ref: 'Add guest', action: 'press' }])
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!
    expect(input.value).toBe('')
  })
})

async function composeGuestList(children: unknown[]): Promise<string> {
  const id = await compose({ title: 'Guests', fields: GUEST_FIELDS, tree: { kind: 'list', props: { title: 'Guest list', titleField: 'name' }, children } })
  seed(id, [
    { _id: 'r_ann', name: 'Ann', meal: 'Fish' },
    { _id: 'r_bo', name: 'Bo', meal: 'Veg' },
  ])
  return id
}

describe('row edit', () => {
  it('Edit in the row menu opens the row in a dialog; one act call saves one update_rows "(via act)", and one undo reverts it', async () => {
    const id = await composeGuestList([{ kind: 'row_menu', props: { actions: ['edit', 'delete'] } }])
    render()
    const before = commands().length
    const result = await runAct([
      { ref: 'Actions for Ann', action: 'press', args: ['Edit'] },
      { ref: 'Name', action: 'setValue', args: ['Anna'] },
      { ref: 'Save', action: 'press' },
    ])
    expect(result.error).toBeUndefined()
    expect(commands()).toHaveLength(before + 1)
    expect(commands().at(-1)).toMatchObject({ actor: 'agent', action: 'update_rows', summary: 'Edited “Ann” in Guests (via act)' })
    expect(rowById(id, 'r_ann')).toMatchObject({ name: 'Anna', meal: 'Fish' })
    undo()
    expect(rowById(id, 'r_ann').name).toBe('Ann')
  })

  it('the edit window starts with the row values, and closing it saves nothing', async () => {
    const id = await composeGuestList([{ kind: 'row_menu' }])
    render()
    await runAct([{ ref: 'Actions for Bo', action: 'press', args: ['Edit'] }])
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!
    expect(input.value).toBe('Bo')
    const before = commands().length
    await runAct([{ ref: 'Name', action: 'setValue', args: ['Changed'] }])
    act(() => document.querySelector<HTMLElement>('[role="dialog"] [aria-label^="Close"]')!.click())
    await act(async () => {})
    expect(commands()).toHaveLength(before)
    expect(rowById(id, 'r_bo').name).toBe('Bo')
  })

  it('an edit that clears a required field is refused with a message, and nothing changes', async () => {
    const id = await composeGuestList([{ kind: 'row_menu' }])
    render()
    const result = await runAct([
      { ref: 'Actions for Ann', action: 'press', args: ['Edit'] },
      { ref: 'Name', action: 'setValue', args: [''] },
      { ref: 'Save', action: 'press' },
    ])
    expect(result.ok).toBe(false)
    expect(rowById(id, 'r_ann').name).toBe('Ann')
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Could not submit')
  })
})

describe('swipe_actions', () => {
  // A swipe opens as far as its actions are wide; jsdom lays nothing out.
  const measure = Element.prototype.getBoundingClientRect
  beforeEach(() => {
    Element.prototype.getBoundingClientRect = function () {
      return { x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 40, width: 120, height: 40, toJSON: () => ({}) } as DOMRect
    }
  })
  afterEach(() => {
    Element.prototype.getBoundingClientRect = measure
  })

  it('act showActions then Edit opens the edit window, and Save writes one update_rows "(via act)"', async () => {
    const id = await composeGuestList([{ kind: 'swipe_actions' }])
    render()
    const result = await runAct([
      { ref: 'Guest list', action: 'showActions', args: ['Bo'] },
      { ref: 'Edit Bo', action: 'press' },
      { ref: 'Meal', action: 'setValue', args: ['Fish'] },
      { ref: 'Save', action: 'press' },
    ])
    expect(result.error).toBeUndefined()
    expect(rowById(id, 'r_bo').meal).toBe('Fish')
    expect(commands().at(-1)?.summary).toBe('Edited “Bo” in Guests (via act)')
  })

  it('act cannot press a swiped Delete; it carries data-agent-confirm', async () => {
    const id = await composeGuestList([{ kind: 'swipe_actions' }])
    render()
    const result = await runAct([
      { ref: 'Guest list', action: 'showActions', args: ['Ann'] },
      { ref: 'Delete Ann', action: 'press' },
    ])
    expect(result.ok).toBe(false)
    expect(byLabel('Delete Ann').getAttribute('data-agent-confirm')).toContain('Deletes the row “Ann”')
    expect(rowsOf(id)).toHaveLength(2)
  })

  it('keyboard: Left shows a row\'s actions and Escape hides them', async () => {
    await composeGuestList([{ kind: 'swipe_actions' }])
    render()
    const row = document.querySelector<HTMLElement>('[data-row-key="r_ann"]')!
    const actions = () => row.querySelector<HTMLElement>('[aria-label="Delete Ann"]')!.closest('[inert], [aria-hidden="true"]')
    expect(actions()).not.toBeNull()
    act(() => row.focus())
    key(row, 'ArrowLeft')
    expect(actions()).toBeNull()
    // Left puts focus on the first action, so Escape comes from there.
    const focused = document.activeElement as HTMLElement
    expect(focused.getAttribute('aria-label')).toBe('Edit Ann')
    key(focused, 'Escape')
    expect(actions()).not.toBeNull()
    expect(document.activeElement).toBe(row)
  })

  it('after a swiped delete, focus moves to the next row', async () => {
    const id = await composeGuestList([{ kind: 'swipe_actions' }])
    render()
    act(() => byLabel('Delete Ann').click())
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((button) => button.textContent === 'Delete')!
    await act(async () => confirm.click())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(rowsOf(id).map((row) => row.name)).toEqual(['Bo'])
    expect(document.activeElement?.getAttribute('data-row-key')).toBe('r_bo')
  })
})

// ---------------------------------------------------------------- mention, command, tooltip

describe('mention_text', () => {
  it('saves the text and the rows it mentions, as one add_rows', async () => {
    const id = await compose({
      title: 'Notes',
      fields: [
        { key: 'note', label: 'Note', type: 'text', required: true },
        { key: 'people', label: 'People', type: 'reference', target: 'self', multiple: true },
      ],
      tree: { kind: 'stack', children: [{ kind: 'mention_text', props: { field: 'note', mentionsField: 'people' } }, { kind: 'submit', props: { label: 'Send' } }] },
    })
    seed(id, [{ _id: 'r_kimrow', note: 'Kim' }])
    render()
    const result = await runAct([
      { ref: 'Note', action: 'setValue', args: ['Ask @Kim about the venue'] },
      { ref: 'Send', action: 'press' },
    ])
    expect(result.error).toBeUndefined()
    const added = rowsOf(id).find((row) => row._id !== 'r_kimrow')!
    expect(added).toMatchObject({ note: 'Ask @Kim about the venue', people: ['r_kimrow'] })
  })
})

describe('command', () => {
  it('finds a row by name, then scrolls to it and focuses it', async () => {
    await compose({
      title: 'Guests',
      fields: GUEST_FIELDS,
      tree: {
        kind: 'stack',
        children: [{ kind: 'command', props: { label: 'Find a guest' } }, { kind: 'list', props: { titleField: 'name' }, children: [{ kind: 'swipe_actions' }] }],
      },
    })
    seed(useBoardStore.getState().document.widgets[0].id, [
      { _id: 'r_ann', name: 'Ann' },
      { _id: 'r_bo', name: 'Bo' },
    ])
    render()
    const before = commands().length
    const result = await runAct([
      { ref: 'Find a guest', action: 'setQuery', args: ['Bo'] },
      { ref: 'Find a guest', action: 'run', args: ['Bo'] },
    ])
    expect(result.error).toBeUndefined()
    expect(document.activeElement?.getAttribute('data-row-key')).toBe('r_bo')
    // Nothing changes: finding a row is not an edit.
    expect(commands()).toHaveLength(before)
  })

  it('says so when the row is not shown, such as on a closed tab', async () => {
    const id = await compose({
      title: 'Guests',
      fields: GUEST_FIELDS,
      tree: {
        kind: 'stack',
        children: [
          { kind: 'command', props: { label: 'Find a guest' } },
          { kind: 'tabs', props: { labels: ['Intro', 'Guests'] }, children: [{ kind: 'text', props: { markdown: 'Hello' } }, { kind: 'list', props: { titleField: 'name' } }] },
        ],
      },
    })
    seed(id, [{ _id: 'r_ann', name: 'Ann' }])
    render()
    const result = await runAct([
      { ref: 'Find a guest', action: 'setQuery', args: ['Ann'] },
      { ref: 'Find a guest', action: 'run', args: ['Ann'] },
    ])
    expect(JSON.stringify(result.error)).toContain('“Ann” is not shown here right now')
    expect(document.body.textContent).toContain('“Ann” is not shown here right now')
  })
})

describe('tooltip', () => {
  it('names its button and carries the hint as its description', async () => {
    await compose({
      title: 'Invoice',
      fields: GUEST_FIELDS,
      tree: { kind: 'stack', children: [{ kind: 'tooltip', props: { text: 'Only used for the invoice.', label: 'About email' } }] },
    })
    render()
    expect(byLabel('About email').getAttribute('aria-description')).toBe('Only used for the invoice.')
  })
})

// ---------------------------------------------------------------- a long page

describe('a board with more than 100 snapshot entries', () => {
  it('query({within}) still reaches every widget', async () => {
    const big = await compose({
      title: 'Big list',
      fields: GUEST_FIELDS,
      tree: { kind: 'list', props: { title: 'Everyone', titleField: 'name' }, children: [{ kind: 'row_menu', props: { actions: ['duplicate'] } }] },
    })
    seed(
      big,
      Array.from({ length: 110 }, (_, index) => ({ _id: `r_g${index}`, name: `Guest ${index}` })),
    )
    await composeTasks()
    render()
    const shot = (await snapshot()) as unknown as { components?: unknown[] } | unknown[]
    const text = JSON.stringify(shot)
    expect(text).toContain('"more"')
    const lanes = (await query({ within: 'By status' })) as unknown as Array<{ label: string; items: Array<{ label: string }> }>
    expect(JSON.stringify(lanes)).toContain('Charlie')
    const last = await query({ within: 'Actions for Guest 109' })
    expect(JSON.stringify(last)).toContain('Guest 109')
    const moved = await runAct([{ ref: 'By status', action: 'moveCard', args: ['Alpha', 'Done'] }])
    expect(moved.ok).toBe(true)
  })
})

describe('gantt', () => {
  it('a row that gains rows under it after the gantt draws starts open', async () => {
    const id = await compose({
      title: 'Plan',
      fields: [
        { key: 'name', label: 'Name', type: 'text', required: true },
        { key: 'start', label: 'Start', type: 'date' },
        { key: 'end', label: 'End', type: 'date' },
        { key: 'parent', label: 'Under', type: 'reference', target: 'self' },
      ],
      tree: { kind: 'gantt', props: { title: 'Phases', titleField: 'name', startField: 'start', endField: 'end', parentField: 'parent' } },
    })
    seed(id, [
      { _id: 'r_design1', name: 'Design', start: '2026-11-02', end: '2026-11-06' },
      { _id: 'r_build01', name: 'Build', start: '2026-11-09', end: '2026-11-13' },
    ])
    render()
    const names = () => [...document.querySelectorAll('[data-slot="waterfall-row"]')].map((row) => row.textContent)
    expect(names().some((text) => text?.startsWith('Build'))).toBe(true)
    // Build moves under Design after the gantt has drawn.
    act(() => seed(id, [
      { _id: 'r_design1', name: 'Design', start: '2026-11-02', end: '2026-11-06' },
      { _id: 'r_build01', name: 'Build', start: '2026-11-09', end: '2026-11-13', parent: 'r_design1' },
    ]))
    const design = [...document.querySelectorAll('[data-slot="waterfall-row"]')].find((row) => row.textContent?.startsWith('Design'))!
    expect(design.getAttribute('aria-expanded')).toBe('true')
    expect(names().some((text) => text?.startsWith('Build'))).toBe(true)
    // A person closes it with Left, and it stays closed.
    key(design, 'ArrowLeft')
    expect(design.getAttribute('aria-expanded')).toBe('false')
    expect(names().some((text) => text?.startsWith('Build'))).toBe(false)
  })
})
