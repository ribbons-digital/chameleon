import { z } from 'zod'
import { ROW_ID_PATTERN, WIDGET_ID_PATTERN } from './ids'
import type { Field, FieldType } from './types'

export const FIELD_TYPES = [
  'text',
  'number',
  'date',
  'select',
  'boolean',
  'url',
  'time',
  'datetime',
  'multi_select',
  'color',
  'reference',
] as const satisfies readonly FieldType[]

const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}$/
const REFERENCE_TARGET = new RegExp(
  `^(?:self|${WIDGET_ID_PATTERN.source.slice(1, -1)})$`,
)

const fieldShape = {
  key: z
    .string()
    .regex(FIELD_KEY)
    .describe('Stable snake_case identity for this field.'),
  label: z.string().min(1).max(60).describe('Display name shown on the widget.'),
  type: z
    .enum(FIELD_TYPES)
    .describe(
      'Value type. time is "HH:mm" (24-hour). datetime is ISO 8601 with an offset. color is "#rrggbb". select and multi_select require options. reference requires target and stores row ids.',
    ),
  required: z.boolean().default(false),
  options: z
    .array(z.string().min(1))
    .min(1)
    .max(30)
    .optional()
    .describe('Required when type is "select" or "multi_select"; forbidden otherwise.'),
  target: z
    .string()
    .regex(REFERENCE_TARGET)
    .optional()
    .describe(
      'Required when type is "reference": "self" for rows of this widget, or another widget id. Forbidden otherwise.',
    ),
  multiple: z
    .boolean()
    .optional()
    .describe('Reference fields only. true stores an array of row ids instead of one.'),
  description: z.string().max(200).optional(),
}

type FieldLike = {
  type: FieldType
  options?: string[]
  target?: string
  multiple?: boolean
}

function hasOptions(type: FieldType): boolean {
  return type === 'select' || type === 'multi_select'
}

function refineField(field: FieldLike, context: z.RefinementCtx) {
  if (hasOptions(field.type) && !field.options) {
    context.addIssue({
      code: 'custom',
      path: ['options'],
      message: 'Select and multi_select fields require options.',
    })
  }
  if (!hasOptions(field.type) && field.options) {
    context.addIssue({
      code: 'custom',
      path: ['options'],
      message: 'Only select and multi_select fields can define options.',
    })
  }
  if (field.options && new Set(field.options).size !== field.options.length) {
    context.addIssue({
      code: 'custom',
      path: ['options'],
      message: 'Select options must be unique.',
    })
  }
  if (field.type === 'reference' && !field.target) {
    context.addIssue({
      code: 'custom',
      path: ['target'],
      message: 'Reference fields require target: "self" or a widget id.',
    })
  }
  if (field.type !== 'reference' && field.target !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['target'],
      message: 'Only reference fields can define target.',
    })
  }
  if (field.type !== 'reference' && field.multiple !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['multiple'],
      message: 'Only reference fields can define multiple.',
    })
  }
}

export const fieldSchema = z.object(fieldShape).strict().superRefine(refineField)

/** A field as bind_data accepts it: a field plus an optional rename source. */
export const bindFieldSchema = z
  .object({
    ...fieldShape,
    renamedFrom: z
      .string()
      .regex(FIELD_KEY)
      .optional()
      .describe(
        'Rename: the existing key this field replaces. Its values move to the new key, and charts, config, and the minted tool follow.',
      ),
  })
  .strict()
  .superRefine(refineField)

export type ParsedField = z.infer<typeof fieldSchema>

export const CHECKLIST_FIELDS: Field[] = [
  { key: 'text', label: 'Item', type: 'text', required: true },
  { key: 'done', label: 'Done', type: 'boolean', required: false },
  { key: 'due', label: 'Due', type: 'date', required: false },
  { key: 'note', label: 'Note', type: 'text', required: false },
]

export function fieldsByKey(fields: Field[]): Map<string, Field> {
  return new Map(fields.map((field) => [field.key, field]))
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const LOOSE_TIME = /^(\d{1,2}):(\d{2})$/
export const COLOR_PATTERN = /^#[0-9a-f]{6}$/
const LOOSE_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|([+-])(\d{2}):(\d{2}))$/

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** A local date and time ("yyyy-mm-ddTHH:mm") with this browser's offset added. */
export function withLocalOffset(local: string): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(local)
  if (!match) return undefined
  const [, y, m, d, hh = '00', mm = '00', ss = '00'] = match
  const date = new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss))
  if (Number.isNaN(date.getTime())) return undefined
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  const abs = Math.abs(offset)
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/** A datetime value as the local "yyyy-mm-ddTHH:mm" that a date and time picker shows. */
export function toLocalDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value.slice(0, 16)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function isRealDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

