import { z } from 'zod'
import { CHECKLIST_FIELDS, fieldsByKey } from './fields'
import { LIMITS } from './limits'
import { renameTreeFields, validateTree } from './view'
import type {
  Actor,
  ChartConfig,
  ChartWidget,
  ChecklistConfig,
  ChecklistWidget,
  DataSet,
  Field,
  FormConfig,
  FormWidget,
  GridPosition,
  KanbanConfig,
  KanbanWidget,
  NoteConfig,
  NoteWidget,
  TableConfig,
  TableWidget,
  ViewConfig,
  ViewWidget,
  Widget,
  WidgetConfig,
  WidgetType,
} from './types'

export const tableConfigSchema = z
  .object({
    columnOrder: z.array(z.string()).optional(),
    sort: z
      .object({
        field: z.string(),
        dir: z.enum(['asc', 'desc']),
      })
      .optional(),
    rowNumbers: z.boolean().default(false),
  })
  .strict()

export const kanbanConfigSchema = z
  .object({
    groupByField: z.string(),
    cardTitleField: z.string(),
    cardDetailFields: z.array(z.string()).max(3).default([]),
    columnOrder: z.array(z.string()).optional(),
  })
  .strict()

export const checklistConfigSchema = z
  .object({
    showCompleted: z.boolean().default(true),
    sortBy: z.enum(['manual', 'due', 'created']).default('manual'),
    showProgress: z.boolean().default(true),
  })
  .strict()

export const chartConfigSchema = z
  .object({
    chartType: z.enum(['line', 'bar', 'area', 'pie']),
    xField: z.string(),
    yFields: z.array(z.string()).min(1).max(4),
    sourceWidgetId: z.string().optional(),
    aggregate: z.enum(['none', 'sum', 'count', 'avg']).default('none'),
  })
  .strict()

export const noteConfigSchema = z
  .object({
    markdown: z.string().max(LIMITS.noteMarkdown).default(''),
    variant: z.enum(['plain', 'callout']).default('plain'),
  })
  .strict()

export const formConfigSchema = z
  .object({
    description: z.string().max(300).optional(),
    submitLabel: z.string().min(1).max(30).default('Add entry'),
    showRecentSubmissions: z.number().int().min(0).max(10).default(3),
  })
  .strict()

/** A composed view's config. The tree is checked by `validateTree` (src/model/view.ts). */
export const viewConfigSchema = z
  .object({
    tree: z.unknown(),
    description: z.string().max(300).optional(),
  })
  .strict()

export const configSchemas = {
  table: tableConfigSchema,
  kanban: kanbanConfigSchema,
  checklist: checklistConfigSchema,
  chart: chartConfigSchema,
  note: noteConfigSchema,
  form: formConfigSchema,
  view: viewConfigSchema,
} as const

export type ConfigIssue = {
  code: 'INVALID_CONFIG' | 'FIELD_NOT_FOUND' | 'WIDGET_NOT_FOUND'
  message: string
  details?: unknown
}

/** Widget types with a default config. A composed view always starts from its tree. */
export type DefaultConfigType = Exclude<WidgetType, 'view'>

const defaultConfigs: Record<DefaultConfigType, WidgetConfig> = {
  table: { rowNumbers: false },
  kanban: {
    groupByField: 'status',
    cardTitleField: 'title',
    cardDetailFields: [],
  },
  checklist: {
    showCompleted: true,
    sortBy: 'manual',
    showProgress: true,
  },
  chart: {
    chartType: 'bar',
    xField: '_createdAt',
    yFields: ['value'],
    aggregate: 'none',
  },
  note: { markdown: '', variant: 'plain' },
  form: { submitLabel: 'Add entry', showRecentSubmissions: 3 },
}

export function defaultConfig(type: DefaultConfigType): WidgetConfig {
  return structuredClone(defaultConfigs[type])
}

