# Chameleon on UI SDK - Migration Plan

Status: for review. No stage starts until the plan is approved.
Spec: [07-ui-sdk-spec.md](07-ui-sdk-spec.md).

## 1. Outcome

Agents can build composed views from the catalog with no code change.
Every interactive part on the board is built on UI SDK, so agents can also use it through `snapshot`, `query`, and `act`.
The current demo prompts, saved boards, and the 15 tools keep working.

## 2. How each stage ships

- Each stage ends with a working app.
- At the end of each stage: commit to `main`, push, and deploy to the live URL with `npm run deploy` inside the sandbox.
- No pull requests.
- A stage is done only when its checks pass. A failed check blocks the commit.
- Each stage updates `docs/01-tool-spec.md`, `docs/02-widget-grammar.md`, and `README.md` for what it adds.

### Sandbox

Chameleon uses npm, so all installs, tests, builds, dev servers, and deploys run in a Docker Sandbox.
On 2026-11-28, `sbx ls --json` listed no sandbox for this checkout (only `friday`, `hoverzoom`, and `rd-website`).
Stage 0 creates one named `chameleon`, with this checkout as its only workspace.

| Item | Value |
|---|---|
| Name | `chameleon` |
| Workspace | `/Users/shiang/projects/ribbons-digital/chameleon` |
| Dev server | `npm run dev` (already listens on `0.0.0.0:4711`) |
| Port | `sbx ports chameleon --publish 127.0.0.1:4711:4711` |
| Local URL | `http://127.0.0.1:4711` |
| Run a command | `sbx exec --workdir /Users/shiang/projects/ribbons-digital/chameleon chameleon <command>` |

Stage 0 records this in a new `DEVELOPMENT.md` and changes the README's "Run locally" section to use it.
The verify skill (`.cursor/skills/verify-chameleon/`) starts Vite on the host Mac through `control-chameleon launch`, which breaks the sandbox rule.
Stage 0 changes it to use the sandbox server and a published port.

## 3. Stages

### Stage 0 - Proof

**Goal:** Prove the riskiest link before anything else is built.

Scope:

1. Create the `chameleon` sandbox and its development notes (section 2).
2. Add `@ui-sdk/core` and `@ui-sdk/react` at the current `beta` tag. The lockfile records the tested version.
3. Create `src/uisdk/` as the only folder that imports `@ui-sdk/*`.
4. Rebuild the checklist checkbox on UI SDK Checkbox with the Astryx look.
5. Register `snapshot`, `query`, and `act` through our registry from `agentTools`, with `rationale` and `expectedStateVersion` added to `act`.
6. Add the `act` group in the gate (spec 6.2).
7. Mark app controls `data-agent-hidden`.

Checks:

- Unit: an `act` call that checks an item writes one command with actor `agent`, `(via act)` in its summary, and one undo step.
- Unit: an `act` with a stale `expectedStateVersion` returns `STALE_STATE` and changes nothing.
- Unit: a human click still logs actor `human`.
- Browser (sandbox server, Chrome Canary with WebMCP): the inspector lists 18 tools. `act` checks the item, the activity drawer shows it, and `undo` reverts it.
- Record whether Astryx `Checkbox` and `Button` forward props and refs to a part's `render` element.

Done when: all checks pass.
If Astryx parts do not forward refs, use UI SDK parts styled with Astryx tokens instead, and note the narrow exception to the "No `<div>`" rule in `AGENTS.md` for `src/uisdk/`.

### Stage 1 - Field fixes and new field types

**Goal:** Fix flaws A and B for all widgets, and add the field types the catalog needs.

Scope:

1. Add `renamedFrom` to `bind_data` (spec 4.2).
2. Add `findDependents` and `FIELD_IN_USE`, and run it in `bind_data`, `update_widget`, and `remove_widget` (spec 4.3).
3. Add the in-page human confirmation that lists dependents before a delete (spec 8).
4. Make chart empty states tell the true cause.
5. Add the five field types to `validateValue`, the Field schema, row migration, and minted tool schemas (spec 4.1).
6. Clear references when rows are deleted, in the same change.
7. Move the saved format to version 4, with conversion from version 3 and a backup on failure (spec 4.6).

Checks:

- Reproduce flaw A first: a test renames a field and expects values to survive. It must fail before the fix.
- Reproduce flaw B first: a test removes a field a chart uses and expects `FIELD_IN_USE`. It must fail before the fix.
- Generated tests for each new field type: valid, boundary, and invalid values, through `add_rows`, the form, and a minted tool. All three must accept and reject the same values.
- Conversion tests on real version 3 boards: the three demo boards and the sample board. Every widget, row, minted tool, and log entry is unchanged.
- A corrupted saved board keeps its backup and shows the message.
- Browser: rename a form field in the health-log board, then check that the chart and `log_blood_sugar` still work.

### Stage 2 - Built-in widget types on UI SDK

