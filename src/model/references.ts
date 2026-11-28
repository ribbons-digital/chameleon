import type { ValueContext } from './fields'
import type { Field, Row, Widget } from './types'

/** The widget id a reference field points to, given the widget that owns the field. */
export function referenceTargetId(field: Field, ownerId: string): string | undefined {
  if (field.type !== 'reference' || !field.target) return undefined
  return field.target === 'self' ? ownerId : field.target
}

/**
 * The value context for rows of one widget: a reference must name a row that
 * exists in its target. `ownRows` replaces the owner's rows when a change is
 * still being prepared.
 */
export function referenceContext(
  widgets: readonly Widget[],
  ownerId: string,
  ownRows?: readonly Row[],
): ValueContext {
  return {
    rowIdsFor: (field) => {
      const targetId = referenceTargetId(field, ownerId)
      if (!targetId) return undefined
      const rows =
        targetId === ownerId && ownRows
          ? ownRows
          : widgets.find((widget) => widget.id === targetId)?.dataset?.rows
      return rows ? new Set(rows.map((row) => row._id)) : undefined
    },
  }
}

/**
 * Removes references to deleted rows of `targetId` from every widget, in place.
 * Call it inside the same mutation as the delete, so one undo restores both.
 * Returns how many row values changed.
 */
export function clearReferences(
  widgets: Widget[],
  targetId: string,
  deletedRowIds: ReadonlySet<string>,
): number {
  let cleared = 0
  for (const widget of widgets) {
    if (!widget.dataset) continue
    const fields = widget.dataset.fields.filter(
      (field) => referenceTargetId(field, widget.id) === targetId,
    )
    if (fields.length === 0) continue
    for (const row of widget.dataset.rows) {
      for (const field of fields) {
        const value = row[field.key]
        if (Array.isArray(value)) {
          const kept = value.filter((id) => !deletedRowIds.has(String(id)))
          if (kept.length === value.length) continue
          if (kept.length === 0) delete row[field.key]
          else row[field.key] = kept
          cleared += 1
        } else if (typeof value === 'string' && deletedRowIds.has(value)) {
          delete row[field.key]
          cleared += 1
        }
      }
    }
  }
  return cleared
}

export type ReferenceTargetIssue = {
  code: 'WIDGET_NOT_FOUND' | 'INVALID_CONFIG'
  message: string
  details: { fieldKey: string; target: string }
}

/** Checks that each reference field points to a widget that has rows. */
export function checkReferenceTargets(
  widgets: readonly Widget[],
  fields: readonly Field[],
): ReferenceTargetIssue | undefined {
  for (const field of fields) {
    if (field.type !== 'reference' || !field.target || field.target === 'self') continue
    const details = { fieldKey: field.key, target: field.target }
    const target = widgets.find((widget) => widget.id === field.target)
    if (!target) {
      return {
        code: 'WIDGET_NOT_FOUND',
        message: `Reference field "${field.key}" targets "${field.target}", but no widget has that id.`,
        details,
      }
    }
    if (!target.dataset) {
      return {
        code: 'INVALID_CONFIG',
        message: `Reference field "${field.key}" targets “${target.title}”, which is a note and has no rows.`,
        details,
      }
    }
  }
  return undefined
}

/** A short human label for a row: its first non-empty text value. */
export function rowLabel(fields: Field[], row: Row): string {
  for (const field of fields) {
    if (field.type !== 'text' && field.type !== 'select') continue
    const value = row[field.key]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return 'Untitled row'
}
