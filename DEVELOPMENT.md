# Development

Chameleon uses npm packages.
All installs, tests, linters, builds, dev servers, and deploys run inside one Docker Sandbox.
Never run `npm`, `npx`, `node`, `vite`, `vitest`, or `wrangler` on the host Mac.
Host-side file editing, Git, sandbox management, and browser checks are fine.

## Sandbox

| Item | Value |
|---|---|
| Name | `chameleon` |
| Kind | `shell` (Docker Sandboxes microVM, managed with `sbx`) |
| Workspace | `/Users/shiang/projects/ribbons-digital/chameleon` (the only workspace) |
| Dev server | `npm run dev`, which listens on `0.0.0.0:4711` inside the sandbox |
| Published port | `127.0.0.1:4711` on the host, mapped to sandbox port `4711` |
| Local URL | `http://127.0.0.1:4711` |

Reuse this sandbox for every task, thread, and branch in this checkout.
Create it only once.
Before you create it, run `sbx ls --json` and check that no sandbox already has this workspace.

```bash
sbx create --name chameleon --publish 127.0.0.1:4711:4711 shell /Users/shiang/projects/ribbons-digital/chameleon
```

If the port mapping is missing, add it:

```bash
sbx ports chameleon --publish 127.0.0.1:4711:4711
```

## Run a command

```bash
sbx exec --workdir /Users/shiang/projects/ribbons-digital/chameleon chameleon <command>
```

`sbx exec` also starts a stopped sandbox.
A local sandbox stops when no `sbx exec` is attached.
So keep one foreground `sbx exec` running while you need the dev server.

| Task | Command (after `sbx exec --workdir <workspace> chameleon`) |
|---|---|
| Install from the lockfile | `npm ci` |
| Dev server (keep it running) | `npm run dev` |
| Tests | `npm test` |
| Lint | `npm run lint` |
| Build | `npm run build` |
| Deploy to Cloudflare Workers | `npm run deploy` |

The dev server's hot reload picks up edits made on the host, because the workspace is shared.

## Stop and start

- Stop the dev server with Ctrl+C in its terminal.
- Stop the sandbox with `sbx stop chameleon`. This keeps its data, but does not free its disk space.
- Start it again with any `sbx exec` command.

## Deploy

`npm run deploy` runs `wrangler deploy` inside the sandbox.
Wrangler needs a Cloudflare login or an API token inside the sandbox.
Do not deploy from the host.

## Browser checks

- Open `http://127.0.0.1:4711` in a host browser. The port is published on host loopback only.
- The verify skill (`.cursor/skills/verify-chameleon/`) runs inside the sandbox and drives the same dev server. See its `SKILL.md`.

## UI SDK

All `@ui-sdk/*` imports live in `src/uisdk/`.
A test (`tests/uisdk/containment.test.ts`) fails if any other file imports them.
UI SDK is a young beta, so each upgrade runs all checks.
