import { randomUUID } from 'crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { _resetAgentCapabilitiesForTest, mintAgentCapability } from '../../agent-capability'
import { AGENT_CAPABILITY_HEADER } from '../../../modules/missions/runtime/agent-tier'
import { AUTOMATIC_TURN_REF_KIND, LIMIT_CONTINUE_PROMPT } from '../../../modules/missions/runtime/person-messages'
import { addAgentMessage, createAgentConversation } from '../../../modules/agents/runtime/agent-store'
import { createHarness, type Harness } from '../__fixtures__/harness'
import { V2_TOOLS } from '../tools'
import { ConfirmationLedger } from './confirm'
import { createCatalog, defineTool, v2ToolCallback, PERSON_YES_MISCOPIED, PERSON_YES_MISSING, PERSON_YES_REQUIRED, type V2Callback } from './registry'
import { WRITE_FIELDS } from './views'

// The in-app agent's permissions (design "live or alone", Dec 18): read, write and ai-spawn run in both
// modes; a destructive action on Specrails is not available alone, and live it runs only after the person
// said yes in the conversation (a conversation-bound confirm token and a message they wrote after it).

const ran = { erase: 0, own: 0 }
const fake = defineTool({
  name: 'specrails_fakelive',
  title: 'Fake live',
  description: 'Live-or-alone test tool.',
  owner: 'test',
  fields: { ...WRITE_FIELDS },
  actions: {
    look: { tier: 'read', handler: () => 'looked' },
    note: { tier: 'write', handler: () => 'noted' },
    spawn: { tier: 'ai-spawn', confirm: 'costly', preview: () => ({ version: 'v1', cost: { forecastUsd: [1, 2], runs: 1 } }), handler: () => 'spawned' },
    erase: {
      tier: 'destructive', confirm: 'irreversible',
      preview: () => ({ version: 'v1', effect: 'Erases the thing for good.' }),
      handler: () => { ran.erase++; return { erased: true } },
    },
    // An action's own exception (e.g. a process in the Spec's own checkout) admits it without the registry's step.
    own: { tier: 'destructive', tierException: () => true, handler: () => { ran.own++; return 'own' } },
  },
})

const T0 = Date.parse('2026-12-19T10:00:00.000Z')
const at = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')

let h: Harness
let clock: { now: number }
let callback: V2Callback
let conversation: string

function extraFor(mode: 'live' | 'alone', conversationId = conversation) {
  return { requestInfo: { headers: { [AGENT_CAPABILITY_HEADER]: mintAgentCapability({ conversationId, projectId: 'p1', mode }) } } }
}

async function invoke(args: Record<string, unknown>, mode: 'live' | 'alone' = 'live', conversationId = conversation) {
  const reply = await callback(args, extraFor(mode, conversationId))
  return { isError: reply.isError === true, envelope: reply.structuredContent as Record<string, any> }
}

