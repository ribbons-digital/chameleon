import { beforeEach, describe, expect, it } from 'vitest'
import { useBoardStore, VIA_ACT_SUFFIX } from '../../src/store/boardStore'
import { humanUpdateCell, updateCellAs } from '../../src/store/human'
import { addRows } from '../../src/webmcp/tools/data'
import { addWidget } from '../../src/webmcp/tools/widgets'
import type { ChecklistWidget } from '../../src/model/types'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

// These tests run an act group by hand, so a second change can land between
// two act steps in a fixed order. A real act call opens and closes the group
// the same way (src/webmcp/tools/operate.ts).

async function venueChecklist(): Promise<string> {
  await executeTool(addWidget, { type: 'checklist', title: 'Venue checklist' })
  const widgetId = useBoardStore.getState().document.widgets[0].id
  await executeTool(addRows, {
    widgetId,
    rows: [
      { text: 'Book venue', done: false },
      { text: 'Send invites', done: false },
    ],
  })
  return widgetId
}

function widget(widgetId: string) {
  return useBoardStore
    .getState()
    .document.widgets.find((candidate) => candidate.id === widgetId) as ChecklistWidget
}

function row(widgetId: string, text: string) {
  const found = widget(widgetId).dataset.rows.find((candidate) =>
    String(candidate.text).startsWith(text),
  )
  if (!found) throw new Error(`No row "${text}"`)
  return found
}

function field(widgetId: string, key: string) {
  const found = widget(widgetId).dataset.fields.find((candidate) => candidate.key === key)
  if (!found) throw new Error(`No field "${key}"`)
  return found
}

/** What a UI SDK checkbox does when its change callback has `source: "agent"`. */
function agentChecks(widgetId: string, text: string) {
  updateCellAs('agent', widgetId, row(widgetId, text)._id, field(widgetId, 'done'), true, `Checked off “${text}”`)
}

function newCommands(before: number) {
  return useBoardStore.getState().commands.slice(before)
}

function undo() {
  useBoardStore.getState().undo('human')
}

beforeEach(() => {
  resetBoard(emptyBoard())
})

describe('act group boundaries', () => {
  it('keeps a static add_rows during an open act as its own entry, without "(via act)"', async () => {
    const widgetId = await venueChecklist()
    const before = useBoardStore.getState().commands.length
    const store = useBoardStore.getState()

    store.beginActGroup('Venue confirmed.')
    agentChecks(widgetId, 'Book venue')
    await executeTool(addRows, { widgetId, rows: [{ text: 'Order cake', done: false }] })
    agentChecks(widgetId, 'Send invites')
    const result = useBoardStore.getState().endActGroup()

    expect(result.entries).toBe(2)
    const commands = newCommands(before)
    expect(commands.map((command) => [command.action, command.summary])).toEqual([
      ['update_rows', `Checked off “Book venue”${VIA_ACT_SUFFIX}`],
      ['add_rows', expect.not.stringContaining('(via act)')],
      ['update_rows', `Checked off “Send invites”${VIA_ACT_SUFFIX}`],
    ])
    expect(commands.every((command) => command.actor === 'agent')).toBe(true)
    expect(commands[0].rationale).toBe('Venue confirmed.')
    expect(commands[1]).not.toHaveProperty('viaAct')
    // Log order follows state order.
    expect(commands.map((command) => command.seq)).toEqual(
      [...commands.map((command) => command.seq)].sort((a, b) => a - b),
    )
  })

  it('keeps undo order true when a human edits during an act', async () => {
    const widgetId = await venueChecklist()
    const before = useBoardStore.getState().commands.length
    const venueId = row(widgetId, 'Book venue')._id

    useBoardStore.getState().beginActGroup()
    agentChecks(widgetId, 'Book venue')
    humanUpdateCell(widgetId, venueId, field(widgetId, 'text'), 'Book venue for June', 'Renamed the venue item')
    agentChecks(widgetId, 'Send invites')
    expect(useBoardStore.getState().endActGroup().entries).toBe(2)

    expect(newCommands(before).map((command) => [command.actor, command.summary])).toEqual([
      ['agent', `Checked off “Book venue”${VIA_ACT_SUFFIX}`],
      ['human', 'Renamed the venue item'],
      ['agent', `Checked off “Send invites”${VIA_ACT_SUFFIX}`],
    ])

    // Undo the newest entry: the second act step. The human's change survives.
    undo()
    expect(row(widgetId, 'Send invites').done).toBe(false)
    expect(row(widgetId, 'Book venue').done).toBe(true)
    expect(row(widgetId, 'Book venue').text).toBe('Book venue for June')

    // Then the human's change, then the first act step.
    undo()
    expect(row(widgetId, 'Book venue').text).toBe('Book venue')
    expect(row(widgetId, 'Book venue').done).toBe(true)
    undo()
    expect(row(widgetId, 'Book venue').done).toBe(false)
  })

  it('logs the steps so far before an undo during an open act', async () => {
    const widgetId = await venueChecklist()
    const before = useBoardStore.getState().commands.length

    useBoardStore.getState().beginActGroup()
    agentChecks(widgetId, 'Book venue')
    undo()
    expect(useBoardStore.getState().endActGroup().entries).toBe(1)

    // The undo reverted the act step, not the earlier add_rows.
    expect(row(widgetId, 'Book venue').done).toBe(false)
    expect(widget(widgetId).dataset.rows).toHaveLength(2)
    expect(newCommands(before).map((command) => [command.action, command.undone])).toEqual([
      ['update_rows', true],
      ['undo', false],
    ])
  })

  it('logs an agent cell change outside an act group normally', async () => {
    const widgetId = await venueChecklist()
    agentChecks(widgetId, 'Book venue')
    const last = useBoardStore.getState().commands.at(-1)
    expect(last).toMatchObject({ actor: 'agent', summary: 'Checked off “Book venue”' })
    expect(last).not.toHaveProperty('viaAct')
  })
})
