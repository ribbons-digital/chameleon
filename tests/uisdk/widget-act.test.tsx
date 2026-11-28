import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Widget } from '../../src/model/types'
import { useBoardStore } from '../../src/store/boardStore'
import { getAgentBridge } from '../../src/uisdk/agent'
import { ChartWidgetView } from '../../src/widgets/ChartWidget'
import { ChecklistWidgetView } from '../../src/widgets/ChecklistWidget'
import { FormWidgetView } from '../../src/widgets/FormWidget'
import { KanbanWidgetView } from '../../src/widgets/KanbanWidget'
import { NoteWidget } from '../../src/widgets/NoteWidget'
import { TableWidgetView } from '../../src/widgets/TableWidget'
import { WidgetShell } from '../../src/widgets/WidgetShell'
import { addRows } from '../../src/webmcp/tools/data'
import { OPERATE_TOOLS } from '../../src/webmcp/tools/operate'
import { addWidget } from '../../src/webmcp/tools/widgets'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/*
 * Stage 2: one `act` change on each widget type, driven through the agent
 * bridge against the real widget, as the agent drives it on the board.
 * Each change must log one agent entry ending "(via act)", and one undo
 * must reverse it.
 */

// Tell React this is a test environment, so act() runs without warnings.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const actTool = OPERATE_TOOLS.find((tool) => tool.name === 'act')!
const queryTool = OPERATE_TOOLS.find((tool) => tool.name === 'query')!

let root: Root | undefined

function View({ widget }: { widget: Widget }): ReactNode {
  switch (widget.type) {
    case 'checklist':
      return <ChecklistWidgetView widget={widget} />
    case 'form':
      return <FormWidgetView widget={widget} />
    case 'kanban':
      return <KanbanWidgetView widget={widget} />
    case 'table':
      return <TableWidgetView widget={widget} />
    case 'note':
      return <NoteWidget widget={widget} />
    case 'chart':
      return <ChartWidgetView widget={widget} />
  }
}

/** Renders every widget on the board in its shell, as the board does. */
function Board() {
  const widgets = useBoardStore((state) => state.document.widgets)
  return (
    <>
      {widgets.map((widget) => (
        <WidgetShell key={widget.id} widget={widget}>
          <View widget={widget} />
        </WidgetShell>
      ))}
    </>
  )
}

function render() {
  // The bridge must exist before the controls mount, as in main.tsx.
  getAgentBridge()
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(<Board />))
}

async function addWidgetWithRows(
  input: Record<string, unknown>,
  rows: Record<string, unknown>[] = [],
): Promise<string> {
  const added = await executeTool(addWidget, input)
  const widgetId = String(added.widgetId)
  if (rows.length > 0) await executeTool(addRows, { widgetId, rows })
  return widgetId
}

function widgetById(widgetId: string) {
  return useBoardStore.getState().document.widgets.find((widget) => widget.id === widgetId)
}

function rowsOf(widgetId: string) {
  return widgetById(widgetId)?.dataset?.rows ?? []
}

const reactTest = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }

/**
 * Runs `act` as the browser does. A step that sets a value waits until the
 * control shows it, so React must render while the call runs. Inside React's
 * test `act()`, React waits until the end to render, so the call runs
 * outside it, and React renders as it does in the page.
 */
async function runAct(input: unknown) {
  reactTest.IS_REACT_ACT_ENVIRONMENT = false
  try {
    return await executeTool(actTool, input)
  } finally {
    reactTest.IS_REACT_ACT_ENVIRONMENT = true
    await act(async () => {})
  }
}

/** Runs one act call and checks it became one agent log entry ending "(via act)". */
async function actOnce(steps: unknown[], summary: string) {
  const before = useBoardStore.getState().commands.length
  const result = await runAct({ steps })
  expect(result.error).toBeUndefined()
  expect(result.ok).toBe(true)
  const commands = useBoardStore.getState().commands
  expect(commands).toHaveLength(before + 1)
  expect(commands.at(-1)).toMatchObject({ actor: 'agent', summary, undone: false })
}

function undo() {
  act(() => {
    useBoardStore.getState().undo('human')
  })
}

beforeEach(() => {
  resetBoard(emptyBoard())
  // jsdom has no matchMedia; Astryx Markdown reads it for the theme.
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
})

