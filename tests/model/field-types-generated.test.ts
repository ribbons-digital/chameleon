import { beforeEach, describe, expect, it } from 'vitest'
import { validateValue, withLocalOffset } from '../../src/model/fields'
import type { Field } from '../../src/model/types'
import { useBoardStore } from '../../src/store/boardStore'
import { submitFormValues } from '../../src/store/submit'
import { makeMintedTool } from '../../src/webmcp/minted'
import { addRows } from '../../src/webmcp/tools/data'
import { createFormTool } from '../../src/webmcp/tools/mint'
import { addWidget } from '../../src/webmcp/tools/widgets'
import { collectFormSubmission, type FormValue } from '../../src/widgets/formValues'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

/**
 * Generated checks for the five field types of spec 4.1. Each value goes
 * through add_rows, the human form submit, and a minted tool. All three must
 * agree with each other and with an independent reading of the spec rule.
 */

// Seeded, so every run checks the same cases.
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const next = random(20261128)
const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
const pick = <T,>(items: readonly T[]): T => items[int(0, items.length - 1)]
const pad = (value: number, size = 2) => String(value).padStart(size, '0')

type Expect = { ok: true; value: unknown } | { ok: false }
type Case = { value: unknown; expect: Expect }

const accept = (value: unknown): Expect => ({ ok: true, value })
const reject: Expect = { ok: false }

// Empty input: an optional field stores nothing, a required one is refused.
function emptyCases(field: Field): Case[] {
  const empties: unknown[] = [undefined, null, '']
  if (field.type === 'multi_select' || field.type === 'reference') empties.push([])
  return empties.map((value) => ({
    value,
    expect: field.required ? reject : accept(undefined),
  }))
}

function timeCases(): Case[] {
  const cases: Case[] = [
    { value: '00:00', expect: accept('00:00') },
    { value: '23:59', expect: accept('23:59') },
    { value: '9:05', expect: accept('09:05') },
    { value: '0:00', expect: accept('00:00') },
    { value: '24:00', expect: reject },
    { value: '12:60', expect: reject },
    { value: '9:5', expect: reject },
    { value: '09:05:00', expect: reject },
    { value: '9am', expect: reject },
    { value: 905, expect: reject },
    { value: ' 09:05', expect: reject },
  ]
  for (let i = 0; i < 60; i += 1) {
    const hour = int(0, 30)
    const minute = int(0, 70)
    const hourText = next() < 0.3 ? String(hour) : pad(hour)
    const value = `${hourText}:${pad(minute)}`
    const valid = hour <= 23 && minute <= 59 && hourText.length <= 2
    cases.push({ value, expect: valid ? accept(`${pad(hour)}:${pad(minute)}`) : reject })
  }
  return cases
}

