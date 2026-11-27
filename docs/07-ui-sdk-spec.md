# Chameleon on UI SDK - Specification

Status: agreed design, not yet built.
Plan: [08-ui-sdk-migration-plan.md](08-ui-sdk-migration-plan.md).
Terms: [GLOSSARY.md](../GLOSSARY.md).
Main decision: [ADR 0001](adr/0001-chameleon-owns-composition.md).

## 1. Outcome

Today an agent can build only the six built-in widget types: table, kanban, checklist, chart, note, and form.
After this update, an agent can also build a **composed view**: a widget whose content is a tree of view nodes from an approved catalog.
That lets an agent build calendars, trees, multi-step forms, schedules, boards, mind maps, and dashboards with no code change.
Every interactive part on the board is also built on UI SDK, so an agent can see and use it through the **operate tools** `snapshot`, `query`, and `act`.

### Users

- **The agent**: a WebMCP agent in ChatGPT's desktop-app browser or Chrome Canary with the WebMCP flag.
- **The human**: edits the same board by hand, at the same time.

### Success

1. The three current demo prompts (wedding, job search, health log) still work with a live agent.
2. Four new prompts each produce a working result with no code change (see plan section 4).
3. Every change, by either actor and through any tool, appears in the command log and can be undone.

## 2. Ground rules

These rules come from the agreed decisions and apply to every section below.

1. **Same URL, same saved boards.** The update ships to the current live URL. Saved boards convert from format version 3 to version 4 on load.
2. **Additive tool contract.** The 15 existing tools keep their names, input formats, and result formats. Changes only add optional inputs, result keys, enum values in results, and error codes. Section 6.3 lists the one deliberate behavior change.
3. **One write path.** Every change goes through the existing change gate (`src/store/mutate.ts`). The gate writes the command log, the undo patches, and `stateVersion`, and the board is then saved.
4. **Catalog only.** Agents describe UI only with catalog node kinds. No HTML, scripts, or agent code runs on the page.
5. **Screen state is temporary.** Open tabs, the visible calendar month, the current step, and open dialogs are never logged, undone, or saved. Input in a multi-step form is a draft until it is submitted.
6. **Astryx is the look; UI SDK is the behavior.** Astryx components and tokens give every widget its look. UI SDK parts and behaviors give it keyboard, focus, drag, and agent visibility.
7. **UI SDK stays contained.** All `@ui-sdk/*` imports live in one adapter folder, `src/uisdk/`. The project upgrades UI SDK often and on purpose, and each upgrade runs all checks.

## 3. Architecture

```mermaid
flowchart LR
  static[Static tools] --> gate[Change gate]
  view[View tools] --> gate
  minted[Minted tools] --> gate
  operate[Operate tools: snapshot, query, act] --> bridge[UI SDK agent bridge]
  bridge --> controls[UI SDK controls in widgets]
  human[Human input] --> controls
  controls -->|onValueChange with source| gate
  gate --> log[Command log and undo]
  gate --> doc[Board document]
  doc --> persist["localStorage chameleon-board-v1, format 4"]
  doc --> render[Widget renderers]
  render --> controls
  render --> astryx[Astryx look and tokens]
```

- **Static, view, and minted tools** change the board directly through the gate, as today.
- **Operate tools** never change the board directly. They call actions on UI SDK controls. Each control is a controlled component: its `onValueChange` callback turns the request into a gate command. The callback's `source` tells the gate which actor made the change (`"agent"` means the agent; anything else means the human).
- **Renderers** read the board document and draw widgets. Built-in widget types keep their own renderers. Composed views use one tree renderer that maps each node kind to its UI SDK part.
- **Registration**: our own registry (`src/webmcp/registry.ts`) registers the operate tools from UI SDK's `agentTools` definitions. We do not use UI SDK's `registerTools`, because it registers only one schema form. Our registry also handles the older browser versions that expect the schema as text (see `docs/agent-notes.md`).

### UI SDK facts this design relies on

These were checked against ui-sdk.dev on 2026-11-28 for version `0.1.0-beta.19`.

