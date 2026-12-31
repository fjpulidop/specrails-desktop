import fs from 'node:fs'
import path from 'node:path'
import { act, render, screen } from '@testing-library/react'
import { Toaster, toast } from 'sonner'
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

  it('blurs what is behind it in every engine: the build adds the prefixed line, and keeps only that one when both are written', () => {
    const glass = fs.readFileSync(path.join(__dirname, '..', '..', 'globals.css'), 'utf8').match(/@utility glass-card \{[^}]*\}/)![0]
    expect(glass).toContain('  backdrop-filter: blur(')
    expect(glass).not.toContain('-webkit-')
  })

  it('shows the text of the first notice of a pile, and only the edge of those behind', async () => {
    const rules = fs.readFileSync(path.join(__dirname, '..', '..', 'globals.css'), 'utf8').match(/^\[data-sonner-toast\][^{]*\{[^}]*\}/gm)!
    render(<><style>{rules.join('\n')}</style><Toaster toastOptions={{ unstyled: true, classNames: SPECRAILS_TOAST_CLASS_NAMES }} /></>)
    act(() => { toast('The first to come'); toast('The last to come') })
    const shown = async (text: string) => getComputedStyle((await screen.findByText(text)).closest('[data-content]')!).opacity
    expect(await shown('The last to come')).not.toBe('0')
    expect(await shown('The first to come')).toBe('0')
  })
})
