# Chameleon — Widget Grammar Specification

Six built-in widget types, plus one composed view type (`view`).
Every product the agent composes is a combination of these, which is exactly what makes the grammar learnable by an agent mid-conversation.
The agent builds a composed view from a fixed catalog of nodes when the six built-in types do not fit (section 3.7).

## 1. Core model

```ts
type Widget = {
  id: string;                       // "w_" + nanoid(8)
  type: 'table'|'kanban'|'checklist'|'chart'|'note'|'form'|'view';
  title: string;                    // 1–80 chars, shown in the widget header
  position: { x: number; y: number; w: number; h: number };   // 12-col grid, rowHeight 40px
  config: WidgetConfig;             // per-type, below
  dataset: DataSet | null;          // null for note
  createdAt: string; updatedAt: string;
  lastModifiedBy: 'human' | 'agent';
};

type DataSet = {
  fields: Field[];                  // ≤20
  rows: Row[];                      // ≤5,000
};

type Field = {
  key: string;                      // /^[a-z][a-z0-9_]{0,39}$/  — stable identity
  label: string;                    // 1–60 chars — display name
  type: 'text'|'number'|'date'|'select'|'boolean'|'url'
      |'time'|'datetime'|'multi_select'|'color'|'reference';
  required: boolean;                // default false
  options?: string[];               // select and multi_select only: 1-30 options, unique
  target?: string;                  // reference only, required: "self" or a widget id
  multiple?: boolean;               // reference only: true stores an array of row ids
  description?: string;             // ≤200 chars; flows into minted-tool schemas
};

type Row = {
  _id: string;                      // "r_" + nanoid(8)
  _createdAt: string; _updatedAt: string;
  _createdBy: 'human' | 'agent';
  [fieldKey: string]: unknown;      // values typed per Field.type; missing = empty
};
```

**Value validation per field type** (used by add_rows/update_rows, the form UI, and minted
tools — one function, `validateValue(field, value)`):

| type | Accepted | Coercion |
|---|---|---|
| text | string ≤2000 | numbers/booleans stringified |
| number | finite number | numeric strings parsed |
| date | `yyyy-mm-dd` string | Date objects and ISO datetimes truncated |
| select | one of `options` | trimmed, case-sensitive match only |
| boolean | boolean | `"true"`/`"false"` strings parsed |
| url | string passing `URL()` parse, http(s) only | none |
| time | `HH:mm`, 24-hour, `00:00` to `23:59` | `"9:05"` becomes `"09:05"` |
| datetime | ISO 8601 date and time with `Z` or an offset, seconds optional | Date objects become ISO strings; `yyyy-mm-dd` becomes local midnight with the local offset |
| multi_select | array of unique values from `options` | a single string becomes a one-item array; items trimmed |
| color | `#rrggbb`, lowercase | `#abc` expands to `#aabbcc`; uppercase is lowercased |
| reference | a row id (`multiple`: an array of unique row ids) of a row that exists in the target | none |

An empty string, `null`, or an empty array counts as no value.
So a required multi_select or reference rejects `[]`.
A reference id is checked against the target's rows by add_rows, update_rows, the form, the table editor, and minted tools.
The format alone is checked when no board is available.
The table, kanban, and form show a reference as the target row's first non-empty text or select value (else "Untitled row"), and show "Deleted row" for an id whose row is gone.

## 2. Data-binding model

- **Each widget owns its dataset.** No shared tables, no joins — with one read-only exception:
  a **chart may reference another widget's dataset** via `config.sourceWidgetId` (chart-over-form
  is the health-log demo: the minted `log_blood_sugar` tool appends to the form's dataset and the
  chart re-renders live). The reference is read-only; deleting the source leaves the chart in an
  empty "source removed" state. Cycles are impossible (charts have no own consumers).
- **Reference fields** are the second read-only link between widgets.
  A reference field stores row ids from its `target`: `"self"` for the same widget, or another widget id.
  Deleting rows clears references to them in the same change, so one undo restores both.
