import { z } from 'zod'
import { FIELD_KEY, fieldsByKey } from './fields'
import { createNodeId, NODE_ID_PATTERN } from './ids'
import { LIMITS } from './limits'
import type { Field, FieldType, ViewNode } from './types'

/*
 * The catalog of composed view nodes (spec 5) and the tree validator.
 *
 * A tree is checked in two passes. `normalizeTree` checks each node's shape:
 * a known kind, props that match the kind's schema, the children it allows,
 * node ids, depth, and node count. `checkTree` then checks the tree against
 * the view's fields: each input binds a field of a type it fits, and each
 * draft has a submit that can save it. Every problem names its exact path,
 * such as `tree.children[2].props.field`.
 */

export const CATALOG_VERSION = 1

export type NodeGroup = 'layout' | 'inputs' | 'actions'

type ChildRule = { min: number; max: number; kinds?: readonly string[] }

export type KindSpec = {
  kind: string
  group: NodeGroup
  purpose: string
  props: z.ZodObject
  /** Undefined: the kind takes no children. */
  children?: ChildRule
  /** Inputs only: the field types the input fits. */
  binds?: readonly FieldType[]
  example: Record<string, unknown>
}

const label = z.string().min(1).max(40)

function labelsFor(min: number, max: number, what: string) {
  return z
    .array(label)
    .min(min)
    .max(max)
    .describe(`One label per child, in order: the ${what} people see. Labels must be unique.`)
}

const gap = z
  .enum(['none', 'small', 'medium', 'large'])
  .default('medium')
  .describe('Space between children.')

const inputBase = {
  field: z
    .string()
    .regex(FIELD_KEY)
    .describe("The key of one of this view's own fields. The input's kind must fit the field's type."),
  label: z
    .string()
    .min(1)
    .max(60)
    .optional()
    .describe("Shown with the input. Defaults to the field's label."),
  description: z.string().max(200).optional().describe('Help text under the input.'),
}

const placeholder = z.string().max(80).optional().describe('Hint text shown while the input is empty.')

function inputSpec(
  kind: string,
  purpose: string,
  binds: readonly FieldType[],
  example: Record<string, unknown>,
  extra: Record<string, z.ZodType> = {},
): KindSpec {
  return {
    kind,
    group: 'inputs',
    purpose,
    props: z.object({ ...inputBase, ...extra }).strict(),
    binds,
    example: { kind, props: example },
  }
}

/** Kinds a toolbar may hold: the ones that join its arrow-key movement. */
const TOOLBAR_CHILDREN = ['submit', 'toggle', 'separator'] as const

