import { fieldsByKey, validateValue, type ValueContext } from './fields'
import type { Field, Row } from './types'

/**
 * Moves rows to a new field list. A kept key keeps its value, re-checked for
 * the new type. A key renamed with `renames` (new key → old key) takes the old
 * key's value. A removed key drops. A value that fails the new type clears.
 */
export function migrateRows(
  rows: Row[],
  previousFields: Field[],
  nextFields: Field[],
  options: { renames?: ReadonlyMap<string, string>; context?: ValueContext } = {},
): Row[] {
  const previous = fieldsByKey(previousFields)
  return rows.map((row) => {
    const next: Row = {
      _id: row._id,
      _createdAt: row._createdAt,
      _updatedAt: row._updatedAt,
      _createdBy: row._createdBy,
    }
    for (const field of nextFields) {
      const sourceKey = options.renames?.get(field.key) ?? field.key
      if (!previous.has(sourceKey)) continue
      const raw = row[sourceKey]
      if (raw === undefined) continue
      const result = validateValue(field, raw, options.context)
      if (result.ok && result.value !== undefined) {
        next[field.key] = result.value
      }
    }
    return next
  })
}

export function uniqueFieldKeys(fields: Field[]): string | undefined {
  const seen = new Set<string>()
  for (const field of fields) {
    if (seen.has(field.key)) return field.key
    seen.add(field.key)
  }
  return undefined
}
