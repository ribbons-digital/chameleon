import { z } from 'zod'
import { brokenDependents, dependentNames } from '../../model/dependents'
import { bindFieldSchema, parseRowValues, type RowIssue } from '../../model/fields'
import { LIMITS } from '../../model/limits'
import { migrateRows, uniqueFieldKeys } from '../../model/migrate'
import {
  checkReferenceTargets,
  clearReferences,
  referenceContext,
} from '../../model/references'
import { treeLoopMessage, treeParentKeys } from '../../model/treeLoops'
import type { Actor, ChartConfig, DataSet, Field, FormConfig, KanbanConfig, TableConfig, ViewConfig, ViewNode, Widget } from '../../model/types'
import { brokenViewNodes, readsSource, renameTreeFields } from '../../model/view'
import { renameConfigKeys, validateConfig } from '../../model/widgets'
import { useBoardStore } from '../../store/boardStore'
import { mutate } from '../../store/mutate'
import { unfinishedWidgets, isRepeatedLogTitle } from '../../store/selectors'
import { appendRows } from '../../store/submit'
import { makeTool } from '../makeTool'
import { err, ok } from '../result'
import { MutationFields, WidgetId } from '../schemas'

export const BindDataInput = z
  .object({
    widgetId: WidgetId,
    fields: z.array(bindFieldSchema).min(1).max(LIMITS.fieldsPerDataset),
    ...MutationFields,
  })
  .strict()

export const AddRowsInput = z
  .object({
    widgetId: WidgetId,
    rows: z
      .array(z.record(z.string(), z.unknown()))
      .min(1)
      .max(LIMITS.rowsPerMutation)
      .describe(
        'Objects keyed by this widget\'s field keys. Checklist keys: text, done, due, note. This is how you fill table/kanban/checklist data — do not put it in a note.',
      ),
    ...MutationFields,
  })
  .strict()

export const UpdateRowsInput = z
  .object({
    widgetId: WidgetId,
    patches: z
      .array(
        z
          .object({
            rowId: z.string(),
            set: z
              .record(z.string(), z.unknown())
              .describe('Field key → new value. Pass null to clear a value.'),
          })
          .strict(),
      )
      .min(1)
      .max(LIMITS.rowsPerMutation),
    ...MutationFields,
  })
  .strict()

export const DeleteRowsInput = z
  .object({
    widgetId: WidgetId,
    rowIds: z.array(z.string()).min(1).max(LIMITS.rowsPerMutation),
    ...MutationFields,
  })
  .strict()

function findWidget(widgetId: string): Widget | undefined {
  return useBoardStore.getState().document.widgets.find((widget) => widget.id === widgetId)
}

function writableDataset(
  widget: Widget,
): { ok: true; dataset: DataSet } | { ok: false; code: 'WRONG_WIDGET_TYPE'; message: string } {
  if (widget.type === 'note') {
    return {
      ok: false,
      code: 'WRONG_WIDGET_TYPE',
      message: 'Note widgets have no dataset. Edit config.markdown with update_widget instead.',
    }
  }
  return { ok: true, dataset: widget.dataset }
}

function stamp(widget: Widget, actor: Actor, now: string) {
  widget.updatedAt = now
  widget.lastModifiedBy = actor
}

function assignBoundConfig(
  widget: Exclude<Widget, { type: 'note' } | { type: 'checklist' }>,
  config: Widget['config'],
) {
  switch (widget.type) {
    case 'table':
      widget.config = config as TableConfig
      return
    case 'kanban':
      widget.config = config as KanbanConfig
      return
    case 'chart':
      widget.config = config as ChartConfig
      return
    case 'form':
      widget.config = config as FormConfig
      return
    case 'view':
      widget.config = config as ViewConfig
      return
    default: {
      const _exhaustive: never = widget
      return _exhaustive
    }
  }
}

type BindField = z.infer<typeof bindFieldSchema>

