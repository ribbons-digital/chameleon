---
status: accepted
---

# Chameleon owns UI composition; UI SDK supplies behaviors and the operate tools

Agents need to build interfaces outside the six built-in widget types without code changes.
UI SDK (`@ui-sdk/core`, beta) cannot do this.
Its `snapshot`, `query`, and `act` tools only operate controls that are already rendered, and it has no UI description format or renderer.
So Chameleon defines its own composed view: a tree of view nodes from an approved catalog, validated and saved through the same change gate as every other board change.
UI SDK supplies the interaction behaviors inside those nodes and the operate tools that let agents use them.
Astryx stays the visual system.

## Considered options

- **UI SDK alone.** Rejected: it operates UI but cannot add UI, so the six-type limit would remain.
- **Let agents write HTML or code.** Rejected: saved boards would run unchecked agent code on every reload.
- **Replace Astryx with UI SDK's default styles.** Rejected: it would change the agreed look, and UI SDK has no table or chart.

## Consequences

- Chameleon owns and versions the catalog and the composed-view format, including their validation and migration.
- The operate tools see only controls built on UI SDK building blocks, so Astryx-only parts are invisible to them unless they are wrapped.
- UI SDK is a young beta, so all its imports stay in one adapter folder to keep upgrades contained.
