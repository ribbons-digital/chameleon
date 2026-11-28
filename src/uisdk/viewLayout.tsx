import { Button as AstryxButton } from '@astryxdesign/core/Button'
import { HStack } from '@astryxdesign/core/HStack'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import { createChange, definePrimitive } from '@ui-sdk/core'
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from '@ui-sdk/react/accordion'
import { Button } from '@ui-sdk/react/button'
import { usePart, usePrimitive } from '@ui-sdk/react/primitive'
import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable'
import {
  ScrollArea,
  ScrollAreaContent,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from '@ui-sdk/react/scroll-area'
import { Separator } from '@ui-sdk/react/separator'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import { Toolbar, ToolbarButton, ToolbarSeparator } from '@ui-sdk/react/toolbar'
import { Fragment, useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import type { Actor } from '../model/types'
import { AgentButton } from './AgentButton'
import { actorFromSource } from './source'
import { BARE_BUTTON } from './styles'

/*
 * The layout nodes of composed views that need UI SDK behavior: tabs,
 * accordion, steps, split, scroll, toolbar, and separator. Which tab, section,
 * or step is open, and split sizes, are screen state: these parts keep them
 * on the page only.
 */

export function ViewTabs({ labels, children }: { labels: string[]; children: ReactNode[] }) {
  return (
    <Tabs defaultValue="0" style={COLUMN}>
      <TabsList aria-label={labels.join(', ')} style={TAB_LIST}>
        {labels.map((label, index) => (
          <TabsTab
            key={label}
            value={String(index)}
            style={(state: { selected?: boolean }) => ({
              ...BARE_BUTTON,
              ...TAB,
              color: state.selected ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
              fontWeight: state.selected ? 'var(--font-weight-semibold)' : 'var(--font-weight-normal)',
              borderBottomColor: state.selected ? 'var(--color-accent)' : 'transparent',
            })}
          >
            {label}
          </TabsTab>
        ))}
      </TabsList>
      {children.map((child, index) => (
        <TabsPanel key={labels[index] ?? index} value={String(index)} style={PANEL}>
          {child}
        </TabsPanel>
      ))}
    </Tabs>
  )
}

const COLUMN: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--spacing-3)', minWidth: 0 }
const TAB_LIST: CSSProperties = {
  display: 'flex',
  gap: 'var(--spacing-1)',
  overflowX: 'auto',
  borderBottomWidth: 'var(--border-width)',
  borderBottomStyle: 'solid',
  borderBottomColor: 'var(--color-border)',
}
const TAB: CSSProperties = {
  flexShrink: 0,
  minHeight: 'var(--size-element-md)',
  paddingInline: 'var(--spacing-3)',
  borderBottomWidth: 'calc(var(--border-width) * 2)',
  borderBottomStyle: 'solid',
  whiteSpace: 'nowrap',
}
const PANEL: CSSProperties = { minWidth: 0, outlineOffset: 'var(--spacing-1)' }

export function ViewAccordion({
  labels,
  multiple,
  children,
}: {
  labels: string[]
  multiple: boolean
  children: ReactNode[]
}) {
  return (
    <Accordion multiple={multiple} defaultValue={['0']} style={ACCORDION}>
      {children.map((child, index) => (
        <AccordionItem key={labels[index] ?? index} value={String(index)} style={ACCORDION_ITEM}>
          <AccordionHeader style={ACCORDION_HEADER}>
            <AccordionTrigger style={ACCORDION_TRIGGER}>
              {(state: { open?: boolean }) => (
                <>
                  <span>{labels[index]}</span>
                  <span aria-hidden="true" style={{ ...CHEVRON, rotate: state.open ? '90deg' : '0deg' }}>
                    ›
                  </span>
                </>
              )}
            </AccordionTrigger>
          </AccordionHeader>
          <AccordionPanel style={ACCORDION_PANEL}>{child}</AccordionPanel>
        </AccordionItem>
      ))}
    </Accordion>
  )
}

const ACCORDION: CSSProperties = { display: 'flex', flexDirection: 'column', minWidth: 0 }
const ACCORDION_ITEM: CSSProperties = {
  borderBottomWidth: 'var(--border-width)',
  borderBottomStyle: 'solid',
  borderBottomColor: 'var(--color-border)',
}
const ACCORDION_HEADER: CSSProperties = { margin: 0, fontSize: 'inherit', fontWeight: 'inherit' }
const ACCORDION_TRIGGER: CSSProperties = {
  ...BARE_BUTTON,
  width: '100%',
  justifyContent: 'space-between',
  minHeight: 'var(--size-element-md)',
  paddingBlock: 'var(--spacing-2)',
  fontWeight: 'var(--font-weight-semibold)',
  color: 'var(--color-text-primary)',
}
// A square box, so the turned chevron stays inside the row.
const CHEVRON: CSSProperties = {
  display: 'inline-flex',
  flexShrink: 0,
  alignItems: 'center',
  justifyContent: 'center',
  width: 'var(--spacing-4)',
  height: 'var(--spacing-4)',
  lineHeight: 1,
}
const ACCORDION_PANEL: CSSProperties = { paddingBlockEnd: 'var(--spacing-3)' }

type StepItem = { value: string; label: string }

type StepsOptions = {
  value?: string
  labels?: string[]
  onValueChange?: (value: string, details: { reason: 'select' | 'next' | 'previous'; source?: string }) => void
}

function stepItems(labels: string[] | undefined): StepItem[] {
  return (labels ?? []).map((label, index) => ({ value: String(index), label }))
}

function same(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

/**
 * A multi-step form. UI SDK has no stepper (`reveals` is only an agent hint),
 * so this is a custom primitive. Its value is the current step, from "0".
 * People move with Back and Next; an agent calls `setValue` with a step's
 * name, or `next` and `previous`. With `reveals`, an `act` step on a field
 * in another step opens that step first. The step is screen state.
 */
const stepsPrimitive = definePrimitive({
  name: 'steps',
  options: { value: 'string', labels: 'value', onValueChange: 'callback' },
  controlled: ['value'],
  state: (options: StepsOptions) => ({ value: options.value ?? '0', items: stepItems(options.labels) }),
  sync: (options) => ({
    ...(options.value === undefined ? {} : { value: options.value }),
    items: stepItems(options.labels),
  }),
  api: (context) => {
    const change = createChange(context)
    const items = () => context.store.get().items
    const current = () => Number(context.store.get().value)
    const go = (to: number, reason: 'select' | 'next' | 'previous') => {
      change('value', String(to), { reason })
    }
    return {
      items,
      /** Opens a step, named by its label or its number from 1. */
      setValue(step: unknown) {
        const list = items()
        const byValue = list.findIndex((item) => item.value === String(step))
        const byLabel = list.findIndex((item) => typeof step === 'string' && same(item.label, step))
        const index = byValue >= 0 ? byValue : byLabel
        if (index < 0) {
          throw new Error(`No step "${String(step)}". The steps are: ${list.map((item) => item.label).join(', ')}.`)
        }
        go(index, 'select')
      },
      next() {
        const list = items()
        if (current() >= list.length - 1) {
          throw new Error(`"${list[current()]?.label}" is the last step. Press its submit button to save.`)
        }
        go(current() + 1, 'next')
      },
      previous() {
        if (current() <= 0) throw new Error('This is the first step.')
        go(current() - 1, 'previous')
      },
    }
  },
  agent: {
    actions: ['setValue', 'next', 'previous'],
    closed: true,
    reveals: true,
    items: (api) => api.items(),
  },
  slots: (slot) => ({
    root: slot({ role: 'group' }),
  }),
})

export function ViewSteps({
  name,
  labels,
  step,
  onStepChange,
  children,
}: {
  /** The name people and the agent know these steps by. */
  name: string
  labels: string[]
  step: number
  onStepChange: (step: number) => void
  /** The current step's content. */
  children: ReactNode
}) {
  const handle = usePrimitive(stepsPrimitive, {
    value: String(step),
    labels,
    onValueChange: (value) => onStepChange(Number(value)),
  })
  const last = labels.length - 1
  // When a person moves between steps, or the button they pressed goes
  // away (Next on the last step, submit), focus moves to the step line so
  // keyboard users keep their place. An agent's move does not take focus.
  const statusRef = useRef<HTMLSpanElement>(null)
  const personMoved = useRef(false)
  useEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body
    if (personMoved.current || lost) statusRef.current?.focus()
    personMoved.current = false
  }, [step])
  const body = (
    <VStack gap={3}>
      <HStack gap={2} vAlign="center" wrap="wrap">
        {labels.map((label, index) => (
          <Fragment key={label}>
            {index > 0 && (
              <Text color="secondary" aria-hidden>
                ›
              </Text>
            )}
            <Text
              weight={index === step ? 'semibold' : 'normal'}
              color={index === step ? 'primary' : 'secondary'}
              aria-current={index === step ? 'step' : undefined}
            >
              {index + 1}. {label}
            </Text>
          </Fragment>
        ))}
      </HStack>
      <span ref={statusRef} tabIndex={-1} style={STATUS}>
        <Text size="sm" color="secondary">
          Step {step + 1} of {labels.length}: {labels[step]}. Nothing is saved until you submit on the last step.
        </Text>
      </span>
      {children}
      <HStack gap={2} hAlign="between" wrap="wrap">
        {step > 0 ? (
          <AgentButton
            label="Back"
            variant="secondary"
            name={`Back to ${labels[step - 1]}`}
            onPress={(actor) => {
              personMoved.current = actor === 'human'
              handle.api.previous()
            }}
          />
        ) : (
          <span />
        )}
        {step < last && (
          <AgentButton
            label="Next"
            variant="primary"
            name={`Next: ${labels[step + 1]}`}
            onPress={(actor) => {
              personMoved.current = actor === 'human'
              handle.api.next()
            }}
          />
        )}
      </HStack>
    </VStack>
  )
  return usePart(handle, 'root', {}, { 'aria-label': name, style: STEPS, children: body }, 'section')
}