- The agent bridge lists only registered UI SDK components. Astryx-only elements are invisible to it.
- A custom element given to a part's `render` prop must forward its props and ref to its DOM element.
- `allow` can refuse any step. `data-agent-hidden` hides a region from `snapshot` and `query`. `data-agent-confirm` marks a control that needs a person.
- `snapshot` returns at most 100 entries, and then one `more` entry. `query({ within })` returns the items of one list, 50 at a time.
- UI SDK has no table, chart, dashboard, or stepper component.
- UI SDK has no runtime composition format. Composition is Chameleon's own (ADR 0001).

## 4. Data model changes

### 4.1 New field types

Five field types are added to `Field.type`.
They work in every dataset, in `bind_data`, in forms, and in minted tool inputs.
Each type has one validation rule, shared by tools, forms, and minted tools, as today (`validateValue`).

| Type | Accepted value | Coercion | Minted JSON Schema |
|---|---|---|---|
| `time` | `"HH:mm"`, 24-hour | `"9:05"` becomes `"09:05"` | `{"type":"string","pattern":"^([01]\\d\|2[0-3]):[0-5]\\d$"}` |
| `datetime` | ISO 8601 date and time with offset | Date objects; a `yyyy-mm-dd` value gets `T00:00` in local time | `{"type":"string","format":"date-time"}` |
| `multi_select` | array of unique strings, each one of `options` | a single string becomes a one-item array | `{"type":"array","items":{"enum":[...]},"uniqueItems":true}` |
| `color` | `#rrggbb` hex | 3-digit hex expands; case lowers | `{"type":"string","pattern":"^#[0-9a-f]{6}$"}` |
| `reference` | a row id (`r_...`), or an array of row ids when `multiple: true` | none | `{"type":"string"}` or an array of strings |

`multi_select` needs `options`, like `select`.
`reference` needs a `target`: `"self"` for the same dataset, or a widget id.
A `reference` value must name an existing row in its target, or validation fails with `INVALID_ROWS`.
When a referenced row is deleted, references to it are cleared in the same change, so undo restores both.

### 4.2 Field renames (fixes flaw A)

Today `bind_data` cannot tell a rename from a delete plus an add, so a rename removes that column's values (`src/model/migrate.ts:18`).

Each field in `bind_data` may carry an optional `renamedFrom: string`, naming an existing key.
In one change:

1. Row values move from the old key to the new key.
2. Every reference to the old key follows it: the widget's own config, every dependent widget or view node, and the minted tool's input.
3. The minted tool is registered again with the new input, as today.

`renamedFrom` naming a key that does not exist fails with `FIELD_NOT_FOUND`.

### 4.3 Dependents (fixes flaw B)

Today `bind_data` checks only the widget's own config.
A chart that reads a form's data through `sourceWidgetId` breaks silently, then shows "No data yet. Add rows" while rows exist (`src/widgets/ChartWidget.tsx:75`).

One board-wide function, `findDependents(board, widgetId, fieldKeys?)`, lists every widget and view node that uses a widget's dataset or specific fields.
These changes run it first:

| Change | Refused when |
|---|---|
| `bind_data` removes a field, or changes its type in a way that breaks a use | a dependent uses that field |
| `update_widget` changes config | a dependent of this widget would lose a field it uses |
| `remove_widget` | any other widget or node reads this widget's dataset |
| `edit_view` `remove` or `update` on a node | another node depends on it (for example, a `submit` whose inputs are removed) |

A refused change fails with the new error `FIELD_IN_USE`.
`details.dependents` lists each one as `{ widgetId, widgetTitle, nodeId?, uses: string[] }`.
Hint: "Another widget or view node uses this. Update or remove the dependents listed in details first, or use renamedFrom to rename a field."

Renames never fail this check, because references follow them (4.2).

Every empty state tells the true cause.
The chart's "No data yet" message appears only when the dataset has no rows.
A missing field shows "This chart uses field X, which no longer exists."

### 4.4 Composed view widget

A composed view is a widget with `type: 'view'`.
It owns one dataset (fields and rows, with the same rules and limits as other widgets).
Its nodes may also read other widgets' datasets, but never change them.

```ts
type ViewWidget = WidgetBase & {
  type: 'view'
  config: {
    tree: ViewNode
    description?: string          // up to 300 chars, shown under the title
  }
  dataset: DataSet                // fields may be empty
}

type ViewNode = {
  id: string                      // "n_" + nanoid(8), stable for the node's life
  kind: NodeKind                  // one of the catalog kinds in section 5
  props: Record<string, unknown>  // validated against that kind's schema
  children?: ViewNode[]           // only for kinds that take children
}
```