export const CATALOG: readonly KindSpec[] = [
  {
    kind: 'stack',
    group: 'layout',
    purpose: 'Puts children in a column or a row. A row wraps on narrow screens.',
    props: z
      .object({
        direction: z.enum(['vertical', 'horizontal']).default('vertical'),
        gap,
      })
      .strict(),
    children: { min: 1, max: 30 },
    example: {
      kind: 'stack',
      props: { direction: 'vertical' },
      children: [{ kind: 'text_input', props: { field: 'name' } }],
    },
  },
  {
    kind: 'grid',
    group: 'layout',
    purpose: 'Puts children in equal columns. Columns become one on a phone.',
    props: z
      .object({
        columns: z.number().int().min(1).max(4).default(2),
        gap,
      })
      .strict(),
    children: { min: 1, max: 30 },
    example: {
      kind: 'grid',
      props: { columns: 2 },
      children: [
        { kind: 'text_input', props: { field: 'first_name' } },
        { kind: 'text_input', props: { field: 'last_name' } },
      ],
    },
  },
  {
    kind: 'section',
    group: 'layout',
    purpose: 'A titled group of children, with optional help text.',
    props: z
      .object({
        title: z.string().min(1).max(80),
        description: z.string().max(300).optional(),
      })
      .strict(),
    children: { min: 1, max: 30 },
    example: {
      kind: 'section',
      props: { title: 'Contact', description: 'How we reach you.' },
      children: [{ kind: 'text_input', props: { field: 'email' } }],
    },
  },
  {
    kind: 'tabs',
    group: 'layout',
    purpose: 'Shows one child at a time, chosen by a row of tabs. The open tab is not saved.',
    props: z.object({ labels: labelsFor(2, 12, 'tab names') }).strict(),
    children: { min: 2, max: 12 },
    example: {
      kind: 'tabs',
      props: { labels: ['Details', 'Notes'] },
      children: [
        { kind: 'text_input', props: { field: 'name' } },
        { kind: 'textarea', props: { field: 'notes' } },
      ],
    },
  },
  {
    kind: 'accordion',
    group: 'layout',
    purpose: 'Sections that open and close from their headings. Open sections are not saved.',
    props: z
      .object({
        labels: labelsFor(1, 12, 'section headings'),
        multiple: z.boolean().default(false).describe('true lets several sections stay open.'),
      })
      .strict(),
    children: { min: 1, max: 12 },
    example: {
      kind: 'accordion',
      props: { labels: ['Billing'] },
      children: [{ kind: 'text_input', props: { field: 'billing_email' } }],
    },
  },
  {
    kind: 'steps',
    group: 'layout',
    purpose:
      'A multi-step form: one child per step, with Back and Next. Input in the steps is a draft until the submit in the last step adds one row. The current step is not saved.',
    props: z.object({ labels: labelsFor(2, LIMITS.stepsPerSteps, 'step names') }).strict(),
    children: { min: 2, max: LIMITS.stepsPerSteps },
    example: {
      kind: 'steps',
      props: { labels: ['About you', 'Confirm'] },
      children: [
        { kind: 'text_input', props: { field: 'name' } },
        { kind: 'submit', props: { label: 'Send' } },
      ],
    },
  },
  {
    kind: 'split',
    group: 'layout',
    purpose: 'Panels side by side (or stacked) that a person can resize. Sizes are not saved. Stacks on a phone.',
    props: z
      .object({
        direction: z.enum(['horizontal', 'vertical']).default('horizontal'),
        sizes: z
          .array(z.number().int().min(10).max(90))
          .min(2)
          .max(3)
          .optional()
          .describe('Starting size of each panel in percent, one per child, adding up to 100.'),
      })
      .strict(),
    children: { min: 2, max: 3 },
    example: {
      kind: 'split',
      props: { sizes: [40, 60] },
      children: [
        { kind: 'text_input', props: { field: 'name' } },
        { kind: 'textarea', props: { field: 'notes' } },
      ],
    },
  },
  {
    kind: 'scroll',
    group: 'layout',
    purpose: 'Limits its child to a height and scrolls the rest.',
    props: z
      .object({
        maxHeight: z.number().int().min(2).max(LIMITS.maxWidgetH).describe('Height in board grid rows.'),
      })
      .strict(),
    children: { min: 1, max: 1 },
    example: {
      kind: 'scroll',
      props: { maxHeight: 6 },
      children: [{ kind: 'textarea', props: { field: 'notes' } }],
    },
  },
  {
    kind: 'toolbar',
    group: 'layout',
    purpose: `A row of buttons and small inputs with one tab stop and arrow-key movement. Children: ${TOOLBAR_CHILDREN.join(', ')}.`,
    props: z
      .object({ label: z.string().min(1).max(60).default('Actions').describe('The name screen readers and agents use.') })
      .strict(),
    children: { min: 1, max: 12, kinds: TOOLBAR_CHILDREN },
    example: {
      kind: 'toolbar',
      props: { label: 'Quick add' },
      children: [
        { kind: 'toggle', props: { field: 'urgent' } },
        { kind: 'submit', props: { label: 'Add' } },
      ],
    },
  },
  {
    kind: 'separator',
    group: 'layout',
    purpose: 'A line between groups of content.',
    props: z.object({ orientation: z.enum(['horizontal', 'vertical']).default('horizontal') }).strict(),
    example: { kind: 'separator', props: {} },
  },
  inputSpec('text_input', 'One line of text.', ['text', 'url'], { field: 'name' }, { placeholder }),
  inputSpec('textarea', 'Several lines of text.', ['text'], { field: 'notes' }, { placeholder }),
  inputSpec('number_input', 'A number, typed or stepped.', ['number'], { field: 'budget' }),
  inputSpec(
    'slider',
    'A number picked by dragging along a range.',
    ['number'],
    { field: 'team_size', min: 1, max: 50, step: 1 },
    {
      min: z.number().describe('Smallest value.'),
      max: z.number().describe('Largest value. Must be more than min.'),
      step: z.number().positive().describe('Distance between values.'),
    },
  ),
  inputSpec(
    'rating',
    'A score from a row of stars.',
    ['number'],
    { field: 'priority', max: 5 },
    { max: z.number().int().min(3).max(10).default(5).describe('Number of stars.') },
  ),
  inputSpec('switch', 'An on and off setting.', ['boolean'], { field: 'newsletter' }),
  inputSpec('checkbox', 'A yes or no box.', ['boolean'], { field: 'agreed_terms' }),
  inputSpec('toggle', 'A button that stays pressed for yes.', ['boolean'], { field: 'urgent' }),
  inputSpec('radio', 'One choice from a short visible list.', ['select'], { field: 'plan' }),
  inputSpec(
    'segmented',
    'One choice from a row of up to 5 buttons.',
    ['select'],
    { field: 'size' },
  ),
  inputSpec(
    'select',
    'One choice (select field) or several (multi_select field) from a popup list.',
    ['select', 'multi_select'],
    { field: 'industry' },
    { placeholder },
  ),
  inputSpec(
    'combobox',
    'Search a list and pick one choice, several choices (multi_select), or rows (reference).',
    ['select', 'multi_select', 'reference'],
    { field: 'services' },
    { placeholder },
  ),
  inputSpec(
    'autocomplete',
    'Free text that suggests values already in this view.',
    ['text'],
    { field: 'city' },
    { placeholder },
  ),
  inputSpec('date', 'A date, typed or picked from a calendar.', ['date'], { field: 'start_date' }),
  inputSpec('time', 'A 24-hour time.', ['time'], { field: 'call_time' }),
  inputSpec('datetime', 'A date and a time.', ['datetime'], { field: 'kickoff_at' }),
  inputSpec('color', 'A hex color from a color picker.', ['color'], { field: 'brand_color' }),
  {
    kind: 'submit',
    group: 'actions',
    purpose:
      'A button that turns the draft into one new row of this view, then clears the draft. Inside steps it must be in the last step. One submit per draft: per steps node, and one for inputs outside any steps.',
    props: z
      .object({ label: z.string().min(1).max(30).default('Submit').describe('Button text.') })
      .strict(),
    example: { kind: 'submit', props: { label: 'Add client' } },
  },
]

