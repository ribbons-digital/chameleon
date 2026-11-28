import {
  applyPatches,
  enablePatches,
  produce,
  produceWithPatches,
  type Draft,
} from 'immer'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import {
  BOARD_STORAGE_KEY,
  backUpUnreadableBoard,
  boardPersistStorage,
} from './persistStorage'
import {
  convertSavedBoard,
  isSavedBoard,
  SAVED_FORMAT_VERSION,
  type SavedBoard,
} from './savedFormat'
import { LIMITS } from '../model/limits'
import type {
  Actor,
  BoardDocument,
  Command,
  MutationMeta,
} from '../model/types'
import {
  createSampleDocument,
  createSampleWidgets,
  initialDocument,
} from './migrateDocument'

enablePatches()

const now = () => new Date().toISOString()

/**
 * An open `act` group (spec 6.2). While it is open, each mutation marked
 * `viaAct` applies to the board at once, but its log entry waits: the group
 * closes into one command, so one `act` call is one log entry and one undo
 * step. Any other change while the group is open (human, static tool, minted
 * tool, undo) first closes the pending steps into their own command, so undo
 * order stays true. Later steps of the same call then start a new entry.
 * Kept outside the store state so it is never persisted.
 */
type ActGroup = {
  rationale?: string
  /** Pending steps, not yet in the command log. */
  summaries: string[]
  actions: string[]
  inversePatches: Command['inversePatches']
  /** Commands this act call has already written to the log. */
  entries: number
}

let openActGroup: ActGroup | undefined

export const VIA_ACT_SUFFIX = ' (via act)'

export type ActGroupResult = {
  /** The last command this act call wrote, if anything changed. */
  command?: Command
  /** How many log entries the act call became: 0, 1, or more when interleaved. */
  entries: number
}

/** Moves the open group's pending steps into one command. Leaves the group open. */
function takePendingActCommand(seq: number): Command | undefined {
  const group = openActGroup
  if (!group || group.summaries.length === 0) return undefined
  const kinds = [...new Set(group.actions)]
  const command: Command = {
    seq,
    at: now(),
    actor: 'agent',
    action: kinds.length === 1 ? kinds[0] : 'act',
    summary: `${group.summaries.join('; ')}${VIA_ACT_SUFFIX}`,
    rationale: group.rationale,
    inversePatches: group.inversePatches,
    undone: false,
  }
  group.summaries = []
  group.actions = []
  group.inversePatches = []
  group.entries += 1
  return command
}

/** The empty board shown after a saved board could not be opened. */
function emptySavedBoard(): SavedBoard {
  return { document: structuredClone(initialDocument), commands: [] }
}

type BoardStore = {
  document: BoardDocument
  commands: Command[]
  mutate: (
    meta: MutationMeta,
    recipe: (draft: Draft<BoardDocument>) => void,
  ) => number
  undo: (actor?: Actor, rationale?: string) => Command | undefined
  reset: () => void
  loadSample: () => void
  resetHumanEditCount: () => number
  /** Starts collecting agent mutations into one `act` command. */
  beginActGroup: (rationale?: string) => void
  /** Writes the pending `act` command, if anything changed, and closes the group. */
  endActGroup: () => ActGroupResult
}

