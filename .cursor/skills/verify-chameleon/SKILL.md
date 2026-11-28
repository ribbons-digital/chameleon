---
name: verify-chameleon
description: Drive the Chameleon Vite/React canvas the way a user does. Open or name a workspace; add and rename widgets; drag, resize, and edit them; review activity; undo, reset, and prove localStorage persistence. Use when proving a Chameleon UI change, before claiming a board mutation works, or when a PR touches src/App.tsx, src/grid, src/store, or src/widgets.
---

# Verify Chameleon

Chameleon is a single-route web canvas. A user sees a header with Add widget, Rename board, Undo last change, and Reset canvas; an empty canvas with copy-prompt buttons; Show activity; and a footer version line. There is no login. State lives in the browser under localStorage key `chameleon-board-v1`. `Load a sample board` places a note and a table so hand-edit recipes have widgets.

This skill is for agents that need to prove a change on the running page. Unit tests in `tests/` do not count as proof. Do not call Zustand setters, do not seed localStorage by hand, and do not drive a board whose Chrome profile this run did not make.

WebMCP tools (`document.modelContext`) are not a user path in this browser. Stable Chrome here shows the dismissable `WebMCP not detected in this browser` banner and a token like `22 tools ready`. Do not treat tool calls as verification of the canvas. The header `Add widget` menu places a note, checklist, or table by hand (titles `New note`, `New checklist`, `New table`); kanban, chart, form, and composed view widgets still need an agent host and are out of scope for this skill.

Each `browser` command opens Chrome against this run's profile, does the work, and closes it. Open editors, menus, and the activity list are React state, not persisted. Finish those in one command (`browser note`, `browser cell`, `browser menu`, `browser rename`, `browser rename-widget`, or a click with follow-up flags). Layout, cells, and the command log persist, so drag, reload, and undo can be separate commands.

## Launch

Chameleon uses npm, so this harness (Node and Playwright) runs only inside the `chameleon` Docker Sandbox, never on the host Mac.
It refuses to run on macOS.
`DEVELOPMENT.md` has the sandbox name, its workspace, and the dev server commands.

1. Start the dev server in the sandbox, in its own terminal, and leave it running.
   A local sandbox stops when no `sbx exec` is attached, so this foreground command also keeps the sandbox up.

   ```bash
   sbx exec --workdir /Users/shiang/projects/ribbons-digital/chameleon chameleon npm run dev
   ```

2. Run each harness command through `sbx exec`, from the host:

   ```bash
   CC="sbx exec --workdir /Users/shiang/projects/ribbons-digital/chameleon -e CHAMELEON_VERIFY_RUN=${CHAMELEON_VERIFY_RUN:-$(date +%s)} chameleon .cursor/skills/verify-chameleon/scripts/control-chameleon"
   $CC launch
   ```

Ready when `launch` prints `"ok": true` and `"url": "http://127.0.0.1:4711/"`.
`launch` does not start a server.
It checks that the sandbox dev server answers, and it makes a fresh Chrome profile at `/tmp/chameleon-verify/<run>/chrome-profile` inside the sandbox.
If the harness `scripts/node_modules` is missing, `launch` runs `npm install` for it, inside the sandbox.
Chrome must exist inside the sandbox; set `CHROME_PATH` if it is not at a listed path.

Teardown is `control-chameleon cleanup`.
It deletes the run's Chrome profile and state, and leaves the dev server running.
It does not delete `.cursor/skills/verify-chameleon/artifacts/`.

Runs share the one sandbox dev server, but each run has its own Chrome profile, so board state never mixes.
Give each run a distinct `CHAMELEON_VERIFY_RUN`.
`CHAMELEON_VERIFY_PORT` picks a different sandbox port only when a second server runs there.
Never drive a run whose `state.json` this run did not write.

For a check from the host Mac, open `http://127.0.0.1:4711` in a host browser.
The sandbox publishes that port on host loopback only.

## Doctor

```bash
control-chameleon doctor
control-chameleon doctor --expect-empty
control-chameleon doctor --expect-sample
```

Doctor is read-only. Run it first whenever the page looks wrong.

It checks:

- `GET` of the URL in `/tmp/chameleon-verify/<run>/state.json` returns HTTP 2xx.
- The page shows the `CHAMELEON` mark, a region named `Widget canvas`, and buttons named `Add widget`, `Rename board`, `Undo last change`, and `Reset canvas`.
- The URL and profile match this run. If they do not, stop. That is someone else's session.

`--expect-empty` also requires the first-load board:

- Heading `Untitled workspace`
- Heading `What are you working on?`
- Buttons `Copy wedding planner prompt` and `Load a sample board`
- Buttons `Add widget` and `Rename board`
- Activity copy `Drag, edit, or ask an agent to create the first activity entry.`
- Footer matching `state vN · 0 commands` (middle dot is `·`). A fresh profile is `v0`. Reset increments `N` and clears the log, so stale agents can detect that the board was replaced.
- `Undo last change` disabled

`--expect-sample` requires headings `A canvas that listens` and `What happens next` after `Load a sample board`.

A board that still has commands will fail `--expect-empty`. Use `Reset canvas` or a new run id.

## Drive

Put `scripts` on `PATH` as in Launch, then run the commands in `features/` verbatim.

Stable handles:

| What | Handle |
|---|---|
| App identity | text `CHAMELEON` |
| Board title | heading level 1, seed value `Untitled workspace` |
| Canvas | region `Widget canvas` |
| Welcome note | heading `A canvas that listens` |
| Next-steps table | heading `What happens next` |
| Undo | button `Undo last change` |
| Reset | button `Reset canvas` |
| Activity toggle | button `Show activity` / `Hide activity` |
| Empty activity | `Drag, edit, or ask an agent to create the first activity entry.` |
| Empty activity list | `No activity yet` |
| After a move | `Latest: Moved “A canvas that listens”` (curly quotes) |
| After a resize | `Latest: Resized “A canvas that listens”` |
| After a note edit | `Latest: Edited note “A canvas that listens”` |
| After a table edit | `Latest: Edited “What happens next”` |
| After add row | `Latest: Added a row to “What happens next”` |
| After delete widget | `Latest: Removed “A canvas that listens”` |
| After undo | `Latest: Undid: Moved “A canvas that listens”` |
| Version line | `state vN · M commands` |
| Unhosted token | `22 tools ready` (15 static tools, 4 view tools, and 3 operate tools) |
| Unhosted banner | `WebMCP not detected in this browser` |
| Banner dismiss | button `Dismiss` |
| Delete widget | button `Delete A canvas that listens` |
| Add table row | button `Add row` |
| Note editor | textbox `Note markdown` |
| Edit populated note | button `Edit note` (rendered markdown remains clickable) |
| Seed table cell | button whose name is the cell text, then textbox `Step` |
| Empty canvas | heading `What are you working on?` |
| Copy wedding prompt | button `Copy wedding planner prompt`, then `Copied` |
| Sample board | button `Load a sample board` |
| Add widget | `browser menu --name "Add widget" --item Note` (also `Checklist`, `Table`) |
| After add widget | `Latest: Added note “New note”` |
| Rename board | `browser rename --value "<name>"` (button `Rename board`, textbox `Board name`, Enter) |
| After rename | `Latest: Renamed board to “<name>”` |
| Rename widget | `browser rename-widget --name "<old>" --value "<new>"` |
| After widget rename | `Latest: Renamed “<old>” to “<new>”` |
| Measure widget box | `browser measure --name <heading>` |
| Viewport | `--width` and `--height` on any `browser` command (default 1400x900) |

Drag from `header.widget-drag-handle` (the card header, including the heading). Resize from that card's `.react-resizable-handle` (southeast corner). Clicking markdown or a table cell does not drag; the grid cancels drag on `textarea`, `input`, `button`, and `[role="checkbox"]`.

```bash
control-chameleon browser reset --wait-text "What are you working on?"
control-chameleon browser assert --role button --name "Undo last change" --disabled
control-chameleon browser click --role button --name "Load a sample board" --wait-text "Latest: Loaded a sample board"
control-chameleon browser drag --name "A canvas that listens" --dx 320 --dy 0 --wait-text "Latest: Moved “A canvas that listens”"
control-chameleon browser resize --name "A canvas that listens" --dx 80 --dy 80 --wait-text "Latest: Resized “A canvas that listens”"
control-chameleon browser note --name "A canvas that listens" --markdown "Edited from verification." --wait-text "Latest: Edited note “A canvas that listens”"
control-chameleon browser cell --from "Your agent reads the board" --value "Hand edits land in the log" --wait-text "Latest: Edited “What happens next”"
control-chameleon browser menu --name "Add widget" --item Checklist --wait-text "Latest: Added checklist “New checklist”"
control-chameleon browser rename --value "Audit board" --wait-text "Latest: Renamed board to “Audit board”"
control-chameleon browser click --role button --name "Show activity" --wait-text "Renamed board to “Audit board”" --aria-snapshot artifacts/review-activity/activity.aria.txt --screenshot artifacts/review-activity/activity.png
control-chameleon browser snapshot --aria --path artifacts/open-canvas/home.aria.txt
control-chameleon browser screenshot --path artifacts/open-canvas/home.png
control-chameleon browser storage --path artifacts/open-canvas/board.json
control-chameleon browser measure --name "A canvas that listens" --width 375 --height 812
```

Relative `--path`, `--aria-snapshot`, and `--screenshot` values resolve to `.cursor/skills/verify-chameleon/`. One Chrome profile is locked per run. Do not run two `browser` commands in parallel against the same `CHAMELEON_VERIFY_RUN`.

Read the feature map before driving. Cover the entry points the map lists for the feature you claim. An unreachable entry is a skip with the attempted command, not a pass through a different path.

## Evidence

Proof lives in `.cursor/skills/verify-chameleon/artifacts/<feature>/`. Keep it after cleanup.

A passing proof has:

1. The user action (click, drag, resize, type, reload) and the resulting screen, not only the final screen.
2. An ARIA snapshot and a screenshot that show the `CHAMELEON` mark plus the widget titles or activity line you assert.
3. For persistence, the activity line after reload plus a dump of `chameleon-board-v1` from that same profile. The dump is a side-effect check. It is not a substitute for the visible footer.
4. The feature file id and entry point in the artifact names or the command log.

Do not write localStorage yourself, do not use Vitest as the live proof, and do not screenshot a board you did not launch.

## Cleanup

```bash
$CC cleanup
```

Deletes `/tmp/chameleon-verify/<run>/chrome-profile` and `state.json` inside the sandbox.
Leaves the dev server and `artifacts/` in place.
After cleanup, confirm the screenshot and ARIA files still exist.

If launch or doctor fails, run cleanup before retrying the same run id so the next launch can recreate the profile.

## Helpers

`scripts/control-chameleon` is a shell wrapper around `scripts/control-chameleon.mjs`. `scripts/package.json` installs `playwright-core` and is verification scaffolding, not app runtime.

Chrome binary: `CHROME_PATH`, else `/usr/local/bin/google-chrome`, else `/usr/bin/google-chrome-stable`. Headed Chrome: `CHAMELEON_VERIFY_HEADED=1`.
