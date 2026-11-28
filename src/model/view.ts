import { z } from 'zod'
import { FIELD_KEY, fieldsByKey } from './fields'
import { createNodeId, NODE_ID_PATTERN, WIDGET_ID_PATTERN } from './ids'
import { LIMITS } from './limits'
import type { Field, FieldType, ViewNode, Widget } from './types'
import { datasetOf, SYSTEM_FIELDS } from './viewData'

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

export const CATALOG_VERSION = 3

export type NodeGroup = 'layout' | 'data' | 'inputs' | 'actions'

/**
 * One prop of a data node that names a field. `path` is where the key sits
 * in props, such as `['sort', 'field']`. `types` lists the field types it
 * fits (undefined: any type). `many` means the prop is a list of keys.
 * `system` lets it name `_createdAt` or `_updatedAt`. `writes` means the
 * node's controls change this field, so it must be the dataset's own field.
 */
export type Binding = {
  path: readonly string[]
  types?: readonly FieldType[]
  many?: boolean
  system?: boolean
  writes?: boolean
}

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
  /** Data nodes only: the props that name fields. */
  bindings?: readonly Binding[]
  /** Data nodes only: the node may read another widget with `source`. */
  sourced?: boolean
  /** The only kinds this kind may sit directly under. */
  parents?: readonly string[]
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


/** A field key, or `_createdAt` / `_updatedAt` where a prop allows it. */
const BIND_KEY = /^(?:[a-z][a-z0-9_]{0,39}|_createdAt|_updatedAt)$/

const bindKey = (what: string) =>
  z.string().regex(BIND_KEY).describe(`The key of the field ${what}.`)

export const FILTER_OPS = [
  'equals',
  'not_equals',
  'contains',
  'at_least',
  'at_most',
  'is_set',
  'is_empty',
  'today',
  'this_week',
  'this_month',
  'upcoming',
  'past',
] as const

/** Filter operations that compare with `value`. */
export const VALUE_OPS: ReadonlySet<string> = new Set(['equals', 'not_equals', 'contains', 'at_least', 'at_most'])
/** Filter operations that read a date relative to today. */
export const DATE_OPS: ReadonlySet<string> = new Set(['today', 'this_week', 'this_month', 'upcoming', 'past'])

const filterProp = z
  .array(
    z
      .object({
        field: bindKey('to test'),
        is: z
          .enum(FILTER_OPS)
          .describe(
            'equals, not_equals, contains (text or multi_select), at_least and at_most (number, date, time, datetime) take value. is_set, is_empty, and the date tests today, this_week (Monday to Sunday), this_month, upcoming (today or later), and past (before today) take none.',
          ),
        value: z.union([z.string().max(200), z.number(), z.boolean()]).optional(),
      })
      .strict(),
  )
  .min(1)
  .max(5)
  .optional()
  .describe('Show only rows that pass every test.')

const sourceProp = z
  .string()
  .regex(WIDGET_ID_PATTERN)
  .optional()
  .describe(
    "Another widget's id, to read its rows instead of this view's own. A node with source is read-only: it never changes that widget's rows. Field keys then name that widget's fields.",
  )

const titleProp = z.string().min(1).max(80).optional().describe('A heading shown above the node. Agents and screen readers also name the node by it.')

const sortProp = z
  .object({ field: bindKey('to sort by'), dir: z.enum(['asc', 'desc']).default('asc') })
  .strict()
  .optional()

const limitProp = z.number().int().min(1).max(50).optional().describe('Show at most this many rows, after filter and sort.')

const detailFields = (max: number) =>
  z.array(bindKey('to show as detail')).max(max).optional().describe('Fields shown under the title.')

export const AGGREGATES = ['count', 'sum', 'avg', 'min', 'max'] as const

/** Kinds that hold the rows a row_menu or pagination acts on. */
const ROW_HOLDERS = ['list', 'grid_table', 'tree'] as const

/** Kinds that sit in a row holder and act on, or show, each row. */
const ROW_PARTS = ['row_menu', 'dialog', 'drawer', 'popover', 'hover_card'] as const

/** Kinds with their own draft: a submit inside saves only their inputs. */
export const DRAFT_KINDS: ReadonlySet<string> = new Set(['steps', 'dialog', 'drawer'])

/** Dialog and drawer: windows with their own draft. */
const OVERLAY_KINDS: ReadonlySet<string> = new Set(['dialog', 'drawer'])