**Data source.** Every data node reads its own view's dataset unless it sets `source: <widgetId>`.
A node with a `source` is read-only: its controls cannot add, edit, or delete rows.

**Drafts.** Input nodes write to a draft, not to rows.
A draft belongs to the nearest ancestor that contains a `submit`: a `steps` node, a `dialog` or `drawer` node, or the view root.
`submit` turns the draft into one row through the gate (`add_rows`), then clears the draft.
In a row-editing `dialog` or `drawer`, `submit` saves the draft to that row (`update_rows`).

### 4.5 Limits

These are added to `src/model/limits.ts`.

| Limit | Value |
|---|---|
| Nodes per view | 150 |
| Tree depth | 8 |
| Steps per `steps` node | 5 |
| Operations per `edit_view` call | 50 |
| Views per board | count toward the existing 24-widget limit |

Datasets keep the current limits: 20 fields, 5,000 rows, and 30 select options.

### 4.6 Saved format version 4

The saved key stays `chameleon-board-v1`. The format version moves from 3 to 4.
Version 4 adds the `view` widget type and the five field types.
Conversion from version 3 keeps every widget, row, minted tool, and log entry unchanged.
If conversion fails, the app keeps the raw saved data under a backup key, shows a clear message, and offers an empty board.
The message says the old board was kept and tells the human how to report it.

## 5. Catalog

`describe_catalog` returns this catalog with each kind's exact props schema, allowed children, field types it binds, and one example.
The tables give the main props only.

### 5.1 Layout

| Kind | UI SDK part | Main props | Children |
|---|---|---|---|
| `stack` | none (Astryx `VStack`/`HStack`) | `direction`, `gap` | any |
| `grid` | none (Astryx grid) | `columns` 1-4 | any |
| `section` | none | `title`, `description` | any |
| `tabs` | Tabs | `labels` per child | 2-12 children |
| `accordion` | Accordion, Collapsible | `labels` per child, `multiple` | 1-12 children |
| `steps` | custom primitive (`definePrimitive`), with `reveals: true` | `labels` per child | 2-5 children; last step holds a `submit` |
| `split` | Resizable | `direction`, `sizes` | 2-3 children |
| `scroll` | Scroll Area | `maxHeight` in grid rows | one child |
| `toolbar` | Toolbar | none | buttons and inputs |
| `separator` | Separator | `orientation` | none |

Split sizes and the visible tab or step are screen state, so they are not saved.

### 5.2 Show data

| Kind | UI SDK part | Binds | Controls write |
|---|---|---|---|
| `text` | none | `markdown` prop | nothing |
| `stat` | none | `field`, `aggregate` (count, sum, avg, min, max), `label` | nothing |
| `meter` | Meter, Progress | `field`, `aggregate`, `min`, `max` | nothing |
| `list` | Listbox, `fuzzyScore` search | `titleField`, `detailFields`, `search` | row actions |
| `grid_table` | `createGridFocus`, `createCellRange`, `createInlineEdit`, `createVirtualizer`, `cellsToText`/`textToCells` | `columns`, `editable`, `sort` | `update_rows` on cell edit and paste |
| `tree` | Tree, `createTreeReorder` | `titleField`, `parentField` (reference to self), `checkField` (boolean) | `update_rows` on drag-to-nest and check |
| `calendar` | Calendar | `dateField` (date or datetime), `titleField` | `update_rows` on move to another date |
| `schedule` | `createSpans`, `stackSpans` | `startField`, `endField` (datetime), `trackField` (select), `range` (day or week) | `update_rows` on drag to move or resize |
| `timeline` | Timeline | `dateField`, `titleField`, `detailFields` | nothing |
| `gantt` | Waterfall (adapted: dates converted to milliseconds) | `titleField`, `startField`, `endField`, `parentField` | nothing in the first version |
| `lanes` | `createTransfer` | `groupByField` (select), `titleField`, `detailFields` | `update_rows` on drag between lanes |
| `chart` | Recharts, `createRovingFocus` | same options as the chart widget | nothing |
| `canvas` | `createViewport`, `createMove`, `createConnect` | `titleField`, `xField`, `yField` (number), `linksField` (reference to self, multiple) | `update_rows` on move and connect |
| `avatar` | Avatar | `nameField`, `imageField` (url) | nothing |

