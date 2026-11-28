import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useBoardStore } from '../../src/store/boardStore'
import { getAgentBridge } from '../../src/uisdk/agent'
import { ChecklistWidgetView } from '../../src/widgets/ChecklistWidget'
import { bootWebmcp, resetBootForTests } from '../../src/webmcp/boot'
import { ToolRegistry } from '../../src/webmcp/registry'
import { addRows } from '../../src/webmcp/tools/data'
import { OPERATE_TOOLS } from '../../src/webmcp/tools/operate'
import { addWidget } from '../../src/webmcp/tools/widgets'
import type { ChecklistWidget } from '../../src/model/types'
import { emptyBoard, executeTool, resetBoard } from '../helpers'
import {
  FakeModelContext,
  StringSchemaModelContext,
} from '../webmcp/fake-model-context'

// Tell React this is a test environment, so act() runs without warnings.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const actTool = OPERATE_TOOLS.find((tool) => tool.name === 'act')!
const snapshotTool = OPERATE_TOOLS.find((tool) => tool.name === 'snapshot')!

let root: Root | undefined

function Harness({ widgetId }: { widgetId: string }) {
  const widget = useBoardStore((state) =>
    state.document.widgets.find((candidate) => candidate.id === widgetId),
  )
  if (!widget || widget.type !== 'checklist') return null
  return <ChecklistWidgetView widget={widget} />
}

async function venueChecklist(items: string[]): Promise<string> {
  await executeTool(addWidget, { type: 'checklist', title: 'Venue checklist' })
  const widgetId = useBoardStore.getState().document.widgets[0].id
  await executeTool(addRows, {
    widgetId,
    rows: items.map((text) => ({ text, done: false })),
  })
  return widgetId
}

function render(widgetId: string) {
  // The bridge must exist before the controls mount, as in main.tsx.
  getAgentBridge()
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(<Harness widgetId={widgetId} />))
}

function rows(widgetId: string) {
  const widget = useBoardStore
    .getState()
    .document.widgets.find((candidate) => candidate.id === widgetId) as
    | ChecklistWidget
    | undefined
  return widget?.dataset.rows ?? []
}

function doneOf(widgetId: string, text: string) {
  return rows(widgetId).find((row) => row.text === text)?.done
}

async function runAct(input: unknown) {
  let result: Record<string, unknown> = {}
  await act(async () => {
    result = await executeTool(actTool, input)
  })
  return result
}

