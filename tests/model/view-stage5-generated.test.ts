import { beforeEach, describe, expect, it } from 'vitest'
import { useBoardStore } from '../../src/store/boardStore'
import { composeView, readView } from '../../src/webmcp/tools/view'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/*
 * Generated trees of the Stage 5 kinds: schedule, gantt, lanes, canvas,
 * mention_text, dialog, drawer, popover, hover_card, tooltip, command,
 * toast, and swipe_actions. Valid trees must be accepted. A tree with one
 * generated fault (a wrong field type, a missing field, a node in the
 * wrong place) must fail with the right code at the exact path, and
 * nothing may be saved. A fixed seed keeps each run the same.
 */

type RawNode = { kind: string; props?: Record<string, unknown>; children?: RawNode[] }

const FIELDS = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'status', label: 'Status', type: 'select', options: ['To do', 'Doing', 'Done'] },
  { key: 'x', label: 'X', type: 'number' },
  { key: 'y', label: 'Y', type: 'number' },
  { key: 'done', label: 'Done', type: 'boolean' },
  { key: 'starts_on', label: 'Starts on', type: 'date' },
  { key: 'ends_on', label: 'Ends on', type: 'date' },
  { key: 'starts_at', label: 'Starts at', type: 'datetime' },
  { key: 'ends_at', label: 'Ends at', type: 'datetime' },
  { key: 'parent', label: 'Under', type: 'reference', target: 'self' },
  { key: 'links', label: 'Links', type: 'reference', target: 'self', multiple: true },
  { key: 'site', label: 'Site', type: 'url' },
  { key: 'note', label: 'Note', type: 'text' },
]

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

const KINDS = ['schedule', 'gantt', 'lanes', 'canvas', 'list', 'grid_table', 'tree', 'new_row', 'tooltip', 'command'] as const
type Kind = (typeof KINDS)[number]

function inputs(r: Random): RawNode[] {
  const pool: RawNode[] = [
    { kind: 'text_input', props: { field: 'name' } },
    { kind: 'select', props: { field: 'status' } },
    { kind: 'number_input', props: { field: 'x' } },
    { kind: 'checkbox', props: { field: 'done' } },
    { kind: 'date', props: { field: 'starts_on' } },
    { kind: 'datetime', props: { field: 'starts_at' } },
    { kind: 'mention_text', props: { field: 'note', mentionsField: 'links' } },
  ]
  return pool.filter(() => r.next() < 0.5).slice(0, 5)
}

/** A dialog or drawer of `mode`: empty, or inputs and a submit, with or without a toast. */
function overlay(r: Random, mode: 'new_row' | 'edit_row' | 'view_row'): RawNode {
  const kind = r.pick(['dialog', 'drawer'])
  if (mode === 'view_row') {
    return { kind, props: { mode, title: 'Row', ...(r.next() < 0.5 ? { fields: ['name', 'status'] } : {}) } }
  }
  const toast: RawNode[] = r.next() < 0.5 ? [{ kind: 'toast', props: { message: 'Saved' } }] : []
  const children = r.next() < 0.4 ? toast : [...inputs(r), { kind: 'submit', props: { label: 'Save' } }, ...toast]
  return { kind, props: { mode, title: mode === 'new_row' ? 'New row' : 'Edit row', ...(mode === 'new_row' ? { triggerLabel: 'Add' } : {}) }, ...(children.length ? { children } : {}) }
}

/** The row parts a list, grid_table, or tree may hold, each at most once. */
function rowParts(r: Random, holder: string): RawNode[] {
  const parts: RawNode[] = []
  if (r.next() < 0.5) parts.push({ kind: 'row_menu', props: { actions: r.pick([['edit'], ['edit', 'delete'], ['duplicate']]) } })
  if (r.next() < 0.5) parts.push(overlay(r, 'edit_row'))
  if (r.next() < 0.5) parts.push(overlay(r, 'view_row'))
  if (r.next() < 0.5) parts.push({ kind: 'popover', props: { fields: ['status', 'starts_on'] } })
  if (r.next() < 0.5) parts.push({ kind: 'hover_card', props: { urlField: 'site' } })
  if (holder === 'list' && r.next() < 0.5) parts.push({ kind: 'swipe_actions', props: { actions: r.pick([['edit'], ['delete'], ['edit', 'delete']]) } })
  return parts
}