export function isDateTimeWithOffset(value: string): boolean {
  const match = DATETIME.exec(value)
  if (!match) return false
  const [, y, mo, d, h, mi, s, , , oh, om] = match
  if (!isRealDate(Number(y), Number(mo), Number(d))) return false
  if (Number(h) > 23 || Number(mi) > 59) return false
  if (s !== undefined && Number(s) > 59) return false
  if (oh !== undefined && (Number(oh) > 23 || Number(om) > 59)) return false
  return true
}

function isEmptyList(field: Field, value: unknown): boolean {
  return (
    (field.type === 'multi_select' || field.type === 'reference') &&
    Array.isArray(value) &&
    value.length === 0
  )
}

export function coerceValue(field: Field, value: unknown): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (isEmptyList(field, value)) return undefined

  switch (field.type) {
    case 'text':
      if (typeof value === 'string') return value
      if (typeof value === 'number' || typeof value === 'boolean') return String(value)
      return value
    case 'number':
      if (typeof value === 'number') return value
      if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) return parsed
      }
      return value
    case 'date':
      if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return value.toISOString().slice(0, 10)
      }
      if (typeof value === 'string') {
        if (DATE_ONLY.test(value)) return value
        const parsed = new Date(value)
        if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10)
      }
      return value
    case 'select':
      return typeof value === 'string' ? value.trim() : value
    case 'boolean':
      if (typeof value === 'boolean') return value
      if (value === 'true') return true
      if (value === 'false') return false
      return value
    case 'url':
      return value
    case 'time': {
      if (typeof value !== 'string') return value
      const match = LOOSE_TIME.exec(value)
      return match ? `${pad(Number(match[1]))}:${match[2]}` : value
    }
    case 'datetime':
      if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? value : value.toISOString()
      }
      if (typeof value === 'string' && DATE_ONLY.test(value)) {
        return withLocalOffset(value) ?? value
      }
      return value
    case 'multi_select':
      if (typeof value === 'string') return [value.trim()]
      if (Array.isArray(value)) {
        return value.map((item) => (typeof item === 'string' ? item.trim() : item))
      }
      return value
    case 'color': {
      if (typeof value !== 'string' || !LOOSE_COLOR.test(value)) return value
      const hex = value.slice(1).toLowerCase()
      return hex.length === 3
        ? `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
        : `#${hex}`
    }
    case 'reference':
      return value
    default: {
      const _exhaustive: never = field.type
      return _exhaustive
    }
  }
}

export type ValueOk = { ok: true; value: unknown }
export type ValueErr = { ok: false; message: string }

/**
 * Board facts that a value check needs. Without it, a reference value is
 * checked for its form only; with it, every id must name a row that exists.
 */
export type ValueContext = {
  /** Row ids of a reference field's target, or undefined if the target is gone. */
  rowIdsFor: (field: Field) => ReadonlySet<string> | undefined
}

function referenceIds(field: Field, value: unknown): string[] | ValueErr {
  const expected = field.multiple
    ? `Field "${field.key}" must be an array of row ids (r_...).`
    : `Field "${field.key}" must be one row id (r_...).`
  if (field.multiple) {
    if (!Array.isArray(value)) return { ok: false, message: expected }
    if (!value.every((id) => typeof id === 'string' && ROW_ID_PATTERN.test(id))) {
      return { ok: false, message: expected }
    }
    if (new Set(value).size !== value.length) {
      return { ok: false, message: `Field "${field.key}" lists a row id more than once.` }
    }
    return value as string[]
  }
  if (typeof value !== 'string' || !ROW_ID_PATTERN.test(value)) {
    return { ok: false, message: expected }
  }
  return [value]
}