/** A user message as the store keeps it (SQLite seconds), optionally through the input queue. */
function message(input: { at: number; content?: string; refs?: unknown[]; turnOrigin?: string; input?: { at: number; status?: string; options?: Record<string, unknown> } }, conversationId = conversation): void {
  const id = randomUUID()
  h.db.prepare('INSERT INTO agent_messages (id, conversation_id, role, content, context_refs, turn_origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, conversationId, 'user', input.content ?? 'Yes, go ahead.', input.refs ? JSON.stringify(input.refs) : null, input.turnOrigin ?? null, at(input.at))
  if (input.input) {
    h.db.prepare(`INSERT INTO agent_inputs (id, conversation_id, queue_id, text, options_json, enqueue_payload, status, created_at, message_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), conversationId, randomUUID(), input.content ?? 'Yes, go ahead.', JSON.stringify(input.input.options ?? {}), '{}', input.input.status ?? 'delivered', at(input.input.at), id)
  }
}

beforeEach(() => {
  _resetAgentCapabilitiesForTest()
  ran.erase = 0; ran.own = 0
  h = createHarness()
  clock = { now: T0 }
  callback = v2ToolCallback(h.ctx, fake, { catalog: createCatalog([...V2_TOOLS, fake]), ledger: new ConfirmationLedger({ now: () => clock.now }) })
  conversation = createAgentConversation(h.db, { pinnedProjectId: 'p1' }).id
})
afterEach(() => { _resetAgentCapabilitiesForTest() })

describe('in-app agent: live or alone', () => {
  it('runs read, write and ai-spawn in both modes, with no confirmation', async () => {
    for (const mode of ['live', 'alone'] as const) {
      expect((await invoke({ action: 'look' }, mode)).envelope.data).toBe('looked')
      expect((await invoke({ action: 'note' }, mode)).envelope.data).toBe('noted')
      expect((await invoke({ action: 'spawn' }, mode)).envelope.data).toBe('spawned')
    }
  })

  it('alone: a destructive action is not available, with or without a token, and says to tell the person', async () => {
    const refused = await invoke({ action: 'erase' }, 'alone')
    expect(refused.isError).toBe(true)
    expect(refused.envelope.error).toMatchObject({ code: 'unauthorized' })
    expect(refused.envelope.error.message).toContain('built alone')
    expect(refused.envelope.error.message).toContain('summary')
    expect(refused.envelope.error.confirmToken).toBeUndefined()
    // A token a live turn got does not open it alone either.
    const asked = await invoke({ action: 'erase' })
    message({ at: T0 + 5_000 })
    expect((await invoke({ action: 'erase', confirm: asked.envelope.error.confirmToken }, 'alone')).envelope.error.code).toBe('unauthorized')
    expect((await invoke({ action: 'erase', dryRun: true }, 'alone')).envelope.error.code).toBe('unauthorized')
    expect(ran.erase).toBe(0)
  })

  it('live without confirm: confirmation_required with the preview, a token and the resend, and nothing runs', async () => {
    const asked = await invoke({ action: 'erase' })
    expect(asked.isError).toBe(true)
    expect(asked.envelope.error).toMatchObject({
      code: 'confirmation_required',
      message: PERSON_YES_REQUIRED,
      preview: { label: 'specrails_fakelive(erase)', class: 'irreversible', reversible: false, version: 'v1' },
      confirmToken: expect.stringMatching(/^ct1\./),
      resend: { tool: 'specrails_fakelive', args: { action: 'erase', confirm: asked.envelope.error.confirmToken } },
    })
    expect(asked.envelope.error.preview.effect).toContain('Erases the thing for good.')
    expect(asked.envelope.error.message).toContain('end your turn')
    // A dry run previews it with a token as well, and runs nothing.
    const dry = await invoke({ action: 'erase', dryRun: true })
    expect(dry.envelope.data).toMatchObject({ wouldExecute: false, confirmToken: expect.any(String) })
    expect(ran.erase).toBe(0)
  })

  it('live: the resend before the person wrote is refused and says why; once they wrote it runs exactly once', async () => {
    const asked = await invoke({ action: 'erase' })
    const token = asked.envelope.error.confirmToken
    clock.now += 3_000
    const early = await invoke({ action: 'erase', confirm: token })
    expect(early.envelope.error).toMatchObject({ code: 'confirmation_required', message: PERSON_YES_MISSING, reason: 'person_not_answered' })
    expect(early.envelope.error.confirmToken).toBeUndefined()
    // A message in the same second as the token does not count.
    message({ at: T0 })
    expect((await invoke({ action: 'erase', confirm: token })).envelope.error.reason).toBe('person_not_answered')
    expect(ran.erase).toBe(0)

    // The person answers (a later turn, another capability of the same conversation).
    message({ at: T0 + 20_000, input: { at: T0 + 20_000 } })
    const done = await invoke({ action: 'erase', confirm: token })
    expect(done.isError).toBe(false)
    expect(done.envelope.data).toEqual({ erased: true })
    expect(ran.erase).toBe(1)

    // Replay: refused, and nothing runs again.
    const replay = await invoke({ action: 'erase', confirm: token })
    expect(replay.envelope.error).toMatchObject({ code: 'stale', reason: 'replayed' })
    expect(ran.erase).toBe(1)
  })

  it('live: an automatic turn, a fork\'s copy, a scheduled continue or another agent never count as the person\'s yes', async () => {
    const token = (await invoke({ action: 'erase' })).envelope.error.confirmToken
    const later = T0 + 30_000
    // A rail supervisor / continuation turn (the automatic ref), and one flagged automatic.
    message({ at: later, content: 'Continue the build.', refs: [{ kind: AUTOMATIC_TURN_REF_KIND, id: 'rail:p1:7', label: 'Specrails', token: '', metadata: { automatic: true } }], input: { at: later } })
    message({ at: later, refs: [{ kind: 'note', id: 'n', label: 'n', token: '', metadata: { automatic: true } }] })
    // A turn Core started on its own, the scheduled continue at a limit reset.
    message({ at: later, turnOrigin: 'system' })
    message({ at: later, content: LIMIT_CONTINUE_PROMPT })
    // Another mission's agent wrote it (specrails_missions send).
    message({ at: later, input: { at: later, options: { byAgent: true } } })
    // Written before the token and only delivered after it; a cancelled or interrupted one.
    message({ at: later, input: { at: T0 - 5_000 } })
    message({ at: later, input: { at: later, status: 'cancelled' } })
    message({ at: later, input: { at: later, status: 'interrupted' } })
    // The person, on their phone, before what is asked here had reached them.
    message({ at: later, content: 'Yes, erase it.', input: { at: later, options: { byOrder: 'phone', unseen: true } } })
    // The person, but in another conversation.
    const other = createAgentConversation(h.db).id
    message({ at: later }, other)
    expect((await invoke({ action: 'erase', confirm: token })).envelope.error.reason).toBe('person_not_answered')
    expect(ran.erase).toBe(0)
    // History a fork copied keeps its old time; a copy is never a new answer.
    h.db.prepare("INSERT INTO agent_messages (id, conversation_id, role, content, created_at, source_message_id) VALUES (?, ?, 'user', 'yes', ?, 'src')").run(randomUUID(), conversation, at(later))
    expect((await invoke({ action: 'erase', confirm: token })).envelope.error.reason).toBe('person_not_answered')
    message({ at: later, content: 'Yes, erase it.', input: { at: later } })
    expect((await invoke({ action: 'erase', confirm: token })).envelope.data).toEqual({ erased: true })
  })

  it('live: a yes that they write on their phone, with the question in front of them, is theirs as here', async () => {
    const token = (await invoke({ action: 'erase' })).envelope.error.confirmToken
    message({ at: T0 + 30_000, content: 'Yes, erase it.', input: { at: T0 + 30_000, options: { byOrder: 'phone' } } })
    expect((await invoke({ action: 'erase', confirm: token })).envelope.data).toEqual({ erased: true })
    expect(ran.erase).toBe(1)
  })

  it('live: what they answered is read: a question and a no are not a yes, and what is not understood is read whole once', async () => {
    const token = (await invoke({ action: 'erase' })).envelope.error.confirmToken, again = () => invoke({ action: 'erase', confirm: token })
    message({ at: T0 + 10_000, content: 'Which files did you change?' })
    expect((await again()).envelope.error).toMatchObject({ code: 'confirmation_required', reason: 'not_a_yes', message: expect.stringMatching(/^They ask something, and a question is not a yes\. Answer it, and ask them whether to do it\. All they wrote: "Which files/) })
    message({ at: T0 + 20_000, content: 'No, not yet' })
    expect((await again()).envelope.error.message).toMatch(/^There is a no in what they wrote/)
    // An assistant outside the app writes for them, and is not them.
    message({ at: T0 + 30_000, content: 'Yes, erase it.' })
    h.db.prepare("UPDATE agent_messages SET surface = 'mcp' WHERE content = 'Yes, erase it.'").run()
    expect((await again()).envelope.error.message).toMatch(/^There is a no in what they wrote/)
    message({ at: T0 + 40_000, content: 'Throw the thing out' })
    expect((await again()).envelope.error.message).toMatch(/^Read all they wrote\./)
    expect(ran.erase).toBe(0)
    expect((await again()).envelope.data).toEqual({ erased: true })
  })

  it('live: a token from another conversation, another call or a changed state is refused', async () => {
    const otherConversation = createAgentConversation(h.db, { pinnedProjectId: 'p1' }).id
    const foreign = (await invoke({ action: 'erase' }, 'live', otherConversation)).envelope.error.confirmToken
    message({ at: T0 + 10_000 })
    message({ at: T0 + 10_000 }, otherConversation)
    const refused = await invoke({ action: 'erase', confirm: foreign })
    expect(refused.envelope.error).toMatchObject({ code: 'confirmation_required', reason: 'mismatch' })
    // The refusal asks again, with a token of this conversation.
    expect(refused.envelope.error.confirmToken).not.toBe(foreign)
    expect(refused.envelope.error.message).toContain(PERSON_YES_REQUIRED)
    // Expired: ten minutes later the token is dead even though the person wrote.
    const token = (await invoke({ action: 'erase' })).envelope.error.confirmToken
    clock.now += 11 * 60_000
    message({ at: clock.now - 60_000 })
    expect((await invoke({ action: 'erase', confirm: token })).envelope.error).toMatchObject({ code: 'stale', reason: 'expired' })
    expect((await invoke({ action: 'erase', confirm: 'ct1.garbage' })).envelope.error.reason).toBe('malformed')
    expect(ran.erase).toBe(0)
  })

  it('live: a token copied badly is asked for again, whole, and the yes the person has given counts', async () => {
    const token = (await invoke({ action: 'erase' })).envelope.error.confirmToken as string
    message({ at: T0 + 20_000, input: { at: T0 + 20_000 } })
    clock.now += 30_000
    const cut = await invoke({ action: 'erase', confirm: token.slice(0, -10) + token.slice(-7) })
    expect(cut.envelope.error).toMatchObject({ code: 'confirmation_required', message: PERSON_YES_MISCOPIED, reason: 'malformed' })
    // A new one would be later than their answer.
    expect(cut.envelope.error).not.toHaveProperty('confirmToken')
    expect(ran.erase).toBe(0)
    expect((await invoke({ action: 'erase', confirm: token })).envelope.data).toEqual({ erased: true })
  })

  it('keeps an action\'s own exception as it is, live and alone', async () => {
    expect((await invoke({ action: 'own' }, 'live')).envelope.data).toBe('own')
    expect((await invoke({ action: 'own' }, 'alone')).envelope.data).toBe('own')
    expect(ran.own).toBe(2)
  })

  it('leaves external clients on their own tiers and confirmation protocol', async () => {
    const external = await callback({ action: 'erase' })
    expect(external.structuredContent).toMatchObject({ ok: false, error: { code: 'confirmation_required' } })
    expect((external.structuredContent as Record<string, any>).error.message).not.toBe(PERSON_YES_REQUIRED)
    const token = (external.structuredContent as Record<string, any>).error.confirmToken
    // No message of the person is needed: the external client's own yes is its resend.
    expect((await callback({ action: 'erase', confirm: token })).structuredContent).toMatchObject({ ok: true, data: { erased: true } })
  })
})
