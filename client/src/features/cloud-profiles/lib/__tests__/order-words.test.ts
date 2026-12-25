import i18n from 'i18next'
import type { TFunction } from 'i18next'
import { afterEach, describe, expect, it } from 'vitest'
import { whyNotAsked as sameThere } from '../../../../../../server/modules/cloud-profiles/domain/asking'
import { LANGUAGE_IDS, setLanguage } from '../../../../lib/i18n'
import { noticeWords } from '../cloud-words'
import { askable, isAsked, ordersOf, orderStateWords, orderWhyWords, orderWords, whyNotAsked } from '../order-words'
import type { OrderKind, OrderView } from '../types'
import { askableView, OFFICE, orderView } from './cloud-fixtures'

const t = i18n.getFixedT('en', 'cloudProfiles') as TFunction<'cloudProfiles'>
/** Every kind of `ORDER_KINDS` and every word of `ORDER_REFUSALS`, in the server's `domain/orders.ts`. */
const KINDS: Record<OrderKind, [item: string, words: string]> = {
  check: ['chain/K1', 'See what is missing to build Chain K1 «Export»'],
  'spec.start': ['spec/7', 'Build Spec #7 «Export»'], 'spec.stop': ['spec/7', 'Stop Spec #7 «Export»'], 'spec.answer': ['spec/7', 'Answer a proposed change of Spec #7 «Export»'],
  'spec.deliver': ['spec/7', 'Deliver Spec #7 «Export»'], 'spec.discard': ['spec/7', 'Discard Spec #7 «Export»'],
  'chain.launch': ['chain/K1', 'Launch the chain K1 «Export»'], 'chain.hold': ['chain/K1', 'Hold the chain K1 «Export»'],
  'mission.send': ['mission/m1', 'Write in the mission «Export»'], 'mission.card': ['mission/m1', 'Answer a question of the mission «Export»'], 'mission.stop': ['mission/m1', 'Interrupt the agent of the mission «Export»'],
}
const REFUSALS = ['not_opened', 'bad_order', 'clock', 'expired', 'out_of_order', 'not_accepted', 'too_many', 'project_closed', 'not_there', 'elsewhere', 'interrupted', 'changed', 'not_to_start', 'more_comes', 'commands', 'agent', 'repository', 'fetch', 'base_branch', 'limit', 'findings', 'only_there', 'built_alone']
afterEach(() => setLanguage('en'))

