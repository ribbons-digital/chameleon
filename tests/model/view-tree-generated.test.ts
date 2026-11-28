import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { NODE_ID_PATTERN } from '../../src/model/ids'
import { LIMITS } from '../../src/model/limits'
import type { ViewNode } from '../../src/model/types'
import { countNodes } from '../../src/model/view'
import { useBoardStore } from '../../src/store/boardStore'
import { composeView, readView } from '../../src/webmcp/tools/view'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/*
 * Generated view trees (spec 4.5 and 5). Valid trees must be accepted. A
 * tree with one generated fault must fail with INVALID_CONFIG (or
 * FIELD_NOT_FOUND for an unknown field) at the exact path of the fault,
 * and nothing may be saved. A fixed seed keeps each run the same. Inputs
 * that once failed are kept in tests/fixtures/view-trees/regressions.json.
 */

type RawNode = { kind: string; props?: Record<string, unknown>; children?: RawNode[] }

const FIELDS = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'site', label: 'Website', type: 'url' },
  { key: 'budget', label: 'Budget', type: 'number' },
  { key: 'agreed', label: 'Agreed', type: 'boolean' },
  { key: 'size', label: 'Size', type: 'select', options: ['Small', 'Medium', 'Large'] },
  { key: 'industry', label: 'Industry', type: 'select', options: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] },
  { key: 'services', label: 'Services', type: 'multi_select', options: ['Design', 'Build', 'Run'] },
  { key: 'start', label: 'Start date', type: 'date' },
  { key: 'call', label: 'Call time', type: 'time' },
  { key: 'kickoff', label: 'Kickoff', type: 'datetime' },
  { key: 'brand', label: 'Brand color', type: 'color' },
  { key: 'referrer', label: 'Referred by', type: 'reference', target: 'self' },
] as const

type FieldKey = (typeof FIELDS)[number]['key']

/** Each input kind with the fields it may bind. */
const INPUTS: Record<string, FieldKey[]> = {
  text_input: ['name', 'site'],
  textarea: ['name'],
  number_input: ['budget'],
  slider: ['budget'],
  rating: ['budget'],
  switch: ['agreed'],
  checkbox: ['agreed'],
  toggle: ['agreed'],
  radio: ['size', 'industry'],
  segmented: ['size'],
  select: ['size', 'industry', 'services'],
  combobox: ['size', 'services', 'referrer'],
  autocomplete: ['name'],
  date: ['start'],
  time: ['call'],
  datetime: ['kickoff'],
  color: ['brand'],
}

