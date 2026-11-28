import { beforeEach, describe, expect, it } from 'vitest'
import { LIMITS } from '../../src/model/limits'
import type { ViewNode, ViewWidget } from '../../src/model/types'
import { useBoardStore } from '../../src/store/boardStore'
import { submitFormValues } from '../../src/store/submit'
import { makeMintedTool } from '../../src/webmcp/minted'
import { bindData } from '../../src/webmcp/tools/data'
import { describeCurrentState } from '../../src/webmcp/tools/describe'
import { createFormTool } from '../../src/webmcp/tools/mint'
import { OPERATE_TOOLS } from '../../src/webmcp/tools/operate'
import { composeView, describeCatalog, editView, readView } from '../../src/webmcp/tools/view'
import { addWidget, updateWidget } from '../../src/webmcp/tools/widgets'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

const ONBOARDING_FIELDS = [
  { key: 'name', label: 'Client name', type: 'text', required: true },
  { key: 'email', label: 'Email', type: 'text', required: true },
  { key: 'service', label: 'Service', type: 'select', options: ['Design', 'Build', 'Support'], required: true },
  { key: 'budget', label: 'Budget', type: 'number' },
  { key: 'start', label: 'Start date', type: 'date' },
  { key: 'agreed', label: 'Agreed to terms', type: 'boolean' },
]

const ONBOARDING_TREE = {
  kind: 'steps',
  props: { labels: ['About the client', 'The project', 'Confirm'] },
  children: [
    {
      kind: 'stack',
      children: [
        { kind: 'text_input', props: { field: 'name' } },
        { kind: 'text_input', props: { field: 'email' } },
      ],
    },
    {
      kind: 'grid',
      props: { columns: 2 },
      children: [
        { kind: 'radio', props: { field: 'service' } },
        { kind: 'number_input', props: { field: 'budget' } },
        { kind: 'date', props: { field: 'start' } },
      ],
    },
    {
      kind: 'stack',
      children: [
        { kind: 'checkbox', props: { field: 'agreed' } },
        { kind: 'submit', props: { label: 'Add client' } },
      ],
    },
  ],
}

async function composeOnboarding() {
  const result = await executeTool(composeView, {
    title: 'Client onboarding',
    description: 'Three steps for a new client.',
    fields: ONBOARDING_FIELDS,
    tree: ONBOARDING_TREE,
    rationale: 'test',
  })
  expect(result.error).toBeUndefined()
  return String(result.widgetId)
}

function view(widgetId: string): ViewWidget {
  const widget = useBoardStore.getState().document.widgets.find((candidate) => candidate.id === widgetId)
  if (widget?.type !== 'view') throw new Error('not a view')
  return widget
}

function nodeIds(tree: ViewNode): Map<string, string> {
  const ids = new Map<string, string>()
  const visit = (node: ViewNode) => {
    const key = (node.props.field as string | undefined) ?? node.kind
    if (!ids.has(key)) ids.set(key, node.id)
    node.children?.forEach(visit)
  }
  visit(tree)
  return ids
}

beforeEach(() => {
  resetBoard(emptyBoard())
})

describe('compose_view', () => {
  it('builds the onboarding view as one log entry and returns ids and an outline', async () => {
    const widgetId = await composeOnboarding()
    const { commands } = useBoardStore.getState()
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({ actor: 'agent', summary: 'Built view “Client onboarding”' })
    const read = await executeTool(readView, { widgetId })
    expect(read.outline).toEqual(expect.arrayContaining([expect.stringMatching(/^steps n_/)]))
    expect((read.tree as ViewNode).kind).toBe('steps')
  })

  it('shows the view outline in describe_current_state', async () => {
    await composeOnboarding()
    const state = await executeTool(describeCurrentState, {})
    const [widget] = state.widgets as Array<Record<string, unknown>>
    expect(widget).toMatchObject({
      type: 'view',
      config: { description: 'Three steps for a new client.' },
      view: {
        nodeCount: 11,
        fieldsUsed: ['name', 'email', 'service', 'budget', 'start', 'agreed'],
        reads: [],
      },
    })
    expect((widget.view as { kinds: string[] }).kinds).toEqual(
      expect.arrayContaining(['steps', 'text_input', 'radio', 'submit']),
    )
    expect(state.operate).toMatchObject({ tools: ['snapshot', 'query', 'act'] })
  })
})