const DATA_KINDS: readonly KindSpec[] = [
  {
    kind: 'text',
    group: 'data',
    purpose: 'Formatted text: headings, lists, bold, and links, written in markdown.',
    props: z.object({ markdown: z.string().min(1).max(4000) }).strict(),
    example: { kind: 'text', props: { markdown: '**Out of office** this month.' } },
  },
  {
    kind: 'stat',
    group: 'data',
    purpose:
      'One number from the rows, with a label: a count, or the sum, average, lowest, or highest of a field. min and max also fit date fields, such as the next interview.',
    props: z
      .object({
        label: z.string().min(1).max(60),
        aggregate: z.enum(AGGREGATES).default('count'),
        field: bindKey('to add up. Not needed for count').optional(),
        source: sourceProp,
        filter: filterProp,
      })
      .strict(),
    bindings: [{ path: ['field'], types: ['number', 'date', 'datetime', 'time'], system: true }],
    sourced: true,
    example: {
      kind: 'stat',
      props: { label: 'Applied this week', aggregate: 'count', filter: [{ field: 'applied_on', is: 'this_week' }] },
    },
  },
  {
    kind: 'meter',
    group: 'data',
    purpose:
      'A bar that shows how far a number is between min and max. Without max, a count shows how many rows pass the filter out of all rows, such as tasks done.',
    props: z
      .object({
        label: z.string().min(1).max(60),
        aggregate: z.enum(AGGREGATES).default('count'),
        field: bindKey('to add up. Not needed for count').optional(),
        min: z.number().default(0),
        max: z.number().optional().describe('The full value. Needed unless aggregate is count.'),
        source: sourceProp,
        filter: filterProp,
      })
      .strict(),
    bindings: [{ path: ['field'], types: ['number'] }],
    sourced: true,
    example: {
      kind: 'meter',
      props: { label: 'Tasks done', aggregate: 'count', filter: [{ field: 'done', is: 'equals', value: true }] },
    },
  },
  {
    kind: 'list',
    group: 'data',
    purpose:
      'Rows as a list: a title and up to 4 details each, with an optional search box. Children: row_menu for actions on each row, pagination to show rows a page at a time, dialog or drawer to edit or view a row, popover, hover_card, and swipe_actions.',
    props: z
      .object({
        title: titleProp,
        titleField: bindKey('shown as each row\'s title'),
        detailFields: detailFields(4),
        search: z.boolean().default(false).describe('true adds a search box.'),
        sort: sortProp,
        limit: limitProp,
        source: sourceProp,
        filter: filterProp,
      })
      .strict(),
    children: { min: 0, max: 7, kinds: [...ROW_PARTS, 'pagination', 'swipe_actions'] },
    bindings: [
      { path: ['titleField'], system: true },
      { path: ['detailFields'], many: true, system: true },
      { path: ['sort', 'field'], system: true },
    ],
    sourced: true,
    example: {
      kind: 'list',
      props: {
        title: 'Next interviews',
        titleField: 'company',
        detailFields: ['interview_on'],
        sort: { field: 'interview_on', dir: 'asc' },
        limit: 5,
        filter: [{ field: 'interview_on', is: 'upcoming' }],
      },
    },
  },
  {
    kind: 'grid_table',
    group: 'data',
    purpose:
      'Rows as a table whose cells people and agents edit like a spreadsheet, with copy and paste. Children: row_menu, pagination, dialog or drawer to edit or view a row, popover, hover_card.',
    props: z
      .object({
        title: titleProp,
        columns: z.array(bindKey('shown as a column')).min(1).max(20).optional().describe('Column fields in order. Omit for every field.'),
        editable: z.boolean().default(true).describe('false shows the cells without editing.'),
        sort: sortProp,
        source: sourceProp,
        filter: filterProp,
      })
      .strict(),
    children: { min: 0, max: 6, kinds: [...ROW_PARTS, 'pagination'] },
    bindings: [
      { path: ['columns'], many: true },
      { path: ['sort', 'field'], system: true },
    ],
    sourced: true,
    example: { kind: 'grid_table', props: { columns: ['name', 'role', 'email'] } },
  },
  {
    kind: 'tree',
    group: 'data',
    purpose:
      'Rows nested under other rows, such as tasks under rooms. parentField is a reference field to the same rows (target "self"); a row without a parent is at the top. People drag a row onto another to nest it, or use Enter and the arrow keys. With checkField, each row has a checkbox. Children: row_menu, dialog or drawer to edit or view a row, popover, hover_card.',
    props: z
      .object({
        title: titleProp,
        titleField: bindKey('shown as each row\'s name'),
        parentField: bindKey('that holds the parent row (a reference field with target "self")'),
        checkField: bindKey('checked for done (a boolean field)').optional(),
        detailFields: detailFields(3),
        source: sourceProp,
      })
      .strict(),
    children: { min: 0, max: 5, kinds: ROW_PARTS },
    bindings: [
      { path: ['titleField'] },
      { path: ['parentField'], types: ['reference'], writes: true },
      { path: ['checkField'], types: ['boolean'], writes: true },
      { path: ['detailFields'], many: true, system: true },
    ],
    sourced: true,
    example: {
      kind: 'tree',
      props: { title: 'Renovation', titleField: 'name', parentField: 'parent', checkField: 'done' },
    },
  },
  {
    kind: 'calendar',
    group: 'data',
    purpose:
      'A month of days with each row on its date. With endField, a row covers every day from dateField to endField, such as time off. People drag a row to another day, or pick it up with Enter and move it with the arrow keys. The month shown is not saved.',
    props: z
      .object({
        title: titleProp,
        dateField: bindKey('that holds each row\'s date (date or datetime)'),
        endField: bindKey('that holds the last day, for rows that cover several days').optional(),
        titleField: bindKey('shown on each day'),
        source: sourceProp,
        filter: filterProp,
      })
      .strict(),
    bindings: [
      { path: ['dateField'], types: ['date', 'datetime'], writes: true },
      { path: ['endField'], types: ['date', 'datetime'], writes: true },
      { path: ['titleField'] },
    ],
    sourced: true,
    example: {
      kind: 'calendar',
      props: { title: 'Who is out', dateField: 'start', endField: 'end', titleField: 'person' },
    },
  },
  {
    kind: 'timeline',
    group: 'data',
    purpose: 'Rows in date order along a line, each with a title and details. Read only.',
    props: z
      .object({
        title: titleProp,
        dateField: bindKey('that orders the rows (date or datetime)'),
        titleField: bindKey('shown as each event\'s title'),
        detailFields: detailFields(3),
        dir: z.enum(['asc', 'desc']).default('asc').describe('asc: oldest first.'),
        limit: limitProp,
        source: sourceProp,
        filter: filterProp,
      })
      .strict(),
    bindings: [
      { path: ['dateField'], types: ['date', 'datetime'], system: true },
      { path: ['titleField'], system: true },
      { path: ['detailFields'], many: true, system: true },
    ],
    sourced: true,
    example: {
      kind: 'timeline',
      props: { title: 'Interviews', dateField: 'interview_on', titleField: 'company', detailFields: ['stage'] },
    },
  },
  {
    kind: 'schedule',
    group: 'data',
    purpose:
      'Rows as blocks of time on a day or a week, such as bookings or shifts. Each row runs from startField to endField. A week shows one line per day; a day with trackField shows one line per choice, such as rooms. People drag a block to move it, drag its edge to change its length, or focus it and use the arrow keys: Left and Right move it, Shift with them changes its end, Up and Down move it to another day or track. The day or week shown is not saved.',
    props: z
      .object({
        title: titleProp,
        titleField: bindKey('shown on each block'),
        startField: bindKey('that holds each start (a datetime field)'),
        endField: bindKey('that holds each end (a datetime field)'),
        trackField: bindKey('whose choices are the lines of a day, such as rooms (a select field). Used when range is day').optional(),
        range: z.enum(['day', 'week']).default('week').describe('week: Monday to Sunday, one line per day. day: one day.'),
        dayStart: z.number().int().min(0).max(23).default(8).describe('The first hour shown, 0 to 23.'),
        dayEnd: z.number().int().min(1).max(24).default(18).describe('The hour the line ends, 1 to 24. More than dayStart.'),
        step: z
          .union([z.literal(15), z.literal(30), z.literal(60)])
          .default(30)
          .describe('Minutes a block snaps to: 15, 30, or 60.'),
        source: sourceProp,
        filter: filterProp,
      })
      .strict(),
    bindings: [
      { path: ['titleField'], system: true },
      { path: ['startField'], types: ['datetime'], writes: true },
      { path: ['endField'], types: ['datetime'], writes: true },
      { path: ['trackField'], types: ['select'], writes: true },
    ],
    sourced: true,
    example: {
      kind: 'schedule',
      props: { title: 'Room bookings', titleField: 'event', startField: 'starts_at', endField: 'ends_at', trackField: 'room', range: 'day' },
    },
  },
  {
    kind: 'gantt',
    group: 'data',
    purpose:
      'Rows as bars on one shared date line, such as the tasks of a project, from startField to endField. With parentField (a reference field with target "self"), rows nest under other rows and open and close. Read only: change dates with update_rows, a schedule, or a calendar.',
    props: z
      .object({
        title: titleProp,
        titleField: bindKey('shown as each bar\'s name'),
        startField: bindKey('that holds each start (date or datetime)'),
        endField: bindKey('that holds each end (the same type as startField)'),
        parentField: bindKey('that holds the parent row (a reference field with target "self")').optional(),
        source: sourceProp,
        filter: filterProp,
      })
      .strict(),
    bindings: [
      { path: ['titleField'], system: true },
      { path: ['startField'], types: ['date', 'datetime'], system: true },
      { path: ['endField'], types: ['date', 'datetime'] },
      { path: ['parentField'], types: ['reference'] },
    ],
    sourced: true,
    example: {
      kind: 'gantt',
      props: { title: 'Project plan', titleField: 'task', startField: 'starts_on', endField: 'ends_on' },
    },
  },
  {
    kind: 'lanes',
    group: 'data',
    purpose:
      'Rows as cards in one lane per choice of a select field, such as tasks by status. People drag a card to another lane, or pick it up with Space or Enter, move it with the arrow keys, and drop it with Space or Enter. Rows with no choice show in a No value lane.',
    props: z
      .object({
        title: titleProp,
        groupByField: bindKey('whose choices are the lanes (a select field)'),
        titleField: bindKey('shown as each card\'s title'),
        detailFields: detailFields(3),
        source: sourceProp,
        filter: filterProp,
      })
      .strict(),
    bindings: [
      { path: ['groupByField'], types: ['select'], writes: true },
      { path: ['titleField'], system: true },
      { path: ['detailFields'], many: true, system: true },
    ],
    sourced: true,
    example: { kind: 'lanes', props: { title: 'Tasks by status', groupByField: 'status', titleField: 'task' } },
  },
  {
    kind: 'canvas',
    group: 'data',
    purpose:
      'Rows as boxes on a board that pans and zooms, such as a mind map. xField and yField (number fields) hold each box\'s place. With linksField (a reference field with target "self" and multiple: true), lines join boxes. People drag a box, or focus it and press Alt with an arrow. To join two boxes, they drag from the dot on one box to another, or focus a box, press C, pick a box with the arrows, and press Enter; joining a joined pair takes the line away. A row with no place shows in a free spot until it moves.',
    props: z
      .object({
        title: titleProp,
        titleField: bindKey('shown in each box'),
        xField: bindKey('that holds each box\'s left edge (a number field)'),
        yField: bindKey('that holds each box\'s top edge (a number field)'),
        linksField: bindKey('that holds the rows a box joins (a reference field with target "self" and multiple: true)').optional(),
        source: sourceProp,
      })
      .strict(),
    bindings: [
      { path: ['titleField'], system: true },
      { path: ['xField'], types: ['number'], writes: true },
      { path: ['yField'], types: ['number'], writes: true },
      { path: ['linksField'], types: ['reference'], writes: true },
    ],
    sourced: true,
    example: {
      kind: 'canvas',
      props: { title: 'Ideas', titleField: 'idea', xField: 'x', yField: 'y', linksField: 'links' },
    },
  },
  {
    kind: 'chart',
    group: 'data',
    purpose:
      'A line, bar, area, or pie chart of the rows, like the chart widget. aggregate count counts rows per x value and needs no yFields.',
    props: z
      .object({
        title: titleProp,
        chartType: z.enum(['line', 'bar', 'area', 'pie']).default('bar'),
        xField: bindKey('along the x axis, or the slices of a pie'),
        yFields: z.array(bindKey('to plot')).min(1).max(4).optional().describe('Number fields to plot. Not needed for count.'),
        aggregate: z.enum(['none', 'sum', 'count', 'avg']).default('none'),
        source: sourceProp,
        filter: filterProp,
      })
      .strict(),
    bindings: [
      { path: ['xField'], system: true },
      { path: ['yFields'], many: true, types: ['number'] },
    ],
    sourced: true,
    example: { kind: 'chart', props: { title: 'By status', chartType: 'bar', xField: 'status', aggregate: 'count' } },
  },
  {
    kind: 'avatar',
    group: 'data',
    purpose: 'A row of people: a picture (or initials) and a name for each row.',
    props: z
      .object({
        title: titleProp,
        nameField: bindKey('that holds the person\'s name'),
        imageField: bindKey('that holds a picture link (a url field)').optional(),
        detailField: bindKey('shown under the name').optional(),
        limit: limitProp,
        source: sourceProp,
        filter: filterProp,
      })
      .strict(),
    bindings: [
      { path: ['nameField'], types: ['text', 'select'] },
      { path: ['imageField'], types: ['url'] },
      { path: ['detailField'] },
    ],
    sourced: true,
    example: { kind: 'avatar', props: { title: 'Team', nameField: 'name', detailField: 'role' } },
  },
]