describe('act on each widget type', () => {
  it('checklist: renames an item in place, then undo puts the name back', async () => {
    const widgetId = await addWidgetWithRows(
      { type: 'checklist', title: 'Venue checklist' },
      [{ text: 'Send invites', done: false }],
    )
    render()

    await actOnce(
      [{ ref: 'Venue checklist > Send invites', action: 'setValue', args: ['Send the invites'] }],
      'Renamed “Send invites” to “Send the invites” in Venue checklist (via act)',
    )
    expect(rowsOf(widgetId).map((row) => row.text)).toEqual(['Send the invites'])

    undo()
    expect(rowsOf(widgetId).map((row) => row.text)).toEqual(['Send invites'])
  })

  it('form: fills the fields and submits as one entry, then undo removes the row', async () => {
    const widgetId = await addWidgetWithRows({
      type: 'form',
      title: 'Blood sugar log',
      config: { submitLabel: 'Log reading' },
      fields: [
        // Optional, so the label has no "Required" mark, which jsdom joins to the label text.
        { key: 'reading', label: 'Blood sugar', type: 'number', required: false },
        { key: 'note', label: 'Note', type: 'text', required: false },
      ],
    })
    render()

    await actOnce(
      [
        { ref: 'Blood sugar log > Blood sugar', action: 'setValue', args: [104] },
        { ref: 'Blood sugar log > Note', action: 'setValue', args: ['after a walk'] },
        { ref: 'Log reading', action: 'press' },
      ],
      'Submitted “Blood sugar log” (via act)',
    )
    expect(rowsOf(widgetId)).toMatchObject([
      { reading: 104, note: 'after a walk', _createdBy: 'agent' },
    ])

    undo()
    expect(rowsOf(widgetId)).toHaveLength(0)
  })

  it('kanban: moves a card to another column, then undo moves it back', async () => {
    const widgetId = await addWidgetWithRows(
      {
        type: 'kanban',
        title: 'Job pipeline',
        fields: [
          { key: 'company', label: 'Company', type: 'text', required: true },
          {
            key: 'stage',
            label: 'Stage',
            type: 'select',
            required: false,
            options: ['Applied', 'Interview', 'Offer'],
          },
        ],
        config: { groupByField: 'stage', cardTitleField: 'company', cardDetailFields: [] },
      },
      [
        { company: 'Acme', stage: 'Applied' },
        { company: 'Globex', stage: 'Interview' },
      ],
    )
    render()

    await actOnce(
      [{ ref: 'Job pipeline > Cards', action: 'moveCard', args: ['Acme', 'Offer'] }],
      'Moved “Acme” to Offer (via act)',
    )
    expect(rowsOf(widgetId).find((row) => row.company === 'Acme')?.stage).toBe('Offer')

    undo()
    expect(rowsOf(widgetId).find((row) => row.company === 'Acme')?.stage).toBe('Applied')
  })

  it('table: edits a cell and pastes a block, each as one entry with one undo', async () => {
    const widgetId = await addWidgetWithRows(
      {
        type: 'table',
        title: 'Guest list',
        fields: [
          { key: 'name', label: 'Name', type: 'text', required: true },
          { key: 'party', label: 'Party size', type: 'number', required: false },
          {
            key: 'rsvp',
            label: 'RSVP',
            type: 'select',
            required: false,
            options: ['Yes', 'No', 'Maybe'],
          },
        ],
      },
      [
        { name: 'Ana Ruiz', party: 2, rsvp: 'Yes' },
        { name: 'Ben Okafor', party: 1 },
      ],
    )
    render()
    const cells = () => rowsOf(widgetId).map((row) => [row.name, row.party, row.rsvp])

    await actOnce(
      [{ ref: 'Guest list > Cells', action: 'setCell', args: ['Ben Okafor', 'RSVP', 'maybe'] }],
      'Set RSVP for “Ben Okafor” in Guest list (via act)',
    )
    expect(cells()).toEqual([
      ['Ana Ruiz', 2, 'Yes'],
      ['Ben Okafor', 1, 'Maybe'],
    ])

    await actOnce(
      [{ ref: 'Guest list > Cells', action: 'paste', args: ['Ana Ruiz', 'Party size', '4\tNo\n3\tYes'] }],
      'Pasted 4 cells into 2 rows of Guest list (via act)',
    )
    expect(cells()).toEqual([
      ['Ana Ruiz', 4, 'No'],
      ['Ben Okafor', 3, 'Yes'],
    ])

    undo()
    expect(cells()).toEqual([
      ['Ana Ruiz', 2, 'Yes'],
      ['Ben Okafor', 1, 'Maybe'],
    ])
    undo()
    expect(cells()).toEqual([
      ['Ana Ruiz', 2, 'Yes'],
      ['Ben Okafor', 1, undefined],
    ])
  })

  it('table: a bad value is refused and changes nothing', async () => {
    const widgetId = await addWidgetWithRows(
      {
        type: 'table',
        title: 'Guest list',
        fields: [
          { key: 'name', label: 'Name', type: 'text', required: true },
          { key: 'party', label: 'Party size', type: 'number', required: false },
        ],
      },
      [{ name: 'Ana Ruiz', party: 2 }],
    )
    render()
    const before = useBoardStore.getState().commands.length

    const result = await runAct({
      steps: [{ ref: 'Guest list > Cells', action: 'setCell', args: ['Ana Ruiz', 'Party size', 'lots'] }],
    })

    expect(result.ok).toBe(false)
    expect(JSON.stringify(result.error)).toContain('Party size')
    expect(rowsOf(widgetId)[0].party).toBe(2)
    expect(useBoardStore.getState().commands).toHaveLength(before)
  })

  it('note: replaces the text, then undo puts the old text back', async () => {
    const widgetId = await addWidgetWithRows({
      type: 'note',
      title: 'Plan notes',
      config: { markdown: 'Confirm the caterer.' },
    })
    render()
    const markdown = () => {
      const widget = widgetById(widgetId)
      return widget?.type === 'note' ? widget.config.markdown : undefined
    }

    await actOnce(
      [{ ref: 'Plan notes > Note text', action: 'setValue', args: ['Confirm the band.'] }],
      'Edited note “Plan notes” (via act)',
    )
    expect(markdown()).toBe('Confirm the band.')

    undo()
    expect(markdown()).toBe('Confirm the caterer.')
  })

  it('chart: the agent reads its points, and an edit changes nothing', async () => {
    const formId = await addWidgetWithRows(
      {
        type: 'form',
        title: 'Blood sugar log',
        fields: [
          { key: 'reading', label: 'Blood sugar', type: 'number', required: true },
          { key: 'taken_on', label: 'Date', type: 'date', required: false },
        ],
      },
      [
        { reading: 96, taken_on: '2026-11-25' },
        { reading: 132, taken_on: '2026-11-26' },
      ],
    )
    await addWidgetWithRows({
      type: 'chart',
      title: 'Readings over time',
      config: {
        chartType: 'line',
        xField: 'taken_on',
        yFields: ['reading'],
        sourceWidgetId: formId,
        aggregate: 'none',
      },
    })
    render()

    const query = await executeTool(queryTool, { within: 'Readings over time' })
    expect(JSON.stringify(query)).toContain('2026-11-25: Blood sugar 96')
    expect(JSON.stringify(query)).toContain('2026-11-26: Blood sugar 132')

    const state = useBoardStore.getState()
    const version = state.document.stateVersion
    const commandCount = state.commands.length
    const result = await runAct({
      steps: [{ ref: 'Chart points', action: 'setValue', args: ['200'] }],
    })

    expect(result.ok).toBe(false)
    expect(useBoardStore.getState().document.stateVersion).toBe(version)
    expect(useBoardStore.getState().commands).toHaveLength(commandCount)
    expect(rowsOf(formId).map((row) => row.reading)).toEqual([96, 132])
  })
})