function node(r: Random, kind: Kind): RawNode {
  switch (kind) {
    case 'schedule': {
      const start = r.int(0, 20)
      return {
        kind,
        props: {
          titleField: 'name',
          startField: 'starts_at',
          endField: 'ends_at',
          range: r.pick(['day', 'week']),
          ...(r.next() < 0.5 ? { trackField: 'status' } : {}),
          dayStart: start,
          dayEnd: r.int(start + 1, 24),
          step: r.pick([15, 30, 60]),
        },
      }
    }
    case 'gantt': {
      const dated = r.next() < 0.5
      return {
        kind,
        props: {
          titleField: 'name',
          startField: dated ? 'starts_on' : 'starts_at',
          endField: dated ? 'ends_on' : 'ends_at',
          ...(r.next() < 0.5 ? { parentField: 'parent' } : {}),
        },
      }
    }
    case 'lanes':
      return { kind, props: { groupByField: 'status', titleField: 'name', detailFields: ['starts_on', 'site'].slice(0, r.int(0, 2)) } }
    case 'canvas':
      return { kind, props: { titleField: 'name', xField: 'x', yField: 'y', ...(r.next() < 0.5 ? { linksField: 'links' } : {}) } }
    case 'list':
    case 'grid_table': {
      const children = rowParts(r, kind)
      return { kind, props: kind === 'list' ? { titleField: 'name' } : {}, ...(children.length ? { children } : {}) }
    }
    case 'tree': {
      const children = rowParts(r, kind)
      return { kind, props: { titleField: 'name', parentField: 'parent' }, ...(children.length ? { children } : {}) }
    }
    case 'new_row':
      return overlay(r, 'new_row')
    case 'tooltip':
      return { kind, props: { text: 'A hint.' } }
    default:
      return { kind: 'command', props: { label: 'Find a row' } }
  }
}

function genTree(seed: number): RawNode {
  const r = random(seed)
  const children = Array.from({ length: r.int(1, 5) }, () => node(r, r.pick(KINDS)))
  return { kind: 'stack', children }
}

function compose(tree: unknown) {
  return executeTool(composeView, { title: 'Generated stage 5 view', fields: FIELDS, tree })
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
  expect(localStorage.getItem('chameleon-board-v1') ?? '').not.toContain('Generated stage 5 view')
}

/** A field of the wrong type for one binding of the node, and that binding's path. */
function wrongType(raw: RawNode, at: string): { path: string; set: (copy: RawNode) => void } | undefined {
  const top = (prop: string, key: string) => ({
    path: `${at}.props.${prop}`,
    set: (copy: RawNode) => {
      copy.props![prop] = key
    },
  })
  switch (raw.kind) {
    case 'schedule':
      return top('startField', 'starts_on')
    case 'gantt':
      return top('startField', 'done')
    case 'lanes':
      return top('groupByField', 'name')
    case 'canvas':
      return top('xField', 'name')
    default: {
      const index = raw.children?.findIndex((child) => child.kind === 'hover_card') ?? -1
      if (index >= 0) {
        return {
          path: `${at}.children[${index}].props.urlField`,
          set: (copy) => {
            copy.children![index]!.props!.urlField = 'x'
          },
        }
      }
      const mention = raw.children?.findIndex((child) => child.kind === 'mention_text') ?? -1
      if (mention >= 0) {
        return {
          path: `${at}.children[${mention}].props.mentionsField`,
          set: (copy) => {
            copy.children![mention]!.props!.mentionsField = 'parent'
          },
        }
      }
      return undefined
    }
  }
}

