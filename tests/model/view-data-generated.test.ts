import { beforeEach, describe, expect, it } from 'vitest'
import { LIMITS } from '../../src/model/limits'
import { useBoardStore } from '../../src/store/boardStore'
import { composeView, readView } from '../../src/webmcp/tools/view'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/*
 * Generated trees of data nodes (Stage 4). Valid trees, with and without
 * `source`, must be accepted, and read_view must list what each reads.
 * A tree with one generated fault (a wrong field type, a bad source, or a
 * field that does not exist) must fail with the right code at the exact
 * path, and nothing may be saved. A fixed seed keeps each run the same.
 */

type RawNode = { kind: string; props?: Record<string, unknown>; children?: RawNode[] }

/** The fields a data node needs, by the part they play. */
type Roles = {
  text: string
  select: string
  number: string
  bool: string
  date: string
  datetime: string
  ref: string
  url: string
  end: string
}

const OWN_FIELDS = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'status', label: 'Status', type: 'select', options: ['Open', 'Done'] },
  { key: 'amount', label: 'Amount', type: 'number' },
  { key: 'done', label: 'Done', type: 'boolean' },
  { key: 'due', label: 'Due', type: 'date' },
  { key: 'ends', label: 'Ends', type: 'date' },
  { key: 'starts', label: 'Starts', type: 'datetime' },
  { key: 'parent', label: 'Parent', type: 'reference', target: 'self' },
  { key: 'photo', label: 'Photo', type: 'url' },
]
const OWN: Roles = {
  text: 'name',
  select: 'status',
  number: 'amount',
  bool: 'done',
  date: 'due',
  datetime: 'starts',
  ref: 'parent',
  url: 'photo',
  end: 'ends',
}

const SOURCE_FIELDS = [
  { key: 'company', label: 'Company', type: 'text' },
  { key: 'stage', label: 'Stage', type: 'select', options: ['Applied', 'Interview', 'Offer'] },
  { key: 'salary', label: 'Salary', type: 'number' },
  { key: 'active', label: 'Active', type: 'boolean' },
  { key: 'applied', label: 'Applied on', type: 'date' },
  { key: 'closes', label: 'Closes on', type: 'date' },
  { key: 'interview', label: 'Interview', type: 'datetime' },
  { key: 'lead', label: 'Lead', type: 'reference', target: 'self' },
  { key: 'site', label: 'Site', type: 'url' },
]
const SRC: Roles = {
  text: 'company',
  select: 'stage',
  number: 'salary',
  bool: 'active',
  date: 'applied',
  datetime: 'interview',
  ref: 'lead',
  url: 'site',
  end: 'closes',
}

function random(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
  }
}

type Random = ReturnType<typeof random>

const KINDS = ['text', 'stat', 'meter', 'list', 'grid_table', 'tree', 'calendar', 'timeline', 'chart', 'avatar'] as const

function filterFor(r: Random, f: Roles): Array<Record<string, unknown>> | undefined {
  if (r.next() < 0.5) return undefined
  return [
    r.pick([
      { field: f.date, is: r.pick(['today', 'this_week', 'this_month', 'upcoming', 'past']) },
      { field: f.bool, is: 'equals', value: r.next() < 0.5 },
      { field: f.number, is: 'at_least', value: r.int(0, 100) },
      { field: f.text, is: 'contains', value: 'a' },
      { field: f.select, is: 'is_set' },
    ]),
  ]
}