describe('add_widget and update_widget on views', () => {
  it('add_widget with type view is refused with a hint that names compose_view', async () => {
    const result = await executeTool(addWidget, { type: 'view', title: 'Nope' })
    expect(result.ok).toBe(false)
    const error = result.error as { code: string; hint: string }
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.hint).toContain('compose_view')
    expect(useBoardStore.getState().document.widgets).toHaveLength(0)
  })

  it('update_widget refuses a tree and points to edit_view, but changes the description', async () => {
    const widgetId = await composeOnboarding()
    const refused = await executeTool(updateWidget, { widgetId, config: { tree: { kind: 'stack' } } })
    expect((refused.error as { code: string; hint: string }).code).toBe('INVALID_CONFIG')
    expect((refused.error as { hint: string }).hint).toContain('edit_view')
    const changed = await executeTool(updateWidget, { widgetId, config: { description: 'New words.' } })
    expect(changed.ok).toBe(true)
    expect(view(widgetId).config.description).toBe('New words.')
    expect(view(widgetId).config.tree.kind).toBe('steps')
  })
})

describe('edit_view', () => {
  it('a failing step leaves the tree, the log, and the state version unchanged', async () => {
    const widgetId = await composeOnboarding()
    const before = structuredClone(view(widgetId).config.tree)
    const { stateVersion } = useBoardStore.getState().document
    const commands = useBoardStore.getState().commands.length
    const ids = nodeIds(before)
    const result = await executeTool(editView, {
      widgetId,
      steps: [
        // Step 0 is fine on its own.
        { op: 'update', nodeId: ids.get('submit'), props: { label: 'Save client' } },
        // Step 1 breaks the catalog: a slider needs min, max, and step.
        { op: 'insert', parentId: ids.get('stack'), node: { kind: 'slider', props: { field: 'budget' } } },
      ],
    })
    expect(result.ok).toBe(false)
    expect(result.error).toMatchObject({
      code: 'INVALID_CONFIG',
      details: { step: 1, path: 'steps[1].node.props.min' },
    })
    expect(view(widgetId).config.tree).toEqual(before)
    expect(useBoardStore.getState().document.stateVersion).toBe(stateVersion)
    expect(useBoardStore.getState().commands).toHaveLength(commands)
  })

  it('names an unknown node with NODE_NOT_FOUND and changes nothing', async () => {
    const widgetId = await composeOnboarding()
    const before = structuredClone(view(widgetId).config.tree)
    const result = await executeTool(editView, {
      widgetId,
      steps: [{ op: 'remove', nodeId: 'n_missing01' }],
    })
    expect(result.error).toMatchObject({ code: 'NODE_NOT_FOUND', details: { path: 'steps[0].nodeId' } })
    expect(view(widgetId).config.tree).toEqual(before)
  })

  it('a passing call is one log entry and one undo step', async () => {
    const widgetId = await composeOnboarding()
    const before = structuredClone(view(widgetId).config.tree)
    const ids = nodeIds(before)
    const commands = useBoardStore.getState().commands.length
    const result = await executeTool(editView, {
      widgetId,
      steps: [
        { op: 'update', nodeId: ids.get('submit'), props: { label: 'Save client' } },
        { op: 'insert', parentId: ids.get('grid'), node: { kind: 'separator' } },
        { op: 'move', nodeId: ids.get('budget'), parentId: ids.get('grid'), index: 0 },
        { op: 'remove', nodeId: ids.get('start') },
      ],
    })
    expect(result.error).toBeUndefined()
    expect(result.insertedNodeIds).toHaveLength(1)
    const { commands: after } = useBoardStore.getState()
    expect(after).toHaveLength(commands + 1)
    expect(after.at(-1)).toMatchObject({ actor: 'agent', summary: 'Changed the layout of “Client onboarding” (4 steps)' })
    const changed = view(widgetId).config.tree
    expect(changed).not.toEqual(before)
    expect(changed.children?.[1]?.children?.map((child) => child.kind)).toEqual(['number_input', 'radio', 'separator'])

    useBoardStore.getState().undo('agent')
    expect(view(widgetId).config.tree).toEqual(before)
  })

  it(`takes ${LIMITS.editViewSteps} steps in one call and refuses more`, async () => {
    const widgetId = await composeOnboarding()
    const ids = nodeIds(view(widgetId).config.tree)
    const steps = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ op: 'update', nodeId: ids.get('submit'), props: { label: `Save ${index}` } }))
    expect((await executeTool(editView, { widgetId, steps: steps(LIMITS.editViewSteps) })).ok).toBe(true)
    const refused = await executeTool(editView, { widgetId, steps: steps(LIMITS.editViewSteps + 1) })
    expect((refused.error as { code: string }).code).toBe('INVALID_INPUT')
  })

  it('a field change that breaks a node is refused with FIELD_IN_USE naming the node', async () => {
    const widgetId = await composeOnboarding()
    const ids = nodeIds(view(widgetId).config.tree)
    const result = await executeTool(bindData, {
      widgetId,
      fields: ONBOARDING_FIELDS.filter((field) => field.key !== 'budget'),
    })
    expect(result.error).toMatchObject({ code: 'FIELD_IN_USE' })
    const dependents = (result.error as { details: { dependents: Array<{ nodeId?: string }> } }).details.dependents
    expect(dependents.map((dependent) => dependent.nodeId)).toContain(ids.get('budget'))
  })
})