export function defaultDataset(type: WidgetType, fields?: Field[]) {
  if (type === 'note') return null
  if (type === 'checklist') {
    return { fields: structuredClone(CHECKLIST_FIELDS), rows: [] }
  }
  return { fields: fields ? structuredClone(fields) : [], rows: [] }
}

function referencedKeys(type: WidgetType, config: WidgetConfig): string[] {
  switch (type) {
    case 'table': {
      const table = config as TableConfig
      return [
        ...(table.columnOrder ?? []),
        ...(table.sort ? [table.sort.field] : []),
      ]
    }
    case 'kanban': {
      const kanban = config as KanbanConfig
      return [
        kanban.groupByField,
        kanban.cardTitleField,
        ...kanban.cardDetailFields,
      ]
    }
    case 'chart': {
      const chart = config as ChartConfig
      return [chart.xField, ...chart.yFields].filter((key) => !key.startsWith('_'))
    }
    case 'checklist':
    case 'note':
    case 'form':
    // A view's inputs are checked by `checkTree`, which also names the node.
    case 'view':
      return []
    default: {
      const _exhaustive: never = type
      return _exhaustive
    }
  }
}

/**
 * The same config with every field key renamed (`renames`: old key → new key).
 * Keys that are not renamed stay as they are.
 */
export function renameConfigKeys(
  type: WidgetType,
  config: WidgetConfig,
  renames: ReadonlyMap<string, string>,
): WidgetConfig {
  const rename = (key: string) => renames.get(key) ?? key
  switch (type) {
    case 'table': {
      const table = config as TableConfig
      return {
        ...table,
        ...(table.columnOrder ? { columnOrder: table.columnOrder.map(rename) } : {}),
        ...(table.sort ? { sort: { ...table.sort, field: rename(table.sort.field) } } : {}),
      }
    }
    case 'kanban': {
      const kanban = config as KanbanConfig
      return {
        ...kanban,
        groupByField: rename(kanban.groupByField),
        cardTitleField: rename(kanban.cardTitleField),
        cardDetailFields: kanban.cardDetailFields.map(rename),
      }
    }
    case 'chart': {
      const chart = config as ChartConfig
      return {
        ...chart,
        xField: rename(chart.xField),
        yFields: chart.yFields.map(rename),
      }
    }
    case 'view': {
      const view = config as ViewConfig
      return { ...view, tree: renameTreeFields(view.tree, renames) }
    }
    case 'checklist':
    case 'note':
    case 'form':
      return config
    default: {
      const _exhaustive: never = type
      return _exhaustive
    }
  }
}

