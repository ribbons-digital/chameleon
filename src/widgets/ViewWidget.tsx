import { Banner } from '@astryxdesign/core/Banner'
import { Grid } from '@astryxdesign/core/Grid'
import { Heading } from '@astryxdesign/core/Heading'
import { HStack } from '@astryxdesign/core/HStack'
import { Text } from '@astryxdesign/core/Text'
import { useToast } from '@astryxdesign/core/Toast'
import { VStack } from '@astryxdesign/core/VStack'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { fieldsByKey, toLocalDateTime, withLocalOffset } from '../model/fields'
import { LIMITS } from '../model/limits'
import { rowLabel } from '../model/references'
import type { Actor, Field, Row, ViewNode, ViewWidget as ViewWidgetModel, Widget } from '../model/types'
import { draftScopes, inputFields, isDataKind, isRowOverlay, overlayMode, sourcesRead, walkTree } from '../model/view'
import { useBoardStore } from '../store/boardStore'
import { updateCellsAs } from '../store/human'
import { submitFormValues } from '../store/submit'
import { AgentButton } from '../uisdk/AgentButton'
import { AgentCheckbox } from '../uisdk/AgentCheckbox'
import { currentActor } from '../uisdk/source'
import { mentionsIn, showViewToast } from '../uisdk/overlayParts'
import { InfoTooltip, MentionTextField, RowFinder, ViewWindow, type FinderRow } from '../uisdk/viewOverlays'
import {
  DateField,
  DateTimeField,
  NumberField,
  SelectField,
  TextField,
  TimeField,
  type FieldLook,
} from '../uisdk/fields'
import {
  AutocompleteField,
  ColorField,
  ComboboxField,
  RadioField,
  RatingField,
  SegmentedField,
  SliderField,
  SwitchField,
  TextAreaField,
  ToggleField,
} from '../uisdk/viewControls'
import {
  SubmitButton,
  ViewAccordion,
  ViewScroll,
  ViewSeparator,
  ViewSplit,
  ViewSteps,
  ViewTabs,
  ViewToolbar,
} from '../uisdk/viewLayout'
import { ConfirmGate } from '../uisdk/viewNodes'
import { collectFormSubmission, type FormValue, type FormValues } from './formValues'
import { DataNode } from './ViewDataNode'
import { RowWindowsContext, type RowWindows } from './rowWindows'
import { referenceOptions } from './referenceOptions'

/*
 * A composed view: a tree of layout, input, and submit nodes that the
 * agent built. Input is a draft on this screen until a submit adds one
 * row. The draft, the open tab, and the current step are screen state:
 * they are not logged, not undone, and not saved.
 */

const GAP = { none: 0, small: 2, medium: 3, large: 5 } as const

type Drafts = Record<string, FormValues>

