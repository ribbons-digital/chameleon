import { referenceTargetId } from './references'
import type { BoardDocument, Field, Widget } from './types'

/** One widget (or, from Stage 3, one view node) that uses another widget's dataset. */
export type Dependent = {
  widgetId: string
  widgetTitle: string
  nodeId?: string
  /** The source dataset's field keys it uses. `_id` means it points to rows. */
  uses: string[]
}

type Use = {
  key: string
  /** The use needs a number field, such as a chart y value that is not counted. */
  needsNumber?: boolean
}

/** What `reader` uses from the dataset of widget `sourceId`. */
function usesOf(reader: Widget, sourceId: string): Use[] {
  if (reader.id === sourceId) return []
  const uses: Use[] = []
  if (reader.type === 'chart' && reader.config.sourceWidgetId === sourceId) {
    uses.push({ key: reader.config.xField })
    for (const key of reader.config.yFields) {
      uses.push({ key, needsNumber: reader.config.aggregate !== 'count' })
    }
  }
  for (const field of reader.dataset?.fields ?? []) {
    if (referenceTargetId(field, reader.id) === sourceId) uses.push({ key: '_id' })
  }
  return uses
}

function isSystemKey(key: string): boolean {
  return key.startsWith('_')
}

function toDependent(reader: Widget, keys: string[]): Dependent {
  return {
    widgetId: reader.id,
    widgetTitle: reader.title,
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
  for (const reader of document.widgets) {
    const keys = usesOf(reader, widgetId)
      .map((use) => use.key)
      .filter((key) => !only || only.has(key))
    if (keys.length > 0) dependents.push(toDependent(reader, keys))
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
      return use.needsNumber === true && field.type !== 'number'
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
  for (const reader of document.widgets) {
    const uses = usesOf(reader, widgetId)
    if (uses.length === 0) continue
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
