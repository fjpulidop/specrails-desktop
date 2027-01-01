import { beforeEach, describe, expect, it } from 'vitest'
import { askedByPerson } from './asked-by-person'
import type { DbInstance } from './db'
import { initDesktopDb } from './desktop-db'
import { ASKED_TO_RESOLVE } from './modules/harness/runtime/spec-merge'
import { addAgentMessage, createAgentConversation } from './modules/agents/runtime/agent-store'
import { deliverAgentInput, enqueueAgentInput } from './modules/missions/runtime/agent-input-store'
import { AUTOMATIC_TURN_REF_KIND } from './modules/missions/runtime/person-messages'

let db: DbInstance, id: string
beforeEach(() => { db = initDesktopDb(':memory:'); id = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id })
type Options = NonNullable<Parameters<typeof enqueueAgentInput>[1]['options']>
const waits = (text: string, options: Options = {}, queueId = text): void => { enqueueAgentInput(db, { conversationId: id, queueId, text, options }) }
const said = (text: string, options: Options = {}, queueId = text): void => { waits(text, options, queueId); deliverAgentInput(db, id, queueId) }
const bySpecrails: Options = { contextRefs: [{ kind: AUTOMATIC_TURN_REF_KIND, id: 'k', label: 'Specrails', token: '', metadata: { automatic: true } }] }

describe('who asked for what the agent of a mission is at', () => {
  it('nobody, in one where nothing was said', () => { expect(askedByPerson(db)(id)).toBe(false) })

  it.each([
    ['the person, here', 'Use the small logo.', {}, true],
    ['the person, on another computer or their phone', 'Use the small logo.', { byOrder: 'their phone' }, true],
    ['the person, through an assistant of theirs', 'Use the small logo.', { surface: 'mcp' }, true],
    ['the agent of another mission', 'Use the small logo.', { byAgent: true }, false],
    ['Specrails, by itself', 'Go on.', bySpecrails, false],
  ] as const)('%s', (_, text, options, isTheirs) => {
    said('Before.', isTheirs ? bySpecrails : {})
    said(text, options)
    expect(askedByPerson(db)(id)).toBe(isTheirs)
  })

  it('the person, when Specrails words what they asked for with a button', () => {
    said('Resolve the conflicts.', bySpecrails, `${ASKED_TO_RESOLVE}shop:1:conflict:sha`)
    expect(askedByPerson(db)(id)).toBe(true)
  })

  it('what waits in the queue is not what it is at, and neither is what the agent said', () => {
    said('Go on.', bySpecrails)
    waits('Use the small logo.')
    expect(askedByPerson(db)(id)).toBe(false)
    deliverAgentInput(db, id, 'Use the small logo.')
    addAgentMessage(db, { conversationId: id, role: 'assistant', content: 'On it.' })
    expect(askedByPerson(db)(id)).toBe(true)
  })
})