const STEPS: CSSProperties = { display: 'block', minWidth: 0 }
// Focus lands here only from code, to keep a keyboard user's place, so it draws no ring.
const STATUS: CSSProperties = { display: 'block', outlineStyle: 'none' }

export function ViewSplit({
  direction,
  sizes,
  stacked,
  children,
}: {
  direction: 'horizontal' | 'vertical'
  sizes?: number[]
  /** On a phone the panels stack, with no handles. */
  stacked: boolean
  children: ReactNode[]
}) {
  if (stacked) return <VStack gap={3}>{children}</VStack>
  return (
    <Resizable orientation={direction} style={{ ...SPLIT, flexDirection: direction === 'horizontal' ? 'row' : 'column' }}>
      {children.map((child, index) => (
        <Fragment key={index}>
          {index > 0 && (
            <ResizableHandle
              aria-label={`Resize panel ${index}`}
              style={direction === 'horizontal' ? HANDLE_ROW : HANDLE_COLUMN}
            />
          )}
          <ResizablePanel defaultSize={sizes?.[index]} minSize={10} style={SPLIT_PANEL}>
            {child}
          </ResizablePanel>
        </Fragment>
      ))}
    </Resizable>
  )
}

const SPLIT: CSSProperties = { display: 'flex', width: '100%', minHeight: 0 }
const SPLIT_PANEL: CSSProperties = { minWidth: 0, overflow: 'auto', padding: 'var(--spacing-1)' }
const HANDLE_ROW: CSSProperties = {
  flexShrink: 0,
  width: 'var(--spacing-2)',
  cursor: 'col-resize',
  backgroundColor: 'var(--color-border)',
  borderRadius: 'var(--radius-full)',
  marginInline: 'var(--spacing-1)',
}
const HANDLE_COLUMN: CSSProperties = {
  flexShrink: 0,
  height: 'var(--spacing-2)',
  cursor: 'row-resize',
  backgroundColor: 'var(--color-border)',
  borderRadius: 'var(--radius-full)',
  marginBlock: 'var(--spacing-1)',
}