/**
 * Reads the renames in a bind_data field list as new key → old key.
 * A field whose renamedFrom equals its own key is not a rename.
 */
function readRenames(
  input: BindField[],
  previous: Field[],
):
  | { ok: true; renames: Map<string, string> }
  | { ok: false; code: 'FIELD_NOT_FOUND' | 'INVALID_CONFIG'; message: string; details: unknown } {
  const renames = new Map<string, string>()
  const previousKeys = new Set(previous.map((field) => field.key))
  const sources = new Set<string>()
  for (const field of input) {
    const from = field.renamedFrom
    if (from === undefined || from === field.key) continue
    if (!previousKeys.has(from)) {
      return {
        ok: false,
        code: 'FIELD_NOT_FOUND',
        message: `renamedFrom "${from}" is not a field of this widget.`,
        details: { missingKey: from, fieldKey: field.key },
      }
    }
    if (sources.has(from)) {
      return {
        ok: false,
        code: 'INVALID_CONFIG',
        message: `Two fields name renamedFrom "${from}". Rename a field only once.`,
        details: { renamedFrom: from },
      }
    }
    sources.add(from)
    renames.set(field.key, from)
  }
  for (const field of input) {
    if (sources.has(field.key) && !renames.has(field.key)) {
      return {
        ok: false,
        code: 'INVALID_CONFIG',
        message: `Field "${field.key}" is renamed to another key and also kept. Keep it or rename it, not both.`,
        details: { fieldKey: field.key },
      }
    }
  }
  return { ok: true, renames }
}