function daysIn(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function datetimeCases(): Case[] {
  const cases: Case[] = [
    { value: '2026-11-28T09:30:00Z', expect: accept('2026-11-28T09:30:00Z') },
    { value: '2026-11-28T09:30Z', expect: accept('2026-11-28T09:30Z') },
    { value: '2026-11-28T09:30:00.123+08:00', expect: accept('2026-11-28T09:30:00.123+08:00') },
    { value: '2024-02-29T23:59:59-05:00', expect: accept('2024-02-29T23:59:59-05:00') },
    { value: '2026-11-28', expect: accept(withLocalOffset('2026-11-28')) },
    { value: '2025-02-29T10:00:00Z', expect: reject },
    { value: '2026-11-28T09:30:00', expect: reject },
    { value: '2026-11-28 09:30:00Z', expect: reject },
    { value: '2026-11-28T24:00:00Z', expect: reject },
    { value: '2026-13-01T00:00:00Z', expect: reject },
    { value: '2026-11-28T09:30:00z', expect: reject },
    { value: 1764322200000, expect: reject },
    { value: 'tomorrow', expect: reject },
  ]
  for (let i = 0; i < 60; i += 1) {
    const year = int(1999, 2040)
    const month = int(1, 13)
    const day = int(1, 31)
    const hour = int(0, 25)
    const minute = int(0, 60)
    const second = int(0, 60)
    const offset = pick(['Z', '+00:00', '+05:30', '-08:00', '+14:00', '', '+5:00'])
    const value = `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}${offset}`
    const valid =
      month <= 12 &&
      day <= daysIn(year, month) &&
      hour <= 23 &&
      minute <= 59 &&
      second <= 59 &&
      offset !== '' &&
      offset !== '+5:00'
    cases.push({ value, expect: valid ? accept(value) : reject })
  }
  return cases
}

const COLORS = ['red', 'green', 'blue', 'light blue'] as const

function multiSelectCases(): Case[] {
  const cases: Case[] = [
    { value: ['red'], expect: accept(['red']) },
    { value: [...COLORS], expect: accept([...COLORS]) },
    { value: 'green', expect: accept(['green']) },
    { value: [' blue '], expect: accept(['blue']) },
    { value: ['red', 'red'], expect: reject },
    { value: ['purple'], expect: reject },
    { value: 'purple', expect: reject },
    { value: ['Red'], expect: reject },
    { value: [1], expect: reject },
    { value: { red: true }, expect: reject },
  ]
  for (let i = 0; i < 60; i += 1) {
    const size = int(1, 5)
    const items: string[] = []
    for (let j = 0; j < size; j += 1) {
      items.push(next() < 0.85 ? pick(COLORS) : pick(['purple', 'RED', 'teal']))
    }
    const valid =
      items.every((item) => (COLORS as readonly string[]).includes(item)) &&
      new Set(items).size === items.length
    cases.push({ value: items, expect: valid ? accept(items) : reject })
  }
  return cases
}

function colorCases(): Case[] {
  const cases: Case[] = [
    { value: '#000000', expect: accept('#000000') },
    { value: '#ffffff', expect: accept('#ffffff') },
    { value: '#ABCDEF', expect: accept('#abcdef') },
    { value: '#fA0', expect: accept('#ffaa00') },
    { value: '#abcd', expect: reject },
    { value: 'abcdef', expect: reject },
    { value: '#ggg', expect: reject },
    { value: '#1234567', expect: reject },
    { value: 'red', expect: reject },
    { value: 0xffffff, expect: reject },
  ]
  const digits = '0123456789abcdefABCDEFgxz'
  for (let i = 0; i < 60; i += 1) {
    const length = pick([3, 6, 6, 4, 5, 7])
    let body = ''
    for (let j = 0; j < length; j += 1) body += digits[int(0, digits.length - 1)]
    const hash = next() < 0.9 ? '#' : ''
    const value = `${hash}${body}`
    const valid = hash === '#' && (length === 3 || length === 6) && /^[0-9a-fA-F]+$/.test(body)
    let expected: Expect = reject
    if (valid) {
      const lower = body.toLowerCase()
      expected = accept(
        length === 3 ? `#${[...lower].map((c) => c + c).join('')}` : `#${lower}`,
      )
    }
    cases.push({ value, expect: expected })
  }
  return cases
}

function referenceCases(rowIds: string[], multiple: boolean): Case[] {
  const missing = ['r_missing1', 'r_notarow99']
  const malformed = ['missing', 'w_abcdef12', 'r_ab', 42]
  const cases: Case[] = []
  if (multiple) {
    cases.push(
      { value: [rowIds[0]], expect: accept([rowIds[0]]) },
      { value: rowIds, expect: accept(rowIds) },
      { value: rowIds[0], expect: reject },
      { value: [rowIds[0], rowIds[0]], expect: reject },
      { value: [rowIds[0], missing[0]], expect: reject },
      { value: [malformed[0]], expect: reject },
    )
    for (let i = 0; i < 40; i += 1) {
      const size = int(1, 4)
      const items: unknown[] = []
      for (let j = 0; j < size; j += 1) {
        const roll = next()
        items.push(roll < 0.8 ? pick(rowIds) : roll < 0.9 ? pick(missing) : pick(malformed))
      }
      const valid =
        items.every((id) => typeof id === 'string' && rowIds.includes(id)) &&
        new Set(items).size === items.length
      cases.push({ value: items, expect: valid ? accept(items) : reject })
    }
  } else {
    for (const id of rowIds) cases.push({ value: id, expect: accept(id) })
    for (const id of [...missing, ...malformed]) cases.push({ value: id, expect: reject })
    cases.push({ value: [rowIds[0]], expect: reject })
  }
  return cases
}

type Paths = { addRows: Expect; form: Expect; minted: Expect }

async function runPaths(
  formId: string,
  field: Field,
  value: unknown,
): Promise<Paths> {
  const readLast = (): Expect => {
    const rows = useBoardStore
      .getState()
      .document.widgets.find((widget) => widget.id === formId)?.dataset?.rows
    const row = rows?.[rows.length - 1]
    return accept(row?.[field.key])
  }
  const rowsBefore = () =>
    useBoardStore.getState().document.widgets.find((widget) => widget.id === formId)
      ?.dataset?.rows.length ?? 0

  const input = value === undefined ? {} : { [field.key]: value }

  let count = rowsBefore()
  const viaAddRows = await executeTool(addRows, { widgetId: formId, rows: [input] })
  const addRowsResult = viaAddRows.ok && rowsBefore() === count + 1 ? readLast() : reject

  count = rowsBefore()
  const submission = collectFormSubmission([field], { [field.key]: value as FormValue })
  const viaForm = submitFormValues(formId, submission, 'human')
  const formResult = viaForm.ok && rowsBefore() === count + 1 ? readLast() : reject

  count = rowsBefore()
  const record = useBoardStore.getState().document.mintedTools[0]
  const minted = makeMintedTool(record, [field])
  const viaMinted = await executeTool(minted, input)
  const mintedResult = viaMinted.ok && rowsBefore() === count + 1 ? readLast() : reject

  return { addRows: addRowsResult, form: formResult, minted: mintedResult }
}

async function formWith(field: Field): Promise<string> {
  const form = await executeTool(addWidget, {
    type: 'form',
    title: `Form for ${field.type}`,
    fields: [field],
  })
  expect(form.ok).toBe(true)
  const minted = await executeTool(createFormTool, {
    widgetId: form.widgetId,
    toolName: 'log_entry',
    description: 'Records one entry with the single field this form has. Example: log one value.',
  })
  expect(minted.ok).toBe(true)
  return form.widgetId as string
}

async function expectParity(field: Field, cases: Case[]) {
  const formId = await formWith(field)
  const all = [...emptyCases(field), ...cases]
  const mismatches: Array<{ value: unknown; expected: Expect; got: Paths }> = []
  for (const testCase of all) {
    const got = await runPaths(formId, field, testCase.value)
    const same =
      JSON.stringify(got.addRows) === JSON.stringify(testCase.expect) &&
      JSON.stringify(got.form) === JSON.stringify(testCase.expect) &&
      JSON.stringify(got.minted) === JSON.stringify(testCase.expect)
    if (!same) mismatches.push({ value: testCase.value, expected: testCase.expect, got })
  }
  expect(mismatches).toEqual([])
  return all.length
}

describe('generated field values: add_rows, form, and minted tool agree', () => {
  beforeEach(() => resetBoard(emptyBoard()))

  for (const required of [false, true]) {
    const label = required ? 'required' : 'optional'

    it(`time (${label})`, async () => {
      const count = await expectParity(
        { key: 'at', label: 'At', type: 'time', required },
        timeCases(),
      )
      expect(count).toBeGreaterThan(60)
    })

    it(`datetime (${label})`, async () => {
      await expectParity(
        { key: 'starts', label: 'Starts', type: 'datetime', required },
        datetimeCases(),
      )
    })

    it(`multi_select (${label})`, async () => {
      await expectParity(
        { key: 'tags', label: 'Tags', type: 'multi_select', required, options: [...COLORS] },
        multiSelectCases(),
      )
    })

    it(`color (${label})`, async () => {
      await expectParity(
        { key: 'shade', label: 'Shade', type: 'color', required },
        colorCases(),
      )
    })

    for (const multiple of [false, true]) {
      it(`reference${multiple ? ' (multiple)' : ''} (${label})`, async () => {
        const target = await executeTool(addWidget, {
          type: 'table',
          title: 'People',
          fields: [{ key: 'name', label: 'Name', type: 'text', required: true }],
        })
        const added = await executeTool(addRows, {
          widgetId: target.widgetId,
          rows: [{ name: 'Ada' }, { name: 'Grace' }, { name: 'Linus' }],
        })
        const rowIds = added.rowIds as string[]
        await expectParity(
          {
            key: 'owner',
            label: 'Owner',
            type: 'reference',
            required,
            target: target.widgetId as string,
            ...(multiple ? { multiple: true } : {}),
          },
          referenceCases(rowIds, multiple),
        )
      })
    }
  }
})

describe('the new types outside the three paths', () => {
  it('turns a Date into an ISO datetime and rejects an invalid Date', () => {
    const field: Field = { key: 'at', label: 'At', type: 'datetime', required: false }
    expect(validateValue(field, new Date('2026-11-28T09:30:00Z'))).toEqual({
      ok: true,
      value: '2026-11-28T09:30:00.000Z',
    })
    expect(validateValue(field, new Date('nope')).ok).toBe(false)
  })

  it('adds this browser offset to a date-only datetime', () => {
    const value = withLocalOffset('2026-11-28')
    expect(value).toMatch(/^2026-11-28T00:00:00[+-]\d{2}:\d{2}$/)
    expect(new Date(value!).getTime()).toBe(new Date(2026, 10, 28).getTime())
  })
})