/** A valid data node of `kind` on the fields in `f`, reading `source` when given. */
function dataNode(r: Random, kind: (typeof KINDS)[number], f: Roles, source?: string): RawNode {
  const filter = filterFor(r, f)
  const base = { ...(source ? { source } : {}), ...(filter ? { filter } : {}) }
  const rowKids = (holder: boolean): RawNode[] | undefined => {
    if (source || r.next() < 0.5) return undefined
    const kids: RawNode[] = [{ kind: 'row_menu', props: { actions: r.pick([['duplicate'], ['delete'], ['duplicate', 'delete']]) } }]
    if (holder && r.next() < 0.5) kids.push({ kind: 'pagination', props: { pageSize: r.int(5, 50) } })
    return kids
  }
  switch (kind) {
    case 'text':
      return { kind, props: { markdown: `**Note** ${r.int(1, 99)}` } }
    case 'stat':
      return {
        kind,
        props: {
          label: 'Total',
          ...r.pick([{ aggregate: 'count' }, { aggregate: 'sum', field: f.number }, { aggregate: 'min', field: f.date }, { aggregate: 'max', field: f.datetime }]),
          ...base,
        },
      }
    case 'meter':
      return {
        kind,
        props: { label: 'Progress', ...r.pick([{ aggregate: 'count' }, { aggregate: 'sum', field: f.number, max: 1000 }]), ...base },
      }
    case 'list': {
      const children = rowKids(true)
      return {
        kind,
        props: {
          title: 'Items',
          titleField: f.text,
          detailFields: [f.select, f.date].slice(0, r.int(0, 2)),
          search: r.next() < 0.5,
          ...(r.next() < 0.5 ? { sort: { field: f.date, dir: r.pick(['asc', 'desc']) } } : {}),
          ...(r.next() < 0.5 ? { limit: r.int(1, 50) } : {}),
          ...base,
        },
        ...(children ? { children } : {}),
      }
    }
    case 'grid_table': {
      const children = rowKids(true)
      return {
        kind,
        props: { ...(r.next() < 0.5 ? { columns: [f.text, f.number, f.bool] } : {}), editable: r.next() < 0.5, ...base },
        ...(children ? { children } : {}),
      }
    }
    case 'tree': {
      const children = rowKids(false)
      return {
        kind,
        props: {
          title: 'Outline',
          titleField: f.text,
          parentField: f.ref,
          ...(r.next() < 0.5 ? { checkField: f.bool } : {}),
          ...(source ? { source } : {}),
        },
        ...(children ? { children } : {}),
      }
    }
    case 'calendar':
      return { kind, props: { title: 'Days', dateField: f.date, ...(r.next() < 0.5 ? { endField: f.end } : {}), titleField: f.text, ...base } }
    case 'timeline':
      return { kind, props: { title: 'When', dateField: r.pick([f.date, f.datetime]), titleField: f.text, dir: r.pick(['asc', 'desc']), ...base } }
    case 'chart':
      return {
        kind,
        props: {
          title: 'Chart',
          chartType: r.pick(['line', 'bar', 'area', 'pie']),
          xField: f.select,
          ...r.pick([{ aggregate: 'count' }, { aggregate: 'sum', yFields: [f.number] }, { aggregate: 'none', yFields: [f.number] }]),
          ...base,
        },
      }
    default:
      return { kind, props: { title: 'People', nameField: f.text, imageField: f.url, detailField: f.select, ...base } }
  }
}

/** A field of the wrong type for the node's first binding, and that binding's prop path. */
function wrongType(node: RawNode, f: Roles): { prop: string; key: string } | undefined {
  switch (node.kind) {
    case 'stat':
      return node.props?.field ? { prop: 'field', key: f.text } : undefined
    case 'meter':
      return node.props?.field ? { prop: 'field', key: f.text } : undefined
    case 'tree':
      return { prop: 'parentField', key: f.text }
    case 'calendar':
      return { prop: 'dateField', key: f.number }
    case 'timeline':
      return { prop: 'dateField', key: f.bool }
    case 'chart':
      return node.props?.yFields ? { prop: 'yFields', key: f.text } : undefined
    case 'avatar':
      return { prop: 'imageField', key: f.number }
    default:
      return undefined
  }
}

/** The prop path of a binding that names one field, for the missing-field fault. */
function firstBinding(node: RawNode): string | undefined {
  const order = ['field', 'titleField', 'dateField', 'xField', 'nameField', 'columns']
  return order.find((prop) => node.props?.[prop] !== undefined)
}

let sourceId = ''

async function addSource() {
  const result = await executeTool(composeView, {
    title: 'Job search',
    fields: SOURCE_FIELDS,
    tree: { kind: 'stack', children: [{ kind: 'text_input', props: { field: 'company' } }, { kind: 'submit' }] },
  })
  expect(result.ok).toBe(true)
  sourceId = result.widgetId as string
}

function genTree(seed: number): RawNode {
  const r = random(seed)
  const children = Array.from({ length: r.int(1, 6) }, () => {
    const kind = r.pick(KINDS)
    const sourced = kind !== 'text' && r.next() < 0.4
    return dataNode(r, kind, sourced ? SRC : OWN, sourced ? sourceId : undefined)
  })
  return { kind: 'stack', children }
}