const ACTION_KINDS: readonly KindSpec[] = [
  {
    kind: 'row_menu',
    group: 'actions',
    purpose:
      'A menu on each row of its parent list, grid_table, or tree: edit the row, duplicate it, or delete it. Edit opens the row in its parent\'s edit_row dialog or drawer, or in a dialog with one input per field. Delete always asks the person first, so act cannot press it; use delete_rows instead.',
    props: z
      .object({
        actions: z
          .array(z.enum(['edit', 'duplicate', 'delete']))
          .min(1)
          .max(3)
          .default(['edit', 'duplicate', 'delete']),
      })
      .strict(),
    parents: ROW_HOLDERS,
    example: { kind: 'row_menu', props: { actions: ['edit', 'duplicate', 'delete'] } },
  },
  {
    kind: 'confirm',
    group: 'actions',
    purpose:
      'Wraps one submit so it asks the person first, with your title and text. A confirmed submit needs a person, so act cannot press it; use the minted tool or add_rows instead. Every delete already asks.',
    props: z
      .object({
        title: z.string().min(1).max(80),
        description: z.string().max(300).optional(),
        confirmLabel: z.string().min(1).max(30).default('Confirm'),
      })
      .strict(),
    children: { min: 1, max: 1, kinds: ['submit'] },
    example: {
      kind: 'confirm',
      props: { title: 'Send the order?', confirmLabel: 'Send' },
      children: [{ kind: 'submit', props: { label: 'Send order' } }],
    },
  },
  {
    kind: 'pagination',
    group: 'actions',
    purpose: 'Shows the rows of its parent list or grid_table a page at a time, with page buttons. The page shown is not saved.',
    props: z.object({ pageSize: z.number().int().min(5).max(50).default(10) }).strict(),
    parents: ['list', 'grid_table'],
    example: { kind: 'pagination', props: { pageSize: 10 } },
  },
  overlaySpec(
    'dialog',
    'A window over the page with its own draft. Children are inputs and one submit; leave children out and it gets one input per field and a Save button. Input stays a draft until its submit, and closing it drops the draft.',
  ),
  overlaySpec(
    'drawer',
    'A panel that slides in from the edge of the screen, with its own draft, like dialog. Children are inputs and one submit; leave children out and it gets one input per field and a Save button.',
  ),
  {
    kind: 'popover',
    group: 'actions',
    purpose: 'A button on each row of its parent list, grid_table, or tree that shows the row\'s fields beside it.',
    props: z
      .object({
        label: z.string().min(1).max(30).default('Details').describe('Button text.'),
        fields: z.array(bindKey('to show')).min(1).max(12).describe('The fields shown, in order.'),
      })
      .strict(),
    parents: ROW_HOLDERS,
    bindings: [{ path: ['fields'], many: true, system: true }],
    example: { kind: 'popover', props: { label: 'Details', fields: ['email', 'phone'] } },
  },
  {
    kind: 'hover_card',
    group: 'actions',
    purpose:
      'A link on each row of its parent list, grid_table, or tree, from a url field. Pointing at the link, or focusing it, shows a card with the full address.',
    props: z
      .object({
        urlField: bindKey('that holds the link (a url field)'),
        label: z.string().min(1).max(30).optional().describe('Link text. Defaults to the site name.'),
      })
      .strict(),
    parents: ROW_HOLDERS,
    bindings: [{ path: ['urlField'], types: ['url'] }],
    example: { kind: 'hover_card', props: { urlField: 'website' } },
  },
  {
    kind: 'tooltip',
    group: 'actions',
    purpose: 'A small help button that shows a hint when people point at it or focus it.',
    props: z
      .object({
        text: z.string().min(1).max(200).describe('The hint.'),
        label: z.string().min(1).max(40).default('More information').describe('The button\'s name for screen readers and agents.'),
      })
      .strict(),
    example: { kind: 'tooltip', props: { text: 'We only use your email to send the invoice.' } },
  },
  {
    kind: 'command',
    group: 'actions',
    purpose:
      'A search box that finds rows of this view and of the widgets its nodes read with source. Choosing a row scrolls to it and focuses it.',
    props: z
      .object({
        label: z.string().min(1).max(40).default('Find a row').describe('The search box\'s name.'),
        placeholder,
      })
      .strict(),
    example: { kind: 'command', props: { label: 'Find a task' } },
  },
  {
    kind: 'toast',
    group: 'actions',
    purpose:
      'A short message that shows after the submit of its draft adds or saves a row, such as "Client added". Put it in the same steps, dialog, or drawer as that submit, or outside them for the view\'s own submit.',
    props: z.object({ message: z.string().min(1).max(120) }).strict(),
    example: { kind: 'toast', props: { message: 'Client added' } },
  },
  {
    kind: 'swipe_actions',
    group: 'actions',
    purpose:
      'People swipe a row of its parent list to the left to show Edit and Delete, or focus the row and press Left. Edit opens the list\'s edit_row dialog or drawer, or a dialog with one input per field. Delete asks the person first, so act cannot press it; use delete_rows instead.',
    props: z
      .object({
        actions: z.array(z.enum(['edit', 'delete'])).min(1).max(2).default(['edit', 'delete']),
      })
      .strict(),
    parents: ['list'],
    example: { kind: 'swipe_actions', props: { actions: ['edit', 'delete'] } },
  },
]

