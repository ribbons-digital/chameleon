import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ViewWidget } from '../../src/model/types'
import { useBoardStore } from '../../src/store/boardStore'
import { BOARD_STORAGE_KEY } from '../../src/store/persistStorage'
import { getAgentBridge } from '../../src/uisdk/agent'
import { OPERATE_TOOLS } from '../../src/webmcp/tools/operate'
import { composeView } from '../../src/webmcp/tools/view'
import { ViewWidgetView } from '../../src/widgets/ViewWidget'
import { WidgetShell } from '../../src/widgets/WidgetShell'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/*
 * A composed onboarding view driven through `act`, as the agent drives it.
 * Draft input in steps 1 and 2 is screen state: no log entry, no undo step,
 * nothing saved. The submit in step 3 adds exactly one row, as one log
 * entry ending "(via act)".
 */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const reactTest = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }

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

function theView(): ViewWidget {
  const widget = useBoardStore.getState().document.widgets[0]
  if (widget?.type !== 'view') throw new Error('no view')
  return widget
}

async function composeOnboarding() {
  const result = await executeTool(composeView, {
    title: 'Client onboarding',
    fields: [
      // Optional fields, so labels carry no "Required" mark in jsdom text.
      { key: 'name', label: 'Client name', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' },
      { key: 'service', label: 'Service', type: 'select', options: ['Design', 'Build', 'Support'] },
      { key: 'budget', label: 'Budget', type: 'number' },
      { key: 'agreed', label: 'Agreed to terms', type: 'boolean' },
    ],
    tree: {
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
          kind: 'stack',
          children: [
            { kind: 'radio', props: { field: 'service' } },
            { kind: 'number_input', props: { field: 'budget' } },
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
    },
  })
  expect(result.error).toBeUndefined()
}

beforeEach(() => {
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
})

describe('a composed onboarding view through act', () => {
  it('keeps steps 1 and 2 as an unsaved draft, then the submit adds one row', async () => {
    await composeOnboarding()
    render()
    const commandsBefore = useBoardStore.getState().commands.length
    const versionBefore = useBoardStore.getState().document.stateVersion

    const step1 = await runAct([
      { ref: 'Client onboarding > Client name', action: 'setValue', args: ['Ada Lovelace'] },
      { ref: 'Client onboarding > Email', action: 'setValue', args: ['ada@example.com'] },
      { ref: 'Next: The project', action: 'press' },
    ])
    expect(step1.error).toBeUndefined()
    const step2 = await runAct([
      { ref: 'Client onboarding > Service', action: 'setValue', args: ['Build'] },
      { ref: 'Client onboarding > Budget', action: 'setValue', args: [5000] },
      { ref: 'Next: Confirm', action: 'press' },
    ])
    expect(step2.error).toBeUndefined()

    // The draft is screen state: no log entry, no undo step, no row, nothing saved.
    expect(useBoardStore.getState().commands).toHaveLength(commandsBefore)
    expect(useBoardStore.getState().document.stateVersion).toBe(versionBefore)
    expect(theView().dataset.rows).toHaveLength(0)
    expect(localStorage.getItem(BOARD_STORAGE_KEY) ?? '').not.toContain('Ada Lovelace')

    const step3 = await runAct([
      { ref: 'Client onboarding > Agreed to terms', action: 'setChecked', args: [true] },
      { ref: 'Add client', action: 'press' },
    ])
    expect(step3.error).toBeUndefined()
    const commands = useBoardStore.getState().commands
    expect(commands).toHaveLength(commandsBefore + 1)
    expect(commands.at(-1)).toMatchObject({ actor: 'agent', summary: 'Submitted “Client onboarding” (via act)' })
    expect(theView().dataset.rows).toHaveLength(1)
    expect(theView().dataset.rows[0]).toMatchObject({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      service: 'Build',
      budget: 5000,
      agreed: true,
      _createdBy: 'agent',
    })

    // One undo step removes the row.
    act(() => {
      useBoardStore.getState().undo('human')
    })
    expect(theView().dataset.rows).toHaveLength(0)
  })

  it('lists the steps with their action names in snapshot', async () => {
    await composeOnboarding()
    render()
    const snapshot = JSON.stringify(await executeTool(snapshotTool, {}))
    expect(snapshot).toContain('About the client')
    expect(snapshot).toContain('next')
    expect(snapshot).toContain('Client name')
  })

  it('an act step on a field in a later step opens that step first', async () => {
    await composeOnboarding()
    render()
    const result = await runAct([
      { ref: 'Client onboarding > Budget', action: 'setValue', args: [900] },
    ])
    expect(result.error).toBeUndefined()
    expect(document.body.textContent).toContain('Step 2 of 3')
  })

  it('a person\'s failed submit names the step and field once, logs nothing, and keeps the draft', async () => {
    await executeTool(composeView, {
      title: 'Sign up',
      fields: [
        { key: 'name', label: 'Full name', type: 'text', required: true },
        { key: 'city', label: 'City', type: 'text' },
      ],
      tree: {
        kind: 'steps',
        props: { labels: ['You', 'Done'] },
        children: [
          { kind: 'text_input', props: { field: 'name' } },
          { kind: 'stack', children: [{ kind: 'text_input', props: { field: 'city' } }, { kind: 'submit', props: { label: 'Join' } }] },
        ],
      },
    })
    render()
    await runAct([{ ref: 'Sign up > City', action: 'setValue', args: ['Oslo'] }])
    const before = useBoardStore.getState().commands.length
    const join = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Join')!
    act(() => join.click())
    const text = document.body.textContent ?? ''
    expect(text.split('Could not submit')).toHaveLength(2)
    expect(text).toContain('Step 1 (You): “Full name” is required.')
    expect(useBoardStore.getState().commands).toHaveLength(before)
    expect((document.querySelector('input[name="city"]') as HTMLInputElement).value).toBe('Oslo')
  })
})