function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() =>
    typeof window === 'undefined' ? false : window.innerWidth < LIMITS.mobileStackBelowPx,
  )
  useEffect(() => {
    const update = () => setPhone(window.innerWidth < LIMITS.mobileStackBelowPx)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return phone
}

function textValue(value: FormValue): string {
  return typeof value === 'string' ? value : ''
}

function listValue(value: FormValue): string[] {
  return Array.isArray(value) ? value : []
}

function numberValue(value: FormValue): number | undefined {
  return typeof value === 'number' ? value : undefined
}

function prop<T>(node: ViewNode, key: string): T | undefined {
  return node.props[key] as T | undefined
}

/** The value a field starts with in a new draft. */
function emptyValue(field: Field | undefined): FormValue {
  return field?.type === 'boolean' ? false : undefined
}

const OVERLAYS: ReadonlySet<string> = new Set(['dialog', 'drawer'])
const HOLDERS: ReadonlySet<string> = new Set(['list', 'grid_table', 'tree'])

/** The input a dialog or drawer with no children shows for each type of field. */
const DEFAULT_INPUT: Record<Field['type'], string> = {
  text: 'text_input',
  url: 'text_input',
  number: 'number_input',
  boolean: 'checkbox',
  select: 'select',
  multi_select: 'select',
  date: 'date',
  time: 'time',
  datetime: 'datetime',
  color: 'color',
  reference: 'combobox',
}

/** One input per field and a Save button, for a dialog or drawer with no children. */
function defaultChildren(overlay: ViewNode, fields: readonly Field[]): ViewNode[] {
  const inputs = fields.slice(0, 29).flatMap((field): ViewNode[] => {
    const kind = DEFAULT_INPUT[field.type]
    return kind ? [{ id: `${overlay.id}~${field.key}`, kind, props: { field: field.key } }] : []
  })
  return [...inputs, { id: `${overlay.id}~save`, kind: 'submit', props: { label: 'Save' } }]
}

/**
 * The tree as the view draws it. A dialog or drawer with no inputs gets one
 * input per field and a Save button. A list, grid_table, or tree whose row
 * menu or swipe offers Edit, with no edit_row window of its own, gets an
 * edit dialog. The saved tree does not change.
 */
function expandTree(node: ViewNode, fields: readonly Field[]): ViewNode {
  let children = node.children?.map((child) => expandTree(child, fields))
  if (OVERLAYS.has(node.kind) && overlayMode(node) !== 'view_row') {
    const own = children ?? []
    if (own.every((child) => child.kind === 'toast')) children = [...own, ...defaultChildren(node, fields)]
  }
  if (HOLDERS.has(node.kind) && typeof node.props.source !== 'string') {
    const wantsEdit = (children ?? []).some((child) => {
      if (child.kind !== 'row_menu' && child.kind !== 'swipe_actions') return false
      const actions = child.props.actions
      return !Array.isArray(actions) || actions.includes('edit')
    })
    const hasEdit = (children ?? []).some((child) => OVERLAYS.has(child.kind) && overlayMode(child) === 'edit_row')
    if (wantsEdit && !hasEdit) {
      const overlay: ViewNode = { id: `${node.id}~edit`, kind: 'dialog', props: { mode: 'edit_row', title: 'Edit row' } }
      children = [...(children ?? []), { ...overlay, children: defaultChildren(overlay, fields) }]
    }
  }
  return children ? { ...node, children } : node
}

/** A saved value as a draft value, for an edit window. */
function draftValue(value: unknown): FormValue {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
  return undefined
}

function sameValue(a: unknown, b: unknown): boolean {
  const plain = (value: unknown) => (value === undefined || value === '' || (Array.isArray(value) && value.length === 0) ? null : value)
  return JSON.stringify(plain(a)) === JSON.stringify(plain(b))
}

type OpenWindow = { nodeId: string; rowId?: string }

export function ViewWidgetView({ widget }: { widget: ViewWidgetModel }) {
  const fields = widget.dataset.fields
  const tree = useMemo(() => expandTree(widget.config.tree, fields), [widget.config.tree, fields])
  const widgets = useBoardStore((state) => state.document.widgets)
  const lookup = useMemo(() => fieldsByKey(fields), [fields])
  const entries = useMemo(() => walkTree(tree), [tree])
  const scopeOf = useMemo(() => new Map(entries.map((entry) => [entry.node.id, entry.scopeId])), [entries])
  const scopes = useMemo(() => draftScopes(tree), [tree])
  const isPhone = useIsPhone()
  const showToast = useToast()

  const [drafts, setDrafts] = useState<Drafts>({})
  // The agent can fill fields and press submit in one act call, before
  // React renders again, so submit reads the newest draft from here.
  const draftsRef = useRef(drafts)
  const updateDrafts = (next: Drafts) => {
    draftsRef.current = next
    setDrafts(next)
  }
  const [steps, setSteps] = useState<Record<string, number>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  // The open dialog or drawer. Like drafts, a ref holds the newest value,
  // because an act call can open a window and press its Save in one go.
  const [open, setOpen] = useState<OpenWindow | null>(null)
  const openRef = useRef<OpenWindow | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const [finderNote, setFinderNote] = useState('')

  const nodeById = useMemo(() => new Map(entries.map((entry) => [entry.node.id, entry.node])), [entries])

  /** The field keys the inputs of a draft write. */
  const scopeKeys = (scopeId: string): string[] => [
    ...new Set((scopes.get(scopeId)?.inputs ?? []).flatMap((entry) => inputFields(entry.node))),
  ]

  const openWindow = (nodeId: string, rowId: string | undefined, from: HTMLElement | null) => {
    opener.current = from
    const next = { nodeId, ...(rowId ? { rowId } : {}) }
    openRef.current = next
    const row = rowId ? widget.dataset.rows.find((candidate) => candidate._id === rowId) : undefined
    const seeded: FormValues = row ? Object.fromEntries(scopeKeys(nodeId).map((key) => [key, draftValue(row[key])])) : {}
    // Drawn at once, so the next step of the same act call finds the window's inputs.
    flushSync(() => {
      setOpen(next)
      updateDrafts({ ...draftsRef.current, [nodeId]: seeded })
      setErrors((current) => ({ ...current, [nodeId]: '' }))
    })
  }

  /** Closes a window. Its draft goes: closing without a save keeps nothing. */
  const closeWindow = (nodeId: string) => {
    if (openRef.current?.nodeId === nodeId) {
      openRef.current = null
      setOpen(null)
    }
    const { [nodeId]: _dropped, ...rest } = draftsRef.current
    updateDrafts(rest)
    setErrors((current) => ({ ...current, [nodeId]: '' }))
  }

  /** The message of the toast node in a draft, when it has one. */
  const toastOf = (scopeId: string): string | undefined => {
    const toast = entries.find((entry) => entry.node.kind === 'toast' && entry.scopeId === scopeId)
    return toast ? prop<string>(toast.node, 'message') : undefined
  }

  const windows: RowWindows = {
    openEdit: (overlayId, rowId, from) => openWindow(overlayId, rowId, from),
    isPhone,
  }

  const setValue = (scopeId: string, key: string, value: FormValue) => {
    const current = draftsRef.current
    updateDrafts({ ...current, [scopeId]: { ...current[scopeId], [key]: value } })
  }

  const valueOf = (scopeId: string, key: string): FormValue => {
    const draft = drafts[scopeId]
    if (draft && Object.prototype.hasOwnProperty.call(draft, key)) return draft[key]
    return emptyValue(lookup.get(key))
  }

  /** Where each field's input sits in a steps node: field key → step label. */
  const stepOfField = (scopeId: string): Map<string, { index: number; label: string }> => {
    const map = new Map<string, { index: number; label: string }>()
    const stepsNode = entries.find((entry) => entry.node.id === scopeId)?.node
    if (stepsNode?.kind !== 'steps') return map
    const labels = prop<string[]>(stepsNode, 'labels') ?? []
    for (const entry of scopes.get(scopeId)?.inputs ?? []) {
      for (const key of inputFields(entry.node)) {
        if (entry.step) map.set(key, { index: entry.step.index, label: labels[entry.step.index] ?? '' })
      }
    }
    return map
  }

  const fail = (scopeId: string, message: string, actor: Actor) => {
    setErrors((current) => ({ ...current, [scopeId]: message }))
    if (actor === 'agent') throw new Error(message)
  }

  /** Saves the row an edit window shows: one change, one undo step. */
  const saveEdit = (scopeId: string, actor: Actor) => {
    const rowId = openRef.current?.nodeId === scopeId ? openRef.current.rowId : undefined
    const row: Row | undefined = rowId ? widget.dataset.rows.find((candidate) => candidate._id === rowId) : undefined
    if (!row) return fail(scopeId, 'This row is no longer here. Close the window and pick another row.', actor)
    const scopeFields = scopeKeys(scopeId).map((key) => lookup.get(key)).filter((field): field is Field => field !== undefined)
    const draft = draftsRef.current[scopeId] ?? {}
    const values = collectFormSubmission(scopeFields, draft, null)
    const changes = scopeFields
      .filter((field) => !sameValue(values[field.key], row[field.key]))
      .map((field) => ({ rowId: row._id, field, value: values[field.key] }))
    const result = updateCellsAs(actor, widget.id, changes, `Edited “${rowLabel(fields, row)}” in ${widget.title}`)
    if (!result.ok) return fail(scopeId, result.message, actor)
    closeWindow(scopeId)
    const message = toastOf(scopeId)
    if (message) showViewToast(message)
  }

  const submit = (scopeId: string, actor: Actor) => {
    const scopeNode = nodeById.get(scopeId)
    if (scopeNode && OVERLAYS.has(scopeNode.kind) && overlayMode(scopeNode) === 'edit_row') return saveEdit(scopeId, actor)
    const keys = scopeKeys(scopeId)
    const scopeFields = keys.map((key) => lookup.get(key)).filter((field): field is Field => field !== undefined)
    const draft: FormValues = Object.fromEntries(
      scopeFields.map((field) => [field.key, draftsRef.current[scopeId]?.[field.key] ?? emptyValue(field)]),
    )
    const result = submitFormValues(widget.id, collectFormSubmission(scopeFields, draft, null), actor)
    if (!result.ok) {
      let message = result.message
      const inSteps = stepOfField(scopeId)
      if (inSteps.size > 0 && result.code === 'INVALID_ROWS' && Array.isArray(result.details)) {
        const issues = result.details as Array<{ fieldKey?: string; issue: string }>
        message = issues
          .map((issue) => {
            const step = issue.fieldKey ? inSteps.get(issue.fieldKey) : undefined
            return step ? `Step ${step.index + 1} (${step.label}): ${issue.issue}` : issue.issue
          })
          .join(' ')
      }
      return fail(scopeId, message, actor)
    }
    setErrors((current) => ({ ...current, [scopeId]: '' }))
    const { [scopeId]: _cleared, ...rest } = draftsRef.current
    updateDrafts(rest)
    if (steps[scopeId] !== undefined) setSteps({ ...steps, [scopeId]: 0 })
    if (scopeNode && OVERLAYS.has(scopeNode.kind)) closeWindow(scopeId)
    const message = toastOf(scopeId)
    if (message) {
      showViewToast(message)
      return
    }
    showToast({
      type: 'info',
      body: (
        <Text>
          Added to “{widget.title}” ({result.rowCount} {result.rowCount === 1 ? 'entry' : 'entries'})
        </Text>
      ),
      uniqueID: `view-${widget.id}-${result.rowIds[0]}`,
      isAutoHide: true,
    })
  }

  const renderInput = (node: ViewNode): ReactNode => {
    const key = prop<string>(node, 'field') ?? ''
    const field = lookup.get(key)
    if (!field) {
      return <Text color="secondary">This control lost its field. Ask the agent to fix the layout.</Text>
    }
    const scopeId = scopeOf.get(node.id) ?? tree.id
    const value = valueOf(scopeId, key)
    const onChange = (next: FormValue) => setValue(scopeId, key, next)
    const look: FieldLook = {
      label: prop<string>(node, 'label') ?? field.label,
      description: prop<string>(node, 'description') ?? field.description,
      ...(field.required ? { isRequired: true } : {}),
    }
    const placeholder = prop<string>(node, 'placeholder')
    const choices = (field.options ?? []).map((option) => ({ value: option, label: option }))
    const noChoice = field.required ? [] : [{ value: '', label: 'None' }]
    switch (node.kind) {
      case 'text_input':
        return <TextField {...look} name={key} placeholder={placeholder} value={textValue(value)} onValueChange={onChange} />
      case 'textarea':
        return <TextAreaField {...look} placeholder={placeholder} value={textValue(value)} onValueChange={onChange} />
      case 'number_input':
        return <NumberField {...look} name={key} value={numberValue(value)} onValueChange={onChange} />
      case 'slider':
        return (
          <SliderField
            {...look}
            min={prop<number>(node, 'min') ?? 0}
            max={prop<number>(node, 'max') ?? 100}
            step={prop<number>(node, 'step') ?? 1}
            value={numberValue(value)}
            onValueChange={onChange}
          />
        )
      case 'rating':
        return <RatingField {...look} max={prop<number>(node, 'max') ?? 5} value={numberValue(value)} onValueChange={onChange} />
      case 'switch':
        return <SwitchField {...look} value={value === true} onValueChange={onChange} />
      case 'checkbox':
        return <AgentCheckbox label={look.label} showLabel checked={value === true} onCheckedChange={onChange} />
      case 'toggle':
        return <ToggleField label={look.label} value={value === true} onValueChange={onChange} />
      case 'radio':
        return <RadioField {...look} choices={choices} value={textValue(value) || undefined} onValueChange={onChange} />
      case 'segmented':
        return <SegmentedField {...look} choices={choices} value={textValue(value) || undefined} onValueChange={onChange} />
      case 'select':
        return field.type === 'multi_select' ? (
          <SelectField {...look} multiple placeholder={placeholder} choices={choices} value={listValue(value)} onValueChange={onChange} />
        ) : (
          <SelectField
            {...look}
            placeholder={placeholder}
            choices={[...noChoice, ...choices]}
            value={textValue(value) || undefined}
            onValueChange={onChange}
          />
        )
      case 'combobox': {
        const options = field.type === 'reference' ? referenceOptions(field, widgets, widget.id) : choices
        const multiple = field.type === 'multi_select' || (field.type === 'reference' && field.multiple === true)
        return multiple ? (
          <ComboboxField {...look} multiple placeholder={placeholder} choices={options} value={listValue(value)} onValueChange={onChange} />
        ) : (
          <ComboboxField
            {...look}
            placeholder={placeholder}
            choices={options}
            value={textValue(value) || undefined}
            onValueChange={onChange}
          />
        )
      }
      case 'autocomplete':
        return (
          <AutocompleteField
            {...look}
            placeholder={placeholder}
            suggestions={suggestionsFor(widget, key)}
            value={textValue(value)}
            onValueChange={onChange}
          />
        )
      case 'date':
        return <DateField {...look} name={key} value={textValue(value) || undefined} onValueChange={onChange} />
      case 'time':
        return <TimeField {...look} name={key} value={textValue(value) || undefined} onValueChange={onChange} />
      case 'datetime':
        return (
          <DateTimeField
            {...look}
            value={typeof value === 'string' ? toLocalDateTime(value) : undefined}
            onValueChange={(next) => onChange(next ? (withLocalOffset(next) ?? next) : undefined)}
          />
        )
      case 'color':
        return <ColorField {...look} value={textValue(value) || undefined} onValueChange={onChange} />
      case 'mention_text': {
        const mentionsKey = prop<string>(node, 'mentionsField')
        const mentionsField = mentionsKey ? lookup.get(mentionsKey) : undefined
        const people = mentionsField ? referenceOptions(mentionsField, widgets, widget.id) : []
        return (
          <MentionTextField
            {...look}
            placeholder={placeholder}
            choices={people}
            value={textValue(value)}
            onValueChange={(text) => {
              onChange(text)
              if (mentionsKey) setValue(scopeId, mentionsKey, mentionsIn(text, people))
            }}
          />
        )
      }
      default:
        return null
    }
  }

  const renderNode = (node: ViewNode, inToolbar = false): ReactNode => {
    const children = node.children ?? []
    const kids = () => children.map((child) => <Slot key={child.id}>{renderNode(child, node.kind === 'toolbar')}</Slot>)
    switch (node.kind) {
      case 'stack': {
        const gap = GAP[prop<keyof typeof GAP>(node, 'gap') ?? 'medium']
        return prop<string>(node, 'direction') === 'horizontal' ? (
          <HStack gap={gap} wrap="wrap" vAlign="end">
            {kids()}
          </HStack>
        ) : (
          <VStack gap={gap}>{kids()}</VStack>
        )
      }
      case 'grid':
        return (
          <Grid
            columns={isPhone ? 1 : { minWidth: 200, max: prop<number>(node, 'columns') ?? 2 }}
            gap={GAP[prop<keyof typeof GAP>(node, 'gap') ?? 'medium']}
          >
            {kids()}
          </Grid>
        )
      case 'section':
        return (
          <VStack gap={3}>
            <VStack gap={1}>
              <Heading level={4}>{prop<string>(node, 'title')}</Heading>
              {prop<string>(node, 'description') && <Text color="secondary">{prop<string>(node, 'description')}</Text>}
            </VStack>
            {kids()}
          </VStack>
        )
      case 'tabs':
        return <ViewTabs labels={prop<string[]>(node, 'labels') ?? []}>{kids()}</ViewTabs>
      case 'accordion':
        return (
          <ViewAccordion labels={prop<string[]>(node, 'labels') ?? []} multiple={prop<boolean>(node, 'multiple') ?? false}>
            {kids()}
          </ViewAccordion>
        )
      case 'steps': {
        const labels = prop<string[]>(node, 'labels') ?? []
        const step = Math.min(steps[node.id] ?? 0, Math.max(children.length - 1, 0))
        const current = children[step]
        return (
          <ViewSteps
            name={labels.join(', ')}
            labels={labels}
            step={step}
            onStepChange={(next) => setSteps((previous) => ({ ...previous, [node.id]: next }))}
          >
            {current && <Slot key={current.id}>{renderNode(current)}</Slot>}
            {errors[node.id] && step === children.length - 1 && (
              <Banner status="error" container="card" title="Could not submit" description={errors[node.id]} />
            )}
          </ViewSteps>
        )
      }
      case 'split':
        return (
          <ViewSplit direction={prop<'horizontal' | 'vertical'>(node, 'direction') ?? 'horizontal'} sizes={prop<number[]>(node, 'sizes')} stacked={isPhone}>
            {kids()}
          </ViewSplit>
        )
      case 'scroll':
        return (
          <ViewScroll maxHeight={`${(prop<number>(node, 'maxHeight') ?? 6) * LIMITS.rowHeightPx}px`}>
            {kids()}
          </ViewScroll>
        )
      case 'toolbar':
        return <ViewToolbar label={prop<string>(node, 'label') ?? 'Actions'}>{kids()}</ViewToolbar>
      case 'separator':
        return <ViewSeparator orientation={prop<'horizontal' | 'vertical'>(node, 'orientation') ?? 'horizontal'} inToolbar={inToolbar} />
      case 'confirm':
      case 'submit': {
        const submitNode = node.kind === 'confirm' ? children[0] : node
        if (!submitNode) return null
        const scopeId = scopeOf.get(submitNode.id) ?? tree.id
        const label = prop<string>(submitNode, 'label') ?? 'Submit'
        const button =
          node.kind === 'confirm' ? (
            <ConfirmGate
              buttonLabel={label}
              title={prop<string>(node, 'title') ?? label}
              description={prop<string>(node, 'description')}
              confirmLabel={prop<string>(node, 'confirmLabel') ?? 'Confirm'}
              inToolbar={inToolbar}
              onConfirm={(actor) => submit(scopeId, actor)}
            />
          ) : (
            <SubmitButton label={label} inToolbar={inToolbar} onPress={(actor) => submit(scopeId, actor)} />
          )
        // A steps error shows above Back and Next, and a toolbar error above
        // the view; other errors show here.
        const scopeIsSteps = entries.find((entry) => entry.node.id === scopeId)?.node.kind === 'steps'
        if (scopeIsSteps || inToolbar) return button
        // The button keeps the same parent with or without the error, so it is
        // not drawn again when the error clears, and keeps keyboard focus.
        return (
          <VStack gap={2}>
            {errors[scopeId] && (
              <Banner status="error" container="card" title="Could not submit" description={errors[scopeId]} />
            )}
            {button}
          </VStack>
        )
      }
      case 'row_menu':
      case 'pagination':
      case 'popover':
      case 'hover_card':
      case 'swipe_actions':
        // Drawn by the list, table, or tree they belong to.
        return null
      case 'toast':
        // Shown after its draft's submit saves.
        return null
      case 'tooltip':
        return <InfoTooltip label={prop<string>(node, 'label') ?? 'More information'} text={prop<string>(node, 'text') ?? ''} />
      case 'command':
        return (
          <VStack gap={1}>
            <RowFinder
              label={prop<string>(node, 'label') ?? 'Find a row'}
              placeholder={prop<string>(node, 'placeholder')}
              rows={finderRows}
              onPick={pickRow}
            />
            {finderNote && (
              <Text size="sm" color="secondary">
                {finderNote}
              </Text>
            )}
          </VStack>
        )
      case 'dialog':
      case 'drawer': {
        // An edit or view window belongs to its list, table, or tree.
        if (isRowOverlay(node)) return null
        const label = prop<string>(node, 'triggerLabel') ?? prop<string>(node, 'title') ?? 'Open'
        return (
          <>
            <AgentButton label={label} variant="secondary" onPress={(_actor, event) => openWindow(node.id, undefined, event.currentTarget)} />
            {renderWindow(node)}
          </>
        )
      }
      default:
        if (isDataKind(node.kind)) {
          const edits = children.filter((child) => OVERLAYS.has(child.kind) && overlayMode(child) === 'edit_row')
          return (
            <>
              <DataNode node={node} view={widget} widgets={widgets} />
              {edits.map((child) => (
                <Slot key={child.id}>{renderWindow(child)}</Slot>
              ))}
            </>
          )
        }
        return renderInput(node)
    }
  }

  /** A dialog or drawer that holds a draft: a new row, or a row to edit. */
  function renderWindow(node: ViewNode): ReactNode {
    const isOpen = open?.nodeId === node.id
    const row = isOpen && open?.rowId ? widget.dataset.rows.find((candidate) => candidate._id === open.rowId) : undefined
    const title = prop<string>(node, 'title') ?? 'Details'
    return (
      <ViewWindow
        kind={node.kind === 'drawer' ? 'drawer' : 'dialog'}
        side={isPhone ? 'bottom' : 'end'}
        open={isOpen}
        onOpenChange={(next) => {
          if (!next) closeWindow(node.id)
        }}
        title={row ? `${title}: ${rowLabel(fields, row)}` : title}
        description={prop<string>(node, 'description')}
        closeLabel="Cancel"
        finalFocus={() => (opener.current?.isConnected ? opener.current : null)}
      >
        {isOpen && (
          <VStack gap={3}>
            {(node.children ?? []).map((child) => (
              <Slot key={child.id}>{renderNode(child)}</Slot>
            ))}
          </VStack>
        )}
      </ViewWindow>
    )
  }

  const sourceIds = sourcesRead(widget.config.tree).join(' ')
  // Each result's value is a name people read, so an agent can run it by
  // name: the row's label, with its widget or a number when names repeat.
  const finder = ((): { rows: FinderRow[]; rowIds: Map<string, string> } => {
    const owners = [widget, ...sourceIds.split(' ').map((id) => widgets.find((candidate) => candidate.id === id))]
    const seen = new Set<string>()
    const rows: FinderRow[] = []
    const rowIds = new Map<string, string>()
    for (const owner of owners) {
      if (!owner?.dataset) continue
      for (const row of owner.dataset.rows) {
        if (seen.has(row._id)) continue
        seen.add(row._id)
        const label = rowLabel(owner.dataset.fields, row)
        let name = rowIds.has(label) ? `${label} (${owner.title})` : label
        for (let count = 2; rowIds.has(name); count += 1) name = `${label} (${owner.title} ${count})`
        rowIds.set(name, row._id)
        rows.push({ value: name, label, detail: owner.title })
      }
    }
    return { rows, rowIds }
  })()
  const finderRows = finder.rows

  /** Scrolls to a row the command search found, and focuses it. */
  const pickRow = (name: string) => {
    const rowId = finder.rowIds.get(name) ?? ''
    const element = [...(formRef.current?.querySelectorAll<HTMLElement>('[data-row-key]') ?? [])].find(
      (candidate) => candidate.getAttribute('data-row-key') === rowId,
    )
    if (!element) {
      const message = `“${name}” is not shown here right now. It may be on another page, filtered out, or on a closed tab.`
      setFinderNote(message)
      if (currentActor() === 'agent') throw new Error(message)
      return
    }
    setFinderNote('')
    element.scrollIntoView({ block: 'nearest' })
    const target = element.tabIndex >= 0 ? element : element.querySelector<HTMLElement>('[tabindex="0"], button, a[href]')
    target?.focus()
  }

  const rootError = errors[tree.id]
  const toolbarSubmitError = rootError && tree.kind !== 'steps' && entries.some((entry) => entry.node.kind === 'submit' && entry.parent?.kind === 'toolbar' && entry.scopeId === tree.id)

  return (
    <VStack gap={3}>
      <Text size="sm" color="secondary">
        Built by the agent. Ask the agent to change its layout.
      </Text>
      {widget.config.description && <Text color="secondary">{widget.config.description}</Text>}
      {toolbarSubmitError && <Banner status="error" container="card" title="Could not submit" description={rootError} />}
      <RowWindowsContext.Provider value={windows}>
        <form ref={formRef} noValidate onSubmit={(event) => event.preventDefault()} style={{ width: '100%', minWidth: 0 }}>
          {renderNode(tree)}
        </form>
      </RowWindowsContext.Provider>
    </VStack>
  )
}

/** Keeps sibling keys stable without adding a wrapper element. */
function Slot({ children }: { children: ReactNode }) {
  return <>{children}</>
}

/** Values already saved in this field, for autocomplete. */
function suggestionsFor(widget: Widget, key: string): string[] {
  const seen = new Set<string>()
  for (const row of widget.dataset?.rows ?? []) {
    const value = row[key]
    if (typeof value === 'string' && value.trim() !== '') seen.add(value)
    if (seen.size >= 20) break
  }
  return [...seen].sort((a, b) => a.localeCompare(b))
}