export function validateConfig(
  type: WidgetType,
  config: unknown,
  fields?: Field[],
): { config: WidgetConfig } | { error: ConfigIssue } {
  const schema = configSchemas[type]
  const parsed = schema.safeParse(config ?? {})
  if (!parsed.success) {
    return {
      error: {
        code: 'INVALID_CONFIG',
        message: parsed.error.issues.map((issue) => issue.message).join('; '),
        details: z.toJSONSchema(schema, {
          target: 'draft-7',
          reused: 'inline',
        }),
      },
    }
  }

  const next = parsed.data as WidgetConfig
  const knownFields = fields ?? []

  if (type === 'view') {
    const view = next as { tree: unknown; description?: string }
    const checked = validateTree(view.tree, knownFields)
    if (!checked.ok) {
      const { issue } = checked
      return {
        error: {
          code: issue.code,
          message: issue.message,
          details: {
            path: issue.path,
            ...(issue.nodeId ? { nodeId: issue.nodeId } : {}),
            ...(issue.expected ? { expected: issue.expected } : {}),
          },
        },
      }
    }
    return { config: { ...view, tree: checked.tree } as ViewConfig }
  }

  if (type === 'kanban' && knownFields.length > 0) {
    const kanban = next as KanbanConfig
    const group = knownFields.find((field) => field.key === kanban.groupByField)
    if (!group) {
      return {
        error: {
          code: 'FIELD_NOT_FOUND',
          message: `Kanban groupByField "${kanban.groupByField}" is not in the schema.`,
          details: { missingKey: kanban.groupByField },
        },
      }
    }
    if (group.type !== 'select') {
      return {
        error: {
          code: 'INVALID_CONFIG',
          message: 'Kanban groupByField must be a select field.',
          details: z.toJSONSchema(kanbanConfigSchema, {
            target: 'draft-7',
            reused: 'inline',
          }),
        },
      }
    }
  }

  if (type === 'chart') {
    const chart = next as ChartConfig
    if (chart.aggregate !== 'count' && knownFields.length > 0) {
      const lookup = fieldsByKey(knownFields)
      for (const key of chart.yFields) {
        if (key.startsWith('_')) continue
        const field = lookup.get(key)
        if (field && field.type !== 'number') {
          return {
            error: {
              code: 'INVALID_CONFIG',
              message: `Chart yField "${key}" must be a number field (except when aggregate is "count").`,
              details: z.toJSONSchema(chartConfigSchema, {
                target: 'draft-7',
                reused: 'inline',
              }),
            },
          }
        }
      }
    }
  }

  if (knownFields.length > 0) {
    const lookup = fieldsByKey(knownFields)
    for (const key of referencedKeys(type, next)) {
      if (!lookup.has(key)) {
        return {
          error: {
            code: 'FIELD_NOT_FOUND',
            message: `Config references field key "${key}" that is not in the schema.`,
            details: { missingKey: key },
          },
        }
      }
    }
  }

  return { config: next }
}

export function mergeConfig(
  current: WidgetConfig,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...current }
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete next[key]
    } else {
      next[key] = value
    }
  }
  return next
}

export function createWidget(input: {
  id: string
  type: WidgetType
  title: string
  position: GridPosition
  config: WidgetConfig
  dataset: DataSet | null
  createdAt: string
  updatedAt: string
  lastModifiedBy: Actor
}): Widget {
  switch (input.type) {
    case 'note':
      return {
        ...input,
        type: 'note',
        config: input.config as NoteConfig,
        dataset: null,
      } satisfies NoteWidget
    case 'table':
      return {
        ...input,
        type: 'table',
        config: input.config as TableConfig,
        dataset: input.dataset ?? { fields: [], rows: [] },
      } satisfies TableWidget
    case 'kanban':
      return {
        ...input,
        type: 'kanban',
        config: input.config as KanbanConfig,
        dataset: input.dataset ?? { fields: [], rows: [] },
      } satisfies KanbanWidget
    case 'checklist': {
      const checklistFields = input.dataset?.fields ?? []
      const hasFixedChecklistFields = CHECKLIST_FIELDS.every((required) =>
        checklistFields.some(
          (field) =>
            field.key === required.key && field.type === required.type,
        ),
      )
      return {
        ...input,
        type: 'checklist',
        config: input.config as ChecklistConfig,
        dataset: {
          // The schema is fixed, so an empty or partial persisted schema heals here.
          fields: hasFixedChecklistFields
            ? checklistFields
            : structuredClone(CHECKLIST_FIELDS),
          rows: input.dataset?.rows ?? [],
        },
      } satisfies ChecklistWidget
    }
    case 'chart':
      return {
        ...input,
        type: 'chart',
        config: input.config as ChartConfig,
        dataset: input.dataset ?? { fields: [], rows: [] },
      } satisfies ChartWidget
    case 'form':
      return {
        ...input,
        type: 'form',
        config: input.config as FormConfig,
        dataset: input.dataset ?? { fields: [], rows: [] },
      } satisfies FormWidget
    case 'view':
      return {
        ...input,
        type: 'view',
        config: input.config as ViewConfig,
        dataset: input.dataset ?? { fields: [], rows: [] },
      } satisfies ViewWidget
    default: {
      const _exhaustive: never = input.type
      return _exhaustive
    }
  }
}
