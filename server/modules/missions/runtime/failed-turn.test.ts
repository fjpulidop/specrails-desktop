// The sentences are the ones that the programs say: Claude Code 2.1.356 and codex-cli 0.177.4, each asked in every one of these cases.
import os from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TurnFailure } from '../../agent-sessions'
import { failedTurnEnd, providerWords } from './failed-turn'

afterEach(() => { vi.restoreAllMocks() })

const SENTENCES: Array<[sentence: string, typed: TurnFailure | undefined, code: string]> = [
  ['Invalid API key · Fix external API key', { kind: 'signed_out' }, 'signed_out'],
  ['Failed to authenticate. API Error: 401 OAuth token has expired. Please obtain a new token or refresh your existing token.', { kind: 'signed_out' }, 'signed_out'],
  ['Credit balance is too low', { kind: 'limit' }, 'limit'],
  ["You've hit your session limit · resets 3am (Europe/Madrid)", { kind: 'limit' }, 'limit'],
  ['API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)', { kind: 'provider_unavailable', network: true }, 'no_network'],
  ['API Error: Connection to the API was lost (ECONNRESET). This is usually temporary — try again.', { kind: 'provider_unavailable', network: true }, 'no_network'],
  ['API Error: 500 Internal server error. This is a server-side issue, usually temporary — try again in a moment.', { kind: 'provider_unavailable', network: false }, 'service_down'],
  ['API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment.', { kind: 'provider_unavailable', network: false }, 'service_down'],
  ["API Error: Haiku 5.5 can't help with this. Start a new session to continue.\n\nLearn more: https://www.anthropic.com/legal/aup", { kind: 'refused' }, 'refused'],
  ['API Error: 403 Your organization has disabled access to this model.', undefined, 'other'],
  ["There's an issue with the selected model (made-up). It may not exist or you may not have access to it.", undefined, 'other'],
  ['Prompt is too long · the request is ~210000 tokens (limit 200000)', undefined, 'other'],
  ['You’ve hit your usage limit. Upgrade to Pro, visit https://chatgpt.com/settings/usage to purchase more credits or try again at 4:46 PM.', { kind: 'limit' }, 'limit'],
  ['Quota exceeded. Check your plan and billing details.', { kind: 'limit' }, 'limit'],
  ['Selected model is at capacity. Please try a different model.', { kind: 'provider_unavailable', network: false }, 'service_down'],
  ['stream disconnected before completion: Transport error: network error: error decoding response body', { kind: 'provider_unavailable', network: true }, 'no_network'],
  ['This request was flagged for possible cybersecurity risk.', { kind: 'refused' }, 'refused'],
  ['Invalid prompt: your prompt was flagged as potentially violating our usage policy.', { kind: 'refused' }, 'refused'],
  ["Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.", undefined, 'other'],
]

