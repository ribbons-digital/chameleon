import { readFileSync } from 'node:fs'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LoadIssueBanner } from '../../src/components/LoadIssueBanner'
import { initialDocument, useBoardStore } from '../../src/store/boardStore'
import { humanRenameBoard } from '../../src/store/human'
import {
  BOARD_BACKUP_KEY,
  BOARD_STORAGE_KEY,
  dismissLoadIssue,
  getLoadIssue,
} from '../../src/store/persistStorage'
import { SAVED_FORMAT_VERSION } from '../../src/store/savedFormat'
import { submitFormValues } from '../../src/store/submit'
import { makeMintedTool } from '../../src/webmcp/minted'
import { createFormTool } from '../../src/webmcp/tools/mint'
import { composeView } from '../../src/webmcp/tools/view'
import { executeTool } from '../helpers'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const FIXTURES = ['sample', 'wedding', 'job-search', 'health-log'] as const

function fixture(name: string): string {
  return readFileSync(`${process.cwd()}/tests/fixtures/v3/${name}.json`, 'utf8')
}

async function loadSaved(raw: string) {
  localStorage.clear()
  useBoardStore.setState({ document: structuredClone(initialDocument), commands: [] })
  localStorage.setItem(BOARD_STORAGE_KEY, raw)
  await useBoardStore.persist.rehydrate()
}

function current() {
  const { document, commands } = useBoardStore.getState()
  return { document, commands }
}

beforeEach(() => {
  dismissLoadIssue()
})

describe('version 3 boards convert to version 4 unchanged', () => {
  for (const name of FIXTURES) {
    it(`${name}: every widget, row, minted tool, and log entry is kept`, async () => {
      const raw = fixture(name)
      const saved = JSON.parse(raw) as { version: number; state: ReturnType<typeof current> }
      expect(saved.version).toBe(3)
      await loadSaved(raw)

      expect(getLoadIssue()).toBeUndefined()
      expect(current()).toEqual(saved.state)
      // The board is saved again as version 4 with the same content.
      const rewritten = JSON.parse(localStorage.getItem(BOARD_STORAGE_KEY) ?? '{}')
      expect(rewritten.version).toBe(SAVED_FORMAT_VERSION)
      expect(rewritten.state).toEqual(saved.state)
      expect(localStorage.getItem(BOARD_BACKUP_KEY)).toBeNull()
    })
  }

  it('health-log: the minted tool still logs after conversion, and undo still works', async () => {
    await loadSaved(fixture('health-log'))
    const { document } = useBoardStore.getState()
    const record = document.mintedTools[0]
    const form = document.widgets.find((widget) => widget.id === record.widgetId)
    const before = form?.dataset?.rows.length ?? 0
    const tool = makeMintedTool(record, form?.dataset?.fields ?? [])
    expect((await executeTool(tool, { reading: 99, context: 'fasting' })).ok).toBe(true)
    const after = useBoardStore.getState().document.widgets.find((widget) => widget.id === record.widgetId)
    expect(after?.dataset?.rows).toHaveLength(before + 1)
    useBoardStore.getState().undo()
    useBoardStore.getState().undo()
    const undone = useBoardStore.getState().document.widgets.find((widget) => widget.id === record.widgetId)
    // The second undo reverts the fixture's own last logged reading.
    expect(undone?.dataset?.rows).toHaveLength(before - 1)
  })

  it('a version 4 board loads as it was saved', async () => {
    await loadSaved(fixture('wedding'))
    const saved = localStorage.getItem(BOARD_STORAGE_KEY) ?? ''
    const expected = current()
    await loadSaved(saved)
    expect(current()).toEqual(expected)
    expect(getLoadIssue()).toBeUndefined()
  })
})