Pan, zoom, scroll position, and the visible month or week are screen state.

### 5.3 Inputs

Each input binds one field of the view's own dataset through `field`.
The input's kind must fit the field's type, or the tree is refused with `INVALID_CONFIG`.

| Kind | UI SDK part | Field types |
|---|---|---|
| `text_input` | Input | text, url |
| `textarea` | Textarea | text |
| `number_input` | Number Input | number |
| `slider` | Slider | number (`min`, `max`, `step` required) |
| `rating` | Rating | number (`max` 3-10) |
| `switch` | Switch | boolean |
| `checkbox` | Checkbox | boolean |
| `toggle` | Toggle | boolean |
| `radio` | Radio | select |
| `segmented` | Segmented Control | select with up to 5 options |
| `select` | Select (`multiple` for multi_select) | select, multi_select |
| `combobox` | Combobox | select, multi_select, reference |
| `autocomplete` | Autocomplete | text, suggesting values already in the dataset |
| `date` | Date Picker | date |
| `time` | Time Input | time |
| `datetime` | Date Picker plus Time Input | datetime |
| `color` | Color Picker (`format="hex"`) | color |
| `mention_text` | Textarea plus Trigger Menu on `@` | one text field plus one reference field (multiple) |

### 5.4 Actions and overlays

| Kind | UI SDK part | Behavior | Writes |
|---|---|---|---|
| `submit` | Button | turns the draft into a row, or saves the edited row | `add_rows` or `update_rows` |
| `row_menu` | Menu | `actions`: edit, duplicate, delete | `add_rows` (duplicate), `delete_rows` |
| `confirm` | Alert Dialog | wraps every delete automatically; also usable for other actions | none itself |
| `dialog` | Dialog | `mode`: new_row, edit_row, or view_row; children are inputs | through its `submit` |
| `drawer` | Drawer | same modes as `dialog` | through its `submit` |
| `popover` | Popover | shows a row's fields beside it | nothing |
| `hover_card` | Hover Card | previews a url field's link | nothing |
| `tooltip` | Tooltip | `text` | nothing |
| `command` | Command | searches rows of the view and its sources, then opens or scrolls to a row | nothing |
| `toast` | Toast | `message` shown after a `submit` succeeds | nothing |
| `swipe_actions` | `createSwipeActions` | phone swipe on `list` rows: edit or delete | `delete_rows` |
| `pagination` | Pagination | `pageSize` for a `list` or `grid_table` | nothing |

Left out on purpose:

- `password` and `otp`: a board in browser storage must not hold secrets.
- `file_input`, `image_cropper`, and `carousel`: browser storage is about 5 MB.
- `menubar` and `navigation_menu`: they belong to app controls, not widget content.
- `preferences`: `set_theme` already covers it.

## 6. Tools

After this update the page registers 22 tools on load: the 15 current tools, 4 view tools, and 3 operate tools.
Minted tools come on top, up to 12.
The new names and the `chameleon_` prefix are added to the reserved list for minted tools.

All new mutating tools take optional `rationale` and `expectedStateVersion`, like the current ones, and return the same result envelope.

### 6.1 View tools

#### `compose_view` (mutate)

> **Description:** Creates a composed view: a widget built from catalog nodes, for anything the six built-in types do not cover, such as a calendar, a tree, a multi-step form, a schedule, or a dashboard. Call describe_catalog first for node kinds and their props. Pass fields for the view's own data, and a tree. Nodes can read other widgets' data with source, but only change their own view's rows. Returns the widget id and every node id.

```ts
const ComposeViewInput = z.object({
  title: z.string().min(1).max(80),
  description: z.string().max(300).optional(),
  fields: z.array(Field).max(20).optional(),
  tree: ViewNodeInput,              // node ids optional; the app assigns missing ids
  position: Position.optional(),
  rationale: Rationale,
  expectedStateVersion: ExpectedStateVersion,
})
```

**Returns**: `{ ok, stateVersion, widgetId, position, nodeIds: Record<path, nodeId>, outline }`.
**Errors**: `INVALID_CONFIG` (with `details.path`, such as `tree.children[2].props.dateField`, and the expected schema for that kind), `FIELD_NOT_FOUND`, `WIDGET_NOT_FOUND` (a `source` that does not exist), `LIMIT_EXCEEDED`.

#### `edit_view` (mutate)

