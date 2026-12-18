import { describe, expect, it } from 'vitest'
import { SPECRAILS_TOAST_CLASS_NAMES } from '../toast-class-names'

describe('toast chrome', () => {
  it('never lets two buttons squeeze the text into a column one character wide', () => {
    // The row wraps, so buttons that do not fit beside the text go under it, to the right.
    expect(SPECRAILS_TOAST_CLASS_NAMES.toast.split(' ')).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'justify-end']))
    // The text can grow but not shrink below a readable width.
    const content = SPECRAILS_TOAST_CLASS_NAMES.content.split(' ')
    expect(content).toContain('flex-1')
    expect(content.some(name => name.startsWith('min-w-[min('))).toBe(true)
    expect(content).not.toContain('min-w-0')
    // The buttons still never shrink, which is why the text needs its own floor.
    expect(SPECRAILS_TOAST_CLASS_NAMES.cancelButton).toContain('shrink-0')
    expect(SPECRAILS_TOAST_CLASS_NAMES.actionButton).toContain('shrink-0')
  })
})