describe('a saved board with a composed view', () => {
  it('survives a reload with its tree, fields, rows, and minted tool', async () => {
    localStorage.clear()
    useBoardStore.setState({ document: structuredClone(initialDocument), commands: [] })
    useBoardStore.setState((state) => ({ document: { ...state.document, widgets: [] } }))
    const composed = await executeTool(composeView, {
      title: 'Client onboarding',
      fields: [
        { key: 'name', label: 'Client name', type: 'text', required: true },
        { key: 'tier', label: 'Tier', type: 'select', options: ['Gold', 'Silver'] },
      ],
      tree: {
        kind: 'tabs',
        props: { labels: ['Client', 'Tier'] },
        children: [
          { kind: 'text_input', props: { field: 'name' } },
          { kind: 'stack', children: [{ kind: 'segmented', props: { field: 'tier' } }, { kind: 'submit' }] },
        ],
      },
    })
    expect(composed.error).toBeUndefined()
    const widgetId = String(composed.widgetId)
    await executeTool(createFormTool, {
      widgetId,
      toolName: 'add_client',
      description: 'Adds one client with a name and tier. Example: Ada, Gold.',
    })
    expect(submitFormValues(widgetId, { name: 'Ada', tier: 'Gold' }).ok).toBe(true)

    const saved = localStorage.getItem(BOARD_STORAGE_KEY) ?? ''
    expect(JSON.parse(saved).version).toBe(SAVED_FORMAT_VERSION)
    const expected = current()
    await loadSaved(saved)
    expect(getLoadIssue()).toBeUndefined()
    expect(current()).toEqual(expected)
    const view = current().document.widgets.find((widget) => widget.id === widgetId)
    expect(view?.type).toBe('view')
    expect(view?.dataset?.rows).toHaveLength(1)
  })

  it('a view with a broken tree is not loaded as a board', async () => {
    const saved = JSON.parse(fixture('wedding')) as { state: { document: { widgets: unknown[] } } }
    saved.state.document.widgets.push({
      ...(saved.state.document.widgets[0] as object),
      id: 'w_brokenview1',
      type: 'view',
      config: { tree: { kind: 42 } },
    })
    await loadSaved(JSON.stringify(saved))
    expect(getLoadIssue()).toBeDefined()
  })
})

describe('a saved board that cannot be opened', () => {
  const broken: Array<[string, string]> = [
    ['text that is not JSON', '{"state":{"document":'],
    [
      'a version 3 board whose widgets are not a list',
      JSON.stringify({ version: 3, state: { document: { ...initialDocument, widgets: 'x' }, commands: [] } }),
    ],
    [
      'a version 4 board with a widget of an unknown type',
      JSON.stringify({
        version: 4,
        state: {
          document: {
            ...initialDocument,
            widgets: [{ id: 'w_abcdef12', type: 'mystery', title: 'X', position: { x: 0, y: 0, w: 2, h: 2 }, config: {} }],
          },
          commands: [],
        },
      }),
    ],
    [
      'a board from a newer version',
      JSON.stringify({ version: 9, state: { document: initialDocument, commands: [] } }),
    ],
  ]

  for (const [label, raw] of broken) {
    it(`${label}: keeps a backup and starts an empty board`, async () => {
      await loadSaved(raw)
      expect(localStorage.getItem(BOARD_BACKUP_KEY)).toBe(raw)
      expect(getLoadIssue()).toEqual({ backedUp: true })
      expect(useBoardStore.getState().document.widgets).toEqual([])
      expect(useBoardStore.persist.hasHydrated()).toBe(true)

      // The next change saves the empty board, and the backup stays.
      humanRenameBoard('Fresh start')
      expect(JSON.parse(localStorage.getItem(BOARD_STORAGE_KEY) ?? '{}').state.document.title).toBe(
        'Fresh start',
      )
      expect(localStorage.getItem(BOARD_BACKUP_KEY)).toBe(raw)
    })
  }
})

describe('the message for a board that cannot be opened', () => {
  let root: Root | undefined
  afterEach(() => {
    act(() => root?.unmount())
    root = undefined
    document.body.innerHTML = ''
  })

  it('shows what happened and how to report it, then can be dismissed', async () => {
    await loadSaved('not json at all')
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(<LoadIssueBanner />))
    expect(document.body.textContent).toContain('Your saved board could not be opened')
    expect(document.body.textContent).toContain('kept your old board safely in this browser')
    expect(document.body.textContent).toContain('github.com/ribbons-digital/chameleon/issues')
    const start = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Start on the empty board',
    )
    expect(start).toBeDefined()
    act(() => start?.click())
    expect(document.body.textContent).not.toContain('Your saved board could not be opened')
    expect(localStorage.getItem(BOARD_BACKUP_KEY)).toBe('not json at all')
  })
})
