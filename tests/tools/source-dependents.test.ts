import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { findDependents } from '../../src/model/dependents'
import type { ViewNode, ViewWidget } from '../../src/model/types'
import { initialDocument, useBoardStore } from '../../src/store/boardStore'
import { BOARD_STORAGE_KEY, dismissLoadIssue, getLoadIssue } from '../../src/store/persistStorage'
import { addRows, bindData } from '../../src/webmcp/tools/data'
import { composeView, readView } from '../../src/webmcp/tools/view'
import { addWidget, removeWidget } from '../../src/webmcp/tools/widgets'
import { deleteConfirmation } from '../../src/widgets/deleteConfirmation'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/*
 * A data node with `source` reads another widget's rows (Stage 4). Its
 * reads show in read_view, findDependents lists it, so a breaking change
 * to the source is refused with FIELD_IN_USE, a rename follows into it,
 * and a person who deletes the source sees the view named once.
 */

const JOB_FIELDS = [
  { key: 'company', label: 'Company', type: 'text', required: true },
  { key: 'stage', label: 'Stage', type: 'select', options: ['Applied', 'Interview', 'Offer'] },
  { key: 'applied_on', label: 'Applied on', type: 'date' },
  { key: 'interview_on', label: 'Interview', type: 'datetime' },
]

function doc() {
  return useBoardStore.getState().document
}

function view(id: string): ViewWidget {
  return doc().widgets.find((widget) => widget.id === id) as ViewWidget
}

function errorOf(result: Record<string, unknown>) {
  return result.error as { code: string; message: string; details?: { dependents?: Array<{ widgetId: string; nodeId?: string; uses: string[] }> } }
}

async function jobsAndDashboard() {
  const jobs = await executeTool(addWidget, { type: 'table', title: 'Applications', fields: JOB_FIELDS })
  const jobsId = jobs.widgetId as string
  await executeTool(addRows, {
    widgetId: jobsId,
    rows: [
      { company: 'Acme', stage: 'Applied', applied_on: '2026-11-24' },
      { company: 'Globex', stage: 'Interview', applied_on: '2026-11-20', interview_on: '2026-12-02T10:00:00+00:00' },
    ],
  })
  const dashboard = await executeTool(composeView, {
    title: 'Job search dashboard',
    tree: {
      kind: 'grid',
      props: { columns: 2 },
      children: [
        { kind: 'stat', props: { label: 'Applied this week', source: jobsId, filter: [{ field: 'applied_on', is: 'this_week' }] } },
        { kind: 'chart', props: { title: 'By stage', xField: 'stage', aggregate: 'count', source: jobsId } },
        { kind: 'list', props: { title: 'Next interviews', titleField: 'company', detailFields: ['interview_on'], sort: { field: 'interview_on' }, filter: [{ field: 'interview_on', is: 'upcoming' }], source: jobsId } },
      ],
    },
  })
  expect(dashboard.error).toBeUndefined()
  return { jobsId, dashboardId: dashboard.widgetId as string, nodeIds: dashboard.nodeIds as Record<string, string> }
}

beforeEach(() => {
  resetBoard(emptyBoard())
  dismissLoadIssue()
})

