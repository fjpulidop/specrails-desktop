// A yes that waited in Specrails to be read, given in this window before it was closed, on their phone or in words, and
// that did not go ahead: the card says so, shows them why, and goes on with one press.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useSharedWebSocket', async () => ({ useSharedWebSocket: (await import('./fake-socket')).useFakeSocket }))
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { info: vi.fn(), success: vi.fn() } }))
vi.mock('../../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: 'p1', projects: [] }) }))

import { appAttention } from '../../../../../lib/attention/app-attention'
import type { AttentionEvent } from '../../../../../lib/attention/attention-center'
import { agreementStore } from '../../../lib/agreement-store'
import type { LapsedYes, SpecRecord, SpecStanding } from '../../../lib/spec-record'
import { accepts, agreed, becomes, begin, beingRead, card, end, mark, note, person, press, read, state } from './card-harness'
import { archived, intentRecord, intentStanding } from './intent-fixtures'

let told: AttentionEvent[]
beforeEach(() => { begin(); told = []; vi.spyOn(appAttention, 'dispatch').mockImplementation(async (event) => { told.push(event); return 'none' }) })
afterEach(end)

const OUTCOME = 'One press downloads a file with every customer.'
const lapsed = (over: Partial<LapsedYes> = {}): LapsedYes => ({ then: 'live', why: 'changed', at: '2026-12-18T10:05:00.000Z', ...over })
const after = (standing: SpecStanding, over: Partial<LapsedYes> = {}, had: SpecRecord = intentRecord()): SpecStanding => ({ ...standing, lapsed: lapsed(over), had })
const freshOnes = (): Array<string | null> => [...document.querySelectorAll('[data-fresh]')].map((each) => each.getAttribute('data-fresh'))

describe('a yes that waited and did not go ahead', () => {
  it('says which one and why, with what is not as they had it, and one press goes on with it', async () => {
    const host = await card(after(read({ outcome: OUTCOME })), accepts())
    expect(note()).toHaveTextContent('“Build it now” did not go ahead: it has changed since. Read it again before you go on')
    expect(freshOnes()).toEqual(['changed'])
    expect(screen.getByTestId('spec-intent-card')).toHaveTextContent('It used to say: From Customers, one press downloads a file with the customers in front of you, ready to open in a spreadsheet.')
    press('spec-intent-build')
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'live', seen: 'v2' }])
  })

  it('opens what the reading left, and counts it', async () => {
    await card(after(read({ marks: [mark] }), { then: 'save', why: 'marks' }))
    expect(note()).toHaveTextContent('“Just save it” did not go ahead: Auto Check would still change one thing. Press again to go on with it as it is')
    expect(screen.getByTestId('spec-mark')).toBeInTheDocument()
  })

  it.each([
    ['its question', after(intentStanding(intentRecord({ openQuestions: [archived()] }), { stage: 'asks', asks: 1 }), { why: 'asks' }), 'it has a question for you. Answer it and press again'],
    ['that it could not be read', after(read(), { why: 'unread' }), 'it could not be read. Press again to have it read once more'],
    ['what has to be decided', after(read(), { why: 'refused', code: 'to-decide', reason: 'Something has to be decided first.' }), 'there is something to decide before it can start. Press again and you will see it'],
    ['a reason that only Specrails knows', after(read(), { why: 'refused', code: 'unreadable', reason: 'The disk is full.' }), 'The disk is full.'],
  ] as const)('says %s', async (_what, standing, says) => {
    await card(standing)
    expect(note()).toHaveTextContent(`“Build it now” did not go ahead: ${says}`)
  })

  it('pressed in this window, is told from what Specrails says, and wherever they are by then', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build')
    await waitFor(() => expect(agreementStore.read('p1', 7)?.state).toBe('left'))
    person.see(false)
    await becomes(host, { ...after(read({ outcome: OUTCOME })), kept: null })
    await waitFor(() => expect(told).toEqual([expect.objectContaining({ category: 'question', title: 'An Intent changed while it was being read' })]))
    expect(agreementStore.read('p1', 7)).toBeNull()
    expect(note()).toHaveTextContent('“Build it now” did not go ahead: it has changed since.')
  })

  it('gives way to what they press after it', async () => {
    await card(after(intentStanding(intentRecord(), { stage: 'unread' })), accepts())
    press('spec-intent-save')
    await waitFor(() => expect(screen.getByTestId('spec-intent-save')).toHaveAttribute('aria-pressed', 'true'))
    expect(note()).not.toHaveTextContent('did not go ahead')
  })
})
