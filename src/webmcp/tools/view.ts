import { z } from 'zod'
import { fieldSchema } from '../../model/fields'
import { createWidgetId, NODE_ID_PATTERN } from '../../model/ids'
import { autoPlace } from '../../model/layout'
import { LIMITS } from '../../model/limits'
import { uniqueFieldKeys } from '../../model/migrate'
import { checkReferenceTargets } from '../../model/references'
import type { Field, ViewNode, ViewWidget, Widget } from '../../model/types'
import {
  CATALOG,
  CATALOG_VERSION,
  checkTree,
  countNodes,
  findNode,
  isDataKind,
  kindSpec,
  NODE_KINDS,
  nodeIdsByPath,
  normalizeTree,
  outlineTree,
  propsJsonSchema,
  sourcesRead,
  validateTree,
  walkTree,
  type NodeEntry,
  type TreeIssue,
} from '../../model/view'
import { createWidget } from '../../model/widgets'
import { useBoardStore } from '../../store/boardStore'
import { mutate } from '../../store/mutate'
import type { RegisterableTool } from '../modelContext'
import { makeTool } from '../makeTool'
import { err, errWithHint, ok, type ToolErr } from '../result'
import { MutationFields, Position, WidgetId } from '../schemas'
import { VIEW_TOOL_NAMES, type ViewToolName } from '../staticToolNames'

/** The hint for a tree that does not fit the catalog. */
const TREE_HINT =
  'The tree does not fit the catalog. details.path names the exact place; details.expected is the props schema of that node kind. Call describe_catalog, fix only that place, and retry.'

const ACT_NOTE =
  'After the view is on the board, snapshot or query lists each control with its action names (for example setValue, setChecked, press). Read the names there before you call act; do not guess them.'

const NodeInput = z
  .record(z.string(), z.unknown())
  .describe(
    `A view node: { "kind": "<kind>", "props": { ... }, "children": [ <nodes> ] }. id is optional; the app assigns missing ids. Kinds: ${NODE_KINDS.join(', ')}. Call describe_catalog for each kind's props and children.`,
  )

const NodeId = z
  .string()
  .regex(NODE_ID_PATTERN)
  .describe('A node id from compose_view or read_view, such as "n_x8Kd2qAb".')

export const ComposeViewInput = z
  .object({
    title: z.string().min(1).max(80),
    description: z.string().max(300).optional().describe('Shown under the title.'),
    fields: z
      .array(fieldSchema)
      .max(LIMITS.fieldsPerDataset)
      .optional()
      .describe("The view's own data fields, as in bind_data. Inputs bind these by key."),
    tree: NodeInput,
    position: Position.optional(),
    ...MutationFields,
  })
  .strict()

const InsertStep = z
  .object({
    op: z.literal('insert'),
    parentId: NodeId,
    index: z.number().int().min(0).optional().describe('Place among the parent\'s children, from 0. Omit to add at the end.'),
    node: NodeInput,
  })
  .strict()
const UpdateStep = z
  .object({
    op: z.literal('update'),
    nodeId: NodeId,
    props: z
      .record(z.string(), z.unknown())
      .describe('Props to merge into the node. Pass null to remove one.'),
  })
  .strict()
const MoveStep = z
  .object({
    op: z.literal('move'),
    nodeId: NodeId,
    parentId: NodeId,
    index: z.number().int().min(0).optional(),
  })
  .strict()
const RemoveStep = z.object({ op: z.literal('remove'), nodeId: NodeId }).strict()

export const EditViewInput = z
  .object({
    widgetId: WidgetId,
    steps: z
      .array(z.discriminatedUnion('op', [InsertStep, UpdateStep, MoveStep, RemoveStep]))
      .min(1)
      .max(LIMITS.editViewSteps),
    ...MutationFields,
  })
  .strict()

type EditStep = z.infer<typeof EditViewInput>['steps'][number]

