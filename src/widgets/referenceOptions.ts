import { rowLabel } from '../model/references'
import type { Field, Widget } from '../model/types'

/** The rows a reference field may point to, as picker options with readable labels. */
export function referenceOptions(
  field: Field,
  widgets: readonly Widget[],
  ownerId: string,
): Array<{ value: string; label: string }> {
  const targetId = field.target === 'self' ? ownerId : field.target
  const target = widgets.find((widget) => widget.id === targetId)
  if (!target?.dataset) return []
  const dataset = target.dataset
  return dataset.rows.map((row) => ({
    value: row._id,
    label: rowLabel(dataset.fields, row),
  }))
}
