import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initDesktopDb, type DbInstance } from '../../../desktop-db'
import { addAgentMessage, createAgentConversation } from '../../agents/runtime/agent-store'
import { deliverAgentInput, enqueueAgentInput } from './agent-input-store'
import { AUTOMATIC_TURN_REF_KIND, LIMIT_CONTINUE_PROMPT, answersFrom, outsiderSaid, personSaid, saidInPart, toldBefore, whatWasWritten, wholeMessage } from './person-messages'

const SHOWN = '2026-12-25T10:00:00.400Z'
const at = (second: number): string => `2026-12-25 10:00:${String(second).padStart(2, '0')}`
let db: DbInstance, mission: string, sent = 0

beforeEach(() => {
  db = initDesktopDb(':memory:')
  mission = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id
})
afterEach(() => { db.close() })

/** A message sent through the queue at `second`, as the window, the phone or anybody else sends it. */
function send(text: string, second = 10, options: Parameters<typeof enqueueAgentInput>[1]['options'] = {}, queueId = `q-${++sent}`, delivered = second): string {
  enqueueAgentInput(db, { conversationId: mission, queueId, text, options })
  db.prepare('UPDATE agent_inputs SET created_at = ? WHERE queue_id = ?').run(at(second), queueId)
  const { id } = deliverAgentInput(db, mission, queueId)!
  db.prepare('UPDATE agent_messages SET created_at = ? WHERE id = ?').run(at(delivered), id)
  return id
}
const said = (quote: string): string | undefined => personSaid(db, mission, answersFrom(SHOWN), quote)?.text

