import {
  applyPatches,
  enablePatches,
  produce,
  produceWithPatches,
  type Draft,
} from 'immer'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { boardPersistStorage } from './persistStorage'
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
  migrateDocument,
} from './migrateDocument'

enablePatches()

const now = () => new Date().toISOString()

/**
 * An open `act` group (spec 6.2). While it is open, every agent mutation
 * applies to the board at once, but its log entry waits: the group closes
 * into one command, so one `act` call is one log entry and one undo step.
 * Kept outside the store state so it is never persisted.
 */
type ActGroup = {
  rationale?: string
  summaries: string[]
  actions: string[]
  inversePatches: Command['inversePatches']
}

let openActGroup: ActGroup | undefined

export const VIA_ACT_SUFFIX = ' (via act)'

export function actGroupIsOpen(): boolean {
  return openActGroup !== undefined
}

function commandPatchesAreSafe(command: Command): boolean {
  return !command.inversePatches.some((patch) =>
    patch.path.includes('content'),
  )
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
  /** Writes the collected `act` command, if anything changed. Returns it. */
  endActGroup: () => Command | undefined
}

export const useBoardStore = create<BoardStore>()(
  persist(
    (set, get) => ({
      document: structuredClone(initialDocument),
      commands: [],

      mutate: (meta, recipe) => {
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
        if (openActGroup && meta.actor === 'agent') {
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
        const command: Command = {
          ...meta,
          seq: nextVersion,
          at: now(),
          inversePatches,
          undone: false,
        }
        set({
          document,
          commands: [...current.commands, command].slice(
            -LIMITS.commandLogEntries,
          ),
        })
        return nextVersion
      },

      undo: (actor: Actor = 'human', rationale?: string) => {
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
        }
      },

      endActGroup: () => {
        const group = openActGroup
        openActGroup = undefined
        if (!group || group.summaries.length === 0) return undefined
        const current = get()
        const kinds = [...new Set(group.actions)]
        const command: Command = {
          seq: current.document.stateVersion,
          at: now(),
          actor: 'agent',
          action: kinds.length === 1 ? kinds[0] : 'act',
          summary: `${group.summaries.join('; ')}${VIA_ACT_SUFFIX}`,
          rationale: group.rationale,
          inversePatches: group.inversePatches,
          undone: false,
        }
        set({
          commands: [...current.commands, command].slice(
            -LIMITS.commandLogEntries,
          ),
        })
        return command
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
      name: 'chameleon-board-v1',
      version: 3,
      storage: createJSONStorage(() => boardPersistStorage()),
      partialize: ({ document, commands }) => ({ document, commands }),
      migrate: (persisted) => {
        const raw = (persisted ?? {}) as {
          document?: unknown
          commands?: Command[]
        }
        const commands = Array.isArray(raw.commands) ? raw.commands : []
        return {
          document: migrateDocument(raw.document),
          commands: commands.filter(commandPatchesAreSafe),
        }
      },
    },
  ),
)

export { createSampleDocument, createSampleWidgets, initialDocument }