export const useBoardStore = create<BoardStore>()(
  persist(
    (set, get) => ({
      document: structuredClone(initialDocument),
      commands: [],

      mutate: (meta, recipe) => {
        const { viaAct, ...commandMeta } = meta
        const current = get()
        let nextVersion = current.document.stateVersion
        let document: BoardDocument
        let inversePatches: Command['inversePatches']
        try {
          const produced = produceWithPatches(
            current.document,
            (draft: Draft<BoardDocument>) => {
              recipe(draft)
              if (meta.actor === 'human') {
                draft.humanEditsSinceLastDescribe += 1
              }
              draft.stateVersion += 1
            },
          )
          document = produced[0]
          inversePatches = produced[2]
          const meaningful = produced[1].filter(
            (patch) =>
              patch.path[0] !== 'stateVersion' &&
              patch.path[0] !== 'humanEditsSinceLastDescribe',
          )
          if (meaningful.length === 0) {
            return nextVersion
          }
        } catch {
          return nextVersion
        }
        nextVersion = document.stateVersion
        if (openActGroup && viaAct) {
          // Later inverse patches go first, so undo rewinds the newest step first.
          openActGroup.inversePatches = [
            ...inversePatches,
            ...openActGroup.inversePatches,
          ]
          openActGroup.summaries.push(meta.summary)
          openActGroup.actions.push(meta.action)
          set({ document })
          return nextVersion
        }
        // Another change while an act group is open: log the act's steps so far
        // first, so each undo step rewinds only changes made after it.
        const actCommand = takePendingActCommand(current.document.stateVersion)
        const command: Command = {
          ...commandMeta,
          seq: nextVersion,
          at: now(),
          inversePatches,
          undone: false,
        }
        set({
          document,
          commands: [
            ...current.commands,
            ...(actCommand ? [actCommand] : []),
            command,
          ].slice(-LIMITS.commandLogEntries),
        })
        return nextVersion
      },

      undo: (actor: Actor = 'human', rationale?: string) => {
        // An undo during an open act group must see the act's steps so far.
        const actCommand = takePendingActCommand(get().document.stateVersion)
        if (actCommand) {
          set((current) => ({
            commands: [...current.commands, actCommand].slice(
              -LIMITS.commandLogEntries,
            ),
          }))
        }
        const state = get()
        const index = state.commands.findLastIndex(
          (command) => !command.undone && command.action !== 'undo',
        )
        if (index < 0) return undefined
        const target = state.commands[index]
        set((current) => {
          const version = current.document.stateVersion + 1
          // Inverse patches would also rewind these two counters; they only move forward.
          const humanEdits =
            current.document.humanEditsSinceLastDescribe +
            (actor === 'human' ? 1 : 0)
          const restored = produce(
            applyPatches(current.document, target.inversePatches),
            (draft) => {
              draft.stateVersion = version
              draft.humanEditsSinceLastDescribe = humanEdits
            },
          )
          const commands = current.commands.map((command, commandIndex) =>
            commandIndex === index ? { ...command, undone: true } : command,
          )
          commands.push({
            seq: version,
            at: now(),
            actor,
            action: 'undo',
            summary: `Undid: ${target.summary}`,
            rationale,
            inversePatches: [],
            undone: false,
          })
          return {
            document: restored,
            commands: commands.slice(-LIMITS.commandLogEntries),
          }
        })
        return target
      },

      reset: () => {
        // Reset clears history, but still advances the monotonic version so an
        // agent holding an older snapshot can detect that the human replaced
        // the board.
        const version = get().document.stateVersion + 1
        // A reset replaces the board, so an open act group has nothing left to undo.
        openActGroup = undefined
        const document = structuredClone(initialDocument)
        document.stateVersion = version
        set({
          document,
          commands: [],
        })
      },
      loadSample: () => {
        get().mutate(
          {
            actor: 'human',
            action: 'load_sample',
            summary: 'Loaded a sample board',
          },
          (draft) => {
            draft.widgets = createSampleWidgets()
          },
        )
      },
      beginActGroup: (rationale) => {
        openActGroup = {
          rationale,
          summaries: [],
          actions: [],
          inversePatches: [],
          entries: 0,
        }
      },

      endActGroup: () => {
        const command = takePendingActCommand(get().document.stateVersion)
        const entries = openActGroup?.entries ?? 0
        openActGroup = undefined
        if (command) {
          set((current) => ({
            commands: [...current.commands, command].slice(
              -LIMITS.commandLogEntries,
            ),
          }))
        }
        return { command, entries }
      },

      resetHumanEditCount: () => {
        const current = get().document.humanEditsSinceLastDescribe
        set((state) => ({
          document: {
            ...state.document,
            humanEditsSinceLastDescribe: 0,
          },
        }))
        return current
      },
    }),
    {
      name: BOARD_STORAGE_KEY,
      version: SAVED_FORMAT_VERSION,
      storage: createJSONStorage(() => boardPersistStorage()),
      partialize: ({ document, commands }) => ({ document, commands }),
      // Runs only for a saved board of another version (spec 4.6).
      migrate: (persisted, version) => {
        const converted = convertSavedBoard(persisted, version)
        if (converted) return converted
        backUpUnreadableBoard()
        return emptySavedBoard()
      },
      // Runs for every load, so a damaged version 4 board is caught too.
      merge: (persisted, current) => {
        if (persisted === undefined || persisted === null) return current
        if (isSavedBoard(persisted)) return { ...current, ...persisted }
        backUpUnreadableBoard()
        return { ...current, ...emptySavedBoard() }
      },
    },
  ),
)

export { createSampleDocument, createSampleWidgets, initialDocument }