function treeError(issue: TreeIssue, extra: Record<string, unknown> = {}): ToolErr {
  return errWithHint(issue.code, issue.message, TREE_HINT, {
    path: issue.path,
    ...(issue.nodeId ? { nodeId: issue.nodeId } : {}),
    ...extra,
    ...(issue.expected ? { expected: issue.expected } : {}),
  })
}

function findView(widgetId: string): { view: ViewWidget } | { error: ToolErr } {
  const widget = useBoardStore
    .getState()
    .document.widgets.find((candidate) => candidate.id === widgetId)
  if (!widget) return { error: err('WIDGET_NOT_FOUND', `No widget has id "${widgetId}".`) }
  if (widget.type !== 'view') {
    return {
      error: err(
        'WRONG_WIDGET_TYPE',
        `“${widget.title}” is a ${widget.type}, not a composed view. Only views made with compose_view have a tree.`,
      ),
    }
  }
  return { view: widget }
}

function readsOf(tree: ViewNode, widgets: readonly Widget[]) {
  return sourcesRead(tree).map((widgetId) => ({
    widgetId,
    title: widgets.find((widget) => widget.id === widgetId)?.title ?? 'Removed widget',
  }))
}

export const composeView = makeTool({
  name: 'compose_view',
  description:
    'Creates a composed view: a widget built from catalog nodes, for anything the six built-in types do not cover, such as a calendar, a schedule, a project tree or gantt, lanes, a canvas of linked boxes, a dashboard of stats and charts, a multi-step form (steps), or a tabbed layout. Call describe_catalog first for node kinds and their props. Pass fields for the view\'s own data, and a tree. Data nodes (list, grid_table, tree, calendar, timeline, schedule, gantt, lanes, canvas, chart, stat, meter, avatar) show the view\'s rows; with source they read another widget\'s rows, read-only. Inputs write a draft; a submit node turns the draft into one row of this view, and a dialog or drawer holds its own draft to add or edit a row. Returns the widget id, every node id by path, and an outline. Add rows with add_rows. To give yourself a tool that adds rows like a submit does, call create_form_tool on the view next.',
  input: ComposeViewInput,
  handler: (input) => {
    const document = useBoardStore.getState().document
    if (document.widgets.length >= LIMITS.widgetsPerBoard) {
      return err('LIMIT_EXCEEDED', `The board already has ${LIMITS.widgetsPerBoard} widgets.`, {
        limit: 'widgetsPerBoard',
        maximum: LIMITS.widgetsPerBoard,
      })
    }
    const fields = (input.fields ?? []) as Field[]
    const duplicate = uniqueFieldKeys(fields)
    if (duplicate) {
      return err('INVALID_CONFIG', `Field key "${duplicate}" is duplicated.`, { duplicateKey: duplicate })
    }
    const targetIssue = checkReferenceTargets(document.widgets, fields)
    if (targetIssue) return err(targetIssue.code, targetIssue.message, targetIssue.details)

    const checked = validateTree(input.tree, fields, { widgets: document.widgets })
    if (!checked.ok) return treeError(checked.issue)
    const tree = checked.tree

    const widgetId = createWidgetId()
    const timestamp = new Date().toISOString()
    let position = autoPlace(document.widgets, 'view', input.position)
    mutate(
      {
        actor: 'agent',
        action: 'compose_view',
        summary: `Built view “${input.title}”`,
        rationale: input.rationale,
      },
      (draft) => {
        position = autoPlace(draft.widgets, 'view', input.position)
        draft.widgets.push(
          createWidget({
            id: widgetId,
            type: 'view',
            title: input.title,
            position,
            config: {
              tree,
              ...(input.description ? { description: input.description } : {}),
            },
            dataset: { fields: structuredClone(fields), rows: [] },
            createdAt: timestamp,
            updatedAt: timestamp,
            lastModifiedBy: 'agent',
          }),
        )
      },
    )
    const hasSubmit = walkTree(tree).some((entry) => entry.node.kind === 'submit')
    return ok({
      widgetId,
      position,
      nodeIds: nodeIdsByPath(tree),
      outline: outlineTree(tree, fields),
      ...(fields.length > 0 && !hasSubmit && walkTree(tree).some((entry) => isDataKind(entry.node.kind) && entry.node.props.source === undefined)
        ? { rows: `The view has no rows yet. Add them with add_rows and widgetId ${widgetId}; it returns each row id, for reference fields such as a tree's parent.` }
        : {}),
      next: hasSubmit
        ? `To add rows yourself the way its submit does, call create_form_tool with widgetId ${widgetId}. ${ACT_NOTE}`
        : ACT_NOTE,
    })
  },
})