export const bindData = makeTool({
  name: 'bind_data',
  description:
    'Defines or replaces fields for a table, kanban, chart, form, or composed view; it never inserts rows. To rename a field, give the new key with renamedFrom set to the old key: values move, and charts, config, and the minted tool follow. Without renamedFrom, a missing key is a removed field and its values drop. Removing a field, or changing its type, that another widget or a view node uses fails with FIELD_IN_USE. Invalid values clear. Form minted tools re-register with the new schema; call create_form_tool if none exists. Otherwise call add_rows next because "No rows yet" is unfinished. The checklist and note widgets reject this tool. Fields use snake_case keys and text|number|date|select|boolean|url|time|datetime|multi_select|color|reference types; select and multi_select need options; reference needs target.',
  input: BindDataInput,
  handler: (input) => {
    const widget = findWidget(input.widgetId)
    if (!widget) {
      return err('WIDGET_NOT_FOUND', `No widget has id "${input.widgetId}".`)
    }
    if (widget.type === 'note' || widget.type === 'checklist') {
      return err(
        'WRONG_WIDGET_TYPE',
        widget.type === 'note'
          ? 'Note widgets have no field schema. Put prose in config.markdown with update_widget; they have no rows.'
          : 'Checklist widgets have a fixed schema (text, done, due, note). Skip bind_data and call add_rows.',
      )
    }
    const duplicate = uniqueFieldKeys(input.fields as Field[])
    if (duplicate) {
      return err('INVALID_CONFIG', `Field key "${duplicate}" is duplicated.`, {
        duplicateKey: duplicate,
      })
    }
    const previous = widget.dataset?.fields ?? []
    const renamed = readRenames(input.fields, previous)
    if (!renamed.ok) {
      return err(renamed.code, renamed.message, renamed.details)
    }
    const renames = renamed.renames
    // Old key → new key, for config and dependents.
    const forward = new Map([...renames].map(([to, from]) => [from, to]))
    const fields: Field[] = input.fields.map(
      ({ renamedFrom: _renamedFrom, ...field }) => field as Field,
    )
    const document = useBoardStore.getState().document
    const targetIssue = checkReferenceTargets(document.widgets, fields)
    if (targetIssue) {
      return err(targetIssue.code, targetIssue.message, targetIssue.details)
    }
    // A chart that reads another widget keeps its config keys: they name the source's fields.
    const ownConfigFollows = !(widget.type === 'chart' && widget.config.sourceWidgetId)
    const ownConfig = ownConfigFollows
      ? renameConfigKeys(widget.type, widget.config, forward)
      : widget.config
    // A view's own nodes depend on its fields like another widget would (spec 4.3).
    if (widget.type === 'view') {
      const nodes = brokenViewNodes(widget.config.tree, previous, fields, forward)
      if (nodes.length > 0) {
        return err(
          'FIELD_IN_USE',
          `View nodes in “${widget.title}” still use ${[...new Set(nodes.flatMap((node) => node.uses))].map((key) => `"${key}"`).join(', ')}. ${nodes[0].message}`,
          {
            dependents: nodes.map((node) => ({
              widgetId: widget.id,
              widgetTitle: widget.title,
              nodeId: node.nodeId,
              uses: node.uses,
            })),
          },
        )
      }
    }
    const validated = validateConfig(widget.type, ownConfig, fields)
    if ('error' in validated) {
      return err(validated.error.code, validated.error.message, validated.error.details)
    }
    const broken = brokenDependents(document, widget.id, previous, fields, forward)
    if (broken.length > 0) {
      return err(
        'FIELD_IN_USE',
        `${dependentNames(broken).join(', ')} still ${dependentNames(broken).length === 1 ? 'uses' : 'use'} ${[...new Set(broken.flatMap((dependent) => dependent.uses))].map((key) => `"${key}"`).join(', ')}.`,
        { dependents: broken },
      )
    }

    const remintedTools = document.mintedTools
      .filter((tool) => tool.widgetId === input.widgetId)
      .map((tool) => tool.toolName)
    const followers = document.widgets.filter(
      (candidate) =>
        (candidate.type === 'chart' && candidate.config.sourceWidgetId === widget.id) ||
        (candidate.type === 'view' && readsSource(candidate.config.tree, widget.id)),
    )
    let migratedRowCount = 0
    const timestamp = new Date().toISOString()
    const renameList = [...renames].map(([to, from]) => ({ from, to }))
    const renameSummary =
      renameList.length > 0
        ? ` (renamed ${renameList.map(({ from, to }) => `${from} to ${to}`).join(', ')})`
        : ''
    mutate(
      {
        actor: 'agent',
        action: 'bind_data',
        summary: `Bound ${fields.length} fields on “${widget.title}”${renameSummary}`,
        rationale: input.rationale,
      },
      (draft) => {
        const target = draft.widgets.find((candidate) => candidate.id === input.widgetId)
        if (!target || target.type === 'note' || target.type === 'checklist') return
        const rows = migrateRows(target.dataset.rows, previous, fields, {
          renames,
          context: referenceContext(draft.widgets as Widget[], target.id),
        })
        migratedRowCount = rows.length
        target.dataset = { fields: structuredClone(fields), rows }
        assignBoundConfig(target, validated.config)
        stamp(target, 'agent', timestamp)
        if (forward.size > 0) {
          for (const follower of followers) {
            const live = draft.widgets.find((candidate) => candidate.id === follower.id)
            if (live?.type === 'chart') {
              live.config = renameConfigKeys('chart', live.config, forward) as ChartConfig
              stamp(live, 'agent', timestamp)
            } else if (live?.type === 'view') {
              // Nodes that read this widget with source follow the rename (spec 4.2).
              live.config.tree = renameTreeFields(live.config.tree as ViewNode, forward, widget.id)
              stamp(live, 'agent', timestamp)
            }
          }
        }
        for (const record of draft.mintedTools) {
          if (record.widgetId !== input.widgetId) continue
          const prefix = record.description.replace(
            /(?: \(Schema updated \d{4}-\d{2}-\d{2}T[^)]+\.\))+$/,
            '',
          )
          record.description = `${prefix} (Schema updated ${timestamp}.)`
        }
      },
    )

    const next =
      widget.type === 'view'
        ? 'Fields updated. Inputs follow renamed fields. Use edit_view to add inputs for new fields.'
        : widget.type === 'form'
        ? `REQUIRED next call: create_form_tool on ${input.widgetId}. add_rows does not mint a tool.`
        : widget.type === 'table' && isRepeatedLogTitle(widget.title)
          ? `This is a repeated log. REQUIRED next: add_widget type=form with these fields, then create_form_tool. add_rows on this table does not mint a tool.`
          : `REQUIRED next call: add_rows on ${input.widgetId}. bind_data only set columns. "No rows yet" means you are not done.`
    return ok({
      widgetId: input.widgetId,
      fields,
      migratedRowCount,
      ...(renameList.length > 0
        ? {
            renamed: renameList,
            followedBy: followers.map((follower) => follower.id),
          }
        : {}),
      remintedTool: remintedTools[0],
      next,
      unfinished: unfinishedWidgets(useBoardStore.getState().document),
    })
  },
})