describe('source reads', () => {
  it('read_view lists each source, and the outline names the fields it reads', async () => {
    const { jobsId, dashboardId } = await jobsAndDashboard()
    const read = await executeTool(readView, { widgetId: dashboardId })
    expect(read.reads).toEqual([{ widgetId: jobsId, title: 'Applications' }])
    expect(JSON.stringify(read.outline)).toContain(`reads ${jobsId} (read-only): company, interview_on`)
  })

  it('findDependents lists every node that reads the source', async () => {
    const { jobsId, dashboardId, nodeIds } = await jobsAndDashboard()
    const dependents = findDependents(doc(), jobsId)
    const nodes = dependents.filter((dependent) => dependent.widgetId === dashboardId).map((dependent) => dependent.nodeId)
    expect(nodes).toEqual(expect.arrayContaining([nodeIds['tree.children[0]'], nodeIds['tree.children[1]'], nodeIds['tree.children[2]']]))
  })

  it('remove_widget refuses the source with FIELD_IN_USE and names the view once', async () => {
    const { jobsId } = await jobsAndDashboard()
    const before = doc().stateVersion
    const result = await executeTool(removeWidget, { widgetId: jobsId })
    expect(errorOf(result).code).toBe('FIELD_IN_USE')
    expect(errorOf(result).message).toBe('“Job search dashboard” reads “Applications”.')
    expect(doc().stateVersion).toBe(before)
  })

  it('a person deleting the source sees the view named once', async () => {
    const { jobsId } = await jobsAndDashboard()
    const text = deleteConfirmation({ title: 'Applications' }, findDependents(doc(), jobsId))
    expect(text.description.startsWith('“Job search dashboard” uses its data.')).toBe(true)
  })

  it('bind_data refuses a breaking change with FIELD_IN_USE and saves nothing', async () => {
    const { jobsId } = await jobsAndDashboard()
    const before = doc().stateVersion
    const result = await executeTool(bindData, {
      widgetId: jobsId,
      fields: JOB_FIELDS.filter((field) => field.key !== 'stage'),
    })
    expect(errorOf(result).code).toBe('FIELD_IN_USE')
    expect(errorOf(result).message).toContain('“Job search dashboard” still uses "stage"')
    expect(doc().stateVersion).toBe(before)
  })

  it('a rename follows into the nodes that read the source, in one undoable change', async () => {
    const { jobsId, dashboardId } = await jobsAndDashboard()
    const result = await executeTool(bindData, {
      widgetId: jobsId,
      fields: JOB_FIELDS.map((field) => (field.key === 'stage' ? { ...field, key: 'status', renamedFrom: 'stage' } : field)),
    })
    expect(result.error).toBeUndefined()
    const chart = (view(dashboardId).config.tree.children ?? [])[1] as ViewNode
    expect(chart.props.xField).toBe('status')
    useBoardStore.getState().undo()
    const undone = (view(dashboardId).config.tree.children ?? [])[1] as ViewNode
    expect(undone.props.xField).toBe('stage')
  })
})

describe('saved boards with data nodes', () => {
  it('survive a reload unchanged', async () => {
    const { dashboardId } = await jobsAndDashboard()
    await executeTool(composeView, {
      title: 'Renovation',
      fields: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'parent', label: 'Room', type: 'reference', target: 'self' },
        { key: 'done', label: 'Done', type: 'boolean' },
      ],
      tree: {
        kind: 'stack',
        children: [
          { kind: 'text', props: { markdown: '## Plan' } },
          { kind: 'meter', props: { label: 'Done', filter: [{ field: 'done', is: 'equals', value: true }] } },
          { kind: 'tree', props: { title: 'Rooms', titleField: 'name', parentField: 'parent', checkField: 'done' }, children: [{ kind: 'row_menu' }] },
          { kind: 'grid_table', props: { title: 'All' }, children: [{ kind: 'pagination', props: { pageSize: 5 } }] },
          { kind: 'confirm', props: { title: 'Add it?' }, children: [{ kind: 'submit' }] },
        ],
      },
    })
    const saved = structuredClone(doc())
    const raw = localStorage.getItem(BOARD_STORAGE_KEY)!
    expect(raw).toContain(dashboardId)

    useBoardStore.setState({ document: structuredClone(initialDocument), commands: [] })
    localStorage.setItem(BOARD_STORAGE_KEY, raw)
    await useBoardStore.persist.rehydrate()
    expect(getLoadIssue()).toBeUndefined()
    expect(doc()).toEqual(saved)
  })

  it('an older version 4 board from Stage 3 still loads unchanged', async () => {
    const raw = readFileSync(`${process.cwd()}/tests/fixtures/v4-stage3/onboarding.json`, 'utf8')
    const saved = JSON.parse(raw) as { version: number; state: { document: unknown; commands: unknown } }
    expect(saved.version).toBe(4)
    localStorage.clear()
    useBoardStore.setState({ document: structuredClone(initialDocument), commands: [] })
    localStorage.setItem(BOARD_STORAGE_KEY, raw)
    await useBoardStore.persist.rehydrate()
    expect(getLoadIssue()).toBeUndefined()
    const { document, commands } = useBoardStore.getState()
    expect({ document, commands }).toEqual(saved.state)
  })
})

describe('edit_view keeps source checks', () => {
  it('an insert with a missing source is refused at its path', async () => {
    const { dashboardId } = await jobsAndDashboard()
    const read = await executeTool(readView, { widgetId: dashboardId })
    const { editView } = await import('../../src/webmcp/tools/view')
    const result = await executeTool(editView, {
      widgetId: dashboardId,
      expectedStateVersion: read.stateVersion,
      steps: [{ op: 'insert', parentId: (read.tree as ViewNode).id, node: { kind: 'avatar', props: { nameField: 'company', source: 'w_gone0000' } } }],
    })
    expect(errorOf(result).code).toBe('WIDGET_NOT_FOUND')
    expect(errorOf(result).details).toMatchObject({ path: 'tree.children[3].props.source', step: 0 })
  })
})
