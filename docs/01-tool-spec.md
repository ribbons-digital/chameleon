# Chameleon — WebMCP Tool Specification

This is the contract between Chameleon and any browser-integrated agent. **The agent is the
customer of this document**: every name, description, and error message below is written to be
read by a model at tool-selection time, not by a human at code-review time.

## 0. Platform decisions (stated, not optional)

These reflect the WebMCP spec as of the **April 23, 2026 W3C Community Group Draft** and the
March 2026 breaking change:

1. **Entry point**: the canonical API is `document.modelContext`; `navigator.modelContext` is a
   deprecated alias (Chromium 150+). We feature-detect both and use whichever exists:

   ```ts
   export function getModelContext(): ModelContext | undefined {
     return (document as any).modelContext ?? (navigator as any).modelContext;
   }
   ```

2. **No `provideContext` / `clearContext`** — removed from the spec in March 2026 (PR #132).
   We only ever call `registerTool()`.
3. **Registration lifetime is owned by an `AbortSignal`.** `unregisterTool()` is not in the
   current types. Every registration in Chameleon is created with its own `AbortController`;
   "unregister" means `controller.abort()`. Where an implementation still exposes
   `unregisterTool(name)`, our registry calls it as a fallback after aborting (harmless if absent).
4. **Types**: `@mcp-b/webmcp-types` (dev dependency, declarations only), activated via
   `"types": ["@mcp-b/webmcp-types"]` in `tsconfig.json`.
5. **One schema, two consumers**: every tool's input schema is authored **once in Zod 4** and
   converted to JSON Schema with Zod's native `z.toJSONSchema(schema, { target: 'draft-7' })`.
   *Stated deviation from the brief*: `zod-to-json-schema` is unnecessary on Zod 4 — the native
   converter serves the same "one schema for runtime validation and WebMCP inputSchema" goal
   with one fewer dependency. If anything forces a Zod 3 pin, swap in `zod-to-json-schema` with
   `{ target: 'jsonSchema7', $refStrategy: 'none' }`; the registry API doesn't change.
   We always generate **inline schemas (no `$ref`)** — agent runtimes and the Chrome inspector
   handle inline schemas more reliably.
6. **Every tool validates its input with the same Zod schema at execute time.** The spec says
   the browser validates against `inputSchema`, but we do not trust that across
   ChatGPT's browser, Canary, and polyfills. Validation failures return `INVALID_INPUT` with
   Zod's flattened issues — never a thrown exception.

## 1. Result envelope (all tools)

Tools **never throw**. Every tool returns MCP-style content whose single text block is a JSON
string in one of two shapes:

```ts
// success
{ ok: true, stateVersion: number, ...toolSpecificPayload }

// failure
{ ok: false, stateVersion: number,
  error: { code: ErrorCode, message: string, hint: string, details?: unknown } }
```

- `stateVersion` is a monotonically increasing integer bumped on every board mutation (human or
  agent), including Reset. Every static mutation accepts optional `expectedStateVersion`; a
  mismatch returns `STALE_STATE` before its handler runs, so stale assumptions cannot overwrite
  newer human or agent work.
- `hint` is an **instruction to the agent**, e.g. `"Call describe_current_state to list valid
  widget ids."` Every error code has a fixed hint (table in §5).

Registry wrapper (uniform for all tools):

```ts
function makeTool<I>(def: {
  name: string; description: string; input: z.ZodType<I>;
  handler: (input: I) => ToolOk | ToolErr;
}): RegisterableTool {
  return {
    name: def.name,
    description: def.description,
    inputSchema: z.toJSONSchema(def.input, { target: 'draft-7' }),
    async execute(raw) {
      const parsed = def.input.safeParse(raw);
      const result = parsed.success
        ? safeRun(() => def.handler(parsed.data))
        : err('INVALID_INPUT', formatZodIssues(parsed.error));
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    },
  };
}
```

## 2. Naming and description conventions

- Static tool names: `snake_case`, verb-first for mutations, noun-first reads are prefixed
  `describe_`/`read_`/`get_`.
- Descriptions follow a fixed template so the agent can pattern-match:
  **what it does → when to use it → what it returns → pitfalls.** Target 40–90 words. Name
  concrete field/enum values in prose (models weight descriptions over schemas).
- Every mutating tool takes an optional `rationale: string` (≤300 chars). It is stored in the
  command log and surfaced in `get_activity_log` and the on-screen activity drawer. **This is the
  `explain_layout` requirement, redesigned**: instead of a separate write-only tool the agent
  explains itself inline on every mutation, and reads the accumulated rationale log back via
  `get_activity_log`. (Decision: a standalone `explain_layout` tool would be a second write path
  that agents forget to call; a parameter on the mutation itself gets filled in reliably.)

## 3. Static tool catalog (15 tools)

Shared Zod fragments (see `docs/02-widget-grammar.md` for `Field`, per-type configs, limits):

```ts
const WidgetId  = z.string().regex(/^w_[a-zA-Z0-9_-]{6,}$/)
  .describe('A widget id as returned by add_widget or describe_current_state, e.g. "w_x8Kd2q".');
const Rationale = z.string().max(300).optional()
  .describe('One sentence explaining why you are making this change. Shown to the human in the activity log.');
const ExpectedStateVersion = z.number().int().min(0).optional()
  .describe('The stateVersion from your latest describe_current_state call. STALE_STATE leaves the board unchanged.');
const Position  = z.object({
  x: z.number().int().min(0).max(11), y: z.number().int().min(0),
  w: z.number().int().min(2).max(12), h: z.number().int().min(2).max(20),
}).describe('Grid placement on a 12-column grid. One row unit is ~40px. Omit to auto-place below existing widgets.');
```

Every static mutation input below also includes `expectedStateVersion` and `rationale`. They are
shown once here rather than repeated in every snippet. Minted tools are append-only submissions;
their input remains exactly the form-derived fields.

---

### 3.1 `describe_current_state` (read)

> **Description (verbatim, agent-facing):** Returns the full ground-truth snapshot of the board:
> title, theme, every widget (id, type, title, grid position, config, data field schema, row
> count, up to 3 sample rows), all dynamically minted tools, the last 10 activity-log entries
> including edits the human made by hand, and the current stateVersion. Call this before your
> first mutation and again whenever a tool reports a stale or missing id. This is the only tool
> that shows you what the human has changed.

```ts
const DescribeInput = z.object({
  include_sample_rows: z.boolean().default(true)
    .describe('Set false to omit sample rows for a smaller response.'),
});
```

**Returns** (exact shape — this is the spec for `snapshot.ts`):

```ts
{
  ok: true, stateVersion: number,
  board: {
    title: string,
    theme: { name: 'neutral'|'butter'|'chocolate'|'matcha'|'stone'|'gothic'|'y2k',
             mode: 'light'|'dark', density: 'comfortable'|'compact' },
    grid: { cols: 12, rowHeightPx: 40 },
    widgetCount: number,
  },
  widgets: Array<{
    id: string, type: 'table'|'kanban'|'checklist'|'chart'|'note'|'form'|'view',
    title: string,
    position: { x: number, y: number, w: number, h: number },
    config: object,                    // full per-type config, see widget grammar spec;
                                       // a view reports only its description (read_view returns its tree)
    fields: Field[] | null,           // null for note; checklist reports its fixed schema
    rowCount: number,
    sampleRows: Row[],                // ≤3, omitted when include_sample_rows=false
    mintedTools: string[],            // tool names bound to this widget (forms and views)
    lastModified: { at: string /*ISO*/, by: 'human'|'agent' },
    view?: { nodeCount: number, kinds: string[], fieldsUsed: string[], reads: string[] },
                                      // composed views only: an outline of the tree
  }>,
  mintedTools: Array<{ toolName: string, widgetId: string, description: string, createdAt: string }>,
  recentActivity: Array<{ seq: number, at: string, actor: 'human'|'agent',
                          action: string, summary: string, rationale?: string }>,  // last 10
  humanEditsSinceLastDescribe: number,   // resets to 0 on each call — cheap "what changed" signal
  humanChangesSinceLastDescribe: Array<{ seq, at, actor: 'human', action, summary, undone }>,
                                          // the hand edits behind that count, newest first
                                          // (drags, cell edits, deletes, undo); empty after each call
  operate: { tools: ['snapshot', 'query', 'act'], note: string },
                                          // how to use controls inside widgets (section 3A)
}
```

The `operate.note` says: "snapshot, query, and act use the controls inside widgets, as a person would: fill fields, check items, move cards, press buttons. Read action names from snapshot or query before act. Use the static and view tools to create or restructure widgets."

**Errors**: none beyond `INVALID_INPUT` (read-only, always succeeds on a valid board).

---

### 3.2 `read_widget_data` (read)

> **Description:** Returns rows of one widget's dataset with pagination. Use when you need more
> than the 3 sample rows from describe_current_state — for example to compute a summary, find a
> row id to update, or check what the human typed. Rows include their row id (`_id`) and
> `_createdAt`/`_updatedAt` timestamps. Note widgets have no dataset.

```ts
const ReadWidgetDataInput = z.object({
  widgetId: WidgetId,
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
});
```

**Returns**: `{ ok, stateVersion, widgetId, fields: Field[], total: number, rows: Row[] }`
**Errors**: `WIDGET_NOT_FOUND`, `WRONG_WIDGET_TYPE` (note widgets).

---

### 3.3 `get_activity_log` (read)

> **Description:** Returns the board's command log, newest first — every mutation made by you or
> by the human dragging, editing, or deleting things by hand. Each entry has an actor
> ('human'|'agent'), an action name, a human-readable summary, and the rationale the agent gave.
> Use it to answer "what did the human change?" or to review your own recent edits before
> reorganizing.

```ts
const GetActivityLogInput = z.object({
  limit: z.number().int().min(1).max(100).default(20),
  actor: z.enum(['human', 'agent']).optional()
    .describe('Filter to only human edits or only agent edits.'),
  since_seq: z.number().int().min(0).optional()
    .describe('Only entries with seq greater than this value.'),
});
```

**Returns**: `{ ok, stateVersion, entries: ActivityEntry[] }` (same entry shape as
`recentActivity` above, plus `undone: boolean`).

---

### 3.4 `add_widget` (mutate)

> **Description:** Creates one widget on the board and returns its id. type is one of: table
> (spreadsheet-like records), kanban (cards grouped by a select field), checklist (todo items
> with optional due dates), chart (line/bar/area/pie over a dataset), note (markdown text), form
> (input fields the human fills in — and the only widget that can mint a new tool via
> create_form_tool). For table, kanban, chart and form you should usually call bind_data next to
> define fields, unless you pass `fields` here. Omit position to auto-place. Prefer several small
> focused widgets over one giant one.

`add_widget` does not make composed views.
Type `view` fails with `INVALID_INPUT` and the hint "Use compose_view to build a composed view from catalog nodes. Call describe_catalog first for the node kinds."

```ts
const AddWidgetInput = z.object({
  type: z.enum(['table', 'kanban', 'checklist', 'chart', 'note', 'form']),
  title: z.string().min(1).max(80),
  config: WidgetConfigByType.optional()
    .describe('Type-specific config. If omitted, sensible defaults are used. See each type\'s schema.'),
  fields: z.array(Field).max(20).optional()
    .describe('Optional shortcut: define the data schema at creation time instead of calling bind_data.'),
  position: Position.optional(),
  rationale: Rationale,
});
```

`WidgetConfigByType` is the discriminated-union-free variant: config is validated **against the
schema selected by `type`** inside the handler (keeps the published JSON Schema simple — a
`type` enum plus a permissive `config` object whose per-type shape is documented in each type's
prose; the handler re-validates strictly). Decision: agents fill discriminated unions
unreliably; prose + handler validation is more robust and errors carry the exact per-type schema
in `details`.

**Returns**: `{ ok, stateVersion, widgetId, position }` (final position after auto-placement).
**Errors**: `INVALID_CONFIG` (per-type validation failed; `details` = expected schema),
`LIMIT_EXCEEDED` (board max 24 widgets), `FIELD_NOT_FOUND` (config references a field key not in
`fields`), `WIDGET_NOT_FOUND` (a reference field's `target` names a widget that does not exist).
A reference `target` must name a widget that has a dataset; otherwise the call fails with `INVALID_CONFIG`.

**Generated JSON Schema** (representative example — the other tools compile mechanically the
same way):

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "type": { "type": "string", "enum": ["table","kanban","checklist","chart","note","form"] },
    "title": { "type": "string", "minLength": 1, "maxLength": 80 },
    "config": { "type": "object",
      "description": "Type-specific config. If omitted, sensible defaults are used. See each type's schema." },
    "fields": { "type": "array", "maxItems": 20, "items": { /* Field schema, inlined */ },
      "description": "Optional shortcut: define the data schema at creation time instead of calling bind_data." },
    "position": { "type": "object",
      "description": "Grid placement on a 12-column grid. One row unit is ~40px. Omit to auto-place below existing widgets.",
      "properties": {
        "x": { "type": "integer", "minimum": 0, "maximum": 11 },
        "y": { "type": "integer", "minimum": 0 },
        "w": { "type": "integer", "minimum": 2, "maximum": 12 },
        "h": { "type": "integer", "minimum": 2, "maximum": 20 } },
      "required": ["x","y","w","h"], "additionalProperties": false },
    "rationale": { "type": "string", "maxLength": 300,
      "description": "One sentence explaining why you are making this change. Shown to the human in the activity log." }
  },
  "required": ["type","title"],
  "additionalProperties": false
}
```

---

### 3.5 `update_widget` (mutate)

> **Description:** Updates a widget's title, config, and/or position. Only the keys you pass
> change; config is deep-merged per key (pass a key with null to clear it). Does not touch data
> rows — use the row tools for that — and does not change the field schema — use bind_data. If
> the widget is a form with a minted tool, changing config does not affect the minted tool.

```ts
const UpdateWidgetInput = z.object({
  widgetId: WidgetId,
  title: z.string().min(1).max(80).optional(),
  config: z.record(z.string(), z.unknown()).optional()
    .describe('Partial config patch, validated against the widget\'s type schema after merge.'),
  position: Position.optional(),
  rationale: Rationale,
});
```

**Returns**: `{ ok, stateVersion, widgetId, position? }`; when position was requested, the returned
position is the collision-resolved value persisted for that widget.
**Errors**: `WIDGET_NOT_FOUND`, `INVALID_CONFIG`, `NO_CHANGES` (nothing passed), `FIELD_IN_USE`.
A chart with `sourceWidgetId` is checked against its source's fields, because those are the fields it draws.
`FIELD_IN_USE` guards a config change that would break a dependent.
For a composed view, config has only `description`.
A config with `tree` fails with `INVALID_CONFIG` and a hint to use `edit_view` or `read_view`.

---

### 3.6 `remove_widget` (mutate)

> **Description:** Deletes a widget and its data. Any minted tool owned by a form is removed from
> the registry and persistence. Refused with FIELD_IN_USE while another widget reads this one (a
> chart with sourceWidgetId, or a reference field that targets it): update or remove those
> dependents first. Use this only when the whole widget should go; use delete_rows to keep its
> schema. Undo restores the widget, rows, and minted tools.

```ts
const RemoveWidgetInput = z.object({ widgetId: WidgetId, rationale: Rationale });
```

**Returns**: `{ ok, stateVersion, removedWidgetId, unregisteredTools: string[] }`
**Errors**: `WIDGET_NOT_FOUND`, `FIELD_IN_USE`.

Behavior change (Stage 1): earlier versions removed the widget and left dependent charts in an empty state.
The agent now gets `FIELD_IN_USE` with `details.dependents`, and nothing changes.
Each dependent is `{ widgetId, widgetTitle, uses }`; `uses` lists the field keys it reads (`_id` for a reference field).
A reference field that targets its own widget (`target: "self"`) does not block removal.
The human can still delete such a widget from the page after a confirmation; see `02-widget-grammar.md` section 2.

---

### 3.7 `bind_data` (mutate)

> **Description:** Defines or replaces fields for a table, kanban, chart, form, or composed view; it never
> inserts rows. To rename a field, give the new key with renamedFrom set to the old key: values
> move, and charts, config, and the minted tool follow. Without renamedFrom, a missing key is a
> removed field and its values drop. Removing a field, or changing its type, that another widget
> or a view node uses fails with FIELD_IN_USE. Invalid values clear. Form minted tools re-register with the new
> schema; call create_form_tool if none exists. Otherwise call add_rows next because "No rows
> yet" is unfinished. The checklist and note widgets reject this tool. Fields use snake_case keys
> and text|number|date|select|boolean|url|time|datetime|multi_select|color|reference types;
> select and multi_select need options; reference needs target.

```ts
const BindDataInput = z.object({
  widgetId: WidgetId,
  fields: z.array(Field.extend({
    renamedFrom: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).optional(),
  })).min(1).max(20),
  rationale: Rationale,
});
```

**Rename (`renamedFrom`).**
A field with `renamedFrom: "reading"` and `key: "glucose"` renames `reading` to `glucose` in one change.
Row values move to the new key and are then re-checked against the new type.
The widget's own config follows (table `columnOrder` and `sort`, kanban `groupByField` and `cardFields`, chart `xField` and `yFields`).
Every chart whose `sourceWidgetId` is this widget follows too.
A minted form tool re-registers with the new key, so the old key is now rejected as `INVALID_INPUT`.
Two fields may swap keys in one call.
One undo reverts the whole rename.
`renamedFrom` must name a current key (`FIELD_NOT_FOUND`), may appear once per old key, and the old key may not also be kept (`INVALID_CONFIG`).

**Dependents.**
Before it changes anything, bind_data finds the widgets that read this one.
If the new fields remove a field a dependent uses, or change its type so the dependent can no longer use it, the call fails with `FIELD_IN_USE`.
A chart's y fields must stay `number` unless its `aggregate` is `count`.
A dependent that was already broken before this call does not block it.
A composed view's own nodes are dependents too.
An input whose field is removed or no longer fits its kind blocks the call, and so does a submit that would lose the input for a required field.
`details.dependents` then names each `nodeId`.
A rename moves every input in the view to the new key.

**Returns**: `{ ok, stateVersion, widgetId, fields, migratedRowCount, remintedTool?: string,
renamed?: { from, to }[], followedBy?: string[] }`.
`renamed` and `followedBy` (ids of the charts that followed a rename) appear only when a rename happened.
The activity log summary ends with ` (renamed reading to glucose)`.
**Errors**: `WIDGET_NOT_FOUND` (also: a reference `target` names a missing widget), `WRONG_WIDGET_TYPE`,
`INVALID_CONFIG` (duplicate keys, select or multi_select without options, reference without
`target`, a reference target without a dataset, config references (e.g. kanban `groupByField`)
that the new schema breaks; `details` names the broken reference), `FIELD_NOT_FOUND`
(`renamedFrom` names no current key), `FIELD_IN_USE` (`details.dependents`, as in §3.6).

**Generated JSON Schema** (second representative example — note how `Field` inlines):

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "widgetId": { "type": "string", "pattern": "^w_[a-zA-Z0-9_-]{6,}$",
      "description": "A widget id as returned by add_widget or describe_current_state, e.g. \"w_x8Kd2q\"." },
    "fields": { "type": "array", "minItems": 1, "maxItems": 20,
      "items": {
        "type": "object",
        "properties": {
          "key": { "type": "string", "pattern": "^[a-z][a-z0-9_]{0,39}$" },
          "label": { "type": "string", "minLength": 1, "maxLength": 60 },
          "type": { "type": "string",
            "enum": ["text","number","date","select","boolean","url","time","datetime","multi_select","color","reference"] },
          "required": { "type": "boolean", "default": false },
          "options": { "type": "array", "items": { "type": "string", "minLength": 1 },
            "minItems": 1, "maxItems": 30,
            "description": "Required when type is \"select\" or \"multi_select\"; forbidden otherwise." },
          "target": { "type": "string", "pattern": "^(?:self|w_[a-zA-Z0-9_-]{6,})$",
            "description": "Required when type is \"reference\": \"self\" for rows of this widget, or another widget id. Forbidden otherwise." },
          "multiple": { "type": "boolean",
            "description": "Reference fields only. true stores an array of row ids instead of one." },
          "description": { "type": "string", "maxLength": 200 },
          "renamedFrom": { "type": "string", "pattern": "^[a-z][a-z0-9_]{0,39}$",
            "description": "Rename: the existing key this field replaces." }
        },
        "required": ["key","label","type"], "additionalProperties": false } },
    "rationale": { "type": "string", "maxLength": 300,
      "description": "One sentence explaining why you are making this change. Shown to the human in the activity log." }
  },
  "required": ["widgetId","fields"],
  "additionalProperties": false
}
```

