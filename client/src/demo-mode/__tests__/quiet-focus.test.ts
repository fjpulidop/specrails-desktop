import { afterEach, describe, expect, it } from 'vitest'
import { waitForVisitorToFocus } from '../quiet-focus'

afterEach(() => { window.dispatchEvent(new Event('pointerdown')); document.body.replaceChildren() })

describe('the focus of the demo', () => {
  it('stays with the page around it until the visitor touches the app', () => {
    const input = document.body.appendChild(document.createElement('input'))
    waitForVisitorToFocus()
    input.focus()
    expect(document.activeElement).toBe(document.body)
    window.dispatchEvent(new Event('pointerdown'))
    input.focus()
    expect(document.activeElement).toBe(input)
  })
})