> **Description:** Changes a composed view's tree with a list of steps, applied together: all steps succeed or none apply. Each step names a node id from compose_view or read_view. Steps: insert (a new node or subtree under a parent), update (merge props), move (to a new parent or position), remove (a node and its children). One call is one activity log entry and one undo step.

```ts
const EditViewInput = z.object({
  widgetId: WidgetId,
  steps: z.array(z.discriminatedUnion('op', [
    z.object({ op: z.literal('insert'), parentId: NodeId, index: z.number().int().min(0).optional(), node: ViewNodeInput }),
    z.object({ op: z.literal('update'), nodeId: NodeId, props: z.record(z.string(), z.unknown()) }),
    z.object({ op: z.literal('move'), nodeId: NodeId, parentId: NodeId, index: z.number().int().min(0).optional() }),
    z.object({ op: z.literal('remove'), nodeId: NodeId }),
  ])).min(1).max(50),
  rationale: Rationale,
  expectedStateVersion: ExpectedStateVersion,
})
```

Each step is small and has an exact schema, so the agent does not need to guess a large loose config.
This addresses the root cause of invalid trees.
The whole result is still validated as a last check.

**Returns**: `{ ok, stateVersion, widgetId, insertedNodeIds: string[], outline }`.
**Errors**: `WIDGET_NOT_FOUND`, `WRONG_WIDGET_TYPE` (not a view), `NODE_NOT_FOUND` (new; `details.step` and `details.nodeId`), `INVALID_CONFIG` (with `details.step` and `details.path`), `FIELD_IN_USE`, `LIMIT_EXCEEDED`.

#### `read_view` (read)

> **Description:** Returns one composed view's full tree with node ids and props, its fields, its row count, and the other widgets it reads. Use before edit_view when you need node ids, or to check what the human sees.

**Returns**: `{ ok, stateVersion, widgetId, title, description, fields, rowCount, tree, reads: Array<{ widgetId, title }> }`.
**Errors**: `WIDGET_NOT_FOUND`, `WRONG_WIDGET_TYPE`.

#### `describe_catalog` (read)

> **Description:** Lists every node kind a composed view may use, grouped as layout, show data, inputs, and actions. For each kind: what it is for, its props schema, which children it allows, which field types it binds, and one example node. Call once before compose_view.

Input: `{ kinds?: NodeKind[] }` to return only some kinds.
**Returns**: `{ ok, stateVersion, catalogVersion, groups: Array<{ group, kinds: Array<{ kind, purpose, props, children, binds, example }> }> }`.

### 6.2 Operate tools

`snapshot`, `query`, and `act` come from UI SDK's `agentTools`, registered through our registry.
Their descriptions get one added sentence: "Call describe_current_state first. Use this to use controls inside widgets; use the static and view tools to create or restructure widgets."

`act` gets two optional inputs added to UI SDK's schema: `rationale` and `expectedStateVersion`.
A stale `expectedStateVersion` returns `STALE_STATE` before any step runs.

**What the agent can see.**

- App controls are inside `data-agent-hidden`: the header (board title, Rename board, tool count, Add widget, Undo last change, Reset canvas) and the activity footer (activity drawer, state version).
- Widget delete buttons and row delete actions carry `data-agent-confirm`.
- `allow` refuses every step that carries `confirm`. The result tells the agent to ask the human, or to use `remove_widget` or `delete_rows`, which are undoable.
- A board can pass the 100-entry snapshot limit. Each widget root is a named section, so the agent can narrow `query` with `within` to one widget.

**How `act` changes reach the log.**

1. The registry wrapper opens a group before the first step.
2. Each control's `onValueChange` with `source: "agent"` calls the gate with actor `agent` and marks the change `viaAct`. Only changes marked `viaAct` join the group.
3. The wrapper closes the group after the last step, or at the first failure.
4. The group is one command-log entry and one undo step.
5. Its `action` is the underlying command (`update_rows`, `add_rows`, `delete_rows`), or `act` if several kinds ran. Its summary ends with "(via act)", for example "Checked off 'Book venue' in Venue checklist (via act)".
6. Steps that ran before a failure stay applied. The `act` result lists them, and one `undo` reverts them all.
7. Any other change while the group is open (a human edit, a static or minted tool, an undo) first closes the steps so far into their own entry, then logs normally. Later steps of the same call start a new entry. In this rare case one `act` call becomes several entries, and the `act` result adds a `note` that says so. Undo order then stays true: each undo step rewinds only changes made after it.