---

### 3.8 `add_rows` (mutate)

> **Description:** Appends up to 50 data rows to a table, kanban, chart, checklist, or form
> widget. Each row is an object keyed by the widget's field keys (checklist keys: text, done,
> due, note). Unknown keys are rejected, values are coerced to field types where safe (numbers
> from numeric strings, ISO dates), and required-field violations are rejected per row. Returns
> the new row ids in order. For a single form submission on the user's behalf, prefer the form's
> own minted tool if one exists — it validates exactly like the on-screen form.

```ts
const AddRowsInput = z.object({
  widgetId: WidgetId,
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(50),
  rationale: Rationale,
});
```

**Returns**: `{ ok, stateVersion, widgetId, rowIds: string[], rowCount }`
**Errors**: `WIDGET_NOT_FOUND`, `WRONG_WIDGET_TYPE` (note), `NO_FIELDS_BOUND` (hint: call
bind_data first), `INVALID_ROWS` (`details`: per-row index + issues), `LIMIT_EXCEEDED`
(5,000 rows per widget).
A reference value must be the id of a row that exists in the target widget now; otherwise the row fails with `INVALID_ROWS`.
update_rows applies the same rule.

---

### 3.9 `update_rows` (mutate)

> **Description:** Applies partial patches to existing rows by row id (get ids from
> read_widget_data). Only the keys you pass change. Use this to move kanban cards (patch the
> group-by field), check off checklist items (patch done), or correct values. Batched: up to 50
> patches in one call; the call is atomic — if any patch is invalid, none apply.