- `bind_data` replaces the field list and migrates rows (kept keys survive; removed keys drop;
  select values outside new options clear; type changes re-coerce, clearing on failure).
  A field with `renamedFrom` moves its values to the new key, and the widget config, source charts, and minted tool follow.
- **Dependents.** A widget that reads another widget is its dependent: a chart with `sourceWidgetId`, or a reference field whose `target` is that widget.
  The agent cannot remove a widget that has dependents, or remove or retype a field they use (`FIELD_IN_USE`).
  The human can delete such a widget after a confirmation in the page.
  The dialog title is "Delete “Blood sugar log”?".
  Its text names each dependent, says it will show "Source widget was removed.", and says the human can undo this.
  The confirm button is "Delete widget"; Cancel keeps the widget.
  A widget without dependents deletes at once, as before.
- **Sections for the agent.** Each widget's root is a UI SDK section named by the widget title (`src/uisdk/WidgetSection.tsx`).
  `query({ within: "<widget title>" })` lists the widget's rows as items, and an `act` ref such as `"Guest list > Cells"` names a control inside one widget.
  Each widget's delete button is "Delete widget", marked `data-agent-confirm`, so `act` refuses it and tells the agent to ask the person or use `remove_widget`.
  After the delete, a dependent chart and a widget with a dangling reference field show "Source widget was removed."
- **Fixed-schema types**: `checklist` has an implicit schema and rejects `bind_data`; `note` has
  no dataset at all. Everything else (`table`, `kanban`, `chart` w/o source, `form`) requires
  `bind_data` (or `fields` at `add_widget` time) before rows can exist.

## 3. Per-type config schemas (Zod, authoritative)

### 3.1 `table`

Spreadsheet-like records. Default renderer for "list of things with attributes."

```ts
const TableConfig = z.object({
  columnOrder: z.array(z.string()).optional(),      // field keys; unlisted keys append in schema order
  sort: z.object({ field: z.string(), dir: z.enum(['asc','desc']) }).optional(),
  rowNumbers: z.boolean().default(false),
}).strict();
```

Human affordances: cell editing in place, add-row footer, row delete.
The cells are a UI SDK grid named "Cells" (`src/uisdk/DataGrid.tsx`).
Click or the arrow keys select a cell.
Enter, F2, a second click, or typing edits a text cell; Enter saves and Escape cancels.
Space or Enter flips a yes-or-no cell.
Enter opens the choices of a select or reference cell; the list opens on the current choice.
Shift with the arrow keys selects a block; copy and paste work on the block.
On a narrow screen, the table keeps readable columns and scrolls sideways.
Each row has a delete button named "Delete <row label>", marked `data-agent-confirm`.
Through `act`, the agent uses `setCell(row, column, value)` and `paste(row, column, text)` on "Cells".
`row` is the row's label, its number from 1, or its id; `column` is the column label.
`paste` takes tab-separated columns and one line per row.
Cross-checks at validation: `columnOrder` and `sort.field` must reference existing field keys
(`FIELD_NOT_FOUND` otherwise).

### 3.2 `kanban`

Cards grouped into columns by a **select** field.

```ts
const KanbanConfig = z.object({
  groupByField: z.string(),                          // must be a select field
  cardTitleField: z.string(),                        // any field; rendered as card headline
  cardDetailFields: z.array(z.string()).max(3).default([]),
  columnOrder: z.array(z.string()).optional(),       // subset/reorder of groupByField options
}).strict();
```

Columns = the group-by field's `options` (plus an automatic "No status" column for empty
values). Human affordances: drag card between columns (writes the group-by field → command log),
add-card input and button per column. Cross-checks: `groupByField` exists and is `select`;
title/detail fields exist.

The cards are a UI SDK transfer list named "Cards" (`src/uisdk/KanbanBoard.tsx`).
With the keyboard, Space or Enter picks a card up, the arrow keys move it, Space or Enter drops it, and Escape puts it back.
Through `act`, the agent uses `moveCard(card, column, position?)` on "Cards".
`card` is the card title, `column` the column name, and `position` its place in the column from 1; without it the card goes last.
Each column's input is "New card in <column>" and its button is "Add card to <column>".