type Applied = { tree: ViewNode; inserted: string[]; touched: Map<string, number> }

/** The children list of a node that takes children, or an error for the step. */
function childrenOf(parent: ViewNode, stepIndex: number, at: string): ViewNode[] | ToolErr {
  const spec = kindSpec(parent.kind)
  if (!spec?.children) {
    return errWithHint(
      'INVALID_CONFIG',
      `A ${parent.kind} node takes no children.`,
      TREE_HINT,
      { step: stepIndex, path: at, nodeId: parent.id },
    )
  }
  parent.children ??= []
  return parent.children
}

function locate(
  tree: ViewNode,
  nodeId: string,
  stepIndex: number,
  key: string,
): { error: ToolErr; entry?: undefined } | { entry: NodeEntry; error?: undefined } {
  const entry = findNode(tree, nodeId)
  if (!entry) {
    return {
      error: err('NODE_NOT_FOUND', `Step ${stepIndex} names node "${nodeId}", which is not in this view.`, {
        step: stepIndex,
        nodeId,
        path: `steps[${stepIndex}].${key}`,
      }),
    }
  }
  return { entry }
}

function applySteps(original: ViewNode, steps: EditStep[]): Applied | ToolErr {
  const tree = structuredClone(original)
  const inserted: string[] = []
  const touched = new Map<string, number>()
  for (const [index, step] of steps.entries()) {
    const at = `steps[${index}]`
    if (step.op === 'insert') {
      const found = locate(tree, step.parentId, index, 'parentId')
      if (found.error) return found.error
      const parent = found.entry.node
      const list = childrenOf(parent, index, `${at}.parentId`)
      if (!Array.isArray(list)) return list
      const taken = new Set(walkTree(tree).map((entry) => entry.node.id))
      const normalized = normalizeTree(step.node, {
        path: `${at}.node`,
        taken,
        depth: found.entry.depth + 1,
        countBefore: countNodes(tree),
        parentKind: parent.kind,
      })
      if (!normalized.ok) return treeError(normalized.issue, { step: index })
      const position = Math.min(step.index ?? list.length, list.length)
      list.splice(position, 0, normalized.tree)
      for (const entry of walkTree(normalized.tree)) {
        inserted.push(entry.node.id)
        touched.set(entry.node.id, index)
      }
      touched.set(parent.id, index)
      continue
    }
    if (step.op === 'update') {
      const found = locate(tree, step.nodeId, index, 'nodeId')
      if (found.error) return found.error
      const node = found.entry.node
      const spec = kindSpec(node.kind)
      if (!spec) {
        return errWithHint('INVALID_CONFIG', `Node "${node.id}" has an unknown kind.`, TREE_HINT, { step: index, path: `${at}.nodeId` })
      }
      if ('kind' in step.props || 'children' in step.props || 'id' in step.props) {
        return errWithHint(
          'INVALID_CONFIG',
          'update changes props only. To change a node\'s kind, remove it and insert a new node.',
          TREE_HINT,
          { step: index, path: `${at}.props` },
        )
      }
      const merged: Record<string, unknown> = { ...node.props }
      for (const [key, value] of Object.entries(step.props)) {
        if (value === null) delete merged[key]
        else merged[key] = value
      }
      const parsed = spec.props.safeParse(merged)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        return errWithHint(
          'INVALID_CONFIG',
          `${node.kind} props: ${issue?.message ?? 'invalid'}.`,
          TREE_HINT,
          {
            step: index,
            nodeId: node.id,
            path: [`${at}.props`, ...(issue?.path ?? []).map(String)].join('.'),
            expected: propsJsonSchema(spec),
          },
        )
      }
      node.props = parsed.data as Record<string, unknown>
      touched.set(node.id, index)
      continue
    }
    if (step.op === 'move') {
      const found = locate(tree, step.nodeId, index, 'nodeId')
      if (found.error) return found.error
      const target = locate(tree, step.parentId, index, 'parentId')
      if (target.error) return target.error
      const { entry } = found
      if (!entry.parent) {
        return errWithHint('INVALID_CONFIG', 'The root node cannot move.', TREE_HINT, { step: index, path: `${at}.nodeId` })
      }
      if (findNode(entry.node, step.parentId)) {
        return errWithHint(
          'INVALID_CONFIG',
          'A node cannot move into itself or one of its own children.',
          TREE_HINT,
          { step: index, path: `${at}.parentId` },
        )
      }
      const list = childrenOf(target.entry.node, index, `${at}.parentId`)
      if (!Array.isArray(list)) return list
      entry.parent.children?.splice(entry.index, 1)
      const position = Math.min(step.index ?? list.length, list.length)
      list.splice(position, 0, entry.node)
      touched.set(entry.node.id, index)
      touched.set(entry.parent.id, index)
      touched.set(target.entry.node.id, index)
      continue
    }
    const found = locate(tree, step.nodeId, index, 'nodeId')
    if (found.error) return found.error
    const { entry } = found
    if (!entry.parent) {
      return errWithHint(
        'INVALID_CONFIG',
        'The root node cannot be removed. Remove its children, or remove the widget with remove_widget.',
        TREE_HINT,
        { step: index, path: `${at}.nodeId` },
      )
    }
    entry.parent.children?.splice(entry.index, 1)
    touched.set(entry.parent.id, index)
  }
  return { tree, inserted, touched }
}