```ts
const UpdateRowsInput = z.object({
  widgetId: WidgetId,
  patches: z.array(z.object({
    rowId: z.string(),
    set: z.record(z.string(), z.unknown()).describe('Field key → new value. Pass null to clear a value.'),
  })).min(1).max(50),
  rationale: Rationale,
});
```

**Returns**: `{ ok, stateVersion, widgetId, updatedRowIds: string[] }`
**Errors**: `WIDGET_NOT_FOUND`, `ROW_NOT_FOUND` (`details`: which rowIds), `INVALID_ROWS`.

A patch that sets a tree parent (a self reference field that a `tree` node uses as `parentField`) may not put a row under itself or under its own descendant.
The call fails with `INVALID_ROWS`, changes nothing, and the message names both rows, such as `“Kitchen” cannot go under “Walls”, because “Walls” is inside “Kitchen”. Move “Walls” out first, or pick another parent.`
The check runs on the rows after every patch in the call, so one call can move a whole branch elsewhere.
`add_rows` cannot make a loop, because a new row can only go under a row that already exists.
A person's tree drag and an edit window run the same check.

---

### 3.10 `delete_rows` (mutate)

> **Description:** Deletes rows by id from one widget. Up to 50 per call. References to these
> rows in reference fields are cleared in the same change. Deleted rows and cleared references
> can be restored with one undo. If you intend to clear an entire widget, pass all row ids from
> read_widget_data rather than deleting the widget itself.