### 3.3 `checklist`

Fixed implicit schema (reported as `fields` in `describe_current_state` so agents can still use
row tools):

```json
[
  { "key": "text", "label": "Item",  "type": "text",    "required": true },
  { "key": "done", "label": "Done",  "type": "boolean", "required": false },
  { "key": "due",  "label": "Due",   "type": "date",    "required": false },
  { "key": "note", "label": "Note",  "type": "text",    "required": false }
]
```

```ts
const ChecklistConfig = z.object({
  showCompleted: z.boolean().default(true),
  sortBy: z.enum(['manual', 'due', 'created']).default('manual'),
  showProgress: z.boolean().default(true),            // "7 of 12 done" header bar
}).strict();
```

Human affordances: checkbox toggle, inline text edit, add-item input, due-date picker.

The checkbox is a UI SDK Checkbox (`src/uisdk/AgentCheckbox.tsx`) with the Astryx checkbox look, so the operate tools can see it.
Its accessible name is `Mark <item> done`.
A change with `source: "agent"` logs actor `agent`; any other source logs actor `human`.
Each item's text is a UI SDK inline edit named after the item; F2, Enter, or a double click edits it, and `act` renames it with `setValue`.
The add-item input is "New item" and its button is "Add item".
Each item's delete button is "Delete <item>", marked `data-agent-confirm`.

### 3.4 `chart`

Recharts renderer over its own dataset or another widget's.

```ts
const ChartConfig = z.object({
  chartType: z.enum(['line', 'bar', 'area', 'pie']),
  xField: z.string(),                                 // pie: the category field
  yFields: z.array(z.string()).min(1).max(4),         // number fields; pie uses yFields[0]
  sourceWidgetId: z.string().optional(),              // read-only ref to table/checklist/form dataset
  aggregate: z.enum(['none', 'sum', 'count', 'avg']).default('none'),
                                                      // groups by xField when not 'none'
}).strict();
```