export const NODE_KINDS = CATALOG.map((spec) => spec.kind)

const SPECS = new Map(CATALOG.map((spec) => [spec.kind, spec]))

export function kindSpec(kind: string): KindSpec | undefined {
  return SPECS.get(kind)
}

export function isInputKind(kind: string): boolean {
  return SPECS.get(kind)?.group === 'inputs'
}

/** The JSON Schema of a kind's props, as describe_catalog and errors show it. */
export function propsJsonSchema(spec: KindSpec): unknown {
  return z.toJSONSchema(spec.props, { target: 'draft-7', reused: 'inline', io: 'input' })
}

export type TreeIssue = {
  code: 'INVALID_CONFIG' | 'FIELD_NOT_FOUND'
  message: string
  /** Where the problem is, such as `tree.children[2].props.field`. */
  path: string
  nodeId?: string
  /** The props schema of the node's kind, when the props are wrong. */
  expected?: unknown
  /** Field keys involved, for dependents. */
  uses?: string[]
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const NODE_KEYS = new Set(['id', 'kind', 'props', 'children'])

function issuePath(base: string, path: readonly PropertyKey[]): string {
  return path.reduce<string>(
    (text, part) => (typeof part === 'number' ? `${text}[${part}]` : `${text}.${String(part)}`),
    base,
  )
}

type NormalizeState = { count: number; ids: Set<string> }

/**
 * Checks the shape of one node and its children, and returns a clean copy:
 * props with their defaults, and an id on every node.
 *
 * `taken` holds ids already used elsewhere in the tree (edit_view), so a
 * new node cannot reuse one. `depth` is the depth of `raw` (the root is 1),
 * and `countBefore` the number of nodes outside it.
 */
export function normalizeTree(
  raw: unknown,
  options: { path?: string; taken?: ReadonlySet<string>; depth?: number; countBefore?: number } = {},
): { ok: true; tree: ViewNode } | { ok: false; issue: TreeIssue } {
  const state: NormalizeState = {
    count: options.countBefore ?? 0,
    ids: new Set(options.taken ?? []),
  }
  const result = normalizeNode(raw, options.path ?? 'tree', options.depth ?? 1, state)
  return 'issue' in result ? { ok: false, issue: result.issue } : { ok: true, tree: result.node }
}

function normalizeNode(
  raw: unknown,
  path: string,
  depth: number,
  state: NormalizeState,
): { node: ViewNode } | { issue: TreeIssue } {
  const fail = (message: string, at = path, extra: Partial<TreeIssue> = {}) => ({
    issue: { code: 'INVALID_CONFIG' as const, message, path: at, ...extra },
  })
  if (!isObject(raw)) {
    return fail('A node must be an object: { kind, props, children }.')
  }
  for (const key of Object.keys(raw)) {
    if (!NODE_KEYS.has(key)) {
      return fail(`A node has only id, kind, props, and children, not "${key}".`, `${path}.${key}`)
    }
  }
  if (typeof raw.kind !== 'string') {
    return fail(`A node needs a kind. Kinds: ${NODE_KINDS.join(', ')}.`, `${path}.kind`)
  }
  const spec = SPECS.get(raw.kind)
  if (!spec) {
    return fail(
      `Unknown node kind "${raw.kind}". Kinds: ${NODE_KINDS.join(', ')}. Call describe_catalog.`,
      `${path}.kind`,
    )
  }
  if (depth > LIMITS.viewDepth) {
    return fail(`The tree is deeper than ${LIMITS.viewDepth} levels here. Use fewer nested layout nodes.`)
  }
  state.count += 1
  if (state.count > LIMITS.nodesPerView) {
    return fail(`A view holds at most ${LIMITS.nodesPerView} nodes. This node is one too many.`)
  }

  let id: string
  if (raw.id === undefined) {
    do id = createNodeId()
    while (state.ids.has(id))
  } else if (typeof raw.id !== 'string' || !NODE_ID_PATTERN.test(raw.id)) {
    return fail('A node id looks like "n_x8Kd2qAb". Leave id out and the app makes one.', `${path}.id`)
  } else if (state.ids.has(raw.id)) {
    return fail(`Node id "${raw.id}" is used twice. Each node needs its own id.`, `${path}.id`)
  } else {
    id = raw.id
  }
  state.ids.add(id)

  if (raw.props !== undefined && !isObject(raw.props)) {
    return fail('props must be an object.', `${path}.props`, { expected: propsJsonSchema(spec) })
  }
  const parsed = spec.props.safeParse(raw.props ?? {})
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    return fail(
      `${spec.kind} props: ${first?.message ?? 'invalid'}.`,
      issuePath(`${path}.props`, first?.path ?? []),
      { expected: propsJsonSchema(spec), nodeId: id },
    )
  }

  const node: ViewNode = { id, kind: spec.kind, props: parsed.data as Record<string, unknown> }
  const rule = spec.children
  if (!rule) {
    if (raw.children !== undefined && !(Array.isArray(raw.children) && raw.children.length === 0)) {
      return fail(`A ${spec.kind} node takes no children.`, `${path}.children`, { nodeId: id })
    }
    return { node }
  }
  if (!Array.isArray(raw.children)) {
    return fail(
      `A ${spec.kind} node needs children: ${rule.min === rule.max ? rule.min : `${rule.min} to ${rule.max}`}.`,
      `${path}.children`,
      { nodeId: id },
    )
  }
  if (raw.children.length < rule.min || raw.children.length > rule.max) {
    return fail(
      `A ${spec.kind} node takes ${rule.min === rule.max ? rule.min : `${rule.min} to ${rule.max}`} children, not ${raw.children.length}.`,
      `${path}.children`,
      { nodeId: id },
    )
  }
  const children: ViewNode[] = []
  for (const [index, child] of raw.children.entries()) {
    const childPath = `${path}.children[${index}]`
    if (rule.kinds && isObject(child) && typeof child.kind === 'string' && !rule.kinds.includes(child.kind)) {
      return fail(
        `A ${spec.kind} holds only ${rule.kinds.join(', ')}, not ${child.kind}.`,
        `${childPath}.kind`,
      )
    }
    const result = normalizeNode(child, childPath, depth + 1, state)
    if ('issue' in result) return result
    children.push(result.node)
  }
  node.children = children
  return { node }
}

