import { beforeAll, describe, expect, it } from 'vitest'
import i18n, { LANGUAGE_IDS, loadLanguage } from '../../../../lib/i18n'
import { awayWords, notDeliveredWords, stopReason } from '../refusal-words'
import type { NotDelivered } from '../spec-record-api'

const AS_ITS_AGENT_READS_IT = 'As its agent reads it.'
const said = (language: string, answer: Omit<NotDelivered, 'reason'>): string => notDeliveredWords(i18n.getFixedT(language) as never, { reason: AS_ITS_AGENT_READS_IT, ...answer })

beforeAll(async () => { await Promise.all(LANGUAGE_IDS.map(loadLanguage)) })

describe('why a Spec was not delivered', () => {
  it.each([
    ['amendments', { refs: ['A1'] }, 'A1 waits for your answer.'],
    ['no-proof', { refs: ['C1', 'C2'] }, 'C1, C2 have no proof yet.'],
    ['not-accepted', { refs: ['C1'] }, 'The proof of C1 runs a command written elsewhere that has not been accepted on this computer.'],
    ['asked-since', { refs: ['C3'] }, 'C3 was added or changed while it was being checked: it still has to be built and shown.'],
    ['not-shown', { refs: ['C1', 'C2'] }, 'What ran does not show that C1, C2 are met.'],
    ['checks-fail', {}, 'Something fails because of this change. The last verification says what.'],
    ['cannot-run', {}, 'The checks could not run: something is missing on this computer. The last verification says what.'],
    ['not-finished', {}, 'The checks did not finish.'],
    ['changed-meanwhile', {}, 'The work changed while it was being checked. Deliver it again once nobody is writing in it.'],
    ['findings', { findings: [{ id: 'R1' }, { id: 'R2' }] }, 'R1, R2 are review findings that block.'],
    ['no-reviews-left', { findings: [{ id: 'R1' }] }, 'The reviews ran out and R1 still blocks.'],
    ['remarks', { remarks: [{ id: 'R1' }] }, 'The review approves. R1 takes a minute to put right: its agent does it before delivering.'],
    ['remarks', { remarks: [{ id: 'R1' }, { id: 'R2' }] }, 'The review approves. R1, R2 take a minute to put right: its agent does it before delivering.'],
  ] as const)('is said for the person: %s', (why, about, words) => {
    const answer = { why, ...about } as unknown as Omit<NotDelivered, 'reason'>
    expect(said('en', answer)).toBe(words)
    // In their language, and never with a word left to fill in.
    for (const language of LANGUAGE_IDS.filter((id) => id !== 'en')) expect(said(language, answer), language).not.toMatch(new RegExp(`${AS_ITS_AGENT_READS_IT}|\\{\\{|deliver\\.why|${words.slice(0, 20)}`))
  })

  it('is said as it came when it is another reason', () => {
    expect(said('es', {})).toBe(AS_ITS_AGENT_READS_IT)
    expect(said('es', { why: 'one-of-a-later-version' })).toBe(AS_ITS_AGENT_READS_IT)
  })
})

describe('why a Spec stopped because its agent could not work', () => {
  it('is said in every language, with the words of the agent only when nobody else has any', () => {
    const said = "Model 'x' not found"
    for (const language of LANGUAGE_IDS) for (const code of ['signin', 'notStarted', 'silent', 'failed']) {
      const words = stopReason(i18n.getFixedT(language) as never, { rule: 'noProgress', reason: said, code })
      expect(words, `${language} ${code}`).not.toMatch(/\{\{|stop\.agent/)
      expect(words.includes(said), `${language} ${code}`).toBe(code === 'failed')
    }
  })
})

describe('what was not there when it was needed', () => {
  const away = (language: string, of: string, why: string): string | null => awayWords(i18n.getFixedT(language) as never, { of, why })

  it('is said for the person when it was an engine', () => {
    expect(away('en', 'codex', 'network')).toBe('Nothing you did caused it. There is no connection to the provider.')
    for (const language of LANGUAGE_IDS) for (const why of ['quota', 'network', 'provider', 'signin']) expect(away(language, 'claude', why), `${language} ${why}`).not.toMatch(/\{\{|card\.state/)
  })

  it('is left as it came when it was git, or for a reason without words of its own', () => {
    expect([away('es', 'git', 'network'), away('es', 'claude', 'engine'), awayWords(i18n.getFixedT('es') as never, undefined)]).toEqual([null, null, null])
  })
})