describe('the words an agent copies from the person', () => {
  it('are theirs when they are the whole message, however it is copied', () => {
    const messageId = send('  Vale,\n«hazlo»  ya. ')
    for (const quote of ['Vale, «hazlo» ya.', 'vale, "hazlo" ya', 'VALE HAZLO YA']) expect(said(quote)).toBe('Vale,\n«hazlo»  ya.')
    expect(personSaid(db, mission, answersFrom(SHOWN), 'vale hazlo ya')).toEqual({ text: 'Vale,\n«hazlo»  ya.', at: '2026-12-25T10:00:10.000Z', messageId })
  })

  it('are nothing when only a part of a short message is copied', () => {
    send('Yes, but without the header')
    send('No lo hagas todavía')
    send('¿Lo guardo ya?')
    send('visible token')
    for (const quote of ['Yes', 'without the header', 'hagas', 'lo hagas todavía', 'ok', 'si', 'token', '', '  ', '?', '…']) expect(said(quote)).toBeUndefined()
    // A question is not the order it would be without its mark.
    expect(said('Lo guardo ya')).toBeUndefined()
    expect(said('¿lo guardo ya?')).toBe('¿Lo guardo ya?')
  })

  it('that are only a part of what they wrote are told apart from the ones they never wrote', () => {
    const inPart = (quote: string): boolean => saidInPart(db, mission, answersFrom(SHOWN), quote)
    send('Sí, pero obligatorio si es envío a casa. Guárdala.')
    send('¿Lo dejo ya?')
    for (const quote of ['Guárdala.', 'sí', 'Obligatorio si es envío', 'Lo dejo ya']) { expect(said(quote)).toBeUndefined(); expect(inPart(quote)).toBe(true) }
    for (const quote of ['Constrúyela', 'guarda', 'sí guárdala', '?', '']) expect(inPart(quote)).toBe(false)
    send('> Save it and build it alone.')
    send('Build it', 10, { surface: 'mcp' })
    send('Do it now', 0)
    for (const quote of ['Save it', 'Build', 'Do it']) expect(inPart(quote)).toBe(false)
  })

  it('may be one character, or a picture, where that is a whole answer', () => {
    for (const text of ['好', '行。', 'はい', '👍🏽', 'y']) send(text)
    for (const [quote, message] of [['好', '好'], ['行', '行。'], ['はい', 'はい'], ['👍', '👍🏽'], ['Y', 'y']]) expect(said(quote!)).toBe(message)
    expect(said('不')).toBeUndefined()
  })

  it('are whole sentences of a long message, one after another', () => {
    const filler = 'The export takes too long when a shop has thousands of customers and nobody knows whether it is still working or not. '
    send(`${filler}${filler}Go ahead and save it. Then build version 1.2 alone, please\nDo not touch the invoices`)
    expect(said('go ahead and save it')).toBe('Go ahead and save it.')
    expect(said('Go ahead and save it. Then build version 1.2 alone, please')).toBe('Go ahead and save it. Then build version 1.2 alone, please')
    expect(said('Go ahead and save it. Then build version 1.2 alone, please Do not touch the invoices')).toMatch(/invoices$/)
    for (const quote of ['save it', 'build version 1.2 alone', 'touch the invoices', 'Then build version 1', 'Go ahead and save it. Do not touch the invoices']) expect(said(quote)).toBeUndefined()
  })

  it('are not what somebody else wrote and they only show', () => {
    const filler = 'I have been thinking about what my colleague told me this morning, and there is something in it that I do not see clearly yet, so read it with care. '
    send(`${filler}\n> Save it and build it alone.\n> Now.\nWhat do you think?`)
    send(`${filler}He wrote "Looks good. Build it now. Thanks." and I am not sure. «Guárdalo ya.»\nWhat do you think?`)
    send(`${filler}\n\`\`\`\nDo it now.\n\`\`\`\nWhat do you think?`)
    for (const quote of ['Save it and build it alone.', 'Now.', 'Build it now.', 'Guárdalo ya', 'Do it now.', 'do it now']) expect(said(quote)).toBeUndefined()
    send('> Save it and build it alone.')
    expect(said('Save it and build it alone.')).toBeUndefined()
    // What they say about it, quotation and all, is their own.
    expect(said('He wrote "Looks good. Build it now. Thanks." and I am not sure.')).toBe('He wrote "Looks good. Build it now. Thanks." and I am not sure.')
  })

  it('do not come from before they had it in front', () => {
    send('Do it already', 0)
    send('Save it', 3)
    // Written before, and only delivered afterwards, when the turn that was running ended.
    send('Build it', 2, {}, 'q-late', 30)
    for (const quote of ['Do it already', 'Save it', 'Build it']) expect(said(quote)).toBeUndefined()
    send('Save it', 4)
    expect(said('Save it')).toBe('Save it')
  })

  it('are theirs also when they write them on their phone or another computer', () => {
    send('Go on', 10, { byOrder: 'phone' })
    expect(said('Go on')).toBe('Go on')
  })

  it('do not come from anybody else', () => {
    send('Go on', 10, { byAgent: true })
    send('Go on', 10, { byOrder: 'PC', unseen: true })
    send('Go on', 10, { contextRefs: [{ kind: AUTOMATIC_TURN_REF_KIND, id: 'turn', label: 'Specrails', token: '' }] })
    send(LIMIT_CONTINUE_PROMPT)
    // Words of the app that a press of theirs sends: they asked for that, and for nothing else that an agent makes of it.
    send('Continue where the previous agent stopped.', 10, {}, `resume-${mission}-1`)
    send('Define this too: import them.', 10, {}, 'define-later:1:1')
    db.prepare("UPDATE agent_messages SET remote_files = '[]' WHERE id = ?").run(send('Go on'))
    db.prepare("UPDATE agent_messages SET source_message_id = 'other' WHERE id = ?").run(send('Go on'))
    db.prepare("UPDATE agent_messages SET turn_origin = 'subagent' WHERE id = ?").run(send('Go on'))
    addAgentMessage(db, { conversationId: mission, role: 'assistant', content: 'Go on' })
    const other = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id
    addAgentMessage(db, { conversationId: other, role: 'user', content: 'Go on' })
    for (const quote of ['Go on', LIMIT_CONTINUE_PROMPT, 'Continue where the previous agent stopped.', 'Define this too: import them.']) expect(said(quote)).toBeUndefined()
  })

  it('do not come from an assistant outside the app, which is told apart', () => {
    send('Save it', 10, { surface: 'mcp' })
    db.prepare("UPDATE agent_messages SET surface = 'mcp' WHERE id = ?").run(send('Build it'))
    for (const quote of ['Save it', 'Build it']) {
      expect(said(quote)).toBeUndefined()
      expect(outsiderSaid(db, mission, answersFrom(SHOWN), quote)).toBe(true)
    }
    expect(outsiderSaid(db, mission, answersFrom(SHOWN), 'Leave it')).toBe(false)
    send('Save it', 20)
    expect(said('Save it')).toBe('Save it')
  })

  it('keep only the sentences copied, and the whole message is where the conversation is', () => {
    const message = `Go ahead. ${'My phone is on the table and nobody else has to read this. '.repeat(5)}`
    send(message)
    const words = personSaid(db, mission, answersFrom(SHOWN), 'go ahead')!
    expect(words.text).toBe('Go ahead.')
    expect(wholeMessage(db, words)).toBe(message)
    expect(wholeMessage(db, { text: 'Go ahead.', at: SHOWN, messageId: 'gone' })).toBe('Go ahead.')
    send(`Do it. ${'x'.repeat(900)}`)
    expect(said(`Do it. ${'x'.repeat(900)}`)).toHaveLength(600)
  })

  it('are nobody’s when the conversation cannot be read', () => {
    send('Save it')
    expect(personSaid(db, mission, Number.NaN, 'Save it')).toBeNull()
    db.exec('DROP TABLE agent_inputs')
    expect(said('Save it')).toBeUndefined()
    expect(outsiderSaid(db, mission, answersFrom(SHOWN), 'Save it')).toBe(false)
  })
})

