import { referenceTargetId } from './references'
import type { BoardDocument, Field, FieldType, Widget } from './types'
import { nodeUses, walkTree } from './view'

/** One widget, or one node of a composed view, that uses another widget's dataset. */
export type Dependent = {
  widgetId: string
  widgetTitle: string
  nodeId?: string
  /** The source dataset's field keys it uses. `_id` means it points to rows. */
  uses: string[]
}

type Use = {
  key: string
  /** The field types the use fits, such as number for a chart y value that is not counted. */
  types?: readonly FieldType[]
}

/** One reader of a dataset: a widget, or one node of a composed view. */
type Reader = { widget: Widget; nodeId?: string; uses: Use[] }

/**
 * What `reader` uses from the dataset of widget `sourceId`: the widget's
 * own uses, then one entry per view node that reads it with `source`.
 * `_id` means it points to rows; `_rows` means a node reads the rows
 * without naming a field, such as a count.
 */
function readersOf(reader: Widget, sourceId: string): Reader[] {
  if (reader.id === sourceId) return []
  const uses: Use[] = []
  if (reader.type === 'chart' && reader.config.sourceWidgetId === sourceId) {
    uses.push({ key: reader.config.xField })
    for (const key of reader.config.yFields) {
      uses.push({ key, types: reader.config.aggregate === 'count' ? undefined : ['number'] })
    }
  }
  for (const field of reader.dataset?.fields ?? []) {
    if (referenceTargetId(field, reader.id) === sourceId) uses.push({ key: '_id' })
  }
  const readers: Reader[] = uses.length > 0 ? [{ widget: reader, uses }] : []
  if (reader.type === 'view') {
    for (const entry of walkTree(reader.config.tree)) {
      if (entry.node.props.source !== sourceId) continue
      const nodeUseList = nodeUses(entry.node).map((use) => ({ key: use.key, types: use.types }))
      readers.push({
        widget: reader,
        nodeId: entry.node.id,
        uses: nodeUseList.length > 0 ? nodeUseList : [{ key: '_rows' }],
      })
    }
  }
  return readers
}

function isSystemKey(key: string): boolean {
  return key.startsWith('_')
}

function toDependent(reader: Reader, keys: string[]): Dependent {
  return {
    widgetId: reader.widget.id,
    widgetTitle: reader.widget.title,
    ...(reader.nodeId ? { nodeId: reader.nodeId } : {}),
    uses: [...new Set(keys)],
  }
}

/**
 * Every widget that uses the dataset of `widgetId`. With `fieldKeys`, only
 * those that use one of these keys, and `uses` lists only those keys.
 */
export function findDependents(
  document: Pick<BoardDocument, 'widgets'>,
  widgetId: string,
  fieldKeys?: readonly string[],
): Dependent[] {
  const only = fieldKeys ? new Set(fieldKeys) : undefined
  const dependents: Dependent[] = []
  for (const widget of document.widgets) {
    for (const reader of readersOf(widget, widgetId)) {
      const keys = reader.uses.map((use) => use.key).filter((key) => !only || only.has(key))
      if (keys.length > 0) dependents.push(toDependent(reader, keys))
    }
  }
  return dependents
}

function brokenUses(uses: Use[], fields: readonly Field[]): string[] {
  const byKey = new Map(fields.map((field) => [field.key, field]))
  return uses
    .filter((use) => {
      if (isSystemKey(use.key)) return false
      const field = byKey.get(use.key)
      if (!field) return true
      return use.types !== undefined && !use.types.includes(field.type)
    })
    .map((use) => use.key)
}

/**
 * The dependents that a change to the fields of `widgetId` would break:
 * a use whose field is gone, or whose new type no longer fits the use.
 * `renames` (old key → new key) moves each use to its new key first, so a
 * rename never breaks a dependent. A use that was already broken before the
 * change does not count, so an old problem never blocks a new change.
 */
export function brokenDependents(
  document: Pick<BoardDocument, 'widgets'>,
  widgetId: string,
  previousFields: readonly Field[],
  nextFields: readonly Field[],
  renames: ReadonlyMap<string, string> = new Map(),
): Dependent[] {
  const dependents: Dependent[] = []
  for (const reader of document.widgets.flatMap((widget) => readersOf(widget, widgetId))) {
    const uses = reader.uses
    const before = new Set(brokenUses(uses, previousFields))
    const moved = uses
      .filter((use) => !before.has(use.key))
      .map((use) => ({ ...use, key: renames.get(use.key) ?? use.key }))
    const after = brokenUses(moved, nextFields)
    if (after.length > 0) {
      // Report the key the dependent uses today, before any rename.
      const reverse = new Map([...renames].map(([from, to]) => [to, from]))
      dependents.push(toDependent(reader, after.map((key) => reverse.get(key) ?? key)))
    }
  }
  return dependents
}

/**
 * The quoted titles of the widgets that depend, one per widget. Several
 * nodes of one view can each read the same widget; people see the view once.
 */
export function dependentNames(dependents: readonly Dependent[]): string[] {
  const seen = new Map<string, string>()
  for (const dependent of dependents) {
    if (!seen.has(dependent.widgetId)) seen.set(dependent.widgetId, `“${dependent.widgetTitle}”`)
  }
  return [...seen.values()]
}
