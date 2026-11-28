import { Banner } from '@astryxdesign/core/Banner'
import { Grid } from '@astryxdesign/core/Grid'
import { Heading } from '@astryxdesign/core/Heading'
import { HStack } from '@astryxdesign/core/HStack'
import { Text } from '@astryxdesign/core/Text'
import { useToast } from '@astryxdesign/core/Toast'
import { VStack } from '@astryxdesign/core/VStack'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { fieldsByKey, toLocalDateTime, withLocalOffset } from '../model/fields'
import { LIMITS } from '../model/limits'
import type { Actor, Field, ViewNode, ViewWidget as ViewWidgetModel, Widget } from '../model/types'
import { draftScopes, isDataKind, walkTree } from '../model/view'
import { useBoardStore } from '../store/boardStore'
import { submitFormValues } from '../store/submit'
import { AgentCheckbox } from '../uisdk/AgentCheckbox'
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

export function ViewWidgetView({ widget }: { widget: ViewWidgetModel }) {
  const tree = widget.config.tree
  const fields = widget.dataset.fields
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
      const key = prop<string>(entry.node, 'field')
      if (key && entry.step) map.set(key, { index: entry.step.index, label: labels[entry.step.index] ?? '' })
    }
    return map
  }

  const submit = (scopeId: string, actor: Actor) => {
    const inputs = scopes.get(scopeId)?.inputs ?? []
    const keys = [...new Set(inputs.map((entry) => prop<string>(entry.node, 'field')).filter(Boolean))] as string[]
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
      setErrors({ ...errors, [scopeId]: message })
      if (actor === 'agent') throw new Error(message)
      return
    }
    setErrors({ ...errors, [scopeId]: '' })
    const { [scopeId]: _cleared, ...rest } = draftsRef.current
    updateDrafts(rest)
    if (steps[scopeId] !== undefined) setSteps({ ...steps, [scopeId]: 0 })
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
        // Drawn by the list, table, or tree they belong to.
        return null
      default:
        if (isDataKind(node.kind)) return <DataNode node={node} view={widget} widgets={widgets} />
        return renderInput(node)
    }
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
      <form noValidate onSubmit={(event) => event.preventDefault()} style={{ width: '100%', minWidth: 0 }}>
        {renderNode(tree)}
      </form>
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
