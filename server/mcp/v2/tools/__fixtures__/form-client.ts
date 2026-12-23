import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { McpToolContext } from '../../../tools/types'
import type { Harness } from '../../__fixtures__/harness'
import type { V2SessionState } from '../../core/registry'
import { registerV2Surface } from '../../index'

/** What the person does with a dialog: agrees, says no, closes it or types something in it. */
type Reply = 'yes' | 'no' | 'close' | { type: string }
const ANSWER = { yes: { action: 'accept', content: { confirm: true } }, no: { action: 'decline' }, close: { action: 'cancel' } }

export interface FormClient {
  client: Client
  /** What each dialog said, in order. */
  asked: string[]
  /** The answers to the next dialogs; without any left, they are closed. */
  replies: Reply[]
  /** Runs while a dialog is open. */
  meanwhile: (() => void) | null
}

/** A second client of the same desktop that shows the server's dialogs, as Claude Code and Codex do, with a person in front. Another session (the phone's) can take its place. */
export async function connectFormClient(h: Harness, session: V2SessionState = { activeProjectId: null, sessionKey: 'session-form', elicitation: () => true }): Promise<FormClient> {
  const server = new McpServer({ name: 'v2-form-test', version: '1' }, { capabilities: { tools: {} } })
  const sessionState = session as McpToolContext['sessionState']
  registerV2Surface(server, { ...h.ctx, sessionState }, { inApp: false })
  const client = new Client({ name: 'form-client', version: '1' }, { capabilities: { elicitation: { form: {} } } })
  const form: FormClient = { client, asked: [], replies: [], meanwhile: null }
  client.setRequestHandler(ElicitRequestSchema, async (request) => {
    form.asked.push(request.params.message)
    form.meanwhile?.()
    const reply = form.replies.shift() ?? 'close'
    return (typeof reply === 'string' ? ANSWER[reply] : { action: 'accept', content: { other: reply.type } }) as never
  })
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  await client.connect(clientSide)
  return form
}