/** A structural fault: the node in a place its kind does not allow. */
function misplaced(raw: RawNode, at: string): { path: string; code: string; set: (copy: RawNode) => void } | undefined {
  if (raw.kind === 'dialog' || raw.kind === 'drawer') {
    // A row window outside any list.
    return {
      path: `${at}.props.mode`,
      code: 'INVALID_CONFIG',
      set: (copy) => {
        copy.props!.mode = 'edit_row'
        delete copy.props!.triggerLabel
      },
    }
  }
  if (raw.kind === 'schedule') {
    return {
      path: `${at}.props.dayEnd`,
      code: 'INVALID_CONFIG',
      set: (copy) => {
        copy.props!.dayEnd = copy.props!.dayStart
      },
    }
  }
  if (raw.kind === 'grid_table' || raw.kind === 'tree') {
    // swipe_actions belongs to a list only.
    return {
      path: `${at}.children[0].kind`,
      code: 'INVALID_CONFIG',
      set: (copy) => {
        copy.children = [{ kind: 'swipe_actions' }]
      },
    }
  }
  return undefined
}

const SEEDS = Array.from({ length: 40 }, (_, index) => 9100 + index)

beforeEach(() => {
  resetBoard(emptyBoard())
})

describe('generated Stage 5 trees', () => {
  it.each(SEEDS)('seed %i is accepted and reads back unchanged', async (seed) => {
    const raw = genTree(seed)
    const result = await compose(raw)
    expect(result.error).toBeUndefined()
    const read = await executeTool(readView, { widgetId: result.widgetId })
    const kinds = (node: { kind: string; children?: unknown[] }): string[] => [
      node.kind,
      ...((node.children ?? []) as Array<{ kind: string }>).flatMap(kinds),
    ]
    expect(kinds(read.tree as RawNode)).toEqual(kinds(raw))
  })

  it.each(SEEDS)('seed %i: each fault fails at its exact path, and nothing is saved', async (seed) => {
    const r = random(seed * 13 + 5)
    const raw = genTree(seed)
    const index = r.int(0, raw.children!.length - 1)
    const target = raw.children![index]!
    const at = `tree.children[${index}]`

    const wrong = wrongType(target, at)
    if (wrong) {
      const copy = structuredClone(raw)
      wrong.set(copy.children![index]!)
      await expectRefused(copy, 'INVALID_CONFIG', wrong.path)
    }

    const bound = ['startField', 'groupByField', 'xField', 'titleField'].find((prop) => target.props?.[prop] !== undefined)
    if (bound) {
      const copy = structuredClone(raw)
      copy.children![index]!.props![bound] = 'not_a_field'
      await expectRefused(copy, 'FIELD_NOT_FOUND', `${at}.props.${bound}`)
    }

    const place = misplaced(target, at)
    if (place) {
      const copy = structuredClone(raw)
      place.set(copy.children![index]!)
      await expectRefused(copy, place.code, place.path)
    }
  })
})

describe('Stage 5 rules', () => {
  it('refuses a new_row dialog inside a list', async () => {
    await expectRefused(
      { kind: 'list', props: { titleField: 'name' }, children: [{ kind: 'dialog', props: { mode: 'new_row', title: 'New' } }] },
      'INVALID_CONFIG',
      'tree.children[0].props.mode',
    )
  })

  it('refuses a dialog inside a dialog, and a drawer inside steps', async () => {
    await expectRefused(
      { kind: 'dialog', props: { title: 'Outer' }, children: [{ kind: 'drawer', props: { title: 'Inner' } }] },
      'INVALID_CONFIG',
      'tree',
    )
    await expectRefused(
      {
        kind: 'steps',
        props: { labels: ['One', 'Two'] },
        children: [
          { kind: 'stack', children: [{ kind: 'drawer', props: { title: 'Inner' } }] },
          { kind: 'stack', children: [{ kind: 'text_input', props: { field: 'name' } }, { kind: 'submit' }] },
        ],
      },
      'INVALID_CONFIG',
      'tree.children[0].children[0]',
    )
  })

  it('refuses a toast in a draft with no submit', async () => {
    await expectRefused({ kind: 'stack', children: [{ kind: 'toast', props: { message: 'Hi' } }] }, 'INVALID_CONFIG', 'tree.children[0]')
  })

  it('refuses two toasts in one draft', async () => {
    await expectRefused(
      {
        kind: 'stack',
        children: [
          { kind: 'text_input', props: { field: 'name' } },
          { kind: 'submit' },
          { kind: 'toast', props: { message: 'One' } },
          { kind: 'toast', props: { message: 'Two' } },
        ],
      },
      'INVALID_CONFIG',
      'tree.children[3]',
    )
  })

  it('refuses a view_row window with children', async () => {
    await expectRefused(
      {
        kind: 'list',
        props: { titleField: 'name' },
        children: [{ kind: 'drawer', props: { mode: 'view_row', title: 'Row' }, children: [{ kind: 'text_input', props: { field: 'name' } }] }],
      },
      'INVALID_CONFIG',
      'tree.children[0].children',
    )
  })

  it('refuses a gantt whose end type differs from its start', async () => {
    await expectRefused(
      { kind: 'gantt', props: { titleField: 'name', startField: 'starts_on', endField: 'ends_at' } },
      'INVALID_CONFIG',
      'tree.props.endField',
    )
  })

  it('refuses a canvas whose linksField holds one row', async () => {
    await expectRefused(
      { kind: 'canvas', props: { titleField: 'name', xField: 'x', yField: 'y', linksField: 'parent' } },
      'INVALID_CONFIG',
      'tree.props.linksField',
    )
  })
})

