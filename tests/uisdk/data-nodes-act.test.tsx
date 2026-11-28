import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Row, ViewWidget, Widget } from '../../src/model/types'
import { useBoardStore } from '../../src/store/boardStore'
import { getAgentBridge } from '../../src/uisdk/agent'
import { OPERATE_TOOLS } from '../../src/webmcp/tools/operate'
import { composeView } from '../../src/webmcp/tools/view'
import { ViewWidgetView } from '../../src/widgets/ViewWidget'
import { WidgetShell } from '../../src/widgets/WidgetShell'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/*
 * Data nodes driven through `act`, the keyboard, and the pointer, as the
 * agent and people drive them. Each change is one log entry and one undo
 * step; an agent change ends "(via act)". A node that reads another widget
 * refuses every edit, and nothing changes.
 */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const reactTest = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
// jsdom has no getAnimations; popups wait on it when they close.
Element.prototype.getAnimations ??= () => []
Element.prototype.scrollIntoView ??= () => {}

const actTool = OPERATE_TOOLS.find((tool) => tool.name === 'act')!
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

async function runAct(steps: unknown[]) {
  reactTest.IS_REACT_ACT_ENVIRONMENT = false
  try {
    return await executeTool(actTool, { steps })
  } finally {
    reactTest.IS_REACT_ACT_ENVIRONMENT = true
    await act(async () => {})
  }
}

async function snapshot() {
  reactTest.IS_REACT_ACT_ENVIRONMENT = false
  try {
    return JSON.stringify(await executeTool(snapshotTool, {}))
  } finally {
    reactTest.IS_REACT_ACT_ENVIRONMENT = true
  }
}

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

function key(element: Element, name: string) {
  act(() => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
  })
}

async function compose(input: Record<string, unknown>): Promise<string> {
  const result = await executeTool(composeView, input)
  expect(result.error).toBeUndefined()
  return result.widgetId as string
}

const RENOVATION_FIELDS = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'parent', label: 'Room', type: 'reference', target: 'self' },
  { key: 'done', label: 'Done', type: 'boolean' },
]

async function composeRenovation(): Promise<string> {
  const id = await compose({
    title: 'Renovation',
    fields: RENOVATION_FIELDS,
    tree: {
      kind: 'tree',
      props: { title: 'Rooms and tasks', titleField: 'name', parentField: 'parent', checkField: 'done' },
      children: [{ kind: 'row_menu' }],
    },
  })
  seed(id, [
    { _id: 'r_kitchen', name: 'Kitchen' },
    { _id: 'r_k_paint', name: 'Paint', parent: 'r_kitchen' },
    { _id: 'r_k_tiles', name: 'Tiles', parent: 'r_kitchen' },
    { _id: 'r_bath_row', name: 'Bathroom' },
    { _id: 'r_b_paint', name: 'Paint', parent: 'r_bath_row' },
    { _id: 'r_bedroom', name: 'Bedroom' },
  ])
  return id
}

const OUT_FIELDS = [
  { key: 'person', label: 'Person', type: 'select', options: ['Ana', 'Ben', 'Chi', 'Dev'] },
  { key: 'start', label: 'First day', type: 'date' },
  { key: 'end', label: 'Last day', type: 'date' },
]