/** Every node with its path, parent, and the nearest steps node above it. */
export type NodeEntry = {
  node: ViewNode
  path: string
  parent?: ViewNode
  index: number
  depth: number
  /** The draft the node belongs to: the nearest steps node above it, or the root. */
  scopeId: string
  /** The steps node above it and which step it is in, if any. */
  step?: { stepsId: string; index: number }
}

export function walkTree(tree: ViewNode, path = 'tree'): NodeEntry[] {
  const entries: NodeEntry[] = []
  const visit = (
    node: ViewNode,
    at: string,
    parent: ViewNode | undefined,
    index: number,
    depth: number,
    scopeId: string,
    step: NodeEntry['step'],
  ) => {
    entries.push({ node, path: at, parent, index, depth, scopeId, step })
    node.children?.forEach((child, childIndex) => {
      const inSteps = node.kind === 'steps'
      visit(
        child,
        `${at}.children[${childIndex}]`,
        node,
        childIndex,
        depth + 1,
        inSteps ? node.id : scopeId,
        inSteps ? { stepsId: node.id, index: childIndex } : step,
      )
    })
  }
  visit(tree, path, undefined, 0, 1, tree.id, undefined)
  return entries
}

/** Inputs and the submit of each draft, by scope id. */
export function draftScopes(tree: ViewNode): Map<string, { inputs: NodeEntry[]; submits: NodeEntry[] }> {
  const scopes = new Map<string, { inputs: NodeEntry[]; submits: NodeEntry[] }>()
  for (const entry of walkTree(tree)) {
    const isInput = isInputKind(entry.node.kind)
    if (!isInput && entry.node.kind !== 'submit') continue
    const scope = scopes.get(entry.scopeId) ?? { inputs: [], submits: [] }
    if (isInput) scope.inputs.push(entry)
    else scope.submits.push(entry)
    scopes.set(entry.scopeId, scope)
  }
  return scopes
}

