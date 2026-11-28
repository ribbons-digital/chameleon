import { z } from 'zod'
import { useBoardStore } from '../../store/boardStore'
import { activityEntries, currentSnapshot, effectiveDataset } from '../../store/selectors'
import { makeTool } from '../makeTool'
import { err, ok } from '../result'
import { WidgetId } from '../schemas'
import { OPERATE_TOOL_NAMES } from '../staticToolNames'

/** How to use the controls already on the board (spec 6.3). */
export const OPERATE_NOTE =
  'snapshot, query, and act use the controls inside widgets, as a person would: fill fields, check items, move cards, press buttons. Read action names from snapshot or query before act. Use the static and view tools to create or restructure widgets.'

export const DescribeInput = z
  .object({
    include_sample_rows: z
      .boolean()
      .default(true)
      .describe('Set false to omit sample rows for a smaller response.'),
  })
  .strict()

export const describeCurrentState = makeTool({
  name: 'describe_current_state',
  description:
    'Returns the board snapshot plus unfinished. Empty tables, kanban, and checklists need add_rows (or bind_data first). A form with fields but no minted tool needs create_form_tool. add_rows does not mint. Also: title, theme, widgets (id, type, title, position, config, fields, rowCount, sample rows; a composed view (type view) adds view: nodeCount, kinds, fieldsUsed, reads, and read_view returns its tree), mintedTools, last 10 activity entries, stateVersion, and humanChangesSinceLastDescribe: every human create, rename, drag, edit, delete, undo, or sample-load command since your last call, newest first with undone state. Read it before reorganizing so you build on their changes rather than over them. Pass stateVersion as expectedStateVersion on your next static mutation; STALE_STATE means re-read.',
  input: DescribeInput,
  handler: (input) => {
    const snapshot = currentSnapshot(input.include_sample_rows)
    const humanEdits = useBoardStore.getState().resetHumanEditCount()
    return ok({
      ...snapshot,
      humanEditsSinceLastDescribe: humanEdits,
      operate: { tools: [...OPERATE_TOOL_NAMES], note: OPERATE_NOTE },
    })
  },
})

export const ReadWidgetDataInput = z
  .object({
    widgetId: WidgetId,
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
  })
  .strict()

export const readWidgetData = makeTool({
  name: 'read_widget_data',
  description:
    "Returns rows of one widget's dataset with pagination. Use when you need more than the 3 sample rows from describe_current_state — for example to compute a summary, find a row id to update, or check what the human typed. Rows include _id, _createdAt, and _updatedAt. Note widgets have no dataset. An empty row list on a table, kanban, or checklist is unfinished work; call add_rows.",
  input: ReadWidgetDataInput,
  handler: (input) => {
    const state = useBoardStore.getState()
    const widget = state.document.widgets.find(
      (candidate) => candidate.id === input.widgetId,
    )
    if (!widget) {
      return err('WIDGET_NOT_FOUND', `No widget has id "${input.widgetId}".`)
    }
    if (widget.type === 'note') {
      return err(
        'WRONG_WIDGET_TYPE',
        'Note widgets have no dataset. Read config.markdown from describe_current_state instead.',
      )
    }
    const dataset = effectiveDataset(widget, state.document.widgets)
    const rows = dataset?.rows ?? []
    return ok({
      widgetId: widget.id,
      fields: dataset?.fields ?? [],
      total: rows.length,
      rows: rows.slice(input.offset, input.offset + input.limit),
    })
  },
})

export const GetActivityLogInput = z
  .object({
    limit: z.number().int().min(1).max(100).default(20),
    actor: z
      .enum(['human', 'agent'])
      .optional()
      .describe('Filter to only human edits or only agent edits.'),
    since_seq: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Only entries with seq greater than this value.'),
  })
  .strict()

export const getActivityLog = makeTool({
  name: 'get_activity_log',
  description:
    "Returns the board's command log, newest first — every mutation made by you or by the human dragging, editing, or deleting things by hand. Each entry has an actor ('human'|'agent'), an action name, a human-readable summary, and the rationale the agent gave. Use it to answer \"what did the human change?\" or to review your own recent edits before reorganizing.",
  input: GetActivityLogInput,
  handler: (input) => {
    const { commands } = useBoardStore.getState()
    return ok({
      entries: activityEntries(commands, {
        limit: input.limit,
        actor: input.actor,
        since_seq: input.since_seq,
      }),
    })
  },
})
