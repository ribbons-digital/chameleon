import { toLocalDateTime, withLocalOffset } from '../model/fields'
import type { Field, Widget } from '../model/types'
import { referenceOptions } from './referenceOptions'

/**
 * How a person edits a table cell:
 * `toggle` flips a yes-or-no cell, `pick` opens a list of choices, and
 * `text` edits the value as text in place.
 */
export type CellKind = 'toggle' | 'pick' | 'text'

export function cellKind(field: Field): CellKind {
  if (field.type === 'boolean') return 'toggle'
  if (field.type === 'select' || field.type === 'multi_select' || field.type === 'reference') {
    return 'pick'
  }
  return 'text'
}

type Board = { widgets: readonly Widget[]; ownerId: string }

const YES = new Set(['true', 'yes', 'y', '1', 'x', '✓'])
const NO = new Set(['false', 'no', 'n', '0'])

function same(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function listOf(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
}

/**
 * The text a cell holds for editing, copying, and the agent: the stored value
 * in a form that `cellValueFromText` reads back. Reference cells show the
 * linked rows' names, not their ids.
 */
export function cellText(field: Field, value: unknown, board: Board): string {
  if (value === undefined || value === null) return ''
  switch (field.type) {
    case 'boolean':
      return value === true ? 'Yes' : 'No'
    case 'datetime':
      return typeof value === 'string' ? toLocalDateTime(value) : String(value)
    case 'multi_select':
      return Array.isArray(value) ? value.join(', ') : String(value)
    case 'reference': {
      const options = referenceOptions(field, board.widgets, board.ownerId)
      const ids = Array.isArray(value) ? value.map(String) : [String(value)]
      return ids
        .map((id) => options.find((option) => option.value === id)?.label ?? id)
        .join(', ')
    }
    default:
      return String(value)
  }
}

/**
 * Turns typed or pasted text into a value for a field. The store still
 * checks the result; this only reads the common ways people write values,
 * such as "yes" for a yes-or-no cell or an option in another case.
 * Empty text clears the cell.
 */
export function cellValueFromText(field: Field, text: string, board: Board): unknown {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  switch (field.type) {
    case 'boolean': {
      const lower = trimmed.toLowerCase()
      if (YES.has(lower)) return true
      if (NO.has(lower)) return false
      return trimmed
    }
    case 'select':
      return (field.options ?? []).find((option) => same(option, trimmed)) ?? trimmed
    case 'multi_select':
      return listOf(trimmed).map(
        (part) => (field.options ?? []).find((option) => same(option, part)) ?? part,
      )
    case 'reference': {
      const options = referenceOptions(field, board.widgets, board.ownerId)
      const ids = listOf(trimmed).map(
        (part) =>
          options.find((option) => option.value === part)?.value ??
          options.find((option) => same(option.label, part))?.value ??
          part,
      )
      return field.multiple ? ids : ids[0]
    }
    case 'datetime':
      return withLocalOffset(trimmed) ?? trimmed
    case 'text':
      return text
    default:
      return trimmed
  }
}