export function validateValue(
  field: Field,
  value: unknown,
  context?: ValueContext,
): ValueOk | ValueErr {
  const coerced = coerceValue(field, value)
  if (coerced === undefined) {
    if (field.required) {
      return { ok: false, message: `Field "${field.key}" is required.` }
    }
    return { ok: true, value: undefined }
  }

  switch (field.type) {
    case 'text':
      if (typeof coerced !== 'string') {
        return { ok: false, message: `Field "${field.key}" must be text.` }
      }
      if (coerced.length > 2000) {
        return { ok: false, message: `Field "${field.key}" must be 2000 characters or fewer.` }
      }
      return { ok: true, value: coerced }
    case 'number':
      if (typeof coerced !== 'number' || !Number.isFinite(coerced)) {
        return { ok: false, message: `Field "${field.key}" must be a finite number.` }
      }
      return { ok: true, value: coerced }
    case 'date':
      if (typeof coerced !== 'string' || !DATE_ONLY.test(coerced)) {
        return { ok: false, message: `Field "${field.key}" must be a date (yyyy-mm-dd).` }
      }
      return { ok: true, value: coerced }
    case 'select':
      if (!field.options?.includes(String(coerced))) {
        return {
          ok: false,
          message: `Field "${field.key}" must be one of: ${(field.options ?? []).join(', ')}.`,
        }
      }
      return { ok: true, value: coerced }
    case 'boolean':
      if (typeof coerced !== 'boolean') {
        return { ok: false, message: `Field "${field.key}" must be true or false.` }
      }
      return { ok: true, value: coerced }
    case 'url': {
      if (typeof coerced !== 'string') {
        return { ok: false, message: `Field "${field.key}" must be an http(s) URL.` }
      }
      try {
        const url = new URL(coerced)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
          return { ok: false, message: `Field "${field.key}" must be an http(s) URL.` }
        }
      } catch {
        return { ok: false, message: `Field "${field.key}" must be an http(s) URL.` }
      }
      return { ok: true, value: coerced }
    }
    case 'time':
      if (typeof coerced !== 'string' || !TIME_PATTERN.test(coerced)) {
        return {
          ok: false,
          message: `Field "${field.key}" must be a 24-hour time (HH:mm), such as 09:05.`,
        }
      }
      return { ok: true, value: coerced }
    case 'datetime':
      if (typeof coerced !== 'string' || !isDateTimeWithOffset(coerced)) {
        return {
          ok: false,
          message: `Field "${field.key}" must be an ISO 8601 date and time with an offset, such as 2026-11-28T09:30:00Z.`,
        }
      }
      return { ok: true, value: coerced }
    case 'multi_select': {
      const options = field.options ?? []
      const message = `Field "${field.key}" must be a list of unique values from: ${options.join(', ')}.`
      if (!Array.isArray(coerced)) return { ok: false, message }
      if (!coerced.every((item) => typeof item === 'string' && options.includes(item))) {
        return { ok: false, message }
      }
      if (new Set(coerced).size !== coerced.length) return { ok: false, message }
      return { ok: true, value: coerced }
    }
    case 'color':
      if (typeof coerced !== 'string' || !COLOR_PATTERN.test(coerced)) {
        return {
          ok: false,
          message: `Field "${field.key}" must be a hex color (#rrggbb), such as #1a2b3c.`,
        }
      }
      return { ok: true, value: coerced }
    case 'reference': {
      const ids = referenceIds(field, coerced)
      if (!Array.isArray(ids)) return ids
      if (context) {
        const known = context.rowIdsFor(field)
        if (!known) {
          return {
            ok: false,
            message: `Field "${field.key}" points to a widget that no longer exists.`,
          }
        }
        const missing = ids.filter((id) => !known.has(id))
        if (missing.length > 0) {
          return {
            ok: false,
            message: `Field "${field.key}" names rows that do not exist in its target: ${missing.join(', ')}.`,
          }
        }
      }
      return { ok: true, value: coerced }
    }
    default: {
      const _exhaustive: never = field.type
      return _exhaustive
    }
  }
}

export type RowIssue = {
  index: number
  fieldKey?: string
  issue: string
}

export function parseRowValues(
  fields: Field[],
  values: Record<string, unknown>,
  options: { index: number; partial: boolean; context?: ValueContext },
):
  | { ok: true; values: Record<string, unknown> }
  | { ok: false; issues: RowIssue[] } {
  const known = fieldsByKey(fields)
  const issues: RowIssue[] = []
  const next: Record<string, unknown> = {}

  for (const key of Object.keys(values)) {
    if (!known.has(key)) {
      issues.push({
        index: options.index,
        fieldKey: key,
        issue: `Unknown field key "${key}".`,
      })
    }
  }

  for (const field of fields) {
    if (options.partial && !Object.prototype.hasOwnProperty.call(values, field.key)) {
      continue
    }
    const raw = values[field.key]
    const result = validateValue(field, raw, options.context)
    if (!result.ok) {
      issues.push({
        index: options.index,
        fieldKey: field.key,
        issue: result.message,
      })
      continue
    }
    if (result.value !== undefined) next[field.key] = result.value
  }

  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, values: next }
}