function fieldName(field: Field): string {
  return `“${field.label}” (${field.key})`
}

/**
 * Checks a normalized tree against the view's fields. Returns every
 * problem, first one first. An empty list means the tree is valid.
 */
export function checkTree(tree: ViewNode, fields: readonly Field[]): TreeIssue[] {
  const issues: TreeIssue[] = []
  const lookup = fieldsByKey([...fields])
  const entries = walkTree(tree)
  for (const entry of entries) {
    const { node, path } = entry
    const fail = (message: string, at = path, extra: Partial<TreeIssue> = {}) =>
      issues.push({ code: 'INVALID_CONFIG', message, path: at, nodeId: node.id, ...extra })
    const labels = node.props.labels as string[] | undefined
    if (labels && node.children) {
      if (labels.length !== node.children.length) {
        fail(
          `A ${node.kind} has ${node.children.length} children but ${labels.length} labels. Give one label per child, in order.`,
          `${path}.props.labels`,
        )
      } else if (new Set(labels.map((text) => text.trim().toLowerCase())).size !== labels.length) {
        fail(`Each ${node.kind} label must be different.`, `${path}.props.labels`)
      }
    }
    if (node.kind === 'steps' && entry.step) {
      fail('A steps node cannot sit inside another steps node.')
    }
    if (node.kind === 'split') {
      const sizes = node.props.sizes as number[] | undefined
      if (sizes && node.children) {
        if (sizes.length !== node.children.length) {
          fail(`Give one size per panel: ${node.children.length} sizes.`, `${path}.props.sizes`)
        } else if (sizes.reduce((sum, size) => sum + size, 0) !== 100) {
          fail('Split sizes must add up to 100.', `${path}.props.sizes`)
        }
      }
    }
    if (node.kind === 'slider') {
      const min = node.props.min as number
      const max = node.props.max as number
      if (!(max > min)) fail('A slider needs max greater than min.', `${path}.props.max`)
    }
    if (node.kind === 'submit' && entry.step) {
      const steps = entries.find((candidate) => candidate.node.id === entry.step?.stepsId)
      const last = (steps?.node.children?.length ?? 0) - 1
      if (entry.step.index !== last) {
        fail('A submit inside steps must be in the last step, so the whole draft is filled first.')
      }
    }
    if (!isInputKind(node.kind)) continue
    const key = node.props.field as string
    const field = lookup.get(key)
    if (!field) {
      issues.push({
        code: 'FIELD_NOT_FOUND',
        message: `${node.kind} binds field "${key}", which this view does not have. Fields: ${fields.map((candidate) => candidate.key).join(', ') || 'none'}. Pass it in fields, or bind_data first.`,
        path: `${path}.props.field`,
        nodeId: node.id,
        uses: [key],
      })
      continue
    }
    const binds = SPECS.get(node.kind)?.binds ?? []
    if (!binds.includes(field.type)) {
      fail(
        `${node.kind} fits ${binds.join(' or ')} fields, but ${fieldName(field)} is ${field.type}. ${suggestKinds(field.type)}`,
        `${path}.props.field`,
        { uses: [key] },
      )
      continue
    }
    if (node.kind === 'segmented' && (field.options?.length ?? 0) > 5) {
      fail(
        `segmented shows up to 5 choices, but ${fieldName(field)} has ${field.options?.length}. Use radio or select.`,
        `${path}.props.field`,
        { uses: [key] },
      )
    }
  }

  for (const scope of draftScopes(tree).values()) {
    const inSteps = scope.inputs.concat(scope.submits).some((entry) => entry.step)
    if (scope.submits.length > 1) {
      const extra = scope.submits[1]
      issues.push({
        code: 'INVALID_CONFIG',
        message: `${inSteps ? 'These steps have' : 'The view, outside any steps, has'} more than one submit. Keep one submit per draft.`,
        path: extra.path,
        nodeId: extra.node.id,
      })
    }
    const submit = scope.submits[0]
    if (!submit) {
      for (const input of scope.inputs) {
        issues.push({
          code: 'INVALID_CONFIG',
          message:
            input.step
              ? 'This input is inside steps that have no submit. Add a submit node to the last step.'
              : 'This input has no submit to save it. Add a submit node to the view, outside any steps.',
          path: input.path,
          nodeId: input.node.id,
        })
      }
      continue
    }
    const bound = new Set(scope.inputs.map((input) => input.node.props.field as string))
    const missing = fields.filter((field) => field.required && !bound.has(field.key))
    if (missing.length > 0) {
      issues.push({
        code: 'INVALID_CONFIG',
        message: `This submit can never save: required ${missing.length === 1 ? 'field' : 'fields'} ${missing.map(fieldName).join(', ')} ${missing.length === 1 ? 'has' : 'have'} no input in its draft. Add an input for ${missing.length === 1 ? 'it' : 'each'}, or make ${missing.length === 1 ? 'it' : 'them'} optional with bind_data.`,
        path: submit.path,
        nodeId: submit.node.id,
        uses: missing.map((field) => field.key),
      })
    }
  }

  // A steps node whose last step holds no submit.
  for (const entry of entries) {
    if (entry.node.kind !== 'steps' || !entry.node.children) continue
    const lastIndex = entry.node.children.length - 1
    const hasSubmit = entries.some(
      (candidate) =>
        candidate.node.kind === 'submit' &&
        candidate.step?.stepsId === entry.node.id &&
        candidate.step.index === lastIndex,
    )
    if (!hasSubmit) {
      issues.push({
        code: 'INVALID_CONFIG',
        message: 'The last step of a steps node must hold a submit node.',
        path: `${entry.path}.children[${lastIndex}]`,
        nodeId: entry.node.id,
      })
    }
  }
  return issues
}