describe('delete controls need a person', () => {
  it('refuses a delete marked data-agent-confirm, says what to do, and changes nothing', async () => {
    const widgetId = await addWidgetWithRows(
      { type: 'checklist', title: 'Venue checklist' },
      [{ text: 'Order cake', done: false }],
    )
    render()
    const button = document.querySelector('button[aria-label="Delete Order cake"]')
    expect(button?.getAttribute('data-agent-confirm')).toBe('Deletes “Order cake” from Venue checklist')
    const state = useBoardStore.getState()
    const version = state.document.stateVersion
    const commandCount = state.commands.length

    const result = await runAct({ steps: [{ ref: 'Delete Order cake', action: 'press' }] })

    expect(result.ok).toBe(false)
    const message = JSON.stringify(result.error)
    expect(message).toContain('Needs a person')
    expect(message).toContain('delete_rows')
    expect(rowsOf(widgetId).map((row) => row.text)).toEqual(['Order cake'])
    expect(useBoardStore.getState().document.stateVersion).toBe(version)
    expect(useBoardStore.getState().commands).toHaveLength(commandCount)
  })

  it('refuses the widget delete button too', async () => {
    const widgetId = await addWidgetWithRows({ type: 'note', title: 'Plan notes' })
    render()

    const result = await runAct({ steps: [{ ref: 'Plan notes > Delete widget', action: 'press' }] })

    expect(result.ok).toBe(false)
    expect(JSON.stringify(result.error)).toContain('remove_widget')
    expect(widgetById(widgetId)).toBeDefined()
  })
})