Cross-checks: fields resolve against the **effective dataset** (own or source's); `yFields` must
be `number` type (except `aggregate: 'count'`); `sourceWidgetId` must exist, be a dataset-bearing
widget, and not be another chart. Date x-axes sort chronologically automatically.

Empty states, checked in this order, each naming the true cause:

| Cause | Title | Description |
|---|---|---|
| The source widget is gone | Source widget was removed. | The widget this chart showed is gone. Ask the agent to show data from another widget, or undo the delete. |
| The dataset has no fields | No fields yet | Ask the agent which data this chart should show. |
| `xField` or a `yFields` key is not a field | This chart uses field glucose, which no longer exists. | Ask the agent to chart a field that still exists. |
| A y field is not a number (and `aggregate` is not `count`) | This chart needs a number field, but Note is text. | Ask the agent to chart a number field, or to count rows instead. |
| The dataset has no rows | No data yet | Add rows to draw this chart. |
| Rows exist, but none has a value to plot | Nothing to chart yet | None of the 3 rows have a value in the fields this chart uses. |

The page text never names a tool.

The points are also a UI SDK list named "Chart points" (`src/uisdk/ChartPoints.tsx`), out of sight.
Tab reaches it; the arrow keys, Home, and End move between points, and a caption under the chart shows the point that has focus.
Each point reads like "2026-11-25: Blood sugar 96".
The agent reads the points with `query({ within: "<chart title>" })` or the snapshot; the chart has no `act` actions.

### 3.5 `note`

```ts
const NoteConfig = z.object({
  markdown: z.string().max(20000).default(''),
  variant: z.enum(['plain', 'callout']).default('plain'),
}).strict();
```

Rendered markdown (headings, lists, bold, links, task-list syntax read-only). Human affordance:
click-to-edit textarea. The agent updates content via `update_widget({ config: { markdown } })`.
The text is a UI SDK inline edit named "Note text"; `act` replaces it with `setValue`.
Enter or the "Edit note" button edits; Ctrl+Enter or Cmd+Enter saves, and Escape cancels.
No dataset; row tools return `WRONG_WIDGET_TYPE`.

### 3.6 `form`

The only widget that can mint tools. Rows are submissions.

```ts
const FormConfig = z.object({
  description: z.string().max(300).optional(),        // helper text under the title
  submitLabel: z.string().min(1).max(30).default('Add entry'),
  showRecentSubmissions: z.number().int().min(0).max(10).default(3),
                                                      // mini-list under the form; 0 hides it
}).strict();
```

Human affordances: fill + submit (validated with the same `validateValue` as minted tools —
byte-identical acceptance is a test), and a list of recent submissions. Widget header shows a badge
when a minted tool is attached: `⚡ log_blood_sugar` — this is the on-screen artifact the demo
zooms in on.

The fields are UI SDK inputs, each named by its field label (`src/widgets/FormWidget.tsx`).
Text, URL, and color fields are text inputs; a number field is a number input; a date or time field is a date or time picker.
A datetime field is a date picker and a time picker.
A yes-or-no field is a checkbox; a select, multi-select, or reference field is a select.
The submit button is named by `submitLabel`.
Through `act`, the agent fills a field with `setValue` and presses the submit button.
One `act` call that fills and submits logs one entry, such as `Submitted “Blood sugar log” (via act)`.
A select with no value shows "None".

### 3.7 `view` (composed view)

A composed view is a widget whose content is a tree of catalog nodes.
Only the agent builds one, with `compose_view`, and changes it with `edit_view` (`docs/01-tool-spec.md` section 3B).
The Add widget menu does not offer views.
`add_widget` with type `view` fails with `INVALID_INPUT`, and its hint names `compose_view`.
A view owns its dataset, like a form: its inputs bind its own fields, and a submit adds one row.

```ts
type ViewNode = {
  id: string;                       // "n_" + nanoid(8), stable for the node's life
  kind: string;                     // one catalog kind, below
  props: Record<string, unknown>;   // checked against that kind's props schema
  children?: ViewNode[];            // only for kinds that take children
};

const ViewConfig = z.object({
  tree: ViewNode,                   // the root node
  description: z.string().max(300).optional(),  // shown under the title
}).strict();
```

The catalog lives in `src/model/view.ts`; `describe_catalog` returns each kind's props schema, children, bound field types, and one example.

| Group | Kinds |
|---|---|
| layout | `stack`, `grid`, `section`, `tabs`, `accordion`, `steps`, `split`, `scroll`, `toolbar`, `separator` |
| data | `text`, `stat`, `meter`, `list`, `grid_table`, `tree`, `calendar`, `timeline`, `schedule`, `gantt`, `lanes`, `canvas`, `chart`, `avatar` |
| inputs | `text_input`, `textarea`, `number_input`, `slider`, `rating`, `switch`, `checkbox`, `toggle`, `radio`, `segmented`, `select`, `combobox`, `autocomplete`, `date`, `time`, `datetime`, `color`, `mention_text` |
| actions | `submit`, `row_menu`, `confirm`, `pagination`, `dialog`, `drawer`, `popover`, `hover_card`, `tooltip`, `command`, `toast`, `swipe_actions` |

Tree rules, checked on every `compose_view` and `edit_view`:

- An input binds one of the view's own fields with `props.field`, and its kind must fit the field type.
- `tabs`, `accordion`, and `steps` take one label per child, in order.
- `steps` takes 2 to 5 children; each child is one step.
- A `toolbar` takes only `submit`, `toggle`, and `separator` children.
- Inputs write a draft. The draft belongs to the nearest `steps`, `dialog`, or `drawer` node above the input, or else to the view.
- A draft with inputs needs exactly one `submit`.
- The submit of a `steps` node goes in its last step, so a person fills every step first.
- Every required field needs an input in each draft that adds a row. An `edit_row` dialog or drawer saves only the fields it shows, so it needs no input for other required fields.
- `mention_text` binds a text field, and `mentionsField` names a reference field with `multiple: true`.
- A data node names fields with props such as `titleField`, `dateField`, `columns`, and `filter[].field`. Each one must exist, and its type must fit, as for an input.
- `row_menu`, `popover`, `hover_card`, and an `edit_row` or `view_row` dialog or drawer go inside a `list`, `grid_table`, or `tree`. `pagination` goes inside a `list` or `grid_table`, and `swipe_actions` inside a `list`. A node takes one of each at most, and one dialog or drawer per mode.
- A `new_row` dialog or drawer goes outside any list, and a button opens it. A dialog or drawer cannot hold another one or sit inside `steps`.
- A dialog or drawer with no children gets one input per field and a Save button.
- On a node with `source`, `row_menu`, `swipe_actions`, and `edit_row` windows are refused, because those rows are read-only there.
- A `toast` goes in the same draft as the submit it follows. A draft takes one toast at most.
- A `schedule` needs datetime start and end fields, with `dayEnd` above `dayStart`. A `gantt` takes date or datetime fields of one type. `lanes` group by a select field. A `canvas` places boxes by two number fields, and its `linksField` is a self reference field with `multiple: true`.
- `confirm` takes exactly one child, a `submit`.
- A tree that breaks a rule saves nothing. The error names the exact place in `details.path`, such as `tree.children[1].props.field`.

Data nodes show rows.
Without `source`, a data node shows the view's own rows.
With `source` set to another widget's id, it shows that widget's rows, and its field keys name that widget's fields.
A node with `source` is read-only: it never changes the other widget's rows, it has no row menu, and `act` edits on it are refused with a message.
`read_view` lists each widget a view reads in `reads`, and its outline names the fields.
`findDependents` lists every node that reads a widget.
So `remove_widget` and a breaking `bind_data` on that widget fail with `FIELD_IN_USE`, a rename follows into the nodes, and a person who deletes it sees the view named once.

| Kind | Shows | Changes rows |
|---|---|---|
| `text` | Markdown text | no |
| `stat` | One number: a count, sum, average, lowest, or highest. Lowest and highest also fit dates, such as the next interview. | no |
| `meter` | A bar from `min` to `max`. Without `max`, a count is out of every row, such as "3 of 8". | no |
| `list` | Rows with a title and up to 4 details, with an optional search box, `sort`, and `limit` | through its row menu |
| `grid_table` | Rows as cells people and agents edit, with copy and paste. `editable: false` shows them without editing. | yes, one `update_rows` per edit |
| `tree` | Rows under rows, through a self reference field in `parentField`, with an optional checkbox field | yes: a move or a check is one `update_rows` |
| `calendar` | A month of days with each row on its date, or on every day from `dateField` to `endField` | yes: a move is one `update_rows` |
| `timeline` | Rows in date order, with a title and details | no |
| `schedule` | Rows as blocks of time on a week (one line per day) or a day (one line per choice of `trackField`) | yes: a move or a resize is one `update_rows` |
| `gantt` | Rows as bars on one date line, nested by an optional `parentField` | no |
| `lanes` | Rows as cards in one lane per choice of a select field, plus a "No value" lane | yes: a move is one `update_rows` |
| `canvas` | Rows as boxes on a board that pans and zooms, with lines from `linksField` | yes: a move, a line, or a removed line is one `update_rows` |
| `chart` | A line, bar, area, or pie chart, as the chart widget draws | no |
| `avatar` | A picture, or initials, and a name for each row | no |

`filter` keeps the rows that pass every test (at most 5).
The tests are `equals`, `not_equals`, `contains`, `at_least`, `at_most`, `is_set`, `is_empty`, and the date tests `today`, `this_week`, `this_month`, `upcoming`, and `past`.
A week runs Monday to Sunday.
The date tests use the viewer's today, so a dashboard stays current.
A yes-or-no field that was never set counts as no.

`row_menu` puts a menu on each row with Edit, Duplicate, and Delete, or the `actions` it names.
Edit opens the list's `edit_row` dialog or drawer, or else a dialog with one input per field.
`swipe_actions` shows Edit and Delete when a person swipes a list row to the left, or focuses the row and presses Left.
Delete asks the person in an Alert Dialog, and it carries `data-agent-confirm`, so `act` refuses it.
After a delete, focus moves to the next row, or to the list when no row is left.
`confirm` wraps a submit the same way: a person confirms it, and `act` refuses it.
The agent uses `delete_rows`, `add_rows`, or a minted tool instead, which undo reverses.

Windows and row parts:

| Kind | What a person sees | Changes rows |
|---|---|---|
| `dialog`, `drawer` with `mode: "new_row"` | A button (`triggerLabel`) that opens a window with its own draft | its submit adds one row |
| `dialog`, `drawer` with `mode: "edit_row"` | A window for one row, opened from Edit, with the row's values | its submit saves one `update_rows` with only the changed fields |
| `dialog`, `drawer` with `mode: "view_row"` | A View button on each row that shows the row's `fields` | no |
| `popover` | A Details button on each row that shows the row's `fields` beside it | no |
| `hover_card` | A link on each row from a url field; pointing at it or focusing it shows the full address | no |
| `tooltip` | A help button that shows `text` on hover or focus | no |
| `command` | A search box over this view's rows and the rows its nodes read; choosing a row scrolls to it and focuses it | no |
| `toast` | A short message after its draft's submit succeeds | no |

Input in a dialog or drawer stays a draft until its submit.
Closing the window drops the draft and saves nothing.
On a phone, a drawer slides up from the bottom of the screen.

Screen state is never saved, logged, or undone.
This covers draft input, open windows, the open tab, open accordion sections, the current step, split sizes, the calendar month, the schedule day or week, the canvas zoom, the list search, and the page.
Only a submit changes the board: it validates the draft with `submitFormValues`, the same check as the form and the minted tool, and adds one row.
A failed submit keeps the draft and shows one message that names each step and field label, such as `Step 1 (About you): “Full name” is required.`

Human affordances: the view shows the notice "Built by the agent. Ask the agent to change its layout." under its title.
A person fills inputs, moves between steps with Back and Next, and presses the submit button.
Every control is a UI SDK part, so the agent operates the same controls through `act`.
A steps node has the actions `setValue` (a step label or number), `next`, and `previous`.
A tree has `setChecked(row, checked)` and `moveRow(row, parent, position)`.
A nested tree row is named with its parent, such as `Paint (in Kitchen)`, so a name stays right after a move.
A calendar has `moveEvent(row, "yyyy-mm-dd")`, which keeps a span's length, and `setMonth("yyyy-mm")`.
A schedule has `moveEvent(row, "HH:mm", day or track)`, `setEnd(row, "HH:mm")`, and `showDate("yyyy-mm-dd")`.
A schedule refuses a time outside the hours it shows, with a message that names those hours.
Lanes have `moveCard(card, lane, position)`, with the position counted from 1.
A canvas has `moveNode(box, x, y)`, `connectNodes(a, b)`, `disconnect(a, b)`, and `fit()`.
A list with swipe actions has `showActions(row)` and `hideActions()`.
A command takes `setQuery(text)`, then `run(row name)`.
A mention_text takes `setValue(text)`; "@" and a row's name in the text mentions that row.
A grid_table has `setCell` and `paste`, as the table widget does.
A row menu takes `press` with the item as its argument, such as `press("Edit")` or `press("Duplicate")`; pagination takes `setPage`, `next`, and `previous`.
`press("Edit")` opens the row's window; the same `act` call fills its inputs and presses its Save, which logs one entry ending `(via act)` and is one undo step.
People drag a tree row up, down, and sideways to nest it, or use Enter, the arrow keys, and Enter; Space checks a row.
People drag a calendar row to another day, or use Enter, Left or Right, and Enter.
People drag a schedule block to move it, or drag its edge to change its end. With focus on a block, Left and Right move it, Shift with them changes its end, and Up and Down move it to another day or track. Delete does not remove a row here.
People drag a lane card to another lane, or press Space, the arrow keys, and Space.
People drag a canvas box, or press Alt with an arrow. They join two boxes by a drag from the dot on one box to another, or by C, the arrow keys, and Enter. Joining a joined pair takes the line away.
Each drag, resize, line, or swipe edit by pointer, touch, keyboard, or `act` writes one change and one undo step.
A busy calendar day shows 3 rows and "+N more"; the agent still reaches every row through the calendar's items.
An `act` step on an input in a later step opens that step first.
One `act` call that fills and submits logs one entry ending `(via act)`, and one undo removes the row.
On a phone, grids become one column and split panels stack.
On a phone, each widget grows to fit its content, so the page scrolls instead of the widget.

## 4. Limits (single source: `model/limits.ts`)

| Limit | Value | Enforced by |
|---|---|---|
| Widgets per board | 24 | add_widget |
| Fields per dataset | 20 | bind_data / add_widget |
| Rows per widget | 5,000 | add_rows |
| Rows per add_rows / patches per update_rows / ids per delete_rows | 50 | row tools |
| Select and multi_select options | 30 | Field schema |
| Minted tools | 12 | create_form_tool |
| Command-log entries kept | 500 (older entries compacted; undo window shrinks accordingly) | command log |
| Note markdown | 20,000 chars | NoteConfig |
| Nodes per view | 150 | compose_view / edit_view |
| View tree depth | 8 levels | compose_view / edit_view |
| Steps per `steps` node | 5 | compose_view / edit_view |
| Steps per edit_view call | 50 | edit_view |

Rationale: every limit is far above demo needs but keeps `localStorage` (~5 MB) and
`describe_current_state` payloads bounded.

## 5. `describe_current_state` — canonical example payload

The exact JSON an agent sees mid-way through the health-log demo (this doubles as a fixture in
`tests/fixtures/`):

```json
{
  "ok": true,
  "stateVersion": 41,
  "board": {
    "title": "Diabetes tracker",
    "theme": { "name": "matcha", "mode": "light", "density": "comfortable" },
    "grid": { "cols": 12, "rowHeightPx": 40 },
    "widgetCount": 3
  },
  "widgets": [
    {
      "id": "w_kQ2mX9ab",
      "type": "form",
      "title": "Blood sugar log",
      "position": { "x": 0, "y": 0, "w": 4, "h": 8 },
      "config": { "description": "Log each reading right after you take it.",
                  "submitLabel": "Log reading", "showRecentSubmissions": 3 },
      "fields": [
        { "key": "reading", "label": "Blood sugar (mg/dL)", "type": "number", "required": true },
        { "key": "context", "label": "When taken", "type": "select", "required": true,
          "options": ["fasting", "before meal", "after meal", "bedtime"] },
        { "key": "note", "label": "Note", "type": "text", "required": false }
      ],
      "rowCount": 4,
      "sampleRows": [
        { "_id": "r_8dKw1pQz", "_createdAt": "2026-08-30T14:02:11Z", "_updatedAt": "2026-08-30T14:02:11Z",
          "_createdBy": "agent", "reading": 104, "context": "after meal", "note": "post-lunch walk" },
        { "_id": "r_2mVx7Ttf", "_createdAt": "2026-08-30T08:15:40Z", "_updatedAt": "2026-08-30T08:15:40Z",
          "_createdBy": "human", "reading": 96, "context": "fasting" }
      ],
      "mintedTools": ["log_blood_sugar"],
      "lastModified": { "at": "2026-08-30T14:02:11Z", "by": "agent" }
    },
    {
      "id": "w_pR4nY2cd",
      "type": "chart",
      "title": "Readings over time",
      "position": { "x": 4, "y": 0, "w": 8, "h": 8 },
      "config": { "chartType": "line", "xField": "_createdAt", "yFields": ["reading"],
                  "sourceWidgetId": "w_kQ2mX9ab", "aggregate": "none" },
      "fields": null,
      "rowCount": 4,
      "sampleRows": [],
      "mintedTools": [],
      "lastModified": { "at": "2026-08-30T13:58:02Z", "by": "agent" }
    },
    {
      "id": "w_zT7wA5ef",
      "type": "checklist",
      "title": "Daily routine",
      "position": { "x": 0, "y": 8, "w": 4, "h": 6 },
      "config": { "showCompleted": true, "sortBy": "manual", "showProgress": true },
      "fields": [
        { "key": "text", "label": "Item", "type": "text", "required": true },
        { "key": "done", "label": "Done", "type": "boolean", "required": false },
        { "key": "due", "label": "Due", "type": "date", "required": false },
        { "key": "note", "label": "Note", "type": "text", "required": false }
      ],
      "rowCount": 3,
      "sampleRows": [
        { "_id": "r_5hJq9Mnb", "_createdAt": "2026-08-30T13:55:20Z", "_updatedAt": "2026-08-30T14:10:05Z",
          "_createdBy": "agent", "text": "Morning fasting reading", "done": true }
      ],
      "mintedTools": [],
      "lastModified": { "at": "2026-08-30T14:10:05Z", "by": "human" }
    }
  ],
  "mintedTools": [
    { "toolName": "log_blood_sugar", "widgetId": "w_kQ2mX9ab",
      "description": "Records one blood-glucose reading in the Blood sugar log…",
      "createdAt": "2026-08-30T13:59:31Z" }
  ],
  "recentActivity": [
    { "seq": 41, "at": "2026-08-30T14:10:05Z", "actor": "human",
      "action": "update_rows", "summary": "Checked off \"Morning fasting reading\" in Daily routine" },
    { "seq": 40, "at": "2026-08-30T14:02:11Z", "actor": "agent",
      "action": "log_blood_sugar", "summary": "Logged reading 104 (after meal) via minted tool",
      "rationale": "User asked to log their post-lunch reading." }
  ],
  "humanEditsSinceLastDescribe": 1,
  "humanChangesSinceLastDescribe": [
    { "seq": 41, "at": "2026-08-30T14:10:05Z", "actor": "human",
      "action": "update_rows", "summary": "Checked off \"Morning fasting reading\" in Daily routine",
      "undone": false }
  ]
}
```

Notes that make this shape agent-friendly (deliberate choices):

- `sampleRows` means most conversations never need `read_widget_data` — one call gives full
  situational awareness.
- Charts report the **effective** `rowCount` of their source, so the agent knows the chart has
  data without resolving the reference itself.
- `_createdAt` is a legal `xField` — synthetic meta-fields (`_id`, `_createdAt`, `_updatedAt`)
  are documented in field cross-check errors so the agent discovers them on failure, and
  `_createdAt` is explicitly mentioned in the chart section of `add_widget`'s error details.
- `humanEditsSinceLastDescribe` gives the agent a one-integer answer to "did the human touch
  anything since I last looked?", and `humanChangesSinceLastDescribe` lists exactly those
  edits (newest first) so the agent does not need a second `get_activity_log` call to find out
  what changed.

## 6. Saved format

The board saves to `localStorage` under the key `chameleon-board-v1`.
The key stays the same across format versions; the saved `version` number changes.
The current version is 4, which adds the five new field types, `target` and `multiple` on fields, and the `view` widget type.
Stage 4 adds data node kinds to the view catalog without a new version: older version 4 boards load unchanged.
A view saves its tree and its rows; it never saves a draft.
A saved view whose tree does not have the node shape raises a load issue, like any other broken widget.
A version 3 board loads unchanged and is saved again as version 4.
Boards older than version 3 go through the older converter first.

If a saved board cannot be opened, the app does not lose it.
This covers text that is not JSON, a board whose shape is wrong, and a board from a newer version.
The app copies the saved text to `chameleon-board-v1-backup` and starts on an empty board.
A banner says "Your saved board could not be opened", says the old board was kept in this browser, and gives the link to report it.
The button "Start on the empty board" closes the banner.
The backup stays when the empty board is saved.