```ts
const DeleteRowsInput = z.object({
  widgetId: WidgetId,
  rowIds: z.array(z.string()).min(1).max(50),
  rationale: Rationale,
});
```

**Returns**: `{ ok, stateVersion, widgetId, deletedCount, rowCount, clearedReferences?: number }`.
`clearedReferences` counts the reference values removed from other rows, and appears only when it is above 0.
A single reference is cleared; a multiple reference drops only the deleted ids.
The human row delete in the table does the same.
**Errors**: `WIDGET_NOT_FOUND`, `ROW_NOT_FOUND`.

---

### 3.11 `set_layout` (mutate) — the `reorganize` tool

> **Description:** Repositions and resizes many widgets in one atomic call on the 12-column
> grid. Pass every widget you want to move; unlisted widgets keep their position but may be
> pushed down to resolve overlaps (the grid never overlaps). Use after describe_current_state so
> your coordinates reflect any hand-dragging the human did. Give a rationale — it is shown to the
> human as the explanation for the reshuffle. Typical use: group related widgets, put the most
> actionable widget top-left, give charts at least w=6.

```ts
const SetLayoutInput = z.object({
  items: z.array(z.object({ widgetId: WidgetId }).extend(Position.shape)).min(1).max(24),
  rationale: Rationale,
});
```

**Returns**: `{ ok, stateVersion, layout: Array<{ widgetId, x, y, w, h }> }` (final resolved
positions after collision-push — may differ from requested; agent should treat this as truth).
**Errors**: `WIDGET_NOT_FOUND`, `DUPLICATE_ID`.

---

### 3.12 `set_theme` (mutate) — the `restyle` tool

> **Description:** Restyles the whole board: theme name (neutral, butter, chocolate, matcha,
> stone, gothic, y2k), light or dark mode, and density (comfortable or compact). Also sets the
> board title shown in the header. All arguments optional; only what you pass changes. Use
> sparingly — pick a theme that fits the user's stated goal (e.g. matcha for a health log,
> neutral for a job search) and stick with it.

