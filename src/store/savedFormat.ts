import { FIELD_TYPES } from '../model/fields'
import type { BoardDocument, Command } from '../model/types'
import { migrateDocument } from './migrateDocument'

/**
 * The saved board format. Version 4 adds the five field types (time,
 * datetime, multi_select, color, reference) and the composed view widget
 * type (`view`). A version 3 board is already a
 * valid version 4 board, so conversion only checks its shape and keeps every
 * widget, row, minted tool, and log entry as it is.
 */
export const SAVED_FORMAT_VERSION = 4

export type SavedBoard = {
  document: BoardDocument
  commands: Command[]
}

type Check = (value: unknown) => boolean

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isString: Check = (value) => typeof value === 'string'
const isNumber: Check = (value) => typeof value === 'number' && Number.isFinite(value)

const WIDGET_TYPES = new Set(['table', 'kanban', 'checklist', 'chart', 'note', 'form', 'view'])
const KNOWN_FIELD_TYPES = new Set<string>(FIELD_TYPES)

function isPosition(value: unknown): boolean {
  return isObject(value) && ['x', 'y', 'w', 'h'].every((key) => isNumber(value[key]))
}

function isField(value: unknown): boolean {
  return (
    isObject(value) &&
    isString(value.key) &&
    isString(value.label) &&
    typeof value.type === 'string' &&
    KNOWN_FIELD_TYPES.has(value.type)
  )
}

/** A view node: an id, a kind, props, and children that are nodes too. */
function isViewNode(value: unknown, depth = 0): boolean {
  if (!isObject(value) || depth > 64) return false
  if (!isString(value.id) || !isString(value.kind) || !isObject(value.props)) return false
  return (
    value.children === undefined ||
    (Array.isArray(value.children) &&
      value.children.every((child) => isViewNode(child, depth + 1)))
  )
}

function isRow(value: unknown): boolean {
  return isObject(value) && isString(value._id)
}

function isWidget(value: unknown): boolean {
  if (!isObject(value)) return false
  if (!isString(value.id) || !isString(value.title)) return false
  if (typeof value.type !== 'string' || !WIDGET_TYPES.has(value.type)) return false
  if (!isPosition(value.position) || !isObject(value.config)) return false
  if (value.type === 'note') return value.dataset === null || value.dataset === undefined
  if (value.type === 'view' && !isViewNode(value.config.tree)) return false
  const dataset = value.dataset
  return (
    isObject(dataset) &&
    Array.isArray(dataset.fields) &&
    dataset.fields.every(isField) &&
    Array.isArray(dataset.rows) &&
    dataset.rows.every(isRow)
  )
}

function isMintedRecord(value: unknown): boolean {
  return (
    isObject(value) &&
    isString(value.toolName) &&
    isString(value.widgetId) &&
    isString(value.description)
  )
}

function isCommand(value: unknown): boolean {
  return (
    isObject(value) &&
    isNumber(value.seq) &&
    isString(value.action) &&
    isString(value.summary) &&
    (value.actor === 'human' || value.actor === 'agent') &&
    Array.isArray(value.inversePatches)
  )
}

function isDocument(value: unknown): value is BoardDocument {
  if (!isObject(value)) return false
  const theme = value.theme
  return (
    isString(value.title) &&
    isObject(theme) &&
    isString(theme.name) &&
    isString(theme.mode) &&
    isString(theme.density) &&
    isNumber(value.stateVersion) &&
    isNumber(value.humanEditsSinceLastDescribe) &&
    Array.isArray(value.widgets) &&
    value.widgets.every(isWidget) &&
    Array.isArray(value.mintedTools) &&
    value.mintedTools.every(isMintedRecord)
  )
}

/** True when a saved state has the version 3 and version 4 shape. */
export function isSavedBoard(value: unknown): value is SavedBoard {
  return (
    isObject(value) &&
    isDocument(value.document) &&
    Array.isArray(value.commands) &&
    value.commands.every(isCommand)
  )
}

function commandPatchesAreSafe(command: Command): boolean {
  return !command.inversePatches.some((patch) => patch.path.includes('content'))
}

/**
 * Converts a saved state of any older version to version 4. Returns
 * undefined when it cannot, so the caller can keep a backup and start empty.
 */
export function convertSavedBoard(
  persisted: unknown,
  version: number,
): SavedBoard | undefined {
  if (version === 3 || version === SAVED_FORMAT_VERSION) {
    return isSavedBoard(persisted) ? persisted : undefined
  }
  if (version < 3) {
    // Versions 1 and 2 predate datasets on every widget; this path is unchanged.
    try {
      const raw = (isObject(persisted) ? persisted : {}) as {
        document?: unknown
        commands?: unknown
      }
      const commands = Array.isArray(raw.commands)
        ? (raw.commands as Command[]).filter(
            (command) => isCommand(command) && commandPatchesAreSafe(command),
          )
        : []
      const converted = { document: migrateDocument(raw.document), commands }
      return isSavedBoard(converted) ? converted : undefined
    } catch {
      return undefined
    }
  }
  // A newer version than this app knows.
  return undefined
}