function overlaySpec(kind: 'dialog' | 'drawer', purpose: string): KindSpec {
  return {
    kind,
    group: 'actions',
    purpose,
    props: z
      .object({
        mode: z
          .enum(['new_row', 'edit_row', 'view_row'])
          .default('new_row')
          .describe(
            `new_row: a button opens it, and its submit adds a row; put it outside any list. edit_row: put it in a list, grid_table, or tree; Edit on a row opens it with the row's values, and its submit saves that row. view_row: put it in a list, grid_table, or tree; a button on each row shows the row's fields, and it takes no children.`,
          ),
        title: z.string().min(1).max(80),
        description: z.string().max(300).optional(),
        triggerLabel: z
          .string()
          .min(1)
          .max(30)
          .optional()
          .describe('Text of the button that opens it. Defaults to the title for new_row, and View for view_row.'),
        fields: z
          .array(bindKey('to show'))
          .min(1)
          .max(12)
          .optional()
          .describe('view_row only: the fields shown, in order. Defaults to every field.'),
      })
      .strict(),
    children: { min: 0, max: 30 },
    bindings: [{ path: ['fields'], many: true, system: true }],
    example: {
      kind,
      props: { mode: 'new_row', title: 'New client', triggerLabel: 'Add client' },
      children: [
        { kind: 'text_input', props: { field: 'name' } },
        { kind: 'submit', props: { label: 'Save' } },
      ],
    },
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
  ...DATA_KINDS,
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
  inputSpec(
    'mention_text',
    'Text where typing @ suggests rows to mention, such as people. The text goes in field. Each row named as @ and its label in the text goes in mentionsField.',
    ['text'],
    { field: 'notes', mentionsField: 'people' },
    {
      placeholder,
      mentionsField: z
        .string()
        .regex(FIELD_KEY)
        .describe('The key of a reference field with multiple: true, of this view, that holds the mentioned rows.'),
    },
  ),
  {
    kind: 'submit',
    group: 'actions',
    purpose:
      'A button that turns the draft into one new row of this view, then clears the draft. In an edit_row dialog or drawer it saves the row instead. Inside steps it must be in the last step. One submit per draft: per steps node, per dialog or drawer, and one for inputs outside them.',
    props: z
      .object({ label: z.string().min(1).max(30).default('Submit').describe('Button text.') })
      .strict(),
    example: { kind: 'submit', props: { label: 'Add client' } },
  },
  ...ACTION_KINDS,
]

export const NODE_KINDS = CATALOG.map((spec) => spec.kind)

const SPECS = new Map(CATALOG.map((spec) => [spec.kind, spec]))

export function kindSpec(kind: string): KindSpec | undefined {
  return SPECS.get(kind)
}

export function isInputKind(kind: string): boolean {
  return SPECS.get(kind)?.group === 'inputs'
}

export function isDataKind(kind: string): boolean {
  return SPECS.get(kind)?.group === 'data'
}

function valueAt(props: Record<string, unknown>, path: readonly string[]): unknown {
  let value: unknown = props
  for (const part of path) {
    if (typeof value !== 'object' || value === null) return undefined
    value = (value as Record<string, unknown>)[part]
  }
  return value
}

function withValueAt(
  props: Record<string, unknown>,
  path: readonly string[],
  value: unknown,
): Record<string, unknown> {
  const [head, ...rest] = path
  if (rest.length === 0) return { ...props, [head]: value }
  const inner = props[head]
  if (typeof inner !== 'object' || inner === null) return props
  return { ...props, [head]: withValueAt(inner as Record<string, unknown>, rest, value) }
}

/** One field key a node names, with the field types that fit there. */
export type NodeUse = {
  key: string
  /** Undefined: any type fits. */
  types?: readonly FieldType[]
  /** Where the key sits, from the node, such as `props.sort.field`. */
  path: string
  /** The key may be `_createdAt` or `_updatedAt`. */
  system?: boolean
  /** The node's controls change this field. */
  writes?: boolean
}

/** The field types a binding fits on this node, which can depend on its aggregate. */
function bindingTypes(node: ViewNode, binding: Binding): readonly FieldType[] | undefined {
  const aggregate = node.props.aggregate
  if (node.kind === 'stat' && binding.path[0] === 'field') {
    if (aggregate === 'count') return undefined
    if (aggregate === 'sum' || aggregate === 'avg') return ['number']
  }
  if (node.kind === 'meter' && aggregate === 'count') return undefined
  if (node.kind === 'chart' && binding.path[0] === 'yFields' && aggregate === 'count') return undefined
  return binding.types
}

/** Every field key a node names: an input's field, a data node's bindings, and its filter tests. */
export function nodeUses(node: ViewNode): NodeUse[] {
  const spec = SPECS.get(node.kind)
  if (!spec) return []
  const uses: NodeUse[] = []
  if (spec.group === 'inputs' && typeof node.props.field === 'string') {
    uses.push({ key: node.props.field, types: spec.binds, path: 'props.field', writes: true })
  }
  if (node.kind === 'mention_text' && typeof node.props.mentionsField === 'string') {
    uses.push({ key: node.props.mentionsField, types: ['reference'], path: 'props.mentionsField', writes: true })
  }
  for (const binding of spec.bindings ?? []) {
    const value = valueAt(node.props, binding.path)
    const at = `props.${binding.path.join('.')}`
    const use = { types: bindingTypes(node, binding), system: binding.system, writes: binding.writes }
    if (binding.many && Array.isArray(value)) {
      value.forEach((key, index) => {
        if (typeof key === 'string') uses.push({ key, path: `${at}[${index}]`, ...use })
      })
    } else if (typeof value === 'string') {
      uses.push({ key: value, path: at, ...use })
    }
  }
  const filter = node.props.filter
  if (Array.isArray(filter)) {
    filter.forEach((clause, index) => {
      const key = (clause as { field?: unknown }).field
      if (typeof key === 'string') uses.push({ key, path: `props.filter[${index}].field`, system: true })
    })
  }
  return uses
}

/** The node with every field key it names renamed (old key → new key). */
function renameNodeBindings(node: ViewNode, renames: ReadonlyMap<string, string>): Record<string, unknown> {
  const spec = SPECS.get(node.kind)
  const rename = (key: unknown) => (typeof key === 'string' ? (renames.get(key) ?? key) : key)
  let props = node.props
  if (spec?.group === 'inputs' && typeof props.field === 'string') props = { ...props, field: rename(props.field) }
  if (typeof props.mentionsField === 'string') props = { ...props, mentionsField: rename(props.mentionsField) }
  for (const binding of spec?.bindings ?? []) {
    const value = valueAt(props, binding.path)
    if (value === undefined) continue
    props = withValueAt(props, binding.path, Array.isArray(value) ? value.map(rename) : rename(value))
  }
  if (Array.isArray(props.filter)) {
    props = {
      ...props,
      filter: (props.filter as Array<Record<string, unknown>>).map((clause) => ({ ...clause, field: rename(clause.field) })),
    }
  }
  return props
}

/** What a tree is checked against beyond its own fields: the board, for nodes with `source`. */
export type TreeContext = {
  widgets: readonly Widget[]
  /** The view's own id, when it exists already. */
  viewId?: string
}

/** The JSON Schema of a kind's props, as describe_catalog and errors show it. */
export function propsJsonSchema(spec: KindSpec): unknown {
  return z.toJSONSchema(spec.props, { target: 'draft-7', reused: 'inline', io: 'input' })
}

export type TreeIssue = {
  code: 'INVALID_CONFIG' | 'FIELD_NOT_FOUND' | 'WIDGET_NOT_FOUND'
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
  options: {
    path?: string
    taken?: ReadonlySet<string>
    depth?: number
    countBefore?: number
    /** The kind of the node that will hold `raw`, for kinds that need a certain parent. */
    parentKind?: string
  } = {},
): { ok: true; tree: ViewNode } | { ok: false; issue: TreeIssue } {
  const state: NormalizeState = {
    count: options.countBefore ?? 0,
    ids: new Set(options.taken ?? []),
  }
  const result = normalizeNode(raw, options.path ?? 'tree', options.depth ?? 1, state, options.parentKind)
  return 'issue' in result ? { ok: false, issue: result.issue } : { ok: true, tree: result.node }
}

function normalizeNode(
  raw: unknown,
  path: string,
  depth: number,
  state: NormalizeState,
  parentKind: string | undefined,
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
  if (spec.parents && (parentKind === undefined || !spec.parents.includes(parentKind))) {
    return fail(
      `A ${spec.kind} node goes directly inside ${spec.parents.join(', or ')}${parentKind ? `, not inside ${parentKind}` : ', not at the top of the tree'}.`,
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
  if (raw.children === undefined && rule.min === 0) return { node }
  if (!Array.isArray(raw.children)) {
    return fail(
      `A ${spec.kind} node needs children: ${rule.min === rule.max ? rule.min : `${rule.min} to ${rule.max}`}.`,
      `${path}.children`,
      { nodeId: id },
    )
  }
  if (raw.children.length === 0 && rule.min === 0) return { node }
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
    const result = normalizeNode(child, childPath, depth + 1, state, spec.kind)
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
  /** The draft the node belongs to: the nearest steps, dialog, or drawer node above it, or the root. */
  scopeId: string
  /** The steps node above it and which step it is in, if any. */
  step?: { stepsId: string; index: number }
  /**
   * The widget whose rows the node reads with `source`: its own, or for a
   * part of a list, grid_table, or tree, such as a popover, its holder's.
   */
  source?: string
}

/** Kinds that read the rows of the list, grid_table, or tree they sit in. */
const HOLDER_READERS: ReadonlySet<string> = new Set(['popover', 'hover_card', 'dialog', 'drawer'])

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
    holderSource: string | undefined,
  ) => {
    const own = typeof node.props.source === 'string' ? node.props.source : undefined
    const source = own ?? (HOLDER_READERS.has(node.kind) ? holderSource : undefined)
    entries.push({ node, path: at, parent, index, depth, scopeId, step, ...(source ? { source } : {}) })
    const holds = (ROW_HOLDERS as readonly string[]).includes(node.kind)
    node.children?.forEach((child, childIndex) => {
      const inSteps = node.kind === 'steps'
      const inOverlay = OVERLAY_KINDS.has(node.kind)
      visit(
        child,
        `${at}.children[${childIndex}]`,
        node,
        childIndex,
        depth + 1,
        inSteps || inOverlay ? node.id : scopeId,
        inSteps ? { stepsId: node.id, index: childIndex } : inOverlay ? undefined : step,
        holds ? own : undefined,
      )
    })
  }
  visit(tree, path, undefined, 0, 1, tree.id, undefined, undefined)
  return entries
}

function isRowHolder(node: ViewNode): boolean {
  return (ROW_HOLDERS as readonly string[]).includes(node.kind)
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
export function checkTree(tree: ViewNode, fields: readonly Field[], context?: TreeContext): TreeIssue[] {
  const issues: TreeIssue[] = []
  const lookup = fieldsByKey([...fields])
  const entries = walkTree(tree)
  for (const entry of entries) {
    const { node, path } = entry
    const fail = (message: string, at = path, extra: Partial<TreeIssue> = {}) =>
      issues.push({ code: 'INVALID_CONFIG', message, path: at, nodeId: node.id, ...extra })
    if (isDataKind(node.kind) || (HOLDER_READERS.has(node.kind) && entry.parent !== undefined && isRowHolder(entry.parent))) {
      issues.push(...checkDataNode(entry, fields, context))
    }
    if (isRowHolder(node) && node.children) {
      const seen = new Set<string>()
      node.children.forEach((child, index) => {
        const at = `${path}.children[${index}]`
        const what = OVERLAY_KINDS.has(child.kind) ? `${overlayMode(child)} dialog or drawer` : child.kind
        if (seen.has(what)) {
          fail(`A ${node.kind} takes one ${what} at most.`, at)
        }
        seen.add(what)
        const changesRows =
          child.kind === 'row_menu' || child.kind === 'swipe_actions' || (OVERLAY_KINDS.has(child.kind) && overlayMode(child) === 'edit_row')
        if (changesRows && typeof node.props.source === 'string') {
          fail(
            `This ${node.kind} reads another widget with source, so it is read-only and cannot have ${child.kind === 'row_menu' || child.kind === 'swipe_actions' ? `a ${child.kind}` : `an edit_row ${child.kind}`}. Remove it, or leave out source to show this view's own rows.`,
            at,
          )
        }
        if (OVERLAY_KINDS.has(child.kind) && overlayMode(child) === 'new_row') {
          fail(
            `A ${child.kind} inside a ${node.kind} works on its rows, so its mode is edit_row or view_row. A new_row ${child.kind} goes outside the ${node.kind}.`,
            `${at}.props.mode`,
          )
        }
      })
    }
    if (OVERLAY_KINDS.has(node.kind)) {
      const mode = overlayMode(node)
      const inHolder = entry.parent !== undefined && isRowHolder(entry.parent)
      if (!inHolder && mode !== 'new_row') {
        fail(`A ${mode} ${node.kind} works on one row, so it goes directly inside a list, grid_table, or tree.`, `${path}.props.mode`)
      }
      if (entries.some((other) => other.node.id !== node.id && OVERLAY_KINDS.has(other.node.kind) && other.path.startsWith(`${path}.`))) {
        fail(`A ${node.kind} cannot hold another dialog or drawer.`)
      }
      if (entry.step || entries.some((other) => other.node.kind === 'steps' && path.startsWith(`${other.path}.`))) {
        fail(`A ${node.kind} cannot sit inside steps. Put the steps inside the ${node.kind} instead.`)
      }
      if (mode === 'view_row' && node.children?.length) {
        fail(`A view_row ${node.kind} shows the row's fields and takes no children. Use fields to choose them.`, `${path}.children`)
      }
      if (mode !== 'view_row' && node.props.fields !== undefined) {
        fail(`fields is for a view_row ${node.kind} only. Here the inputs choose the fields.`, `${path}.props.fields`)
      }
    }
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
    if (node.kind === 'mention_text') {
      const mentionsKey = node.props.mentionsField as string
      const mentions = lookup.get(mentionsKey)
      if (!mentions) {
        issues.push({
          code: 'FIELD_NOT_FOUND',
          message: `mention_text names mentionsField "${mentionsKey}", which this view does not have. Fields: ${fields.map((candidate) => candidate.key).join(', ') || 'none'}. Add a reference field with multiple: true.`,
          path: `${path}.props.mentionsField`,
          nodeId: node.id,
          uses: [mentionsKey],
        })
      } else if (mentions.type !== 'reference' || mentions.multiple !== true) {
        fail(
          `mentionsField needs a reference field with multiple: true, but ${fieldName(mentions)} is ${mentions.type === 'reference' ? 'a reference to one row' : mentions.type}.`,
          `${path}.props.mentionsField`,
          { uses: [mentionsKey] },
        )
      }
    }
  }

  const byId = new Map(entries.map((entry) => [entry.node.id, entry.node]))
  for (const [scopeId, scope] of draftScopes(tree)) {
    const scopeNode = byId.get(scopeId)
    const overlay = scopeNode && OVERLAY_KINDS.has(scopeNode.kind) ? scopeNode : undefined
    const inSteps = scope.inputs.concat(scope.submits).some((entry) => entry.step)
    if (scope.submits.length > 1) {
      const extra = scope.submits[1]
      issues.push({
        code: 'INVALID_CONFIG',
        message: `${overlay ? `This ${overlay.kind} has` : inSteps ? 'These steps have' : 'The view, outside any steps, dialogs, and drawers, has'} more than one submit. Keep one submit per draft.`,
        path: extra.path,
        nodeId: extra.node.id,
      })
    }
    const submit = scope.submits[0]
    if (!submit) {
      for (const input of scope.inputs) {
        issues.push({
          code: 'INVALID_CONFIG',
          message: overlay
            ? `This input is inside a ${overlay.kind} that has no submit. Add a submit node to the ${overlay.kind}, or leave out its children to get one input per field and a Save button.`
            : input.step
              ? 'This input is inside steps that have no submit. Add a submit node to the last step.'
              : 'This input has no submit to save it. Add a submit node to the view, outside any steps.',
          path: input.path,
          nodeId: input.node.id,
        })
      }
      continue
    }
    // An edit saves only the fields its inputs change, so required fields need no input.
    if (overlay && overlayMode(overlay) === 'edit_row') continue
    const bound = new Set(scope.inputs.flatMap((input) => inputFields(input.node)))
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

  // A toast shows after the submit of its draft, so its draft needs one.
  const scopes = draftScopes(tree)
  const toastScopes = new Set<string>()
  for (const entry of entries) {
    if (entry.node.kind !== 'toast') continue
    const scopeNode = byId.get(entry.scopeId)
    const autoSave = scopeNode !== undefined && OVERLAY_KINDS.has(scopeNode.kind) && !scopeNode.children?.some((child) => child.kind !== 'toast')
    if (!autoSave && !scopes.get(entry.scopeId)?.submits.length) {
      issues.push({
        code: 'INVALID_CONFIG',
        message:
          'A toast shows after the submit of its draft, but this draft has no submit. Put the toast in the same steps, dialog, or drawer as a submit, or outside them for the view\'s own submit.',
        path: entry.path,
        nodeId: entry.node.id,
      })
    } else if (toastScopes.has(entry.scopeId)) {
      issues.push({ code: 'INVALID_CONFIG', message: 'Keep one toast per draft.', path: entry.path, nodeId: entry.node.id })
    }
    toastScopes.add(entry.scopeId)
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

const FILTER_VALUE_TYPES: Record<string, readonly FieldType[]> = {
  contains: ['text', 'url', 'multi_select'],
  at_least: ['number', 'date', 'time', 'datetime'],
  at_most: ['number', 'date', 'time', 'datetime'],
}

/**
 * Checks one data node against the fields it reads: its own view's, or
 * with `source`, the source widget's. Without a context, a node with
 * `source` is not checked, since its fields are not known.
 */
function checkDataNode(entry: NodeEntry, ownFields: readonly Field[], context?: TreeContext): TreeIssue[] {
  const { node, path } = entry
  const issues: TreeIssue[] = []
  const fail = (message: string, at: string, extra: Partial<TreeIssue> = {}) =>
    issues.push({ code: 'INVALID_CONFIG', message, path: at, nodeId: node.id, ...extra })
  const source = entry.source
  let fields = ownFields
  let where = 'this view'
  let ownerId = context?.viewId
  if (source !== undefined) {
    if (!context) return issues
    if (source === context.viewId) {
      fail("source names this view itself. Leave source out to show this view's own rows.", `${path}.props.source`)
      return issues
    }
    const widget = context.widgets.find((candidate) => candidate.id === source)
    if (!widget) {
      issues.push({
        code: 'WIDGET_NOT_FOUND',
        message: `source "${source}" is not a widget on this board. Widgets: ${context.widgets.map((candidate) => `${candidate.id} (“${candidate.title}”)`).join(', ') || 'none'}.`,
        path: `${path}.props.source`,
        nodeId: node.id,
      })
      return issues
    }
    const dataset = datasetOf(widget, context.widgets)
    if (!dataset) {
      fail(`source names “${widget.title}”, a note, which has no rows.`, `${path}.props.source`)
      return issues
    }
    fields = dataset.fields
    where = `“${widget.title}”`
    ownerId = widget.id
  }
  const lookup = fieldsByKey([...fields])
  const uses = nodeUses(node)
  // Own fields are dependents of this view's bind_data; a source's fields are not.
  const own = (key: string) => (source === undefined ? { uses: [key] } : {})
  const fieldList = fields.map((field) => field.key).join(', ') || 'none'
  for (const use of uses) {
    const at = `${path}.${use.path}`
    if (use.key.startsWith('_')) {
      if (!use.system || !(use.key in SYSTEM_FIELDS)) {
        fail(`${node.kind} cannot use "${use.key}" here. Use one of ${where}'s fields: ${fieldList}.`, at)
      }
      continue
    }
    const field = lookup.get(use.key)
    if (!field) {
      issues.push({
        code: 'FIELD_NOT_FOUND',
        message: `${node.kind} uses field "${use.key}", which ${where} does not have. Fields: ${fieldList}.${source === undefined ? ' Pass it in fields, or bind_data first.' : ''}`,
        path: at,
        nodeId: node.id,
        ...own(use.key),
      })
      continue
    }
    if (use.types && !use.types.includes(field.type)) {
      fail(`${node.kind} needs ${use.types.join(' or ')} here, but ${fieldName(field)} is ${field.type}.`, at, own(use.key))
    }
  }

  const props = node.props
  const aggregate = props.aggregate
  if ((node.kind === 'stat' || node.kind === 'meter') && aggregate !== 'count' && props.field === undefined) {
    fail(`A ${node.kind} with aggregate ${String(aggregate)} needs field: the number field to add up.`, `${path}.props.field`)
  }
  if (node.kind === 'meter') {
    if (aggregate !== 'count' && props.max === undefined) {
      fail('A meter needs max, unless its aggregate is count.', `${path}.props.max`)
    }
    if (typeof props.max === 'number' && !(props.max > (props.min as number))) {
      fail('A meter needs max greater than min.', `${path}.props.max`)
    }
  }
  if (node.kind === 'chart' && aggregate !== 'count' && props.yFields === undefined) {
    fail('A chart needs yFields, unless its aggregate is count.', `${path}.props.yFields`)
  }
  if (node.kind === 'tree') {
    const parent = lookup.get(String(props.parentField))
    if (parent?.type === 'reference') {
      const self = parent.target === 'self' || (ownerId !== undefined && parent.target === ownerId)
      if (!self) {
        fail(`parentField must point to rows of the same dataset (target "self"), but ${fieldName(parent)} points to another widget.`, `${path}.props.parentField`, own(parent.key))
      } else if (parent.multiple) {
        fail(`parentField holds one parent, but ${fieldName(parent)} has multiple: true.`, `${path}.props.parentField`, own(parent.key))
      }
    }
  }
  if (node.kind === 'calendar' && typeof props.endField === 'string') {
    const start = lookup.get(String(props.dateField))
    const end = lookup.get(props.endField)
    if (start && end && start.type !== end.type) {
      fail(`endField must have the same type as dateField (${start.type}), but ${fieldName(end)} is ${end.type}.`, `${path}.props.endField`)
    }
  }
  if (node.kind === 'schedule' && !((props.dayEnd as number) > (props.dayStart as number))) {
    fail('A schedule needs dayEnd later than dayStart.', `${path}.props.dayEnd`)
  }
  if (node.kind === 'gantt') {
    const start = lookup.get(String(props.startField))
    const end = lookup.get(String(props.endField))
    if (start && end && start.type !== end.type) {
      fail(`endField must have the same type as startField (${start.type}), but ${fieldName(end)} is ${end.type}.`, `${path}.props.endField`)
    }
  }
  const selfIssue = (key: unknown, many: boolean, prop: string) => {
    const field = lookup.get(String(key))
    if (field?.type !== 'reference') return
    const self = field.target === 'self' || (ownerId !== undefined && field.target === ownerId)
    if (!self) {
      fail(`${prop} must point to rows of the same dataset (target "self"), but ${fieldName(field)} points to another widget.`, `${path}.props.${prop}`, own(field.key))
    } else if (many && field.multiple !== true) {
      fail(`${prop} holds several rows, so ${fieldName(field)} needs multiple: true.`, `${path}.props.${prop}`, own(field.key))
    } else if (!many && field.multiple) {
      fail(`${prop} holds one parent, but ${fieldName(field)} has multiple: true.`, `${path}.props.${prop}`, own(field.key))
    }
  }
  if (node.kind === 'gantt' && props.parentField !== undefined) selfIssue(props.parentField, false, 'parentField')
  if (node.kind === 'canvas' && props.linksField !== undefined) selfIssue(props.linksField, true, 'linksField')
  if (Array.isArray(props.filter)) {
    ;(props.filter as Array<{ field: string; is: string; value?: unknown }>).forEach((clause, index) => {
      const at = `${path}.props.filter[${index}]`
      const field = clause.field.startsWith('_') ? SYSTEM_FIELDS[clause.field] : lookup.get(clause.field)
      if (VALUE_OPS.has(clause.is) && clause.value === undefined) {
        fail(`The test ${clause.is} needs a value.`, `${at}.value`)
        return
      }
      if (!VALUE_OPS.has(clause.is) && clause.value !== undefined) {
        fail(`The test ${clause.is} takes no value. Leave value out.`, `${at}.value`)
        return
      }
      if (!field) return
      if (DATE_OPS.has(clause.is) && field.type !== 'date' && field.type !== 'datetime') {
        fail(`The test ${clause.is} needs a date or datetime field, but ${fieldName(field)} is ${field.type}.`, `${at}.is`)
        return
      }
      const fits = FILTER_VALUE_TYPES[clause.is]
      if (fits && !fits.includes(field.type)) {
        fail(`The test ${clause.is} needs a ${fits.join(', ')} field, but ${fieldName(field)} is ${field.type}.`, `${at}.is`)
        return
      }
      if (clause.is === 'equals' || clause.is === 'not_equals') {
        const issue = filterValueIssue(field, clause.value)
        if (issue) fail(issue, `${at}.value`)
      }
    })
  }
  return issues
}

/** Why a filter value can never match the field, or undefined when it can. */
function filterValueIssue(field: Field, value: unknown): string | undefined {
  switch (field.type) {
    case 'number':
      return typeof value === 'number' ? undefined : `${fieldName(field)} holds numbers, so value must be a number.`
    case 'boolean':
      return typeof value === 'boolean' ? undefined : `${fieldName(field)} is yes or no, so value must be true or false.`
    case 'select':
    case 'multi_select':
      return typeof value === 'string' && (field.options ?? []).includes(value)
        ? undefined
        : `value must be one of ${fieldName(field)}'s options: ${(field.options ?? []).join(', ')}.`
    default:
      return typeof value === 'string' ? undefined : `${fieldName(field)} holds text, so value must be a string.`
  }
}

function suggestKinds(type: FieldType): string {
  const kinds = CATALOG.filter((spec) => spec.binds?.includes(type)).map((spec) => spec.kind)
  return kinds.length > 0 ? `For a ${type} field use ${kinds.join(', ')}.` : ''
}

/** Normalizes and checks a whole tree. The first problem wins. */
export function validateTree(
  raw: unknown,
  fields: readonly Field[],
  context?: TreeContext,
): { ok: true; tree: ViewNode } | { ok: false; issue: TreeIssue } {
  const normalized = normalizeTree(raw)
  if (!normalized.ok) return normalized
  const [issue] = checkTree(normalized.tree, fields, context)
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

/**
 * The same tree with field keys renamed (old key → new key), on the nodes
 * that read one dataset: the view's own (`sourceId` undefined), or the
 * nodes whose `source` is `sourceId`.
 */
export function renameTreeFields(
  tree: ViewNode,
  renames: ReadonlyMap<string, string>,
  sourceId?: string,
): ViewNode {
  if (renames.size === 0) return tree
  const sources = new Map(walkTree(tree).map((entry) => [entry.node.id, entry.source]))
  const rename = (node: ViewNode): ViewNode => ({
    ...node,
    props: sources.get(node.id) === sourceId ? renameNodeBindings(node, renames) : node.props,
    ...(node.children ? { children: node.children.map(rename) } : {}),
  })
  return rename(tree)
}

/** Whether any node reads widget `sourceId` with `source`. */
export function readsSource(tree: ViewNode, sourceId: string): boolean {
  return walkTree(tree).some((entry) => entry.source === sourceId)
}

/** Field keys of the view's own dataset that its nodes use. */
export function fieldsUsed(tree: ViewNode): string[] {
  return [
    ...new Set(
      walkTree(tree)
        .filter((entry) => entry.source === undefined)
        .flatMap((entry) => nodeUses(entry.node).map((use) => use.key))
        .filter((key) => !key.startsWith('_')),
    ),
  ]
}

/** Widget ids that nodes read with `source`. */
export function sourcesRead(tree: ViewNode): string[] {
  return [
    ...new Set(
      walkTree(tree)
        .map((entry) => entry.source)
        .filter((source): source is string => typeof source === 'string'),
    ),
  ]
}

/** The mode of a dialog or drawer node: new_row, edit_row, or view_row. */
export function overlayMode(node: ViewNode): string {
  return typeof node.props.mode === 'string' ? node.props.mode : 'new_row'
}

/** Whether the node is a dialog or drawer that edits or shows one row. */
export function isRowOverlay(node: ViewNode): boolean {
  return OVERLAY_KINDS.has(node.kind) && overlayMode(node) !== 'new_row'
}

/** The field keys an input writes: its field, and for mention_text also mentionsField. */
export function inputFields(node: ViewNode): string[] {
  const keys = typeof node.props.field === 'string' ? [node.props.field] : []
  if (node.kind === 'mention_text' && typeof node.props.mentionsField === 'string') keys.push(node.props.mentionsField)
  return keys
}

/**
 * True when the tree can add a row, so a minted tool can add rows like it
 * does: a submit outside any edit_row dialog or drawer, or a new_row dialog
 * or drawer with no children, which gets a Save button.
 */
export function hasCreatingSubmit(tree: ViewNode): boolean {
  const entries = walkTree(tree)
  const byId = new Map(entries.map((entry) => [entry.node.id, entry.node]))
  return entries.some((entry) => {
    if (entry.node.kind === 'submit') {
      const scope = byId.get(entry.scopeId)
      return !scope || !isRowOverlay(scope)
    }
    return OVERLAY_KINDS.has(entry.node.kind) && overlayMode(entry.node) === 'new_row' && !entry.node.children?.length
  })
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
    if (OVERLAY_KINDS.has(node.kind)) parts.push(overlayMode(node))
    if (typeof node.props.label === 'string' && (node.kind === 'stat' || node.kind === 'meter')) {
      parts.push(`“${node.props.label}”`)
    }
    if (isDataKind(node.kind)) {
      const reads = typeof node.props.source === 'string' ? `reads ${node.props.source} (read-only)` : 'reads this view'
      const keys = nodeUses(node).map((use) => use.key)
      parts.push(keys.length > 0 ? `${reads}: ${[...new Set(keys)].join(', ')}` : reads)
    }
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