```ts
const SetThemeInput = z.object({
  boardTitle: z.string().min(1).max(60).optional(),
  theme: z.enum(['neutral','butter','chocolate','matcha','stone','gothic','y2k']).optional(),
  mode: z.enum(['light','dark']).optional(),
  density: z.enum(['comfortable','compact']).optional(),
  rationale: Rationale,
});
```

**Returns**: `{ ok, stateVersion, theme: { name, mode, density }, boardTitle }`
**Errors**: `NO_CHANGES`.
*(Cut line: if theme CSS weight becomes a problem, ship `neutral` + `matcha` only and shrink the
enum — the tool contract otherwise unchanged.)*

---

### 3.13 `create_form_tool` (mutate) — **the signature move**

> **Description:** Mints a brand-new tool on this page from a form widget. The new tool's
> inputSchema is derived from the form's current fields, and calling it appends one validated
> submission row to the form's dataset — exactly as if the human submitted the form. Use this
> when the user will repeatedly log the same kind of entry (e.g. blood sugar readings, job
> applications, expenses), so future requests like "log 104 after lunch" become one direct tool
> call instead of a row-editing session. Choose a verb_noun toolName the user would say
> (log_blood_sugar, add_application). The minted tool persists across page reloads until the
> form is deleted or remove_minted_tool is called. Minting re-derives automatically if the
> form's fields change later.

A composed view with a submit node can mint a tool too.
Its input schema comes from the view's fields, and one call adds one row through `submitFormValues`, the same check as the view's submit.
So the minted tool accepts and refuses the same values as the submit (`tests/tools/view.test.ts` checks 120 generated value sets).
A view with no submit fails with `WRONG_WIDGET_TYPE` and a hint to add one with `edit_view`.
After that, the minted tool keeps working even if a later `edit_view` removes the submit.

```ts
const CreateFormToolInput = z.object({
  widgetId: WidgetId.describe('Must be a form widget with at least one bound field.'),
  toolName: z.string().regex(/^[a-z][a-z0-9_]{2,49}$/)
    .describe('snake_case verb phrase, e.g. "log_blood_sugar". Must not collide with an existing tool.'),
  description: z.string().min(20).max(500)
    .describe('Written for the NEXT agent that discovers this tool with no other context. Say what one call records, name the fields and their units/options, and give one example invocation in prose.'),
  rationale: Rationale,
});
```

**Returns**:
`{ ok, stateVersion, toolName, widgetId, inputSchema: <the generated JSON Schema>, note: "Tool is registered now and will re-register on every page load." }`
Returning the generated `inputSchema` lets the calling agent immediately confirm what it minted.

**Errors**: `WIDGET_NOT_FOUND`, `WRONG_WIDGET_TYPE` (hint: only forms and composed views with a submit mint tools),
`NO_FIELDS_BOUND`, `NAME_TAKEN` (`details.existingKind: 'static'|'minted'`; hint suggests
`toolName_2` or a more specific verb), `RESERVED_NAME` (all 22 page tool names + `chameleon_*`
prefix are reserved), `LIMIT_EXCEEDED` (max 12 minted tools; hint: remove one first).

---

### 3.14 `remove_minted_tool` (mutate)

> **Description:** Unregisters a tool previously created with create_form_tool and removes it
> from persistence so it will not re-register on reload. The form widget and its data are
> untouched. Use when the user no longer needs a logging shortcut or when you want to re-mint
> under a better name.

```ts
const RemoveMintedToolInput = z.object({
  toolName: z.string().regex(/^[a-z][a-z0-9_]{2,49}$/),
  rationale: Rationale,
});
```

**Returns**: `{ ok, stateVersion, removedToolName }`
**Errors**: `TOOL_NOT_FOUND` (hint: describe_current_state lists minted tools; static tools
cannot be removed).

---

### 3.15 `undo` (mutate)

> **Description:** Reverts the most recent board mutations (human or agent), newest first, up to
> 10 steps per call. Returns what was undone so you can confirm to the user. Data-destructive
> operations (remove_widget, delete_rows) are fully restored including rows and any minted tool
> the widget carried. There is no redo — re-apply changes with the normal tools if the user
> changes their mind.

```ts
const UndoInput = z.object({
  steps: z.number().int().min(1).max(10).default(1),
  expectedStateVersion: ExpectedStateVersion,
  rationale: Rationale,
});
```

**Returns**: `{ ok, stateVersion, undone: Array<{ seq, action, summary, actor }> }`
**Errors**: `NOTHING_TO_UNDO`.

---

## 3A. Operate tools (3 tools)

The page also registers `snapshot`, `query`, and `act` on every load.
With the 15 static tools and the 4 view tools (section 3B), a fresh page has 22 tools.
They come from UI SDK's `agentTools` and register through our own registry (`src/webmcp/registry.ts`), so they keep the string-schema fallback.
Chameleon does not use UI SDK's `registerTools`.
The definitions live in `src/webmcp/tools/operate.ts`; the bridge lives in `src/uisdk/agent.ts`.

- Each description is UI SDK's own text plus one added sentence: "Call describe_current_state first. Use this to use controls inside widgets; use the static and view tools to create or restructure widgets."
- The `act` description adds one more: "Read each control's action names from snapshot or query before you call act (for example setValue, setChecked, press, next). Do not guess them; an unknown action name fails."
- They see only UI SDK controls. All six widget types use them (see the table below).
- App controls (the header with Add widget and Reset canvas, and the activity footer) sit inside `data-agent-hidden`.
- Each widget's root is a section named by the widget title.
  `query({ within: "<widget title>" })` lists that widget's rows, or a chart's points, as items.
  A ref such as `"Guest list > Cells"` names a control inside one widget.
- The bridge's `allow` refuses any step on a control marked `data-agent-confirm`: "Delete widget", a table row's "Delete <row>", and a checklist item's "Delete <item>".
  The refusal says: `Needs a person: "<what it deletes>". The act tool never does this. Ask the person to do it on the board, or use delete_rows for a row or remove_widget for a widget; undo can reverse those.`
  Nothing changes.

