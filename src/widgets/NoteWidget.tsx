import { Banner } from '@astryxdesign/core/Banner'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { FieldStatus } from '@astryxdesign/core/Field'
import { Markdown } from '@astryxdesign/core/Markdown'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import type { ReactNode } from 'react'
import { LIMITS } from '../model/limits'
import type { NoteWidget as NoteWidgetModel } from '../model/types'
import { updateNoteAs } from '../store/human'
import { AgentButton } from '../uisdk/AgentButton'
import { inputBoxLook } from '../uisdk/inputBox'
import { InlineText } from '../uisdk/InlineText'
import { onSaveFrom } from '../uisdk/save'
import { useBoardDensity } from './density'

/** The note's text; the agent replaces it with `setValue`. */
const NOTE_TEXT_LABEL = 'Note text'

export function NoteWidget({ widget }: { widget: NoteWidgetModel }) {
  const markdown = widget.config.markdown ?? ''
  const variant = widget.config.variant ?? 'plain'
  const density = useBoardDensity()
  const empty = !markdown.trim()

  const display: ReactNode = empty ? (
    <EmptyState
      isCompact
      headingLevel={3}
      title="Empty note"
      description="Click to write markdown the agent and the human can both edit."
    />
  ) : (
    <Markdown headingLevelStart={3} density={density.prose} contentWidth="100%">
      {markdown}
    </Markdown>
  )

  const note = (
    <InlineText
      label={NOTE_TEXT_LABEL}
      inputLabel="Note markdown"
      value={markdown}
      multiline
      rows={8}
      maxLength={LIMITS.noteMarkdown}
      placeholder="Write markdown…"
      display={display}
      inputLook={inputBoxLook('md', { height: 'auto', alignItems: 'stretch', resize: 'vertical' })}
      error={(message) => (
        <FieldStatus type="error" message={message} variant="detached" />
      )}
      onSave={onSaveFrom((text, actor) => updateNoteAs(actor, widget.id, text))}
      after={(start, editing) =>
        editing ? (
          <Text type="supporting" color="secondary">
            Ctrl+Enter or Cmd+Enter saves. Escape cancels.
          </Text>
        ) : (
          <VStack gap={2}>
            <AgentButton
              label={empty ? 'Write note' : 'Edit note'}
              variant={empty ? 'secondary' : 'ghost'}
              size="sm"
              onPress={() => start()}
            />
          </VStack>
        )
      }
    />
  )

  if (variant === 'callout') {
    return (
      <Banner status="info" title="Note" collapsible={false}>
        {note}
      </Banner>
    )
  }

  return note
}
