import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ViewWidget } from '../../src/model/types'
import { initialDocument, useBoardStore } from '../../src/store/boardStore'
import { BOARD_STORAGE_KEY, getLoadIssue } from '../../src/store/persistStorage'
import { SAVED_FORMAT_VERSION } from '../../src/store/savedFormat'
import { addRows } from '../../src/webmcp/tools/data'
import { composeView } from '../../src/webmcp/tools/view'
import { executeTool } from '../helpers'

/*
 * A saved board with every Stage 5 node kind must load as it was saved.
 * Boards saved before Stage 5 (version 3, and version 4 from Stage 3)
 * must still load unchanged.
 */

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

const FIELDS = [
  { key: 'name', label: 'Name', type: 'text', required: true },
  { key: 'status', label: 'Status', type: 'select', options: ['To do', 'Doing', 'Done'] },
  { key: 'x', label: 'X', type: 'number' },
  { key: 'y', label: 'Y', type: 'number' },
  { key: 'starts_on', label: 'Starts on', type: 'date' },
  { key: 'ends_on', label: 'Ends on', type: 'date' },
  { key: 'starts_at', label: 'Starts at', type: 'datetime' },
  { key: 'ends_at', label: 'Ends at', type: 'datetime' },
  { key: 'parent', label: 'Under', type: 'reference', target: 'self' },
  { key: 'links', label: 'Links', type: 'reference', target: 'self', multiple: true },
  { key: 'site', label: 'Site', type: 'url' },
  { key: 'note', label: 'Note', type: 'text' },
]

const TREE = {
  kind: 'tabs',
  props: { labels: ['Week', 'Plan', 'Board', 'Map', 'Rows'] },
  children: [
    { kind: 'schedule', props: { titleField: 'name', startField: 'starts_at', endField: 'ends_at', range: 'week', dayStart: 8, dayEnd: 18, step: 30 } },
    { kind: 'gantt', props: { titleField: 'name', startField: 'starts_on', endField: 'ends_on', parentField: 'parent' } },
    { kind: 'lanes', props: { groupByField: 'status', titleField: 'name', detailFields: ['starts_on'] } },
    { kind: 'canvas', props: { titleField: 'name', xField: 'x', yField: 'y', linksField: 'links' } },
    {
      kind: 'stack',
      children: [
        { kind: 'tooltip', props: { text: 'Find a row, or add one.' } },
        { kind: 'command', props: { label: 'Find a row' } },
        {
          kind: 'dialog',
          props: { mode: 'new_row', title: 'New row', triggerLabel: 'Add a row' },
          children: [
            { kind: 'text_input', props: { field: 'name' } },
            { kind: 'mention_text', props: { field: 'note', mentionsField: 'links' } },
            { kind: 'submit', props: { label: 'Save' } },
            { kind: 'toast', props: { message: 'Row added' } },
          ],
        },
        {
          kind: 'list',
          props: { titleField: 'name' },
          children: [
            { kind: 'row_menu', props: { actions: ['edit', 'delete'] } },
            { kind: 'drawer', props: { mode: 'edit_row', title: 'Edit row' }, children: [{ kind: 'select', props: { field: 'status' } }, { kind: 'submit' }] },
            { kind: 'dialog', props: { mode: 'view_row', title: 'Row', fields: ['name', 'status'] } },
            { kind: 'popover', props: { fields: ['status', 'starts_on'] } },
            { kind: 'hover_card', props: { urlField: 'site' } },
            { kind: 'swipe_actions', props: { actions: ['edit', 'delete'] } },
          ],
        },
      ],
    },
  ],
}

describe('a saved board with the Stage 5 nodes', () => {
  it('survives a reload with its tree and rows unchanged', async () => {
    localStorage.clear()
    useBoardStore.setState({ document: { ...structuredClone(initialDocument), widgets: [] }, commands: [] })
    const composed = await executeTool(composeView, { title: 'Everything', fields: FIELDS, tree: TREE })
    expect(composed.error).toBeUndefined()
    const widgetId = String(composed.widgetId)
    const first = await executeTool(addRows, {
      widgetId,
      rows: [{ name: 'Kitchen', status: 'Doing', x: 0, y: 0, starts_on: '2026-12-01', ends_on: '2026-12-04', site: 'https://example.com' }],
    })
    const [kitchenId] = first.rowIds as string[]
    const second = await executeTool(addRows, {
      widgetId,
      rows: [{ name: 'Paint', status: 'To do', parent: kitchenId, links: [kitchenId], note: 'After @Kitchen' }],
    })
    expect(second.error).toBeUndefined()

    const saved = localStorage.getItem(BOARD_STORAGE_KEY) ?? ''
    expect(JSON.parse(saved).version).toBe(SAVED_FORMAT_VERSION)
    const expected = current()
    await loadSaved(saved)
    expect(getLoadIssue()).toBeUndefined()
    expect(current()).toEqual(expected)
    const view = current().document.widgets.find((widget) => widget.id === widgetId) as ViewWidget
    const kinds = JSON.stringify(view.config.tree).match(/"kind":"[a-z_]+"/g)
    for (const kind of ['schedule', 'gantt', 'lanes', 'canvas', 'mention_text', 'dialog', 'drawer', 'popover', 'hover_card', 'tooltip', 'command', 'toast', 'swipe_actions']) {
      expect(kinds).toContain(`"kind":"${kind}"`)
    }
    expect(view.dataset.rows).toHaveLength(2)
  })
})

describe('boards saved before Stage 5', () => {
  it.each(['sample', 'wedding', 'job-search', 'health-log'])('version 3 board %s loads, and a reload keeps it unchanged', async (name) => {
    await loadSaved(readFileSync(`${process.cwd()}/tests/fixtures/v3/${name}.json`, 'utf8'))
    expect(getLoadIssue()).toBeUndefined()
    const expected = current()
    await loadSaved(localStorage.getItem(BOARD_STORAGE_KEY) ?? '')
    expect(current()).toEqual(expected)
  })

  it('the Stage 3 version 4 board loads with its view tree as saved', async () => {
    const raw = readFileSync(`${process.cwd()}/tests/fixtures/v4-stage3/onboarding.json`, 'utf8')
    const savedTree = (JSON.parse(raw).state.document.widgets as ViewWidget[]).find((widget) => widget.type === 'view')?.config.tree
    await loadSaved(raw)
    expect(getLoadIssue()).toBeUndefined()
    const view = current().document.widgets.find((widget) => widget.type === 'view') as ViewWidget
    expect(view.config.tree).toEqual(savedTree)
  })
})