export const editView = makeTool({
  name: 'edit_view',
  description:
    "Changes a composed view's tree with a list of steps, applied together: all steps succeed or none apply. Each step names a node id from compose_view or read_view. Steps: insert (a new node or subtree under a parent), update (merge props; null removes one), move (to a new parent or position), remove (a node and its children). The whole result is checked against the catalog, so do related changes in one call, such as an insert under tabs plus an update of the tabs labels. One call is one activity log entry and one undo step. Change the view's fields with bind_data.",
  input: EditViewInput,
  handler: (input) => {
    const found = findView(input.widgetId)
    if ('error' in found) return found.error
    const { view } = found
    const original = view.config.tree
    const applied = applySteps(original, input.steps)
    if (!('tree' in applied)) return applied

    // The whole result is checked again, as a last check.
    const whole = normalizeTree(applied.tree)
    if (!whole.ok) {
      return treeError(whole.issue, {
        step: (whole.issue.nodeId && applied.touched.get(whole.issue.nodeId)) ?? input.steps.length - 1,
      })
    }
    const fields = view.dataset.fields
    const context = { widgets: useBoardStore.getState().document.widgets, viewId: view.id }
    const before = new Set(checkTree(original, fields, context).map((issue) => `${issue.nodeId}:${issue.message}`))
    const fresh = checkTree(whole.tree, fields, context).filter(
      (issue) => !before.has(`${issue.nodeId}:${issue.message}`),
    )
    const existing = new Set(walkTree(original).map((entry) => entry.node.id))
    // A node the steps did not touch, broken by a change elsewhere, is a dependent.
    const dependents = fresh.filter(
      (issue) => issue.uses && issue.nodeId && existing.has(issue.nodeId) && !applied.touched.has(issue.nodeId),
    )
    if (dependents.length > 0) {
      return err(
        'FIELD_IN_USE',
        dependents[0].message,
        {
          dependents: dependents.map((issue) => ({
            widgetId: view.id,
            widgetTitle: view.title,
            nodeId: issue.nodeId,
            uses: issue.uses,
          })),
        },
      )
    }
    const [issue] = fresh
    if (issue) {
      return treeError(issue, {
        step: (issue.nodeId && applied.touched.get(issue.nodeId)) ?? input.steps.length - 1,
      })
    }

    const tree = whole.tree
    const timestamp = new Date().toISOString()
    const count = input.steps.length
    mutate(
      {
        actor: 'agent',
        action: 'edit_view',
        summary: `Changed the layout of “${view.title}” (${count} ${count === 1 ? 'step' : 'steps'})`,
        rationale: input.rationale,
      },
      (draft) => {
        const target = draft.widgets.find((candidate) => candidate.id === view.id)
        if (!target || target.type !== 'view') return
        target.config.tree = tree
        target.updatedAt = timestamp
        target.lastModifiedBy = 'agent'
      },
    )
    return ok({
      widgetId: view.id,
      insertedNodeIds: applied.inserted,
      outline: outlineTree(tree, fields),
    })
  },
})

