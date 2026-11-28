import { createInlineEdit, definePrimitive } from '@ui-sdk/core'
import { usePart, usePrimitive, type PrimitiveHandle } from '@ui-sdk/react/primitive'
import type { CSSProperties, ReactNode } from 'react'
import { saveThrough, type OnSave } from './save'

/** The one id this primitive edits. */
const TEXT = 'text'

type InlineTextOptions = {
  value?: string
  multiline?: boolean
  disabled?: boolean
  onSave?: OnSave<string>
}

type InlineTextState = {
  value: string
  editing: string | null
  error: string | null
}

/**
 * Text that a person edits in place and an agent replaces with `setValue`.
 *
 * Built on `createInlineEdit`. A click, Enter, or F2 starts editing. In one
 * line, Enter saves; in several lines, Enter adds a line and Ctrl+Enter or
 * Cmd+Enter saves. Escape puts the text back, and leaving the field saves.
 * Every save goes to the widget through `onSave`, which learns who made the
 * change and can refuse it with a message.
 */
const inlineText = definePrimitive({
  name: 'inline-text',
  options: {
    value: 'string',
    multiline: 'boolean',
    disabled: 'boolean',
    onSave: 'callback',
  },
  controlled: ['value'],
  state: (options: InlineTextOptions): InlineTextState => ({
    value: options.value ?? '',
    editing: null,
    error: null,
  }),
  sync: (options) => ({ value: options.value ?? '' }),
  api: (context) => {
    const save = (text: string, reason: string, event?: Event) => {
      const result = saveThrough(context, text, reason, event)
      context.store.set({ error: result.ok ? null : result.message })
      return result
    }
    const edit = createInlineEdit(context, {
      key: 'editing',
      value: () => context.store.get().value,
      commit: (_id, text, details) => save(text, details.reason, details.event).ok,
      disabled: () => context.options().disabled === true,
    })
    // The text shows again in a new element when editing ends, so a key that
    // ends editing asks that element to take focus back.
    let refocus = false
    return {
      edit,
      start: () => edit.start(TEXT, { reason: 'imperative' }),
      isEditing: () => context.store.get().editing !== null,
      refocusText: () => {
        refocus = true
      },
      takeRefocus: () => {
        const take = refocus
        refocus = false
        return take
      },
      /** Replaces the text. The agent's way to edit it. */
      setValue(text: unknown) {
        if (typeof text !== 'string') {
          throw new Error('setValue takes the new text as one string.')
        }
        if (context.options().disabled === true) {
          throw new Error('This text cannot be edited now.')
        }
        const result = save(text, 'imperative')
        if (!result.ok) throw new Error(result.message)
      },
    }
  },
  agent: { actions: ['setValue'] },
  slots: (slot) => ({
    root: slot<{}, { error: string | null; editing: boolean }>({
      role: 'group',
      state: (state) => ({ error: state.error, editing: state.editing !== null }),
    }),
    display: slot({
      role: 'button',
      focus: 'tab-stop',
      present: (state) => state.editing === null,
      attrs: () => ({ tabindex: '0' }),
      press: ({ api }) => {
        api.start()
      },
      on: {
        keydown: (event, { api }) => {
          api.edit.keydown(event as KeyboardEvent, TEXT)
        },
      },
      bind: (el, { api }) => {
        if (api.takeRefocus()) el.focus()
      },
    }),
    input: slot({
      present: (state) => state.editing !== null,
      attrs: (state) => ({
        'aria-invalid': state.error ? 'true' : undefined,
      }),
      on: {
        keydown: (event, { api, el }) => {
          const key = event as KeyboardEvent
          const multiline = el instanceof HTMLTextAreaElement
          if (multiline && key.key === 'Enter') {
            if (!key.metaKey && !key.ctrlKey) return
            key.preventDefault()
            api.refocusText()
            if (!api.edit.end('enter-key', key)) api.takeRefocus()
            return
          }
          if (key.key === 'Enter' || key.key === 'Escape') api.refocusText()
          api.edit.inputKeydown(key)
          // A refused save keeps editing, so the text does not show yet.
          if (api.isEditing()) api.takeRefocus()
        },
        focusout: (event, { api }) => {
          api.edit.end('focus-out', event)
        },
      },
      bind: (el, { api }) =>
        api.edit.bindInput(el as HTMLInputElement | HTMLTextAreaElement),
    }),
  }),
})

type Handle = PrimitiveHandle<typeof inlineText>

/**
 * Renders the inline text. `children` draws the text when not editing;
 * `actions` receives a `start` function for a separate Edit button.
 */
export function InlineText({
  label,
  inputLabel,
  value,
  multiline = false,
  disabled = false,
  onSave,
  display,
  displayStyle,
  inputLook,
  rows,
  maxLength,
  placeholder,
  error,
  after,
}: {
  /** The agent finds the text by this name. */
  label: string
  /** The name of the input while editing. */
  inputLabel: string
  value: string
  multiline?: boolean
  disabled?: boolean
  onSave: OnSave<string>
  display: ReactNode
  displayStyle?: CSSProperties
  /** Class and style of the input while editing, such as `inputBoxLook`. */
  inputLook?: { className?: string; style?: CSSProperties }
  rows?: number
  maxLength?: number
  placeholder?: string
  /** Shows the last refused save, such as a validation message. */
  error?: (message: string) => ReactNode
  /** Content after the text, such as an Edit button, given `start` and whether it is editing. */
  after?: (start: () => void, editing: boolean) => ReactNode
}) {
  const handle = usePrimitive(inlineText, { value, multiline, disabled, onSave })
  return usePart(
    handle,
    'root',
    {},
    {
      'aria-label': label,
      style: ROOT,
      children: (state: { error: string | null; editing: boolean }) => (
        <>
          <Display handle={handle} style={displayStyle}>
            {display}
          </Display>
          <Editor
            handle={handle}
            multiline={multiline}
            label={inputLabel}
            look={inputLook}
            rows={rows}
            maxLength={maxLength}
            placeholder={placeholder}
          />
          {error && state.error ? error(state.error) : null}
          {after?.(() => handle.api.start(), state.editing)}
        </>
      ),
    },
    'span',
  )
}

const ROOT: CSSProperties = { display: 'block', width: '100%', minWidth: 0 }

function Display({
  handle,
  style,
  children,
}: {
  handle: Handle
  style?: CSSProperties
  children: ReactNode
}) {
  return usePart(
    handle,
    'display',
    {},
    { style: { ...DISPLAY, ...style }, children },
    'span',
  )
}

const DISPLAY: CSSProperties = {
  display: 'block',
  cursor: 'text',
  borderRadius: 'var(--radius-inner)',
}

function Editor({
  handle,
  multiline,
  label,
  look,
  rows,
  maxLength,
  placeholder,
}: {
  handle: Handle
  multiline: boolean
  label: string
  look?: { className?: string; style?: CSSProperties }
  rows?: number
  maxLength?: number
  placeholder?: string
}) {
  return usePart(
    handle,
    'input',
    {},
    // `rows` is a textarea attribute, which the shared part type leaves out.
    {
      'aria-label': label,
      maxLength,
      placeholder,
      className: look?.className,
      style: look?.style,
      ...(multiline ? { rows } : {}),
    } as Record<string, unknown>,
    multiline ? 'textarea' : 'input',
  )
}
