import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ViewWidget } from '../../src/model/types'
import { useBoardStore } from '../../src/store/boardStore'
import { getAgentBridge } from '../../src/uisdk/agent'
import { TimeField } from '../../src/uisdk/fields'
import { OPERATE_TOOLS } from '../../src/webmcp/tools/operate'
import { composeView } from '../../src/webmcp/tools/view'
import { ViewWidgetView } from '../../src/widgets/ViewWidget'
import { WidgetShell } from '../../src/widgets/WidgetShell'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/*
 * Two fixes left over from Stage 3.
 * (a) The parts of a time field are native inputs. Unstyled, the browser
 *     draws each one as its own box, which shows gray in dark mode.
 * (b) An unset color picker started on #3366cc, and the agent read that
 *     color as the value. Unset now shows no color, and a submit saves none.
 */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const reactTest = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }

const actTool = OPERATE_TOOLS.find((tool) => tool.name === 'act')!
const snapshotTool = OPERATE_TOOLS.find((tool) => tool.name === 'snapshot')!

let root: Root | undefined

function mount(element: React.ReactNode) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(element))
  return host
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

/** The controls on the page now. Controls that left the page are marked `offPage`. */
async function snapshot() {
  reactTest.IS_REACT_ACT_ENVIRONMENT = false
  try {
    const entries = (await executeTool(snapshotTool, {})) as unknown as Array<{ offPage?: boolean }>
    return JSON.stringify(entries.filter((entry) => !entry.offPage))
  } finally {
    reactTest.IS_REACT_ACT_ENVIRONMENT = true
  }
}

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

describe('(a) time field parts', () => {
  it('draws each part with no box of its own, in forms and views alike', () => {
    const host = mount(<TimeField label="Call time" value={undefined} onValueChange={() => {}} />)
    const parts = [...host.querySelectorAll('input')].filter((input) => input.type !== 'hidden')
    expect(parts.length).toBeGreaterThanOrEqual(2)
    for (const part of parts) {
      expect(part.style.backgroundColor).toBe('transparent')
      expect(part.style.borderStyle).toBe('none')
      expect(part.style.color).toBe('inherit')
    }
  })
})

describe('(b) an unset color', () => {
  function theView(): ViewWidget {
    return useBoardStore.getState().document.widgets[0] as ViewWidget
  }

  async function composeBrand() {
    const result = await executeTool(composeView, {
      title: 'Brand',
      fields: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'brand', label: 'Brand color', type: 'color' },
      ],
      tree: {
        kind: 'stack',
        children: [
          { kind: 'text_input', props: { field: 'name' } },
          { kind: 'color', props: { field: 'brand' } },
          { kind: 'submit', props: { label: 'Save brand' } },
        ],
      },
    })
    expect(result.error).toBeUndefined()
    getAgentBridge()
    mount(
      <WidgetShell widget={theView()}>
        <ViewWidgetView widget={theView()} />
      </WidgetShell>,
    )
  }

  it('shows no color to the agent, and a submit saves no color', async () => {
    await composeBrand()
    const seen = await snapshot()
    expect(seen.toLowerCase()).not.toContain('3366cc')
    expect(seen).toContain('Brand color hex code')
    await runAct([{ ref: 'Brand > Name', action: 'setValue', args: ['Acme'] }])
    expect((await runAct([{ ref: 'Save brand', action: 'press' }])).error).toBeUndefined()
    const row = theView().dataset.rows[0]!
    expect(row.name).toBe('Acme')
    expect('brand' in row).toBe(false)
  })

  it('sets the color once the agent types a whole hex code, or a person chooses one', async () => {
    await composeBrand()
    expect((await runAct([{ ref: 'Brand color hex code', action: 'setValue', args: ['#FF8800'] }])).error).toBeUndefined()
    await runAct([{ ref: 'Save brand', action: 'press' }])
    expect(theView().dataset.rows[0]!.brand).toBe('#ff8800')

    // After the submit the draft is empty again: Choose a color starts the picker.
    expect((await snapshot()).toLowerCase()).not.toContain('ff8800')
    const choose = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Choose a color')!
    act(() => choose.click())
    expect((await snapshot()).toLowerCase()).toContain('3366cc')
    const clear = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Clear')!
    act(() => clear.click())
    expect((await snapshot()).toLowerCase()).not.toContain('3366cc')
  })
})
