import type { InputSchema } from '@mcp-b/webmcp-types'
import { z } from 'zod'
import {
  err,
  formatZodIssues,
  safeRun,
  staleStateError,
  type ToolErr,
  type ToolOk,
} from './result'
import type { RegisterableTool } from './modelContext'
import { awaitMintedSync } from './mintedSync'

export type JsonSchema = Record<string, unknown>

export function toDraft7Schema(schema: z.ZodType): JsonSchema {
  const json = z.toJSONSchema(schema, {
    target: 'draft-7',
    reused: 'inline',
    io: 'input',
    unrepresentable: 'any',
  }) as JsonSchema
  if (!json.$schema) {
    json.$schema = 'http://json-schema.org/draft-07/schema#'
  }
  return json
}

export function makeTool<I>(def: {
  name: string
  description: string
  input: z.ZodType<I>
  /** Runs on the raw arguments before the schema check, for a refusal with a better hint. */
  precheck?: (raw: unknown) => ToolErr | undefined
  handler: (input: I) => ToolOk<object> | ToolErr
}): RegisterableTool {
  const inputSchema = toDraft7Schema(def.input) as InputSchema
  return {
    name: def.name,
    description: def.description,
    inputSchema,
    async execute(raw) {
      const parsed = def.input.safeParse(raw ?? {})
      let result: ToolOk<object> | ToolErr
      const refused = def.precheck?.(raw)
      if (refused) {
        result = refused
      } else if (!parsed.success) {
        result = err(
          'INVALID_INPUT',
          'Arguments failed schema validation.',
          formatZodIssues(parsed.error),
        )
      } else {
        const expected =
          parsed.data &&
          typeof parsed.data === 'object' &&
          'expectedStateVersion' in parsed.data
            ? (parsed.data as { expectedStateVersion?: number })
                .expectedStateVersion
            : undefined
        result = staleStateError(expected) ?? safeRun(() => def.handler(parsed.data))
      }
      await awaitMintedSync()
      return { content: [{ type: 'text', text: JSON.stringify(result) }] }
    },
  }
}
