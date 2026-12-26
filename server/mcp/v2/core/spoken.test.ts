import { beforeEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { createAgentConversation } from '../../../modules/agents/runtime/agent-store'
import { call, createHarness, type Harness } from '../__fixtures__/harness'
import { ConfirmationLedger } from './confirm'
import { V2ToolError, result } from './envelope'
import { translator } from './lang'
import { createCatalog, defineTool, registerV2Tool } from './registry'
import { spoken } from './spoken'
import { WRITE_FIELDS } from './views'

const REF = 'spec:shop-api/12'
let mission = ''
const tool = defineTool({
  name: 'specrails_fake', title: 'Fake', description: 'It names what it touched.', owner: 'test', fields: { ...WRITE_FIELDS },
  actions: {
    change: { tier: 'write', handler: () => result({ ref: REF, note: `${REF} as it was` }, { summary: `${REF} was updated in chain:shop-api/K2, from mission:${mission}.`, refs: { spec: REF }, warnings: [`${REF} had a draft.`] }) },
    refuse: { tier: 'write', handler: () => { throw new V2ToolError('conflict', `${REF} is being built.`) } },
    merge: { tier: 'destructive', confirm: 'irreversible', required: ['ref'], preview: () => ({ version: 'v1', refs: [REF], effect: `Merges ${REF}.` }), handler: () => result({}, { summary: `${REF} is in.` }) },
  },
})
let harness: Harness
beforeEach(() => {
  harness = createHarness()
  mission = createAgentConversation(harness.db, { title: 'Points for every purchase' }).id
  registerV2Tool(harness.server, harness.ctx, tool, { catalog: createCatalog([tool]), ledger: new ConfirmationLedger() })
})
const as = (session: Record<string, unknown>): void => { harness.ctx.sessionState = { activeProjectId: null, sessionKey: 's', ...session } as never }

describe('what a person reads of an answer', () => {
  it('names a Spec, a chain and a mission as they know them, on a phone', async () => {
    as({ companion: true })
    const client = await harness.connect(), done = (await call(client, 'specrails_fake', { action: 'change' })).envelope
    expect(done.summary).toBe('#12 was updated in K2, from the mission "Points for every purchase".')
    expect(done.warnings).toEqual(['#12 had a draft.'])
    // What it goes on calling with is untouched.
    expect([done.refs, done.data]).toEqual([{ spec: REF }, { ref: REF, note: `${REF} as it was` }])
    const refused = (await call(client, 'specrails_fake', { action: 'refuse' })).envelope
    expect([refused.error.message, refused.summary]).toEqual(['#12 is being built.', expect.not.stringContaining(REF)])
    const asked = (await call(client, 'specrails_fake', { action: 'merge', ref: REF })).envelope
    expect([asked.error.preview.effect, asked.error.preview.refs, asked.error.resend.args.ref]).toEqual(['Merges #12. It cannot be undone.', [REF], REF])
  })

  it('keeps the reference for an assistant, and names the project too in the dialog where the person says yes', async () => {
    as({ elicitation: () => true })
    const asked: string[] = [], [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await harness.server.connect(serverSide)
    const client = new Client({ name: 'asks', version: '1' }, { capabilities: { elicitation: { form: {} } } })
    client.setRequestHandler(ElicitRequestSchema, async request => { asked.push(String((request.params as { message?: unknown }).message)); return { action: 'accept', content: { confirm: true } } as never })
    await client.connect(clientSide)
    expect((await call(client, 'specrails_fake', { action: 'merge', ref: REF })).envelope).toMatchObject({ ok: true, summary: `${REF} is in.` })
    expect(asked).toEqual(['Merges #12 (Shop API). It cannot be undone. Go ahead?'])
  })

  it('leaves alone what only looks like one, and says of a mission without a title that it is this one', () => {
    const known = { t: translator('es'), mission: () => null }
    expect(spoken('Lee https://example.com/spec:shop/x y spec:shop/12.', known)).toBe('Lee https://example.com/spec:shop/x y #12.')
    expect(spoken('Se archivó mission:abc-1.', known)).toBe('Se archivó esta misión.')
  })
})