describe('Stage 5 nodes at each limit', () => {
  it('accepts a schedule from 0 to 24 and refuses dayEnd 25', async () => {
    const schedule = (dayEnd: number) => ({ kind: 'schedule', props: { titleField: 'name', startField: 'starts_at', endField: 'ends_at', dayStart: 0, dayEnd } })
    expect((await compose(schedule(24))).ok).toBe(true)
    resetBoard(emptyBoard())
    await expectRefused(schedule(25), 'INVALID_CONFIG', 'tree.props.dayEnd')
  })

  it('accepts 12 popover fields and refuses 13', async () => {
    const keys = FIELDS.map((field) => field.key)
    const popover = (count: number) => ({
      kind: 'list',
      props: { titleField: 'name' },
      children: [{ kind: 'popover', props: { fields: Array.from({ length: count }, (_, index) => keys[index % keys.length]) } }],
    })
    expect((await compose(popover(12))).ok).toBe(true)
    resetBoard(emptyBoard())
    await expectRefused(popover(13), 'INVALID_CONFIG', 'tree.children[0].props.fields')
  })

  it('accepts a list holding all 7 row parts, and refuses an 8th', async () => {
    const parts = [
      { kind: 'row_menu' },
      { kind: 'dialog', props: { mode: 'edit_row', title: 'Edit' } },
      { kind: 'drawer', props: { mode: 'view_row', title: 'View' } },
      { kind: 'popover', props: { fields: ['status'] } },
      { kind: 'hover_card', props: { urlField: 'site' } },
      { kind: 'swipe_actions' },
      { kind: 'pagination' },
    ]
    expect((await compose({ kind: 'list', props: { titleField: 'name' }, children: parts })).ok).toBe(true)
    resetBoard(emptyBoard())
    await expectRefused(
      { kind: 'list', props: { titleField: 'name' }, children: [...parts, { kind: 'popover', props: { fields: ['name'] } }] },
      'INVALID_CONFIG',
      'tree.children',
    )
  })

  it('accepts a dialog with 30 children and refuses 31', async () => {
    const many = (count: number) => ({
      kind: 'dialog',
      props: { title: 'Many' },
      children: [...Array.from({ length: count - 1 }, () => ({ kind: 'text_input', props: { field: 'name' } })), { kind: 'submit' }],
    })
    expect((await compose(many(30))).ok).toBe(true)
    resetBoard(emptyBoard())
    await expectRefused(many(31), 'INVALID_CONFIG', 'tree.children')
  })

  it('accepts a 120-character toast and refuses 121', async () => {
    const toast = (length: number) => ({
      kind: 'stack',
      children: [{ kind: 'text_input', props: { field: 'name' } }, { kind: 'submit' }, { kind: 'toast', props: { message: 'a'.repeat(length) } }],
    })
    expect((await compose(toast(120))).ok).toBe(true)
    resetBoard(emptyBoard())
    await expectRefused(toast(121), 'INVALID_CONFIG', 'tree.children[2].props.message')
  })
})
