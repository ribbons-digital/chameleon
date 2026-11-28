import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useBoardStore } from '../../src/store/boardStore'
import { addWidget } from '../../src/webmcp/tools/widgets'
import { FormWidgetView } from '../../src/widgets/FormWidget'
import { emptyBoard, executeTool, resetBoard } from '../helpers'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined

beforeEach(() => resetBoard(emptyBoard()))

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

describe('a form with no fields', () => {
  // A form asks for fields, so "No columns yet" used the wrong word.
  it('says it has no fields yet', async () => {
    await executeTool(addWidget, { type: 'form', title: 'Sign up', fields: [] })
    const widget = useBoardStore.getState().document.widgets[0]
    if (widget?.type !== 'form') throw new Error('no form')
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(<FormWidgetView widget={widget} />))
    expect(document.body.textContent).toContain('No fields yet')
    expect(document.body.textContent).not.toContain('No columns yet')
  })
})