describe('why a turn failed, as it is told', () => {
  it.each(SENTENCES)('%s', (error, failure, code) => {
    const end = { code, detail: error.replace(/\s+/g, ' ') }
    // With what Core types of it, and with a Core that types an outage and nothing else.
    expect(failedTurnEnd({ error, failure })).toEqual(end)
    expect(failedTurnEnd({ error, ...(failure?.kind === 'provider_unavailable' ? { failure } : {}) })).toEqual(end)
  })

  it.each<[string, TurnFailure, string]>([
    ['unexpected status 401 Unauthorized: Missing bearer or basic authentication in header', { kind: 'signed_out' }, 'signed_out'],
    ["API Error: Request rejected (429) · This request would exceed your organization's rate limit of 50 requests per minute.", { kind: 'limit' }, 'limit'],
    ['We’re currently experiencing high demand, which may cause temporary errors.', { kind: 'provider_unavailable', network: false }, 'service_down'],
  ])('only Core knows it: %s', (error, failure, code) => {
    expect(failedTurnEnd({ error, failure })).toEqual({ code, detail: error })
  })

  it('tells apart a program that is not there, one that does not start and one that ends in the middle', () => {
    const unread = 'The agent did not start this turn (crashed).'
    expect(failedTurnEnd({ error: unread, failure: { kind: 'not_installed' } })).toEqual({ code: 'not_installed', detail: null })
    expect(failedTurnEnd({ error: 'Could not start codex: Codex app-server exited', code: 'driver_unavailable', failure: { kind: 'not_installed' } })).toEqual({ code: 'not_installed', detail: null })
    expect(failedTurnEnd({ error: unread, failure: { kind: 'not_started' } })).toEqual({ code: 'not_started', detail: null })
    expect(failedTurnEnd({ error: unread, failure: { kind: 'not_started', said: "error: unknown option '--made-up'" } })).toEqual({ code: 'not_started', detail: "error: unknown option '--made-up'" })
    expect(failedTurnEnd({ error: 'Could not start codex: spawn EACCES', code: 'driver_unavailable' })).toEqual({ code: 'not_started', detail: 'Could not start codex: spawn EACCES' })
    // That it could not be given the message says no more than that, unless it is the program that says why.
    expect(failedTurnEnd({ error: 'Could not deliver input: Claude input is closed', code: 'internal', failure: { kind: 'not_started' } })).toEqual({ code: 'not_started', detail: null })
    expect(failedTurnEnd({ error: 'Could not deliver input: thread not found', code: 'internal', failure: { kind: 'not_started' } })).toEqual({ code: 'not_started', detail: 'Could not deliver input: thread not found' })
    expect(failedTurnEnd({ error: 'Provider process exited (code 1)', failure: { kind: 'exited', said: 'FATAL ERROR: Reached heap limit' } })).toEqual({ code: 'exited', detail: 'FATAL ERROR: Reached heap limit' })
    // How it ended says something when it said nothing itself.
    for (const failure of [{ kind: 'exited' } as const, undefined]) expect(failedTurnEnd({ error: 'Provider process exited (code 137)', failure })).toEqual({ code: 'exited', detail: 'Provider process exited (code 137)' })
  })

  it('gives what the program said when it ended, and not how it ended', () => {
    expect(failedTurnEnd({ error: 'Provider process exited (code 1)', failure: { kind: 'signed_out', said: 'Not logged in · Please run /login' } })).toEqual({ code: 'signed_out', detail: 'Not logged in · Please run /login' })
  })

  it('says of the time that passes with nothing happening all that there is to say', () => {
    expect(failedTurnEnd({ error: 'No provider activity before the inactivity limit' })).toEqual({ code: 'provider_inactivity', detail: null })
    expect(failedTurnEnd({ error: 'A tool call produced no provider activity before the tool inactivity limit' })).toEqual({ code: 'tool_inactivity', detail: null })
  })

  it('does not blame the provider for the engine that Specrails runs it with, nor for what has no name', () => {
    for (const code of ['host_degraded', 'journal_locked', 'flow_sessions_unavailable']) expect(failedTurnEnd({ error: 'Core sessions are unavailable', code })).toEqual({ code: 'other', detail: 'Core sessions are unavailable' })
    expect(failedTurnEnd({ error: 'The model cannot be used here', code: 'policy_unenforceable' })).toEqual({ code: 'policy_unenforceable', detail: 'The model cannot be used here' })
    expect(failedTurnEnd({ error: 'The agent turn failed.' })).toEqual({ code: 'other', detail: null })
    // A Core that is newer than this Desktop.
    expect(failedTurnEnd({ error: 'x', failure: { kind: 'something_new' } as unknown as TurnFailure })).toEqual({ code: 'other', detail: 'x' })
  })
})

describe('the words of a provider', () => {
  it('come without secrets or the path of the home, in one line', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('/Users/sam')
    expect(providerWords('Incorrect API key provided: sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345.\n  Read from /Users/sam/.config/made-up/auth.json'))
      .toBe('Incorrect API key provided: ***. Read from ~/.config/made-up/auth.json')
    expect(providerWords('401 with Authorization: Bearer abcdefghijklmnop0123456789')).not.toContain('abcdefghijklmnop')
  })

  it('are the message of an answer that comes as it is', () => {
    expect(providerWords('{"error":{"message":"The \'made-up\' model is not supported.","type":"invalid_request_error","param":null}}')).toBe("The 'made-up' model is not supported.")
    expect(providerWords('API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"messages: at least one is required"}}')).toBe('API Error: 400 messages: at least one is required')
    expect(providerWords('{"message":"Slow down"}')).toBe('Slow down')
    // What is not an answer stays as it is.
    for (const said of ['Unexpected token { in a file', '{"code":7}', '{"error":null}']) expect(providerWords(said)).toBe(said)
  })

  it('are cut where they no longer fit', () => {
    expect(providerWords('word '.repeat(200))).toBe(`${'word '.repeat(60).slice(0, 299).trimEnd()}…`)
    expect(providerWords('x'.repeat(500), 400)).toHaveLength(400)
    expect(providerWords('  ')).toBe('')
  })
})