export function ViewScroll({ maxHeight, children }: { maxHeight: string; children: ReactNode }) {
  return (
    <ScrollArea type="auto" style={{ position: 'relative', maxHeight, display: 'flex' }}>
      <ScrollAreaViewport tabIndex={0} role="region" aria-label="Scrollable content" style={{ maxHeight, width: '100%', overflow: 'auto' }}>
        <ScrollAreaContent>{children}</ScrollAreaContent>
      </ScrollAreaViewport>
      <ScrollAreaScrollbar orientation="vertical" style={SCROLLBAR}>
        <ScrollAreaThumb style={SCROLL_THUMB} />
      </ScrollAreaScrollbar>
    </ScrollArea>
  )
}

const SCROLLBAR: CSSProperties = {
  position: 'absolute',
  insetBlock: 0,
  insetInlineEnd: 0,
  width: 'var(--spacing-1-5)',
}
const SCROLL_THUMB: CSSProperties = {
  width: '100%',
  borderRadius: 'var(--radius-full)',
  backgroundColor: 'var(--color-border-emphasized)',
}

export function ViewToolbar({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Toolbar aria-label={label} style={TOOLBAR}>
      {children}
    </Toolbar>
  )
}

const TOOLBAR: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--spacing-2)' }

export function ViewSeparator({
  orientation,
  inToolbar,
}: {
  orientation: 'horizontal' | 'vertical'
  inToolbar: boolean
}) {
  const style: CSSProperties =
    orientation === 'vertical' || inToolbar
      ? { alignSelf: 'stretch', width: 'var(--border-width)', minHeight: 'var(--size-element-sm)', backgroundColor: 'var(--color-border)', borderStyle: 'none', margin: 0 }
      : { width: '100%', height: 'var(--border-width)', backgroundColor: 'var(--color-border)', borderStyle: 'none', margin: 0 }
  if (inToolbar) return <ToolbarSeparator style={style} />
  return <Separator orientation={orientation} style={style} />
}

/**
 * The button that turns a draft into a row. In a toolbar it is also a
 * toolbar item, so arrow keys reach it.
 */
export function SubmitButton({
  label,
  inToolbar,
  onPress,
}: {
  label: string
  inToolbar: boolean
  onPress: (actor: Actor) => void
}) {
  if (!inToolbar) {
    return <AgentButton label={label} variant="primary" type="button" onPress={(actor) => onPress(actor)} />
  }
  return (
    <ToolbarButton
      render={
        <Button
          type="button"
          onClick={(_event, { source }) => onPress(actorFromSource(source))}
          render={<AstryxButton label={label} variant="primary" />}
        />
      }
    />
  )
}