Screen-state steps, such as opening a tab or moving to the next step, change nothing in the gate and add no log entry.

### 6.3 Changes to the current 15 tools

| Tool | Change |
|---|---|
| `describe_current_state` | Widgets of type `view` appear with `config: { description }` and an added `view` key: `{ nodeCount, kinds, fieldsUsed, reads }`. The result adds `operate: { tools: ["snapshot","query","act"], note }`. |
| `add_widget` | Unchanged enum. `type: "view"` fails with `INVALID_INPUT`, and the hint names `compose_view`. |
| `update_widget` | Accepts view widgets for title, `description`, and position. A `tree` key is refused with a hint to use `edit_view`. Runs the dependents check. |
| `bind_data` | Accepts view widgets. Adds `renamedFrom` per field. Accepts the five new field types. Runs the dependents check. |
| `add_rows`, `update_rows`, `delete_rows`, `read_widget_data` | Accept view widgets. Validate the new field types. `delete_rows` clears references to deleted rows. |
| `create_form_tool` | Also accepts a view that contains a `submit` which creates rows. The minted input comes from the view's dataset fields. One call adds one row, like a submit. |
| `remove_widget` | **Behavior change:** refused with `FIELD_IN_USE` when other widgets or nodes read this widget's data. Today the chart is left empty instead. This is deliberate, because it fixes flaw B. |
| `get_activity_log`, `set_layout`, `set_theme`, `remove_minted_tool`, `undo` | Unchanged. They work on views like any widget. |

### 6.4 New error codes

| Code | Fixed hint |
|---|---|
| `FIELD_IN_USE` | "Another widget or view node uses this. Update or remove the dependents listed in details first, or use renamedFrom to rename a field." |
| `NODE_NOT_FOUND` | "No node in this view has this id. Call read_view and use a node id from its tree." |

## 7. Built-in widget types on UI SDK

The six types keep their models, configs, and tool behavior.
Their interactive parts are rebuilt on UI SDK so the operate tools can see and use them.

| Type | UI SDK parts | What the agent can do through `act` |
|---|---|---|
| checklist | Checkbox, `createInlineEdit` | check, uncheck, rename an item |
| form | Field, Input, Number Input, Select, Switch, Date Picker, Button | fill fields, submit |
| kanban | `createTransfer` | move a card to another column |
| table | `createGridFocus`, `createInlineEdit`, `createCellRange` | edit a cell, paste a block |
| note | `createInlineEdit` | replace the text |
| chart | `createRovingFocus` | read points (no edits) |

## 8. Human editing

- The human can move, resize, rename, and delete a composed view, and can use all its controls.
- The human cannot change a view's tree by hand. The view shows "Built by the agent. Ask the agent to change its layout."
- The Add widget menu does not offer composed views.
- When the human deletes a widget that others read, the app lists the dependents and asks for confirmation in the page. If the human confirms, each dependent shows "Source widget was removed." This matches how `remove_widget` reports dependents, but leaves the final choice with the human.
- Undo works for every human change, as today.

## 9. Phone screens

On screens narrower than 700 pixels, the board stacks into one column and widget drag and resize turn off, as today.
Composed views follow the same rule.
Drag-based nodes (`schedule`, `lanes`, `tree`, `canvas`) still work by touch and keyboard through UI SDK.
`swipe_actions` is the phone form of row actions.

## 10. Known risks and unknowns

| Item | Effect | How the plan handles it |
|---|---|---|
| Astryx ref forwarding is not verified | Astryx parts may not work as a UI SDK part's `render` element | Stage 0 tests it; fallback is UI SDK parts styled with Astryx tokens |
| UI SDK is a young beta | APIs may change between releases | All imports in `src/uisdk/`; every upgrade runs all checks |
| UI SDK issue #1118 | `act` may report "didn't take" for controls that unmount after a change | Stage 0 checks the round trip through the store |
| Refs can swap between look-alike items after a reorder | An agent may act on the wrong row | Labels include the row title; tests cover reorder then act |
| Snapshot limit of 100 entries | Large boards are cut off | Widget roots are named sections; `describe_current_state` stays the first call |
| WebMCP support differs by browser | Tools may not register | Our registry keeps its current schema fallback |