describe('what is asked of another computer, in the person’s words', () => {
  it.each(Object.entries(KINDS))('%s', (kind, [item, words]) => {
    expect(orderWords(t, { kind: kind as OrderKind, item, title: 'Export' })).toBe(words)
    expect(noticeWords(t, { code: 'order', computer: 'Office', kind: kind as OrderKind, about: item, title: 'Export', at: '', projectId: 'p1' })).toBe(`Asked from Office: ${words}.`)
  })
  it('without a name, and what this version does not know', () => {
    const noticed = (phone?: true) => noticeWords(t, { code: 'order', ...(phone && { phone }), computer: '', kind: 'spec.stop', about: 'spec/7', title: '', at: '', projectId: 'p1' })
    expect([noticed(), noticed(true)]).toEqual(['Asked from another computer: Stop Spec #7.', 'Asked from Phone: Stop Spec #7.'])
    expect(orderWords(t, { kind: 'spec.start', item: 'spec/7', title: '' })).toBe('Build Spec #7')
    expect(orderWords(t, { kind: 'mission.stop', item: 'mission/m1', title: '' })).toBe('Interrupt the agent of the mission')
    for (const order of [{ kind: null, item: 'spec/7' }, { kind: 'spec.merge' as OrderKind, item: 'spec/7' }, { kind: 'spec.stop' as const, item: null }]) expect(orderWords(t, { ...order, title: 'Export' })).toBe('Something this version does not know')
  })
  it('says what it waits for, or how it ended, and why', () => {
    const waiting = orderView({ expiresAt: new Date(2026, 11, 23, 10, 30).toISOString() })
    expect(orderStateWords(t, waiting)).toMatch(/^Waiting for Office, until 10:30/)
    expect(orderStateWords(t, { ...waiting, state: 'running' })).toBe('Office is on it')
    expect(orderStateWords(t, { ...waiting, state: 'running', direction: 'in' })).toBe('This computer is on it')
    expect(orderStateWords(t, { ...waiting, state: 'expired', computer: { id: 'gone', name: '' } })).toBe('another computer was not there')
    expect(orderWhyWords(t, { state: 'done', code: 'changed' })).toBe('')
    expect(orderWhyWords(t, { state: 'waiting' })).toBe('')
    expect(orderWhyWords(t, { state: 'refused', code: 'commands', detail: 'npm run migrate' })).toBe('It would run commands that nobody has accepted on the computer that received it. Accept them there. (npm run migrate)')
    const chain = { id: 'K1', name: 'Shop' }
    expect(orderWhyWords(t, { state: 'refused', code: 'more_comes', comes: [{ spec: 7, title: 'Export', chain }, { spec: 8, title: '', chain }] })).toBe('It comes with its whole chain (Chain K1 «Shop»): Spec #7 «Export», Spec #8. Launch the chain instead.')
    // Whoever refused it did not say which.
    expect(orderWhyWords(t, { state: 'refused', code: 'more_comes' })).toBe('It comes with its whole chain. Launch the chain instead.')
    expect(orderWhyWords(t, { state: 'refused', code: 'word-of-a-newer-version', detail: 'It says why.' })).toBe('It was refused there. (It says why.)')
  })
  it('says that it was refused only when it was', () => {
    expect(orderWhyWords(t, { state: 'failed', code: 'failed', detail: 'The disk is full.' })).toBe('The disk is full.')
    expect(orderWhyWords(t, { state: 'failed', code: 'failed' })).toBe('')
    expect(orderWhyWords(t, { state: 'unknown', detail: 'socket hang up' })).toBe('socket hang up')
  })
  it('says of one that never left that it did not, and not that nobody was there', () => {
    for (const state of ['failed', 'expired'] as const) {
      const order = orderView({ state, code: 'not_sent', detail: 'too_many_orders' })
      expect([orderStateWords(t, order), orderWhyWords(t, order)]).toEqual(['It could not be sent, so nothing was asked', ''])
    }
  })
  it('has words for every kind, state and refusal in every language', async () => {
    for (const language of LANGUAGE_IDS) {
      await setLanguage(language)
      const words = i18n.getFixedT(language, 'cloudProfiles') as TFunction<'cloudProfiles'>
      const said = [
        ...Object.entries(KINDS).map(([kind, [item]]) => orderWords(words, { kind: kind as OrderKind, item, title: 'Export' })), ...REFUSALS.map((code) => orderWhyWords(words, { state: 'refused', code })),
        ...(['sending', 'waiting', 'running', 'done', 'refused', 'failed', 'unknown', 'expired', 'cancelled'] satisfies Array<OrderView['state']>).map((state) => orderStateWords(words, orderView({ state }))),
        orderStateWords(words, orderView({ state: 'expired', code: 'not_sent' })), orderWhyWords(words, { state: 'refused', code: 'more_comes', comes: [{ spec: 7, title: 'Export', chain: { id: 'K1', name: 'Shop' } }] }),
      ]
      expect(said.filter((text) => !text || /orders\.|\{\{/.test(text)), language).toEqual([])
      expect(new Set(said).size, language).toBe(said.length)
    }
  })
})

describe('whether another computer can be asked', () => {
  it('says the first thing that is missing', () => {
    const there = OFFICE.there!
    expect(whyNotAsked({ there }, 'shop')).toBe('notCompared')
    expect(whyNotAsked({ compared: true }, 'shop')).toBe('older')
    expect(whyNotAsked({ compared: true, there: { ...there, accepts: false } }, 'shop')).toBe('notAccepting')
    expect(whyNotAsked({ compared: true, there }, 'blog')).toBe('noProject')
    expect(whyNotAsked({ compared: true, there }, 'shop')).toBeNull()
    // MCP and a phone say it with the one of the server, which would bring the whole of the orders into the window.
    for (const compared of [true, false]) for (const said of [undefined, there, { ...there, accepts: false }]) for (const project of ['shop', 'blog', undefined]) expect(whyNotAsked({ compared, there: said }, project)).toBe(sameThere({ compared, there: said }, project))
  })
  it('is only another one that is in, about a project of a profile, with a cloud that carries orders', () => {
    expect(askable(askableView(), 'office', 'p1')).toMatchObject({ computer: { id: 'office' }, why: null })
    for (const [view, computer, project] of [
      [askableView(), 'here', 'p1'], [askableView(), 'gone', 'p1'], [askableView(), undefined, 'p1'], [askableView(), 'office', 'local'], [askableView(), 'office', null],
      [askableView({}, { state: 'pending' }), 'office', 'p1'], [askableView({ orders: { ready: false, from: [], sent: [] } }), 'office', 'p1'],
    ] as const) expect(askable(view, computer, project)).toBeNull()
  })
  it('keeps of one thing what goes on and the last that ended, and nothing of what only looked', () => {
    const sent = [
      orderView({ id: 'a', kind: 'check' }), orderView({ id: 'b', state: 'done' }), orderView({ id: 'c' }), orderView({ id: 'd', state: 'refused' }), orderView({ id: 'e', state: 'running', kind: 'spec.answer' }),
      orderView({ id: 'f', item: 'spec/8' }), orderView({ id: 'g', projectId: 'p2' }),
    ]
    const mine = ordersOf(sent, 'p1', 'spec/7')
    expect(mine.map(({ id }) => id)).toEqual(['b', 'c', 'e'])
    expect([isAsked(mine, 'spec.stop'), isAsked(mine, 'spec.answer'), isAsked(mine, 'spec.deliver'), isAsked([sent[1]!], 'spec.stop')]).toEqual([true, true, false, false])
  })
})
