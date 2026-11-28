# AGENTS.md

Project-specific guidance for AI coding agents.

<!-- ASTRYX:START -->
Astryx v0.5.0 · 163 components
CLI: run every command as `npx astryx <cmd>` (shown below as `astryx ...`).

SETUP (once, in your app entry e.g. main.tsx) — without these, components render unstyled:
  import "@astryxdesign/core/reset.css";
  import "@astryxdesign/core/astryx.css";

WORKFLOW — discover, don't guess. Before writing UI:
1. `astryx build "<idea>"` — START HERE: returns a kit (closest [page] + [block]s + [component]s). No args = full playbook.
2. `astryx template <name> [--skeleton]` — scaffold the [page]/[block]s it named, or study their layout. Templates are reference code.
3. `astryx component <Name>` — props + examples for every component you use.

RULES:
- No <div> — components do all layout/spacing, page frame included.
- Frame first: read `astryx docs layout` before writing any page or screen — page frame, region widths, breakpoint behavior.
- Dense data = rows (Table, List/Item), never Card-wrapped list items; Card is for standalone widgets. Status = StatusDot/Token; Badge = counts only.
- Custom styling: component props first; else style/className with tokens — var(--color-*|--spacing-*|--radius-*). No raw hex/px. (No StyleX/Tailwind compiler here — don't use xstyle/utility classes.)
- Tokens for every value (`astryx docs tokens`). Brand/accent belongs in the theme (`astryx theme list` / `theme add <slug>`, or `astryx theme template` for a custom one) — never override --color-* in :root.
- SELF-CHECK before you finish: re-read the file and replace any raw <div>/<span> layout, imported .css/@apply, or hardcoded value (#hex, 16px) with the component or a token (var(--color-*|--spacing-*|…)). If unsure a component/prop exists, run `astryx component <Name>` / `astryx search "<thing>"`; don't hand-roll CSS.

MORE CLI:
  search "<query>"   find any component / hook / doc / template / block
  component --list   163 components by category
  template --list    page + block recipes
  docs <topic>       browser-support, cli-integrations, color, elevation, getting-started, icons, illustrations, internationalization, layout, migration, motion, principles, shape, spacing, styling-libraries, styling, theme, tokens, typography, working-with-ai
  swizzle <Name>     eject component source for deep customization
  upgrade --apply    run after any @astryxdesign/core bump
<!-- ASTRYX:END -->

## UI SDK (`src/uisdk/` only)

- Only `src/uisdk/` imports `@ui-sdk/*`. `tests/uisdk/containment.test.ts` enforces this.
- Before you use UI SDK, read `node_modules/@ui-sdk/react/docs/llms.txt` and the agent docs at https://ui-sdk.dev/docs/agents/llms.txt.
- Astryx is the look; UI SDK is the behavior. Use Astryx tokens and Astryx visuals (for example `useIndicator`) inside UI SDK parts.
- Exception to "No <div>": inside `src/uisdk/` only, a UI SDK part may render its own element, and a raw `<span>` may hold an Astryx visual.
  Reason: Astryx `CheckboxInput` does not forward props and the ref to one DOM element, so it cannot be a UI SDK part's `render` element.
- Astryx forwarding, checked in Stage 2 (forwarding means props and the ref reach one DOM element, so it can be a part's `render` element):
  - Forward: `Button`, `IconButton`, and `Card`.
  - Do not forward: `CheckboxInput`, `TextInput`, `NumberInput`, `Selector`, `Switch`, `DateInput`, and `TextArea`.
  - For an input that does not forward, render the UI SDK part's own element and give it the Astryx input look with `inputBoxLook` from `src/uisdk/inputBox.ts`.
- Style those elements with tokens only (`var(--color-*)`, `var(--radius-*)`, `var(--spacing-*)`). No raw hex or px.
- A UI SDK change callback's `details.source === "agent"` means actor `agent`; use `actorFromSource` from `src/uisdk/source.ts`.