export const addRows = makeTool({
  name: 'add_rows',
  description:
    'REQUIRED after a table, kanban, or checklist. Do not put that data in a note. For a form, call create_form_tool first and then the minted tool; add_rows only seeds. "No rows yet" / "No items yet" means you skipped this. Checklist keys: text, done, due, note (skip bind_data). Up to 50 rows. Returns new row ids. Then check unfinished. A form without a minted tool is not done.',
  input: AddRowsInput,
  handler: (input) => {
    const widget = findWidget(input.widgetId)
    const added = appendRows(
      input.widgetId,
      input.rows,
      'agent',
      `Added ${input.rows.length} row${input.rows.length === 1 ? '' : 's'} to “${widget?.title ?? 'widget'}”`,
      input.rationale,
    )
    if (!added.ok) {
      return err(added.code, added.message, added.details)
    }
    const state = useBoardStore.getState()
    return ok({
      widgetId: input.widgetId,
      rowIds: added.rowIds,
      rowCount: added.rowCount,
      unfinished: unfinishedWidgets(state.document),
    })
  },
})

export const updateRows = makeTool({
  name: 'update_rows',
  description:
    'Applies partial patches to existing rows by row id (get ids from read_widget_data). Only the keys you pass change. Use this to move kanban cards (patch the group-by field), check off checklist items (patch done), or correct values. To add new data, use add_rows — not a note. Up to 50 patches per call. The call is atomic: if any patch is invalid, none apply.',
  input: UpdateRowsInput,
  handler: (input) => {
    const widget = findWidget(input.widgetId)
    if (!widget) {
      return err('WIDGET_NOT_FOUND', `No widget has id "${input.widgetId}".`)
    }
    const dataset = writableDataset(widget)
    if (!dataset.ok) {
      return err(dataset.code, dataset.message)
    }
    const byId = new Map(dataset.dataset.rows.map((row) => [row._id, row]))
    const missing = input.patches
      .map((patch) => patch.rowId)
      .filter((rowId) => !byId.has(rowId))
    if (missing.length > 0) {
      return err('ROW_NOT_FOUND', 'One or more rowIds do not exist in this widget.', {
        rowIds: [...new Set(missing)],
      })
    }

    const issues: RowIssue[] = []
    const prepared: Array<{ rowId: string; set: Record<string, unknown>; clear: string[] }> =
      []
    for (const [index, patch] of input.patches.entries()) {
      const clear: string[] = []
      const toValidate: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(patch.set)) {
        if (value === null) {
          clear.push(key)
          continue
        }
        toValidate[key] = value
      }
      const parsed = parseRowValues(dataset.dataset.fields, toValidate, {
        index,
        partial: true,
        context: referenceContext(
          useBoardStore.getState().document.widgets,
          widget.id,
        ),
      })
      if (!parsed.ok) issues.push(...parsed.issues)
      else {
        for (const key of clear) {
          if (!dataset.dataset.fields.some((field) => field.key === key)) {
            issues.push({
              index,
              fieldKey: key,
              issue: `Unknown field key "${key}".`,
            })
          }
        }
        prepared.push({ rowId: patch.rowId, set: parsed.values, clear })
      }
    }
    if (issues.length > 0) {
      return err('INVALID_ROWS', 'One or more rows failed field validation.', issues)
    }
    const parentKeys = treeParentKeys(useBoardStore.getState().document.widgets, widget.id)
    const loop = treeLoopMessage(
      dataset.dataset.rows,
      dataset.dataset.fields,
      parentKeys,
      prepared.flatMap((patch) => [
        ...Object.entries(patch.set).map(([key, value]) => ({ rowId: patch.rowId, key, value })),
        ...patch.clear.map((key) => ({ rowId: patch.rowId, key, value: undefined })),
      ]),
    )
    if (loop) {
      return err('INVALID_ROWS', loop)
    }

    const timestamp = new Date().toISOString()
    mutate(
      {
        actor: 'agent',
        action: 'update_rows',
        summary: `Updated ${prepared.length} row${prepared.length === 1 ? '' : 's'} in “${widget.title}”`,
        rationale: input.rationale,
      },
      (draft) => {
        const target = draft.widgets.find((candidate) => candidate.id === input.widgetId)
        if (!target || target.type === 'note' || !target.dataset) return
        const rows = new Map(target.dataset.rows.map((row) => [row._id, row]))
        for (const patch of prepared) {
          const row = rows.get(patch.rowId)
          if (!row) return
          for (const key of patch.clear) delete row[key]
          Object.assign(row, patch.set)
          row._updatedAt = timestamp
        }
        stamp(target, 'agent', timestamp)
      },
    )

    return ok({
      widgetId: input.widgetId,
      updatedRowIds: prepared.map((patch) => patch.rowId),
    })
  },
})