export const ReadViewInput = z.object({ widgetId: WidgetId }).strict()

export const readView = makeTool({
  name: 'read_view',
  description:
    "Returns one composed view's full tree with node ids and props, its fields, its row count, an outline, and the other widgets it reads. Use before edit_view when you need node ids, or to check what the human sees. Use read_widget_data for its rows.",
  input: ReadViewInput,
  handler: (input) => {
    const found = findView(input.widgetId)
    if ('error' in found) return found.error
    const { view } = found
    return ok({
      widgetId: view.id,
      title: view.title,
      description: view.config.description,
      fields: view.dataset.fields,
      rowCount: view.dataset.rows.length,
      tree: view.config.tree,
      outline: outlineTree(view.config.tree, view.dataset.fields),
      reads: readsOf(view.config.tree, useBoardStore.getState().document.widgets),
    })
  },
})

export const DescribeCatalogInput = z
  .object({
    kinds: z
      .array(z.enum(NODE_KINDS as [string, ...string[]]))
      .min(1)
      .optional()
      .describe('Return only these kinds. Omit for the whole catalog.'),
  })
  .strict()

const GROUP_ORDER = ['layout', 'data', 'inputs', 'actions'] as const

export const describeCatalog = makeTool({
  name: 'describe_catalog',
  description:
    'Lists every node kind a composed view may use, grouped as layout, data (show rows), inputs, and actions. For each kind: what it is for, its props schema, which children it allows, which field types it binds, and one example node. Also lists the rules a tree must follow. Call once before compose_view.',
  input: DescribeCatalogInput,
  handler: (input) => {
    const only = input.kinds ? new Set(input.kinds) : undefined
    const groups = GROUP_ORDER.map((group) => ({
      group,
      kinds: CATALOG.filter((spec) => spec.group === group && (!only || only.has(spec.kind))).map(
        (spec) => ({
          kind: spec.kind,
          purpose: spec.purpose,
          props: propsJsonSchema(spec),
          children: spec.children
            ? { min: spec.children.min, max: spec.children.max, ...(spec.children.kinds ? { kinds: spec.children.kinds } : {}) }
            : null,
          binds: spec.binds ?? [],
          example: spec.example,
        }),
      ),
    })).filter((group) => group.kinds.length > 0)
    return ok({
      catalogVersion: CATALOG_VERSION,
      groups,
      rules: [
        `A view has at most ${LIMITS.nodesPerView} nodes and ${LIMITS.viewDepth} levels.`,
        'An input binds one of the view\'s own fields with props.field; its kind must fit the field type.',
        'Inputs write a draft. The draft belongs to the nearest steps, dialog, or drawer above the input, or to the view. Each draft needs exactly one submit, and the submit of a steps node goes in its last step.',
        'Every required field needs an input in each draft that adds a row. An edit_row dialog or drawer saves only the fields it shows.',
        'mention_text binds a text field, and mentionsField names a reference field with multiple: true. Typing @ suggests rows; the rows the text mentions go into mentionsField.',
        'tabs, accordion, and steps take one label per child, in order.',
        "Data nodes show the view's own rows. With source set to another widget's id they show that widget's rows, read-only, and their field keys name that widget's fields. Add the view's own rows with add_rows.",
        'filter keeps only the rows that pass every test. Date tests (today, this_week, this_month, upcoming, past) use the viewer\'s today, so a dashboard stays current.',
        'row_menu, popover, hover_card, and an edit_row or view_row dialog or drawer go inside a list, grid_table, or tree; pagination inside a list or grid_table; swipe_actions inside a list. A node takes one of each at most, and one dialog or drawer per mode.',
        'A new_row dialog or drawer goes outside any list; a button opens it. A dialog or drawer cannot hold another one or sit inside steps. Leave its children out to get one input per field and a Save button.',
        'On a list, grid_table, or tree with source, row_menu, swipe_actions, and edit_row windows are refused: those rows are read-only here. popover, hover_card, and view_row read the source rows.',
        'A toast goes in the same steps, dialog, or drawer as the submit it follows, or outside them for the view\'s own submit. One toast per draft.',
        'Deletes from a row_menu or swipe_actions, and a submit inside confirm, need a person: act refuses them. Use delete_rows, add_rows, or a minted tool instead; undo reverses those.',
        'Each drag, resize, line, swipe edit, or edit window save writes one update_rows, which undo reverses. A tree refuses a move that puts a row under its own descendant.',
        "A tree's parentField holds a row id of the same rows. Add the top rows with add_rows first; it returns their ids for the parentField of the rows under them.",
        'A schedule needs datetime start and end fields; a gantt takes date or datetime fields of one type; lanes group by a select field; a canvas places boxes by two number fields.',
        'In act: a tree takes setChecked(row, true or false) and moveRow(row, parent, position), and names a nested row as "Task (in Room)"; a calendar takes moveEvent(row, "yyyy-mm-dd") and setMonth("yyyy-mm"); a schedule takes moveEvent(row, "HH:mm", day or track), setEnd(row, "HH:mm"), and showDate("yyyy-mm-dd"); lanes take moveCard(card, lane, position from 1); a canvas takes moveNode(box, x, y), connectNodes(a, b), disconnect(a, b), and fit(); a list with swipe_actions takes showActions(row) and hideActions(); a command takes setQuery(text), then run(row name); a mention_text takes setValue(text), and "@" with a row\'s name in the text mentions that row; a grid_table takes setCell(row, column, value); a row menu takes press with the item as its argument, such as press("Edit") or press("Duplicate"); pagination takes setPage(page).',
        'In act, press("Edit") on a row menu, or Edit on a swiped row, opens the row\'s window; fill its inputs and press its Save in the same act call. The edit is one change and one undo step.',
        'Open tabs, open sections, the current step, open windows, split sizes, the calendar month, the schedule day or week, the canvas zoom, the list search and page, and draft input are screen state: never saved, logged, or undone.',
      ],
      operate: ACT_NOTE,
    })
  },
})

const VIEW_TOOLS_BY_NAME = {
  compose_view: composeView,
  edit_view: editView,
  read_view: readView,
  describe_catalog: describeCatalog,
} satisfies Record<ViewToolName, RegisterableTool>

export const VIEW_TOOLS: RegisterableTool[] = VIEW_TOOL_NAMES.map((name) => VIEW_TOOLS_BY_NAME[name])
