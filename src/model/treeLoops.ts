import { rowLabel } from './references'
import type { Field, Row, Widget } from './types'
import { walkTree } from './view'

/*
 * A tree node shows rows under other rows through a parent field. A row
 * must never sit under itself or under a row that is inside it: the tree
 * could not draw it, and the row would vanish from the top. Every path that
 * sets a parent value checks the change here first.
 */

/** The field keys of widget `ownerId`'s rows that a tree node uses as its parentField. */
export function treeParentKeys(widgets: readonly Widget[], ownerId: string): Set<string> {
  const keys = new Set<string>()
  for (const widget of widgets) {
    if (widget.type !== 'view') continue
    for (const { node } of walkTree(widget.config.tree)) {
      if (node.kind !== 'tree' || typeof node.props.parentField !== 'string') continue
      const reads = typeof node.props.source === 'string' ? node.props.source : widget.id
      if (reads === ownerId) keys.add(node.props.parentField)
    }
  }
  return keys
}

/** One new parent value: row `rowId` gets `value` (a row id, or nothing) in field `key`. */
export type ParentChange = { rowId: string; key: string; value: unknown }

/**
 * Why these changes would put a row under itself or under a row inside it,
 * or undefined when they are safe. `changes` holds every value the change
 * sets; only the keys in `parentKeys` count.
 */
export function treeLoopMessage(
  rows: readonly Row[],
  fields: Field[],
  parentKeys: ReadonlySet<string>,
  changes: readonly ParentChange[],
): string | undefined {
  const byId = new Map(rows.map((row) => [row._id, row]))
  const name = (id: string) => {
    const row = byId.get(id)
    return `“${row ? rowLabel(fields, row) : id}”`
  }
  for (const key of parentKeys) {
    const mine = changes.filter((change) => change.key === key)
    if (mine.length === 0) continue
    const parentOf = new Map<string, string>()
    for (const row of rows) {
      const parent = row[key]
      if (typeof parent === 'string') parentOf.set(row._id, parent)
    }
    for (const change of mine) {
      if (typeof change.value === 'string') parentOf.set(change.rowId, change.value)
      else parentOf.delete(change.rowId)
    }
    for (const change of mine) {
      if (typeof change.value !== 'string') continue
      if (change.value === change.rowId) {
        return `${name(change.rowId)} cannot go under itself. Pick another parent, or leave the parent empty to put it at the top.`
      }
      // Walk up from the new parent. Reaching the moved row means the new parent is inside it.
      const seen = new Set<string>()
      let current: string | undefined = change.value
      while (current !== undefined && !seen.has(current)) {
        if (current === change.rowId) {
          return `${name(change.rowId)} cannot go under ${name(change.value)}, because ${name(change.value)} is inside ${name(change.rowId)}. Move ${name(change.value)} out first, or pick another parent.`
        }
        seen.add(current)
        current = parentOf.get(current)
      }
    }
  }
  return undefined
}
