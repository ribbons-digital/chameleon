/**
 * The UI SDK agent bridge. Only `src/uisdk/` imports `@ui-sdk/*` (spec 2.7).
 *
 * The bridge lists the UI SDK controls on the page and runs `act` steps on
 * them. Chameleon registers the three operate tools itself, through its own
 * registry (src/webmcp/tools/operate.ts), so it does not call UI SDK's
 * `registerTools`.
 */
import { agentTools, createAgent } from '@ui-sdk/react/agent'

export type { AgentComponent, AgentStep } from '@ui-sdk/react/agent'

export type AgentBridge = ReturnType<typeof createAgent>

export type OperateToolDefinition = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/** UI SDK's own tool definitions for `act`, `query`, and `snapshot`. */
export const UI_SDK_AGENT_TOOLS: readonly OperateToolDefinition[] =
  agentTools as unknown as OperateToolDefinition[]

let bridge: AgentBridge | undefined

/**
 * Returns the one bridge for this page, and creates it on first use.
 * Call it before the first render, so it hears every control as it mounts.
 *
 * `allow` refuses any step on a control marked `data-agent-confirm`: those
 * need a person, and the undoable static tools cover the same changes.
 */
export function getAgentBridge(): AgentBridge {
  bridge ??= createAgent({ allow: (step) => !step.confirm })
  return bridge
}
