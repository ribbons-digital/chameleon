import { z } from 'zod'
import { useBoardStore } from '../../store/boardStore'
import {
  getAgentBridge,
  UI_SDK_AGENT_TOOLS,
  type AgentStep,
  type OperateToolDefinition,
} from '../../uisdk/agent'
import { toDraft7Schema } from '../makeTool'
import type { RegisterableTool } from '../modelContext'
import { awaitMintedSync } from '../mintedSync'
import {
  currentVersion,
  err,
  formatZodIssues,
  staleStateError,
} from '../result'
import { ExpectedStateVersion, Rationale } from '../schemas'
import {
  OPERATE_TOOL_NAMES,
  type OperateToolName,
} from '../staticToolNames'

/** Added to each UI SDK description (spec 6.2). */
export const OPERATE_DESCRIPTION_SUFFIX =
  ' Call describe_current_state first. Use this to use controls inside widgets; use the static and view tools to create or restructure widgets.'

/**
 * Agents guessed action names (`check` for `setChecked`). Each control in
 * snapshot or query lists its real action names, so act says to read them.
 */
export const ACT_NAMES_NOTE =
  ' Read each control\'s action names from snapshot or query before you call act (for example setValue, setChecked, press, next). Do not guess them; an unknown action name fails.'

const ActExtras = z.object({
  rationale: Rationale,
  expectedStateVersion: ExpectedStateVersion,
})

type InputSchema = RegisterableTool['inputSchema']

function textResult(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }] }
}

function messageOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown)
}

function definition(name: OperateToolName): OperateToolDefinition {
  const found = UI_SDK_AGENT_TOOLS.find((tool) => tool.name === name)
  if (!found) {
    throw new Error(`UI SDK agentTools has no "${name}" tool.`)
  }
  return found
}

/** UI SDK's `act` schema, plus Chameleon's optional `rationale` and `expectedStateVersion`. */
function actInputSchema(base: Record<string, unknown>): InputSchema {
  const extras = toDraft7Schema(ActExtras) as {
    properties: Record<string, unknown>
  }
  return {
    ...base,
    properties: {
      ...(base.properties as Record<string, unknown>),
      ...extras.properties,
    },
  } as InputSchema
}

// One `act` call at a time: each call is one act group in the gate, so a
// second call must not open its group while the first is still running.
let actQueue: Promise<unknown> = Promise.resolve()

async function runAct(raw: unknown) {
  const input =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const { rationale, expectedStateVersion, ...call } = input
  const extras = ActExtras.safeParse({ rationale, expectedStateVersion })
  if (!extras.success) {
    return err(
      'INVALID_INPUT',
      'Arguments failed schema validation.',
      formatZodIssues(extras.error),
    )
  }
  // Checked before any step runs, so a stale call changes nothing.
  const stale = staleStateError(extras.data.expectedStateVersion)
  if (stale) return stale

  const store = useBoardStore.getState()
  store.beginActGroup(extras.data.rationale)
  let result: Record<string, unknown>
  let entries = 0
  try {
    result = await getAgentBridge().act(call as { steps: AgentStep[] })
  } catch (thrown) {
    result = { ok: false, error: { step: 0, message: messageOf(thrown) } }
  } finally {
    entries = useBoardStore.getState().endActGroup().entries
  }
  return {
    ...withExplainedRefusal(result),
    ...(entries > 1 ? { note: splitNote(entries) } : {}),
    stateVersion: currentVersion(),
  }
}

const REFUSED_CONFIRM = /The person said no to "([^"]*)"\./

/**
 * `allow` refuses every step on a control marked `data-agent-confirm`
 * (src/uisdk/agent.ts), and the bridge words that as if the person said no.
 * Nobody was asked, so say what to do instead (spec 6.2).
 */
export function explainRefusal(message: string): string {
  return message.replace(
    REFUSED_CONFIRM,
    (_all, confirm: string) =>
      `Needs a person: "${confirm}". The act tool never does this. Ask the person to do it on the board, or use delete_rows for a row or remove_widget for a widget; undo can reverse those.`,
  )
}

function withExplainedRefusal(result: Record<string, unknown>): Record<string, unknown> {
  const error = result.error as { step?: number; message?: unknown } | undefined
  if (!error || typeof error.message !== 'string') return result
  return { ...result, error: { ...error, message: explainRefusal(error.message) } }
}

/** Shown when another change landed while this act call ran (spec 6.2). */
function splitNote(entries: number): string {
  return `Another change happened while this act call ran, so the activity log shows this call as ${entries} entries. Each one is its own undo step.`
}

function makeOperateTool(name: OperateToolName): RegisterableTool {
  const base = definition(name)
  const annotations = {
    readOnlyHint: name === 'snapshot',
    untrustedContentHint: true,
  }
  const description = `${base.description}${OPERATE_DESCRIPTION_SUFFIX}${name === 'act' ? ACT_NAMES_NOTE : ''}`

  if (name === 'act') {
    return {
      name,
      description,
      annotations,
      inputSchema: actInputSchema(base.inputSchema),
      async execute(raw) {
        const run = actQueue.then(() => runAct(raw))
        actQueue = run.catch(() => undefined)
        const result = await run
        await awaitMintedSync()
        return textResult(result)
      },
    }
  }

  return {
    name,
    description,
    annotations,
    inputSchema: base.inputSchema as InputSchema,
    async execute(raw) {
      const bridge = getAgentBridge()
      try {
        return textResult(
          name === 'snapshot'
            ? bridge.snapshot()
            : await bridge.query((raw ?? {}) as Parameters<typeof bridge.query>[0]),
        )
      } catch (thrown) {
        return textResult({ error: messageOf(thrown) })
      }
    },
  }
}

export const OPERATE_TOOLS: RegisterableTool[] = OPERATE_TOOL_NAMES.map(
  makeOperateTool,
)