async function composeTeamCalendar(): Promise<string> {
  const id = await compose({
    title: 'Team time off',
    fields: OUT_FIELDS,
    tree: { kind: 'calendar', props: { title: 'Who is out', dateField: 'start', endField: 'end', titleField: 'person' } },
  })
  seed(id, [
    { _id: 'r_ana_row', person: 'Ana', start: '2026-11-10', end: '2026-11-12' },
    { _id: 'r_ben_row', person: 'Ben', start: '2026-11-20', end: '2026-11-20' },
  ])
  return id
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 28, 12, 0))
  resetBoard(emptyBoard())
  window.matchMedia ??= (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe('tree', () => {
  it('act setChecked writes one update_rows "(via act)" and one undo step', async () => {
    const id = await composeRenovation()
    render()
    const before = commands().length
    const result = await runAct([{ ref: 'Rooms and tasks', action: 'setChecked', args: ['Paint (in Kitchen)', true] }])
    expect(result.error).toBeUndefined()
    expect(commands()).toHaveLength(before + 1)
    expect(commands().at(-1)).toMatchObject({ actor: 'agent', action: 'update_rows', summary: 'Checked “Paint” in Renovation (via act)' })
    expect(rowById(id, 'r_k_paint').done).toBe(true)
    expect(rowById(id, 'r_b_paint').done).toBeUndefined()
    undo()
    expect(rowById(id, 'r_k_paint').done).toBeUndefined()
  })

  it('act moveRow nests a row as one update_rows, and one undo puts it back', async () => {
    const id = await composeRenovation()
    render()
    const before = commands().length
    const result = await runAct([{ ref: 'Rooms and tasks', action: 'moveRow', args: ['Tiles', 'Bathroom', 1] }])
    expect(result.error).toBeUndefined()
    expect(commands()).toHaveLength(before + 1)
    expect(commands().at(-1)).toMatchObject({ actor: 'agent', action: 'update_rows', summary: 'Moved “Tiles” under “Bathroom” in Renovation (via act)' })
    expect(rowById(id, 'r_k_tiles').parent).toBe('r_bath_row')
    // First among the bathroom's rows, before its paint.
    const order = rowsOf(id).map((row) => row._id)
    expect(order.indexOf('r_k_tiles')).toBeLessThan(order.indexOf('r_b_paint'))
    undo()
    expect(rowById(id, 'r_k_tiles').parent).toBe('r_kitchen')
  })

  it('after a reorder, act on a row label targets the right row', async () => {
    const id = await composeRenovation()
    render()
    expect((await runAct([{ ref: 'Rooms and tasks', action: 'moveRow', args: ['Paint (in Kitchen)', 'Bedroom'] }])).error).toBeUndefined()
    // "Paint (in Kitchen)" is now "Paint (in Bedroom)"; the bathroom's paint keeps its name.
    expect(await snapshot()).toContain('Paint (in Bedroom)')
    expect((await runAct([{ ref: 'Rooms and tasks', action: 'setChecked', args: ['Paint (in Bedroom)', true] }])).error).toBeUndefined()
    expect(rowById(id, 'r_k_paint')).toMatchObject({ parent: 'r_bedroom', done: true })
    expect(rowById(id, 'r_b_paint').done).toBeUndefined()
    // A name that fits two rows is refused, and names both.
    const both = await runAct([{ ref: 'Rooms and tasks', action: 'setChecked', args: ['Paint', false] }])
    expect(JSON.stringify(both.error)).toContain('Paint (in Bathroom)')
  })

  it('keyboard: Space checks a row, and Enter, the arrows, and Enter nest it, each one undoable change', async () => {
    const id = await composeRenovation()
    render()
    const rowOf = (text: string) =>
      [...document.querySelectorAll('[role="treeitem"]')].find((item) => item.textContent?.startsWith(text))!
    const before = commands().length
    key(rowOf('Bedroom'), ' ')
    expect(rowById(id, 'r_bedroom').done).toBe(true)
    expect(commands()).toHaveLength(before + 1)
    expect(commands().at(-1)).toMatchObject({ actor: 'human', action: 'update_rows' })

    // Pick up Bedroom, move it up past the bathroom's paint, in one level, and drop it.
    const bedroom = rowOf('Bedroom')
    act(() => (bedroom as HTMLElement).focus())
    key(bedroom, 'Enter')
    key(rowOf('Bedroom'), 'ArrowUp')
    key(rowOf('Bedroom'), 'ArrowRight')
    key(rowOf('Bedroom'), 'Enter')
    expect(commands()).toHaveLength(before + 2)
    expect(commands().at(-1)).toMatchObject({ actor: 'human', action: 'update_rows' })
    expect(rowById(id, 'r_bedroom').parent).toBe('r_bath_row')
    undo()
    expect(rowById(id, 'r_bedroom').parent).toBeUndefined()
  })

  it('a row menu duplicates through act, and its delete is refused', async () => {
    const id = await composeRenovation()
    render()
    const before = commands().length
    const duplicate = await runAct([{ ref: 'Actions for Bedroom', action: 'press', args: ['Duplicate'] }])
    expect(duplicate.error).toBeUndefined()
    expect(commands()).toHaveLength(before + 1)
    expect(commands().at(-1)).toMatchObject({ actor: 'agent', action: 'add_rows', summary: 'Duplicated “Bedroom” in “Renovation” (via act)' })
    expect(rowsOf(id).filter((row) => row.name === 'Bedroom')).toHaveLength(2)

    const refused = await runAct([{ ref: 'Actions for Kitchen', action: 'press', args: ['Delete'] }])
    expect(JSON.stringify(refused)).toContain('Needs a person: \\"Deletes the row “Kitchen” from Renovation')
    expect(commands()).toHaveLength(before + 1)
    expect(rowsOf(id).some((row) => row._id === 'r_kitchen')).toBe(true)
  })
})

describe('calendar', () => {
  it('act moveEvent moves a span as one update_rows "(via act)", and one undo puts it back', async () => {
    const id = await composeTeamCalendar()
    render()
    const before = commands().length
    const result = await runAct([{ ref: 'Who is out', action: 'moveEvent', args: ['Ana', '2026-12-01'] }])
    expect(result.error).toBeUndefined()
    expect(commands()).toHaveLength(before + 1)
    expect(commands().at(-1)).toMatchObject({ actor: 'agent', action: 'update_rows' })
    expect(commands().at(-1)!.summary).toMatch(/^Moved “Ana” to .+ in Team time off \(via act\)$/)
    expect(rowById(id, 'r_ana_row')).toMatchObject({ start: '2026-12-01', end: '2026-12-03' })
    undo()
    expect(rowById(id, 'r_ana_row')).toMatchObject({ start: '2026-11-10', end: '2026-11-12' })
  })

  it('keyboard: Enter, Right, Enter moves a row one day, as one undoable change', async () => {
    const id = await composeTeamCalendar()
    render()
    const chip = [...document.querySelectorAll('[role="listitem"]')].find((item) => item.textContent === 'Ben')!
    act(() => (chip as HTMLElement).focus())
    const before = commands().length
    key(chip, 'Enter')
    const moving = [...document.querySelectorAll('[data-moving]')].find((item) => item.textContent === 'Ben')!
    key(moving, 'ArrowRight')
    key([...document.querySelectorAll('[data-moving]')].find((item) => item.textContent === 'Ben')!, 'Enter')
    expect(commands()).toHaveLength(before + 1)
    expect(commands().at(-1)).toMatchObject({ actor: 'human', action: 'update_rows' })
    expect(rowById(id, 'r_ben_row')).toMatchObject({ start: '2026-11-21', end: '2026-11-21' })
    // Focus follows the row to its new day, so the keyboard user can go on.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(document.activeElement?.textContent).toBe('Ben')
    expect(document.activeElement?.closest('[role="list"]')?.getAttribute('aria-label')).toBe('Sat, Nov 21')
    undo()
    expect(rowById(id, 'r_ben_row').start).toBe('2026-11-20')
  })

  it('setMonth changes the month shown, and logs nothing', async () => {
    await composeTeamCalendar()
    render()
    const before = commands().length
    expect((await runAct([{ ref: 'Who is out', action: 'setMonth', args: ['2026-12'] }])).error).toBeUndefined()
    expect(document.body.textContent).toContain('December 2026')
    expect(commands()).toHaveLength(before)
  })
})

describe('a node with source is read-only', () => {
  it('refuses tree, calendar, and grid edits through act, and nothing changes', async () => {
    const renovation = await composeRenovation()
    const calendar = await composeTeamCalendar()
    await compose({
      title: 'Overview',
      tree: {
        kind: 'stack',
        children: [
          { kind: 'tree', props: { title: 'Read tree', titleField: 'name', parentField: 'parent', checkField: 'done', source: renovation } },
          { kind: 'calendar', props: { title: 'Read calendar', dateField: 'start', endField: 'end', titleField: 'person', source: calendar } },
          { kind: 'grid_table', props: { title: 'Read grid', columns: ['person', 'start'], source: calendar } },
        ],
      },
    })
    render()
    const before = { commands: commands().length, renovation: structuredClone(rowsOf(renovation)), calendar: structuredClone(rowsOf(calendar)) }

    const check = await runAct([{ ref: 'Read tree', action: 'setChecked', args: ['Tiles', true] }])
    expect(JSON.stringify(check.error)).toContain('read-only')
    const move = await runAct([{ ref: 'Read tree', action: 'moveRow', args: ['Tiles', 'Bathroom'] }])
    expect(JSON.stringify(move.error)).toContain('read-only')
    const shift = await runAct([{ ref: 'Read calendar', action: 'moveEvent', args: ['Ana', '2026-11-11'] }])
    expect(JSON.stringify(shift.error)).toContain('read-only')
    const cell = await runAct([{ ref: 'Read grid', action: 'setCell', args: ['Ana', 'First day', '2026-11-11'] }])
    expect(JSON.stringify(cell.error)).toContain('read-only')

    expect(commands()).toHaveLength(before.commands)
    expect(rowsOf(renovation)).toEqual(before.renovation)
    expect(rowsOf(calendar)).toEqual(before.calendar)
    // A source node shows no row menu, so there is no delete to press.
    expect((await snapshot()).split('Actions for Tiles')).toHaveLength(2)
  })
})

describe('grid_table, list, and confirm', () => {
  it('act setCell on an own grid writes one update_rows "(via act)"', async () => {
    const id = await compose({
      title: 'Applications',
      fields: [
        { key: 'company', label: 'Company', type: 'text' },
        { key: 'stage', label: 'Stage', type: 'select', options: ['Applied', 'Interview'] },
      ],
      tree: { kind: 'grid_table', props: { title: 'All applications' } },
    })
    seed(id, [{ _id: 'r_a1_row', company: 'Acme', stage: 'Applied' }])
    render()
    const before = commands().length
    expect((await runAct([{ ref: 'All applications', action: 'setCell', args: ['Acme', 'Stage', 'Interview'] }])).error).toBeUndefined()
    expect(commands()).toHaveLength(before + 1)
    expect(commands().at(-1)).toMatchObject({ actor: 'agent', summary: 'Set Stage for “Acme” in Applications (via act)' })
    expect(rowById(id, 'r_a1_row').stage).toBe('Interview')
    undo()
    expect(rowById(id, 'r_a1_row').stage).toBe('Applied')
  })

  it('a list shows its rows as items, pages through UI SDK Pagination, and searches', async () => {
    const id = await compose({
      title: 'Contacts',
      fields: [{ key: 'name', label: 'Name', type: 'text' }],
      tree: {
        kind: 'list',
        props: { title: 'People', titleField: 'name', search: true, sort: { field: 'name' } },
        children: [{ kind: 'pagination', props: { pageSize: 10 } }],
      },
    })
    seed(
      id,
      Array.from({ length: 25 }, (_, index) => ({ _id: `p${index}`, name: `Person ${String(index + 1).padStart(2, '0')}` })),
    )
    render()
    const text = () => document.body.textContent ?? ''
    expect(text()).toContain('Person 01')
    expect(text()).not.toContain('Person 11')
    expect((await runAct([{ ref: 'Pages of People', action: 'setPage', args: [3] }])).error).toBeUndefined()
    expect(text()).toContain('Person 25')
    expect(text()).not.toContain('Person 01')
    expect((await runAct([{ ref: 'Search People', action: 'setValue', args: ['Person 07'] }])).error).toBeUndefined()
    expect(text()).toContain('Person 07')
    expect(text()).not.toContain('Person 25')
    expect(commands().filter((command) => command.action !== 'compose_view')).toHaveLength(0)
  })

  it('act cannot press a submit wrapped in confirm; a person confirms it', async () => {
    const id = await compose({
      title: 'Order',
      fields: [{ key: 'item', label: 'Item', type: 'text' }],
      tree: {
        kind: 'stack',
        children: [
          { kind: 'text_input', props: { field: 'item' } },
          { kind: 'confirm', props: { title: 'Send the order?', confirmLabel: 'Send' }, children: [{ kind: 'submit', props: { label: 'Send order' } }] },
        ],
      },
    })
    render()
    await runAct([{ ref: 'Order > Item', action: 'setValue', args: ['Chairs'] }])
    const refused = await runAct([{ ref: 'Send order', action: 'press' }])
    expect(refused.error ?? refused).toBeTruthy()
    expect(JSON.stringify(refused)).toContain('A person must confirm this.')
    expect(rowsOf(id)).toHaveLength(0)

    const button = [...document.querySelectorAll('button')].find((candidate) => candidate.textContent === 'Send order')!
    act(() => button.click())
    const send = [...document.querySelectorAll('button')].find((candidate) => candidate.textContent === 'Send')!
    await act(async () => send.click())
    expect(rowsOf(id)).toHaveLength(1)
    expect(rowsOf(id)[0]).toMatchObject({ item: 'Chairs', _createdBy: 'human' })
  })

  it('a closed confirm or delete dialog gives focus back to the button that opened it', async () => {
    await compose({
      title: 'Order',
      fields: [{ key: 'item', label: 'Item', type: 'text', required: true }],
      tree: {
        kind: 'stack',
        children: [
          { kind: 'text_input', props: { field: 'item' } },
          { kind: 'list', props: { title: 'Sent', titleField: 'item' }, children: [{ kind: 'row_menu' }] },
          { kind: 'confirm', props: { title: 'Send the order?', confirmLabel: 'Send' }, children: [{ kind: 'submit', props: { label: 'Send order' } }] },
        ],
      },
    })
    render()
    const buttonNamed = (name: string) =>
      [...document.querySelectorAll('button')].find((candidate) => candidate.textContent === name || candidate.getAttribute('aria-label') === name)!
    const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

    const opener = buttonNamed('Send order')
    act(() => opener.focus())
    act(() => opener.click())
    await settle()
    await act(async () => buttonNamed('Cancel').click())
    await settle()
    expect(document.activeElement).toBe(opener)

    // A failed submit shows an error; a later good one clears it. The button
    // stays the same element, so focus comes back to it both times.
    act(() => opener.click())
    await settle()
    await act(async () => buttonNamed('Send').click())
    await settle()
    expect(document.body.textContent).toContain('Could not submit')
    expect(document.activeElement).toBe(opener)
    // jsdom joins the label and its required mark with no space, so use the input's ref.
    const input = (JSON.parse(await snapshot()) as Array<{ ref: string; component: string }>).find((entry) => entry.component === 'input')!
    expect((await runAct([{ ref: input.ref, action: 'setValue', args: ['Chairs'] }])).error).toBeUndefined()
    act(() => opener.focus())
    act(() => opener.click())
    await settle()
    await act(async () => buttonNamed('Send').click())
    await settle()
    expect(document.body.textContent).not.toContain('Could not submit')
    expect(opener.isConnected).toBe(true)
    expect(document.activeElement).toBe(opener)
  })
})