describe('describe_catalog', () => {
  it('lists every kind with its props schema and tells agents to read act names first', async () => {
    const result = await executeTool(describeCatalog, {})
    const groups = result.groups as Array<{ group: string; kinds: Array<{ kind: string; props: unknown }> }>
    expect(groups.map((entry) => entry.group)).toEqual(['layout', 'data', 'inputs', 'actions'])
    const kinds = groups.flatMap((entry) => entry.kinds.map((spec) => spec.kind))
    for (const entry of groups.flatMap((group) => group.kinds)) expect(entry.props).toBeTypeOf('object')
    expect(kinds).toEqual(expect.arrayContaining(['steps', 'tabs', 'text_input', 'combobox', 'submit']))
    // Stage 4: the data display nodes and their actions.
    expect(kinds).toEqual(
      expect.arrayContaining([
        'text', 'stat', 'meter', 'list', 'grid_table', 'tree', 'calendar', 'timeline', 'chart', 'avatar',
        'row_menu', 'confirm', 'pagination',
      ]),
    )
    // Stage 5: the last node kinds.
    expect(kinds).toEqual(
      expect.arrayContaining([
        'schedule', 'lanes', 'gantt', 'canvas', 'mention_text', 'dialog', 'drawer', 'popover', 'hover_card',
        'tooltip', 'command', 'toast', 'swipe_actions',
      ]),
    )
    expect(String(result.operate)).toMatch(/snapshot or query/)
    expect(String(result.operate)).toMatch(/do not guess/)
  })

  it('the act tool description says to read action names from snapshot or query', () => {
    const act = OPERATE_TOOLS.find((tool) => tool.name === 'act')!
    expect(act.description).toMatch(/action names from snapshot or query before you call act/)
  })
})

describe('create_form_tool on a view', () => {
  it('is refused for a view with no submit', async () => {
    const composed = await executeTool(composeView, {
      title: 'Read only',
      fields: [{ key: 'name', label: 'Name', type: 'text' }],
      tree: { kind: 'section', props: { title: 'Nothing to send' }, children: [{ kind: 'separator' }] },
    })
    const result = await executeTool(createFormTool, {
      widgetId: composed.widgetId,
      toolName: 'add_nothing',
      description: 'Adds nothing. Example: none.',
    })
    expect((result.error as { code: string }).code).toBe('WRONG_WIDGET_TYPE')
  })

  it('the minted tool accepts and refuses the same values as the submit', async () => {
    const widgetId = await composeOnboarding()
    const minted = await executeTool(createFormTool, {
      widgetId,
      toolName: 'add_client',
      description: 'Adds one new client with name, email, and service. Example: Ada, ada@example.com, Design.',
    })
    expect(minted.error).toBeUndefined()
    const record = useBoardStore.getState().document.mintedTools[0]!
    const tool = makeMintedTool(record, view(widgetId).dataset.fields)

    const choices: Record<string, unknown[]> = {
      name: [undefined, '', 'Ada', 42],
      email: [undefined, 'ada@example.com'],
      service: [undefined, 'Design', 'Gardening'],
      budget: [undefined, 1200, 'lots', -5],
      start: [undefined, '2026-12-01', '01/12/2026', '2026-02-30'],
      agreed: [undefined, true, false, 'yes'],
    }
    // A fixed walk through the combinations keeps the run the same each time.
    let seed = 7
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648)
    let compared = 0
    for (let round = 0; round < 120; round += 1) {
      const values: Record<string, unknown> = {}
      for (const [key, options] of Object.entries(choices)) {
        const value = options[next() % options.length]
        if (value !== undefined) values[key] = value
      }
      const bySubmit = submitFormValues(widgetId, values, 'human').ok
      const byTool = (await executeTool(tool, values)).ok === true
      expect({ values, byTool }).toEqual({ values, byTool: bySubmit })
      compared += 1
    }
    expect(compared).toBe(120)
  })
})