export const deleteRows = makeTool({
  name: 'delete_rows',
  description:
    'Deletes rows by id from one widget. Up to 50 per call. References to these rows in reference fields are cleared in the same change. Deleted rows and cleared references can be restored with one undo. If you intend to clear an entire widget, pass all row ids from read_widget_data rather than deleting the widget itself.',
  input: DeleteRowsInput,
  handler: (input) => {
    const widget = findWidget(input.widgetId)
    if (!widget) {
      return err('WIDGET_NOT_FOUND', `No widget has id "${input.widgetId}".`)
    }
    const dataset = writableDataset(widget)
    if (!dataset.ok) {
      return err(dataset.code, dataset.message)
    }
    const known = new Set(dataset.dataset.rows.map((row) => row._id))
    const missing = input.rowIds.filter((rowId) => !known.has(rowId))
    if (missing.length > 0) {
      return err('ROW_NOT_FOUND', 'One or more rowIds do not exist in this widget.', {
        rowIds: [...new Set(missing)],
      })
    }

    const uniqueIds = [...new Set(input.rowIds)]
    let clearedReferences = 0
    mutate(
      {
        actor: 'agent',
        action: 'delete_rows',
        summary: `Removed ${uniqueIds.length} row${uniqueIds.length === 1 ? '' : 's'} from “${widget.title}”`,
        rationale: input.rationale,
      },
      (draft) => {
        const target = draft.widgets.find((candidate) => candidate.id === input.widgetId)
        if (!target || target.type === 'note' || !target.dataset) return
        const drop = new Set(uniqueIds)
        target.dataset.rows = target.dataset.rows.filter((row) => !drop.has(row._id))
        stamp(target, 'agent', new Date().toISOString())
        // Same change as the delete, so one undo restores the rows and the references.
        clearedReferences = clearReferences(draft.widgets as Widget[], target.id, drop)
      },
    )

    const rowCount =
      useBoardStore
        .getState()
        .document.widgets.find((candidate) => candidate.id === input.widgetId)?.dataset
        ?.rows.length ?? 0
    return ok({
      widgetId: input.widgetId,
      deletedCount: uniqueIds.length,
      rowCount,
      ...(clearedReferences > 0 ? { clearedReferences } : {}),
    })
  },
})
