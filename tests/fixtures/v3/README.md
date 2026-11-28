# Version 3 saved boards

These files are real `chameleon-board-v1` values saved by the version 3 code (commit `e7d891c`).
They were captured by running the tool calls and hand edits of `.cursor/skills/verify-chameleon/scripts/record-day6-demo.mjs` in Vitest, then copying `localStorage`.

- `sample.json`: Load a sample board.
- `wedding.json`: the wedding planner, with the human's kanban move, checklist check, and RSVP edit.
- `job-search.json`: the job search tracker, with the dark compact theme.
- `health-log.json`: the health log form, the chart that reads it, the minted `log_blood_sugar` tool, three logged readings, and one undo.

Do not regenerate them with newer code. The conversion tests need version 3 data.