| Widget | Controls the agent sees | `act` actions |
|---|---|---|
| checklist | `Mark <item> done` checkbox; each item's text, named by the item; `New item` and `Add item` | `setChecked(true\|false)`; `setValue(text)` renames; `setValue` then `press` adds |
| form | one input per field, named by its label; the submit button, named by `submitLabel` | `setValue(value)` on each field, then `press` on the button |
| kanban | `Cards`; `New card in <column>` and `Add card to <column>` | `moveCard(card, column, position?)`; `setValue` then `press` adds |
| table | `Cells`; `Add row` | `setCell(row, column, value)`; `paste(row, column, text)`; `press` adds a blank row |
| note | `Note text` | `setValue(markdown)` replaces the text |
| chart | `Chart points` | none; the points are items to read |
| view | one control per input node, named by its field label; `Back to <step>` and `Next: <step>`; tabs and accordion headings; the submit button, named by its label; each data node, named by its title; `Actions for <row>`, `Details for <row>`, `View <row>`, `Edit <row>`, and window buttons | `setValue` or `setChecked` on inputs; `setValue(step)`, `next`, and `previous` on a steps node; `press` on buttons; the data node actions in `docs/02-widget-grammar.md` section 3.7, such as `moveEvent`, `moveCard`, `moveNode`, `connectNodes`, and `showActions` |

- `moveCard`: `card` is the card title, `column` the column name, and `position` its place from 1. Without a position, the card goes last.
- `setCell`: `row` is the row's label, its number from 1, or its id; `column` is the column label. The value is text, read as people type it, such as "yes" for a yes-or-no cell.
- `paste`: `text` has tab-separated columns and one line per row, starting at that cell.
- A bad name or value fails the step with a message that lists the real choices, and nothing changes.
- A row menu item is a `press` on the menu with the item as its argument: `{ ref: "Actions for Ann", action: "press", args: ["Edit"] }`.
  `Edit` opens the row's window; fill its inputs and press its Save in the same call, which logs one entry ending `(via act)`.
- Row deletes from a row menu or a swiped row carry `data-agent-confirm`, so `act` refuses them like the widget deletes above.
- After the snapshot lists 100 controls, it adds one entry that says more exist. `query({ within: "<widget or node title>" })` reaches the rest.

### 3A.1 `act` (mutate)

Input is UI SDK's `{ steps: Array<{ ref, action, args? }> }`, plus Chameleon's optional `rationale` and `expectedStateVersion`.
A stale `expectedStateVersion` returns `STALE_STATE` in the standard envelope before any step runs.

One `act` call is one command-log entry and one undo step:

- Each control's change callback with `source: "agent"` calls the gate with actor `agent` and marks the change `viaAct`.
- The gate holds the log entry until the call ends (`beginActGroup` / `endActGroup` in `src/store/boardStore.ts`). Only changes marked `viaAct` join it.
- Any other change while the call runs (human, static tool, minted tool, undo) first writes the act's steps so far as their own entry. Later steps start a new entry, and the result adds a `note`.
- The entry's `action` is the underlying command, such as `update_rows`, or `act` when several kinds ran.
- Its summary joins the step summaries with `; ` and ends with `(via act)`, for example `Checked off “Book venue” in Venue checklist (via act)`.
- Steps that ran before a failure stay applied, and one `undo` reverts them all.
- `act` calls run one at a time.

**Returns**: UI SDK's act result (`ok`, `steps`, `values`, `appeared`, and `error` on failure), plus `stateVersion`, plus `note` when the call became more than one log entry.

### 3A.2 `snapshot` and `query` (read)

Input and result are UI SDK's own.
A thrown error returns `{ error: string }`.

---

## 3B. View tools (4 tools)