function compose(tree: unknown) {
  return executeTool(composeView, { title: 'Generated data view', fields: OWN_FIELDS, tree })
}

function boardState() {
  const { document, commands } = useBoardStore.getState()
  return { widgets: document.widgets.length, version: document.stateVersion, commands: commands.length }
}

async function expectRefused(tree: unknown, code: string, path: string) {
  const before = boardState()
  const result = await compose(tree)
  expect(result.ok).toBe(false)
  const error = result.error as { code: string; details?: { path?: string } }
  expect({ code: error.code, path: error.details?.path }).toEqual({ code, path })
  expect(boardState()).toEqual(before)
  expect(localStorage.getItem('chameleon-board-v1') ?? '').not.toContain('Generated data view')
}

const SEEDS = Array.from({ length: 40 }, (_, index) => 5000 + index)

beforeEach(async () => {
  resetBoard(emptyBoard())
  await addSource()
})

describe('generated data node trees', () => {
  it.each(SEEDS)('seed %i is accepted, and read_view lists each source read', async (seed) => {
    const raw = genTree(seed)
    const result = await compose(raw)
    expect(result.error).toBeUndefined()
    const read = await executeTool(readView, { widgetId: result.widgetId })
    const reads = read.reads as Array<{ widgetId: string; fields: string[] }> | undefined
    const sourced = raw.children!.filter((child) => child.props?.source === sourceId)
    if (sourced.length > 0) {
      expect(reads?.map((entry) => entry.widgetId)).toContain(sourceId)
    } else {
      expect(reads ?? []).toEqual([])
    }
  })

  it.each(SEEDS)('seed %i: each fault fails at its exact path, and nothing is saved', async (seed) => {
    const r = random(seed * 11 + 7)
    const raw = genTree(seed)
    const index = r.int(0, raw.children!.length - 1)
    const node = raw.children![index]!
    const path = `tree.children[${index}]`
    const roles = node.props?.source ? SRC : OWN

    const wrong = wrongType(node, roles)
    if (wrong) {
      const copy = structuredClone(raw)
      const target = copy.children![index]!
      const many = Array.isArray(target.props![wrong.prop])
      target.props![wrong.prop] = many ? [wrong.key] : wrong.key
      await expectRefused(copy, 'INVALID_CONFIG', `${path}.props.${wrong.prop}${many ? '[0]' : ''}`)
    }

    const binding = firstBinding(node)
    if (binding) {
      const copy = structuredClone(raw)
      const target = copy.children![index]!
      const many = Array.isArray(target.props![binding])
      target.props![binding] = many ? ['not_a_field'] : 'not_a_field'
      await expectRefused(copy, 'FIELD_NOT_FOUND', `${path}.props.${binding}${many ? '[0]' : ''}`)
    }

    if (node.kind !== 'text') {
      const copy = structuredClone(raw)
      copy.children![index]!.props!.source = 'w_missing00'
      // A row menu cannot sit under a source node, so drop it for this fault.
      delete copy.children![index]!.children
      await expectRefused(copy, 'WIDGET_NOT_FOUND', `${path}.props.source`)
    }
  })
})