function suggestKinds(type: FieldType): string {
  const kinds = CATALOG.filter((spec) => spec.binds?.includes(type)).map((spec) => spec.kind)
  return kinds.length > 0 ? `For a ${type} field use ${kinds.join(', ')}.` : ''
}

/** Normalizes and checks a whole tree. The first problem wins. */
export function validateTree(
  raw: unknown,
  fields: readonly Field[],
): { ok: true; tree: ViewNode } | { ok: false; issue: TreeIssue } {
  const normalized = normalizeTree(raw)
  if (!normalized.ok) return normalized
  const [issue] = checkTree(normalized.tree, fields)
  return issue ? { ok: false, issue } : normalized
}

export function findNode(tree: ViewNode, nodeId: string): NodeEntry | undefined {
  return walkTree(tree).find((entry) => entry.node.id === nodeId)
}

export function countNodes(tree: ViewNode): number {
  return 1 + (tree.children ?? []).reduce((sum, child) => sum + countNodes(child), 0)
}

/** Node ids by path, such as `{ "tree": "n_…", "tree.children[0]": "n_…" }`. */
export function nodeIdsByPath(tree: ViewNode): Record<string, string> {
  return Object.fromEntries(walkTree(tree).map((entry) => [entry.path, entry.node.id]))
}