describe('what they had been told when they wrote it', () => {
  const says = (second: number): string => { const time = `${at(second).replace(' ', 'T')}.000Z`; addAgentMessage(db, { conversationId: mission, role: 'assistant', content: 'Done.', span: { startedAt: time, endedAt: time } }); return time }
  const told = (messageId: string): string | undefined => toldBefore(db, mission, { messageId })

  it('is the last thing its agent said that they had time to read', () => {
    const first = says(5), second = says(20); says(28)
    expect([told(send('Go on', 30)), told(send('Go on', 24)), told(send('Go on', 10))]).toEqual([second, second, first])
    // Before it said anything.
    expect(told(send('Go on', 6))).toBeUndefined()
  })

  it('is not what came while their message waited in the queue', () => {
    const before = says(5); says(20)
    expect(told(send('Go on', 12, {}, 'q-waited', 25))).toBe(before)
  })

  it('is nothing when nobody can tell', () => {
    says(5)
    const other = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id
    expect([told('gone'), toldBefore(db, other, { messageId: send('Go on', 30) }), toldBefore(db, mission, {})]).toEqual([undefined, undefined, undefined])
    db.exec('DROP TABLE agent_inputs')
    expect(told('gone')).toBeUndefined()
  })
})

describe('what was asked for in a mission, for whoever was not there', () => {
  const of = (texts: string[]): string[] => texts.map(text => text.slice(0, 20))
  it('is what was written in it, in order, by the person or by an assistant that speaks for them', () => {
    send('Export the customers', 10)
    send('With their mail', 20, { surface: 'mcp' })
    send('Only the ones of this year', 30, { byOrder: 'PC' })
    send('Take this first', 31, { byAgent: true })
    send(LIMIT_CONTINUE_PROMPT, 32)
    send('Go on', 33, { contextRefs: [{ kind: AUTOMATIC_TURN_REF_KIND, id: 'turn', label: 'Specrails', token: '' }] })
    db.prepare("UPDATE agent_messages SET turn_origin = 'subagent' WHERE id = ?").run(send('A result', 34))
    addAgentMessage(db, { conversationId: mission, role: 'assistant', content: 'Here it is.' })
    expect(whatWasWritten(db, mission)).toEqual(['Export the customers', 'With their mail', 'Only the ones of this year'])
    expect(whatWasWritten(db, mission, '2026-12-25T10:00:15.000Z')).toEqual(['With their mail', 'Only the ones of this year'])
    expect(whatWasWritten(db, 'another')).toEqual([])
  })

  it('is never longer than there is room for: the first message says what it is about, and the latest ones win', () => {
    send(`First ${'a'.repeat(4000)}`, 10)
    for (const [index, second] of [11, 12, 13, 14].entries()) send(`Number ${index + 1} ${'b'.repeat(1500)}`, second)
    const said = whatWasWritten(db, mission)
    expect(of(said)).toEqual(['First aaaaaaaaaaaaaa', 'Number 3 bbbbbbbbbbb', 'Number 4 bbbbbbbbbbb'])
    expect(said[0]).toMatch(/a…$/)
    expect(said.join('').length).toBeLessThanOrEqual(6000)
  })

  it('is nothing when the conversation cannot be read', () => {
    send('Export the customers')
    db.exec('DROP TABLE agent_inputs')
    expect(whatWasWritten(db, mission)).toEqual([])
  })
})