The page registers these 4 tools on every load.
They build and change composed views (`docs/02-widget-grammar.md` section 3.7).
The definitions live in `src/webmcp/tools/view.ts`, and the catalog and tree checks live in `src/model/view.ts`.
Every tree is checked in full before anything changes.
A tree error saves nothing and returns `details.path` (the exact place, such as `tree.children[0].props.field`), `details.nodeId` when the node exists, and `details.expected` (that kind's props schema).
Its hint says: "The tree does not fit the catalog. details.path names the exact place; details.expected is the props schema of that node kind. Call describe_catalog, fix only that place, and retry."

### 3B.1 `describe_catalog` (read)

> **Description:** Lists every node kind a composed view may use, grouped as layout, data (show
> rows), inputs, and actions. For each kind: what it is for, its props schema, which children it
> allows, which field types it binds, and one example node. Also lists the rules a tree must
> follow. Call once before compose_view.

```ts
const DescribeCatalogInput = z.object({
  kinds: z.array(NodeKind).min(1).optional()
    .describe('Return only these kinds. Omit for the whole catalog.'),
}).strict();
```

**Returns**: `{ ok, catalogVersion, groups: [{ group, kinds: [{ kind, purpose, props, children, binds, example }] }], rules: string[], operate: string }`.
`props` is a JSON Schema.
`children` is `null` for a leaf, else `{ min, max, kinds? }`.
`rules` covers the node and depth limits, drafts and submits (including dialog and drawer drafts), `mention_text`, labels, `source` and `filter`, where row parts (`row_menu`, `popover`, `hover_card`, `swipe_actions`, `pagination`, and row windows) and `new_row` windows go, where a `toast` goes, the deletes and confirmed submits that need a person, one `update_rows` per drag, the tree loop rule, the tree `parentField`, the field types of `schedule`, `gantt`, `lanes`, and `canvas`, the `act` actions of each data node and row part, Edit through `act`, and screen state.
`operate` says: "After the view is on the board, snapshot or query lists each control with its action names (for example setValue, setChecked, press). Read the names there before you call act; do not guess them."

### 3B.2 `compose_view` (mutate)

> **Description:** Creates a composed view: a widget built from catalog nodes, for anything the
> six built-in types do not cover, such as a calendar, a schedule, a project tree or gantt, lanes,
> a canvas of linked boxes, a dashboard of stats and charts, a multi-step form (steps), or a tabbed
> layout. Call describe_catalog first for node kinds and their props. Pass fields for the view's
> own data, and a tree. Data nodes (list, grid_table, tree, calendar, timeline, schedule, gantt,
> lanes, canvas, chart, stat, meter, avatar) show the view's rows; with source they read another
> widget's rows, read-only. Inputs write a draft; a submit node turns the draft into one row of
> this view, and a dialog or drawer holds its own draft to add or edit a row. Returns the widget id,
> every node id by path, and an outline. Add rows with add_rows. To give yourself a tool that adds
> rows like a submit does, call create_form_tool on the view next.

```ts
const ComposeViewInput = z.object({
  title: z.string().min(1).max(80),
  description: z.string().max(300).optional().describe('Shown under the title.'),
  fields: z.array(Field).max(20).optional()
    .describe("The view's own data fields, as in bind_data. Inputs bind these by key."),
  tree: ViewNode,       // { kind, props, children }; id is optional, the app assigns missing ids
  position: Position.optional(),
  rationale: Rationale,
  expectedStateVersion: ExpectedStateVersion,
}).strict();
```

**Returns**: `{ ok, stateVersion, widgetId, position, nodeIds: { [path]: nodeId }, outline: string[], next }`.
`next` points to `create_form_tool` when the view has a submit, and always repeats the `operate` note.
The log entry reads `Built view “<title>”`.
**Errors**: `INVALID_INPUT`, `INVALID_CONFIG` (a tree or field rule, a `source` that is a note or the view itself, a duplicate field key, or more than 150 nodes, 8 levels, or 5 steps, at the exact path), `FIELD_NOT_FOUND` (an input or data node names a field the view, or its source, does not have), `WIDGET_NOT_FOUND` (a reference target or a `source` is missing, at `props.source`), `LIMIT_EXCEEDED` (24 widgets), `STALE_STATE`.

### 3B.3 `edit_view` (mutate)

> **Description:** Changes a composed view's tree with a list of steps, applied together: all
> steps succeed or none apply. Each step names a node id from compose_view or read_view. Steps:
> insert (a new node or subtree under a parent), update (merge props; null removes one), move (to
> a new parent or position), remove (a node and its children). The whole result is checked
> against the catalog, so do related changes in one call, such as an insert under tabs plus an
> update of the tabs labels. One call is one activity log entry and one undo step. Change the
> view's fields with bind_data.

```ts
const EditViewInput = z.object({
  widgetId: WidgetId,
  steps: z.array(z.discriminatedUnion('op', [
    z.object({ op: z.literal('insert'), parentId: NodeId, index: z.number().int().min(0).optional(), node: ViewNode }),
    z.object({ op: z.literal('update'), nodeId: NodeId, props: z.record(z.string(), z.unknown()) }),
    z.object({ op: z.literal('move'), nodeId: NodeId, parentId: NodeId, index: z.number().int().min(0).optional() }),
    z.object({ op: z.literal('remove'), nodeId: NodeId }),
  ])).min(1).max(50),
  rationale: Rationale,
  expectedStateVersion: ExpectedStateVersion,
}).strict();
```

**Returns**: `{ ok, stateVersion, widgetId, insertedNodeIds, outline }`.
The log entry reads `Changed the layout of “<title>” (<n> steps)`.
An error names the failing step in `details.step` (from 0) and the place in `details.path`, such as `steps[1].node.props.min`.
The root node cannot be removed.
**Errors**: `INVALID_INPUT` (more than 50 steps), `WIDGET_NOT_FOUND`, `WRONG_WIDGET_TYPE` (not a view), `NODE_NOT_FOUND`, `INVALID_CONFIG`, `FIELD_NOT_FOUND`, `FIELD_IN_USE` (a step breaks a node it did not touch; `details.dependents` names each `nodeId`), `STALE_STATE`.

### 3B.4 `read_view` (read)

> **Description:** Returns one composed view's full tree with node ids and props, its fields, its
> row count, an outline, and the other widgets it reads. Use before edit_view when you need node
> ids, or to check what the human sees. Use read_widget_data for its rows.

```ts
const ReadViewInput = z.object({ widgetId: WidgetId }).strict();
```

**Returns**: `{ ok, widgetId, title, description?, fields, rowCount, tree, outline, reads: [{ widgetId, title }] }`.
`reads` lists each widget that a data node reads with `source`, once.
The outline marks such a node as `reads <widgetId> (read-only): <field keys>`.
A source widget lists each reading node in `findDependents`.
So `remove_widget` on it, and a `bind_data` that drops or retypes a field a node reads, fail with `FIELD_IN_USE`, and `details.dependents` names each `nodeId`.
A `bind_data` rename follows into the nodes, in the same undo step.
**Errors**: `WIDGET_NOT_FOUND`, `WRONG_WIDGET_TYPE`.

---

## 4. Minted tools — full lifecycle

### 4.1 Schema derivation (`webmcp/minted.ts`)

`deriveSubmissionSchema(fields: Field[]) → z.ZodObject`, mapping per field type:

| Field type | Zod                                            | JSON Schema fragment |
|-----------|-------------------------------------------------|----------------------|
| `text`    | `z.string().max(2000)`                          | `{"type":"string","maxLength":2000}` |
| `number`  | `z.number()`                                    | `{"type":"number"}` |
| `date`    | `z.string().regex(/^\d{4}-\d{2}-\d{2}$/)`       | `{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"}` |
| `select`  | `z.enum(options)`                               | `{"type":"string","enum":[...]}` |
| `boolean` | `z.boolean()`                                   | `{"type":"boolean"}` |
| `url`     | `z.string().url()`                              | `{"type":"string","format":"uri"}` |
| `time`    | checked by `validateValue`                      | `{"type":"string","pattern":"^([01]\\d\|2[0-3]):[0-5]\\d$"}` |
| `datetime` | checked by `validateValue`                     | `{"type":"string","format":"date-time"}` |
| `multi_select` | checked by `validateValue`                 | `{"type":"array","items":{"type":"string","enum":[...]},"uniqueItems":true}` |
| `color`   | checked by `validateValue`                      | `{"type":"string","pattern":"^#[0-9a-f]{6}$"}` |
| `reference` | checked by `validateValue`                    | `{"type":"string"}`, or with `multiple`: `{"type":"array","items":{"type":"string"},"uniqueItems":true}` |

For the five newer types, the Zod schema is `z.unknown()` refined with the same `validateValue` that add_rows and the form use.
The JSON Schema fragment above is attached as metadata, so the published `inputSchema` still shows the exact shape.
This makes the three paths accept and reject the same values; a generated test checks that.
The minted tool checks reference ids against the target widget's rows when the handler runs, as add_rows does.

Field `required: false` → `.optional()`. Field `label` + `description` concatenate into the
property's `description` (e.g. `"Blood sugar (mg/dL). Measured value from the glucometer."`).
The object is `.strict()` → `"additionalProperties": false`.

**Worked example.** Form fields:

```json
[
  { "key": "reading",  "label": "Blood sugar (mg/dL)", "type": "number", "required": true },
  { "key": "context",  "label": "When taken",          "type": "select", "required": true,
    "options": ["fasting", "before meal", "after meal", "bedtime"] },
  { "key": "note",     "label": "Note",                "type": "text",   "required": false }
]
```

`create_form_tool(widgetId, "log_blood_sugar", "Records one blood-glucose reading …")` registers:

```json
{
  "name": "log_blood_sugar",
  "description": "Records one blood-glucose reading …",
  "inputSchema": {
    "$schema": "http://json-schema.org/draft-07/schema#",
    "type": "object",
    "properties": {
      "reading": { "type": "number", "description": "Blood sugar (mg/dL)" },
      "context": { "type": "string", "enum": ["fasting","before meal","after meal","bedtime"],
                   "description": "When taken" },
      "note":    { "type": "string", "maxLength": 2000, "description": "Note" }
    },
    "required": ["reading", "context"],
    "additionalProperties": false
  }
}
```

Its execute handler = `add_rows(widgetId, [input])` under the hood (same validation, same
command-log entry, same undo path), returning
`{ ok, stateVersion, rowId, widgetId, message: "Logged to \"Blood sugar log\" (417 rows total)." }`.

### 4.2 Register / unregister / re-register

The registry (`webmcp/registry.ts`) owns one `AbortController` per registration:

```ts
class ToolRegistry {
  private live = new Map<string, { controller: AbortController; def: RegisterableTool }>();
  register(def: RegisterableTool) {
    if (this.live.has(def.name)) throw new NameTakenError(def.name);
    const controller = new AbortController();
    getModelContext()?.registerTool(def, { signal: controller.signal });
    this.live.set(def.name, { controller, def });
  }
  unregister(name: string) {
    this.live.get(name)?.controller.abort();   // spec-current lifetime mechanism
    this.live.delete(name);
  }
  replace(def: RegisterableTool) { this.unregister(def.name); this.register(def); }
}
```

Lifecycle events:

| Event | Registry action |
|---|---|
| App boot | Register 15 static tools, then re-register every persisted minted tool (order: static first, so collision checks against statics are meaningful). |
| `create_form_tool` succeeds | Persist `{ toolName, widgetId, description, createdAt }` in the store (inside the same Immer transaction as the command-log entry), then `register()`. |
| `bind_data` / field change on a minted form | `replace()` with re-derived schema. Description is preserved; a line `"(Schema updated <ISO date>.)"` is appended so a long-lived agent notices. |
| `remove_widget` on a minted form | `unregister()` + remove persisted record. |
| `remove_minted_tool` | Same. |
| `undo` of a widget removal | Re-persist + `register()` again (undo restores the minted-tool record because it lives in the same store slice). |
| Page reload | Persist middleware rehydrates → boot sequence re-registers. If a persisted minted tool references a widget id that no longer exists (corruption), it is dropped silently and logged to console — never registered broken. |

### 4.3 Collision policy

One namespace for everything. Checks at mint time, in order:
1. `RESERVED_NAME` — the 15 static names, plus anything starting `chameleon_` (reserved for
   future static tools), plus `undo`, `redo`, `help`.
2. `NAME_TAKEN` — any live registration (covers minted tools **and** anything another script
   registered; the registry treats a thrown error from `registerTool` as `NAME_TAKEN` too, since
   the spec makes duplicate registration an error).
3. On reload, if two persisted records somehow share a name (should be impossible — enforced at
   write time), first wins, second is dropped and logged.

No auto-renaming: the agent gets `NAME_TAKEN` with a hint and chooses. Auto-renames create tools
the agent doesn't know the name of.

## 5. Error codes (complete)

| Code | Fixed hint (verbatim in payload) |
|---|---|
| `INVALID_INPUT` | "Arguments failed schema validation. Read error.details, fix those fields, and retry the same tool." |
| `INVALID_CONFIG` | "This config does not match this widget type. Call describe_current_state, then pass a config for that type." |
| `INVALID_ROWS` | "One or more rows failed field validation. details lists row index, field key, and issue. Fix only those rows and retry." |
| `WIDGET_NOT_FOUND` | "No widget has this id. Call describe_current_state and use an id from that snapshot. The human may have deleted it." |
| `WRONG_WIDGET_TYPE` | "This tool does not apply to this widget type. Call describe_current_state and pick a widget of a type this tool accepts." |
| `ROW_NOT_FOUND` | "One or more rowIds do not exist in this widget. Call read_widget_data and copy ids from the current rows." |
| `NO_FIELDS_BOUND` | "This widget has no field schema yet. Call bind_data first, then add_rows." |
| `FIELD_NOT_FOUND` | "Config names a field key that is not in this widget schema. Call describe_current_state, then retry with a listed key." |
| `NODE_NOT_FOUND` | "No node in this view has this id. Call read_view and use a node id from its tree." |
| `FIELD_IN_USE` | "Another widget or view node uses this. Update or remove the dependents listed in details first, or use renamedFrom to rename a field." |
| `NAME_TAKEN` | "A tool with this name already exists. Pick a more specific name, or call remove_minted_tool first if you own it." |
| `RESERVED_NAME` | "This name is reserved by the app. Choose a different verb_noun name that is not a static tool." |
| `NO_CHANGES` | "You passed no fields to change. Include at least one property to update." |
| `NOTHING_TO_UNDO` | "The command log is empty. There is nothing to revert." |
| `DUPLICATE_ID` | "The same widgetId appears more than once in items. Each widget may appear at most once." |
| `LIMIT_EXCEEDED` | "A hard limit was hit. details names which limit and the maximum. Call remove_widget, delete_rows, or remove_minted_tool until you are under it, then retry." |
| `TOOL_NOT_FOUND` | "No minted tool has this name. describe_current_state lists minted tools. Static tools cannot be removed." |
| `STALE_STATE` | "The board changed after your last read. Call describe_current_state, review humanChangesSinceLastDescribe, then retry against the returned stateVersion." |
| `INTERNAL` | "Unexpected app error. State was not changed. Call describe_current_state and retry once." |

## 6. Description quality bar (checklist applied to every tool before ship)

- [ ] First sentence says what the tool does in ≤15 words.
- [ ] Says **when to prefer this tool** over its neighbors (add_rows vs. minted tool, set_layout vs. update_widget.position).
- [ ] Names concrete enum values and units in prose, not just in the schema.
- [ ] States side effects the agent can't see (minted tool re-registration, cascade to charts).
- [ ] States persistence/undo behavior if destructive.
- [ ] ≤90 words for static tools. Minted tool descriptions are agent-authored; `create_form_tool`'s
      description parameter tells the agent how to write them (see §3.13) — this is deliberate:
      **we teach the agent to write good descriptions for the next agent.**
- [ ] Tested empirically at the day-2/day-4 checkpoints: if either ChatGPT's browser or Gemini-in-Chrome
      picks the wrong tool for a scripted prompt, the descriptions get revised, not the prompt.