/** The same tree with each input's field renamed (old key → new key). */
export function renameTreeFields(tree: ViewNode, renames: ReadonlyMap<string, string>): ViewNode {
  const field = tree.props.field
  const props =
    typeof field === 'string' && renames.has(field)
      ? { ...tree.props, field: renames.get(field) }
      : tree.props
  return {
    ...tree,
    props,
    ...(tree.children ? { children: tree.children.map((child) => renameTreeFields(child, renames)) } : {}),
  }
}

/** Field keys the tree's inputs bind. */
export function fieldsUsed(tree: ViewNode): string[] {
  return [
    ...new Set(
      walkTree(tree)
        .filter((entry) => isInputKind(entry.node.kind))
        .map((entry) => entry.node.props.field as string),
    ),
  ]
}

/** Widget ids that nodes read with `source`. No Stage 3 kind has `source` yet. */
export function sourcesRead(tree: ViewNode): string[] {
  return [
    ...new Set(
      walkTree(tree)
        .map((entry) => entry.node.props.source)
        .filter((source): source is string => typeof source === 'string'),
    ),
  ]
}

/** True when the tree has a submit, so a minted tool can add rows like it does. */
export function hasCreatingSubmit(tree: ViewNode): boolean {
  return walkTree(tree).some((entry) => entry.node.kind === 'submit')
}

/**
 * A short outline of the tree, one line per node, indented by depth:
 * kind, id, and what the node shows or binds.
 */
export function outlineTree(tree: ViewNode, fields: readonly Field[]): string[] {
  const lookup = fieldsByKey([...fields])
  return walkTree(tree).map((entry) => {
    const { node } = entry
    const indent = '  '.repeat(entry.depth - 1)
    const parts = [`${node.kind} ${node.id}`]
    if (Array.isArray(node.props.labels)) parts.push(`[${(node.props.labels as string[]).join(' | ')}]`)
    if (typeof node.props.title === 'string') parts.push(`“${node.props.title}”`)
    if (isInputKind(node.kind)) {
      const key = node.props.field as string
      const field = lookup.get(key)
      parts.push(`field ${key}${field ? ` (“${field.label}”, ${field.type}${field.required ? ', required' : ''})` : ' (missing)'}`)
    }
    if (node.kind === 'submit') parts.push(`“${String(node.props.label)}”`)
    return `${indent}${parts.join(' ')}`
  })
}

export type ViewSummary = {
  nodeCount: number
  kinds: string[]
  fieldsUsed: string[]
  reads: string[]
}

export function summarizeView(tree: ViewNode): ViewSummary {
  return {
    nodeCount: countNodes(tree),
    kinds: [...new Set(walkTree(tree).map((entry) => entry.node.kind))],
    fieldsUsed: fieldsUsed(tree),
    reads: sourcesRead(tree),
  }
}

/**
 * The view nodes that a change to the view's fields would break: an input
 * whose field is gone or no longer fits, or a submit that would lose an
 * input for a required field. `renames` (old key → new key) is applied to
 * the tree first, so a rename never breaks a node.
 */
export function brokenViewNodes(
  tree: ViewNode,
  previousFields: readonly Field[],
  nextFields: readonly Field[],
  renames: ReadonlyMap<string, string> = new Map(),
): Array<{ nodeId: string; uses: string[]; message: string }> {
  const before = new Set(checkTree(tree, previousFields).map(issueKey))
  const renamed = renameTreeFields(tree, renames)
  const reverse = new Map([...renames].map(([from, to]) => [to, from]))
  return checkTree(renamed, nextFields)
    .filter((issue) => issue.uses && !before.has(issueKey(issue)))
    .map((issue) => ({
      nodeId: issue.nodeId ?? tree.id,
      uses: (issue.uses ?? []).map((key) => reverse.get(key) ?? key),
      message: issue.message,
    }))
}

function issueKey(issue: TreeIssue): string {
  return `${issue.nodeId}:${issue.message}`
}