/** Fields an input kind must not bind, for the wrong-type fault. */
function wrongFieldFor(kind: string): FieldKey {
  const fits = new Set(INPUTS[kind])
  return FIELDS.map((field) => field.key).find((key) => !fits.has(key) && key !== 'industry')!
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

function inputNode(r: Random): RawNode {
  const kind = r.pick(Object.keys(INPUTS))
  const field = r.pick(INPUTS[kind]!)
  const props: Record<string, unknown> = { field }
  if (kind === 'slider') Object.assign(props, { min: 0, max: r.int(1, 100), step: 1 })
  if (kind === 'rating') props.max = r.int(3, 10)
  if (r.next() < 0.3) props.label = `Label ${r.int(1, 999)}`
  return { kind, props }
}

function labels(count: number, word: string) {
  return Array.from({ length: count }, (_, index) => `${word} ${index + 1}`)
}

/**
 * A valid node at `depth` (the root is 1). Steps only where `allowSteps`
 * is set, and never inside other steps.
 */
function genNode(r: Random, depth: number, allowSteps: boolean): RawNode {
  if (depth >= LIMITS.viewDepth || r.next() < 0.45) {
    return r.next() < 0.08 ? { kind: 'separator' } : inputNode(r)
  }
  const kinds = ['stack', 'grid', 'section', 'tabs', 'accordion', 'split', 'scroll', 'toolbar']
  if (allowSteps && depth <= LIMITS.viewDepth - 2) kinds.push('steps')
  const kind = r.pick(kinds)
  const children = (count: number) => Array.from({ length: count }, () => genNode(r, depth + 1, allowSteps))
  switch (kind) {
    case 'stack':
      return { kind, props: { direction: r.pick(['vertical', 'horizontal']), gap: r.pick(['none', 'small', 'medium', 'large']) }, children: children(r.int(1, 4)) }
    case 'grid':
      return { kind, props: { columns: r.int(1, 4) }, children: children(r.int(1, 4)) }
    case 'section':
      return { kind, props: { title: 'Section' }, children: children(r.int(1, 3)) }
    case 'tabs': {
      const count = r.int(2, 4)
      return { kind, props: { labels: labels(count, 'Tab') }, children: children(count) }
    }
    case 'accordion': {
      const count = r.int(1, 4)
      return { kind, props: { labels: labels(count, 'Part'), multiple: r.next() < 0.5 }, children: children(count) }
    }
    case 'split': {
      const count = r.int(2, 3)
      const sizes = count === 2 ? [40, 60] : [30, 30, 40]
      return { kind, props: r.next() < 0.5 ? { sizes } : {}, children: children(count) }
    }
    case 'scroll':
      return { kind, props: { maxHeight: r.int(2, 20) }, children: children(1) }
    case 'toolbar':
      return {
        kind,
        props: {},
        children: Array.from({ length: r.int(1, 3) }, () =>
          r.next() < 0.7 ? { kind: 'toggle', props: { field: 'agreed' } } : { kind: 'separator' },
        ),
      }
    default: {
      // steps: the last step holds the submit.
      const count = r.int(2, LIMITS.stepsPerSteps)
      const steps = Array.from({ length: count - 1 }, () => genNode(r, depth + 1, false))
      steps.push({ kind: 'stack', children: [genNode(r, depth + 2, false), { kind: 'submit', props: { label: 'Send' } }] })
      return { kind, props: { labels: labels(count, 'Step') }, children: steps }
    }
  }
}

function genTree(seed: number): RawNode {
  const r = random(seed)
  for (;;) {
    const children = Array.from({ length: r.int(1, 5) }, () => genNode(r, 2, true))
    children.push({ kind: 'submit', props: { label: 'Save' } })
    const tree: RawNode = { kind: 'stack', children }
    if (rawCount(tree) <= LIMITS.nodesPerView) return tree
  }
}

function rawCount(node: RawNode): number {
  return 1 + (node.children ?? []).reduce((sum, child) => sum + rawCount(child), 0)
}

/** Every node with its path and depth, in the order the app checks them. */
function rawEntries(
  node: RawNode,
  path = 'tree',
  depth = 1,
  parent?: RawNode,
): Array<{ node: RawNode; path: string; depth: number; parent?: RawNode }> {
  return [
    { node, path, depth, parent },
    ...(node.children ?? []).flatMap((child, index) =>
      rawEntries(child, `${path}.children[${index}]`, depth + 1, node),
    ),
  ]
}

function compose(tree: unknown) {
  return executeTool(composeView, {
    title: 'Generated view',
    fields: FIELDS,
    tree,
    rationale: 'generated tree test',
  })
}

function boardState() {
  const { document, commands } = useBoardStore.getState()
  return { widgets: document.widgets.length, version: document.stateVersion, commands: commands.length }
}

/** The call must fail at `path` and leave the board as it was. */
async function expectRefused(tree: unknown, code: string, path: string) {
  const before = boardState()
  const result = await compose(tree)
  expect(result.ok).toBe(false)
  const error = result.error as { code: string; details?: { path?: string } }
  expect(error.code).toBe(code)
  expect(error.details?.path).toBe(path)
  expect(boardState()).toEqual(before)
  expect(localStorage.getItem('chameleon-board-v1') ?? '').not.toContain('Generated view')
}

const SEEDS = Array.from({ length: 60 }, (_, index) => 1000 + index)

beforeEach(() => {
  resetBoard(emptyBoard())
})

describe('generated valid trees', () => {
  it.each(SEEDS)('seed %i is accepted with an id on every node', async (seed) => {
    const raw = genTree(seed)
    const result = await compose(raw)
    expect(result.error).toBeUndefined()
    expect(result.ok).toBe(true)
    const read = await executeTool(readView, { widgetId: result.widgetId })
    const tree = read.tree as ViewNode
    expect(countNodes(tree)).toBe(rawCount(raw))
    const ids = rawEntries(tree as unknown as RawNode).map((entry) => (entry.node as unknown as ViewNode).id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(NODE_ID_PATTERN)
    expect(Object.keys(result.nodeIds as object)).toHaveLength(ids.length)
  })
})

describe('generated faults fail at the exact path, and nothing is saved', () => {
  it.each(SEEDS)('seed %i', async (seed) => {
    const r = random(seed * 7 + 3)
    const tree = genTree(seed)
    const entries = rawEntries(tree)
    const inputs = entries.filter((entry) => entry.node.kind in INPUTS)
    const any = r.pick(entries)

    // Unknown kind.
    {
      const copy = structuredClone(tree)
      const target = rawEntries(copy).find((entry) => entry.path === any.path)!
      target.node.kind = 'carousel_slide'
      await expectRefused(copy, 'INVALID_CONFIG', `${any.path}.kind`)
    }
    if (inputs.length > 0) {
      const input = r.pick(inputs)
      // Wrong field type.
      {
        const copy = structuredClone(tree)
        const target = rawEntries(copy).find((entry) => entry.path === input.path)!
        target.node.props = { ...target.node.props, field: wrongFieldFor(target.node.kind) }
        await expectRefused(copy, 'INVALID_CONFIG', `${input.path}.props.field`)
      }
      // Missing field prop.
      {
        const copy = structuredClone(tree)
        const target = rawEntries(copy).find((entry) => entry.path === input.path)!
        delete target.node.props?.field
        await expectRefused(copy, 'INVALID_CONFIG', `${input.path}.props.field`)
      }
      // A field the view does not have.
      {
        const copy = structuredClone(tree)
        const target = rawEntries(copy).find((entry) => entry.path === input.path)!
        target.node.props = { ...target.node.props, field: 'not_a_field' }
        await expectRefused(copy, 'FIELD_NOT_FOUND', `${input.path}.props.field`)
      }
    }
    // Too deep: a leaf grows into a chain of stacks past the depth limit.
    if (rawEntries(tree).some((entry) => !entry.node.children && entry.node.kind !== 'submit' && entry.parent?.kind !== 'toolbar')) {
      const copy = structuredClone(tree)
      // Toolbar children cannot be stacks, so their faults show elsewhere.
      const leaves = rawEntries(copy).filter(
        (entry) => !entry.node.children && entry.node.kind !== 'submit' && entry.parent?.kind !== 'toolbar',
      )
      const leaf = r.pick(leaves)
      let node = leaf.node
      let path = leaf.path
      for (let depth = leaf.depth; depth <= LIMITS.viewDepth; depth += 1) {
        const inner = { ...node }
        node.kind = 'stack'
        node.props = {}
        node.children = [inner]
        node = node.children[0]!
        path = `${path}.children[0]`
      }
      // The node now at depth viewDepth + 1 is the first one too deep.
      await expectRefused(copy, 'INVALID_CONFIG', path)
    }
    // Too many nodes: sections of separators fill the root.
    {
      const copy = structuredClone(tree)
      while (rawCount(copy) <= LIMITS.nodesPerView) {
        copy.children!.unshift({ kind: 'section', props: { title: 'Filler' }, children: Array.from({ length: 30 }, () => ({ kind: 'separator' })) })
      }
      const first = rawEntries(copy)[LIMITS.nodesPerView]!
      await expectRefused(copy, 'INVALID_CONFIG', first.path)
    }
  })
})

describe('each limit in spec 4.5', () => {
  it(`accepts exactly ${LIMITS.nodesPerView} nodes and refuses one more`, async () => {
    // Root + 4 sections of up to 30 separators + submit.
    const sections = (total: number) => {
      const children: RawNode[] = []
      let left = total - 2 // the root and the submit
      while (left > 0) {
        const count = Math.min(30, left - 1)
        children.push({ kind: 'section', props: { title: 'Part' }, children: Array.from({ length: count }, () => ({ kind: 'separator' })) })
        left -= count + 1
      }
      return { kind: 'stack', children: [...children, { kind: 'submit' }] } as RawNode
    }
    const exact = sections(LIMITS.nodesPerView)
    expect(rawCount(exact)).toBe(LIMITS.nodesPerView)
    expect((await compose(exact)).ok).toBe(true)
    resetBoard(emptyBoard())
    const over = sections(LIMITS.nodesPerView)
    over.children!.splice(0, 0, { kind: 'separator' })
    expect(rawCount(over)).toBe(LIMITS.nodesPerView + 1)
    await expectRefused(over, 'INVALID_CONFIG', rawEntries(over)[LIMITS.nodesPerView]!.path)
  })

  it(`accepts a tree ${LIMITS.viewDepth} levels deep and refuses ${LIMITS.viewDepth + 1}`, async () => {
    const chain = (depth: number): RawNode => {
      let node: RawNode = { kind: 'text_input', props: { field: 'name' } }
      for (let level = depth - 1; level > 1; level -= 1) node = { kind: 'stack', children: [node] }
      return { kind: 'stack', children: [node, { kind: 'submit' }] }
    }
    expect((await compose(chain(LIMITS.viewDepth))).ok).toBe(true)
    resetBoard(emptyBoard())
    const deep = chain(LIMITS.viewDepth + 1)
    const tooDeep = rawEntries(deep).find((entry) => entry.depth === LIMITS.viewDepth + 1)!
    await expectRefused(deep, 'INVALID_CONFIG', tooDeep.path)
  })

  it(`accepts ${LIMITS.stepsPerSteps} steps and refuses ${LIMITS.stepsPerSteps + 1}`, async () => {
    const steps = (count: number): RawNode => ({
      kind: 'steps',
      props: { labels: labels(count, 'Step') },
      children: [
        ...Array.from({ length: count - 1 }, () => ({ kind: 'text_input', props: { field: 'name' } })),
        { kind: 'submit' },
      ],
    })
    expect((await compose(steps(LIMITS.stepsPerSteps))).ok).toBe(true)
    resetBoard(emptyBoard())
    await expectRefused(steps(LIMITS.stepsPerSteps + 1), 'INVALID_CONFIG', 'tree.props.labels')
  })

  it(`views count toward the ${LIMITS.widgetsPerBoard}-widget limit`, async () => {
    const tree = { kind: 'stack', children: [{ kind: 'text_input', props: { field: 'name' } }, { kind: 'submit' }] }
    for (let index = 0; index < LIMITS.widgetsPerBoard; index += 1) {
      expect((await compose(tree)).ok).toBe(true)
    }
    const before = boardState()
    const result = await compose(tree)
    expect((result.error as { code: string }).code).toBe('LIMIT_EXCEEDED')
    expect(boardState()).toEqual(before)
  })
})

describe('saved regression inputs', () => {
  const cases = JSON.parse(
    readFileSync(`${process.cwd()}/tests/fixtures/view-trees/regressions.json`, 'utf8'),
  ) as Array<{ name: string; tree: unknown; ok: boolean; code?: string; path?: string }>

  it.each(cases.map((entry) => [entry.name, entry] as const))('%s', async (_name, entry) => {
    if (entry.ok) {
      const result = await compose(entry.tree)
      expect(result.error).toBeUndefined()
      return
    }
    await expectRefused(entry.tree, entry.code!, entry.path!)
  })
})
