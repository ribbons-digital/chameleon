import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Field, ViewWidget } from '../../src/model/types'
import { useBoardStore } from '../../src/store/boardStore'
import { moveTreeRowAs, updateCellsAs } from '../../src/store/human'
import { getAgentBridge } from '../../src/uisdk/agent'
import { TextField } from '../../src/uisdk/fields'
import { addRows, updateRows } from '../../src/webmcp/tools/data'
import { composeView } from '../../src/webmcp/tools/view'
import { ViewWidgetView } from '../../src/widgets/ViewWidget'
import { WidgetShell } from '../../src/widgets/WidgetShell'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/*
 * Defects left over from Stage 4, each with a check that failed before
 * its fix.
 */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
Element.prototype.getAnimations ??= () => []
Element.prototype.scrollIntoView ??= () => {}

let root: Root | undefined

function mount(element: React.ReactNode) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(element))
  return host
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

/** The accessible name from aria-labelledby, as a screen reader reads it. */
function nameOf(element: Element): string {
  const ids = element.getAttribute('aria-labelledby')?.split(/\s+/) ?? []
  return ids
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
    .trim()
}

describe('a required input', () => {
  it('keeps the visible Required mark out of its accessible name', () => {
    const host = mount(<TextField label="Email" isRequired value="" onValueChange={() => {}} />)
    const input = host.querySelector('input')!
    expect(nameOf(input)).toBe('Email')
    expect(host.textContent).toContain('Required')
  })
})

describe('tokens', () => {
  /** CSS variables that UI SDK parts set themselves, not Astryx tokens. */
  const SDK_VARS = new Set(['anchor-width', 'available-height', 'color-area-background', 'color-picker-color', 'color-slider-background'])
  const sdkPrefix = /^(waterfall|swipe|move|span)-/

  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : []
    })
  }

  it('names only Astryx tokens in styles', () => {
    const css = readFileSync('node_modules/@astryxdesign/core/dist/astryx.css', 'utf8')
    const bad: string[] = []
    for (const file of files('src')) {
      for (const match of readFileSync(file, 'utf8').matchAll(/var\(--([a-z0-9-]+)/g)) {
        const name = match[1]
        if (SDK_VARS.has(name) || sdkPrefix.test(name)) continue
        if (!css.includes(`--${name}:`)) bad.push(`${file}: --${name}`)
      }
    }
    expect(bad).toEqual([])
  })
})

describe('tree loops', () => {
  const parent: Field = { key: 'parent', label: 'Under', type: 'reference', target: 'self', required: false }

  async function plan() {
    const result = await executeTool(composeView, {
      title: 'Renovation',
      fields: [{ key: 'name', label: 'Name', type: 'text', required: true }, parent],
      tree: { kind: 'tree', props: { titleField: 'name', parentField: 'parent' } },
    })
    expect(result.error).toBeUndefined()
    const view = useBoardStore.getState().document.widgets[0] as ViewWidget
    const kitchen = await executeTool(addRows, { widgetId: view.id, rows: [{ name: 'Kitchen' }] })
    const [kitchenId] = kitchen.rowIds as string[]
    const paint = await executeTool(addRows, { widgetId: view.id, rows: [{ name: 'Paint', parent: kitchenId }] })
    const [paintId] = paint.rowIds as string[]
    const walls = await executeTool(addRows, { widgetId: view.id, rows: [{ name: 'Walls', parent: paintId }] })
    const [wallsId] = walls.rowIds as string[]
    return { viewId: view.id, kitchenId, paintId, wallsId }
  }

  const rows = () => (useBoardStore.getState().document.widgets[0] as ViewWidget).dataset.rows

  it('refuses a drag that puts a row under its own descendant', async () => {
    const { viewId, kitchenId, wallsId } = await plan()
    const before = structuredClone(rows())
    const result = moveTreeRowAs('human', viewId, kitchenId, parent, wallsId, 0, 'Moved')
    expect(result).toEqual({
      ok: false,
      message: '“Kitchen” cannot go under “Walls”, because “Walls” is inside “Kitchen”. Move “Walls” out first, or pick another parent.',
    })
    expect(rows()).toEqual(before)
  })

  it('refuses a row under itself', async () => {
    const { viewId, kitchenId } = await plan()
    const result = updateCellsAs('human', viewId, [{ rowId: kitchenId, field: parent, value: kitchenId }], 'Edited')
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.message).toContain('“Kitchen” cannot go under itself')
  })

  it('refuses update_rows that makes a loop, and changes nothing', async () => {
    const { viewId, kitchenId, wallsId } = await plan()
    const before = structuredClone(rows())
    const commands = useBoardStore.getState().commands.length
    const result = await executeTool(updateRows, { widgetId: viewId, patches: [{ rowId: kitchenId, set: { parent: wallsId } }] })
    expect(result.error).toMatchObject({ code: 'INVALID_ROWS' })
    expect(JSON.stringify(result.error)).toContain('because “Walls” is inside “Kitchen”')
    expect(rows()).toEqual(before)
    expect(useBoardStore.getState().commands.length).toBe(commands)
  })

  it('accepts update_rows that moves a whole branch elsewhere', async () => {
    const { viewId, paintId, wallsId } = await plan()
    const result = await executeTool(updateRows, {
      widgetId: viewId,
      patches: [
        { rowId: wallsId, set: { parent: null } },
        { rowId: paintId, set: { parent: wallsId } },
      ],
    })
    expect(result.error).toBeUndefined()
  })

  it('add_rows cannot make a loop: a new row can only go under a row that exists', async () => {
    const { viewId } = await plan()
    const result = await executeTool(addRows, { widgetId: viewId, rows: [{ name: 'Ghost', parent: 'r_doesnotexist' }] })
    expect(result.error).toMatchObject({ code: 'INVALID_ROWS' })
  })
})

describe('a row delete', () => {
  it('moves focus to the next row, not the page body', async () => {
    const result = await executeTool(composeView, {
      title: 'Guests',
      fields: [{ key: 'name', label: 'Name', type: 'text', required: true }],
      tree: { kind: 'list', props: { titleField: 'name' }, children: [{ kind: 'row_menu', props: { actions: ['delete'] } }] },
    })
    expect(result.error).toBeUndefined()
    const view = useBoardStore.getState().document.widgets[0] as ViewWidget
    await executeTool(addRows, { widgetId: view.id, rows: [{ name: 'Ann' }, { name: 'Bo' }, { name: 'Cy' }] })
    getAgentBridge()
    const current = () => useBoardStore.getState().document.widgets[0] as ViewWidget
    const host = mount(
      <WidgetShell widget={current()}>
        <ViewWidgetView widget={current()} />
      </WidgetShell>,
    )
    const trigger = host.querySelector<HTMLButtonElement>('[aria-label="Actions for Bo"]')!
    await act(async () => {
      trigger.focus()
      trigger.click()
    })
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((element) => element.textContent === 'Delete')!
    await act(async () => item.click())
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Delete')!
    await act(async () => confirm.click())
    // The list draws again without Bo.
    act(() =>
      root?.render(
        <WidgetShell widget={current()}>
          <ViewWidgetView widget={current()} />
        </WidgetShell>,
      ),
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(current().dataset.rows.map((row) => row.name)).toEqual(['Ann', 'Cy'])
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Actions for Cy')
  })
})
