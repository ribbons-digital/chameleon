# Chameleon

**Software that grows its own API.** Chameleon is a near-blank web page that an AI agent turns into working software. A wedding planner, a job-search tracker, or a health log can appear live in conversation, using [WebMCP](https://github.com/webmachinelearning/webmcp) (`document.modelContext` / `navigator.modelContext`) layout, data, and styling tools built on a six-widget grammar: table, kanban, checklist, chart, note, and form.

![The minting moment: create_form_tool registers log_blood_sugar and the header goes to 16 tools.](docs/demo-mint.gif)

When the agent builds a form and calls `create_form_tool`, Chameleon registers a new WebMCP tool such as `log_blood_sugar`. That tool's input schema comes from the form's fields. The page's tool list grows as the agent builds, and minted tools persist across reloads. You can drag, resize, and edit everything by hand. Every mutation, human or agent, lands in one command log that powers undo and gives the agent ground truth. There is no backend and no auth. All state stays in the browser.

Built for the [OpenAI WebMCP Challenge](https://webmcp.devpost.com/) (deadline Sep 3, 2026).

[MIT](LICENSE) · live app: [chameleon-webmcp.ryan-970.workers.dev](https://chameleon-webmcp.ryan-970.workers.dev) · demo: [1:24 video](https://chameleon-webmcp.ryan-970.workers.dev/demo.mp4)

## Try it with an agent

This is the judge path.

1. Open [https://chameleon-webmcp.ryan-970.workers.dev](https://chameleon-webmcp.ryan-970.workers.dev) in ChatGPT's desktop-app browser. That host exposes `document.modelContext`.
2. If you are testing in Chrome Canary, open `chrome://flags`, search `webmcp`, enable the flag (currently `#enable-webmcp-testing`), then reload the live URL. Use the Model Context Tool Inspector to confirm the 22 tools: 15 static tools, 4 view tools, and 3 operate tools.
3. Paste one of the prompts below. First load and Reset canvas show an empty board with those prompts. Choose **Load a sample board** if you want a note and table without an agent.

**Wedding planner**

```
I'm planning my wedding for next June — about 80 guests. Set this page up for me.
```

**Job search**

```
Switch gears. I'm tracking my job search.
```

**Health log**

```
I'm managing my type 2 diabetes. I want to log blood sugar readings and see trends.
```

Stable Chrome without WebMCP still loads the app. You will see a dismissable banner and a token that reads `22 tools ready`. Hand edits still work: **Add widget** places a note, checklist, or table; board and widget names can be corrected inline; and every widget can be dragged, resized, edited, and deleted. Every control inside a widget also works with the keyboard. Agents need ChatGPT's browser or Canary with the flag.

On viewports narrower than 700px the grid stacks to one column and drag/resize is off, so a phone does not scramble stored layout.
On a phone each widget grows to fit its content, so the page scrolls instead of the widget.

## What WebMCP tools it exposes

The contract lives in [docs/01-tool-spec.md](docs/01-tool-spec.md). These 15 static tools, 4 view tools, and 3 operate tools register on boot.

| Tool | What it does |
|---|---|
| `describe_current_state` | Returns the board snapshot, unfinished work, the human's edits since the last call, and `stateVersion`. Call this first. |
| `add_widget` | Adds a table, kanban, checklist, chart, note, or form. |
| `bind_data` | Sets the field schema on a data widget. Renames a field with `renamedFrom`, and refuses a change that breaks another widget (`FIELD_IN_USE`). |
| `add_rows` | Appends up to 50 validated rows. |
| `create_form_tool` | Mints a persistent tool from a form. Required after you add a form for repeated entries. |
| `update_widget` | Changes title, config, or position. |
| `read_widget_data` | Pages through one widget's rows. |
| `get_activity_log` | Returns human and agent commands. |
| `remove_widget` | Deletes a widget and any minted tool it owns. Refuses while another widget reads it. |
| `update_rows` | Patches rows by id. |
| `delete_rows` | Deletes rows by id, and clears references to them. |
| `set_layout` | Moves or resizes widgets on the 12-column grid. |
| `set_theme` | Sets theme, mode, density, or board title. |
| `remove_minted_tool` | Unregisters a minted tool. Static tools cannot be removed. |
| `undo` | Reverts the newest mutations, human or agent. |

**View tools.** When the six built-in widget types do not fit, the agent builds a composed view from a fixed catalog of nodes.
A view can be a team calendar, a room schedule, a project tree with checkboxes, a gantt, task lanes, a canvas of linked ideas, a dashboard of stats and charts, a multi-step form, or a tabbed layout.
Data nodes (text, stat, meter, list, grid table, tree, calendar, timeline, schedule, gantt, lanes, canvas, chart, and avatar) show the view's own rows.
Rows can have a menu, a swipe to Edit and Delete, a details popover, a link card, and a dialog or drawer to view or edit them.
A dialog or drawer can also add a row, with a toast after it saves, and a mention box suggests rows when a person types "@".
With `source`, a data node shows another widget's rows, read-only, and that widget cannot be removed or changed in a way that breaks the node.

| Tool | What it does |
|---|---|
| `describe_catalog` | Lists every node kind (layout, data, inputs, and actions), its props, and the tree rules. |
| `compose_view` | Builds a view from fields and a tree. A bad tree saves nothing and names the exact place. |
| `edit_view` | Inserts, updates, moves, or removes nodes. All steps apply or none do, as one log entry and one undo step. |
| `read_view` | Returns one view's tree with node ids, its fields, an outline, and the widgets it reads. |

Input in a view, or in a dialog or drawer, is a draft until a person or the agent presses its submit button.
The draft is never logged, undone, or saved; the submit adds one row.
`create_form_tool` also mints a tool from a view with a submit, so "Make a three-step onboarding form for new clients, and give yourself a tool to add one" works in one conversation.
The Add widget menu does not offer views, and each view says "Built by the agent. Ask the agent to change its layout."

Every static mutation also accepts optional `expectedStateVersion` from the latest
`describe_current_state`. If the human or another agent changed the board in between, it returns
`STALE_STATE` without overwriting that work.

**Operate tools.** `snapshot`, `query`, and `act` come from [UI SDK](https://ui-sdk.dev)'s agent bridge.
They let an agent see and use the controls inside every widget, composed views included, the same controls a person uses with the mouse or keyboard.
Each widget is a section named by its title, so `query({ "within": "Guest list" })` lists that widget's rows, and a ref such as `"Guest list > Cells"` names a control inside it.

| Widget | Example `act` step |
|---|---|
| checklist | `{ "ref": "Venue checklist > Mark Book venue done", "action": "setChecked", "args": [true] }` |
| form | `{ "ref": "Blood sugar log > Reading", "action": "setValue", "args": [104] }`, then `press` on the submit button |
| kanban | `{ "ref": "Vendors > Cards", "action": "moveCard", "args": ["Caterer", "Booked"] }` |
| table | `{ "ref": "Guest list > Cells", "action": "setCell", "args": ["Sam Patel", "RSVP", "Yes"] }`, or `paste` for a block |
| note | `{ "ref": "Budget notes > Note text", "action": "setValue", "args": ["## Budget"] }` |
| chart | none; `query({ "within": "Readings over time" })` reads the points |
| view | `{ "ref": "Client onboarding > Client name", "action": "setValue", "args": ["Ada Lovelace"] }`, then `press` on `Next: The project` |
| view tree | `{ "ref": "Rooms and tasks", "action": "moveRow", "args": ["Paint (in Kitchen)", "Bathroom", 0] }`, or `setChecked` with a row name and `true` |
| view calendar | `{ "ref": "Who is out", "action": "moveEvent", "args": ["Ana", "2026-12-01"] }`, or `setMonth` with `"2026-12"` |
| view row menu | `{ "ref": "Actions for Kitchen", "action": "press", "args": ["Duplicate"] }`, or `["Edit"]` to open the row's window |
| view schedule | `{ "ref": "Bookings", "action": "moveEvent", "args": ["Standup", "10:30"] }`, or `setEnd` with `"11:00"` |
| view lanes | `{ "ref": "Task lanes", "action": "moveCard", "args": ["Paint", "Doing", 1] }` |
| view canvas | `{ "ref": "Idea map", "action": "connectNodes", "args": ["Alpha", "Beta"] }`, or `moveNode` with a box, x, and y |
| view command | `{ "ref": "Find a person", "action": "setQuery", "args": ["Bo"] }`, then `run` with `"Bo"` |

One `act` call is one activity entry, ending in `(via act)`, and one `undo` step.
`act` also takes optional `rationale` and `expectedStateVersion`.
`act` never deletes: delete buttons, and submits inside a view's confirm step, are marked for a person, and the refusal points the agent to `delete_rows` or `remove_widget`.
A tree nest, a calendar or schedule move, a lane move, a canvas move or line, or an edit window save, by mouse, touch, keyboard, or `act`, is one `update_rows` and one undo step.
A tree refuses a move that puts a row under its own descendant, with a message that names both rows.
App controls, such as the header and the activity footer, are hidden from these tools.
An agent reads each control's action names from `snapshot` or `query` before it calls `act`.

**Minted tools.** After `create_form_tool` on a form with `reading` (number, required) and `context` (`fasting` or `after_meal`), the page registers `log_blood_sugar`. One call appends one validated row. The form header shows a ⚡ token with that name. The tool survives reload until the form is deleted or `remove_minted_tool` runs.

## Run locally

Chameleon uses npm, so installs, tests, builds, the dev server, and deploys run only inside the `chameleon` Docker Sandbox.
[DEVELOPMENT.md](DEVELOPMENT.md) has the full setup.

```bash
R=/Users/shiang/projects/ribbons-digital/chameleon
sbx exec --workdir $R chameleon npm ci
sbx exec --workdir $R chameleon npm run dev     # http://127.0.0.1:4711 (keep this running)
sbx exec --workdir $R chameleon npm test
sbx exec --workdir $R chameleon npm run lint
sbx exec --workdir $R chameleon npm run build
sbx exec --workdir $R chameleon npm run deploy  # wrangler → Cloudflare Workers
```

The sandbox publishes port 4711 on `127.0.0.1` only.
The verify skill (`.cursor/skills/verify-chameleon/`) drives that same sandbox server.

## How state moves

```mermaid
flowchart LR
  tools[WebMCP tools] --> mutate[mutate gate]
  human[Human drag and edits] --> mutate
  mutate --> log[command log]
  mutate --> store[Zustand document]
  store --> persist["localStorage chameleon-board-v1"]
  store --> registry[tool registry]
  registry --> modelContext["document.modelContext"]
```

Human drags and agent tool calls share one Immer `produceWithPatches` gate. That gate writes the command log, inverse-patch undo, and `stateVersion`.

The saved format is version 4. Version 3 boards convert on load with no change to their content. Do not bump the version unless the document shape changes. If a saved board cannot be opened, the app copies it to `chameleon-board-v1-backup`, starts on an empty board, and shows a banner. See [docs/02-widget-grammar.md](docs/02-widget-grammar.md) section 6.

Fields can be text, number, date, select, boolean, url, time, datetime, multi_select, color, or reference. A reference field links to rows of the same widget or another widget.

## Demo video

[![The 15 → 16 tools moment from the demo video. Click to watch.](docs/chameleon-demo-poster.jpg)](public/demo.mp4)

[Watch the 1:24 demo](public/demo.mp4) (1080p, with voiceover). The live app also serves it at [/demo.mp4](https://chameleon-webmcp.ryan-970.workers.dev/demo.mp4).
It starts on a blank page, builds a wedding planner, shows human edits in the shared activity log, switches to a job-search board, then builds a health log.
There, `create_form_tool` turns the form into a new tool, `log_blood_sugar`, and the tool count goes from 15 to 16.
The video was made before the 3 operate tools and the 4 view tools were added, so the page now starts at 22.
The new tool logs a reading and is still there after a reload.
The footage shows the app's real tools, called by a script through a `document.modelContext` stand-in, not a live AI agent.

Still images live in [docs/gallery](docs/gallery).

## Docs

| Doc | Contents |
|---|---|
| [docs/01-tool-spec.md](docs/01-tool-spec.md) | 15 static tools, 4 view tools, 3 operate tools, schemas, errors, minted-tool lifecycle |
| [docs/02-widget-grammar.md](docs/02-widget-grammar.md) | Six widget types, the composed view, and `describe_current_state` payload |
| [docs/07-ui-sdk-spec.md](docs/07-ui-sdk-spec.md) | Agreed design for composed views and UI SDK controls |
| [docs/08-ui-sdk-migration-plan.md](docs/08-ui-sdk-migration-plan.md) | Stages for that update and their checks |
| [DEVELOPMENT.md](DEVELOPMENT.md) | Docker Sandbox setup and commands |
| [docs/03-repo-scaffold.md](docs/03-repo-scaffold.md) | Directory layout and module contracts |
| [docs/04-build-plan.md](docs/04-build-plan.md) | Day-by-day plan through Sep 3 |
| [docs/05-demo-script.md](docs/05-demo-script.md) | Timed demo video script |
| [docs/06-submission.md](docs/06-submission.md) | Devpost text, license, deploy, judge checklist |

## License

[MIT](LICENSE)
