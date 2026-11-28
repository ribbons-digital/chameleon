import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { SelectField } from '../../src/uisdk/fields'

/*
 * A table choice cell opens its list at once. The list must open on the
 * current choice, so the first Down arrow moves to the next choice and not
 * to the top of the list. Before the fix, nothing was highlighted, so a
 * person who pressed Down and Enter picked the first choice by mistake.
 */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
// jsdom has no getAnimations. The popup's close animation calls it after the
// test ends, which fails the run with an unhandled error. UI SDK's own test
// helper fills the same gap.
Element.prototype.getAnimations ??= () => []

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

function highlighted() {
  return [...document.querySelectorAll('[role="option"]')]
    .filter((option) => option.hasAttribute('data-highlighted'))
    .map((option) => option.textContent)
}

describe('SelectField that opens on its own', () => {
  it('highlights the current choice when it opens', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(
        <SelectField
          label="RSVP for Jo Chen"
          isLabelHidden
          isDefaultOpen
          choices={[
            { value: '', label: 'None' },
            { value: 'Invited', label: 'Invited' },
            { value: 'Yes', label: 'Yes' },
            { value: 'No', label: 'No' },
          ]}
          value="Yes"
          onValueChange={() => {}}
        />,
      )
    })

    expect(document.querySelectorAll('[role="option"]')).toHaveLength(4)
    expect(highlighted()).toEqual(['Yes'])
  })
})

describe('SelectField with no value', () => {
  // A table choice cell with no value showed "None" with no check mark,
  // because the empty value never matched the "None" choice.
  it('marks "None" as the chosen choice', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(
        <SelectField
          label="Tier for Acme"
          isLabelHidden
          isDefaultOpen
          choices={[
            { value: '', label: 'None' },
            { value: 'Gold', label: 'Gold' },
          ]}
          value={undefined}
          onValueChange={() => {}}
        />,
      )
    })

    const selected = [...document.querySelectorAll('[role="option"]')]
      .filter((option) => option.getAttribute('aria-selected') === 'true')
      .map((option) => option.textContent)
    expect(selected).toEqual(['None'])
  })
})