**Goal:** Every interactive part of the six built-in types is visible to the operate tools.

Scope:

1. Rebuild checklist, form, kanban, table, note, and chart interactions on the UI SDK parts in spec section 7.
2. Name each widget root as a section, so `query` can use `within`.
3. Add `data-agent-confirm` to delete actions, and refuse confirm steps in `allow`.

Checks:

- The existing test suite passes unchanged.
- For each type, a unit test drives one `act` change and checks the log entry and undo.
- Keyboard: every control is reachable and usable by keyboard, checked in the browser.
- Browser, with a live agent in ChatGPT's browser and Canary: the three demo prompts work as before.
- Screenshots of all six types at desktop and phone width, in light and dark mode, compared with today's look.

### Stage 3 - Composed view core

**Goal:** An agent can build a multi-step form and a tabbed layout as a composed view, and mint a tool from it.

Scope:

1. Add the `view` widget type, its renderer, and the node validator.
2. Add `compose_view`, `edit_view`, `read_view`, and `describe_catalog` (spec 6.1).
3. Add the layout nodes (spec 5.1), including the custom `steps` primitive.
4. Add all input nodes (spec 5.3), drafts, and `submit`.
5. Extend `create_form_tool` to views.
6. Add the view outline to `describe_current_state`.
7. Add the "Built by the agent" notice for humans.

Checks:

- Generated trees: valid trees, trees at each limit, and invalid trees (unknown kind, wrong field type, missing field, too deep, too many nodes). Each invalid tree returns `INVALID_CONFIG` with the exact path, and nothing is saved.
- `edit_view`: a failing step leaves the tree unchanged; a passing call is one log entry and one undo step.
- Drafts: input in steps 1-2 of a `steps` node is not logged or saved; `submit` adds exactly one row.
- A minted tool from a view accepts and rejects the same values as its `submit`.
- Browser: new prompt 3 (section 4) works with a live agent.

### Stage 4 - Data display nodes

**Goal:** Agents can build dashboards, calendars, trees, and timelines.

Scope: `text`, `stat`, `meter`, `list`, `grid_table`, `tree`, `calendar`, `timeline`, `chart`, `avatar`, `row_menu`, `confirm`, and `pagination`, including `source` reads from other widgets.

Checks:

- Each node renders its empty, small, and full-limit datasets.
- A node with `source` is read-only: `act` edits are refused.
- `tree` drag-to-nest and `calendar` move each write one `update_rows`, undoable.
- Browser: new prompts 1, 2, and 4 work with a live agent, at desktop and phone width.

### Stage 5 - Complex interaction nodes

**Goal:** Agents can build schedules, boards, plans, and mind maps.

Scope: `schedule`, `lanes`, `gantt`, `canvas`, `mention_text`, `dialog`, `drawer`, `popover`, `hover_card`, `tooltip`, `command`, `toast`, and `swipe_actions`.

Checks:

- Drag, resize, connect, and swipe each write one undoable change, by pointer, touch, keyboard, and `act`.
- A reorder followed by `act` on a row label targets the right row.
- A board that passes 100 snapshot entries still lets the agent reach any widget with `query({ within })`.
- Browser: all seven prompts in section 4 pass in one final run.

## 4. Completion checks for the whole update

The update is complete when all of these pass.

1. **Current prompts**: the wedding, job search, and health log prompts in `README.md` work with a live agent in ChatGPT's browser and in Canary.
2. **New prompts** each build a working result with no code change:
   1. "Set up a team calendar for our four-person design team, with who is out and when."
   2. "Plan my house renovation as a project tree: rooms, then tasks under each room, with checkboxes."
   3. "Make a three-step onboarding form for new clients, and give yourself a tool to add one."
   4. "Give me a dashboard of my job search: applications this week, status counts, and the next interviews."
3. **Automated checks** pass in the sandbox: the flaw A and B tests, the generated tree and field tests, the version 3 to 4 tests, and the existing suite (`npm test`, `npm run lint`, `npm run build`).
4. **Screenshots** show every node kind and built-in type at desktop and phone width.

Report technical checks, browser checks, and anything that still needs human judgment separately.
Mark which runs used a live agent and which used a scripted stand-in.

## 5. Decisions made while writing the spec

These follow from the agreed answers, but were not asked as questions.
Please confirm or change them when you review.

1. A `reference` field names its `target` (`"self"` or a widget id), and allows `multiple: true` for links such as canvas connections.
2. `datetime` input is a Date Picker plus a Time Input, because UI SDK has no combined part.
3. `act` refuses steps on controls marked `data-agent-confirm`, and tells the agent to ask the human or use the undoable static tool, instead of showing a browser dialog.
4. When the human deletes a widget that others read, the page lists the dependents and asks for confirmation. Tool calls are refused instead (spec 8).
5. `add_widget` keeps its six types; `type: "view"` returns a hint to use `compose_view`.
6. The saved key stays `chameleon-board-v1`; only the format version changes.