describe('data node rules', () => {
  it('refuses a row_menu under a node that reads another widget', async () => {
    await expectRefused(
      {
        kind: 'stack',
        children: [{ kind: 'list', props: { titleField: 'company', source: sourceId }, children: [{ kind: 'row_menu' }] }],
      },
      'INVALID_CONFIG',
      'tree.children[0].children[0]',
    )
  })

  it('refuses pagination outside a list or grid_table', async () => {
    await expectRefused({ kind: 'stack', children: [{ kind: 'pagination' }] }, 'INVALID_CONFIG', 'tree.children[0].kind')
  })

  it('refuses a tree whose parent field points to another widget', async () => {
    const fields = [...OWN_FIELDS, { key: 'other', label: 'Other', type: 'reference', target: sourceId }]
    const before = boardState()
    const result = await executeTool(composeView, {
      title: 'Generated data view',
      fields,
      tree: { kind: 'tree', props: { titleField: 'name', parentField: 'other' } },
    })
    expect((result.error as { code: string; details: { path: string } }).details.path).toBe('tree.props.parentField')
    expect(boardState()).toEqual(before)
  })

  it('refuses a filter test that cannot fit its field', async () => {
    await expectRefused(
      { kind: 'list', props: { titleField: 'name', filter: [{ field: 'amount', is: 'this_week' }] } },
      'INVALID_CONFIG',
      'tree.props.filter[0].is',
    )
    await expectRefused(
      { kind: 'list', props: { titleField: 'name', filter: [{ field: 'status', is: 'equals', value: 'Closed' }] } },
      'INVALID_CONFIG',
      'tree.props.filter[0].value',
    )
  })

  it('refuses a source that names the view itself, through edit_view', async () => {
    const result = await compose({ kind: 'stack', children: [{ kind: 'text', props: { markdown: 'Hi' } }] })
    const viewId = result.widgetId as string
    const { editView } = await import('../../src/webmcp/tools/view')
    const read = await executeTool(readView, { widgetId: viewId })
    const before = boardState()
    const edit = await executeTool(editView, {
      widgetId: viewId,
      expectedStateVersion: read.stateVersion,
      steps: [{ op: 'insert', parentId: (read.tree as { id: string }).id, node: { kind: 'stat', props: { label: 'N', source: viewId } } }],
    })
    expect((edit.error as { code: string; details: { path: string } }).code).toBe('INVALID_CONFIG')
    expect(boardState()).toEqual(before)
  })
})

describe('data nodes at each limit', () => {
  it('accepts 50 rows as a list limit and refuses 51', async () => {
    expect((await compose({ kind: 'list', props: { titleField: 'name', limit: 50 } })).ok).toBe(true)
    resetBoard(emptyBoard())
    await addSource()
    await expectRefused({ kind: 'list', props: { titleField: 'name', limit: 51 } }, 'INVALID_CONFIG', 'tree.props.limit')
  })

  it('accepts 5 filter tests and refuses 6', async () => {
    const clause = { field: 'name', is: 'is_set' }
    expect((await compose({ kind: 'list', props: { titleField: 'name', filter: Array(5).fill(clause) } })).ok).toBe(true)
    resetBoard(emptyBoard())
    await addSource()
    await expectRefused({ kind: 'list', props: { titleField: 'name', filter: Array(6).fill(clause) } }, 'INVALID_CONFIG', 'tree.props.filter')
  })

  it('accepts 20 grid columns and refuses 21', async () => {
    const many = Array.from({ length: 20 }, (_, index) => ({ key: `c${index}`, label: `Column ${index}`, type: 'text' }))
    const tree = (count: number) => ({ kind: 'grid_table', props: { columns: many.slice(0, 20).map((field) => field.key).concat(count > 20 ? ['c0'] : []) } })
    expect((await executeTool(composeView, { title: 'Wide', fields: many, tree: tree(20) })).ok).toBe(true)
    const before = boardState()
    const over = await executeTool(composeView, { title: 'Wide', fields: many, tree: tree(21) })
    expect((over.error as { details: { path: string } }).details.path).toBe('tree.props.columns')
    expect(boardState()).toEqual(before)
  })

  it(`accepts ${LIMITS.nodesPerView} data nodes and refuses one more`, async () => {
    const stats = (count: number) => ({
      kind: 'stack',
      children: Array.from({ length: Math.ceil(count / 30) }, (_, section) => ({
        kind: 'section',
        props: { title: 'Part' },
        children: Array.from({ length: Math.min(29, count - 1 - section * 30) }, () => ({ kind: 'stat', props: { label: 'Rows' } })),
      })),
    })
    const exact = stats(LIMITS.nodesPerView)
    const count = (node: RawNode): number => 1 + (node.children ?? []).reduce((sum, child) => sum + count(child), 0)
    // Trim to the exact limit.
    while (count(exact as RawNode) > LIMITS.nodesPerView) (exact.children.at(-1)!.children as unknown[]).pop()
    while (count(exact as RawNode) < LIMITS.nodesPerView) (exact.children.at(-1)!.children as unknown[]).push({ kind: 'stat', props: { label: 'Rows' } })
    expect((await compose(exact)).ok).toBe(true)
    resetBoard(emptyBoard())
    await addSource()
    const over = structuredClone(exact)
    over.children.at(-1)!.children.push({ kind: 'stat', props: { label: 'Rows' } })
    const result = await compose(over)
    expect((result.error as { code: string }).code).toBe('INVALID_CONFIG')
  })
})