beforeEach(() => {
  resetBoard(emptyBoard())
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

describe('operate tools registration', () => {
  beforeEach(() => resetBootForTests())

  it('registers the 15 static tools, the 4 view tools, and the 3 operate tools on load', async () => {
    const context = new FakeModelContext()
    const registry = new ToolRegistry(context)
    await bootWebmcp(registry)
    expect(registry.size).toBe(22)
    expect([...context.tools.keys()]).toEqual(
      expect.arrayContaining([
        'compose_view',
        'edit_view',
        'read_view',
        'describe_catalog',
        'snapshot',
        'query',
        'act',
      ]),
    )
  })

  it('keeps the string-schema fallback for the operate tools', async () => {
    const registry = new ToolRegistry(new StringSchemaModelContext())
    await bootWebmcp(registry)
    expect(registry.size).toBe(22)
    expect(registry.schemaEncoding).toBe('string')
  })

  it('adds rationale and expectedStateVersion to act, and the shared sentence to all three', () => {
    const schema = actTool.inputSchema as {
      properties: Record<string, unknown>
      required: string[]
    }
    expect(Object.keys(schema.properties)).toEqual(
      expect.arrayContaining(['steps', 'rationale', 'expectedStateVersion']),
    )
    expect(schema.required).toEqual(['steps'])
    for (const tool of OPERATE_TOOLS) {
      expect(tool.description).toContain('Call describe_current_state first.')
    }
  })
})

describe('act on the checklist checkbox', () => {
  it('lists the checkbox in a snapshot', async () => {
    const widgetId = await venueChecklist(['Book venue'])
    render(widgetId)
    const result = await executeTool(snapshotTool)
    expect(JSON.stringify(result)).toContain('Mark Book venue done')
  })

  it('checks an item as one agent command, marked (via act), with one undo step', async () => {
    const widgetId = await venueChecklist(['Book venue', 'Send invites'])
    render(widgetId)
    const before = useBoardStore.getState().commands.length

    const result = await runAct({
      steps: [{ ref: 'Book venue', action: 'setChecked', args: [true] }],
      rationale: 'The venue confirmed by email.',
    })

    expect(result.ok).toBe(true)
    expect(doneOf(widgetId, 'Book venue')).toBe(true)
    const commands = useBoardStore.getState().commands
    expect(commands).toHaveLength(before + 1)
    expect(commands.at(-1)).toMatchObject({
      actor: 'agent',
      action: 'update_rows',
      summary: 'Checked off “Book venue” in Venue checklist (via act)',
      rationale: 'The venue confirmed by email.',
      undone: false,
    })
    expect(result.stateVersion).toBe(
      useBoardStore.getState().document.stateVersion,
    )

    act(() => {
      useBoardStore.getState().undo('agent')
    })
    expect(doneOf(widgetId, 'Book venue')).toBe(false)
    expect(
      useBoardStore
        .getState()
        .commands.filter((command) => command.action !== 'undo' && !command.undone),
    ).toHaveLength(before)
  })

  it('groups several steps into one command that one undo reverts', async () => {
    const widgetId = await venueChecklist(['Book venue', 'Send invites'])
    render(widgetId)
    const before = useBoardStore.getState().commands.length

    const result = await runAct({
      steps: [
        { ref: 'Book venue', action: 'setChecked', args: [true] },
        { ref: 'Send invites', action: 'setChecked', args: [true] },
      ],
    })

    expect(result.ok).toBe(true)
    const commands = useBoardStore.getState().commands
    expect(commands).toHaveLength(before + 1)
    expect(commands.at(-1)?.summary).toBe(
      'Checked off “Book venue” in Venue checklist; Checked off “Send invites” in Venue checklist (via act)',
    )

    act(() => {
      useBoardStore.getState().undo('agent')
    })
    expect(doneOf(widgetId, 'Book venue')).toBe(false)
    expect(doneOf(widgetId, 'Send invites')).toBe(false)
  })

  it('returns STALE_STATE for an old expectedStateVersion and changes nothing', async () => {
    const widgetId = await venueChecklist(['Book venue'])
    render(widgetId)
    const state = useBoardStore.getState()
    const version = state.document.stateVersion
    const commandCount = state.commands.length

    const result = await runAct({
      steps: [{ ref: 'Book venue', action: 'setChecked', args: [true] }],
      expectedStateVersion: version - 1,
    })

    expect(result).toMatchObject({
      ok: false,
      stateVersion: version,
      error: { code: 'STALE_STATE' },
    })
    expect(doneOf(widgetId, 'Book venue')).toBe(false)
    expect(useBoardStore.getState().document.stateVersion).toBe(version)
    expect(useBoardStore.getState().commands).toHaveLength(commandCount)
  })

  it('runs when expectedStateVersion is current', async () => {
    const widgetId = await venueChecklist(['Book venue'])
    render(widgetId)
    const result = await runAct({
      steps: [{ ref: 'Book venue', action: 'setChecked', args: [true] }],
      expectedStateVersion: useBoardStore.getState().document.stateVersion,
    })
    expect(result.ok).toBe(true)
    expect(doneOf(widgetId, 'Book venue')).toBe(true)
  })

  it('still logs a human click as actor human', async () => {
    const widgetId = await venueChecklist(['Book venue'])
    render(widgetId)
    const checkbox = document.querySelector<HTMLElement>(
      '[role="checkbox"][aria-label="Mark Book venue done"]',
    )
    expect(checkbox).not.toBeNull()

    act(() => checkbox!.click())

    expect(doneOf(widgetId, 'Book venue')).toBe(true)
    expect(useBoardStore.getState().commands.at(-1)).toMatchObject({
      actor: 'human',
      action: 'update_rows',
      summary: 'Checked off “Book venue” in Venue checklist',
    })
  })
})
